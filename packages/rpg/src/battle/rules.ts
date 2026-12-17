// @blacklight-deterministic
import type { Random } from '@blacklight/core';
import type { SkillDefinition } from '../model/index';
import type { Battle } from './battle';
import type { BattleUnit, DamageContext, UnitAction } from './types';

/**
 * Decides what a unit does, in place of a table. It must only use what it is given: no clock, no
 * `Math.random()`, or replays and online duels break.
 *
 * @returns One action, or several when the unit walks first.
 *
 * @example
 * ```ts
 * const healer: AiFunction = ({ battle, unit }) => {
 *   const hurt = battle.units('enemies').find((ally) => ally.hp * 2 < battle.stats(ally.id).maxHp);
 *   return hurt && !battle.check({ type: 'skill', unit: unit.id, skill: 'mend', target: hurt.id })
 *     ? { type: 'skill', unit: unit.id, skill: 'mend', target: hurt.id }
 *     : { type: 'guard', unit: unit.id };
 * };
 * ```
 */
export type AiFunction = (context: {
  /** The battle, to read: call nothing that changes it. */
  battle: Battle;
  /** The unit that acts. */
  unit: Readonly<BattleUnit>;
  /** The battle's random generator. */
  random: Random;
}) => UnitAction | UnitAction[];

/**
 * The numbers and formulas of the battles of a game. They are code, so they are not in the saved
 * state: give the same ones to a replay or to both sides of a duel.
 */
export interface BattleRules {
  /**
   * Damage of one hit before the roll, critical, affinity, guard and ground.
   * @defaultValue `attack × power / 100 − defense / 2`
   */
  damage?: (context: DamageContext) => number;
  /** Percent of spread around the damage. @defaultValue `10` (from 90 % to 110 %) */
  variance?: number;
  /** Percent of damage on a weakness. @defaultValue `150` */
  weak?: number;
  /** Percent of damage when resisted. @defaultValue `50` */
  resist?: number;
  /** Percent of damage of a critical hit. @defaultValue `150` */
  critical?: number;
  /** Percent of damage taken while guarding. @defaultValue `50` */
  guard?: number;
  /** AI functions, by the name enemies use in `ai`. */
  ai?: Record<string, AiFunction>;
}

/** Built-in plain attack, for units without an `attack` skill. */
export const BASIC_ATTACK: SkillDefinition = {
  name: 'Attack',
  target: 'enemy',
  effects: [{ type: 'damage', power: 100 }],
};

export function defaultDamage({ attack, defense, effect }: DamageContext): number {
  return (attack * effect.power) / 100 - defense / 2;
}
