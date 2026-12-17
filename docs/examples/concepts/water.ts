// Run into the pool: arrows swim, Space strokes, and jumps out when the head is above the water.
// The current carries everything to the right.
import {
  Graphics,
  Scene,
  WaterZone,
  behaviors,
  type GameObject,
  type Platformer,
  type WaterEvent,
} from '@blacklight/core';

const GRAVITY = 1400;

class Hero extends Graphics {
  static override behaviors = [
    behaviors.platformer({ speed: 340, jumpStrength: 860, swim: { speed: 240, jump: 900 } }),
  ];

  override create() {
    this.draw.rect(-18, -28, 36, 56).fill(0xffffff);
  }

  override update() {
    this.tint = this.behavior<Platformer>('platformer')!.swimming ? 0x9fc6e8 : 0xffffff;
  }
}

/** Not driven by a behavior: the water pushes its velocity up. */
class Crate extends Graphics {
  override create() {
    this.draw.rect(-26, -26, 52, 52).fill(0x8a6a44);
  }

  override update() {
    this.velocity.y += GRAVITY * this.game.time.dt;
    if (this.x > 980) this.teleport(330, 380);
  }
}

export default class Example extends Scene {
  static override layers = ['main', 'front'];

  override create() {
    for (const [x, y, width, height] of [
      [0, 400, 280, 320],
      [280, 660, 720, 60],
      [1000, 400, 280, 320],
    ] as const) {
      const block = this.spawn(Graphics, { x, y });
      block.draw.rect(0, 0, width, height).fill(0x3a3a3a);
      block.collision.solid = true;
    }
    const pool = { x: 280, y: 430 };
    this.spawn(Graphics, { ...pool, layer: 'front', alpha: 0.45 })
      .draw.rect(0, 0, 720, 230)
      .fill(0x3f76a8);
    this.spawn(WaterZone, {
      ...pool,
      hitbox: { type: 'box', width: 720, height: 230 },
      buoyancy: 0.9,
      current: { x: 50, y: 0 },
      detects: 'Hero',
    });
    this.spawn(WaterZone, {
      ...pool,
      hitbox: { type: 'box', width: 720, height: 230 },
      buoyancy: 1.6,
      gravity: GRAVITY,
      current: { x: 50, y: 0 },
      detects: 'Crate',
    });
    this.listen(this.events, 'water-enter', ({ object }: WaterEvent) => this.splash(object));
    this.spawn(Crate, { x: 420, y: 300 });
    this.spawn(Hero, { x: 140, y: 360 });
  }

  private splash(object: GameObject) {
    const ring = this.spawn(Graphics, { x: object.x, y: 430, layer: 'front' });
    ring.draw.ellipse(0, 0, 50, 8).stroke({ color: 0xffffff, width: 4 });
    this.tween(ring, { alpha: 0 }, { duration: 500 });
    this.after(500, () => ring.destroy());
  }
}
