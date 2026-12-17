// Pick a blue unit, a cell, then a command; with the keyboard, Enter on an empty cell ends the turn.
// Change the map: 1 is grass, 2 forest (costs 2, protects), 3 rock.
import { Scene, TilemapLayer } from '@blacklight/core';
import { defineEnemies, defineRpg, defineSkills, defineTerrains } from '@blacklight/rpg';
import { boardFromTilemap, createBattle } from '@blacklight/rpg/battle';
import { TacticsView } from '@blacklight/rpg/ui';

const rpg = defineRpg({
  skills: defineSkills({
    bow: {
      name: 'Bow',
      target: 'enemy',
      range: { min: 2, max: 3 },
      effects: [{ type: 'damage', power: 90 }],
    },
    sweep: {
      name: 'Sweep',
      description: 'Also hits the enemies next to the target.',
      target: 'enemy',
      area: 1,
      cooldown: 2,
      effects: [{ type: 'damage', power: 80 }],
    },
  }),
  enemies: defineEnemies({
    moth: {
      name: 'Lamp moth',
      stats: { maxHp: 26, attack: 13, defense: 4, speed: 9, move: 4 },
      experience: 12,
    },
    cairn: {
      name: 'Cairn',
      stats: { maxHp: 48, attack: 18, defense: 12, speed: 4, move: 2 },
      experience: 30,
    },
  }),
  terrains: defineTerrains({
    grass: { name: 'Grass' },
    forest: { name: 'Forest', cost: 2, defense: 25, evasion: 10 },
    rock: { name: 'Rock', cost: 'blocked' },
  }),
});

const ridge = {
  tileset: { image: '@assets/ridge.png', tileWidth: 64, tileHeight: 64 },
  columns: 12,
  rows: 7,
  // prettier-ignore
  tiles: [
    1, 1, 1, 1, 1, 3, 1, 1, 1, 1, 1, 1,
    1, 1, 1, 2, 1, 3, 1, 1, 1, 2, 1, 1,
    1, 1, 1, 2, 2, 1, 1, 1, 2, 2, 1, 1,
    1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    1, 1, 3, 1, 1, 1, 2, 1, 1, 1, 1, 1,
    1, 1, 3, 1, 1, 1, 2, 3, 1, 1, 1, 1,
    1, 1, 1, 1, 1, 1, 1, 3, 1, 1, 1, 1,
  ],
};

export default class Example extends Scene {
  static override assets = ['@assets/ridge.png'];

  override create() {
    const map = this.spawn(TilemapLayer, { map: ridge, x: 256, y: 80 });
    const battle = createBattle(rpg, {
      seed: this.random.int(0, 1e9),
      board: boardFromTilemap(ridge, { 2: 'forest', 3: 'rock' }, 'grass'),
      party: [
        {
          id: 'tam',
          name: 'Tam',
          stats: { maxHp: 60, attack: 18, defense: 10, speed: 8, move: 4 },
          skills: ['sweep'],
          cell: { column: 2, row: 2 },
        },
        {
          id: 'ilse',
          name: 'Ilse',
          stats: { maxHp: 40, attack: 16, defense: 6, speed: 12, move: 4 },
          attack: 'bow',
          cell: { column: 1, row: 4 },
        },
      ],
      enemies: [
        { enemy: 'moth', cell: { column: 8, row: 1 } },
        { enemy: 'moth', cell: { column: 9, row: 4 } },
        { enemy: 'cairn', cell: { column: 9, row: 3 } },
      ],
    });
    const view = this.spawn(TacticsView, { battle, map });
    void view.finished.then(() => this.goto('main'));
  }
}
