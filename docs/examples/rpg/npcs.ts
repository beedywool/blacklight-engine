// Three hens wander in the pen, the guard walks his round. They avoid walls and each other, and do
// the same on every run. Change the radius, the pause or the corners of the route.
import { Graphics, Scene, TilemapLayer, behaviors, type TilemapData } from '@blacklight/core';
import { rpgBehaviors } from '@blacklight/rpg';

const ROWS = [
  '################',
  '#..............#',
  '#.####..####...#',
  '#.#........#...#',
  '#.#........#...#',
  '#.#........#...#',
  '#.##########...#',
  '#..............#',
  '################',
];
const map: TilemapData = {
  columns: 16,
  rows: 9,
  tiles: ROWS.flatMap((row) => [...row].map((c) => (c === '#' ? 4 : 1))),
  tileset: { image: '@assets/fen-tiles.png', tileWidth: 32, tileHeight: 32, solid: [4] },
};
const at = (column: number, row: number) => ({ x: column * 32 + 16, y: row * 32 + 16 });

class Hen extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 8 };
  static override behaviors = [
    behaviors.gridMovement({ map: true, speed: 2, controlled: false }),
    rpgBehaviors.wander({ radius: 3, pause: 900 }),
  ];
  override create() {
    this.draw.circle(0, 0, 8).fill(0xffffff).circle(0, -3, 3).fill(0xe05a4a);
  }
}

class Guard extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 10 };
  static override behaviors = [
    behaviors.gridMovement({ map: true, speed: 4, controlled: false }),
    rpgBehaviors.route({
      route: [
        { column: 1, row: 1 },
        { column: 13, row: 1 },
        { column: 13, row: 7 },
        { column: 1, row: 7 },
      ],
      pause: 400,
    }),
  ];
  override create() {
    this.draw.rect(-10, -10, 20, 20).fill(0x3ec1d3);
  }
}

export default class Example extends Scene {
  static override assets = ['@assets/fen-tiles.png'];

  override create() {
    this.camera.zoom = 2.4;
    this.camera.x = 256;
    this.camera.y = 144;
    this.spawn(TilemapLayer, { map });
    for (const [column, row] of [
      [4, 4],
      [7, 3],
      [8, 5],
    ] as const)
      this.spawn(Hen, at(column, row));
    this.spawn(Guard, at(1, 1));
  }
}
