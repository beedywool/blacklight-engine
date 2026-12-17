// TriggerZone and WaterZone.
import { describe, expect, it } from 'vitest';
import {
  EightDirections,
  Platformer,
  behaviors,
  type PlatformerOptions,
} from '../src/behaviors/index';
import { GameObject } from '../src/objects/game-object';
import { TriggerZone, WaterZone, waterOf } from '../src/objects/zones';
import type { Scene } from '../src/scene';
import { hold, mapScene, release } from './map-helpers';

class Ball extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 5 };
  override update() {
    this.x += this.velocity.x / 60;
    this.y += this.velocity.y / 60;
  }
}
class Rock extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 5 };
}
const area = (width: number, height: number) => ({
  type: 'box' as const,
  x: 0,
  y: 0,
  width,
  height,
});
const text = (scene: Scene<never>) => JSON.stringify({ ...scene.snapshot(), memory: undefined });

describe('TriggerZone', () => {
  const setup = (props: object = {}) => {
    const scene = mapScene();
    const log: string[] = [];
    const note = (what: string) => (o: GameObject) => log.push(`${what} ${o.label}`);
    const zone = scene.spawn(TriggerZone, {
      hitbox: area(100, 100),
      onEnter: note('enter'),
      onStay: note('stay'),
      onExit: note('exit'),
      ...props,
    });
    return { scene, log, zone };
  };

  it('tells who comes in, stays and goes out', () => {
    const { scene, log, zone } = setup();
    const ball = scene.spawn(Ball, { label: 'ball', x: -20, y: 50 });
    scene.tick(2);
    expect(log).toEqual([]);
    ball.x = 20;
    scene.tick(1);
    expect(log).toEqual(['enter ball']);
    expect(zone.inside).toEqual([ball]);
    scene.tick(2);
    ball.x = 120;
    scene.tick(2);
    expect(log).toEqual(['enter ball', 'stay ball', 'stay ball', 'exit ball']);
    expect(zone.inside).toEqual([]);
  });

  it('counts destroyed objects out', () => {
    const { scene, log } = setup();
    const ball = scene.spawn(Ball, { label: 'ball', x: 50, y: 50 });
    scene.tick(1);
    ball.destroy();
    scene.tick(1);
    expect(log).toEqual(['enter ball', 'exit ball']);
  });

  it('filters by name, tag and class, and ignores other zones', () => {
    const { scene, zone } = setup();
    const ball = scene.spawn(Ball, { x: 50, y: 50 });
    const rock = scene.spawn(Rock, { x: 50, y: 50 });
    rock.tags.add('heavy');
    scene.spawn(TriggerZone, { hitbox: area(50, 50) });
    scene.tick(1);
    expect(zone.inside).toEqual([ball, rock]);
    for (const [detects, expected] of [
      ['Ball', [ball]],
      ['heavy', [rock]],
      [Rock, [rock]],
      [
        ['Ball', 'heavy'],
        [rock, ball],
      ], // the one already in stays first
    ] as const) {
      zone.detects = detects as never;
      scene.tick(1);
      expect(zone.inside).toEqual(expected);
    }
  });

  it('can be written as a class', () => {
    const scene = mapScene();
    class Exit extends TriggerZone {
      static override detects = 'Rock';
      static override hitbox = area(40, 40);
      used = 0;
      override onEnter() {
        this.used++;
      }
    }
    const exit = scene.spawn(Exit);
    scene.spawn(Ball, { x: 10, y: 10 });
    scene.spawn(Rock, { x: 10, y: 10 });
    scene.tick(3);
    expect(exit.used).toBe(1);
  });

  it('takes concave outlines', () => {
    const { scene, zone } = setup({
      points: [
        [0, 0],
        [100, 0],
        [100, 20],
        [20, 20],
        [20, 100],
        [0, 100],
      ],
    });
    const ball = scene.spawn(Ball, { x: 60, y: 60 });
    scene.tick(1);
    expect(zone.inside).toEqual([]);
    ball.y = 12;
    scene.tick(1);
    expect(zone.inside).toEqual([ball]);
    expect(zone.covers({ x: 10, y: 90 })).toBe(true);
    expect(zone.covers({ x: 50, y: 50 })).toBe(false);
  });

  it('does not enter twice after a rollback, also from JSON', () => {
    const { scene, log, zone } = setup({ points: [[0, 0], [100, 0], [100, 100], [0, 100]] }); // prettier-ignore
    const ball = scene.spawn(Ball, { label: 'ball', x: 50, y: 50 });
    scene.tick(1);
    const before = scene.snapshot();
    const json = JSON.parse(text(scene));
    for (const snapshot of [before, json]) {
      ball.x = 500;
      scene.tick(1);
      log.length = 0;
      scene.restore(snapshot);
      expect(zone.inside).toEqual([ball]);
      scene.tick(1);
      expect(log).toEqual(['stay ball']);
    }
  });

  it('stops when a callback destroys the zone', () => {
    const { scene, log, zone } = setup();
    zone.onEnter = (o) => {
      log.push(`enter ${o.label}`);
      zone.destroy();
    };
    scene.spawn(Ball, { label: 'a', x: 50, y: 50 });
    scene.spawn(Ball, { label: 'b', x: 50, y: 50 });
    scene.tick(2);
    expect(log).toEqual(['enter a']);
  });
});

describe('WaterZone', () => {
  const pool = (props: object = {}) => {
    const scene = mapScene();
    const water = scene.spawn(WaterZone, { y: 100, hitbox: area(2000, 300), ...props });
    return { scene, water };
  };

  it('tells the scene who goes in and out, and how deep', () => {
    const { scene, water } = pool();
    const seen: string[] = [];
    scene.events.on('water-enter', ({ object }) => void seen.push(`in ${object.label}`));
    scene.events.on('water-leave', ({ object }) => void seen.push(`out ${object.label}`));
    const ball = scene.spawn(Ball, { label: 'ball', x: 50, y: 50 });
    scene.tick(1);
    expect(waterOf(ball)).toBeUndefined();
    ball.y = 100;
    scene.tick(1);
    expect(water.surface).toBe(100);
    expect(waterOf(ball)).toEqual({ zone: water, depth: 0.5, covers: true });
    ball.y = 200;
    expect(water.depthOf(ball)).toBe(1);
    ball.y = 0;
    scene.tick(1);
    expect(seen).toEqual(['in ball', 'out ball']);
  });

  it('slows, carries and lifts objects that move by their velocity', () => {
    class Crate extends Ball {
      override update() {
        this.velocity.y += 1200 / 60;
        super.update();
      }
    }
    const run = (buoyancy: number) => {
      const { scene } = pool({ buoyancy, gravity: 1200, current: { x: 40, y: 0 } });
      const crate = scene.spawn(Crate, { x: 50, y: 200 });
      scene.tick(30);
      return { crate, scene };
    };
    expect(run(0.8).crate.y).toBeGreaterThan(205);
    expect(run(1.3).crate.y).toBeLessThan(195);
    const { crate, scene } = run(1.5);
    scene.tick(600);
    expect(crate.velocity.x).toBeCloseTo(40, 0);
    // It floats, part of it above the surface.
    expect(crate.y).toBeGreaterThan(92);
    expect(crate.y).toBeLessThan(106);
  });

  it('leaves solid objects and those of other behaviors alone', () => {
    const { scene } = pool({ current: { x: 90, y: 0 } });
    class Wall extends Ball {
      static override collision = { solid: true };
    }
    const wall = scene.spawn(Wall, { x: 50, y: 200 });
    scene.tick(10);
    expect(wall.velocity.x).toBe(0);
  });

  it('keeps its settings in snapshots', () => {
    const { scene, water } = pool({ current: { x: 5, y: 0 }, buoyancy: 1 });
    const json = JSON.parse(text(scene));
    Object.assign(water, { buoyancy: 0, drag: 0, gravity: 9, current: { x: 0, y: 0 } });
    scene.restore(json);
    expect(water).toMatchObject({ buoyancy: 1, drag: 3, gravity: 0, current: { x: 5, y: 0 } });
  });
});

describe('platformer in water', () => {
  function swim(options: Partial<PlatformerOptions> = {}, y = 200, water: object = {}) {
    class Hero extends GameObject {
      static override hitbox = { type: 'box' as const, x: -8, y: -16, width: 16, height: 32 };
      static override behaviors = [behaviors.platformer(options as PlatformerOptions)];
    }
    const scene = mapScene();
    const zone = scene.spawn(WaterZone, { y: 100, hitbox: area(800, 600), ...water });
    const hero = scene.spawn(Hero, { x: 100, y });
    return { scene, hero, zone, move: hero.behavior(Platformer)! };
  }

  it('sinks slowly, and swims up and down', () => {
    const { scene, hero, move } = swim();
    scene.tick(30);
    expect(move.swimming).toBe(true);
    const sunk = hero.y - 200;
    expect(sunk).toBeGreaterThan(3);
    expect(sunk).toBeLessThan(80); // 275 in the air
    hold(scene, 'ArrowUp');
    scene.tick(20);
    release(scene, 'ArrowUp');
    const top = hero.y;
    expect(top).toBeLessThan(200 + sunk);
    hold(scene, 'ArrowDown');
    scene.tick(30);
    expect(hero.y).toBeGreaterThan(top + 20);
    expect(hero.velocity.y).toBeLessThanOrEqual(200);
  });

  it('swims sideways at its own speed', () => {
    const { scene, hero } = swim({ swim: { speed: 90 } });
    hold(scene, 'ArrowRight');
    scene.tick(60);
    expect(hero.velocity.x).toBeCloseTo(90, 0);
  });

  it('strokes under water, jumps out at the surface', () => {
    const { scene, hero, move } = swim({ swim: { stroke: 250, jump: 700 } });
    scene.tick(1);
    hold(scene, 'Space');
    scene.tick(1);
    expect(hero.velocity.y).toBeLessThan(-200);
    expect(hero.velocity.y).toBeGreaterThan(-260);
    release(scene, 'Space');
    hero.teleport(100, 105);
    hero.velocity.set(0, 0);
    scene.tick(1);
    hold(scene, 'Space');
    scene.tick(1);
    expect(hero.velocity.y).toBeLessThan(-600);
    scene.tick(12);
    expect(hero.y + 16).toBeLessThan(100);
    expect(move.swimming).toBe(false);
  });

  it('drifts with the current, and only drifts with `swim: false`', () => {
    const { scene, hero } = swim({}, 200, { current: { x: 60, y: 0 } });
    scene.tick(60);
    expect(hero.x).toBeCloseTo(160, 0);
    const still = swim({ swim: false }, 200, { current: { x: 60, y: 0 } });
    hold(still.scene, 'ArrowUp');
    still.scene.tick(60);
    expect(still.move.swimming).toBe(false);
    expect(still.hero.x).toBeCloseTo(160, 0);
    expect(still.hero.y).toBeGreaterThan(200);
  });

  it('floats with its head out when the water pushes up', () => {
    const { scene, hero } = swim({}, 250, { buoyancy: 1.4 });
    scene.tick(900);
    const depth = (hero.y + 16 - 100) / 32;
    expect(depth).toBeGreaterThan(0.5);
    expect(depth).toBeLessThan(0.95);
    expect(Math.abs(hero.velocity.y)).toBeLessThan(5);
  });

  it('replays the same swim after a rollback', () => {
    const { scene } = swim({}, 120, { current: { x: 20, y: 5 } });
    hold(scene, 'ArrowRight');
    scene.tick(10);
    const before = JSON.parse(text(scene));
    const play = () => {
      scene.tick(5);
      hold(scene, 'Space');
      scene.tick(9);
      release(scene, 'Space');
      scene.tick(20);
      return text(scene);
    };
    const reference = play();
    scene.restore(before);
    expect(play()).toBe(reference);
  });
});

describe('eightDirections in water', () => {
  it('swims at its swim speed once its middle is in, and is carried', () => {
    class Hero extends GameObject {
      static override hitbox = { type: 'circle' as const, radius: 6 };
      static override behaviors = [behaviors.eightDirections({ speed: 120, swim: { speed: 60 } })];
    }
    const scene = mapScene();
    scene.spawn(WaterZone, {
      points: [[0, 0], [200, 0], [200, 200], [0, 200]],
      current: { x: 0, y: 30 },
    }); // prettier-ignore
    const hero = scene.spawn(Hero, { x: -5, y: 50 });
    const move = hero.behavior(EightDirections)!;
    hold(scene, 'ArrowRight');
    scene.tick(1);
    expect(move.swimming).toBe(false);
    expect(hero.velocity.x).toBeCloseTo(120);
    scene.tick(5);
    expect(move.swimming).toBe(true);
    expect(hero.velocity.x).toBeCloseTo(60);
    const y = hero.y;
    scene.tick(60);
    expect(hero.y - y).toBeCloseTo(30, 0);
    hero.teleport(500, 0);
    scene.tick(1);
    expect(move.swimming).toBe(false);
  });
});
