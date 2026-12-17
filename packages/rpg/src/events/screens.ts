import type { Scene } from '@blacklight/core';
import type { Battle, BattleResult } from '../battle/index';
import type { ItemName, ShopName } from '../model/index';
import type { LevelUp } from '../party/party';
import type { Rpg } from '../rpg';

/** How battles are shown: the options of `playBattle` that a whole game can share. */
export interface BattleViewOptions {
  /** Both sides face to face, or only the opponents. @defaultValue `'party'` */
  view?: 'party' | 'first-person';
  /** CSS background; `'transparent'` shows the map. @defaultValue a plain stage */
  background?: string;
  /** Image URL of each actor and enemy, by name. */
  images?: Record<string, string>;
  /** Speed of the animations; 0 shows everything at once. @defaultValue `1` */
  speed?: number;
  /** Show hit points under the opponents. @defaultValue `true` */
  enemyHp?: boolean;
  /** Show the result and the rewards. @defaultValue `true` */
  summary?: boolean;
}

/** A line of the message window. */
export interface SpokenLine {
  /** The text, or its translation key. */
  text: string;
  /** Values of its `{name}` placeholders. */
  values?: Record<string, string | number>;
  /** Who says it: a name of `speakers`, or a name to show. */
  speaker?: string;
  /** Portrait: `'orla calm'` is the image `orla-calm`, else `orla`. */
  portrait?: string;
}

/** Something the message window tells in its own words. */
export type Notice =
  | {
      /** The party got items. */
      type: 'item';
      /** The item. */
      item: ItemName;
      /** How many. */
      count: number;
    }
  | {
      /** Items were handed over. */
      type: 'lost-item';
      /** The item. */
      item: ItemName;
      /** How many. */
      count: number;
    }
  | {
      /** The party got money. */
      type: 'money';
      /** How much. */
      amount: number;
    }
  | {
      /** The bag cannot take it. */
      type: 'bag-full';
      /** The item. */
      item: ItemName;
    }
  | {
      /** The chest holds nothing more. */
      type: 'empty';
    }
  | {
      /** The door is locked. */
      type: 'locked';
    }
  | {
      /** The door opened with a key. */
      type: 'unlocked';
      /** The key. */
      item: ItemName;
    }
  | {
      /** Someone joined. */
      type: 'joined';
      /** The member. */
      id: string;
    }
  | {
      /** The party rested. */
      type: 'restored';
    }
  | {
      /** A member gained levels. */
      type: 'level-up';
      /** What changed. */
      levelUp: LevelUp;
    }
  | {
      /** A quest changed. */
      type: 'quest';
      /** The quest. */
      quest: string;
      /** What happened to it. */
      status: 'started' | 'advanced' | 'completed' | 'failed';
    };

/** Options of an Ink story in the message window. */
export interface StoryOptions {
  /** Knot or stitch to start at. */
  path?: string;
  /** Ink variables set before the first line. */
  vars?: Record<string, string | number | boolean>;
  /** Functions the story calls (`EXTERNAL name()`). */
  bind: Record<string, (...args: never[]) => unknown>;
}

/** The windows of one map: what scripts talk through. */
export interface ScriptView {
  /** The hero waits: the game reads no input while on. */
  block(on: boolean): void;
  /** Shows a line until the player moves on. */
  say(line: SpokenLine): Promise<void>;
  /** Tells something in the kit's own words. */
  notice(notice: Notice): Promise<void>;
  /** Asks for one of several answers; resolves with its index. */
  choose(choices: readonly string[], cancel: number | undefined): Promise<number>;
  /** Plays an Ink story to its end. */
  story(story: object | string, options: StoryOptions): Promise<void>;
  /** Covers the scene, under the message window: `opacity` from 0 to 1. */
  fade(opacity: number, duration: number, color: string): void;
  /** Takes away the line or the choices shown: the script that asked was stopped. */
  cancel(): void;
}

/**
 * The windows a game uses: `rpgScreens` of `@blacklight/rpg/ui`, or your own. Each promise resolves
 * when the player closes the window.
 */
export interface RpgScreens {
  /**
   * The message window of a map. Called once per map, when it starts. `menu` opens the party menu,
   * for a button on touch screens; it is absent when the map has none.
   */
  open(scene: Scene<never>, rpg: Rpg, menu: (() => void) | undefined): ScriptView;
  /** Plays a battle. */
  battle(scene: Scene<never>, battle: Battle, options: BattleViewOptions): Promise<BattleResult>;
  /** Opens a shop. */
  shop(scene: Scene<never>, rpg: Rpg, shop: ShopName): Promise<void>;
  /** Opens the party menu, at a page. */
  menu(scene: Scene<never>, rpg: Rpg, page?: string): Promise<void>;
  /** Opens the save screen. */
  save(scene: Scene<never>, rpg: Rpg): Promise<void>;
}
