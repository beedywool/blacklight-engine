import type {
  ActorName,
  ElementName,
  ItemName,
  SkillName,
  SlotName,
  StatName,
  StatusName,
  TerrainName,
} from './names';

/**
 * Stat values. Missing stats count as 0, except `maxHp`, which every fighter has. Whole numbers:
 * `evasion` and `critical` are percentages, `move` is a number of cells.
 */
export type Stats = Partial<Record<StatName, number>> & {
  /** Hit points when unhurt. */
  maxHp: number;
};

/** Changes to stats from equipment or a status. Flat changes apply first, then percentages. */
export interface StatModifiers {
  /** Added to the stat: `{ attack: 12 }`. */
  add?: Partial<Record<StatName, number>>;
  /** Percent change: `{ attack: 25 }` is a quarter more, `{ speed: -50 }` half. */
  percent?: Partial<Record<StatName, number>>;
}

/**
 * How a fighter takes an element: `weak` (more damage), `resist` (less), `immune` (none), `absorb`
 * (healed instead) or `reflect` (the attacker takes it).
 */
export type Affinity = 'weak' | 'resist' | 'immune' | 'absorb' | 'reflect';

/** Affinity per element; an element left out does normal damage. */
export type Affinities = Partial<Record<ElementName, Affinity>>;

/** An element of damage. */
export interface ElementDefinition {
  /** Name shown to the player. @defaultValue `rpg.elements.<id>.name` in the locale files, else the id */
  name?: string;
  /** CSS color of its damage and icon. */
  color?: string;
}

/** A condition that stays on a fighter for some turns. */
export interface StatusDefinition<Name extends string = StatusName> {
  /** Name shown to the player. @defaultValue `rpg.statuses.<id>.name` in the locale files, else the id */
  name?: string;
  /** One sentence for menus. */
  description?: string;
  /** What it is for the player; `ailment` is what "cure all" removes. @defaultValue `'ailment'` */
  kind?: 'buff' | 'debuff' | 'ailment';
  /** Turns of its bearer before it ends; left out, it stays until cured or the battle ends. */
  duration?: number;
  /** Stat changes while it lasts. */
  stats?: StatModifiers;
  /** Change at the start of each turn of its bearer; negative values hurt. */
  everyTurn?: {
    /** Hit points. */
    hp?: number;
    /** Percent of `maxHp`. */
    hpPercent?: number;
    /** Magic points. */
    mp?: number;
  };
  /**
   * What the bearer cannot do: `act` loses the whole turn (stun, sleep), `skills` leaves attack,
   * items and guard (silence), `move` pins it on the board.
   */
  blocks?: ('act' | 'skills' | 'move')[];
  /** With `blocks: ['act']`, percent of turns lost. @defaultValue `100` */
  blockChance?: number;
  /** Damage from an attack ends it (sleep). */
  endsOnDamage?: boolean;
  /** Statuses removed when this one lands (`haste` cancels `slow`). */
  cancels?: Name[];
  /** The party keeps it after the battle (poison); others end with the battle. */
  persists?: boolean;
  /** Short mark for small chips, one to three letters. @defaultValue first letters of `name` */
  mark?: string;
  /** CSS color of its chip. */
  color?: string;
}

/** Damages the target. */
export interface DamageEffect {
  /** Which effect this is. */
  type: 'damage';
  /** Percent of the attacking stat: 100 is a normal hit. */
  power: number;
  /** Stat of the attacker. @defaultValue `'attack'` */
  stat?: StatName;
  /** Stat of the target that lowers it. @defaultValue `'defense'`, `'resistance'` when `stat` is `'magic'` */
  against?: StatName;
  /** Element; the skill's when left out. */
  element?: ElementName;
  /** Percent chance to hit, before the target's evasion. @defaultValue `100` */
  accuracy?: number;
  /** Percent added to the attacker's critical chance. */
  critical?: number;
  /** Number of hits, each with its own roll. @defaultValue `1` */
  hits?: number;
  /** Percent of the damage given back to the attacker as hit points. */
  drain?: number;
}

/** Restores hit points or magic points. */
export interface HealEffect {
  /** Which effect this is. */
  type: 'heal';
  /** What is restored. @defaultValue `'hp'` */
  resource?: 'hp' | 'mp';
  /** Fixed amount. */
  amount?: number;
  /** Percent of the target's maximum. */
  percent?: number;
  /** Percent of the user's `magic`, for healing spells. */
  power?: number;
}

/** Puts a status on the target. */
export interface StatusEffect {
  /** Which effect this is. */
  type: 'status';
  /** The status. */
  status: StatusName;
  /** Percent chance. @defaultValue `100` */
  chance?: number;
  /** Turns, instead of the status's own duration. */
  duration?: number;
}

/** Removes statuses. */
export interface CureEffect {
  /** Which effect this is. */
  type: 'cure';
  /** The statuses removed; left out, every `ailment`. */
  statuses?: StatusName[];
}

/** Brings a fallen fighter back. Use it with `target: 'fallen-ally'`. */
export interface ReviveEffect {
  /** Which effect this is. */
  type: 'revive';
  /** Percent of `maxHp` it comes back with. */
  percent: number;
}

/** One thing a skill or an item does to each target, in order. */
export type Effect = DamageEffect | HealEffect | StatusEffect | CureEffect | ReviveEffect;

/** Who a skill or an item can be used on. */
export type TargetRule =
  'enemy' | 'all-enemies' | 'random-enemy' | 'ally' | 'all-allies' | 'self' | 'fallen-ally';

/** Reach on a tactics board, in cells walked without turning back (no diagonals). */
export interface CellRange {
  /** Closest cell; 2 for a bow that cannot hit next to it. @defaultValue `1` */
  min?: number;
  /** Farthest cell. */
  max: number;
}

/** What skills and usable items share. */
export interface UseDefinition {
  /** Who it can be used on. */
  target: TargetRule;
  /** What it does to each target, in order. */
  effects: Effect[];
  /**
   * Reach on a tactics board; without a board it is ignored. `all-enemies` and `all-allies` touch
   * everyone inside it. @defaultValue `{ max: 1 }`, and no limit for the `all-` rules
   */
  range?: CellRange;
  /** On a tactics board, also touches the targets this many cells around the one chosen. */
  area?: number;
}

/** A skill, spell or weapon attack. */
export interface SkillDefinition extends UseDefinition {
  /** Name shown to the player. @defaultValue `rpg.skills.<id>.name` in the locale files, else the id */
  name?: string;
  /** One sentence for menus. */
  description?: string;
  /** Element of its damage effects. */
  element?: ElementName;
  /** What using it costs. */
  cost?: {
    /** Magic points. */
    mp?: number;
    /** Hit points; it cannot take the last one. */
    hp?: number;
  };
  /** Turns of its user before it can be used again. */
  cooldown?: number;
  /** With the `rounds` turn order, higher goes first whatever the speed. @defaultValue `0` */
  priority?: number;
}

/** Equipment data of an item. */
export interface EquipDefinition {
  /** Slot it goes in. */
  slot: SlotName;
  /** Stat changes while worn. */
  stats?: StatModifiers;
  /** Affinities while worn; they win over the wearer's own. */
  affinities?: Affinities;
  /** Statuses that cannot land on the wearer. */
  immunities?: StatusName[];
  /** Skills usable while worn. */
  skills?: SkillName[];
  /** Skill used by the wearer's plain attack (a bow's range, a fire sword's element). */
  attack?: SkillName;
  /** Who can wear it. @defaultValue everyone */
  actors?: ActorName[];
}

/** An item: something to use, to wear or to keep. */
export interface ItemDefinition {
  /** Name shown to the player. @defaultValue `rpg.items.<id>.name` in the locale files, else the id */
  name?: string;
  /** One sentence for menus. */
  description?: string;
  /** Price in shops; left out, shops do not buy it. */
  price?: number;
  /** Most of it one bag holds. @defaultValue `99` */
  stack?: number;
  /** A quest item: never sold, dropped or used up. */
  key?: boolean;
  /** What using it does. */
  use?: UseDefinition & {
    /** Where it can be used. @defaultValue `'anywhere'` */
    where?: 'anywhere' | 'battle' | 'menu';
    /** Stays in the bag after use. */
    keep?: boolean;
  };
  /** Makes it wearable. */
  equip?: EquipDefinition;
}

/** What party members and enemies share. */
export interface FighterDefinition {
  /** Name shown to the player. @defaultValue `rpg.actors.<id>.name` or `rpg.enemies.<id>.name` in the locale files, else the id */
  name?: string;
  /** Stats at its level, without equipment. */
  stats: Stats;
  /** Skills it knows. */
  skills?: SkillName[];
  /** Skill used by its plain attack. @defaultValue one hit at 100 % of `attack` */
  attack?: SkillName;
  /** How it takes each element. */
  affinities?: Affinities;
  /** Statuses that cannot land on it. */
  immunities?: StatusName[];
}

/** Someone who can join the party. `stats` are those of level 1. */
export interface ActorDefinition extends FighterDefinition {
  /**
   * What each level adds to a stat: `{ maxHp: 6, attack: 1.5 }`. Fractions add up and the stat is
   * rounded down.
   */
  growth?: Partial<Record<StatName, number>>;
  /** Skills learned on reaching a level. */
  learns?: {
    /** The level. */
    level: number;
    /** The skill. */
    skill: SkillName;
  }[];
  /** What it wears when it joins. */
  equipment?: Partial<Record<SlotName, ItemName>>;
}

/** When an {@link AiRule} may be picked; every condition given must hold. */
export interface AiCondition {
  /** Its own hit points are at or under this percent. */
  hpBelow?: number;
  /** Its own hit points are over this percent. */
  hpAbove?: number;
  /** From its n-th turn on, the first one being 1. */
  fromTurn?: number;
  /** Only every n-th of its turns. */
  everyTurns?: number;
  /** An ally (or itself) is at or under this percent of its hit points. */
  allyBelow?: number;
  /** An ally has fallen. */
  allyFallen?: boolean;
  /** It is the last one standing on its side. */
  alone?: boolean;
  /** Keeps only targets that do not have this status. */
  targetWithout?: StatusName;
}

/** One row of an enemy's action table. */
export interface AiRule {
  /** Skill to use; left out, see `action`. */
  skill?: SkillName;
  /** Plain action when there is no `skill`. @defaultValue `'attack'` */
  action?: 'attack' | 'guard' | 'flee';
  /** Chance against the other rules that can be used now. @defaultValue `1` */
  weight?: number;
  /** When it can be picked. */
  when?: AiCondition;
  /**
   * Which target: `weakest` has the fewest hit points, `strongest` the highest attack, `exposed`
   * is weak to the skill's element when there is one. @defaultValue `'random'`
   */
  prefer?: 'random' | 'weakest' | 'strongest' | 'exposed';
}

/** Something an enemy leaves behind. */
export interface DropDefinition {
  /** The item. */
  item: ItemName;
  /** Percent chance. @defaultValue `100` */
  chance?: number;
  /** How many. @defaultValue `1` */
  count?: number;
}

/** An enemy. */
export interface EnemyDefinition extends FighterDefinition {
  /** Level shown to the player. */
  level?: number;
  /**
   * What it does: a table of weighted rules, or the name of a function in the battle's rules.
   * @defaultValue a plain attack every turn
   */
  ai?: AiRule[] | string;
  /** Experience for the party when it falls. */
  experience?: number;
  /** Money for the party when it falls. */
  money?: number;
  /** Items it can leave. */
  drops?: DropDefinition[];
}

/** A kind of ground on a tactics board. */
export interface TerrainDefinition {
  /** Name shown to the player. @defaultValue `rpg.terrains.<id>.name` in the locale files, else the id */
  name?: string;
  /** Movement spent to enter a cell; `'blocked'` stops everyone. @defaultValue `1` */
  cost?: number | 'blocked';
  /** Percent less damage taken there. */
  defense?: number;
  /** Percent added to evasion there. */
  evasion?: number;
  /** Percent of `maxHp` restored at the start of a turn there; negative hurts. */
  heal?: number;
}

/** Every definition of a game, checked together by {@link defineRpg}. */
export interface RpgData {
  /** Elements by name. */
  readonly elements: Readonly<Record<string, ElementDefinition>>;
  /** Statuses by name. */
  readonly statuses: Readonly<Record<string, StatusDefinition<string>>>;
  /** Skills by name. */
  readonly skills: Readonly<Record<string, SkillDefinition>>;
  /** Items by name. */
  readonly items: Readonly<Record<string, ItemDefinition>>;
  /** Party members by name. */
  readonly actors: Readonly<Record<string, ActorDefinition>>;
  /** Enemies by name. */
  readonly enemies: Readonly<Record<string, EnemyDefinition>>;
  /** Terrains by name. */
  readonly terrains: Readonly<Record<string, TerrainDefinition>>;
}

/** A status on someone, in a save or in a battle. */
export interface StatusState {
  /** The status. */
  status: StatusName;
  /** Turns left; left out, it stays until cured. */
  turns?: number;
}

/** A cell's terrain by name, row by row: the data of a tactics board. */
export interface BoardDefinition {
  /** Width in cells. */
  columns: number;
  /** Height in cells. */
  rows: number;
  /** Terrain of each cell, row by row from the top left. */
  terrain: TerrainName[];
  /** Height of each cell, in the map's pixels; flat when left out. */
  heights?: number[];
  /** Largest difference of height one step can climb or go down. @defaultValue no limit */
  maxStep?: number;
}
