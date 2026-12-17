// The game of the fixture. Original names and numbers, made for these tests.
import {
  defineActors,
  defineElements,
  defineEnemies,
  defineItems,
  defineRpg,
  defineSkills,
  defineStatuses,
  defineTerrains,
} from '@blacklight/rpg';

export const rpg = defineRpg({
  elements: defineElements({ fire: { name: 'Fire' }, wind: { name: 'Wind' } }),
  statuses: defineStatuses({
    poison: { name: 'Poison', duration: 3, everyTurn: { hpPercent: -8 } },
    sleep: { name: 'Sleep', duration: 2, blocks: ['act'], endsOnDamage: true },
    haste: { name: 'Haste', kind: 'buff', duration: 3, stats: { percent: { speed: 50 } } },
  }),
  skills: defineSkills({
    ember: {
      name: 'Ember',
      description: 'A spark that burns one enemy.',
      element: 'fire',
      cost: { mp: 4 },
      target: 'enemy',
      range: { max: 3 },
      effects: [{ type: 'damage', stat: 'magic', power: 120 }],
    },
    gale: {
      name: 'Gale',
      description: 'Wind cuts every enemy.',
      element: 'wind',
      cost: { mp: 6 },
      target: 'all-enemies',
      range: { max: 3 },
      effects: [{ type: 'damage', stat: 'magic', power: 70 }],
    },
    mend: {
      name: 'Mend',
      description: 'Closes the wounds of one ally.',
      cost: { mp: 3 },
      target: 'ally',
      range: { max: 2 },
      effects: [{ type: 'heal', power: 200 }],
    },
    venom: {
      name: 'Venom',
      description: 'A weak blow that poisons.',
      cost: { mp: 2 },
      target: 'enemy',
      effects: [
        { type: 'damage', power: 50 },
        { type: 'status', status: 'poison' },
      ],
    },
  }),
  items: defineItems({
    potion: {
      name: 'Potion',
      description: 'Restores 30 HP.',
      use: { target: 'ally', effects: [{ type: 'heal', amount: 30 }] },
    },
  }),
  actors: defineActors({
    noor: {
      name: 'Noor',
      stats: {
        maxHp: 62,
        maxMp: 24,
        attack: 14,
        defense: 8,
        magic: 14,
        resistance: 8,
        speed: 12,
        move: 4,
      },
      skills: ['ember', 'gale', 'mend'],
    },
    tam: {
      name: 'Tam',
      stats: {
        maxHp: 84,
        maxMp: 8,
        attack: 18,
        defense: 11,
        magic: 5,
        resistance: 6,
        speed: 8,
        move: 3,
      },
      skills: ['venom'],
    },
    ilse: {
      name: 'Ilse',
      stats: {
        maxHp: 56,
        maxMp: 18,
        attack: 12,
        defense: 7,
        magic: 11,
        resistance: 9,
        speed: 15,
        move: 5,
      },
      skills: ['mend', 'venom'],
    },
  }),
  enemies: defineEnemies({
    moth: {
      name: 'Lamp moth',
      level: 2,
      stats: { maxHp: 34, attack: 11, defense: 4, resistance: 3, speed: 9, move: 4 },
      affinities: { fire: 'weak' },
      experience: 12,
      money: 5,
      drops: [{ item: 'potion' }],
    },
    golem: {
      name: 'Cairn',
      level: 4,
      stats: { maxHp: 70, attack: 17, defense: 13, resistance: 4, speed: 4, move: 3 },
      affinities: { wind: 'weak', fire: 'resist' },
      experience: 30,
      money: 12,
    },
  }),
  terrains: defineTerrains({
    plain: { name: 'Plain' },
    forest: { name: 'Forest', cost: 2, defense: 25, evasion: 10 },
    wall: { name: 'Rock', cost: 'blocked' },
  }),
});

export const member = (actor: keyof (typeof rpg)['actors'] & string) => {
  const { stats, skills } = rpg.actors[actor]!;
  return {
    id: actor,
    name: rpg.actors[actor]!.name ?? actor,
    actor,
    stats,
    skills: [...(skills ?? [])],
  };
};
