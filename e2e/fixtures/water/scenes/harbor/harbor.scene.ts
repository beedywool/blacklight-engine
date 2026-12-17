import { Graphics, Scene, type HitboxSpec } from '@blacklight/core';
import { physics, type BodyOptions } from '@blacklight/physics';
import { WaterSurface } from '@blacklight/physics/water';

type Shape = Exclude<HitboxSpec, string>;

function body(hitbox: Shape, color: number, options: BodyOptions) {
  return class Body extends Graphics {
    static override hitbox = hitbox;
    static override behaviors = [physics.body(options)];
    override create() {
      if (hitbox.type === 'circle') this.draw.circle(0, 0, hitbox.radius);
      else if (hitbox.type === 'polygon') this.draw.poly(hitbox.points.flat());
      else this.draw.rect(hitbox.x ?? 0, hitbox.y ?? 0, hitbox.width, hitbox.height);
      this.draw.fill(color).stroke({ color: 0xffffff, width: 2, alpha: 0.6 });
    }
  };
}

const box = (width: number, height: number) =>
  ({ type: 'box', x: -width / 2, y: -height / 2, width, height }) as const;

const BOAT: Shape = {
  type: 'polygon',
  points: [
    [-90, -24],
    [90, -24],
    [60, 24],
    [-60, 24],
  ],
};

/** Bodies of every shape and density dropped into the water. */
export default class Harbor extends Scene {
  override create() {
    this.spawn(Graphics, { zIndex: -10 }).draw.rect(0, 0, 1280, 720).fill(0x16181d);
    this.spawn(WaterSurface, { y: 380, zIndex: 10, options: { depth: 340 } });
    this.spawn(body(box(1280, 40), 0x3a3a3a, { type: 'fixed' }), { x: 640, y: 700 });
    const drop = (type: ReturnType<typeof body>, x: number, y: number, rotation = 0) =>
      this.spawn(type, { x, y, rotation });
    drop(body(box(140, 28), 0xc98f4e, { density: 0.5 }), 200, 200, 0.4);
    drop(body(BOAT, 0xe60012, { density: 0.4, ballast: 16 }), 480, 120);
    drop(body({ type: 'circle', radius: 34 }, 0xffd60a, { density: 0.2 }), 740, 60);
    drop(body(box(60, 60), 0xb07a3a, { density: 0.5, ballast: 12 }), 920, 160, 0.5);
    drop(body(box(56, 56), 0x8a8f99, { density: 3 }), 1100, 180);
  }
}
