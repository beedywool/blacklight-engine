// Click to drop a stone at the pointer. The surface is made of springs: try a lower `stiffness` for
// slow swells, a higher `spread` for faster waves, or `bands: 5` for flat colors.
import { Graphics, Scene, Text } from '@blacklight/core';
import { WaterSurface } from '@blacklight/physics/water';

class Stone extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 20 };

  override create() {
    this.draw.circle(0, 0, 20).fill(0xf2f2f2);
  }

  override update() {
    const { dt } = this.game.time;
    // The water (a WaterZone) slows the stone down; it keeps sinking.
    this.velocity.y += 1200 * dt;
    if (this.y > 760) this.destroy();
  }
}

export default class Example extends Scene {
  override create() {
    this.spawn(WaterSurface, {
      y: 380,
      zIndex: 10,
      drag: 8,
      options: {
        depth: 340,
        stiffness: 12,
        spread: 260,
        waves: { amplitude: 3, length: 220, speed: 50 },
        color: 0x4a7fb0,
        deepColor: 0x0e1a2b,
      },
    });
    this.spawn(Text, { x: 640, y: 40, text: 'Click to drop a stone', style: { fill: 0xbdbdbd } });
    this.spawn(Stone, { x: 640, y: 80 });
  }

  override update() {
    if (this.pointer.pressed) this.spawn(Stone, { x: this.pointer.x, y: this.pointer.y });
  }
}
