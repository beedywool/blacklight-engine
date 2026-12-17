import type {
  Cell,
  CounterKey,
  Game,
  GameObject,
  GameState,
  GameStateValues,
  Scene,
  SceneName,
  SwitchKey,
} from '@blacklight/core';
import type { BattleOptions, BattleResult } from '../battle/index';
import type { ActorName, ItemName, QuestName, QuestStepName, ShopName } from '../model/index';
import type { JoinOptions } from '../party/party';
import type { Rpg, RpgBattleOptions } from '../rpg';
import type { MapEvent } from './map-event';
import type { BattleViewOptions, Notice, SpokenLine, StoryOptions } from './screens';

/** One step on the map's grid. On an isometric map `up` goes up-right on screen. */
export type StepDirection = 'up' | 'down' | 'left' | 'right';

/** Someone a script moves: the hero, the object of the event, a map object by name, or any object. */
export type Walker = 'hero' | 'self' | (string & {}) | GameObject;

/** Options of `say`. */
export type SayOptions = Omit<SpokenLine, 'text' | 'speaker'> & {
  /** Who says it; `null` for nobody. @defaultValue the speaker of the event's object */
  speaker?: string | null;
};

/** Options of `give`, `take` and the like. */
export interface QuietOptions {
  /** Show no message. */
  quiet?: boolean;
}

/** Options of `startBattle`. */
export interface ScriptBattleOptions extends RpgBattleOptions, BattleViewOptions {
  /**
   * The script goes on after a defeat, with the party at 1 hit point. Without it a defeat goes to
   * the scene `gameOver` of the config, when there is one.
   */
  canLose?: boolean;
}

/**
 * What a script can do, as functions to pick from: `async ({ say, give }) => { … }`.
 *
 * Helpers that show something or take time return a promise: `await` it. A script belongs to the
 * scene it started in. When that scene ends, or goes back to a snapshot, the script stops where it
 * waits: its promise never settles, and nothing after it runs.
 */
export interface EventContext {
  /** The scene of the map. */
  readonly scene: Scene<never>;
  /** The running game. */
  readonly game: Game;
  /** Party, bag, money and quests. */
  readonly rpg: Rpg;
  /** Switches, counters and variables of the game. */
  readonly state: GameState;
  /** The event that runs the script, when it was placed on the map. */
  readonly event: MapEvent | undefined;
  /** The hero of the map. */
  readonly hero: GameObject | undefined;

  /** Shows a text, or the translation of a key, until the player moves on. */
  say(text: string, options?: SayOptions): Promise<void>;
  /** Offers answers; resolves with the name of the one picked. */
  choose<K extends string>(
    choices: Record<K, string>,
    options?: {
      /** Answer given by the `back` action. @defaultValue none: the player has to pick */
      cancel?: NoInfer<K>;
    },
  ): Promise<K>;
  /** Offers answers; resolves with the index of the one picked. */
  choose(
    choices: readonly string[],
    options?: {
      /** Index given by the `back` action. */
      cancel?: number;
    },
  ): Promise<number>;
  /** Says something in the kit's own words, translated with the rest of its texts. */
  notice(notice: Notice): Promise<void>;
  /**
   * Plays an Ink story in the message window, to its end. The story can declare and call
   * `EXTERNAL flag(name)`, `set_flag(name, value)`, `count(item)`, `give(item, count)`,
   * `take(item, count)`, `money()`, `quest(name)`, `start_quest(name)`, `advance_quest(name)` and
   * `complete_quest(name)`.
   */
  story(story: object | string, options?: Partial<StoryOptions>): Promise<void>;

  /** Puts items in the bag and says so. Resolves with how many went in. */
  give(item: ItemName, count?: number, options?: QuietOptions): Promise<number>;
  /** Takes items from the bag, all or none, and says so. Resolves with `false` when there are too few. */
  take(item: ItemName, count?: number, options?: QuietOptions): Promise<boolean>;
  /** Gives money and says so. A negative amount takes it, down to 0. */
  giveMoney(amount: number, options?: QuietOptions): Promise<void>;
  /** Someone joins the party. */
  recruit(actor: ActorName, options?: JoinOptions & QuietOptions): Promise<void>;
  /** Restores the whole party and says so. */
  heal(options?: QuietOptions): Promise<void>;

  /** `true` when a switch of `game.state` is on. */
  flag(name: SwitchKey<GameStateValues>): boolean;
  /** Turns a switch of `game.state` on, or off with `false`. */
  setFlag(name: SwitchKey<GameStateValues>, value?: boolean): void;
  /** Adds to a counter of `game.state`; returns its new value. */
  count(name: CounterKey<GameStateValues>, amount?: number): number;

  /** Starts a quest and says so. Resolves with `false` when it was started before. */
  startQuest(quest: QuestName, options?: QuietOptions): Promise<boolean>;
  /** Goes to the next step of a quest, or to `step`. */
  advance<Q extends QuestName>(
    quest: Q,
    step?: QuestStepName<Q>,
    options?: QuietOptions,
  ): Promise<boolean>;
  /** Completes a quest, gives its reward, and says so. Resolves with `false` when it is not active. */
  complete(quest: QuestName, options?: QuietOptions): Promise<boolean>;
  /** Fails a quest. */
  fail(quest: QuestName, options?: QuietOptions): Promise<boolean>;

  /**
   * Goes to another map, at a spawn or a cell. The script ends there, unless the map is the
   * current one.
   */
  goto(
    map: SceneName,
    spawn?: string | Cell,
    options?: {
      /** Scene transition. @defaultValue `'fade'` */
      transition?: string;
    },
  ): Promise<void>;
  /**
   * Walks someone to a cell, around what is in the way. Resolves with `false` when it could not
   * get there.
   */
  move(who: Walker, cell: Cell): Promise<boolean>;
  /** Walks someone some cells in a direction. Resolves with `false` when something stopped it. */
  move(who: Walker, direction: StepDirection, cells?: number): Promise<boolean>;
  /** Turns someone in a direction, or towards someone else. */
  face(who: Walker, towards: StepDirection | Walker): void;
  /** Waits that many ms of game time. */
  wait(ms: number): Promise<void>;
  /** Covers the map (`'out'`) or shows it again (`'in'`). The cover goes away with the script. */
  fade(
    to: 'out' | 'in',
    options?: {
      /** In ms. @defaultValue `400` */
      duration?: number;
      /** CSS color. @defaultValue `'#000'` */
      color?: string;
    },
  ): Promise<void>;
  /** Plays a sound, as `scene.audio.play`. */
  playSound(key: string): void;

  /**
   * A battle against a troop. Its result is written to the party, then what it means is said: levels
   * gained, or the end of the game.
   */
  startBattle(
    enemies: BattleOptions['enemies'],
    options?: ScriptBattleOptions,
  ): Promise<BattleResult>;
  /** Opens a shop until the player leaves it. */
  openShop(shop: ShopName): Promise<void>;
  /** Opens the party menu until the player closes it. */
  openMenu(page?: string): Promise<void>;
  /** Opens the save screen until the player closes it. */
  openSave(): Promise<void>;
}

/**
 * A script of the game: an async function that takes what it needs from its context.
 *
 * @example
 * ```ts
 * import type { EventScript } from '@blacklight/rpg';
 *
 * export const miller: EventScript = async ({ say, give, flag, setFlag }) => {
 *   if (flag('met-miller')) return say('Mind the wheel.');
 *   await say('New here? Take this.');
 *   await give('bread');
 *   setFlag('met-miller');
 * };
 * ```
 */
export type EventScript = (context: EventContext) => void | Promise<unknown>;

/**
 * Scripts by name: what `script` of a map object refers to.
 *
 * @example
 * ```ts
 * import { defineScripts } from '@blacklight/rpg';
 *
 * export const scripts = defineScripts({
 *   miller: async ({ say, choose }) => {
 *     await say('Want to help?');
 *     if ((await choose({ yes: 'Sure', no: 'Later' }, { cancel: 'no' })) === 'yes')
 *       await say('The sacks are behind the house.');
 *   },
 * });
 * ```
 */
export function defineScripts<const K extends string>(
  scripts: Record<K, EventScript>,
): Readonly<Record<K, EventScript>> {
  return scripts;
}
