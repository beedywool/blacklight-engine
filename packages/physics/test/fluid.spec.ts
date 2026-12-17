import { describe, expect, it, vi } from 'vitest';
import { GameObject, behaviors, type SceneSnapshot } from '../../core/src/index';
import { testScene } from '../../core/test/helpers';
import { FrameGuard } from '../src/fluid';
import { FluidSimulation, mergeBoxes } from '../src/fluid-simulation';
import { ParticleFluid, type ParticleFluidOptions } from '../src/water';

function block(scene: ReturnType<typeof testScene>, x: number, y: number, w: number, h: number) {
  class Block extends GameObject {
    static override hitbox = { type: 'box' as const, width: w, height: h };
    static override collision = { solid: true };
  }
  return scene.spawn(Block, { x, y });
}

// `@blacklight/physics/water` must work without Rapier: importing it here fails the file.
vi.mock('@dimforge/rapier2d-compat', () => {
  throw new Error('The water entry imported Rapier.');
});

/** A snapshot as a save file holds it. */
function asFile(snapshot: SceneSnapshot): SceneSnapshot {
  return JSON.parse(JSON.stringify({ ...snapshot, memory: undefined })) as SceneSnapshot;
}

/** A cup 200 px wide, 200 px deep, floor at y = 320. */
function cup(options: ParticleFluidOptions = {}) {
  const scene = testScene();
  block(scene, 200, 320, 240, 30);
  block(scene, 190, 100, 20, 250);
  block(scene, 410, 100, 20, 250);
  const fluid = scene.spawn(ParticleFluid, { options });
  return { scene, fluid };
}

describe('ParticleFluid', () => {
  it('fills a box, keeps its volume and comes to rest', () => {
    const { scene, fluid } = cup();
    const added = fluid.fill({ x: 215, y: 150, width: 190, height: 160 });
    expect(added).toBeGreaterThan(300);
    scene.tick(600);
    expect(fluid.count).toBe(added);
    const ys = fluid.particles.map((p) => p.y).sort((a, b) => a - b);
    const top = ys[Math.floor(added * 0.02)]!;
    const height = 320 - top;
    // The area of the particles at rest, within 25 %.
    const ideal = (added * 10 * 10 * 0.87) / 200;
    expect(height).toBeGreaterThan(ideal * 0.75);
    expect(height).toBeLessThan(ideal * 1.25);
    for (const p of fluid.particles) {
      expect(p.x).toBeGreaterThan(210);
      expect(p.x).toBeLessThan(410);
      expect(p.y).toBeLessThan(320);
    }
    const before = fluid.particles;
    scene.tick(60);
    const moved = fluid.particles.map((p, i) => Math.hypot(p.x - before[i]!.x, p.y - before[i]!.y));
    expect(moved.reduce((a, b) => a + b, 0) / moved.length).toBeLessThan(4);
  });

  it('flows down and spreads level over a floor', () => {
    const { scene, fluid } = cup();
    fluid.fill({ x: 212, y: 120, width: 60, height: 190 });
    scene.tick(600);
    const left = fluid.countIn({ x: 210, y: 0, width: 100, height: 400 });
    const right = fluid.countIn({ x: 310, y: 0, width: 100, height: 400 });
    expect(Math.abs(left - right) / fluid.count).toBeLessThan(0.12);
  });

  it('slides down a slope and around a ball', () => {
    const scene = testScene();
    class Ramp extends GameObject {
      static override hitbox = {
        type: 'polygon' as const,
        points: [
          [0, 0],
          [200, 100],
          [0, 100],
        ] as [number, number][],
      };
      static override collision = { solid: true };
    }
    class Ball extends GameObject {
      static override hitbox = { type: 'circle' as const, radius: 30 };
      static override collision = { solid: true };
    }
    scene.spawn(Ramp, { x: 100, y: 150 });
    const ball = scene.spawn(Ball, { x: 340, y: 270 });
    const fluid = scene.spawn(ParticleFluid, { options: { max: 200 } });
    let sum = 0;
    for (let i = 0; i < 240; i++) {
      if (i < 60) fluid.pour({ x: 130, y: 120 });
      scene.tick();
      for (const p of fluid.particles) {
        expect(Math.hypot(p.x - ball.x, p.y - ball.y)).toBeGreaterThan(29);
        sum++;
      }
    }
    expect(sum).toBeGreaterThan(1000);
  });

  it('does not gain energy', () => {
    const sim = new FluidSimulation({ width: 400, height: 400, max: 400, spacing: 10 });
    for (let i = 0; i < 300; i++) sim.add(50 + (i % 20) * 10, 100 + Math.floor(i / 20) * 10);
    const walls = [
      { kind: 'box' as const, rect: { x: -50, y: 380, width: 500, height: 60 } },
      { kind: 'box' as const, rect: { x: -50, y: 0, width: 60, height: 400 } },
      { kind: 'box' as const, rect: { x: 390, y: 0, width: 60, height: 400 } },
    ];
    const start = sim.energy(980);
    for (let i = 0; i < 900; i++) {
      sim.step(1 / 60, { x: 0, y: 980 }, 1, walls);
      // The square packing it starts from is a little tighter than the fluid at rest.
      expect(sim.energy(980)).toBeLessThanOrEqual(start * 1.05);
    }
    expect(sim.count).toBe(300);
    expect(sim.energy(980)).toBeLessThan(start * 0.6);
  });

  it('stops at its cap, and never above 2000', () => {
    const { scene, fluid } = cup({ max: 50 });
    let added = 0;
    for (let i = 0; i < 60; i++) {
      added += fluid.pour({ x: 300, y: 200, count: 4, width: 100 });
      scene.tick();
    }
    expect(added).toBe(50);
    expect(fluid.fill({ x: 215, y: 110, width: 100, height: 100 })).toBe(0);
    expect(fluid.count).toBe(50);
    expect(() => cup({ max: 2001 })).toThrow(/from 1 to 2000/);
  });

  it('a stream falls as a stream: nothing is put on top of what is still there', () => {
    const { scene, fluid } = cup();
    expect(fluid.pour({ x: 300, y: 120, count: 200 })).toBeLessThan(10);
    for (let i = 0; i < 40; i++) {
      fluid.pour({ x: 300, y: 120, count: 4, velocity: { x: 0, y: 200 } });
      scene.tick();
      // Overlapping particles would burst and fly back up.
      expect(Math.min(...fluid.particles.map((p) => p.y))).toBeGreaterThan(80);
    }
    expect(fluid.count).toBeGreaterThan(25);
  });

  it('drains, counts, and forgets particles that leave its area', () => {
    const { scene, fluid } = cup();
    fluid.fill({ x: 215, y: 200, width: 100, height: 100 });
    const inside = fluid.countIn({ x: 215, y: 250, width: 100, height: 50 });
    expect(inside).toBeGreaterThan(30);
    const before = fluid.count;
    expect(fluid.drain({ x: 215, y: 250, width: 100, height: 50 })).toBe(inside);
    expect(fluid.count).toBe(before - inside);
    fluid.clear();
    fluid.pour({ x: 600, y: 300, count: 5, width: 60 });
    scene.tick(60);
    expect(fluid.count).toBe(0);
  });

  it('is pushed by a moving solid and flows on tiles without catching on their seams', () => {
    const { scene, fluid } = cup();
    fluid.fill({ x: 215, y: 250, width: 190, height: 60 });
    const paddle = block(scene, 215, 200, 24, 118);
    paddle.addBehavior(behaviors.bullet({ speed: 60, angle: 0 }) as never);
    paddle.collision.blockedBySolids = false;
    scene.tick(100);
    expect(fluid.countIn({ x: 210, y: 0, width: 80, height: 400 })).toBeLessThan(
      fluid.count * 0.25,
    );
    const tiles = Array.from({ length: 12 }, (_, i) => ({
      kind: 'box' as const,
      rect: { x: (i % 4) * 16, y: Math.floor(i / 4) * 16, width: 16, height: 16 },
    }));
    expect(mergeBoxes(tiles)).toEqual([
      { kind: 'box', rect: { x: 0, y: 0, width: 64, height: 48 } },
    ]);
  });

  it('a snapshot restores every particle, and the replay is identical', () => {
    const { scene, fluid } = cup();
    fluid.fill({ x: 215, y: 150, width: 120, height: 120 });
    scene.tick(20);
    const saved = asFile(scene.snapshot());
    const go = (target: ParticleFluid) => {
      for (let i = 0; i < 40; i++) {
        target.pour({ x: 300, y: 120 });
        scene.tick();
      }
      return target.particles;
    };
    const end = go(fluid);
    scene.restore(saved);
    expect(go(fluid)).toEqual(end);
    fluid.destroy();
    scene.restore(saved);
    expect(go(scene.find<ParticleFluid>('ParticleFluid')!)).toEqual(end);
  });
});

describe('quality fallback', () => {
  it('changes the drawing when frames are over budget, never the particles', () => {
    const guard = new FrameGuard();
    for (let i = 0; i < 500; i++) expect(guard.note(16.7, 22)).toBe(false);
    for (let i = 0; i < 10; i++) guard.note(2000, 22);
    expect(guard.exceeded).toBe(false);
    for (let i = 0; i < 120; i++) guard.note(40, 22);
    expect(guard.exceeded).toBe(true);
    for (let i = 0; i < 200; i++) guard.note(10, 22);
    expect(guard.exceeded).toBe(true);

    const run = (elapsedMS: number) => {
      const { scene, fluid } = cup();
      Object.assign(scene.game, { app: { ticker: { elapsedMS } } });
      fluid.fill({ x: 215, y: 150, width: 120, height: 120 });
      for (let i = 0; i < 120; i++) {
        scene.tick();
        fluid.interpolate(0.5, false);
      }
      return { drawing: fluid.drawing, particles: fluid.particles };
    };
    const fast = run(16);
    const slow = run(50);
    expect([fast.drawing, slow.drawing]).toEqual(['smooth', 'simple']);
    expect(slow.particles).toEqual(fast.particles);
  });
});
