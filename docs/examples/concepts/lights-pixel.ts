// Arrows move. Click a cell to dig or fill it: the shadows follow the map.
import { Graphics, Scene, TilemapLayer, behaviors, type TilemapData } from '@blacklight/core';
import { PointLight, lighting, type LightingOptions } from '@blacklight/lights';

const ROWS = [
  '22222222222222222222',
  '2..................2',
  '2..22....2....22...2',
  '2..22....2....22...2',
  '2..................2',
  '2......2222........2',
  '2..............2...2',
  '2..2...........2...2',
  '2..2.....22....2...2',
  '2..................2',
  '22222222222222222222',
];

const level: TilemapData = {
  tileset: { image: '@assets/tiles.png', tileWidth: 16, tileHeight: 16, solid: [1, 2] },
  columns: 20,
  rows: ROWS.length,
  tiles: [...ROWS.join('')].map((c) => (c === '.' ? 0 : Number(c))),
};

class Hero extends Graphics {
  static override hitbox = { type: 'box' as const, x: -4, y: -4, width: 8, height: 8 };
  static override behaviors = [behaviors.eightDirections({ speed: 70 })];

  override create() {
    this.draw.rect(-4, -4, 8, 8).fill(0xffffff);
    this.scene.spawn(PointLight, { parent: this, radius: 90, falloff: 1, color: 0xffe2a8 });
  }
}

export default class Example extends Scene {
  static override assets = ['@assets/tiles.png'];
  // 'pixel' is already the default of a game with `pixelArt`.
  static lighting: LightingOptions = { look: 'pixel', ambient: 0x23233a, steps: 4 };
  private ground!: TilemapLayer;

  override create() {
    lighting(this);
    this.spawn(Graphics, { hitbox: 'none' }).draw.rect(0, 0, 320, 180).fill(0x77777f);
    this.ground = this.spawn(TilemapLayer, { map: level });
    this.spawn(Hero, { x: 150, y: 110 });
    this.spawn(PointLight, {
      x: 40,
      y: 24,
      radius: 80,
      falloff: 1,
      color: 0xff6a3a,
      flicker: { amount: 0.35, speed: 6 },
    });
    this.spawn(PointLight, { x: 282, y: 140, radius: 80, falloff: 1, color: 0x5a8cff });
  }

  override update() {
    if (!this.pointer.pressed) return;
    const { column, row } = this.ground.cellAt(this.pointer.x, this.pointer.y);
    this.ground.setTile(column, row, this.ground.getTile(column, row) === 0 ? 2 : 0);
  }
}

export const config = {
  resolution: { width: 320, height: 180, mode: 'letterbox' as const, pixelArt: true },
};
