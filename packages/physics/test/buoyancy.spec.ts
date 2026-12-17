import { describe, expect, it } from 'vitest';
import { GameObject, WaterZone, type HitboxSpec } from '../../core/src/index';
import { testScene } from '../../core/test/helpers';
import { circlePolygon, submergedPart } from '../src/submerged';
import { configurePhysics, physics, RigidBody, type BodyOptions } from '../src/index';
import { WaterSurface, type WaterSurfaceOptions } from '../src/water';

const SURFACE = 200;

/** A pool whose calm line is at y = 200, without waves unless asked. */
function pool(
  options: WaterSurfaceOptions = {},
  zone: { buoyancy?: number; drag?: number; current?: { x: number; y: number } } = {},
) {
  const scene = testScene();
  const water = scene.spawn(WaterSurface, {
    y: SURFACE,
    // As dense as a body of density 1.
    buoyancy: 1,
    ...zone,
    options: { width: 640, depth: 400, waves: false, splash: 0, ...options },
  });
  return { scene, water };
}

function floater(hitbox: HitboxSpec, options: BodyOptions) {
  return class Floater extends GameObject {
    static override hitbox = hitbox;
    static override behaviors = [physics.body(options)];
  };
}

const box = (width: number, height: number) => ({
  type: 'box' as const,
  x: -width / 2,
  y: -height / 2,
  width,
  height,
});

describe('submerged area', () => {
  const water = { x: 0, y: 0, width: 1000, height: 1000 };
  const calm = { x0: 0, y0: 0, x1: 1, y1: 0 };
  const square = (x: number, y: number) => [
    { x: x - 10, y: y - 10 },
    { x: x + 10, y: y - 10 },
    { x: x + 10, y: y + 10 },
    { x: x - 10, y: y + 10 },
  ];

  it('cuts a box at the surface and at the sides of the water', () => {
    expect(submergedPart(square(100, -10), water, calm)).toBeUndefined();
    expect(submergedPart(square(100, 5), water, calm)).toEqual({ area: 300, x: 100, y: 7.5 });
    expect(submergedPart(square(100, 50), water, calm)).toEqual({ area: 400, x: 100, y: 50 });
    const half = submergedPart(square(0, 50), water, calm)!;
    expect(half.area).toBeCloseTo(200);
    expect(half.x).toBeCloseTo(5);
    // Corners given the other way round measure the same.
    expect(submergedPart(square(100, 5).reverse(), water, calm)!.area).toBeCloseTo(300);
  });

  it('follows a tilted surface and a rotated shape', () => {
    const tilted = submergedPart(
      square(0, 0).map((p) => ({ ...p, x: p.x + 100 })),
      water,
      {
        x0: 90,
        y0: -10,
        x1: 110,
        y1: 10,
      },
    )!;
    expect(tilted.area).toBeCloseTo(200);
    expect(tilted.x).toBeLessThan(100);
    const diamond = [
      { x: 100, y: -10 },
      { x: 110, y: 0 },
      { x: 100, y: 10 },
      { x: 90, y: 0 },
    ];
    expect(submergedPart(diamond, water, calm)!.area).toBeCloseTo(100);
  });

  it('gives a circle its exact area', () => {
    const whole = submergedPart(circlePolygon(100, 100, 20), water, calm)!;
    expect(whole.area).toBeCloseTo(Math.PI * 400, 6);
    const half = submergedPart(circlePolygon(100, 0, 20), water, calm)!;
    expect(half.area).toBeCloseTo(Math.PI * 200, 6);
  });
});

describe('buoyancy', () => {
  it('a light plank floats level and settles with its share of area under water', () => {
    const { scene } = pool();
    const plank = scene.spawn(floater(box(96, 24), { density: 0.5 }), {
      x: 320,
      y: 120,
      rotation: 0.3,
    });
    scene.tick(900);
    // Half as dense as the water: half of it under the line.
    expect(plank.y).toBeCloseTo(SURFACE, 0);
    expect(Math.abs(plank.rotation)).toBeLessThan(0.02);
    const settled = plank.y;
    scene.tick(120);
    expect(Math.abs(plank.y - settled)).toBeLessThan(0.05);
  });

  it.each([
    [0.25, 6],
    [0.75, -6],
  ])('a plank of density %f settles at its own height', (density, above) => {
    const { scene } = pool();
    const plank = scene.spawn(floater(box(96, 24), { density }), { x: 320, y: 190 });
    scene.tick(900);
    expect(SURFACE - plank.y).toBeCloseTo(above, 0);
  });

  it('circles and polygons float by their own area', () => {
    const { scene } = pool();
    const ball = scene.spawn(floater({ type: 'circle', radius: 20 }, { density: 0.5 }), {
      x: 150,
      y: 150,
    });
    const hull = scene.spawn(
      floater(
        {
          type: 'polygon',
          points: [
            [-50, -15],
            [50, -15],
            [35, 15],
            [-35, 15],
          ],
        },
        { density: 0.4, ballast: 12 },
      ),
      { x: 450, y: 150, rotation: -0.4 },
    );
    scene.tick(1200);
    // Rapier puts slow bodies to sleep, up to a pixel from the exact height.
    expect(Math.abs(ball.y - SURFACE)).toBeLessThan(1);
    expect(hull.y).toBeGreaterThan(SURFACE - 8);
    expect(hull.y).toBeLessThan(SURFACE + 8);
    expect(Math.abs(hull.rotation)).toBeLessThan(0.03);
  });

  it('ballast keeps a square crate upright; without it a half-dense square rests on a corner', () => {
    const { scene } = pool();
    const bare = scene.spawn(floater(box(40, 40), { density: 0.5 }), {
      x: 150,
      y: 190,
      rotation: 0.1,
    });
    const crate = scene.spawn(floater(box(40, 40), { density: 0.5, ballast: 10 }), {
      x: 450,
      y: 190,
      rotation: 0.6,
    });
    scene.tick(1500);
    expect(Math.abs(crate.rotation)).toBeLessThan(0.03);
    expect(Math.abs(Math.abs(bare.rotation) - Math.PI / 4)).toBeLessThan(0.1);
  });

  it('a dense body sinks, slower than in air; a body with buoyancy 0 ignores the water', () => {
    const { scene } = pool();
    const stone = scene.spawn(floater(box(24, 24), { density: 3 }), { x: 150, y: 220 });
    const ghost = scene.spawn(floater(box(24, 24), { density: 0.2, buoyancy: 0 }), {
      x: 450,
      y: 220,
    });
    scene.tick(45);
    expect(stone.y).toBeGreaterThan(SURFACE + 60);
    expect(ghost.y).toBeGreaterThan(stone.y);
  });

  it('a current carries a floating body at the speed of the water', () => {
    const { scene } = pool({}, { current: { x: 60, y: 0 } });
    const plank = scene.spawn(floater(box(64, 20), { density: 0.5 }), { x: 60, y: SURFACE });
    scene.tick(300);
    expect(plank.velocity.x).toBeCloseTo(60, 0);
    expect(plank.x).toBeGreaterThan(250);
    // Past the end of the water nothing holds it.
    scene.tick(360);
    expect(plank.y).toBeGreaterThan(SURFACE + 100);
  });

  it('never gains energy while bobbing, even very light and without drag', () => {
    const { scene } = pool({}, { drag: 0.2 });
    const cork = scene.spawn(floater(box(40, 20), { density: 0.1 }), { x: 320, y: 100 });
    const peaks: number[] = [];
    let lowest = Infinity;
    for (let i = 0; i < 1800; i++) {
      scene.tick();
      lowest = Math.min(lowest, cork.y);
      if (i % 300 === 299) {
        peaks.push(lowest);
        lowest = Infinity;
      }
    }
    expect(peaks[0]).toBeGreaterThanOrEqual(100);
    for (let i = 1; i < peaks.length; i++)
      expect(peaks[i]!).toBeGreaterThanOrEqual(peaks[i - 1]! - 0.5);
    expect(Math.abs(cork.velocity.y)).toBeLessThan(30);
  });

  it('settles on a surface that reacts to it', () => {
    const { scene, water } = pool({ splash: 1 });
    const plank = scene.spawn(floater(box(96, 24), { density: 0.5 }), { x: 320, y: 60 });
    scene.tick(1500);
    expect(Math.abs(plank.velocity.y)).toBeLessThan(2);
    expect(Math.abs(water.surfaceAt(320) - SURFACE)).toBeLessThan(1);
  });

  it('several bodies come to rest together: their waves do not feed each other', () => {
    const { scene } = pool({ splash: 1, waves: {} });
    const bodies = [
      scene.spawn(floater(box(140, 28), { density: 0.5 }), { x: 100, y: 20, rotation: 0.4 }),
      scene.spawn(floater(box(60, 60), { density: 0.5, ballast: 12 }), { x: 280, y: -20 }),
      scene.spawn(floater({ type: 'circle', radius: 34 }, { density: 0.2 }), { x: 480, y: -120 }),
    ];
    scene.tick(900);
    let fastest = 0;
    for (let i = 0; i < 300; i++) {
      scene.tick();
      for (const body of bodies) fastest = Math.max(fastest, Math.abs(body.velocity.y));
    }
    // What is left is the idle swell.
    expect(fastest).toBeLessThan(12);
  });

  it('rides the idle waves and falls when the water goes away', () => {
    const { scene, water } = pool({ waves: { amplitude: 12, length: 400, speed: 80 } });
    const plank = scene.spawn(floater(box(48, 16), { density: 0.5 }), { x: 320, y: SURFACE });
    scene.tick(300);
    let lowest = -Infinity;
    let highest = Infinity;
    for (let i = 0; i < 400; i++) {
      scene.tick();
      lowest = Math.max(lowest, plank.y);
      highest = Math.min(highest, plank.y);
    }
    expect(lowest - highest).toBeGreaterThan(6);
    water.configure({ waves: false });
    scene.tick(1200);
    expect(plank.behavior(RigidBody)!.body.isSleeping()).toBe(true);
    water.destroy();
    scene.tick(60);
    expect(plank.y).toBeGreaterThan(SURFACE + 100);
  });

  it('floats in a plain WaterZone of core, by its buoyancy and its outline', () => {
    const scene = testScene();
    const Plank = floater(box(96, 24), { density: 0.5 });
    scene.spawn(WaterZone, {
      x: 100,
      y: SURFACE,
      hitbox: { type: 'box', width: 200, height: 300 },
      buoyancy: 2,
    });
    // A triangular lake: no water at its lower left.
    const lake = scene.spawn(WaterZone, { x: 400, y: SURFACE, buoyancy: 2 });
    lake.points = [
      [0, 0],
      [240, 0],
      [240, 300],
    ];
    const plank = scene.spawn(Plank, { x: 200, y: SURFACE });
    const outside = scene.spawn(Plank, { x: 450, y: SURFACE + 200 });
    const inside = scene.spawn(Plank, { x: 560, y: SURFACE + 20 });
    scene.tick(600);
    // A quarter of its height under water twice as dense as usual.
    expect(plank.y).toBeCloseTo(SURFACE - 6, 0);
    expect(inside.y).toBeLessThan(SURFACE);
    expect(outside.y).toBeGreaterThan(SURFACE + 300);
  });

  it('leaves the forces set by the game alone', () => {
    const { scene } = pool();
    const plank = scene.spawn(floater(box(96, 24), { density: 0.5 }), { x: 320, y: SURFACE });
    const { body } = plank.behavior(RigidBody)!;
    body.addForce({ x: 0.5, y: 0 }, true);
    const force = body.userForce();
    scene.tick(60);
    expect(body.userForce()).toEqual(force);
    expect(plank.x).toBeGreaterThan(325);
  });

  it('runs the same way twice', () => {
    const run = () => {
      const { scene } = pool({ splash: 1, waves: {} });
      configurePhysics(scene, {});
      const Crate = floater(box(40, 40), { density: 0.4 });
      const crates = scene.spawnMany(Crate, 5, (i) => ({ x: 200 + i * 30, y: 40 - i * 50 }));
      scene.tick(400);
      return crates.flatMap((c) => [c.x, c.y, c.rotation]);
    };
    expect(run()).toEqual(run());
  });
});

describe('snapshots', () => {
  it('a restore puts bodies back with their speed, and the replay follows the same path', () => {
    const { scene } = pool({ splash: 1, waves: {} });
    const Crate = floater(box(40, 24), { density: 0.5 });
    const crate = scene.spawn(Crate, { x: 300, y: 80, rotation: 0.2, scale: 1.5 });
    scene.tick(50);
    const saved = scene.snapshot();
    const at = [crate.x, crate.y, crate.rotation, crate.velocity.y];
    scene.tick(90);
    const end = [crate.x, crate.y, crate.rotation];

    scene.restore(saved);
    expect([crate.x, crate.y, crate.rotation, crate.velocity.y]).toEqual(at);
    scene.tick(90);
    [crate.x, crate.y, crate.rotation].forEach((v, i) => expect(v).toBeCloseTo(end[i]!, 2));

    // Through JSON, as a save file, with the object re-created at its scale.
    const file = JSON.stringify({ ...saved, memory: undefined });
    crate.destroy();
    scene.restore(JSON.parse(file) as typeof saved);
    // A new collider measures its mass again: the same path within a tenth of a pixel.
    const again = scene.find('Floater')!;
    expect(again).not.toBe(crate);
    scene.tick(90);
    [again.x, again.y, again.rotation].forEach((v, i) => expect(v).toBeCloseTo(end[i]!, 1));
    again.destroy();
    scene.tick();
  });
});
