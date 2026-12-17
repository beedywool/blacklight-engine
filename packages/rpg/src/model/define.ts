import { didYouMean } from '@blacklight/core';
import type {
  ActorDefinition,
  AiRule,
  BoardDefinition,
  Effect,
  ElementDefinition,
  EnemyDefinition,
  FighterDefinition,
  ItemDefinition,
  RpgData,
  SkillDefinition,
  StatusDefinition,
  TerrainDefinition,
} from './definitions';

/**
 * Elements of the game, by name.
 *
 * @example
 * ```ts
 * export const elements = defineElements({
 *   fire: { name: 'Fire', color: '#ff7043' },
 *   ice: { name: 'Ice', color: '#81d4fa' },
 * });
 * ```
 */
export function defineElements<const K extends string>(
  elements: Record<K, ElementDefinition>,
): Readonly<Record<K, ElementDefinition>> {
  return elements;
}

/**
 * Statuses of the game, by name.
 *
 * @example
 * ```ts
 * export const statuses = defineStatuses({
 *   poison: { name: 'Poison', duration: 4, everyTurn: { hpPercent: -8 }, persists: true },
 *   haste: { name: 'Haste', kind: 'buff', duration: 3, stats: { percent: { speed: 50 } }, cancels: ['slow'] },
 *   slow: { name: 'Slow', kind: 'debuff', duration: 3, stats: { percent: { speed: -50 } } },
 * });
 * ```
 */
export function defineStatuses<const K extends string>(
  statuses: Record<K, StatusDefinition<NoInfer<K>>>,
): Readonly<Record<K, StatusDefinition<string>>> {
  return statuses;
}

/**
 * Skills of the game, by name. Both battle views use them; `range` and `area` only matter on a
 * tactics board.
 *
 * @example
 * ```ts
 * export const skills = defineSkills({
 *   ember: {
 *     name: 'Ember',
 *     element: 'fire',
 *     cost: { mp: 4 },
 *     target: 'enemy',
 *     range: { max: 2 },
 *     effects: [{ type: 'damage', stat: 'magic', power: 120 }],
 *   },
 * });
 * ```
 */
export function defineSkills<const K extends string>(
  skills: Record<K, SkillDefinition>,
): Readonly<Record<K, SkillDefinition>> {
  return skills;
}

/**
 * Items of the game, by name: things to use, to wear and to keep.
 *
 * @example
 * ```ts
 * export const items = defineItems({
 *   potion: { name: 'Potion', price: 20, use: { target: 'ally', effects: [{ type: 'heal', amount: 50 }] } },
 *   saber: { name: 'Saber', price: 300, equip: { slot: 'weapon', stats: { add: { attack: 12 } } } },
 *   'old-key': { name: 'Old key', key: true },
 * });
 * ```
 */
export function defineItems<const K extends string>(
  items: Record<K, ItemDefinition>,
): Readonly<Record<K, ItemDefinition>> {
  return items;
}

/**
 * Characters who can join the party, by name.
 *
 * @example
 * ```ts
 * export const actors = defineActors({
 *   noor: { name: 'Noor', stats: { maxHp: 62, maxMp: 18, attack: 14, defense: 9, speed: 11 }, skills: ['ember'] },
 * });
 * ```
 */
export function defineActors<const K extends string>(
  actors: Record<K, ActorDefinition>,
): Readonly<Record<K, ActorDefinition>> {
  return actors;
}

/**
 * Enemies of the game, by name, with what they do and what they leave.
 *
 * @example
 * ```ts
 * export const enemies = defineEnemies({
 *   moth: {
 *     name: 'Lamp moth',
 *     stats: { maxHp: 30, attack: 8, speed: 14 },
 *     affinities: { fire: 'weak' },
 *     skills: ['venom'],
 *     ai: [{ action: 'attack', weight: 3 }, { skill: 'venom', when: { targetWithout: 'poison' } }],
 *     experience: 12,
 *     money: 5,
 *     drops: [{ item: 'potion', chance: 20 }],
 *   },
 * });
 * ```
 */
export function defineEnemies<const K extends string>(
  enemies: Record<K, EnemyDefinition>,
): Readonly<Record<K, EnemyDefinition>> {
  return enemies;
}

/**
 * Kinds of ground on tactics boards, by name.
 *
 * @example
 * ```ts
 * export const terrains = defineTerrains({
 *   plain: { name: 'Plain' },
 *   forest: { name: 'Forest', cost: 2, defense: 20, evasion: 15 },
 *   wall: { name: 'Wall', cost: 'blocked' },
 * });
 * ```
 */
export function defineTerrains<const K extends string>(
  terrains: Record<K, TerrainDefinition>,
): Readonly<Record<K, TerrainDefinition>> {
  return terrains;
}

/**
 * Puts the definitions together and checks that every name one of them uses exists in another, so
 * a misspelled skill fails when the game starts instead of in the middle of a battle.
 *
 * @throws Error listing the unknown name, where it is used and the closest known one.
 *
 * @example
 * ```ts
 * export const rpg = defineRpg({ elements, statuses, skills, items, actors, enemies, terrains });
 * const battle = createBattle(rpg, { seed: 'cave-1', party, enemies: ['moth', 'moth'] });
 * ```
 */
export function defineRpg(data: Partial<RpgData>): RpgData {
  const all: RpgData = {
    elements: data.elements ?? {},
    statuses: data.statuses ?? {},
    skills: data.skills ?? {},
    items: data.items ?? {},
    actors: data.actors ?? {},
    enemies: data.enemies ?? {},
    terrains: data.terrains ?? {},
  };
  checkReferences(all);
  return all;
}

/** Throws when `name` is not one of `known`. */
export function requireName(
  known: Readonly<Record<string, unknown>>,
  kind: string,
  name: string,
  where: string,
): void {
  if (Object.hasOwn(known, name)) return;
  const names = Object.keys(known);
  throw new Error(
    `${where} uses the ${kind} "${name}", which is not defined.${didYouMean(name, names)} ` +
      (names.length > 0
        ? `Known: ${names.slice(0, 12).join(', ')}.`
        : `No ${kind} is defined: pass them to defineRpg().`),
  );
}

function checkReferences(data: RpgData): void {
  const effects = (list: readonly Effect[], where: string) => {
    for (const effect of list) {
      if (effect.type === 'damage' && effect.element)
        requireName(data.elements, 'element', effect.element, where);
      if (effect.type === 'status') requireName(data.statuses, 'status', effect.status, where);
      if (effect.type === 'cure')
        for (const status of effect.statuses ?? [])
          requireName(data.statuses, 'status', status, where);
    }
  };
  const fighter = (f: FighterDefinition, where: string) => {
    if (!(f.stats.maxHp > 0)) throw new Error(`${where} needs a \`stats.maxHp\` over 0.`);
    for (const skill of f.skills ?? []) requireName(data.skills, 'skill', skill, where);
    if (f.attack) requireName(data.skills, 'skill', f.attack, where);
    for (const element of Object.keys(f.affinities ?? {}))
      requireName(data.elements, 'element', element, where);
    for (const status of f.immunities ?? []) requireName(data.statuses, 'status', status, where);
  };
  for (const [name, status] of Object.entries(data.statuses))
    for (const other of status.cancels ?? [])
      requireName(data.statuses, 'status', other, `The status "${name}"`);
  for (const [name, skill] of Object.entries(data.skills)) {
    if (skill.element) requireName(data.elements, 'element', skill.element, `The skill "${name}"`);
    effects(skill.effects, `The skill "${name}"`);
  }
  for (const [name, item] of Object.entries(data.items)) {
    const where = `The item "${name}"`;
    effects(item.use?.effects ?? [], where);
    for (const skill of item.equip?.skills ?? []) requireName(data.skills, 'skill', skill, where);
    if (item.equip?.attack) requireName(data.skills, 'skill', item.equip.attack, where);
    for (const element of Object.keys(item.equip?.affinities ?? {}))
      requireName(data.elements, 'element', element, where);
    for (const status of item.equip?.immunities ?? [])
      requireName(data.statuses, 'status', status, where);
    for (const actor of item.equip?.actors ?? []) requireName(data.actors, 'actor', actor, where);
  }
  for (const [name, actor] of Object.entries(data.actors)) {
    const where = `The actor "${name}"`;
    fighter(actor, where);
    for (const { skill } of actor.learns ?? []) requireName(data.skills, 'skill', skill, where);
    for (const item of Object.values(actor.equipment ?? {}))
      if (item) requireName(data.items, 'item', item, where);
  }
  for (const [name, enemy] of Object.entries(data.enemies)) {
    const where = `The enemy "${name}"`;
    fighter(enemy, where);
    for (const drop of enemy.drops ?? []) requireName(data.items, 'item', drop.item, where);
    if (Array.isArray(enemy.ai)) checkAi(enemy.ai, data, where);
  }
}

/** Throws when an action table uses an unknown skill or status. */
export function checkAi(rules: readonly AiRule[], data: RpgData, where: string): void {
  for (const rule of rules) {
    if (rule.skill) requireName(data.skills, 'skill', rule.skill, where);
    if (rule.when?.targetWithout)
      requireName(data.statuses, 'status', rule.when.targetWithout, where);
  }
}

/** Throws when a board's size and cells do not match, or a terrain is unknown. */
export function checkBoard(board: BoardDefinition, data: RpgData): void {
  if (board.terrain.length !== board.columns * board.rows)
    throw new Error(
      `The board has ${board.terrain.length} cells; columns × rows is ${board.columns * board.rows}.`,
    );
  if (board.heights && board.heights.length !== board.terrain.length)
    throw new Error(
      `The board has ${board.heights.length} heights for ${board.terrain.length} cells; give one per cell.`,
    );
  for (const terrain of new Set(board.terrain))
    requireName(data.terrains, 'terrain', terrain, 'The board');
}
