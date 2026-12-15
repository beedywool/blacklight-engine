// Scene lock of the VS Code previews (dev only): a previewed scene or component stays where the
// preview put it, whatever the game's code asks.
import type { Game, GotoOptions } from '../game';
import type { SceneName } from '../register';

/** `game.goto` as the preview keeps it. */
export type PreviewGoto = (
  name: SceneName,
  params?: unknown,
  options?: GotoOptions,
) => Promise<void>;

const LOCKS = new WeakMap<Game, PreviewGoto>();

/**
 * Keeps the game in the scene it shows: from now on `game.goto()` (and so `scene.goto()`, the
 * debug channel's `goto` and `restart`, a pause menu's "Quit") does nothing and resolves at once;
 * the console says which scene the code asked for. The previews of the VS Code extension call it
 * so a previewed scene or component never leaves its scene. Overlays still open.
 *
 * @returns The original `goto`: the preview starts its own scene with it.
 * @example
 * ```ts
 * import { lockScene } from '@blacklight/core/debug';
 *
 * const goto = lockScene(game);
 * await goto('battle'); // starts battle
 * await game.goto('title'); // ignored: the game stays in battle
 * ```
 */
export function lockScene(game: Game): PreviewGoto {
  const locked = LOCKS.get(game);
  if (locked) return locked;
  const original = game.goto.bind(game);
  const goto: PreviewGoto = (name, params, options) => original(name, params, options);
  LOCKS.set(game, goto);
  game.goto = (name: SceneName) => {
    console.info(
      `[blacklight] Preview: goto('${String(name)}') ignored, a preview stays in its scene. Open the game in the browser to follow scene changes.`,
    );
    return Promise.resolve();
  };
  return goto;
}

/**
 * Whether {@link lockScene} locked this game (the page is a VS Code preview).
 *
 * @example
 * ```ts
 * import { sceneLocked } from '@blacklight/core/debug';
 *
 * if (!sceneLocked(game)) game.goto('title');
 * ```
 */
export function sceneLocked(game: Game): boolean {
  return LOCKS.has(game);
}
