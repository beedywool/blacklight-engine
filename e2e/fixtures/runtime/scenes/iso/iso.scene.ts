// Core maps gate (e2e/core-maps.spec.ts): an isometric map with walls, stairs and raised ground.
import { Graphics, Scene, behaviors, loadTilemap, type LoadedTilemap } from '@blacklight/core';
import town from './town.tilemap.json';

/** A pawn whose feet are at its position. */
class Pawn extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 6 };
  static override behaviors = [
    behaviors.gridMovement({ map: 'ground', speed: 6, controlled: false }),
  ];

  override create() {
    this.draw.rect(-7, -38, 14, 38).fill(0xff3b30);
  }
}

export default class Iso extends Scene {
  static override layers = ['ground', 'actors'];
  static override layerSort = { actors: 'iso' as const };
  map!: LoadedTilemap;
  pawns: Pawn[] = [];

  override create() {
    this.map = loadTilemap(this, town);
    this.camera.zoom = 0.5;
    this.camera.centerOn(320, 150);
    const { ground } = this.map;
    // Behind a wall, in front of one, on the raised ground, behind a crate.
    for (const [column, row] of [
      [3, 1],
      [2, 4],
      [8, 1],
      [6, 4],
    ] as const)
      this.pawns.push(
        this.spawn(Pawn, { ...ground.cellToScene(column, row), layer: 'actors' }) as Pawn,
      );
  }
}
