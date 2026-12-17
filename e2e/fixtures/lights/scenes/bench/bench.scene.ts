import { Graphics, Scene, TilemapLayer } from '@blacklight/core';
import { lighting, PointLight, type LightingOptions } from '@blacklight/lights';

/** Set from the page before the scene starts. */
export interface BenchParams {
  /** `'off'`: the same scene without lighting, to compare with. */
  look: 'smooth' | 'pixel' | 'off';
  lights: number;
  shadows: boolean;
}

const COLUMNS = 400;
const ROWS = 200;

/** A 400 × 200 map with pillars everywhere, 60 moving boxes, and lights that move, all in view. */
export default class Bench extends Scene<BenchParams> {
  static override assets = ['@assets/walls.png'];
  static lighting: LightingOptions = {};
  private moving: { x: number; y: number }[] = [];

  override create({ look, lights, shadows }: BenchParams) {
    Bench.lighting = {
      look: look === 'pixel' ? 'pixel' : 'smooth',
      ambient: 0x202028,
      quality: 'high',
    };
    if (look !== 'off') lighting(this);
    this.spawn(Graphics, { hitbox: 'none' }).draw.rect(0, 0, 6400, 3200).fill(0x9098a0);
    this.spawn(TilemapLayer, {
      map: {
        tileset: { image: '@assets/walls.png', tileWidth: 16, tileHeight: 16 },
        columns: COLUMNS,
        rows: ROWS,
        tiles: Array.from({ length: COLUMNS * ROWS }, (_, i) => {
          const c = i % COLUMNS;
          const r = Math.floor(i / COLUMNS);
          return (c % 8 < 2 && r % 7 < 2) || r === 22 ? 1 : 0;
        }),
        solid: true,
      },
    });
    const at = () => ({ x: this.random.float(0, 640), y: this.random.float(0, 360) });
    for (let i = 0; i < 60; i++) {
      const box = this.spawn(Graphics, at());
      box.draw.rect(-4, -4, 8, 8).fill(0xffffff);
      this.moving.push(box);
    }
    const colors = [0xff8040, 0x4080ff, 0x60ff90, 0xffe060];
    for (let i = 0; look !== 'off' && i < lights; i++)
      this.moving.push(
        this.spawn(PointLight, {
          ...at(),
          radius: 90 + (i % 4) * 20,
          color: colors[i % 4],
          intensity: 0.7,
          shadows,
        }),
      );
  }

  override update() {
    this.moving.forEach((object, i) => {
      object.x += i % 2 ? 0.7 : -0.6;
      if (object.x > 640) object.x -= 640;
      if (object.x < 0) object.x += 640;
    });
  }
}
