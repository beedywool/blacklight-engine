// AI-02, AI-04: ready-made states, ways around walls, groups.
import { GameObject, GridMovement, Scene, TilemapLayer, behaviors } from '@blacklight/core';
import { describe, expect, it } from 'vitest';
import { Texture } from 'pixi.js';
import { brain, formationOffset, makeNoise, states, surroundPoints } from '../src/index';
import { checkReplays, testScene } from './helpers';

const BODY = { type: 'box' as const, x: -10, y: -10, width: 20, height: 20 };
class Hero extends GameObject {
  static override hitbox = BODY;
}
class Wall extends GameObject {
  static override collision = { solid: true };
}
class Field extends Scene {
  wall(x: number, y: number, width: number, height: number) {
    return this.spawn(Wall, { x, y, hitbox: { type: 'box', width, height } });
  }
}
const far = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

const guard = brain({
  start: 'patrol',
  speed: 120,
  targets: 'Hero',
  sight: { distance: 200, angle: 120 },
  states: {
    patrol: states.patrol({
      points: [
        { x: 0, y: 0 },
        { x: 80, y: 0 },
        { x: 80, y: 60 },
      ],
      relative: true,
      wait: 100,
      onSight: 'chase',
      onSound: 'search',
    }),
    chase: states.chase({ speed: 180, memory: 300, close: 30, onClose: 'hit', onLost: 'search' }),
    hit: states.attack({
      windup: 50,
      rest: 100,
      strike: (me) => me.object.scene.events.emit('strike', me.object.id),
      onDone: 'chase',
    }),
    search: states.search({ time: 800, onSight: 'chase', onDone: 'return' }),
    return: states.returnHome({ onSight: 'chase', onDone: 'patrol' }),
  },
});
class Guard extends GameObject {
  static override hitbox = BODY;
  static override behaviors = [guard];
}

describe('ready-made states', () => {
  it('patrols its points in order and rests at each', async () => {
    const scene = await testScene(Field);
    const object = scene.spawn(Guard, { x: 300, y: 100 });
    const visited: string[] = [];
    for (let i = 0; i < 260; i++) {
      scene.tick();
      const at = `${Math.round(object.x)},${Math.round(object.y)}`;
      if (object.velocity.length === 0 && visited.at(-1) !== at) visited.push(at);
    }
    expect(visited.slice(0, 4)).toEqual(
      ['300,100', '380,100', '380,160', '300,100'].map((p) => expect.stringMatching(near(p))),
    );
  });

  it('chases, strikes, loses, searches and goes home', async () => {
    const scene = await testScene(Field);
    const object = scene.spawn(Guard, { x: 100, y: 100 });
    const me = guard.of(object);
    const hero = scene.spawn(Hero, { x: 260, y: 100 });
    const seen: string[] = [];
    let strikes = 0;
    scene.events.on('strike', () => strikes++);
    const until = (state: string) => {
      for (let i = 0; i < 900 && me.state !== state; i++) scene.tick();
      seen.push(me.state);
    };
    until('chase');
    until('hit');
    expect(far(object, hero)).toBeLessThanOrEqual(30);
    until('chase');
    expect(strikes).toBe(1);
    hero.teleport(600, 340);
    until('search');
    // It knew where the hero went for 300 ms more.
    expect(me.memory.place).toEqual({ x: 600, y: 340 });
    hero.teleport(600, 20);
    until('return');
    until('patrol');
    expect(far(object, me.home)).toBeLessThan(6);
    expect(seen).toEqual(['chase', 'hit', 'chase', 'search', 'return', 'patrol']);
  });

  it('goes to look at a noise', async () => {
    const scene = await testScene(Field);
    const object = scene.spawn(Guard, { x: 100, y: 100 });
    const me = guard.of(object);
    makeNoise(scene, { x: 260, y: 220, radius: 300 });
    scene.tick(2);
    expect(me.state).toBe('search');
    let nearest = Infinity;
    for (let i = 0; i < 120; i++) {
      scene.tick();
      nearest = Math.min(nearest, far(object, { x: 260, y: 220 }));
    }
    expect(nearest).toBeLessThan(9);
  });

  it('wanders near its home, not into walls', async () => {
    const stray = brain({
      start: 'walk',
      states: { walk: states.patrol({ radius: 60, wait: 0 }) },
    });
    class Cat extends GameObject {
      static override hitbox = BODY;
      static override behaviors = [stray];
    }
    const scene = await testScene(Field);
    scene.wall(330, 60, 20, 80);
    const cat = scene.spawn(Cat, { x: 300, y: 100 });
    let most = 0;
    let moved = 0;
    for (let i = 0; i < 600; i++) {
      const { x, y } = cat;
      scene.tick();
      moved += far(cat, { x, y });
      most = Math.max(most, far(cat, { x: 300, y: 100 }));
    }
    expect(moved).toBeGreaterThan(400);
    expect(most).toBeGreaterThan(20);
    expect(most).toBeLessThan(100);
  });

  it('flees out of a corner to a safe distance', async () => {
    const shy = brain({
      start: 'run',
      speed: 160,
      targets: 'Hero',
      states: { run: states.flee({ distance: 220, onDone: 'stay' }), stay: states.idle() },
    });
    class Deer extends GameObject {
      static override hitbox = BODY;
      static override behaviors = [shy];
    }
    const scene = await testScene(Field);
    const deer = scene.spawn(Deer, { x: 30, y: 30 });
    const hero = scene.spawn(Hero, { x: 90, y: 60 });
    for (let i = 0; i < 400 && shy.of(deer).state === 'run'; i++) scene.tick();
    expect(shy.of(deer).state).toBe('stay');
    expect(far(deer, hero)).toBeGreaterThanOrEqual(220);
    expect(deer.x > 0 && deer.y > 0).toBe(true);
  });
});

describe('ways around walls', () => {
  const runner = brain({
    start: 'go',
    speed: 200,
    targets: 'Hero',
    states: {
      go: states.chase({ onLost: 'wait', close: 24, onClose: 'wait' }),
      wait: states.idle(),
    },
  });
  class Runner extends GameObject {
    static override hitbox = BODY;
    static override behaviors = [runner];
  }
  const run = (scene: { tick(): void }, object: GameObject, most = 400) => {
    let steps = 0;
    while (runner.of(object).state === 'go' && steps < most) {
      scene.tick();
      steps++;
    }
    return steps;
  };

  it('walks around a wall on an empty floor', async () => {
    const scene = await testScene(Field);
    scene.wall(300, 40, 20, 260);
    const object = scene.spawn(Runner, { x: 200, y: 170 });
    scene.spawn(Hero, { x: 420, y: 170 });
    const steps = run(scene, object);
    expect(runner.of(object).state).toBe('wait');
    // Under the wall or over it: about 340 px, at 200 px/s.
    expect(steps).toBeLessThan(130);
  });

  it('uses the cells of a tilemap', async () => {
    const scene = await testScene(Field);
    Object.assign(scene.game, {
      assets: { find: (key: string) => [key], texture: () => Texture.EMPTY },
    });
    const rows = [
      '####################',
      '#........#.........#',
      '#........#.........#',
      '#........#.........#',
      '#........#.........#',
      '#..................#',
      '####################',
    ];
    const map = {
      columns: 20,
      rows: 7,
      tiles: rows.flatMap((row) => [...row].map((c) => (c === '#' ? 1 : 0))),
      tileset: { image: '', tileWidth: 32, tileHeight: 32, solid: [1] },
    };
    scene.spawn(TilemapLayer, { map: map as never });
    const object = scene.spawn(Runner, { x: 260, y: 50 });
    const hero = scene.spawn(Hero, { x: 340, y: 50 });
    run(scene, object);
    expect(runner.of(object).state).toBe('wait');
    expect(far(object, hero)).toBeLessThanOrEqual(24);
  });

  it('gets as near as its body fits, and says when there is no way', async () => {
    const goer = brain({
      start: 'go',
      speed: 200,
      states: {
        go: states.returnHome({ to: () => ({ x: 420, y: 100 }), onDone: 'done' }),
        done: states.idle(),
      },
    });
    class Goer extends GameObject {
      static override hitbox = BODY;
      static override behaviors = [goer];
    }
    const scene = await testScene(Field);
    // The goal is 4 px from a wall.
    scene.wall(424, 0, 20, 300);
    const object = scene.spawn(Goer, { x: 200, y: 100 });
    scene.tick(120);
    expect(goer.of(object).state).toBe('done');
    expect(far(object, { x: 420, y: 100 })).toBeLessThan(40);

    const walled = scene.spawn(Runner, { x: 100, y: 250 });
    for (const [x, y, w, h] of [
      [60, 210, 80, 10],
      [60, 290, 80, 10],
      [60, 210, 10, 90],
      [130, 210, 10, 90],
    ] as const)
      scene.wall(x, y, w, h);
    scene.spawn(Hero, { x: 300, y: 250 });
    scene.tick(10);
    expect(runner.of(walled).blocked).toBe(true);
  });

  it('walks cell by cell with gridMovement', async () => {
    class Pawn extends GameObject {
      static override hitbox = BODY;
      static override behaviors = [
        behaviors.gridMovement({ cellSize: 32, speed: 10, controlled: false }),
        runner,
      ];
    }
    const scene = await testScene(Field);
    const pawn = scene.spawn(Pawn, { x: 48, y: 48 });
    scene.wall(96, 0, 32, 160);
    const hero = scene.spawn(Hero, { x: 176, y: 48, collision: { solid: true } });
    scene.tick(200);
    const { column, row } = pawn.behavior(GridMovement)!.cell;
    expect(Math.abs(column - 5) + Math.abs(row - 1)).toBe(1);
    expect(far(pawn, hero)).toBe(32);
  });

  it('walks on the ground in a side view and stops at ledges', async () => {
    const crab = brain({
      start: 'walk',
      view: 'side',
      speed: 100,
      targets: 'Hero',
      sight: { distance: 1, angle: 1 },
      states: {
        walk: states.patrol({
          points: [
            { x: -300, y: 0 },
            { x: 300, y: 0 },
          ],
          relative: true,
          wait: 100,
        }),
      },
    });
    class Crab extends GameObject {
      static override hitbox = BODY;
      static override behaviors = [crab];
    }
    const scene = await testScene(Field);
    scene.wall(200, 200, 200, 20);
    const object = scene.spawn(Crab, { x: 300, y: 150 });
    let least = Infinity;
    let most = -Infinity;
    for (let i = 0; i < 600; i++) {
      scene.tick();
      least = Math.min(least, object.x);
      most = Math.max(most, object.x);
    }
    expect(object.y).toBe(190);
    expect([least > 185, least < 230, most < 415, most > 370]).toEqual([true, true, true, true]);
  });
});

describe('groups', () => {
  const imp = brain({
    start: 'go',
    speed: 150,
    targets: 'Hero',
    states: {
      go: states.chase({ surround: 70, close: 30, maxAttackers: 1, onClose: 'hit', onLost: 'go' }),
      hit: states.attack({ windup: 300, rest: 300, onDone: 'go' }),
    },
  });
  class Imp extends GameObject {
    static override hitbox = BODY;
    static override behaviors = [imp];
  }

  it('surrounds a target without stacking, and attacks in turn', async () => {
    const scene = await testScene(Field);
    const hero = scene.spawn(Hero, { x: 320, y: 180 });
    // All from the same spot.
    const imps = scene.spawnMany(Imp, 6, () => ({ x: 60, y: 180 }));
    let together = 0;
    const struck = new Set<number>();
    let closest = Infinity;
    for (let i = 0; i < 900; i++) {
      scene.tick();
      const hitting = imps.filter((o) => imp.of(o).state === 'hit');
      for (const o of hitting) struck.add(o.id);
      together = Math.max(together, hitting.length);
      if (i > 300)
        for (const a of imps)
          for (const b of imps) if (a.id < b.id) closest = Math.min(closest, far(a, b));
    }
    expect(together).toBe(1);
    expect(struck.size).toBeGreaterThan(1);
    expect(closest).toBeGreaterThan(10);
    const angles = imps
      .filter((o) => far(o, hero) > 50)
      .map((o) => Math.atan2(o.y - hero.y, o.x - hero.x))
      .sort((a, b) => a - b);
    const gaps = angles.map((a, i) => (angles[i + 1] ?? angles[0]! + Math.PI * 2) - a);
    expect(Math.max(...gaps)).toBeLessThan(2.6);
  });

  it('spreads places evenly, everyone to the nearest side', () => {
    const target = { x: 0, y: 0 };
    const places = surroundPoints(
      [
        { x: 100, y: 0 },
        { x: -90, y: 5 },
      ],
      target,
      50,
    );
    expect(places[0]!.x).toBeGreaterThan(49);
    expect(places[1]!.x).toBeLessThan(-49);
    expect(surroundPoints([{ x: 0, y: 8 }], target, 50)[0]!.y).toBeCloseTo(50);
    expect(surroundPoints([target, target], target, 50)).toHaveLength(2);
    expect(surroundPoints([], target, 50)).toEqual([]);
  });

  it('keeps a formation behind a leader', async () => {
    const soldier = brain({
      start: 'march',
      speed: 160,
      states: { march: states.follow({ leader: 'Captain', formation: 'column', spacing: 30 }) },
    });
    class Soldier extends GameObject {
      static override hitbox = BODY;
      static override behaviors = [soldier];
    }
    class Captain extends GameObject {}
    const scene = await testScene(Field);
    const captain = scene.spawn(Captain, { x: 100, y: 60 });
    const men = scene.spawnMany(Soldier, 3, (i) => ({ x: 40, y: 60 + i * 30 }));
    captain.velocity.set(0, 80);
    scene.tick(150);
    captain.velocity.set(0, 0);
    scene.tick(60);
    men.forEach((man, i) => {
      expect(man.x).toBeCloseTo(100, -1);
      expect(Math.abs(captain.y - (i + 1) * 30 - man.y)).toBeLessThan(8);
    });
    expect(formationOffset('line', 0, 3, 20)).toEqual({ x: -20, y: -20 });
    expect(formationOffset('wedge', 3, 4, 20)).toEqual({ x: -40, y: 40 });
    expect(formationOffset('circle', 0, 4, 20).x).toBeCloseTo(-20);
    expect(formationOffset([{ x: 1, y: 2 }], 5, 6, 20)).toEqual({ x: 1, y: 2 });
  });

  it('goes on exactly the same from any step, and in a new scene', async () => {
    class Hunt extends Field {
      override create() {
        for (const type of [Hero, Imp, Guard, Wall]) this.game.rememberClass(type);
        this.wall(300, 60, 20, 160);
        this.spawn(Hero, { x: 420, y: 140, velocity: { x: -20, y: 12 } as never });
        this.spawnMany(Imp, 4, (i) => ({ x: 60 + i * 5, y: 140 }));
        this.spawn(Guard, { x: 500, y: 300 });
      }
    }
    const all = await checkReplays(Hunt, { steps: 500, from: [0, 7, 60, 133, 250, 399] });
    expect(new Set(all).size).toBe(500);
    // Thousands of steps of real work: a loaded machine takes longer than the usual 5 s.
  }, 30_000);
});

/** A position within 4 px, as the states stop. */
function near(point: string): RegExp {
  const [x, y] = point.split(',').map(Number) as [number, number];
  const around = (n: number) => `(${[-4, -3, -2, -1, 0, 1, 2, 3, 4].map((d) => n + d).join('|')})`;
  return new RegExp(`^${around(x)},${around(y)}$`);
}
