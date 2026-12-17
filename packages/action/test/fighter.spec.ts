// ACT-01, ACT-02, ACT-05: hitboxes by frame, teams, combos, hit stop, knockback, shake.
import { Flash, GameObject, Patrol, Scene, Sprite, behaviors } from '@blacklight/core';
import { describe, expect, it, vi } from 'vitest';
import { Fighter, combat, fighter, type Hit } from '../src/index';
import { testGame, testScene } from './helpers';

const BODY = { type: 'box' as const, x: -10, y: -10, width: 20, height: 20 };
const REACH = { type: 'box' as const, x: 10, y: -6, width: 30, height: 12 };

const hero = fighter({
  team: 'heroes',
  health: 100,
  attacks: {
    // 12 fps: a frame lasts 5 steps.
    jab: {
      input: 'action',
      damage: 5,
      hitStop: 0,
      stun: 100,
      hits: [{ frames: [1, 2], shape: REACH }],
      cancels: [{ into: 'hook', frames: [2, 4] }],
    },
    hook: {
      input: 'action',
      damage: 10,
      knockback: 60,
      hitStop: 50,
      hits: [{ frames: 1, shape: REACH }],
      cancels: [{ into: 'rise', frames: [1, 3], on: 'hit' }],
    },
    rise: {
      input: ['down', 'special'],
      hits: [
        { frames: 1, shape: REACH, damage: 2, stun: 50 },
        { frames: 3, shape: REACH, damage: 7 },
      ],
    },
    roll: {
      input: 'special',
      frames: 4,
      hurt: [{ frames: [1, 2], shape: 'none' }],
      cooldown: 1000,
      lunge: 30,
    },
    slam: { frames: 6, armor: true, hits: [{ frames: 5, shape: REACH }] },
  },
});

class Hero extends GameObject {
  static override hitbox = BODY;
  static override behaviors = [behaviors.eightDirections({ speed: 120 }), hero, behaviors.flash()];
}

const hits: Hit[] = [];
const foe = fighter({
  team: 'foes',
  health: 30,
  invincible: 0,
  onHurt: (hit) => hits.push(hit),
});

class Foe extends GameObject {
  static override hitbox = BODY;
  static override behaviors = [foe, behaviors.flash()];
}

class Arena extends Scene {
  hero!: Hero;
  foe!: Foe;
  override create() {
    hits.length = 0;
    this.hero = this.spawn(Hero, { x: 100, y: 100 });
    this.foe = this.spawn(Foe, { x: 130, y: 100 });
  }
}

const start = async (settings?: Record<string, unknown>) => {
  const scene = await testScene(Arena, { game: testGame(settings) });
  return { scene, me: hero.of(scene.hero), it: foe.of(scene.foe) };
};

describe('hitboxes and hurtboxes', () => {
  it('hits on the frames of the window only, once per target', async () => {
    const { scene, me, it: other } = await start();
    expect(me.attack('jab')).toBe(true);
    scene.tick(4);
    expect(me.frame).toBe(0);
    expect(me.hitboxes).toEqual([]);
    expect(other.health).toBe(30);
    scene.tick(1);
    expect(me.frame).toBe(1);
    expect(me.hitboxes).toHaveLength(1);
    expect(other.health).toBe(25);
    scene.tick(30);
    expect(other.health).toBe(25);
    expect(me.attacking).toBeNull();
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ attack: 'jab', damage: 5, angle: 0, attacker: scene.hero });
  });

  it('hits once per window, with the effect each one changes', async () => {
    const { scene, me, it: other } = await start();
    me.attack('rise');
    scene.tick(40);
    expect(hits.map((h) => h.damage)).toEqual([2, 7]);
    expect(other.health).toBe(21);
  });

  it('turns the shapes to where the fighter looks, or mirrors them in a side view', async () => {
    const { scene, me, it: other } = await start();
    scene.foe.teleport(100, 130);
    me.attack('jab');
    scene.tick(30);
    expect(other.health).toBe(30);
    me.attack('jab', { angle: Math.PI / 2 });
    scene.tick(30);
    expect(other.health).toBe(25);

    const side = fighter({
      view: 'side',
      attacks: { poke: { hits: [{ frames: 0, shape: REACH }] } },
    });
    class Duelist extends GameObject {
      static override hitbox = BODY;
      static override behaviors = [side];
    }
    const left = scene.spawn(Duelist, { x: 130, y: 130 });
    side.of(left).attack('poke', { angle: Math.PI });
    scene.tick(2);
    expect(other.health).toBe(24);
    expect(side.of(left).facesLeft).toBe(true);
    expect(hits.at(-1)!.angle).toBeCloseTo(Math.PI);
  });

  it('spares the team, and everyone who cannot be hit', async () => {
    const { scene, me, it: other } = await start();
    const friend = scene.spawn(Hero, { x: 130, y: 100 });
    me.attack('jab');
    scene.tick(10);
    expect(hero.of(friend).health).toBe(100);
    other.protect(1000);
    scene.tick(30);
    me.attack('jab');
    scene.tick(20);
    expect(other.health).toBe(25);
  });

  it('cannot be hit on frames without a hurtbox', async () => {
    const { scene, me, it: other } = await start();
    const spear = fighter({ attacks: { stab: { hits: [{ frames: [0, 9], shape: REACH }] } } });
    class Trap extends GameObject {
      static override behaviors = [spear];
    }
    const trap = scene.spawn(Trap, { x: 70, y: 100 });
    me.attack('roll', { angle: -Math.PI / 2 });
    scene.tick(6);
    spear.of(trap).attack('stab');
    scene.tick(8);
    expect(me.frame).toBe(2);
    expect(me.health).toBe(100);
    expect(other.health).toBe(30);
  });

  it('lets two fighters who strike on the same step both hit', async () => {
    const { scene } = await start();
    const other = scene.spawn(Hero, { x: 130, y: 100 });
    scene.foe.destroy();
    const [a, b] = [hero.of(scene.hero), hero.of(other)];
    b.team = 'rivals';
    a.attack('jab', { angle: 0 });
    b.attack('jab', { angle: Math.PI });
    scene.tick(10);
    expect([a.health, b.health]).toEqual([95, 95]);
  });

  it('gives time without hits after one, and blinks', async () => {
    const tough = fighter({ health: 10, invincible: 500 });
    class Tough extends GameObject {
      static override hitbox = BODY;
      static override behaviors = [tough, behaviors.flash()];
    }
    const { scene } = await start();
    const target = scene.spawn(Tough, { x: 300, y: 100 });
    const me = tough.of(target);
    expect(me.hurt({ damage: 1 })).toBe(true);
    expect(me.hurt({ damage: 1 })).toBe(false);
    expect(target.behavior(Flash)!.flashing).toBe(true);
    scene.tick(30);
    expect(me.hurt({ damage: 1 })).toBe(true);
    expect(me.health).toBe(8);
  });

  it('ends at 0 health: destroyed, or left to onDefeat', async () => {
    const { scene, it: other } = await start();
    const defeats: unknown[] = [];
    scene.events.on('defeat', (hit) => defeats.push(hit));
    other.hurt({ damage: 99 });
    expect(scene.foe.alive).toBe(false);
    expect(other.health).toBe(0);
    expect(defeats).toHaveLength(1);
    const gone = vi.fn();
    const boss = fighter({ health: 5, onDefeat: gone });
    class Boss extends GameObject {
      static override behaviors = [boss];
    }
    const me = boss.of(scene.spawn(Boss));
    me.hurt({ damage: 5 });
    expect(gone).toHaveBeenCalledOnce();
    expect(me.defeated && me.busy && me.object.alive).toBe(true);
    expect(me.hurt({ damage: 5 })).toBe(false);
    me.revive();
    expect([me.health, me.busy]).toEqual([5, false]);
  });

  it('changes damage with `takes`, and keeps an armored attack going', async () => {
    const { scene, me } = await start();
    const wall = fighter({ health: 10, takes: (hit) => hit.damage / 2 });
    class Wall extends GameObject {
      static override behaviors = [wall];
    }
    const shield = wall.of(scene.spawn(Wall, { x: 500, y: 0 }));
    shield.hurt({ damage: 4 });
    expect(shield.health).toBe(8);
    shield.health = 20;
    shield.hurt({ damage: 4 });
    expect(shield.health).toBe(18);
    me.attack('slam');
    scene.tick(3);
    me.hurt({ damage: 3 });
    expect([me.attacking, me.stunned, me.health]).toEqual(['slam', false, 97]);
  });

  it('hurts by touch, at most every `every` ms', async () => {
    const spikes = fighter({ team: 'foes', touch: { damage: 3, stun: 0, every: 200 } });
    class Spikes extends GameObject {
      static override hitbox = BODY;
      static override behaviors = [spikes];
    }
    const { scene, me } = await start();
    scene.spawn(Spikes, { x: 90, y: 100 });
    scene.tick(1);
    expect(me.health).toBe(97);
    scene.tick(11);
    expect(me.health).toBe(97);
    scene.tick(1);
    expect(me.health).toBe(94);
  });
});

describe('attacks tied to a sprite', () => {
  const knight = fighter({
    attacks: {
      slash: {
        hits: [{ frames: 'swing', shape: { type: 'circle', x: 20, radius: 14 } }],
        hitStop: 0,
      },
      cut: { animation: 'chop', hits: [{ frames: [0, 1], shape: REACH }] },
    },
  });
  class Knight extends Sprite {
    static override hitbox = BODY;
    static override behaviors = [knight];
    static override animations = {
      animations: {
        idle: { frames: [0] },
        'slash-right': {
          frames: [1, 2, 3, 4],
          fps: 10,
          next: 'idle',
          events: { '2': 'swing' },
        },
        'slash-up': { frames: [5, 6, 7], fps: 10, loop: false, events: { '1': 'swing' } },
        chop: { frames: [8, 9], fps: 30, loop: false },
        hurt: { frames: [10], fps: 2, next: 'idle' },
      },
    };
  }

  it('follows the events and the end of the animation', async () => {
    const { scene, it: other } = await start();
    const sprite = scene.spawn(Knight, { x: 110, y: 100 });
    const me = knight.of(sprite);
    me.attack('slash');
    expect(sprite.animation).toBe('slash-right');
    scene.tick(11);
    expect([sprite.frame, other.health]).toEqual([1, 30]);
    scene.tick(1);
    expect([sprite.frame, other.health]).toEqual([2, 29]);
    scene.tick(11);
    expect(me.busy).toBe(true);
    scene.tick(2);
    expect([me.busy, sprite.animation]).toEqual([false, 'idle']);
  });

  it('picks the animation of its direction, and the hurt one', async () => {
    const { scene } = await start();
    const sprite = scene.spawn(Knight, { x: 300, y: 100 });
    const me = knight.of(sprite);
    me.attack('slash', { angle: -Math.PI / 2 });
    expect(sprite.animation).toBe('slash-up');
    scene.tick(19);
    expect(me.busy).toBe(false);
    me.attack('cut');
    expect(sprite.animation).toBe('chop');
    me.hurt({ damage: 1 });
    expect([sprite.animation, me.attacking]).toEqual(['hurt', null]);
  });

  it('counts every frame an animation faster than the game went through', async () => {
    const quick = fighter({ attacks: { blink: { hits: [{ frames: 1, shape: REACH }] } } });
    class Quick extends Sprite {
      static override hitbox = BODY;
      static override behaviors = [quick];
      static override animations = {
        animations: { idle: {}, blink: { frames: [0, 1, 2, 3, 4, 5], fps: 120, loop: false } },
      };
    }
    const { scene, it: other } = await start();
    quick.of(scene.spawn(Quick, { x: 110, y: 100 })).attack('blink');
    scene.tick(4);
    expect(other.health).toBe(29);
  });

  it('explains what is wrong', async () => {
    const { me } = await start();
    expect(() => me.attack('jb' as never)).toThrow(/no attack "jb".*"jab"/);
    expect(() =>
      fighter({ attacks: { a: { cancels: [{ into: 'b' as never, frames: 1 }] } } }),
    ).toThrow(/cancels into "b"/);
    const events = fighter({ attacks: { a: { hits: [{ frames: 'swing', shape: REACH }] } } });
    class Plain extends GameObject {
      static override behaviors = [events];
    }
    const plain = me.object.scene.spawn(Plain);
    expect(() => events.of(plain).attack('a')).toThrow(/frame numbers/);
    expect(() => hero.of(me.object.scene.spawn(GameObject))).toThrow(/not a fighter/);
  });
});

describe('combos', () => {
  it('keeps an early press and chains in the cancel window', async () => {
    const { scene, me } = await start();
    scene.press('KeyX');
    expect(me.attacking).toBe('jab');
    scene.tick(3);
    // Pressed on frame 0: the window opens on frame 2, 100 ms later.
    scene.press('KeyX');
    expect(me.attacking).toBe('jab');
    scene.tick(7);
    expect(me.attacking).toBe('hook');
    expect(me.combo).toBe(1);
  });

  it('forgets a press after `buffer` ms, and starts again from the first attack', async () => {
    const { scene, me } = await start();
    me.attack('slam');
    scene.press('KeyX');
    scene.tick(15);
    expect(me.attacking).toBe('slam');
    scene.tick(20);
    expect(me.attacking).toBeNull();
    scene.press('KeyX');
    expect(me.attacking).toBe('jab');
  });

  it('cancels only after a hit when asked, and prefers the precise command', async () => {
    const { scene, me } = await start();
    scene.foe.teleport(500, 100);
    me.attack('hook');
    scene.tick(6);
    expect(me.canAttack('rise')).toBe(false);
    me.cancel();
    scene.foe.teleport(130, 100);
    me.attack('hook');
    scene.tick(6);
    expect(me.canAttack('rise')).toBe(true);
    me.cancel();
    scene.tick(30);
    scene.game.input.keyDown('ArrowDown');
    scene.press('KeyL');
    expect(me.attacking).toBe('rise');
    me.cancel();
    scene.game.input.keyUp('ArrowDown');
    scene.tick();
    scene.press('KeyL');
    expect(me.attacking).toBe('roll');
    scene.tick(30);
    expect([me.busy, me.canAttack('roll')]).toEqual([false, false]);
    scene.tick(40);
    expect(me.canAttack('roll')).toBe(true);
  });

  it('counts hits in a row until comboTime passes', async () => {
    const { scene, me } = await start();
    me.attack('jab');
    scene.tick(36);
    me.attack('jab');
    scene.tick(25);
    expect(me.combo).toBe(2);
    scene.tick(60);
    expect(me.combo).toBe(0);
  });

  it('stops walking during an attack, not the attack buttons', async () => {
    const { scene, me } = await start();
    scene.game.input.keyDown('ArrowUp');
    scene.tick(2);
    const { y } = scene.hero;
    me.attack('jab');
    scene.tick(4);
    expect(scene.hero.y).toBe(y);
    scene.press('KeyX');
    expect(scene.hero.input.held('up')).toBe(false);
    expect(me.input.held('up')).toBe(true);
    scene.tick(60);
    expect(scene.hero.y).toBeLessThan(y);
  });

  it('turns movement without input off during a stun', async () => {
    const { scene } = await start();
    const walker = fighter({ health: 9 });
    class Walker extends GameObject {
      static override behaviors = [behaviors.patrol({ distance: 400, speed: 60 }), walker];
    }
    const object = scene.spawn(Walker, { x: 0, y: 300 });
    scene.tick(10);
    walker.of(object).hurt({ damage: 1, stun: 100 });
    scene.tick(1);
    const { x } = object;
    scene.tick(4);
    expect([object.x, object.behavior(Patrol)!.enabled]).toEqual([x, false]);
    scene.tick(10);
    expect(object.x).toBeGreaterThan(x);
  });
});

describe('feel', () => {
  it('pushes over exactly the distance, less for a heavy one, and stops at walls', async () => {
    const { scene, it: other } = await start();
    other.hurt({ damage: 1, knockback: 60 }, { x: 0, y: 100 });
    scene.tick(12);
    expect(scene.foe.x).toBeCloseTo(190, 6);
    class Block extends GameObject {
      static override hitbox = { type: 'box' as const, width: 20, height: 200 };
      static override collision = { solid: true };
    }
    scene.spawn(Block, { x: 220, y: 0 });
    other.hurt({ damage: 1, knockback: 60 }, { x: 0, y: 100 });
    scene.tick(12);
    expect(scene.foe.x).toBeCloseTo(210, 6);
  });

  it('holds both fighters, then goes on', async () => {
    const { scene, me } = await start();
    me.attack('hook');
    scene.tick(5);
    expect([scene.hero.holding, scene.foe.holding]).toEqual([50, 50]);
    const { x } = scene.foe;
    scene.tick(3);
    expect([scene.foe.x, me.frame, scene.hero.holding]).toEqual([x, 1, 0]);
    scene.tick(1);
    expect(scene.foe.x).toBeGreaterThan(x);
  });

  it('follows the settings of the player, except in a scene played online', async () => {
    const { scene, me } = await start({ 'a11y.hitStop': 0.5, 'a11y.screenShake': 0 });
    const fights = combat(scene);
    expect([fights.hitStop, fights.shake]).toEqual([0.5, 0]);
    me.attack('hook');
    scene.tick(5);
    expect(scene.hero.holding).toBe(25);
    const shake = vi.spyOn(scene.camera, 'shake');
    fights.shakeCamera(10);
    expect(shake).not.toHaveBeenCalled();
    scene.synced = true;
    expect(fights.hitStop).toBe(1);
    fights.hitStop = 0;
    fights.shake = 2;
    fights.shakeCamera(10, 100);
    expect(shake).toHaveBeenCalledWith(20, 100);
    me.cancel();
    scene.tick(30);
    me.attack('hook');
    scene.foe.teleport(130, 100);
    scene.tick(8);
    expect(scene.hero.holding).toBe(0);
  });

  it('does not shake for a player who asks for less motion', async () => {
    const off = await start({ 'a11y.reducedMotion': 'on', 'a11y.hitStop': false });
    expect(combat(off.scene).shake).toBe(0);
    expect(combat(off.scene).hitStop).toBe(0);
    expect(combat((await start()).scene).shake).toBe(1);
  });

  it('shakes once for a hit that a rollback plays again', async () => {
    const { scene, it: other } = await start();
    scene.synced = true;
    const shake = vi.spyOn(scene.camera, 'shake');
    const before = scene.snapshot();
    other.hurt({ damage: 1, shake: 4 });
    scene.restore(before);
    other.hurt({ damage: 1, shake: 4 });
    expect(shake).toHaveBeenCalledTimes(1);
    expect(other.health).toBe(29);
  });

  it('throws a fighter up in a side view with gravity', async () => {
    const light = fighter({ view: 'side', health: 10 });
    class Jumper extends GameObject {
      static override hitbox = BODY;
      static override behaviors = [behaviors.platformer(), light];
    }
    class Floor extends GameObject {
      static override hitbox = { type: 'box' as const, width: 640, height: 20 };
      static override collision = { solid: true };
    }
    const { scene } = await start();
    scene.spawn(Floor, { x: 0, y: 340 });
    const object = scene.spawn(Jumper, { x: 400, y: 330 });
    scene.tick(2);
    light.of(object).hurt({ damage: 1, launch: 500, knockback: 40 }, { x: 0, y: 330 });
    scene.tick(8);
    expect(object.y).toBeLessThan(300);
    scene.tick(60);
    expect([object.y, Math.round(object.x)]).toEqual([330, 440]);
  });
});

it('gives the object its own input back when removed', async () => {
  const { scene } = await start();
  expect(Object.hasOwn(scene.hero, 'input')).toBe(true);
  scene.hero.removeBehavior(scene.hero.behavior(Fighter)!);
  expect(Object.hasOwn(scene.hero, 'input')).toBe(false);
  expect(scene.hero.input).toBe(scene.game.input.player(1));
});
