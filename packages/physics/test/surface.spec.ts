import { describe, expect, it, vi } from 'vitest';
import {
  GameObject,
  Platformer,
  behaviors,
  waterOf,
  type SceneSnapshot,
} from '../../core/src/index';
import { testScene } from '../../core/test/helpers';
import { SpringRow } from '../src/springs';
import { WaterSurface, type Splash, type WaterSurfaceOptions } from '../src/water';

// `@blacklight/physics/water` must work without Rapier: importing it here fails the file.
vi.mock('@dimforge/rapier2d-compat', () => {
  throw new Error('The water entry imported Rapier.');
});

/** A snapshot as a save file holds it. */
function asFile(snapshot: SceneSnapshot): SceneSnapshot {
  return JSON.parse(JSON.stringify({ ...snapshot, memory: undefined })) as SceneSnapshot;
}

class Stone extends GameObject {
  static override hitbox = { type: 'box' as const, x: -16, y: -16, width: 32, height: 32 };
}

class Heard extends WaterSurface {
  heard: Splash[] = [];
  static override serialize = [];
  override onSplash(splash: Splash) {
    this.heard.push(splash);
  }
}

function pond(options: WaterSurfaceOptions = {}) {
  const scene = testScene();
  const water = scene.spawn(Heard, {
    y: 200,
    options: { width: 640, waves: false, ...options },
  });
  return { scene, water };
}

const heights = (water: WaterSurface) =>
  Array.from({ length: 65 }, (_, i) => water.surfaceAt(i * 10) - 200);
const largest = (water: WaterSurface) => Math.max(...heights(water).map(Math.abs));

describe('springs', () => {
  const settings = { stiffness: 12, damping: 0, spread: 260 };

  it('energy does not grow without damping, and falls with it', () => {
    const row = new SpringRow(81, 8);
    row.push(320, 40, 400);
    const start = row.energy(settings);
    for (let i = 0; i < 1800; i++) {
      row.step(1 / 60, settings);
      // The integrator trades a little energy back and forth; it never builds up.
      expect(row.energy(settings)).toBeLessThan(start * 1.2);
    }
    const damped = { ...settings, damping: 1.5 };
    for (let i = 0; i < 600; i++) row.step(1 / 60, damped);
    expect(row.energy(settings)).toBeLessThan(start * 0.001);
  });

  it.each([
    [1 / 60, 5000, 4],
    [1 / 30, 260, 2],
    [1 / 60, 260, 1],
  ])('stays finite with dt %f, spread %f, spacing %f', (dt, spread, spacing) => {
    const row = new SpringRow(100, spacing);
    row.push(50 * spacing, 20, 800);
    for (let i = 0; i < 2000; i++) row.step(dt, { stiffness: 400, damping: 0.5, spread });
    expect(Math.max(...row.offsets.map(Math.abs))).toBeLessThan(20);
  });

  it('a wave travels at `spread` px/s and bounces off the end', () => {
    const row = new SpringRow(201, 4);
    row.push(0, 12, 400);
    const at = (x: number) => Math.abs(row.offsetAt(x));
    for (let i = 0; i < 60; i++) row.step(1 / 60, { stiffness: 0, damping: 0, spread: 300 });
    expect(at(240)).toBeGreaterThan(0.5);
    expect(at(380)).toBeLessThan(0.1);
  });
});

describe('WaterSurface', () => {
  it('an object that falls in makes waves and drops, and is reported once', () => {
    const { scene, water } = pond();
    scene.tick(5);
    expect(largest(water)).toBe(0);
    const stone = scene.spawn(Stone, { x: 320, y: 150, velocity: { x: 0, y: 400 } as never });
    scene.tick(8);
    expect(water.heard).toHaveLength(1);
    expect(water.heard[0]!.object).toBe(stone);
    expect(water.heard[0]!.speed).toBeCloseTo(400, 0);
    expect(water.heard[0]!.x).toBe(320);
    expect(water.dropCount).toBeGreaterThan(4);
    expect(largest(water)).toBeGreaterThan(4);
    stone.velocity.set(0, 0);
    scene.tick(900);
    expect(water.dropCount).toBe(0);
    expect(largest(water)).toBeLessThan(0.1);
    expect(water.heard).toHaveLength(1);
  });

  it('leaving the water splashes upwards; moving slowly does not', () => {
    const { scene, water } = pond();
    const stone = scene.spawn(Stone, { x: 320, y: 260 });
    scene.tick(2);
    stone.velocity.set(0, -300);
    scene.tick(30);
    expect(water.heard.map((s) => Math.sign(s.speed))).toEqual([-1]);
    const slow = scene.spawn(Stone, { x: 100, y: 180 });
    slow.velocity.set(0, 20);
    scene.tick(60);
    expect(water.heard).toHaveLength(1);
  });

  it('coming in from the side or being spawned in the water does not splash', () => {
    const { scene, water } = pond();
    const diver = scene.spawn(Stone, { x: -60, y: 300 });
    diver.velocity.set(300, 0);
    scene.tick(60);
    scene.spawn(Stone, { x: 400, y: 220 });
    scene.tick(5);
    expect(water.heard).toEqual([]);
  });

  it('idle waves move a surface nobody touches, within their amplitude', () => {
    const { scene, water } = pond({ waves: { amplitude: 5, length: 200, speed: 50 } });
    scene.tick(10);
    const first = heights(water);
    expect(largest(water)).toBeGreaterThan(2);
    expect(largest(water)).toBeLessThanOrEqual(5);
    scene.tick(30);
    expect(heights(water)).not.toEqual(first);
  });

  it('softer springs rise higher, and `splash: 0` keeps the surface calm', () => {
    const peak = (options: WaterSurfaceOptions) => {
      const { scene, water } = pond(options);
      water.splash(320, 500, 40);
      let most = 0;
      for (let i = 0; i < 120; i++) {
        scene.tick();
        most = Math.max(most, largest(water));
      }
      return { most, drops: water.dropCount };
    };
    expect(peak({ stiffness: 4 }).most).toBeGreaterThan(peak({ stiffness: 200 }).most * 1.2);
    expect(peak({ splash: 0 })).toEqual({ most: 0, drops: 0 });
  });

  it('respects the cap on drops', () => {
    const { scene, water } = pond({ maxDrops: 30 });
    for (let i = 0; i < 20; i++) water.splash(100 + i * 20, 900, 64);
    expect(water.dropCount).toBe(30);
    scene.tick();
  });

  it('does not touch the random generator of the scene', () => {
    const { scene, water } = pond();
    const before = [...scene.random.state];
    water.splash(320, 800, 64);
    scene.tick(30);
    expect(scene.random.state).toEqual(before);
  });

  it('a snapshot restores the waves, the drops and what follows', () => {
    const { scene, water } = pond({ waves: {} });
    scene.spawn(Stone, { x: 320, y: 120, velocity: { x: 40, y: 400 } as never });
    scene.tick(12);
    const saved = asFile(scene.snapshot());
    scene.tick(20);
    const end = heights(water);
    const drops = water.dropCount;
    expect(drops).toBeGreaterThan(0);
    scene.restore(saved);
    scene.tick(20);
    expect(heights(water)).toEqual(end);
    expect(water.dropCount).toBe(drops);
    // Re-created.
    water.destroy();
    scene.restore(saved);
    scene.tick(20);
    expect(heights(scene.find<WaterSurface>('Heard')!)).toEqual(end);
  });

  it('is a water zone: a platformer swims in it, on the waves', () => {
    const { scene, water } = pond();
    class Hero extends Stone {
      static override behaviors = [behaviors.platformer({})];
    }
    const entered: GameObject[] = [];
    water.onEnter = (other) => entered.push(other);
    const hero = scene.spawn(Hero, { x: 320, y: 120 });
    scene.tick(40);
    expect(entered).toEqual([hero]);
    expect(hero.behavior(Platformer)!.swimming).toBe(true);
    expect(waterOf(hero)!.zone).toBe(water);
    // Half out of a calm surface, less under a trough.
    const buoy = scene.spawn(Stone, { x: 100, y: 200 });
    water.disturb(100, 400, 60);
    const before = water.depthOf(buoy);
    scene.tick(3);
    expect(water.depthOf(buoy)).toBeLessThan(before);
  });

  it('takes the place and size of a hitbox drawn in a map', () => {
    const scene = testScene();
    const water = scene.spawn(WaterSurface, {
      x: 300,
      y: 250,
      hitbox: { type: 'box', x: -100, y: -50, width: 200, height: 100 },
      options: { waves: false },
    });
    expect(water.surface).toBe(200);
    water.splash(210, 600, 30);
    scene.tick(6);
    expect(Math.abs(water.surfaceAt(210) - 200)).toBeGreaterThan(3);
    expect(Math.abs(water.surfaceAt(390) - 200)).toBeLessThan(0.1);
  });

  it('only reacts to what it detects', () => {
    const { scene, water } = pond();
    water.detects = 'fish';
    scene.spawn(Stone, { x: 320, y: 150, velocity: { x: 0, y: 400 } as never });
    scene.tick(20);
    expect(water.heard).toEqual([]);
    expect(largest(water)).toBe(0);
  });

  it('refuses a spacing of zero', () => {
    expect(() => pond({ spacing: 0 })).toThrow(/distance between two springs/);
  });
});
