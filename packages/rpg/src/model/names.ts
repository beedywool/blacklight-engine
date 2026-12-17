/**
 * The names your game defines, so that a typo in a skill, item or status name is a type error.
 * Fill it once, next to the definitions; a name you leave out stays a plain `string`.
 *
 * @example
 * ```ts
 * // data/rpg.ts
 * export const statuses = defineStatuses({ poison: { name: 'Poison', everyTurn: { hpPercent: -8 } } });
 * export const skills = defineSkills({
 *   venom: { name: 'Venom', target: 'enemy', effects: [{ type: 'status', status: 'poison' }] },
 * });
 *
 * declare module '@blacklight/rpg' {
 *   interface RpgRegister {
 *     statuses: keyof typeof statuses;
 *     skills: keyof typeof skills;
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface RpgRegister {}

// Looks at one key only: matching the whole interface would make `skills` depend on `statuses`,
// `statuses` on `skills`, and TypeScript would give up on both.
type Registered<K extends string, Fallback> = K extends keyof RpgRegister
  ? Extract<RpgRegister[K], string>
  : Fallback;

/** Stats the battle rules read. */
export type BuiltinStat =
  | 'maxHp'
  | 'maxMp'
  | 'attack'
  | 'defense'
  | 'magic'
  | 'resistance'
  | 'speed'
  | 'evasion'
  | 'critical'
  | 'move';

/** A stat: the built-in ones, plus those registered as `stats` in {@link RpgRegister}. */
export type StatName = BuiltinStat | Registered<'stats', never>;
/** An element name (`elements` in {@link RpgRegister}). */
export type ElementName = Registered<'elements', string>;
/** A status name (`statuses` in {@link RpgRegister}). */
export type StatusName = Registered<'statuses', string>;
/** A skill name (`skills` in {@link RpgRegister}). */
export type SkillName = Registered<'skills', string>;
/** An item name (`items` in {@link RpgRegister}). */
export type ItemName = Registered<'items', string>;
/** An actor name: someone who can join the party (`actors` in {@link RpgRegister}). */
export type ActorName = Registered<'actors', string>;
/** An enemy name (`enemies` in {@link RpgRegister}). */
export type EnemyName = Registered<'enemies', string>;
/** A terrain name of tactics boards (`terrains` in {@link RpgRegister}). */
export type TerrainName = Registered<'terrains', string>;
/** An equipment slot (`slots` in {@link RpgRegister}). */
export type SlotName = Registered<'slots', string>;

// A key registered with the definitions themselves (`typeof quests`) instead of their names.
type Entry<K extends string> = K extends keyof RpgRegister ? RpgRegister[K] : string;
type NamesOf<T> = T extends string ? T : keyof T & string;

/**
 * A quest name. Register the definitions (`quests: typeof quests` in {@link RpgRegister}) to have
 * the steps typed too, or their names alone.
 */
export type QuestName = NamesOf<Entry<'quests'>>;
/** A step of a quest, when the quests are registered with their definitions; else any name. */
export type QuestStepName<Q extends string = QuestName> =
  Entry<'quests'> extends infer Quests
    ? Quests extends string
      ? string
      : Q extends keyof Quests
        ? Quests[Q] extends {
            /** Its steps. */
            steps: infer Steps;
          }
          ? keyof Steps & string
          : string
        : string
    : never;
/** A shop name (`shops` in {@link RpgRegister}). */
export type ShopName = Registered<'shops', string>;
/** A script name (`scripts` in {@link RpgRegister}). */
export type ScriptName = Registered<'scripts', string>;
