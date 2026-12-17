import type {
  CounterKey,
  GameState,
  GameStateValues,
  StateValue,
  SwitchKey,
} from '@blacklight/core';
import type { ItemName } from '../model/index';

/** Where a quest stands: `'none'` was never started. */
export type QuestStatus = 'none' | 'active' | 'completed' | 'failed';

/**
 * What a condition written as a function reads. Quest names are plain strings here: a quest's own
 * definition cannot depend on the list of quests.
 */
export interface ConditionContext {
  /** Switches and counters of the game. */
  readonly state: GameState;
  /** How many of an item the party has, worn ones left out. */
  count(item: ItemName): number;
  /** Where a quest stands. */
  quest(name: string): QuestStatus;
  /** Money of the party. */
  readonly money: number;
  /** Level of the highest member. */
  readonly level: number;
}

/** Conditions as data; all of those given must hold. */
export interface ConditionRule {
  /** Switches of `game.state`: `{ 'bridge-repaired': true }`. */
  flags?: Partial<Record<SwitchKey<GameStateValues>, boolean>>;
  /** Counters of `game.state` at or over a value: `{ lanterns: 3 }`. */
  atLeast?: Partial<Record<CounterKey<GameStateValues>, number>>;
  /** Items the party has, with how many. */
  items?: Partial<Record<ItemName, number>>;
  /** Other quests: `{ 'lost-bell': 'completed' }`. */
  quests?: Record<string, QuestStatus>;
  /** Money of the party, at least. */
  money?: number;
  /** Level of the highest member, at least. */
  level?: number;
}

/**
 * When something holds: data, or a function that reads the game.
 *
 * @example
 * ```ts
 * import type { Condition } from '@blacklight/rpg';
 *
 * const ready: Condition = { items: { rope: 1 }, flags: { 'storm-over': true } };
 * const rich: Condition = ({ money }) => money > 500;
 * ```
 */
export type Condition = ConditionRule | ((context: ConditionContext) => boolean);

/** Whether a condition holds now. */
export function holds(condition: Condition | undefined, context: ConditionContext): boolean {
  if (!condition) return true;
  if (typeof condition === 'function') return condition(context);
  const { state } = context as { state: { get(key: string): StateValue | undefined } };
  const every = <T>(
    record: Partial<Record<string, T>> | undefined,
    test: (k: string, v: T) => boolean,
  ) =>
    Object.entries(record ?? {}).every(([key, value]) => value === undefined || test(key, value));
  return (
    every<boolean>(condition.flags, (key, wanted) => (state.get(key) === true) === wanted) &&
    every<number>(condition.atLeast, (key, least) => Number(state.get(key) ?? 0) >= least) &&
    every<number>(condition.items, (item, least) => context.count(item) >= least) &&
    every<QuestStatus>(condition.quests, (quest, status) => context.quest(quest) === status) &&
    context.money >= (condition.money ?? 0) &&
    context.level >= (condition.level ?? 0)
  );
}

/** Whether the value of `game.state` named in a map's `if` counts as on. */
export function isOn(value: unknown): boolean {
  return value !== undefined && value !== null && value !== false && value !== 0 && value !== '';
}
