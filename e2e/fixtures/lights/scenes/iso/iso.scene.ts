import { Scene, TilemapLayer } from '@blacklight/core';
import { lighting, PointLight, type LightingOptions } from '@blacklight/lights';

const SIZE = 14;

/** Isometric map: lights are ellipses on the ground, blocks cast the shadow of their footprint. */
export default class Iso extends Scene {
  static override assets = ['@assets/blocks.png'];
  static override layers = ['ground', 'actors'];
  static override layerSort = { actors: 'iso' as const };
  static lighting: LightingOptions = {
    look: 'smooth',
    ambient: 0x303040,
    groundRatio: 0.5,
    quality: 'high',
  };

  override create() {
    lighting(this);
    const tileset = { image: '@assets/blocks.png', tileWidth: 32, tileHeight: 32, offsetY: 0 };
    const map = (tiles: number[], solid: boolean) => ({
      tileset,
      projection: 'isometric' as const,
      columns: SIZE,
      rows: SIZE,
      cellWidth: 32,
      cellHeight: 16,
      tiles,
      solid,
    });
    const cells = Array.from({ length: SIZE * SIZE }, (_, i) => [i % SIZE, Math.floor(i / SIZE)]);
    const at = { x: 96, y: 60 };
    this.spawn(TilemapLayer, {
      ...at,
      layer: 'ground',
      map: map(
        cells.map(() => 1),
        false,
      ),
    });
    const blocks = this.spawn(TilemapLayer, {
      ...at,
      layer: 'actors',
      map: map(
        cells.map(([c, r]) => ((c === 9 && r! > 4 && r! < 9) || (c === 4 && r === 10) ? 2 : 0)),
        true,
      ),
    });
    const { x, y } = blocks.cellToScene(6, 6);
    this.spawn(PointLight, { x, y, radius: 230, falloff: 1.2, softness: 0.04 });
  }
}
