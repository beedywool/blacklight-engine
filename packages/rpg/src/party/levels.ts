import type { ActorDefinition, StatName, Stats } from '../model/index';

/** How members grow. */
export interface LevelRules {
  /** Highest level. @defaultValue `99` */
  max?: number;
  /**
   * Experience needed in total to be at a level, 0 for level 1. It must grow with the level.
   * @defaultValue `(level) => 10 * level * (level - 1)`: 20 for level 2, 60 for level 3
   */
  experience?: (level: number) => number;
  /** Stats at a level, without equipment. @defaultValue {@link statsAtLevel} */
  stats?: (actor: ActorDefinition, level: number) => Stats;
}

/** The rules with their defaults. */
export function levelRules(rules: LevelRules = {}): Required<LevelRules> {
  return {
    max: rules.max ?? 99,
    experience: rules.experience ?? ((level) => 10 * level * (level - 1)),
    stats: rules.stats ?? statsAtLevel,
  };
}

/**
 * Stats of an actor at a level: those of level 1, plus `growth` for each level after it, rounded
 * down.
 *
 * @example
 * ```ts
 * import { statsAtLevel } from '@blacklight/rpg';
 *
 * statsAtLevel({ name: 'Noor', stats: { maxHp: 40, attack: 10 }, growth: { maxHp: 6, attack: 1.5 } }, 4);
 * // { maxHp: 58, attack: 14 }
 * ```
 */
export function statsAtLevel(actor: ActorDefinition, level: number): Stats {
  const stats: Stats = { ...actor.stats };
  for (const [name, growth] of Object.entries(actor.growth ?? {}) as [StatName, number][])
    stats[name] = Math.floor((stats[name] ?? 0) + growth * (level - 1));
  return stats;
}

/** Level reached with that much experience, from `level` up. */
export function levelFor(rules: Required<LevelRules>, experience: number, level = 1): number {
  let at = level;
  while (at < rules.max && experience >= rules.experience(at + 1)) at++;
  return at;
}
