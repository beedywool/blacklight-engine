// A small game's definitions for the battle specs: one of each thing the rules know.
import {
  defineActors,
  defineElements,
  defineEnemies,
  defineItems,
  defineRpg,
  defineSkills,
  defineStatuses,
  defineTerrains,
} from '../src/index';
import type { BattleUnitSetup } from '../src/battle/index';

const skills = defineSkills({
  ember: {
    name: 'Ember',
    element: 'fire',
    cost: { mp: 4 },
    target: 'enemy',
    range: { max: 2 },
    effects: [{ type: 'damage', stat: 'magic', power: 120 }],
  },
  gale: {
    name: 'Gale',
    element: 'wind',
    cost: { mp: 6 },
    target: 'all-enemies',
    range: { max: 3 },
    effects: [{ type: 'damage', stat: 'magic', power: 70 }],
  },
  mend: {
    name: 'Mend',
    cost: { mp: 3 },
    target: 'ally',
    range: { max: 2 },
    effects: [{ type: 'heal', power: 200 }],
  },
  lull: {
    name: 'Lull',
    target: 'enemy',
    effects: [{ type: 'status', status: 'sleep' }],
  },
  venom: {
    name: 'Venom',
    target: 'enemy',
    effects: [
      { type: 'damage', power: 50 },
      { type: 'status', status: 'poison' },
    ],
  },
  rush: {
    name: 'Rush',
    target: 'self',
    cooldown: 2,
    effects: [{ type: 'status', status: 'haste' }],
  },
  flurry: {
    name: 'Flurry',
    target: 'random-enemy',
    cost: { hp: 10 },
    effects: [{ type: 'damage', power: 40, hits: 3 }],
  },
  leech: {
    name: 'Leech',
    target: 'enemy',
    effects: [{ type: 'damage', power: 100, drain: 50 }],
  },
  blast: {
    name: 'Blast',
    element: 'fire',
    target: 'enemy',
    range: { min: 2, max: 3 },
    area: 1,
    effects: [{ type: 'damage', power: 100 }],
  },
  first: {
    name: 'First strike',
    target: 'enemy',
    priority: 10,
    effects: [{ type: 'damage', power: 60 }],
  },
  shot: {
    name: 'Shot',
    target: 'enemy',
    range: { min: 2, max: 3 },
    effects: [{ type: 'damage', power: 90 }],
  },
});

export const rpg = defineRpg({
  elements: defineElements({ fire: { name: 'Fire' }, wind: { name: 'Wind' } }),
  statuses: defineStatuses({
    poison: { name: 'Poison', duration: 3, everyTurn: { hpPercent: -10 }, persists: true },
    sleep: { name: 'Sleep', duration: 2, blocks: ['act'], endsOnDamage: true },
    haste: {
      name: 'Haste',
      kind: 'buff',
      duration: 3,
      stats: { percent: { speed: 100 } },
      cancels: ['slow'],
    },
    slow: { name: 'Slow', kind: 'debuff', duration: 3, stats: { percent: { speed: -50 } } },
    hush: { name: 'Hush', blocks: ['skills'], duration: 2 },
    root: { name: 'Root', blocks: ['move'], duration: 2 },
    stone: { name: 'Stone', blocks: ['act'] },
  }),
  skills,
  items: defineItems({
    potion: { name: 'Potion', use: { target: 'ally', effects: [{ type: 'heal', amount: 30 }] } },
    feather: {
      name: 'Feather',
      use: { target: 'fallen-ally', effects: [{ type: 'revive', percent: 50 }] },
    },
    tonic: { name: 'Tonic', use: { target: 'ally', effects: [{ type: 'cure' }] } },
    map: { name: 'Map', key: true },
    saber: {
      name: 'Saber',
      equip: { slot: 'weapon', stats: { add: { attack: 12 } }, attack: 'shot', skills: ['venom'] },
    },
  }),
  actors: defineActors({
    noor: {
      name: 'Noor',
      stats: { maxHp: 60, maxMp: 20, attack: 14, defense: 8, magic: 12, resistance: 6, speed: 12 },
      skills: ['ember'],
    },
  }),
  enemies: defineEnemies({
    moth: {
      name: 'Lamp moth',
      level: 2,
      stats: { maxHp: 30, attack: 10, defense: 4, resistance: 2, speed: 8, move: 4 },
      affinities: { fire: 'weak' },
      experience: 12,
      money: 5,
      drops: [{ item: 'potion' }, { item: 'feather', chance: 0 }],
    },
    golem: {
      name: 'Golem',
      stats: { maxHp: 80, attack: 18, defense: 16, resistance: 4, speed: 3, move: 2 },
      affinities: { fire: 'immune', wind: 'absorb' },
      experience: 30,
    },
    mirror: {
      name: 'Mirror',
      stats: { maxHp: 40, attack: 10, speed: 5 },
      affinities: { fire: 'reflect', wind: 'resist' },
      immunities: ['sleep'],
    },
  }),
  terrains: defineTerrains({
    plain: { name: 'Plain' },
    forest: { name: 'Forest', cost: 2, defense: 50, evasion: 10 },
    spring: { name: 'Spring', heal: 10 },
    wall: { name: 'Wall', cost: 'blocked' },
  }),
});

/** A unit with even stats; override what a test is about. */
export function fighter(
  id: string,
  stats: Partial<BattleUnitSetup['stats']> = {},
  rest: Partial<BattleUnitSetup> = {},
): BattleUnitSetup {
  return {
    id,
    name: id[0]!.toUpperCase() + id.slice(1),
    stats: {
      maxHp: 100,
      maxMp: 30,
      attack: 20,
      defense: 10,
      magic: 20,
      resistance: 10,
      speed: 10,
      move: 4,
      ...stats,
    },
    skills: Object.keys(skills),
    ...rest,
  };
}
