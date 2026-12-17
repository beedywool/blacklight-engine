// Arrows walk, Enter reads and picks, Escape opens the journal with the other pages; or tap. Read the
// board, then pick three flowers. Add a step, or change what the quest gives.
import { Graphics, Scene, behaviors, type GameConfig, type TilemapFile } from '@blacklight/core';
import {
  defineActors,
  defineItems,
  defineQuests,
  defineRpg,
  defineScripts,
  rpgBehaviors,
  startMap,
} from '@blacklight/rpg';
import { rpgScreens } from '@blacklight/rpg/ui';

const data = defineRpg({
  actors: defineActors({ noor: { name: 'Noor', stats: { maxHp: 40, attack: 12 } } }),
  items: defineItems({ daisy: { name: 'Marsh daisy' }, ribbon: { name: 'Blue ribbon' } }),
});

const quests = defineQuests({
  garland: {
    name: 'A garland for the bridge',
    description: 'The bridge of Low Fen turns a hundred today.',
    steps: {
      pick: { text: 'Pick three marsh daisies.', when: { items: { daisy: 3 } } },
      hang: { text: 'Bring them to the board.' },
    },
    reward: { money: 25, experience: 20, items: { ribbon: 1 } },
  },
});

const scripts = defineScripts({
  board: async ({ rpg, say, take, startQuest, complete }) => {
    switch (rpg.quests.status('garland')) {
      case 'none':
        await say('"Wanted: three marsh daisies."');
        return startQuest('garland');
      case 'active':
        if (!rpg.quests.isAt('garland', 'hang')) return say('"Three daisies", it says.');
        await take('daisy', 3);
        return complete('garland');
      default:
        return say('"Thank you, whoever you are."');
    }
  },
  flower: async ({ give }) => give('daisy'),
});

const [GRASS, TREE, SIGN, FLOWER] = [1, 5, 9, 12];
const ground = Array.from({ length: 12 * 7 }, (_, i) => {
  const [column, row] = [i % 12, Math.floor(i / 12)];
  return column === 0 || column === 11 || row === 0 || row === 6 ? TREE : GRASS;
});
const tile = (column: number, row: number) => ({
  shape: 'tile' as const,
  x: column * 32,
  y: row * 32,
  width: 32,
  height: 32,
});
const flower = (id: number, column: number, row: number) => ({
  id,
  type: 'Event',
  name: `flower-${id}`,
  tile: FLOWER,
  ...tile(column, row),
  // Picked once; it stays where it is, and has nothing more to give.
  properties: { script: 'flower', once: true, solid: true },
});
const map: TilemapFile = {
  columns: 12,
  rows: 7,
  cellWidth: 32,
  cellHeight: 32,
  tilesets: [{ image: '@assets/fen-tiles.png', tileWidth: 32, tileHeight: 32, solid: [TREE] }],
  layers: [
    { type: 'tiles', name: 'ground', tiles: ground },
    {
      type: 'objects',
      name: 'actors',
      objects: [
        { id: 1, type: 'Spawn', name: 'start', shape: 'point', x: 176, y: 144 },
        {
          id: 2,
          type: 'Event',
          name: 'board',
          tile: SIGN,
          ...tile(5, 2),
          properties: { script: 'board', solid: true },
        },
        flower(3, 2, 2),
        flower(4, 9, 3),
        flower(5, 3, 5),
      ],
    },
  ],
};

class Hero extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 9 };
  static override behaviors = [rpgBehaviors.hero({ speed: 5 }), behaviors.interactor()];

  override create() {
    this.draw.circle(0, 0, 10).fill(0x2f6fb0).circle(0, 0, 4).fill(0xffffff);
  }
}

export const config: Partial<GameConfig> = {
  id: 'dev.blacklight.example.quests',
  input: { actions: { interact: ['Enter', 'Space', 'KeyE', 'Pad:A'] } },
};

export default class Example extends Scene {
  static override assets = ['@assets/fen-tiles.png'];
  static override layers = ['ground', 'actors'];

  override create() {
    this.camera.zoom = 3;
    startMap(this, {
      map,
      hero: Hero,
      scripts,
      rpg: { data, quests, start: { party: ['noor'] }, screens: rpgScreens },
    });
  }
}
