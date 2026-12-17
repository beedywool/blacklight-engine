import { EventBus, type Cell, type Game, type GameState, type SceneName } from '@blacklight/core';
import { createBattle, memberUnit } from './battle/index';
import type { Battle, BattleOptions, BattleResult, ItemCounts } from './battle/index';
import type { EventScript } from './events/context';
import type { Place } from './events/place';
import { maps } from './events/registry';
import type { BattleViewOptions, RpgScreens } from './events/screens';
import { Bag } from './inventory/bag';
import { Shop, checkShops, type ShopDefinition } from './inventory/shop';
import type { UseOutcome } from './inventory/use';
import type {
  ActorName,
  ItemName,
  PartyMember,
  QuestName,
  RpgData,
  ShopName,
  SlotName,
} from './model/index';
import { levelRules, type LevelRules } from './party/levels';
import { Party, type LevelUp } from './party/party';
import type { ConditionContext } from './quests/condition';
import { checkQuests, type QuestList, type QuestReward } from './quests/define';
import { QuestLog } from './quests/log';

/** How someone who speaks is shown. */
export interface SpeakerDefinition {
  /** Name plate, or its translation key. @defaultValue `speakers.<id>` in the locale files, else the id */
  name?: string;
  /** CSS color of the name plate. */
  color?: string;
  /** Portrait shown when a line names none: `'orla calm'`, the image `orla-calm` or `orla`. */
  portrait?: string;
}

/** What a new game starts with. */
export interface RpgStart {
  /** The party: actor names, or actors with a level or a name. */
  party?: (
    | ActorName
    | {
        /** The actor. */
        actor: ActorName;
        /** @defaultValue `1` */
        level?: number;
        /** Name given by the player. */
        name?: string;
      }
  )[];
  /** Items in the bag. */
  items?: ItemCounts;
  /** Money. @defaultValue `0` */
  money?: number;
  /** Scene of the first map, for {@link Rpg.newGame}. */
  map?: SceneName;
  /** Spawn of the first map. @defaultValue its default one */
  spawn?: string;
}

/** The rules and the content of a game: what {@link setupRpg} takes. */
export interface RpgConfig {
  /** Items, skills, actors, enemies… from `defineRpg`. */
  data: RpgData;
  /** Quests, from `defineQuests`. */
  quests?: QuestList;
  /** Shops, from `defineShops`. */
  shops?: Readonly<Record<string, ShopDefinition>>;
  /** Scripts every map can use, from `defineScripts`. A map adds its own in `startMap`. */
  scripts?: Readonly<Record<string, EventScript>>;
  /** People who speak, by the name used in `say`. */
  speakers?: Readonly<Record<string, SpeakerDefinition>>;
  /** What a new game starts with. */
  start?: RpgStart;
  /** Levels and experience. */
  levels?: LevelRules;
  /** Members who fight. @defaultValue `4` */
  partySize?: number;
  /** How `startBattle` shows battles; each battle can change it. */
  battle?: BattleViewOptions;
  /** Scene shown when a battle is lost. @defaultValue the party gets up with 1 hit point */
  gameOver?: SceneName;
  /** The menu has a page to save on. Turn it off for a game with save points. @defaultValue `true` */
  saveAnywhere?: boolean;
  /** The windows: `rpgScreens` of `@blacklight/rpg/ui`. Without it, texts are skipped. */
  screens?: RpgScreens;
}

/** Events of `rpg.events`. */
export interface RpgEvents {
  /** The bag changed. */
  item: {
    /** The item. */
    item: ItemName;
    /** How many came in, negative when they went out. */
    change: number;
    /** How many there are now. */
    count: number;
  };
  /** An item was used outside a battle. */
  used: {
    /** The item. */
    item: ItemName;
    /** What it did. */
    outcomes: UseOutcome[];
  };
  /** Someone put something on or took it off. */
  equipped: {
    /** The member. */
    id: string;
    /** The slot. */
    slot: SlotName;
    /** What is worn now. */
    item: ItemName | undefined;
  };
  /** Someone joined the party. */
  joined: {
    /** The member. */
    id: string;
  };
  /** Someone left the party. */
  left: {
    /** Who it was. */
    id: string;
  };
  /** A member gained levels. */
  'level-up': LevelUp;
  /** A battle was applied to the party. */
  battle: {
    /** How it ended. */
    result: BattleResult;
  };
  /** A quest started. */
  'quest-started': {
    /** The quest. */
    quest: QuestName;
    /** Its first step. */
    step: string;
  };
  /** A quest went to another step. */
  'quest-advanced': {
    /** The quest. */
    quest: QuestName;
    /** The step it is at. */
    step: string;
  };
  /** A quest was completed and its reward given. */
  'quest-completed': {
    /** The quest. */
    quest: QuestName;
    /** What was given. */
    reward: QuestReward;
    /** Members who gained a level from it. */
    levelUps: LevelUp[];
  };
  /** A quest failed. */
  'quest-failed': {
    /** The quest. */
    quest: QuestName;
  };
}

/** What the kit keeps in `game.state`, under `rpg:`. */
export interface RpgState {
  /** Members, in order. */
  party: PartyMember[];
  /** Piles of the bag. */
  bag: Partial<Record<string, number>>;
  /** Money. */
  money: number;
  /** Where the hero is. */
  place: Place;
}

/** What a battle changed, from {@link Rpg.applyBattle}. */
export interface BattleGains {
  /** Members who gained a level. */
  levelUps: LevelUp[];
}

/** Options of {@link Rpg.createBattle}: those of `createBattle` the party does not decide. */
export type RpgBattleOptions = Partial<Omit<BattleOptions, 'party' | 'enemies' | 'items'>> & {
  /**
   * With a `board`, where the members start, in the order of the party. Those without a cell stay
   * out of the battle.
   */
  cells?: readonly Cell[];
};

const instances = new WeakMap<Game, Rpg>();

/**
 * The RPG of a running game: party, bag, money, quests, shops, saved place. Everything it holds is
 * in `game.state`, so saves, snapshots and rollback carry it. Made by {@link setupRpg}, found
 * again with {@link rpgOf}.
 *
 * @example
 * ```ts
 * const rpg = rpgOf(this.game);
 * rpg.money += 20;
 * rpg.bag.add('potion');
 * rpg.events.on('quest-completed', ({ quest }) => console.log('Done:', quest));
 * ```
 */
export class Rpg {
  /** What happens: items, levels, quests. Achievements listen here. */
  readonly events = new EventBus<RpgEvents>();
  /** The party. */
  readonly party: Party;
  /** What it carries. */
  readonly bag: Bag;
  /** Its quests. */
  readonly quests: QuestLog;
  /** @internal Values of the kit in `game.state`. */
  readonly store: GameState<RpgState>;
  /** @internal What conditions read. */
  readonly context: ConditionContext;
  /** Content and rules, as given to {@link setupRpg}. */
  config!: RpgConfig;
  /** @internal */
  levels!: Required<LevelRules>;

  /** @internal Use {@link setupRpg}. */
  constructor(
    /** The game it belongs to. */
    readonly game: Game,
    config: RpgConfig,
  ) {
    this.store = game.state.scope<RpgState>('rpg');
    this.party = new Party(this);
    this.bag = new Bag(this);
    this.quests = new QuestLog(this);
    const self = this as Rpg;
    this.context = {
      state: game.state,
      count: (item) => self.bag.count(item),
      quest: (name) => self.quests.status(name as QuestName),
      get money() {
        return self.money;
      },
      get level() {
        return Math.max(0, ...self.party.members.map((m) => m.level));
      },
    };
    this.configure(config);
    game.state.events.on('change', ({ cause, key }) => {
      if (cause === 'set' && key !== 'rpg:place') this.quests.check();
    });
    game.save.events.on('loaded', () => this.resume());
  }

  /** @internal Takes new definitions (hot reload) and keeps what the party has. */
  configure(config: RpgConfig): void {
    if (config === this.config) return;
    checkQuests(config.quests ?? {}, config.data);
    checkShops(config.shops ?? {}, config.data);
    this.config = config;
    this.levels = levelRules(config.levels);
    const { start = {} } = config;
    // Defaults, not values: a new game has them without a call, and saves hold only what changed.
    this.store.define({
      money: start.money ?? 0,
      bag: { ...start.items },
      party: (start.party ?? []).map((who) => {
        const { actor, ...options } =
          typeof who === 'string' ? { actor: who } : (who as { actor: ActorName });
        return this.party.create(actor, options);
      }),
    });
  }

  /** Definitions of the game: `rpg.data.items.potion`. */
  get data(): RpgData {
    return this.config.data;
  }

  /** Money of the party, never under 0. */
  get money(): number {
    return this.store.get('money', 0);
  }
  set money(value: number) {
    this.store.set('money', Math.max(0, Math.floor(value)));
  }

  /** Pays, when there is enough. `false` when there is not, and nothing is taken. */
  pay(amount: number): boolean {
    if (this.money < amount) return false;
    this.money -= amount;
    return true;
  }

  /** A shop of the game. */
  shop(name: ShopName): Shop {
    return new Shop(this, name);
  }

  /**
   * A battle between the active party and a troop, with the items of the bag. Show it with
   * `playBattle`, then give its result to {@link Rpg.applyBattle}. Scripts do both with
   * `startBattle`.
   *
   * @example
   * ```ts
   * const battle = rpg.createBattle(['moth', 'moth'], { seed: this.random.int(0, 1e9) });
   * rpg.applyBattle(await playBattle(this, battle));
   * ```
   *
   * On a board, `cells` says where the members start:
   *
   * ```ts
   * const battle = rpg.createBattle([{ enemy: 'moth', cell: { column: 8, row: 3 } }], {
   *   board: boardFromTilemap(ridge, { 2: 'forest' }, 'plain'),
   *   cells: [{ column: 1, row: 3 }, { column: 1, row: 5 }],
   * });
   * ```
   */
  createBattle(enemies: BattleOptions['enemies'], options: RpgBattleOptions = {}): Battle {
    const { cells, ...rules } = options;
    const items: Record<string, number> = {};
    for (const { item, count, definition } of this.bag.entries())
      if (definition.use && definition.use.where !== 'menu') items[item] = count;
    return createBattle(this.data, {
      seed: this.game.random.int(0, 1e9),
      ...rules,
      enemies,
      items,
      party: this.party.active
        .slice(0, cells?.length)
        .map((m, i) =>
          memberUnit(this.data, m, this.party.baseStats(m.id), cells && { cell: cells[i] }),
        ),
    });
  }

  /**
   * Writes the end of a battle back: points and statuses of the members, items used, and when it
   * was won, money, items and experience.
   */
  applyBattle(result: BattleResult): BattleGains {
    for (const { item, count } of result.itemsUsed)
      this.bag.take(item, Math.min(count, this.bag.count(item)));
    for (const { id, hp, mp, statuses } of result.party)
      if (this.party.find(id)) this.party.update(id, { hp, mp, statuses });
    const { money, items, experience } = result.rewards;
    if (money > 0) this.money += money;
    for (const { item, count } of items) this.bag.add(item, count);
    const levelUps = experience > 0 ? this.party.gainExperience(experience) : [];
    this.events.emit('battle', { result });
    return { levelUps };
  }

  /**
   * Starts over: the party, the bag, the quests and the rest of `game.state` as at the beginning,
   * then the first map (`start.map`).
   */
  async newGame(): Promise<void> {
    this.halt();
    this.game.save.reset();
    const { map, spawn } = this.config.start ?? {};
    if (map !== undefined)
      await this.game.goto(map, spawn === undefined ? {} : { spawn }, { transition: 'fade' });
  }

  /** The old map still runs under the transition: it must not act on the new state. */
  private halt(): void {
    if (this.game.scene) maps.get(this.game.scene)?.halt();
  }

  /**
   * Goes to the map and the cell the save was made at. Called by itself when a save is loaded.
   * `false` when the save holds no place.
   */
  resume(): boolean {
    const place = this.store.get('place');
    if (!place) return false;
    this.halt();
    const { map, column, row, facing } = place;
    void this.game.goto(
      map as SceneName,
      { spawn: { column, row }, facing },
      { transition: 'fade' },
    );
    return true;
  }
}

/**
 * Gives a game its RPG, once: later calls return the same one, with the new definitions when the
 * data changed (hot reload). Call it before the first map or the first menu; every scene can.
 *
 * @example
 * ```ts
 * // data/rpg.ts
 * import { setupRpg, type RpgConfig } from '@blacklight/rpg';
 * import { rpgScreens } from '@blacklight/rpg/ui';
 *
 * const config: RpgConfig = {
 *   data,
 *   quests,
 *   shops,
 *   start: { party: ['noor'], money: 50, items: { potion: 2 }, map: 'village' },
 *   screens: rpgScreens,
 * };
 * export const startRpg = (game: Game) => setupRpg(game, config);
 * ```
 */
export function setupRpg(game: Game, config: RpgConfig): Rpg {
  const there = instances.get(game);
  if (there) {
    there.configure(config);
    return there;
  }
  const rpg = new Rpg(game, config);
  instances.set(game, rpg);
  return rpg;
}

/**
 * The RPG of a game.
 *
 * @throws Error when {@link setupRpg} was not called.
 *
 * @example
 * ```ts
 * import { rpgOf } from '@blacklight/rpg';
 *
 * if (rpgOf(this.game).bag.has('rope')) this.lowerRope();
 * ```
 */
export function rpgOf(game: Game): Rpg {
  const rpg = instances.get(game);
  if (!rpg)
    throw new Error(
      'This game has no RPG yet: call setupRpg(this.game, config) in the first scene, or pass `rpg: config` to startMap().',
    );
  return rpg;
}
