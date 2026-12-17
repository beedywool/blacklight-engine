import { Graphics, Scene } from '@blacklight/core';
import { ParticleFluid, type FluidQuality } from '@blacklight/physics/water';

/** Fluid poured over a ball, down a slope and into a basin. */
export default class Tank extends Scene<{ quality?: FluidQuality } | undefined> {
  fluid!: ParticleFluid;
  /** Particles `pour()` said it added. */
  poured = 0;

  override create(params: { quality?: FluidQuality } | undefined) {
    this.spawn(Graphics, { zIndex: -10 }).draw.rect(0, 0, 1280, 720).fill(0x16181d);
    for (const [x, y, width, height] of [
      [300, 660, 720, 40],
      [300, 320, 30, 340],
      [990, 320, 30, 340],
    ] as const) {
      const block = this.spawn(Graphics, { x, y });
      block.draw.rect(0, 0, width, height).fill(0x4a4a4a);
      block.collision.solid = true;
      block.hitbox = { type: 'box', width, height };
    }
    const ball = this.spawn(Graphics, { x: 620, y: 300 });
    ball.draw.circle(0, 0, 60).fill(0xe60012);
    ball.hitbox = { type: 'circle', radius: 60 };
    ball.collision.solid = true;
    const slope: [number, number][] = [
      [0, 0],
      [220, 90],
      [0, 90],
    ];
    const ramp = this.spawn(Graphics, { x: 330, y: 570 });
    ramp.draw.poly(slope.flat()).fill(0x4a4a4a);
    ramp.hitbox = { type: 'polygon', points: slope };
    ramp.collision.solid = true;
    this.fluid = this.spawn(ParticleFluid, {
      zIndex: 5,
      options: { max: 700, spacing: 12, quality: params?.quality ?? 'smooth' },
    });
  }

  override update() {
    if (this.steps <= 420)
      this.poured += this.fluid.pour({ x: 600, y: 60, count: 4, velocity: { x: 0, y: 260 } });
  }
}
