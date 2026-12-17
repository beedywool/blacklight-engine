// Rapier bodies float on the same water by their density. Click to drop a crate. Change the
// densities, the `current`, or take the `ballast` of the boat away.
import { Graphics, Scene, type HitboxSpec } from '@blacklight/core';
import { physics, type BodyOptions } from '@blacklight/physics';
import { WaterSurface } from '@blacklight/physics/water';

type Shape = Exclude<HitboxSpec, string>;

/** A game object class drawn from its hitbox. */
function body(shape: Shape, color: number, options: BodyOptions) {
  return class extends Graphics {
    static override hitbox = shape;
    static override behaviors = [physics.body(options)];
    override create() {
      if (shape.type === 'circle') this.draw.circle(0, 0, shape.radius);
      else if (shape.type === 'polygon') this.draw.poly(shape.points.flat());
      else this.draw.rect(shape.x ?? 0, shape.y ?? 0, shape.width, shape.height);
      this.draw.fill(color);
    }
  };
}

const box = (width: number, height: number): Shape => ({
  type: 'box',
  x: -width / 2,
  y: -height / 2,
  width,
  height,
});

const Wall = body(box(20, 720), 0x3a3a3a, { type: 'fixed' });
const Plank = body(box(180, 24), 0xbdbdbd, { density: 0.4 });
const Crate = body(box(56, 56), 0x8f8f8f, { density: 0.4, ballast: 10 });
const Ball = body({ type: 'circle', radius: 30 }, 0xf2f2f2, { density: 0.1 });
const Stone = body(box(48, 48), 0x5c5c5c, { density: 3 });
const Boat = body(
  {
    type: 'polygon',
    points: [
      [-100, -26],
      [100, -26],
      [64, 26],
      [-64, 26],
    ],
  },
  0xe60012,
  { density: 0.3, ballast: 20 },
);

export default class Example extends Scene {
  override create() {
    this.spawn(WaterSurface, {
      y: 380,
      zIndex: 10,
      buoyancy: 1, // as dense as a body of density 1
      current: { x: 20, y: 0 },
      options: { depth: 340, color: 0x4a7fb0, deepColor: 0x0e1a2b },
    });
    for (const x of [10, 1270]) this.spawn(Wall, { x, y: 360 });
    this.spawn(body(box(1280, 20), 0x3a3a3a, { type: 'fixed' }), { x: 640, y: 720 });
    this.spawn(Plank, { x: 240, y: 200, rotation: 0.4 });
    this.spawn(Boat, { x: 520, y: 160 });
    this.spawn(Ball, { x: 760, y: 60 });
    this.spawn(Crate, { x: 940, y: 160, rotation: 0.5 });
    this.spawn(Stone, { x: 1120, y: 120 });
  }

  override update() {
    if (this.pointer.pressed) this.spawn(Crate, { x: this.pointer.x, y: this.pointer.y });
  }
}
