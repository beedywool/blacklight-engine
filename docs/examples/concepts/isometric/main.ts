// Click a cell to walk there, over the stairs to the raised ground; arrows walk along the diamonds.
// The pointer picks the cell that is seen, heights included.
import {
  Graphics,
  Scene,
  behaviors,
  loadTilemap,
  type GridMovement,
  type LoadedTilemap,
} from '@blacklight/core';
import town from './town.tilemap.json';

class Hero extends Graphics {
  static override behaviors = [behaviors.gridMovement({ map: 'ground', speed: 6 })];

  override create() {
    // Its position is the point between its feet.
    this.draw.ellipse(0, 0, 14, 7).fill({ color: 0x000000, alpha: 0.4 });
    this.draw.rect(-9, -40, 18, 38).fill(0xffffff);
    this.draw.rect(-9, -40, 18, 8).fill(0xe60012);
  }
}

export default class Example extends Scene {
  static override assets = ['@assets/iso-ground.png', '@assets/iso-blocks.png'];
  static override layers = ['ground', 'actors'];
  static override layerSort = { actors: 'iso' as const };
  private map!: LoadedTilemap;
  private hero!: Hero;
  private cursor!: Graphics;

  override create() {
    this.map = loadTilemap(this, town);
    const start = this.map.find('start')!;
    this.hero = this.spawn(Hero, { ...start.placement });
    // Above the ground, under the actors.
    this.cursor = this.spawn(Graphics, { layer: 'ground' });
    this.cursor.draw.poly([-32, 0, 0, -16, 32, 0, 0, 16]).stroke({ color: 0xffffff, width: 2 });
    this.camera.zoom = 1.8;
    this.camera.centerOn(320, 150);
  }

  override update() {
    const { ground } = this.map;
    const cell = ground.pickCell(this.pointer.x, this.pointer.y);
    this.cursor.visible = cell !== undefined;
    if (!cell) return;
    const { x, y, elevation } = ground.cellToScene(cell.column, cell.row);
    this.cursor.elevation = elevation;
    this.cursor.teleport(x, y);
    if (this.pointer.pressed)
      this.hero.behavior<GridMovement>('gridMovement')!.moveTo(cell.column, cell.row);
  }
}
