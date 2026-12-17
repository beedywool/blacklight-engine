import type { Affinities, StatModifiers, Stats, StatusState } from './definitions';
import type { ActorName, ItemName, SkillName, SlotName, StatName } from './names';

/**
 * Applies modifiers to stats: every flat change first, then the sum of the percentages, rounded
 * down. No stat goes under 0 and `maxHp` not under 1.
 *
 * @example
 * ```ts
 * applyModifiers({ maxHp: 40, attack: 10 }, [{ add: { attack: 6 } }, { percent: { attack: 25 } }]);
 * // { maxHp: 40, attack: 20 }
 * ```
 */
export function applyModifiers(stats: Stats, modifiers: readonly StatModifiers[]): Stats {
  const out: Stats = { ...stats };
  const names = new Set<StatName>(Object.keys(stats) as StatName[]);
  for (const m of modifiers)
    for (const name of [...Object.keys(m.add ?? {}), ...Object.keys(m.percent ?? {})])
      names.add(name as StatName);
  for (const name of names) {
    let value = stats[name] ?? 0;
    let percent = 100;
    for (const m of modifiers) {
      value += m.add?.[name] ?? 0;
      percent += m.percent?.[name] ?? 0;
    }
    out[name] = Math.max(
      name === 'maxHp' ? 1 : 0,
      Math.floor((value * Math.max(0, percent)) / 100),
    );
  }
  return out;
}

/**
 * A member of the party as the save holds it: what the actor's definition does not say. The party
 * module adds levels and equipment rules; a battle takes
 * units made from it (`memberUnit` of `@blacklight/rpg/battle`) and gives back hit points, magic points and statuses.
 */
export interface PartyMember {
  /** Unique in the party; the actor's name in most games. */
  id: string;
  /** Definition it comes from. */
  actor: ActorName;
  /** Name given by the player; the actor's when left out. */
  name?: string;
  /** Level, from 1. */
  level: number;
  /** Experience gained so far. */
  experience: number;
  /** Hit points now. */
  hp: number;
  /** Magic points now. */
  mp: number;
  /** Skills learned, besides the actor's own. */
  skills: SkillName[];
  /** Item worn in each slot. */
  equipment: Partial<Record<SlotName, ItemName>>;
  /** Statuses kept between battles. */
  statuses: StatusState[];
}

/**
 * Joins affinities, later ones winning.
 *
 * @example
 * ```ts
 * mergeAffinities({ fire: 'weak' }, { fire: 'resist', wind: 'weak' }); // { fire: 'resist', wind: 'weak' }
 * ```
 */
export function mergeAffinities(...list: (Affinities | undefined)[]): Affinities {
  return Object.assign({}, ...list) as Affinities;
}
