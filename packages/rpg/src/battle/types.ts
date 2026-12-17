import type { Cell } from '@blacklight/core';
import type {
  Affinities,
  Affinity,
  AiRule,
  BoardDefinition,
  DamageEffect,
  ElementName,
  ItemName,
  SkillName,
  Stats,
  StatusName,
  StatusState,
} from '../model/index';

/** One of the two sides of a battle. In a duel, player 1 is `party` and player 2 `enemies`. */
export type BattleSide = 'party' | 'enemies';

/**
 * Who acts when:
 *
 * - `speed`: each round, everyone once, fastest first;
 * - `gauge`: a gauge fills with speed and the first full one acts, so a fighter twice as fast acts
 *   twice as often. Time only runs between turns: nobody loses a turn by thinking;
 * - `rounds`: everyone picks a command first, then the round plays out by priority and speed;
 * - `phases`: a side moves all its units in any order, then the other side (tactics).
 */
export type TurnOrder = 'speed' | 'gauge' | 'rounds' | 'phases';

/** A fighter as the battle starts. Plain data: it can come from a save or from the network. */
export interface BattleUnitSetup {
  /** Unique in the battle. */
  id: string;
  /** Name shown to the player. */
  name: string;
  /** Its definition (actor or enemy): rewards and the default picture are found with it. */
  actor?: string;
  /** Level shown to the player. @defaultValue `1` */
  level?: number;
  /** Stats with equipment, without statuses. */
  stats: Stats;
  /** Hit points now. @defaultValue `stats.maxHp` */
  hp?: number;
  /** Magic points now. @defaultValue `stats.maxMp` */
  mp?: number;
  /** Skills it can use. */
  skills?: SkillName[];
  /** Skill used by its plain attack. */
  attack?: SkillName;
  /** How it takes each element. */
  affinities?: Affinities;
  /** Statuses that cannot land on it. */
  immunities?: StatusName[];
  /** Statuses it starts with. */
  statuses?: StatusState[];
  /** Plays by itself with this table, or this function of the rules. Left out, a player decides. */
  ai?: AiRule[] | string;
  /** Where it stands on the board. */
  cell?: Cell;
}

/** A fighter during the battle. */
export interface BattleUnit {
  /** Unique in the battle. */
  id: string;
  /** Name shown to the player. */
  name: string;
  /** Its side. */
  side: BattleSide;
  /** Its definition (actor or enemy), if any. */
  actor: string | null;
  /** Level shown to the player. */
  level: number;
  /** Stats without statuses; `battle.stats(id)` has them applied. */
  base: Stats;
  /** Hit points; 0 is fallen. */
  hp: number;
  /** Magic points. */
  mp: number;
  /** Skills it can use. */
  skills: SkillName[];
  /** Skill of its plain attack; `null` for the built-in one. */
  attack: SkillName | null;
  /** How it takes each element. */
  affinities: Affinities;
  /** Statuses that cannot land on it. */
  immunities: StatusName[];
  /** Statuses on it, oldest first. */
  statuses: StatusState[];
  /** Plays by itself when not `null`. */
  ai: AiRule[] | string | null;
  /** Takes half damage until its next turn. */
  guarding: boolean;
  /** Knocked down by a weakness or a critical hit (`oneMore`), until its next turn. */
  down: boolean;
  /** Left the battle. */
  fled: boolean;
  /** Turns it has had. */
  turns: number;
  /** Turns before each skill can be used again; skills that can be used are left out. */
  cooldowns: Partial<Record<SkillName, number>>;
  /** `gauge` order: 0 to 1000. */
  gauge: number;
  /** Has walked this turn. */
  moved: boolean;
  /** `phases` order: is done for this phase. */
  acted: boolean;
  /** Where it stands on the board, `null` without one. */
  cell: Cell | null;
}

/** What a unit does. `unit` and `target` are unit ids. */
export type UnitAction =
  | {
      /** Plain attack. */
      type: 'attack';
      /** Who acts. */
      unit: string;
      /** Who is hit; left out when the attack's skill needs no target. */
      target?: string;
    }
  | {
      /** A skill. */
      type: 'skill';
      /** Who acts. */
      unit: string;
      /** The skill. */
      skill: SkillName;
      /** On whom; left out for `self`, `all-` and `random-` rules. */
      target?: string;
    }
  | {
      /** An item of its side's bag. */
      type: 'item';
      /** Who acts. */
      unit: string;
      /** The item. */
      item: ItemName;
      /** On whom; left out for `self`, `all-` and `random-` rules. */
      target?: string;
    }
  | {
      /** Half damage until its next turn. */
      type: 'guard';
      /** Who acts. */
      unit: string;
    }
  | {
      /** Tries to leave: the party leaves together, an enemy alone. */
      type: 'flee';
      /** Who acts. */
      unit: string;
    }
  | {
      /** Walks; the unit can still act afterwards. */
      type: 'move';
      /** Who acts. */
      unit: string;
      /** The cell to stop on. */
      to: Cell;
    }
  | {
      /** Ends its turn. */
      type: 'wait';
      /** Who acts. */
      unit: string;
    }
  | {
      /** Plays by itself: its table, or a plain attack. */
      type: 'auto';
      /** Who acts. */
      unit: string;
    };

/** Why a side gives up, shown to the player. */
export type ForfeitReason = 'surrender' | 'disconnected' | 'timeout' | 'invalid' | 'desync';

/** One entry of the battle's log: what a unit does, or a step of the battle itself. */
export type BattleAction =
  | UnitAction
  | {
      /** `rounds` order: plays the next command of the round. */
      type: 'resolve';
    }
  | {
      /** `phases` order: the side is done. */
      type: 'end-phase';
      /** The side. */
      side: BattleSide;
    }
  | {
      /** The side gives up. */
      type: 'forfeit';
      /** The side. */
      side: BattleSide;
      /** Why. @defaultValue `'surrender'` */
      reason?: ForfeitReason;
    }
  | {
      /** Stops the battle without a winner (an online duel whose sides disagree). */
      type: 'abort';
      /** Why. */
      reason: ForfeitReason;
    }
  | {
      /** Mixes a value into the random generator; online duels use it so nobody knows the next roll. */
      type: 'entropy';
      /** Any text. */
      value: string;
    };

/** What a unit is about to do, before a target is picked. */
export type BattleCommand =
  | {
      /** Plain attack. */
      type: 'attack';
    }
  | {
      /** A skill. */
      type: 'skill';
      /** The skill. */
      skill: SkillName;
    }
  | {
      /** An item. */
      type: 'item';
      /** The item. */
      item: ItemName;
    };

/** What the battle waits for (`battle.next`). */
export type BattleTurn =
  | {
      /** This unit acts. */
      type: 'unit';
      /** Its side. */
      side: BattleSide;
      /** The unit, alone in the list. */
      units: string[];
    }
  | {
      /** One of these units acts, or the side ends its phase. */
      type: 'phase';
      /** The side playing. */
      side: BattleSide;
      /** Units that can still act. */
      units: string[];
    }
  | {
      /** Each of these units, of both sides, picks a command for the round. */
      type: 'choose';
      /** Units without a command. */
      units: string[];
    }
  | {
      /** Commands are in: `resolve` plays them one by one. */
      type: 'resolve';
      /** Units left to play, in order. */
      units: string[];
    };

/** Why an action is refused. */
export type RefusalCode =
  | 'battle-over'
  | 'unknown-unit'
  | 'not-its-turn'
  | 'fallen'
  | 'unknown-skill'
  | 'unknown-item'
  | 'blocked'
  | 'cost'
  | 'cooldown'
  | 'no-item'
  | 'target-needed'
  | 'bad-target'
  | 'out-of-range'
  | 'no-board'
  | 'already-moved'
  | 'unreachable'
  | 'no-flee'
  | 'bad-action';

/** A refused action: a code to branch on, a sentence to show or log. */
export interface Refusal {
  /** Machine-readable reason. */
  code: RefusalCode;
  /** What is wrong and what would be accepted. */
  message: string;
}

/** How a battle ended. */
export interface BattleResult {
  /** For the party: `won`, `lost`, `fled`, or `draw` (round limit, stopped battle). */
  outcome: 'won' | 'lost' | 'fled' | 'draw';
  /** The side left standing, `null` for `fled` and `draw`. */
  winner: BattleSide | null;
  /** Set when a side gave up, or the battle was stopped, instead of fought to the end. */
  reason: ForfeitReason | null;
  /** Rounds played. */
  rounds: number;
  /** What the party gains; all zero unless it won. */
  rewards: {
    /** Experience of the fallen enemies, for the whole party. */
    experience: number;
    /** Money of the fallen enemies. */
    money: number;
    /** Items they left. */
    items: {
      /** The item. */
      item: ItemName;
      /** How many. */
      count: number;
    }[];
  };
  /** The party after the battle: the caller writes it back. */
  party: {
    /** Unit id. */
    id: string;
    /** Hit points left; 0 is fallen. */
    hp: number;
    /** Magic points left. */
    mp: number;
    /** Statuses that stay after battles (`persists`). */
    statuses: StatusState[];
  }[];
  /** Items the party used up. */
  itemsUsed: {
    /** The item. */
    item: ItemName;
    /** How many. */
    count: number;
  }[];
}

/** What happened during an action, in order: what a view animates. Ids are unit ids. */
export type BattleEvent =
  | {
      /** A new round. */
      type: 'round';
      /** Its number, from 1. */
      round: number;
    }
  | {
      /** A side starts its phase. */
      type: 'phase';
      /** The side. */
      side: BattleSide;
    }
  | {
      /** A unit starts its turn. */
      type: 'turn';
      /** The unit. */
      unit: string;
    }
  | {
      /** A unit picked its command for the round; which one stays in the state. */
      type: 'command';
      /** The unit. */
      unit: string;
    }
  | {
      /** A unit acts; what it causes follows. */
      type: 'action';
      /** The unit. */
      unit: string;
      /** What it does (an `auto` shows what was picked). */
      action: UnitAction;
      /** Everyone it touches. */
      targets: string[];
    }
  | {
      /** A unit walks. */
      type: 'move';
      /** The unit. */
      unit: string;
      /** Cell it leaves. */
      from: Cell;
      /** Cells walked, the last one being where it stops. */
      path: Cell[];
    }
  | {
      /** Hit points lost. */
      type: 'damage';
      /** Who is hurt. */
      unit: string;
      /** Who did it, `null` for a status or the ground. */
      source: string | null;
      /** Hit points lost. */
      amount: number;
      /** Hit points left. */
      hp: number;
      /** Critical hit. */
      critical: boolean;
      /** Affinity that changed the damage. */
      affinity: Affinity | null;
      /** Element, if any. */
      element: ElementName | null;
      /** Status that did it, if any. */
      status: StatusName | null;
    }
  | {
      /** Hit points or magic points gained. */
      type: 'heal';
      /** Who gains. */
      unit: string;
      /** Which points. */
      resource: 'hp' | 'mp';
      /** How many. */
      amount: number;
      /** Points after it. */
      value: number;
    }
  | {
      /** Magic points spent or lost. */
      type: 'spend';
      /** Who. */
      unit: string;
      /** Magic points left. */
      mp: number;
      /** Hit points left, when the skill costs some. */
      hp: number;
    }
  | {
      /** An attack missed. */
      type: 'miss';
      /** Who avoided it. */
      unit: string;
    }
  | {
      /** An attack does nothing to this unit (`immune`), or goes back to its author (`reflect`). */
      type: 'no-effect';
      /** The unit. */
      unit: string;
      /** Why. */
      affinity: 'immune' | 'reflect';
    }
  | {
      /** A status lands. */
      type: 'status';
      /** The unit. */
      unit: string;
      /** The status. */
      status: StatusName;
      /** Turns left, `null` until cured. */
      turns: number | null;
    }
  | {
      /** A status could not land. */
      type: 'status-resisted';
      /** The unit. */
      unit: string;
      /** The status. */
      status: StatusName;
    }
  | {
      /** A status ends. */
      type: 'status-ended';
      /** The unit. */
      unit: string;
      /** The status. */
      status: StatusName;
    }
  | {
      /** A status costs the unit its turn. */
      type: 'skipped';
      /** The unit. */
      unit: string;
      /** The status. */
      status: StatusName;
    }
  | {
      /** A command could not be played (its target is gone, its cost is not there any more). */
      type: 'failed';
      /** The unit. */
      unit: string;
      /** Why. */
      code: RefusalCode;
    }
  | {
      /** A unit guards. */
      type: 'guard';
      /** The unit. */
      unit: string;
    }
  | {
      /** Knocked down. */
      type: 'down';
      /** The unit. */
      unit: string;
    }
  | {
      /** Acts again (`oneMore`). */
      type: 'one-more';
      /** The unit. */
      unit: string;
    }
  | {
      /** Falls. */
      type: 'defeated';
      /** The unit. */
      unit: string;
    }
  | {
      /** Comes back. */
      type: 'revived';
      /** The unit. */
      unit: string;
      /** Hit points it comes back with. */
      hp: number;
    }
  | {
      /** Tried to leave. */
      type: 'flee';
      /** The unit. */
      unit: string;
      /** Whether it worked. */
      success: boolean;
    }
  | {
      /** The battle is over. */
      type: 'end';
      /** How. */
      result: BattleResult;
    };

/** How many of each item a side has. */
export type ItemCounts = Partial<Record<ItemName, number>>;

/** A battle before its first turn: plain data, kept in the log so a replay needs nothing else. */
export interface BattleSetup {
  /** Seed of every roll. */
  seed: string;
  /** Who acts when. */
  order: TurnOrder;
  /** Hitting a weakness or a critical hit knocks down and gives another turn. */
  oneMore: boolean;
  /** Units may try to leave. */
  flee: boolean;
  /** Side that starts with the `phases` order. */
  first: BattleSide;
  /** The battle is a draw after this many rounds. */
  maxRounds: number;
  /** Items each side can use. */
  items: {
    /** The party's bag. */
    party: ItemCounts;
    /** The other side's. */
    enemies: ItemCounts;
  };
  /** Ground, `null` face to face. */
  board: BoardDefinition | null;
  /** The party. */
  party: BattleUnitSetup[];
  /** The other side. */
  enemies: BattleUnitSetup[];
}

/** The whole state of a battle, plain JSON. Equal states have equal checksums on every machine. */
export interface BattleState {
  /** State of the random generator. */
  random: [number, number, number, number];
  /** Round, from 1. */
  round: number;
  /** Fighters, the party first; the order never changes. */
  units: BattleUnit[];
  /** Items left to each side. */
  items: {
    /** The party's bag. */
    party: ItemCounts;
    /** The other side's. */
    enemies: ItemCounts;
  };
  /** Unit that acts (`speed` and `gauge`). */
  active: string | null;
  /** Units still to act this round, in order (`speed` and `rounds`). */
  queue: string[];
  /** Commands picked for this round (`rounds`). */
  commands: UnitAction[];
  /** Side playing (`phases`). */
  phase: BattleSide | null;
  /** Turns taken since the round began (`gauge`). */
  turnsInRound: number;
  /** Failed tries to leave. */
  fleeAttempts: number;
  /** How it ended, `null` while it goes on. */
  result: BattleResult | null;
}

/** A battle that can be played again: the setup and every action, in order. */
export interface BattleLog {
  /** Format version. */
  version: 1;
  /** The battle before its first turn. */
  setup: BattleSetup;
  /** Every action, in order. */
  actions: BattleAction[];
}

/** What a custom damage formula reads. */
export interface DamageContext {
  /** Who attacks. */
  attacker: Readonly<BattleUnit>;
  /** Who is hit. */
  target: Readonly<BattleUnit>;
  /** The effect: `power`, `element`… */
  effect: Readonly<DamageEffect>;
  /** The attacking stat, statuses included. */
  attack: number;
  /** The defending stat, statuses included. */
  defense: number;
}
