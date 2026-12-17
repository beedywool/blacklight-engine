// AI-01, AI-03: states, sight, hearing, what a fighter tells the brain.
import { Behavior, GameObject, Scene } from '@blacklight/core';
import { describe, expect, it } from 'vitest';
import { Brain, brain, makeNoise, states, type Combatant, type State } from '../src/index';
import { showBrains } from '../src/debug';
import { testGame, testScene } from './helpers';

const BODY = { type: 'box' as const, x: -10, y: -10, width: 20, height: 20 };
class Hero extends GameObject {
  static override hitbox = BODY;
}
class Wall extends GameObject {
  static override hitbox = { type: 'box' as const, width: 20, height: 100 };
  static override collision = { solid: true, layer: 'walls' };
}
class Field extends Scene {}

const log: string[] = [];
const noted = (name: string): State<'calm' | 'angry'> => ({
  enter: () => void log.push(`enter ${name}`),
  leave: () => void log.push(`leave ${name}`),
});
const mood = brain({
  start: 'calm',
  states: {
    calm: {
      ...noted('calm'),
      update(me, dt) {
        me.memory.steps = ((me.memory.steps as number | undefined) ?? 0) + Math.round(dt * 60);
        if (me.time >= 50) return 'angry';
      },
    },
    angry: { ...noted('angry'), update: (me) => (me.time > 20 ? 'calm' : undefined) },
  },
});
class Moody extends GameObject {
  static override behaviors = [mood];
}

describe('states', () => {
  it('enters, updates and leaves, each with its own memory', async () => {
    log.length = 0;
    const scene = await testScene(Field);
    const me = mood.of(scene.spawn(Moody));
    scene.tick(1);
    expect(log).toEqual(['enter calm']);
    scene.tick(2);
    expect(log).toEqual(['enter calm', 'leave calm', 'enter angry']);
    expect([me.state, me.time, me.memory]).toEqual(['angry', 0, {}]);
    scene.tick(3);
    expect(me.memory.steps).toBeGreaterThanOrEqual(3);
    me.go('angry');
    expect(log.slice(-2)).toEqual(['leave calm', 'enter angry']);
  });

  it('explains an unknown state, and starts over when a hot reload removed the one it was in', async () => {
    const scene = await testScene(Field);
    const me = mood.of(scene.spawn(Moody));
    expect(() => me.go('agry' as never)).toThrow(/no state "agry".*"angry"/);
    me.state = 'gone' as never;
    scene.tick(1);
    expect(me.state).toBe('calm');
    expect(() => mood.of(scene.spawn(Hero))).toThrow(/has no brain/);
  });

  it('follows the rule of `decide` from any state', async () => {
    const coward = brain({
      start: 'stay',
      targets: 'Hero',
      states: { stay: states.idle(), run: states.flee({ distance: 100, onDone: 'stay' }) },
      decide: (me) => (me.distance() < 50 ? 'run' : undefined),
    });
    class Rat extends GameObject {
      static override behaviors = [coward];
    }
    const scene = await testScene(Field);
    scene.spawn(Hero, { x: 300, y: 100 });
    const rat = scene.spawn(Rat, { x: 320, y: 100 });
    scene.tick(1);
    expect(coward.of(rat).state).toBe('run');
    scene.tick(90);
    expect(coward.of(rat).state).toBe('stay');
    expect(rat.x).toBeGreaterThanOrEqual(400);
  });
});

describe('senses', () => {
  const watch = brain({
    start: 'look',
    targets: ['Hero', 'prey'],
    sight: { distance: 200, angle: 90, near: 30, through: ['glass'], every: 0 },
    states: { look: states.idle() },
  });
  class Guard extends GameObject {
    static override hitbox = BODY;
    static override behaviors = [watch];
  }
  const setup = async () => {
    const scene = await testScene(Field);
    const guard = scene.spawn(Guard, { x: 200, y: 200 });
    const target = scene.spawn(Hero, { x: 300, y: 200 });
    return { scene, guard, target, me: watch.of(guard) };
  };
  const at = async (x: number, y: number) => {
    const { scene, target, me } = await setup();
    target.teleport(x, y);
    scene.tick(1);
    return me.sees;
  };

  it('sees in a cone, up to a distance, and close by all around', async () => {
    expect(await at(390, 200)).toBe(true);
    expect(await at(410, 200)).toBe(false);
    expect(await at(300, 290)).toBe(true);
    expect(await at(300, 310)).toBe(false);
    expect(await at(100, 200)).toBe(false);
    expect(await at(175, 200)).toBe(true);
  });

  it('does not see through walls, but through glass and people', async () => {
    const { scene, me } = await setup();
    const wall = scene.spawn(Wall, { x: 250, y: 150 });
    scene.tick(1);
    expect(me.sees).toBe(false);
    wall.collision.layer = 'glass';
    scene.tick(1);
    expect(me.sees).toBe(true);
    wall.destroy();
    scene.spawn(Guard, { x: 250, y: 200, collision: { solid: true } });
    scene.tick(1);
    expect(me.sees).toBe(true);
  });

  it('remembers where and when it saw its target', async () => {
    const { scene, me, target } = await setup();
    scene.tick(1);
    expect(me.target).toBe(target);
    target.teleport(100, 50);
    scene.tick(6);
    expect([me.sees, me.lastSeen]).toEqual([false, { x: 300, y: 200 }]);
    expect(me.unseen).toBeCloseTo(100);
    target.destroy();
    expect(me.target).toBeUndefined();
    expect(me.distance()).toBe(Infinity);
  });

  it('keeps the target it sees rather than the nearest one', async () => {
    const { scene, me, target } = await setup();
    scene.tick(1);
    const other = scene.spawn(GameObject, { x: 240, y: 200 });
    other.tags.add('prey');
    scene.tick(1);
    expect(me.target).toBe(target);
    target.teleport(0, 0);
    scene.tick(1);
    expect(me.target).toBe(other);
  });

  it('hears a noise within its radius, except its own', async () => {
    const { scene, guard, me } = await setup();
    makeNoise(scene, { x: 260, y: 200, radius: 50 });
    expect(me.heard).toBeNull();
    makeNoise(scene, { x: 260, y: 200, radius: 70, by: guard });
    expect(me.heard).toBeNull();
    makeNoise(scene, { x: 260, y: 200, radius: 70 });
    makeNoise(scene, { x: 265, y: 200, radius: 90 });
    expect(me.heard).toEqual({ x: 260, y: 200 });
    scene.tick(1);
    expect(me.heard).toBeNull();
  });
});

describe('with something that fights', () => {
  class Fists extends Behavior implements Combatant {
    readonly name = 'fists';
    busy = false;
    stunned = false;
    defeated = false;
    used: string[] = [];
    attack(name: string): boolean {
      this.used.push(name);
      return true;
    }
  }
  const fists = { attacks: { left: {}, right: {} } };
  const boxer = brain({
    start: 'rest',
    targets: 'Hero',
    turn: 3600,
    onHurt: 'fight',
    states: {
      rest: states.idle(),
      fight: states.attack({
        kit: fists,
        use: ['left', 'right'],
        windup: 50,
        rest: 50,
        onDone: 'rest',
      }),
    },
  });
  class Boxer extends GameObject {
    static override behaviors = [boxer, () => new Fists({})];
  }

  it('attacks in order, waits while stunned, and turns on who hurts it', async () => {
    const scene = await testScene(Field);
    const hero = scene.spawn(Hero, { x: 50, y: 200 });
    const object = scene.spawn(Boxer, { x: 200, y: 200 });
    const me = boxer.of(object);
    const hands = object.behavior(Fists)!;
    scene.tick(1);
    hands.stunned = true;
    me.hurtBy(hero);
    const { time } = me;
    scene.tick(5);
    expect([me.state, me.time]).toEqual(['rest', time]);
    hands.stunned = false;
    scene.tick(1);
    expect([me.state, me.target]).toEqual(['fight', hero]);
    scene.tick(18);
    expect(me.facesLeft).toBe(true);
    expect(hands.used).toEqual(['left', 'right']);
    expect(me.state).toBe('rest');
  });

  it('says so when nothing can attack', async () => {
    const scene = await testScene(Field);
    const weak = brain({
      start: 'fight',
      targets: 'Hero',
      states: { fight: states.attack({ use: 'bite', windup: 0, onDone: 'fight' }) },
    });
    class Weak extends GameObject {
      static override behaviors = [weak];
    }
    scene.spawn(Hero);
    scene.spawn(Weak, { x: 50, y: 0 });
    expect(() => scene.tick(1)).toThrow(/needs a behavior that fights/);
  });

  it('ignores a target out of the fight', async () => {
    const scene = await testScene(Field);
    class Dead extends Hero {
      static override objectName = 'Hero';
      static override behaviors = [() => Object.assign(new Fists({}), { defeated: true })];
    }
    scene.spawn(Dead, { x: 50, y: 0 });
    const me = boxer.of(scene.spawn(Boxer));
    scene.tick(2);
    expect([me.sees, me.target]).toEqual([false, undefined]);
  });
});

it('draws nothing in a release build', async () => {
  const game = testGame();
  Object.assign(game, { release: true });
  const scene = await testScene(Field, { game });
  const { length } = scene.world.children;
  showBrains(scene)();
  expect(scene.world.children).toHaveLength(length);
});

it('leaves the scene when the object does', async () => {
  const scene = await testScene(Field);
  const object = scene.spawn(Moody);
  object.removeBehavior(object.behavior(Brain)!);
  scene.tick(5);
  expect(() => mood.of(object)).toThrow();
});
