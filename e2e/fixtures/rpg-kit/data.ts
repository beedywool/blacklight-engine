// The whole game of the fixture, apart from its maps. Names, story and numbers are original.
import type { Game } from '@blacklight/core';
import {
  defineActors,
  defineEnemies,
  defineItems,
  defineQuests,
  defineRpg,
  defineScripts,
  defineShops,
  defineSkills,
  setupRpg,
  type Rpg,
  type RpgConfig,
} from '@blacklight/rpg';
import { rpgScreens } from '@blacklight/rpg/ui';
import '@blacklight/rpg/style.css';

const skills = defineSkills({
  lantern: {
    name: 'Lantern flare',
    description: 'Light that stings one enemy.',
    cost: { mp: 4 },
    target: 'enemy',
    effects: [{ type: 'damage', stat: 'magic', power: 130 }],
  },
});
const items = defineItems({
  tonic: {
    name: 'Tonic',
    description: 'Bitter. Gives back 25 HP.',
    price: 12,
    use: { target: 'ally', effects: [{ type: 'heal', amount: 25 }] },
  },
  bell: { name: 'Fen bell', description: 'It has not rung for years.', key: true },
  'mill-key': { name: 'Mill key', key: true },
  billhook: {
    name: 'Billhook',
    description: 'For reeds, and for what hides in them.',
    price: 45,
    equip: { slot: 'weapon', stats: { add: { attack: 7 } } },
  },
  charm: {
    name: 'Reed charm',
    description: 'Woven by Orla.',
    equip: { slot: 'charm', stats: { add: { maxHp: 12 } } },
  },
});
const data = defineRpg({
  skills,
  items,
  actors: defineActors({
    noor: {
      name: 'Noor',
      stats: { maxHp: 44, maxMp: 12, attack: 14, defense: 8, magic: 11, speed: 11 },
      growth: { maxHp: 6, maxMp: 1, attack: 2, defense: 1, magic: 1.5, speed: 1 },
      learns: [{ level: 2, skill: 'lantern' }],
    },
  }),
  enemies: defineEnemies({
    moth: {
      name: 'Lamp moth',
      stats: { maxHp: 26, attack: 11, defense: 4, speed: 8 },
      experience: 12,
      money: 5,
    },
  }),
});

const quests = defineQuests({
  bell: {
    name: 'The bell of Low Fen',
    description: 'The village bell was put away in the cellar, and nobody dares to fetch it.',
    steps: {
      find: { text: 'Find the bell in the old cellar.', when: { items: { bell: 1 } } },
      return: { text: 'Bring the bell back to Orla.' },
    },
    reward: { money: 40, experience: 30, items: { charm: 1 } },
  },
});

const shops = defineShops({
  stall: { name: "Brom's stall", sells: ['tonic', { item: 'billhook', stock: 1 }] },
});

const scripts = defineScripts({
  orla: async ({ rpg, say, choose, startQuest, take, complete }) => {
    if (rpg.quests.status('bell') === 'completed') return say('Listen. That is our bell.');
    if (rpg.quests.isAt('bell', 'return')) {
      await say('You found it! Give it here.');
      await take('bell');
      return complete('bell');
    }
    if (rpg.quests.status('bell') === 'active') return say('The cellar is the door on the left.');
    await say('Our bell lies in the cellar. Will you fetch it?');
    if ((await choose({ yes: 'I will', no: 'Not today' }, { cancel: 'no' })) === 'no')
      return say('The fen can wait. It always does.');
    await startQuest('bell');
  },
  moth: async ({ say, startBattle }) => {
    await say('Something flutters in the dark…');
    await startBattle(['moth', 'moth']);
  },
});

declare module '@blacklight/rpg' {
  interface RpgRegister {
    items: keyof typeof items;
    skills: keyof typeof skills;
    quests: typeof quests;
    shops: keyof typeof shops;
  }
}

export const config: RpgConfig = {
  data,
  quests,
  shops,
  scripts,
  speakers: { orla: { name: 'Orla', color: '#c99be0' } },
  start: { party: ['noor'], money: 60, items: { tonic: 1 }, map: 'village' },
  battle: { speed: 6 },
  screens: rpgScreens,
};
export const rpgFor = (game: Game): Rpg => setupRpg(game, config);
