// A small fight with everything in it: enemies of @blacklight/ai that patrol, chase, surround and
// attack with @blacklight/action, waves, projectiles, a combo. Used by the replay and online tests.
import { GameObject, Scene, behaviors } from '@blacklight/core';
import { brain, states } from '../../ai/src/index';
import { WaveSpawner, defineWaves, fighter, patterns, projectile } from '../src/index';

const BODY = { type: 'box' as const, x: -10, y: -10, width: 20, height: 20 };
const REACH = { type: 'box' as const, x: 6, y: -12, width: 34, height: 24 };

export class Seed extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 4 };
  static override behaviors = [
    projectile({ speed: 180, damage: 2, knockback: 8, motion: { type: 'homing', turn: 90 } }),
  ];
}

export const hero = fighter({
  team: 'heroes',
  health: 60,
  invincible: 300,
  onDefeat: (_, me) => me.revive(),
  attacks: {
    jab: {
      input: 'action',
      damage: 3,
      knockback: 12,
      shake: 2,
      hits: [{ frames: [1, 2], shape: REACH }],
      cancels: [{ into: 'sweep', frames: [1, 4] }],
    },
    sweep: {
      input: 'action',
      damage: 6,
      knockback: 50,
      lunge: 16,
      hits: [{ frames: [1, 3], shape: { type: 'circle', x: 14, radius: 30 } }],
    },
    seeds: {
      input: 'jump',
      cooldown: 400,
      shoots: {
        frame: 1,
        type: Seed,
        pattern: patterns.repeat(patterns.fan({ count: 2, spread: 60 }), { times: 2, every: 120 }),
      },
    },
  },
});

export class Hero extends GameObject {
  static override hitbox = BODY;
  static override behaviors = [behaviors.eightDirections({ speed: 150 }), hero, behaviors.flash()];
}

const wolfFighter = fighter({
  team: 'foes',
  health: 4,
  controlled: false,
  attacks: {
    bite: { damage: 4, knockback: 20, hits: [{ frames: [1, 2], shape: REACH }], cooldown: 300 },
    claw: { damage: 2, hits: [{ frames: 1, shape: REACH }] },
  },
});
export const wolf = brain({
  start: 'patrol',
  speed: 80,
  targets: 'Hero',
  sight: { distance: 340, angle: 200, near: 120 },
  onHurt: 'chase',
  states: {
    patrol: states.patrol({ radius: 90, wait: 200, onSight: 'chase', onSound: 'search' }),
    chase: states.chase({
      speed: 110,
      close: 34,
      surround: 60,
      maxAttackers: 2,
      onClose: 'attack',
      onLost: 'search',
    }),
    attack: states.attack({
      kit: wolfFighter,
      use: ['claw', 'bite'],
      windup: 120,
      rest: 250,
      onDone: 'chase',
    }),
    search: states.search({ time: 900, onSight: 'chase', onDone: 'return' }),
    return: states.returnHome({ onSight: 'chase', onDone: 'patrol' }),
  },
});

export class Wolf extends GameObject {
  static override hitbox = BODY;
  static override behaviors = [wolf, wolfFighter];
}

export class Wall extends GameObject {
  static override collision = { solid: true };
}

export class Waves extends WaveSpawner {
  static override waves = defineWaves({
    places: {
      den: { x: 420, y: 60, width: 80, height: 240 },
      hole: { x: 60, y: 320 },
    },
    waves: [
      { groups: [{ spawn: Wolf, count: 3, at: ['den', 'hole'], every: 250 }], rest: 300 },
      { groups: [{ spawn: Wolf, count: 5, at: 'den', every: 120 }], max: 4, rest: 300 },
    ],
    endless: {},
  });
}

export class Arena<P = void> extends Scene<P> {
  override create(_params: P): void | Promise<void> {
    for (const name of [Seed, Hero, Wolf, Wall]) this.game.rememberClass(name);
    this.spawn(Wall, { x: 300, y: 150, hitbox: { type: 'box', width: 24, height: 60 } });
    this.spawn(Hero, { x: 180, y: 180 });
    this.spawn(Waves);
  }
}
