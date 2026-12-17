// ACT-03: straight, homing, arc, lob, patterns, pooling.
import { GameObject, Scene } from '@blacklight/core';
import { describe, expect, it, vi } from 'vitest';
import {
  Projectile,
  combat,
  fighter,
  patterns,
  prewarm,
  projectile,
  shoot,
  type ProjectileOptions,
} from '../src/index';
import { testScene } from './helpers';

const DOT = { type: 'circle' as const, radius: 4 };
const ended: string[] = [];
const note = (object: GameObject, reason: string) =>
  ended.push(`${reason} ${Math.round(object.x)},${Math.round(object.y)}`);

function shot(options: ProjectileOptions) {
  return class Shot extends GameObject {
    static override hitbox = DOT;
    static override behaviors = [projectile({ onEnd: note, ...options })];
    static override objectName = 'Shot';
  };
}

const dummy = fighter({ team: 'foes', health: 100 });
class Dummy extends GameObject {
  static override hitbox = { type: 'box' as const, x: -10, y: -10, width: 20, height: 20 };
  static override behaviors = [dummy];
}
const archer = fighter({
  team: 'heroes',
  attacks: {
    volley: {
      shoots: { frame: 1, type: 'Arrow', pattern: patterns.fan({ count: 3, spread: 20 }) },
    },
  },
});
class Archer extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 8 };
  static override behaviors = [archer];
}
class Wall extends GameObject {
  static override hitbox = { type: 'box' as const, width: 10, height: 400 };
  static override collision = { solid: true };
}
class Range extends Scene {
  dummy!: Dummy;
  archer!: Archer;
  override create() {
    ended.length = 0;
    this.archer = this.spawn(Archer, { x: 100, y: 100 });
    this.dummy = this.spawn(Dummy, { x: 300, y: 100 });
  }
}
const health = (scene: Range) => dummy.of(scene.dummy).health;

describe('flight', () => {
  it('goes straight, hits once and rests', async () => {
    const scene = await testScene(Range);
    const Bolt = shot({ speed: 600, damage: 7 });
    const [bolt] = shoot(scene, Bolt, { from: scene.archer, team: 'heroes' });
    expect([bolt!.visible, bolt!.x]).toEqual([true, 100]);
    scene.tick(10);
    expect(bolt!.x).toBeCloseTo(200);
    scene.tick(12);
    expect(health(scene)).toBe(93);
    expect([bolt!.alive, bolt!.visible, bolt!.hitbox]).toEqual([true, false, 'none']);
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatch(/^hit /);
  });

  it('does not jump over a thin target or wall', async () => {
    const scene = await testScene(Range);
    shoot(scene, shot({ speed: 6000 }), { from: scene.archer });
    scene.tick(4);
    expect(health(scene)).toBe(99);
    scene.spawn(Wall, { x: 200, y: 0 });
    shoot(scene, shot({ speed: 6000 }), { from: scene.archer });
    scene.tick(4);
    expect(health(scene)).toBe(99);
    expect(ended.at(-1)).toBe('wall 200,100');
  });

  it('pierces, bounces and explodes', async () => {
    const scene = await testScene(Range);
    const second = scene.spawn(Dummy, { x: 340, y: 100 });
    shoot(scene, shot({ speed: 600, pierce: 1 }), { from: scene.archer });
    scene.tick(30);
    expect([health(scene), dummy.of(second).health]).toEqual([99, 99]);
    shoot(scene, shot({ speed: 600, blast: 60, damage: 10 }), { from: scene.archer });
    scene.tick(30);
    expect([health(scene), dummy.of(second).health]).toEqual([89, 89]);
    scene.spawn(Wall, { x: 200, y: 0 });
    const [ball] = shoot(scene, shot({ speed: 600, bounces: 1 }), {
      from: scene.archer,
      angle: Math.PI / 6,
    });
    scene.tick(14);
    expect(ball!.velocity.x).toBeLessThan(0);
    expect(ball!.velocity.y).toBeGreaterThan(0);
  });

  it('homes in on the nearest enemy', async () => {
    const scene = await testScene(Range);
    scene.dummy.teleport(300, 220);
    const [wisp] = shoot(scene, shot({ speed: 200, motion: { type: 'homing', turn: 200 } }), {
      from: scene.archer,
      team: 'heroes',
      angle: -0.5,
    });
    scene.tick(120);
    expect(health(scene)).toBe(99);
    expect(wisp!.visible).toBe(false);
  });

  it('falls along an arc', async () => {
    const scene = await testScene(Range);
    const [stone] = shoot(scene, shot({ speed: 300, motion: { type: 'arc', gravity: 600 } }), {
      from: { x: 50, y: 200 },
      angle: -Math.PI / 4,
    });
    scene.tick(20);
    expect(stone!.y).toBeLessThan(165);
    scene.tick(22);
    expect(stone!.y).toBeGreaterThan(195);
    expect(stone!.rotation).toBeGreaterThan(0.6);
  });

  it('lands a lob on its target over a wall, and hits around it', async () => {
    const scene = await testScene(Range);
    scene.spawn(Wall, { x: 200, y: 0 });
    const [bomb] = shoot(
      scene,
      shot({ speed: 200, damage: 20, blast: 50, motion: { type: 'lob', height: 90 } }),
      { from: scene.archer, target: scene.dummy, team: 'heroes' },
    );
    scene.tick(30);
    expect(bomb!.elevation).toBeCloseTo(90);
    expect(health(scene)).toBe(100);
    scene.tick(31);
    expect(ended).toEqual(['land 300,100']);
    expect(health(scene)).toBe(80);
  });

  it('ends with its life or out of the scene, and can be sent back', async () => {
    const scene = await testScene(Range);
    shoot(scene, shot({ speed: 100, life: 500 }), { from: { x: 100, y: 300 } });
    scene.tick(31);
    expect(ended).toEqual(['time 150,300']);
    shoot(scene, shot({ speed: 900 }), { from: { x: 600, y: 300 } });
    scene.tick(12);
    expect(ended.at(-1)).toMatch(/^outside/);
    const [arrow] = shoot(scene, shot({ speed: 600 }), {
      from: scene.dummy,
      team: 'foes',
      angle: Math.PI,
    });
    scene.tick(5);
    arrow!.behavior(Projectile)!.deflect(scene.archer, 0, 'heroes');
    scene.tick(10);
    expect(health(scene)).toBe(99);
  });
});

describe('pooling and patterns', () => {
  it('uses projectiles at rest again', async () => {
    const scene = await testScene(Range);
    const create = vi.fn();
    const launch = vi.fn();
    class Pellet extends shot({ speed: 600, life: 100, onLaunch: launch }) {
      override create = create;
    }
    prewarm(scene, Pellet, 2);
    for (let i = 0; i < 5; i++) {
      shoot(scene, Pellet, {
        from: { x: 10, y: 300 },
        pattern: patterns.fan({ count: 3, spread: 30 }),
      });
      scene.tick(10);
    }
    expect(create).toHaveBeenCalledTimes(3);
    expect(launch).toHaveBeenCalledTimes(15);
    expect(combat(scene).projectiles.size).toBe(3);
  });

  it('has at most `max` in the air', async () => {
    const scene = await testScene(Range);
    const Few = shot({ speed: 10, max: 4 });
    const ring = patterns.ring({ count: 6 });
    expect(shoot(scene, Few, { from: { x: 50, y: 300 }, pattern: ring })).toHaveLength(4);
  });

  it('leaves a burst from where the shooter is, and not without them', async () => {
    const scene = await testScene(Range);
    const shots = shoot(scene, shot({ speed: 60 }), {
      from: scene.archer,
      pattern: patterns.burst({ count: 3, every: 100 }),
      offset: { x: 10, y: 0 },
    });
    scene.archer.teleport(100, 200);
    expect(shots.map((s) => s.visible)).toEqual([true, false, false]);
    scene.tick(6);
    expect([shots[1]!.visible, shots[1]!.x, shots[1]!.y]).toEqual([true, 110, 200]);
    scene.archer.destroy();
    scene.tick(6);
    expect(shots[2]!.behavior(Projectile)!.active).toBe(false);
  });

  it('shoots from an attack, on its frame', async () => {
    const scene = await testScene(Range);
    class Arrow extends shot({ speed: 600, damage: 3 }) {
      static override objectName = 'Arrow';
    }
    prewarm(scene, Arrow, 1);
    const heard: unknown[] = [];
    scene.events.on('hit', (hit) => heard.push(hit));
    archer.of(scene.archer).attack('volley');
    scene.tick(4);
    expect([...combat(scene).projectiles].filter((p) => p.active)).toHaveLength(0);
    scene.tick(1);
    expect([...combat(scene).projectiles].filter((p) => p.active)).toHaveLength(3);
    scene.tick(30);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ attack: 'volley', attacker: scene.archer, damage: 3 });
    expect(archer.of(scene.archer).combo).toBe(1);
  });

  it('builds patterns as data', () => {
    expect(patterns.fan({ count: 3, spread: 40 }).map((s) => s.angle)).toEqual([-20, 0, 20]);
    expect(patterns.fan({ count: 1, spread: 40 })).toEqual([{ angle: 0 }]);
    expect(patterns.ring({ count: 4 }).map((s) => s.angle)).toEqual([0, 90, 180, 270]);
    const twice = patterns.repeat(patterns.ring({ count: 2 }), { times: 2, every: 50, turn: 10 });
    expect(twice).toEqual([
      { angle: 0, delay: 0 },
      { angle: 180, delay: 0 },
      { angle: 10, delay: 50 },
      { angle: 190, delay: 50 },
    ]);
    expect(patterns.spiral({ count: 2, every: 5, turn: 7 })[1]).toEqual({ delay: 5, angle: 7 });
    expect(patterns.mix([{ angle: 1 }], [{ angle: 2 }])).toHaveLength(2);
  });

  it('refuses a class that does not fly', async () => {
    const scene = await testScene(Range);
    expect(() => shoot(scene, Wall, { from: { x: 0, y: 0 } })).toThrow(/Wall cannot be shot/);
    expect(scene.findAll(Wall)).toHaveLength(0);
  });
});
