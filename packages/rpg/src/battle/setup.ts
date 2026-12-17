// @blacklight-deterministic
import type { Cell } from '@blacklight/core';
import { checkAi, checkBoard, requireName } from '../model/define';
import {
  applyModifiers,
  mergeAffinities,
  type BoardDefinition,
  type EnemyName,
  type PartyMember,
  type RpgData,
  type Stats,
} from '../model/index';
import { Battle } from './battle';
import { cellIndex, enterCost, inside } from './board';
import type { BattleRules } from './rules';
import type { BattleSetup, BattleSide, BattleUnitSetup, ItemCounts, TurnOrder } from './types';

/** An enemy of a troop, when its name alone is not enough. */
export interface EnemyPlacement {
  /** The enemy. */
  enemy: EnemyName;
  /** Where it stands on the board. */
  cell?: Cell;
  /** Name shown, instead of the definition's. */
  name?: string;
}

/** Options of {@link createBattle}. */
export interface BattleOptions {
  /**
   * Seed of every roll: the same seed and the same actions give the same battle. In a scene, use
   * `this.random.int(0, 1e9)`.
   */
  seed: string | number;
  /** The party; {@link memberUnit} makes them from saved members. */
  party: BattleUnitSetup[];
  /** The other side: enemy names, placed enemies, or full units (another player's party). */
  enemies: (EnemyName | EnemyPlacement | BattleUnitSetup)[];
  /** Items the party can use; `{ party, enemies }` gives some to both sides. */
  items?:
    | ItemCounts
    | {
        /** The party's. */
        party: ItemCounts;
        /** The other side's. */
        enemies: ItemCounts;
      };
  /** Who acts when. @defaultValue `'speed'`, or `'phases'` with a board */
  order?: TurnOrder;
  /** Hitting a weakness or a critical hit knocks the target down and gives another turn. @defaultValue `false` */
  oneMore?: boolean;
  /** Units may try to leave. @defaultValue `true` face to face, `false` on a board */
  flee?: boolean;
  /** The ground of a tactics battle; every unit then needs a `cell`. */
  board?: BoardDefinition;
  /** Side that starts with the `phases` order. @defaultValue `'party'` */
  first?: BattleSide;
  /** The battle is a draw after this many rounds. @defaultValue `200` */
  maxRounds?: number;
  /** Formulas and AI functions of the game. */
  rules?: BattleRules;
}

/**
 * Starts a battle between a party and a troop, face to face or on a board. Nothing is drawn and no
 * clock runs: give it to a view (`playBattle`, `TacticsView`), or drive it yourself with
 * {@link Battle.act}.
 *
 * @throws Error when an enemy, skill, status, terrain or cell does not exist, or two units share an id.
 *
 * @example
 * ```ts
 * const battle = createBattle(rpg, {
 *   seed: 'cave-1',
 *   party: party.map((member) => memberUnit(rpg, member)),
 *   enemies: ['moth', 'moth', 'lantern-eater'],
 *   items: { potion: 3 },
 * });
 * while (!battle.result) battle.auto();
 * ```
 */
export function createBattle(data: RpgData, options: BattleOptions): Battle {
  const items = options.items ?? {};
  const both = isBothBags(items) ? items : { party: items, enemies: {} };
  const board = options.board ?? null;
  const setup: BattleSetup = {
    seed: String(options.seed),
    order: options.order ?? (board ? 'phases' : 'speed'),
    oneMore: options.oneMore ?? false,
    flee: options.flee ?? !board,
    first: options.first ?? 'party',
    maxRounds: options.maxRounds ?? 200,
    items: { party: { ...both.party }, enemies: { ...both.enemies } },
    board: board && copy(board),
    party: options.party.map((unit) => copy(unit)),
    enemies: troop(data, options.enemies),
  };
  checkSetup(data, setup);
  return new Battle(data, setup, options.rules);
}

function isBothBags(items: object): items is { party: ItemCounts; enemies: ItemCounts } {
  const bags = items as { party?: unknown; enemies?: unknown };
  return typeof bags.party === 'object' && typeof bags.enemies === 'object';
}

/** The setup is kept in logs: no reference to the caller's objects, no `undefined`. */
export function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Full units for a list of enemies; enemies of the same kind get a letter. */
function troop(data: RpgData, enemies: BattleOptions['enemies']): BattleUnitSetup[] {
  const placements = enemies.map((enemy) => (typeof enemy === 'string' ? { enemy } : enemy));
  const total = new Map<string, number>();
  for (const p of placements) if ('enemy' in p) total.set(p.enemy, (total.get(p.enemy) ?? 0) + 1);
  const seen = new Map<string, number>();
  return placements.map((p) => {
    if (!('enemy' in p)) return copy(p);
    requireName(data.enemies, 'enemy', p.enemy, 'The troop');
    const n = (seen.get(p.enemy) ?? 0) + 1;
    seen.set(p.enemy, n);
    const several = total.get(p.enemy)! > 1;
    const definition = data.enemies[p.enemy]!;
    const { name = p.enemy } = definition;
    return copy({
      id: several ? `${p.enemy}-${n}` : p.enemy,
      name: p.name ?? (several ? `${name} ${String.fromCharCode(64 + n)}` : name),
      actor: p.enemy,
      level: definition.level,
      stats: definition.stats,
      skills: definition.skills,
      attack: definition.attack,
      affinities: definition.affinities,
      immunities: definition.immunities,
      ai: definition.ai ?? [{ action: 'attack' }],
      cell: p.cell,
    });
  });
}

/**
 * A saved party member as a battle unit: the actor's definition plus its equipment, learned skills,
 * points and statuses.
 *
 * @param stats - Stats at the member's level, without equipment; the actor's when left out.
 *
 * @example
 * ```ts
 * const party = save.party.map((member) => memberUnit(rpg, member, statsAtLevel(member)));
 * ```
 */
export function memberUnit(
  data: RpgData,
  member: PartyMember,
  stats?: Stats,
  options: {
    /** Where it stands on the board. */
    cell?: Cell;
  } = {},
): BattleUnitSetup {
  requireName(data.actors, 'actor', member.actor, `The party member "${member.id}"`);
  const actor = data.actors[member.actor]!;
  const worn = Object.values(member.equipment)
    .filter((name): name is NonNullable<typeof name> => !!name)
    .map((name) => {
      requireName(data.items, 'item', name, `The party member "${member.id}"`);
      return data.items[name]!.equip;
    })
    .filter((equip) => equip !== undefined);
  const total = applyModifiers(
    stats ?? actor.stats,
    worn.map((equip) => equip.stats ?? {}),
  );
  return copy({
    id: member.id,
    name: member.name ?? actor.name ?? member.actor,
    actor: member.actor,
    level: member.level,
    stats: total,
    hp: Math.min(member.hp, total.maxHp),
    mp: Math.min(member.mp, total.maxMp ?? 0),
    skills: [
      ...new Set([
        ...(actor.skills ?? []),
        ...member.skills,
        ...worn.flatMap((equip) => equip.skills ?? []),
      ]),
    ],
    attack: worn.find((equip) => equip.attack)?.attack ?? actor.attack,
    affinities: mergeAffinities(actor.affinities, ...worn.map((equip) => equip.affinities)),
    immunities: [
      ...new Set([...(actor.immunities ?? []), ...worn.flatMap((equip) => equip.immunities ?? [])]),
    ],
    statuses: member.statuses,
    cell: options.cell,
  });
}

/** Throws on a setup that cannot be played; setups also come from saves and from other players. */
export function checkSetup(data: RpgData, setup: BattleSetup): void {
  const ids = new Set<string>();
  const taken = new Set<number>();
  if (setup.party.length === 0 || setup.enemies.length === 0)
    throw new Error('A battle needs at least one unit on each side.');
  if (setup.order === 'rounds' && (setup.board || setup.oneMore))
    throw new Error(
      'The "rounds" order picks every command before the round: it cannot be used with a board or with `oneMore`. Use "speed", "gauge" or "phases".',
    );
  if (setup.board) checkBoard(setup.board, data);
  for (const unit of [...setup.party, ...setup.enemies]) {
    const where = `The unit "${unit.id}"`;
    if (ids.has(unit.id)) throw new Error(`Two units have the id "${unit.id}"; ids are unique.`);
    ids.add(unit.id);
    if (!(unit.stats.maxHp >= 1)) throw new Error(`${where} needs a \`stats.maxHp\` of 1 or more.`);
    for (const skill of unit.skills ?? []) requireName(data.skills, 'skill', skill, where);
    if (unit.attack) requireName(data.skills, 'skill', unit.attack, where);
    for (const s of unit.statuses ?? []) requireName(data.statuses, 'status', s.status, where);
    if (Array.isArray(unit.ai)) checkAi(unit.ai, data, where);
    if (!setup.board) continue;
    if (!unit.cell || !inside(setup.board, unit.cell))
      throw new Error(`${where} needs a \`cell\` inside the board.`);
    const index = cellIndex(setup.board, unit.cell);
    if (taken.has(index) || enterCost(setup.board, data, index) === Infinity)
      throw new Error(
        `${where} cannot stand on column ${unit.cell.column}, row ${unit.cell.row}: the cell is ${taken.has(index) ? 'taken' : 'blocked'}.`,
      );
    taken.add(index);
  }
  for (const bag of [setup.items.party, setup.items.enemies])
    for (const item of Object.keys(bag)) requireName(data.items, 'item', item, 'The bag');
}
