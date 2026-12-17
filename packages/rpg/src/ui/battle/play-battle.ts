import { markRaw } from 'vue';
import type { Scene } from '@blacklight/core';
import type { WorldTarget } from '@blacklight/ui';
import type { Battle, BattleController, BattleEvent, BattleResult } from '../../battle/index';
import BattleScreen from './BattleScreen.vue';

/** Options of {@link playBattle}. */
export interface PlayBattleOptions {
  /**
   * `'party'` shows both sides face to face; `'first-person'` shows only the opponents, the party
   * being cards at the bottom. @defaultValue `'party'`
   */
  view?: 'party' | 'first-person';
  /** Who decides for the other side: an online `Duel`. @defaultValue the enemies' AI */
  controller?: BattleController;
  /** CSS background (`url(…) center / cover`); `'transparent'` shows the scene. @defaultValue a plain stage */
  background?: string;
  /** Image URL of each actor and enemy, by definition name. @defaultValue placeholder figures */
  images?: Record<string, string>;
  /**
   * For battlers drawn by the scene: the game object of a unit (by id). The screen then only adds
   * its bar, its cursor and its numbers, at the object's position.
   */
  objects?: (unit: string) => WorldTarget | undefined;
  /**
   * Called before each event is shown, to play a sound or an animation. The next event waits for the
   * promise it returns.
   */
  onEvent?: (event: BattleEvent) => void | Promise<void>;
  /** Speed of the animations: 2 is twice as fast, 0 shows everything at once. @defaultValue `1` */
  speed?: number;
  /** Show hit points under the opponents. @defaultValue `true` */
  enemyHp?: boolean;
  /** Show the result and the rewards before closing. @defaultValue `true` */
  summary?: boolean;
}

/**
 * Shows a face-to-face battle over a scene and waits for its end: command menu, targets, numbers
 * and rewards, with gamepad, keyboard, mouse and touch. The scene reads no input meanwhile. The
 * party, the bag and the save are not changed: apply the result yourself.
 *
 * If the scene stops before the end, the promise never resolves.
 *
 * @throws Error for a battle with a board, which `TacticsView` shows.
 *
 * @example
 * ```ts
 * const result = await playBattle(this, battle, { view: 'first-person', background: 'url(/cave.webp)' });
 * if (result.outcome === 'lost') this.goto('title');
 * else for (const { id, hp, mp } of result.party) Object.assign(party.member(id), { hp, mp });
 * ```
 */
export async function playBattle<P>(
  scene: Scene<P>,
  battle: Battle,
  options: PlayBattleOptions = {},
): Promise<BattleResult> {
  if (battle.setup.board)
    throw new Error(
      'This battle has a board: spawn a TacticsView to show it, or create it without `board`.',
    );
  const screen = scene.ui.push(
    BattleScreen,
    // Not made reactive: the screen follows events, and the battle must stay a plain object.
    {
      ...options,
      battle: markRaw(battle),
      ...(options.controller && { controller: markRaw(options.controller) }),
    },
    { closeOnBack: false, enter: 'fade', leave: 'fade' },
  );
  await screen.result;
  return battle.result ?? new Promise<never>(() => {});
}
