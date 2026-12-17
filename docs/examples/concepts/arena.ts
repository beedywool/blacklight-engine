// Arrow keys move, X strikes (again for the combo), Space throws a ring of sparks.
// Hounds patrol until one sees or hears you, then they close in from every side; two bite at once.
// Wardens keep their distance and shoot. Waves never end.
import { Graphics, Scene, Text, behaviors } from '@blacklight/core';
import { brain, makeNoise, states } from '@blacklight/ai';
import {
  Fighter,
  WaveSpawner,
  defineWaves,
  fighter,
  patterns,
  projectile,
  type WaveInfo,
} from '@blacklight/action';

const FOE = 0xff9a4a;

class Spark extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 6 };
  static override behaviors = [projectile({ speed: 380, damage: 2, knockback: 16, life: 900 })];

  override create() {
    this.draw.ellipse(0, 0, 10, 5).fill(0x9fc4ff);
  }
}

class Orb extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 7 };
  static override behaviors = [
    projectile({ speed: 190, damage: 2, knockback: 20, motion: { type: 'homing', turn: 35 } }),
  ];

  override create() {
    this.draw.circle(0, 0, 8).fill(0xff5a5a).circle(0, 0, 4).fill(0xffffff);
  }
}

const hero = fighter({
  team: 'heroes',
  health: 30,
  invincible: 600,
  onDefeat: (_, me) => void me.object.scene.goto(me.object.scene.name as never),
  attacks: {
    slash: {
      input: 'action',
      frames: 5,
      fps: 18,
      damage: 3,
      knockback: 20,
      hits: [{ frames: [1, 2], shape: { type: 'circle', x: 32, radius: 34 } }],
      cancels: [{ into: 'back', frames: [2, 4] }],
    },
    back: {
      input: 'action',
      frames: 5,
      fps: 18,
      damage: 3,
      knockback: 20,
      lunge: 20,
      hits: [{ frames: [1, 2], shape: { type: 'circle', x: 36, radius: 36 } }],
      cancels: [{ into: 'whirl', frames: [2, 4], on: 'hit' }],
    },
    whirl: {
      input: 'action',
      frames: 8,
      fps: 18,
      damage: 8,
      knockback: 120,
      hitStop: 100,
      shake: 9,
      hits: [{ frames: [1, 4], shape: { type: 'circle', radius: 84 } }],
      armor: true,
    },
    sparks: {
      input: 'jump',
      frames: 4,
      fps: 18,
      cooldown: 1200,
      shoots: { frame: 1, type: Spark, pattern: patterns.ring({ count: 12 }) },
    },
  },
});

class Hero extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 16 };
  static override behaviors = [behaviors.eightDirections({ speed: 230 }), hero, behaviors.flash()];
  private blade!: Graphics;

  override create() {
    this.draw.circle(0, 0, 16).fill(0xffffff).circle(9, 0, 4).fill(0x080808);
    this.blade = this.scene.spawn(Graphics, { parent: this, hitbox: 'none' });
  }

  override update() {
    const me = hero.of(this);
    this.rotation = me.angle;
    const { draw } = this.blade;
    draw.clear();
    if (me.hitboxes.length === 0) return;
    const reach = me.attacking === 'whirl' ? 84 : 66;
    const width = me.attacking === 'whirl' ? Math.PI : 1;
    draw
      .moveTo(0, 0)
      .arc(0, 0, reach, -width, width)
      .closePath()
      .fill({ color: 0xffffff, alpha: 0.35 });
    // A blow is heard by those who look elsewhere.
    makeNoise(this.scene, { x: this.x, y: this.y, radius: 420, by: this });
  }
}

const jaws = fighter({
  team: 'foes',
  health: 11,
  controlled: false,
  attacks: {
    bite: {
      frames: 4,
      damage: 2,
      knockback: 24,
      lunge: 26,
      hits: [{ frames: [1, 2], shape: { type: 'circle', x: 20, radius: 16 } }],
    },
  },
});

const hound = brain({
  start: 'patrol',
  speed: 70,
  targets: 'Hero',
  sight: { distance: 300, angle: 80, near: 70 },
  onHurt: 'chase',
  states: {
    patrol: states.patrol({ radius: 160, onSight: 'chase', onSound: 'search' }),
    chase: states.chase({
      speed: 165,
      surround: 110,
      close: 46,
      maxAttackers: 2,
      onClose: 'bite',
      onLost: 'search',
    }),
    bite: states.attack({ kit: jaws, use: 'bite', windup: 320, rest: 500, onDone: 'chase' }),
    search: states.search({ speed: 110, onSight: 'chase', onDone: 'patrol' }),
  },
});

const staff = fighter({
  team: 'foes',
  health: 16,
  controlled: false,
  attacks: {
    volley: {
      frames: 4,
      shoots: { frame: 1, type: Orb, pattern: patterns.burst({ count: 3, every: 160 }) },
    },
  },
});

const warden = brain({
  start: 'approach',
  speed: 80,
  targets: 'Hero',
  states: {
    approach: states.chase({ close: 330, onClose: 'volley', onLost: 'approach' }),
    volley: states.attack({ kit: staff, use: 'volley', windup: 600, rest: 900, onDone: 'step' }),
    step: states.flee({ distance: 260, time: 400, onDone: 'approach' }),
  },
});

/** What the two kinds of enemies share: a body that turns, a cone while calm, red before a blow. */
class Foe extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 16 };
  protected cone = false;

  protected show(state: string, angle: number, readying: boolean) {
    this.rotation = angle;
    const { draw } = this;
    draw.clear();
    if (this.cone && state !== 'chase' && state !== 'bite')
      draw
        .moveTo(0, 0)
        .arc(0, 0, 150, -0.7, 0.7)
        .closePath()
        .fill({ color: state === 'search' ? 0xffd60a : 0xffffff, alpha: 0.1 });
    draw.poly([-14, -14, 20, 0, -14, 14, -6, 0]).fill(readying ? 0xff5a5a : FOE);
  }
}

class Hound extends Foe {
  static override behaviors = [hound, jaws, behaviors.flash()];
  protected override cone = true;

  override update() {
    const { state, angle, time } = hound.of(this);
    this.show(state, angle, state === 'bite' && time < 500);
  }
}

class Warden extends Foe {
  static override behaviors = [warden, staff, behaviors.flash()];

  override update() {
    const { state, angle, time } = warden.of(this);
    this.show(state, angle, state === 'volley' && time < 700);
    this.draw.circle(-4, 0, 22).stroke({ color: FOE, width: 2 });
  }
}

class Wall extends Graphics {
  static override collision = { solid: true };
  static override hitbox = { type: 'box' as const, x: -35, y: -35, width: 70, height: 70 };

  override create() {
    this.draw.roundRect(-35, -35, 70, 70, 10).fill(0x3a3a3f);
  }
}

class Horde extends WaveSpawner {
  static override waves = defineWaves({
    places: {
      east: { x: 1100, y: 100, width: 100, height: 520 },
      north: { x: 500, y: 40, width: 300, height: 40 },
      south: { x: 500, y: 640, width: 300, height: 40 },
    },
    waves: [
      { name: 'Hounds', groups: [{ spawn: Hound, count: 3, at: 'east', every: 300 }] },
      {
        name: 'From both sides',
        groups: [
          { spawn: Hound, count: 4, at: ['north', 'south'], every: 250 },
          { spawn: Warden, at: 'east', delay: 1500 },
        ],
      },
      {
        name: 'Wardens',
        max: 6,
        groups: [
          { spawn: Warden, count: 3, at: 'east', every: 700 },
          { spawn: Hound, count: 5, at: ['north', 'south', 'east'], every: 400 },
        ],
      },
    ],
    endless: { growth: 1.25 },
  });

  override onWaveStart({ number, name }: WaveInfo) {
    const text = this.scene.spawn(Text, {
      x: this.scene.width / 2,
      y: 120,
      text: `Wave ${number}: ${name ?? ''}`,
      style: { fontSize: 44, fontWeight: 'bold', fill: 0xffffff },
    });
    text.anchor.set(0.5);
    text.tween({ alpha: 0 }, { duration: 600, delay: 1400, onComplete: () => text.destroy() });
  }
}

class Hud extends Text {
  override create() {
    this.style.fontSize = 24;
    this.style.fill = 0xffffff;
    this.anchor.set(0);
  }

  override update() {
    const me = this.scene.find(Hero)?.behavior(Fighter);
    const horde = this.scene.find(Horde);
    if (!me || !horde) return;
    const combo = me.combo > 1 ? `   ${me.combo} hits` : '';
    this.text = `Health ${me.health}   Wave ${horde.number}   Left ${horde.remaining}${combo}`;
  }
}

export default class Example extends Scene {
  override create() {
    const floor = this.spawn(Graphics, { hitbox: 'none' });
    floor.draw.rect(0, 0, this.width, this.height).fill(0x19191c);
    for (const [x, y] of [
      [460, 210],
      [460, 510],
      [860, 360],
    ] as const)
      this.spawn(Wall, { x, y });
    this.spawn(Hero, { x: 240, y: 360 });
    this.spawn(Horde, { autoStart: false }).start(800);
    this.spawn(Hud, { x: 30, y: 24 });
  }
}
