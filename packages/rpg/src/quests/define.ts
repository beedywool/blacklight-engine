import { requireName } from '../model/define';
import type { ItemName, RpgData } from '../model/index';
import type { Condition } from './condition';

/** One step of a quest. */
export interface QuestStep {
  /**
   * What there is to do, as the journal says it.
   * @defaultValue `rpg.quests.<quest>.steps.<step>` in the locale files
   */
  text?: string;
  /**
   * Moves on by itself once this holds. Without it, a script calls `advance`. The last step
   * completes the quest.
   */
  when?: Condition;
}

/** What completing a quest gives. */
export interface QuestReward {
  /** Money. */
  money?: number;
  /** Experience, for each member of the active party. */
  experience?: number;
  /** Items, with how many. */
  items?: Partial<Record<ItemName, number>>;
}

/** A quest: steps in order, and what it gives at the end. */
export interface QuestDefinition<Step extends string = string> {
  /** Name shown in the journal. @defaultValue `rpg.quests.<quest>.name` in the locale files, else the id */
  name?: string;
  /** What it is about, in a sentence or two. */
  description?: string;
  /** Steps by name, in the order they are played. */
  steps: Record<Step, QuestStep>;
  /** Given once, when it is completed. */
  reward?: QuestReward;
}

/** The result of {@link defineQuests}: step names are kept for the types. */
export type QuestList<
  Steps extends Record<string, Record<string, unknown>> = Record<string, Record<string, unknown>>,
> = {
  readonly [Q in keyof Steps]: QuestDefinition<keyof Steps[Q] & string>;
};

/**
 * Quests of the game, by name. Register the result (`quests: typeof quests` in `RpgRegister`) to
 * have the names of quests and of their steps checked.
 *
 * @example
 * ```ts
 * import { defineQuests } from '@blacklight/rpg';
 *
 * export const quests = defineQuests({
 *   'lost-bell': {
 *     name: 'The lost bell',
 *     steps: {
 *       find: { text: 'Look for the bell under the mill.', when: { items: { bell: 1 } } },
 *       return: { text: 'Bring the bell back to Orla.' },
 *     },
 *     reward: { money: 50, items: { charm: 1 } },
 *   },
 * });
 *
 * declare module '@blacklight/rpg' {
 *   interface RpgRegister {
 *     quests: typeof quests;
 *   }
 * }
 * ```
 */
export function defineQuests<Steps extends Record<string, Record<string, unknown>>>(quests: {
  // Written out: TypeScript finds the names of the steps in a mapped type, not through an alias.
  [Q in keyof Steps]: Omit<QuestDefinition, 'steps'> & {
    /** Steps by name, in the order they are played. */
    steps: { [S in keyof Steps[Q]]: QuestStep };
  };
}): QuestList<Steps> {
  for (const [name, quest] of Object.entries<QuestDefinition>(quests))
    if (Object.keys(quest.steps).length === 0)
      throw new Error(`The quest "${name}" has no step: give it at least one in \`steps\`.`);
  return quests as QuestList<Steps>;
}

/** Throws when a quest rewards or asks for an item nobody defined, or names an unknown quest. */
export function checkQuests(quests: QuestList, data: RpgData): void {
  for (const [name, quest] of Object.entries(quests)) {
    const where = `The quest "${name}"`;
    const items = { ...quest.reward?.items };
    for (const step of Object.values(quest.steps)) {
      if (typeof step.when !== 'object') continue;
      Object.assign(items, step.when.items);
      for (const other of Object.keys(step.when.quests ?? {}))
        requireName(quests, 'quest', other, where);
    }
    for (const item of Object.keys(items)) requireName(data.items, 'item', item, where);
  }
}
