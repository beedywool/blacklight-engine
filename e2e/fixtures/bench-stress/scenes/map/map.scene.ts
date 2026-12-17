import { Scene, TilemapLayer, type TilemapData } from '@blacklight/core';
import { measure, time } from '../../measure';

const SIZE = Number(new URLSearchParams(location.search).get('size') ?? 512);

/** OPT-01: a map of 512 × 512 tiles (262,144), crossed by the camera, with paths searched on it. */
export default class Map extends Scene {
  static override size = { width: SIZE * 32, height: SIZE * 32 };

  override create() {
    const start = performance.now();
    const { random } = this;
    const map: TilemapData = {
      columns: SIZE,
      rows: SIZE,
      tileset: { image: 'runner@32x32', tileWidth: 32, tileHeight: 32, solid: [8] },
      tiles: Array.from({ length: SIZE * SIZE }, () => (random.chance(0.2) ? 8 : random.int(1, 7))),
    };
    const ground = this.spawn(TilemapLayer, { map });
    this.camera.centerOn(2000, 2000);
    const free = (column: number, row: number) => {
      while (ground.isSolid(column, row)) column++;
      return { column, row };
    };
    void measure(this as never, performance.now() - start, () => ({
      pathMs: time(20, () => ground.findPath(free(50, 50), free(95, 90))),
      digMs: time(10, () => {
        for (let i = 0; i < 64; i++) ground.setTile(60 + (i % 8), 60 + (i >> 3), random.int(1, 7));
        (this as Scene<never>).draw(1);
      }),
    }));
  }

  override update() {
    this.camera.centerOn(2000 + ((this.steps * 12) % 8000), 2000);
  }
}
