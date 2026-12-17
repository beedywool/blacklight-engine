import { Graphics, Scene } from '@blacklight/core';
// The surface alone: this scene must not load Rapier (e2e/water.spec.ts checks the requests).
import { WaterSurface } from '@blacklight/physics/water';

class Stone extends Graphics {
  override create() {
    this.draw.circle(0, 0, 26).fill(0xf2f2f2);
  }

  override update() {
    const { dt } = this.game.time;
    this.velocity.y = this.y > 420 ? 90 : this.velocity.y + 1400 * dt;
  }
}

/** A stone falls into a calm pool at a fixed step. */
export default class Pool extends Scene {
  override create() {
    // The benchmark (e2e/bench-water.spec.ts) opens the same build with `?bench=<mode>`.
    const query = new URLSearchParams(location.search);
    const mode = query.get('bench');
    if (mode) {
      void this.goto('bench', { mode, max: Number(query.get('particles') ?? 600) });
      return;
    }
    this.spawn(Graphics, { zIndex: -10 }).draw.rect(0, 0, 1280, 720).fill(0x16181d);
    this.spawn(WaterSurface, { y: 400, zIndex: 10, options: { depth: 320 } });
    this.spawn(Stone, { x: 640, y: 60 }).hitbox = { type: 'circle', radius: 26 };
  }
}
