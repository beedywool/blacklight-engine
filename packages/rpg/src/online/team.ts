import type { Cell } from '@blacklight/core';
import type { Affinities, RpgData, SkillName, Stats, StatusName } from '../model/index';
import { createBattle, type BattleUnitSetup, type ItemCounts } from '../battle/index';

/** What a player brings to a duel. */
export interface DuelTeam {
  /** Its units, 8 at most; `memberUnit` makes them from saved members. They cannot have an `ai`. */
  units: BattleUnitSetup[];
  /** Its items. */
  items?: ItemCounts;
}

/** Most units of one side. */
export const MAX_TEAM = 8;
const MAX_STAT = 1_000_000;
const AFFINITIES = ['weak', 'resist', 'immune', 'absorb', 'reflect'];

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function text(value: unknown, what: string, max = 40): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max)
    throw new Error(`${what} must be a text of 1 to ${max} characters.`);
  return value;
}

function whole(value: unknown, what: string, max = MAX_STAT): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max)
    throw new Error(`${what} must be a whole number from 0 to ${max}.`);
  return value;
}

function names(value: unknown, what: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 64) throw new Error(`${what} must be a short list.`);
  return value.map((name) => text(name, what));
}

/**
 * Rebuilds a team received from the network out of checked values only. It comes from another
 * player's machine: nothing in it can be trusted, not even its shape.
 *
 * @throws Error saying what is wrong.
 */
export function readTeam(value: unknown, data: RpgData, prefix: string, cells?: Cell[]): DuelTeam {
  if (!record(value) || !Array.isArray(value.units)) throw new Error('A team needs `units`.');
  const limit = Math.min(MAX_TEAM, cells?.length ?? MAX_TEAM);
  if (value.units.length < 1 || value.units.length > limit)
    throw new Error(`A team has 1 to ${limit} units.`);
  const units = value.units.map((unit: unknown, i) => readUnit(unit, prefix, cells?.[i]));
  const items: ItemCounts = {};
  if (value.items !== undefined) {
    if (!record(value.items)) throw new Error('`items` must be item counts.');
    for (const [item, count] of Object.entries(value.items))
      if (Object.hasOwn(data.items, item)) items[item] = whole(count, `items.${item}`, 999);
      else throw new Error(`There is no item "${item}".`);
  }
  // Names of skills, statuses and the like are checked by the battle itself.
  createBattle(data, {
    seed: 0,
    party: units.map((unit) => ({ ...unit, cell: undefined })),
    enemies: [{ id: 'nobody', name: 'Nobody', stats: { maxHp: 1 } }],
  });
  return { units, items };
}

function readUnit(value: unknown, prefix: string, cell?: Cell): BattleUnitSetup {
  if (!record(value) || !record(value.stats)) throw new Error('A unit needs `stats`.');
  const id = text(value.id, 'A unit id');
  const stats: Record<string, number> = {};
  for (const [name, stat] of Object.entries(value.stats))
    stats[name] = whole(stat, `stats.${name}`);
  const affinities: Record<string, string> = {};
  if (value.affinities !== undefined) {
    if (!record(value.affinities)) throw new Error('`affinities` must be an object.');
    for (const [element, affinity] of Object.entries(value.affinities))
      if (AFFINITIES.includes(affinity as string)) affinities[element] = affinity as string;
      else throw new Error(`Unknown affinity "${String(affinity)}".`);
  }
  return {
    id: prefix + id,
    name: text(value.name, 'A unit name'),
    ...(value.actor === undefined ? {} : { actor: text(value.actor, '`actor`') }),
    level: value.level === undefined ? 1 : whole(value.level, '`level`', 9999),
    stats: stats as Stats,
    hp: value.hp === undefined ? stats.maxHp : whole(value.hp, '`hp`'),
    mp: value.mp === undefined ? (stats.maxMp ?? 0) : whole(value.mp, '`mp`'),
    skills: names(value.skills, '`skills`') as SkillName[],
    ...(value.attack === undefined ? {} : { attack: text(value.attack, '`attack`') as SkillName }),
    affinities: affinities as Affinities,
    immunities: names(value.immunities, '`immunities`') as StatusName[],
    ...(cell ? { cell: { column: cell.column, row: cell.row } } : {}),
  };
}
