// What exists in the game: numbers only. The names and descriptions are in locales/, under
// `rpg.items.<id>`, `rpg.enemies.<id>`… with the same ids.
import {
  defineActors,
  defineElements,
  defineEnemies,
  defineItems,
  defineQuests,
  defineRpg,
  defineShops,
  defineSkills,
  defineStatuses,
  defineTerrains,
} from '@blacklight/rpg';

const elements = defineElements({
  wind: { color: '#8fe0d0' },
  stone: { color: '#c9a678' },
  light: { color: '#ffe08a' },
});

const statuses = defineStatuses({
  hushed: { duration: 2, blocks: ['skills'], color: '#a99bd8' },
});

const skills = defineSkills({
  gust: {
    element: 'wind',
    cost: { mp: 4 },
    target: 'enemy',
    range: { max: 3 },
    effects: [{ type: 'damage', stat: 'magic', power: 150 }],
  },
  // Learned at level 3. `area` only counts on a board.
  gale: {
    element: 'wind',
    cost: { mp: 7 },
    target: 'all-enemies',
    range: { max: 3 },
    effects: [{ type: 'damage', stat: 'magic', power: 110 }],
  },
  hammerfall: {
    element: 'stone',
    cost: { mp: 4 },
    target: 'enemy',
    effects: [{ type: 'damage', power: 170, accuracy: 90 }],
  },
  flare: {
    element: 'light',
    cost: { mp: 4 },
    target: 'enemy',
    range: { max: 3 },
    effects: [{ type: 'damage', stat: 'magic', power: 140 }],
  },
  kindle: {
    cost: { mp: 3 },
    target: 'ally',
    range: { max: 3 },
    effects: [{ type: 'heal', power: 160 }],
  },
  shush: {
    target: 'enemy',
    range: { max: 2 },
    effects: [
      { type: 'damage', stat: 'magic', power: 80 },
      { type: 'status', status: 'hushed', chance: 60 },
    ],
  },
});

const items = defineItems({
  tonic: { price: 10, use: { target: 'ally', effects: [{ type: 'heal', amount: 30 }] } },
  mint: {
    price: 14,
    use: { target: 'ally', effects: [{ type: 'heal', resource: 'mp', amount: 12 }] },
  },
  feather: {
    price: 40,
    use: { target: 'fallen-ally', effects: [{ type: 'revive', percent: 50 }] },
  },
  'ribbon-staff': {
    price: 45,
    equip: { slot: 'weapon', stats: { add: { attack: 4, magic: 4 } }, actors: ['ilka', 'nim'] },
  },
  'quilted-coat': { price: 35, equip: { slot: 'body', stats: { add: { defense: 4 } } } },
  'river-ring': { equip: { slot: 'charm', stats: { add: { maxHp: 12, resistance: 3 } } } },
  'wind-charm': { equip: { slot: 'charm', stats: { add: { speed: 5, magic: 5 } } } },
});

const actors = defineActors({
  ilka: {
    stats: {
      maxHp: 46,
      maxMp: 16,
      attack: 12,
      defense: 8,
      magic: 13,
      resistance: 8,
      speed: 12,
      move: 4,
    },
    growth: { maxHp: 7, maxMp: 2, attack: 1.5, defense: 1, magic: 2, resistance: 1, speed: 1 },
    skills: ['gust'],
    learns: [{ level: 3, skill: 'gale' }],
  },
  osk: {
    stats: {
      maxHp: 64,
      maxMp: 8,
      attack: 16,
      defense: 11,
      magic: 4,
      resistance: 5,
      speed: 7,
      move: 3,
    },
    growth: { maxHp: 9, maxMp: 1, attack: 2, defense: 1.5, resistance: 0.5, speed: 0.5 },
    skills: ['hammerfall'],
  },
  nim: {
    stats: {
      maxHp: 40,
      maxMp: 18,
      attack: 8,
      defense: 7,
      magic: 12,
      resistance: 10,
      speed: 10,
      move: 4,
    },
    growth: { maxHp: 6, maxMp: 2, attack: 1, defense: 1, magic: 2, resistance: 1.5, speed: 1 },
    skills: ['flare', 'kindle'],
  },
});

const enemies = defineEnemies({
  dustling: {
    stats: { maxHp: 24, attack: 12, defense: 4, resistance: 4, speed: 9, move: 4 },
    affinities: { wind: 'weak', stone: 'resist' },
    experience: 14,
    money: 6,
    drops: [{ item: 'tonic', chance: 50 }],
  },
  pebbleback: {
    level: 2,
    stats: { maxHp: 38, attack: 15, defense: 11, resistance: 4, speed: 4, move: 3 },
    affinities: { light: 'weak', wind: 'resist' },
    experience: 22,
    money: 12,
  },
  hush: {
    level: 4,
    stats: { maxHp: 110, attack: 15, defense: 9, magic: 14, resistance: 8, speed: 8, move: 3 },
    affinities: { light: 'weak' },
    immunities: ['hushed'],
    ai: [{ action: 'attack' }, { skill: 'shush', when: { targetWithout: 'hushed' } }],
    experience: 60,
    money: 40,
  },
});

// The ground of the second battle. scenes/throat says which tile is which.
const terrains = defineTerrains({
  floor: {},
  moss: { heal: 10 },
  rubble: { cost: 2, defense: 25 },
  draft: { evasion: 20 },
  pillar: { cost: 'blocked' },
});

export const quests = defineQuests({
  'still-air': {
    steps: { quarry: {}, hollow: {}, return: {} },
    reward: { money: 60, experience: 60, items: { 'wind-charm': 1 } },
  },
});

export const shops = defineShops({
  stall: { sells: ['tonic', { item: 'quilted-coat', stock: 1 }] },
  herbs: { sells: ['tonic', 'mint', 'feather', { item: 'ribbon-staff', stock: 1 }] },
});

export const data = defineRpg({
  elements,
  statuses,
  skills,
  items,
  actors,
  enemies,
  terrains,
});

// With the names registered, a misspelled one in a script is a type error.
declare module '@blacklight/rpg' {
  interface RpgRegister {
    skills: keyof typeof skills;
    items: keyof typeof items;
    actors: keyof typeof actors;
    enemies: keyof typeof enemies;
    terrains: keyof typeof terrains;
    quests: typeof quests;
    shops: keyof typeof shops;
  }
}
