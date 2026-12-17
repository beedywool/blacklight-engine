import { t, type MessageValues } from '@blacklight/ui';
import type { RpgData } from '../../model/index';

const MESSAGES = {
  attack: 'ATTACK',
  skill: 'SKILL',
  item: 'ITEM',
  guard: 'GUARD',
  flee: 'ESCAPE',
  wait: 'WAIT',
  move: 'MOVE',
  endPhase: 'END TURN',
  confirm: 'CONFIRM',
  terrainDefense: 'DEF +{value} %',
  terrainEvasion: 'EVA +{value} %',
  terrainHeal: 'HP +{value} %',
  terrainCost: 'MOVE {value}',
  empty: 'Nothing to use',
  hp: 'HP',
  mp: 'MP',
  level: 'LV {level}',
  next: 'NEXT',
  miss: 'MISS',
  immune: 'NO EFFECT',
  reflect: 'REFLECTED',
  weak: 'WEAK',
  resist: 'RESIST',
  absorb: 'ABSORBED',
  critical: 'CRITICAL',
  oneMore: 'ONE MORE',
  down: 'DOWN',
  resisted: 'RESISTED',
  guards: '{name} guards.',
  attacks: '{name} attacks.',
  uses: '{name}: {what}',
  skipped: '{name} cannot act ({status}).',
  failed: '{name} cannot do it any more.',
  falls: '{name} falls.',
  returns: '{name} is back.',
  fleeing: '{name} looks for a way out…',
  fled: 'Got away.',
  notFled: 'No way out.',
  waiting: 'Waiting for the other player…',
  yourPhase: 'YOUR TURN',
  theirPhase: 'ENEMY TURN',
  victory: 'VICTORY',
  defeat: 'DEFEAT',
  escaped: 'ESCAPED',
  draw: 'DRAW',
  experience: 'EXPERIENCE',
  money: 'MONEY',
  found: 'FOUND',
  continue: 'CONTINUE',
  hit: 'HIT',
  damage: 'DAMAGE',
  seconds: '{seconds} s',
  surrender: 'One side gave up.',
  disconnected: 'A player left.',
  timeout: 'A player did not answer in time.',
  invalid: 'A player broke the rules.',
  desync: 'The two games do not agree.',
} as const;

/**
 * English texts of the battle screens. Translate them in `locales/<lang>.json` under `rpg.battle`
 * (`"rpg": { "battle": { "attack": "ATTAQUE" } }`).
 *
 * @example
 * ```ts
 * import { BATTLE_MESSAGES } from '@blacklight/rpg/ui';
 *
 * console.log(Object.keys(BATTLE_MESSAGES)); // every key to translate
 * ```
 */
export const BATTLE_MESSAGES: Readonly<Record<string, string>> = MESSAGES;

/** A text of the battle screens in the player's language. */
export function say(key: keyof typeof MESSAGES, values: MessageValues = {}): string {
  return t(`rpg.battle.${key}`, values, MESSAGES[key]);
}

/** Name of a skill, item, status or terrain: `rpg.skills.ember.name` in the locale file, else its definition's. */
export function nameOf(
  data: RpgData,
  kind: 'skills' | 'items' | 'statuses' | 'terrains',
  id: string,
): string {
  return t(`rpg.${kind}.${id}.name`, {}, data[kind][id]?.name ?? id);
}

/** Description of a skill or an item, the same way. */
export function descriptionOf(data: RpgData, kind: 'skills' | 'items', id: string): string {
  return t(`rpg.${kind}.${id}.description`, {}, data[kind][id]?.description ?? '');
}

/**
 * Name of a fighter: `rpg.actors.noor.name` or `rpg.enemies.moth.name` in the locale file, with the
 * letter of a troop kept (`Moth B`), unless the player or the battle gave it a name of its own.
 */
export function unitName(data: RpgData, { name, actor }: { name: string; actor: string | null }) {
  for (const kind of ['actors', 'enemies'] as const) {
    const definition = actor === null ? undefined : data[kind][actor];
    if (!definition) continue;
    const known = definition.name ?? actor!;
    const letter = name.slice(known.length);
    if (name.startsWith(known) && /^( [A-Z])?$/.test(letter))
      return t(`rpg.${kind}.${actor}.name`, {}, known) + letter;
  }
  return name;
}
