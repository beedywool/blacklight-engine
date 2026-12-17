import { t, type MessageValues } from '@blacklight/ui';
import type { StatName, Stats } from '../../model/index';
import type { Rpg } from '../../rpg';
import { nameOf } from '../battle/messages';

const MESSAGES = {
  menu: 'Menu',
  close: 'Close',
  back: 'Back',
  items: 'Items',
  equipment: 'Equipment',
  party: 'Party',
  journal: 'Journal',
  save: 'Save',
  money: '{amount} coins',
  count: '×{count}',
  level: 'Level {level}',
  hp: 'HP',
  mp: 'MP',
  experience: 'Next level: {left}',
  maxLevel: 'Highest level',
  skills: 'Skills',
  noItems: 'The bag is empty.',
  keyItem: 'Key item',
  useOn: 'Use it on:',
  noEffect: 'It would have no effect.',
  notUsable: 'It cannot be used here.',
  nothingWorn: '—',
  takeOff: 'Take off',
  nothingToWear: 'Nothing else to wear here.',
  bagFull: 'The bag has no room for it.',
  moveHint: 'Pick two members to swap them.',
  noQuests: 'No quest yet.',
  active: 'In progress',
  completed: 'Completed',
  failed: 'Failed',
  reward: 'Reward: {list}',
  rewardExperience: '{amount} experience',
  buy: 'Buy',
  sell: 'Sell',
  owned: 'Owned: {count}',
  left: 'Left: {count}',
  soldOut: 'Sold out',
  total: '{verb} for {amount}',
  bought: 'Here you are.',
  sold: 'Sold.',
  noMoney: 'Not enough money.',
  nothingToSell: 'Nothing this shop wants.',
  nothingForSale: 'Nothing for sale.',
  less: 'One less',
  more: 'One more',
  saveHere: 'Save here',
  overwrite: 'Overwrite',
  load: 'Load',
  delete: 'Delete',
  saved: 'Saved.',
  saveFailed: 'Could not complete: {error}',
  unsaved: 'What was not saved is lost.',
  loadTitle: 'Load',
  empty: 'Empty',
  slot: 'Slot {n}',
  automatic: 'Automatic save',
  gotItem: 'Got {item}.',
  gotItems: 'Got {item} ×{count}.',
  gaveItem: 'Gave {item}.',
  gaveItems: 'Gave {item} ×{count}.',
  gotMoney: 'Got {amount}.',
  paidMoney: 'Paid {amount}.',
  noRoom: 'The bag has no room for {item}.',
  emptyChest: 'It is empty.',
  locked: 'It is locked.',
  unlocked: 'Unlocked with {item}.',
  joined: '{name} joins the party.',
  restored: 'Everyone is rested.',
  levelUp: '{name} reaches level {level}.',
  learned: 'Learned: {list}',
  questStarted: 'New quest: {quest}',
  questAdvanced: '{quest}: {step}',
  questCompleted: 'Quest completed: {quest}',
  questFailed: 'Quest failed: {quest}',
} as const;

const STATS: Record<string, string> = {
  maxHp: 'Max HP',
  maxMp: 'Max MP',
  attack: 'Attack',
  defense: 'Defense',
  magic: 'Magic',
  resistance: 'Resistance',
  speed: 'Speed',
  accuracy: 'Accuracy',
  evasion: 'Evasion',
  critical: 'Critical',
  move: 'Movement',
};

/**
 * English texts of the menus, the shop and the messages of the kit. Translate them in
 * `locales/<lang>.json` under `rpg.kit` (`"rpg": { "kit": { "items": "Objets" } }`). Names of
 * items, skills, quests and the like are under `rpg.<kind>.<id>`, as in the battle screens.
 *
 * @example
 * ```ts
 * import { RPG_MESSAGES } from '@blacklight/rpg/ui';
 *
 * console.log(Object.keys(RPG_MESSAGES)); // every key to translate
 * ```
 */
export const RPG_MESSAGES: Readonly<Record<string, string>> = MESSAGES;

/** A text of the kit in the player's language. */
export function tell(key: keyof typeof MESSAGES, values: MessageValues = {}): string {
  return t(`rpg.kit.${key}`, values, MESSAGES[key]);
}

/** A text of the game: the translation of a key, or the text itself. */
export const spoken = (text: string, values: MessageValues = {}): string => t(text, values, text);

/** Name of a stat. */
export const statName = (stat: string): string =>
  t(`rpg.stats.${stat}`, {}, STATS[stat] ?? title(stat));
/** Stats either of two sets has, in order. */
export const statsIn = (a: Stats, b: Stats = a): StatName[] => [
  ...new Set([...Object.keys(a), ...Object.keys(b)] as StatName[]),
];
/** Name of an equipment slot. */
export const slotName = (slot: string): string => t(`rpg.slots.${slot}`, {}, title(slot));
/** Name of an item. */
export const itemName = (rpg: Rpg, item: string): string => nameOf(rpg.data, 'items', item);
/** An amount of money. */
export const money = (amount: number): string =>
  tell('money', { amount: amount.toLocaleString(document.documentElement.lang || undefined) });

/** Name of a member: the player's, else the actor's in the player's language. */
export function memberName(rpg: Rpg, id: string): string {
  const member = rpg.party.find(id);
  if (!member) return id;
  return member.name ?? t(`rpg.actors.${member.actor}.name`, {}, rpg.party.nameOf(id));
}

/** A text of a quest: `rpg.quests.<quest>.<key>` in the locale file, else its definition's. */
export function questText(
  rpg: Rpg,
  quest: string,
  key: 'name' | 'description' | `steps.${string}`,
) {
  const definition = rpg.config.quests?.[quest];
  const step = key.startsWith('steps.') ? key.slice(6) : undefined;
  const text = step ? definition?.steps[step]?.text : definition?.[key as 'name' | 'description'];
  return t(
    `rpg.quests.${quest}.${key}`,
    {},
    text ?? (key === 'description' ? '' : (step ?? quest)),
  );
}

/** `attackPower` → `Attack power`. */
function title(id: string): string {
  const words = id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}
