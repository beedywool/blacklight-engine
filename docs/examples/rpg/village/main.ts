// Arrows walk, Enter talks and opens, Escape is the menu; or tap. The sign, the chest, the doors and
// Pip are objects of fen.tilemap.json: no code. Orla's script is below: make her give something else.
import { Scene, type GameConfig } from '@blacklight/core';
import { defineActors, defineItems, defineRpg, defineScripts, startMap } from '@blacklight/rpg';
import type { MapParams } from '@blacklight/rpg';
import { rpgScreens } from '@blacklight/rpg/ui';
import map from './fen.tilemap.json';
import Noor from './objects/noor/noor.object';

const data = defineRpg({
  actors: defineActors({
    noor: { name: 'Noor', stats: { maxHp: 40, attack: 12, defense: 8, speed: 10 } },
  }),
  items: defineItems({
    tonic: {
      name: 'Tonic',
      description: 'Bitter. Gives back 25 HP.',
      use: { target: 'ally', effects: [{ type: 'heal', amount: 25 }] },
    },
    key: { name: 'House key', key: true },
  }),
});

const scripts = defineScripts({
  orla: async ({ rpg, say, choose, give, move, face }) => {
    if (rpg.bag.has('key')) return say('Go on in. Keep what you find.');
    await say('That house? It was mine. Do you want the key?');
    const answer = await choose({ yes: 'Yes, please', no: 'No, thank you' }, { cancel: 'no' });
    if (answer === 'no') return say('As you like.');
    await give('key');
    await move('self', 'right', 2);
    face('self', 'hero');
    await say('Mind the third step!');
  },
});

export const config: Partial<GameConfig> = {
  id: 'dev.blacklight.example.village',
  input: { actions: { interact: ['Enter', 'Space', 'KeyE', 'Pad:A'] } },
};

export default class Example extends Scene<MapParams> {
  static override assets = ['@assets/fen-tiles.png'];
  static override layers = ['ground', 'actors'];
  static override layerSort = { actors: 'y' as const };

  override create(params: MapParams) {
    this.camera.zoom = 3;
    startMap(this, {
      map,
      hero: Noor,
      params,
      scripts,
      rpg: { data, start: { party: ['noor'], money: 10 }, screens: rpgScreens },
    });
  }
}
