import {
  InputManager,
  resolveAnimations,
  type AnimationFileInput,
  type Game,
  type GameObject,
  type LoadedSheet,
  type Scene,
} from '@blacklight/core';
import { headlessGame } from '../../net/src/testing';

export const STEP = 1 / 60;

/** A sheet of `count` frames without an image. */
function sheetOf(file: AnimationFileInput, count = 16): LoadedSheet {
  const sheet = {
    frames: Array.from({ length: count }, (_, i) => ({
      rect: { x: i * 16, y: 0, width: 16, height: 16 },
    })),
    tags: [],
    slices: [],
  };
  return {
    sheet,
    textures: [],
    animations: resolveAnimations(file as never, sheet),
    defaultAnimation: file.default ?? Object.keys(file.animations)[0],
    mask: () => undefined,
  } as unknown as LoadedSheet;
}

/** A game without a browser whose sprites play their `static animations`. */
export function testGame(settings: Record<string, unknown> = {}): Game {
  const game = headlessGame({ width: 640, height: 360 });
  Object.assign(game, {
    input: new InputManager({ actions: { special: ['KeyL'] } }, undefined, () => []),
    settings: { get: (key: string) => settings[key], set: () => {} },
    sheets: {
      get: (type: typeof GameObject & { animations?: AnimationFileInput }) =>
        type.animations && sheetOf(type.animations),
    },
  });
  return game;
}

export type Tested<S> = S & {
  tick(n?: number): void;
  press(code: string, steps?: number): void;
};

/** A started scene to step by hand. */
export async function testScene<S extends Scene<never>>(
  SceneClass: new () => S,
  { params, game = testGame() }: { params?: unknown; game?: Game } = {},
): Promise<Tested<S>> {
  const scene = new SceneClass();
  scene.init(game, 'test');
  await scene.start(params);
  const tick = (n = 1) => {
    for (let i = 0; i < n; i++) {
      game.input.update();
      scene.step(STEP);
    }
  };
  return Object.assign(scene, {
    tick,
    press(code: string, steps = 1) {
      game.input.keyDown(code);
      tick(steps);
      game.input.keyUp(code);
    },
  });
}

/** State of a scene as text; `undefined` for what only lives in this session. */
export function stateOf(scene: Scene<never>): string {
  return JSON.stringify({ ...scene.snapshot(), memory: undefined });
}

/** A script of keys: `[step, key, down]`. */
export type Keys = [step: number, code: string, down: boolean][];

/**
 * Plays `steps` steps, then comes back to each step of `from` and plays to the end again, twice: in
 * the same scene, as a rollback does, and in a new one from the text of the snapshot, as a save or
 * a late spectator does. Every step must give the same state as the first time.
 */
export async function checkReplays<S extends Scene<never>>(
  SceneClass: new () => S,
  { steps, from, keys = [] }: { steps: number; from: number[]; keys?: Keys },
): Promise<string[]> {
  const game = testGame();
  const scene = await testScene(SceneClass, { game });
  const play = (one: Tested<S>, step: number) => {
    const { input } = one.game;
    for (const [at, code, down] of keys)
      if (at === step) {
        if (down) input.keyDown(code);
        else input.keyUp(code);
      }
    one.tick();
  };
  /** Keys as they are at a step, for a scene that starts there. */
  const hold = (one: Tested<S>, step: number) => {
    one.game.input.releaseAll();
    const held = new Set<string>();
    for (const [at, code, down] of keys)
      if (at < step) {
        if (down) held.add(code);
        else held.delete(code);
      }
    for (const code of held) one.game.input.keyDown(code);
    one.game.input.update();
    // A key held before this step is not pressed again by it.
    one.game.input.update();
  };
  const states: string[] = [];
  const saved = new Map<number, ReturnType<S['snapshot']>>();
  for (let i = 0; i < steps; i++) {
    if (from.includes(i)) saved.set(i, scene.snapshot() as ReturnType<S['snapshot']>);
    play(scene, i);
    states.push(stateOf(scene));
  }
  const again = (one: Tested<S>, start: number, how: string) => {
    hold(one, start);
    for (let i = start; i < steps; i++) {
      play(one, i);
      if (stateOf(one) !== states[i])
        throw new Error(
          `Step ${i} differs, ${how} at step ${start}:\n${difference(states[i]!, stateOf(one))}`,
        );
    }
  };
  for (const [start, snapshot] of [...saved].reverse()) {
    scene.restore(snapshot);
    again(scene, start, 'restored');
    const fresh = await testScene(SceneClass, { game: testGame() });
    fresh.restore(JSON.parse(JSON.stringify({ ...snapshot, memory: undefined })));
    again(fresh, start, 'loaded from text');
  }
  return states;
}

function difference(a: string, b: string): string {
  let i = 0;
  while (a[i] === b[i]) i++;
  return `${a.slice(Math.max(0, i - 160), i + 60)}\n---\n${b.slice(Math.max(0, i - 160), i + 60)}`;
}
