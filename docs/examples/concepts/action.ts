// X strikes: press it again as the blow lands to go on with the combo. Space throws seeds.
// Arrow keys move. The outlines are the hitboxes of the attacks.
import { Graphics, Scene, Text, behaviors, type WorldShape } from '@blacklight/core';
import { Fighter, fighter, patterns, projectile } from '@blacklight/action';

class Seed extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 7 };
  static override behaviors = [
    projectile({ speed: 420, damage: 2, knockback: 10, motion: { type: 'homing', turn: 160 } }),
  ];

  override create() {
    this.draw.ellipse(0, 0, 11, 6).fill(0xffd60a);
  }
}

const hero = fighter({
  team: 'heroes',
  attacks: {
    jab: {
      input: 'action',
      frames: 5,
      damage: 3,
      knockback: 12,
      hits: [{ frames: [1, 2], shape: { type: 'box', x: 14, y: -16, width: 56, height: 32 } }],
      cancels: [{ into: 'cross', frames: [2, 4] }],
    },
    cross: {
      input: 'action',
      frames: 6,
      damage: 4,
      knockback: 24,
      lunge: 24,
      hits: [{ frames: [1, 2], shape: { type: 'box', x: 14, y: -20, width: 72, height: 40 } }],
      // Only after a hit: a blow in the air ends the combo.
      cancels: [{ into: 'spin', frames: [2, 5], on: 'hit' }],
    },
    spin: {
      input: 'action',
      frames: 8,
      damage: 9,
      knockback: 130,
      hitStop: 110,
      shake: 10,
      lunge: 40,
      hits: [{ frames: [1, 4], shape: { type: 'circle', radius: 78 } }],
    },
    seeds: {
      input: 'jump',
      frames: 5,
      cooldown: 500,
      shoots: { frame: 1, type: Seed, pattern: patterns.fan({ count: 5, spread: 100 }) },
    },
  },
});

/** The attacks in this example have no images: this draws their hitboxes. */
class Blows extends Graphics {
  static override hitbox = 'none' as const;

  override update() {
    this.draw.clear();
    for (const shape of hero.of(this.scene.find('Hero')!).hitboxes) outline(this.draw, shape);
  }
}

function outline(draw: Graphics['draw'], shape: WorldShape) {
  if (shape.kind === 'circle') draw.circle(shape.x, shape.y, shape.radius);
  else if (shape.kind === 'box') {
    const { x, y, width, height } = shape.rect;
    draw.rect(x, y, width, height);
  } else if (shape.kind === 'polygon') draw.poly(shape.points.flatMap((p) => [p.x, p.y]));
  draw.fill({ color: 0xffd60a, alpha: 0.25 }).stroke({ color: 0xffd60a, width: 2 });
}

class Hero extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 18 };
  static override behaviors = [behaviors.eightDirections({ speed: 260 }), hero];

  override create() {
    this.draw.circle(0, 0, 18).fill(0xffffff).circle(10, 0, 5).fill(0x080808);
  }

  override update() {
    this.rotation = hero.of(this).angle;
  }
}

class Dummy extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 24 };
  static override behaviors = [
    fighter({ team: 'dummies', health: 40, onDefeat: (_, me) => me.revive() }),
    behaviors.flash(),
  ];
  private home = { x: 0, y: 0 };
  private life!: Graphics;

  override create() {
    this.home = { x: this.x, y: this.y };
    this.draw.circle(0, 0, 24).fill(0xff9a4a).circle(0, 0, 14).fill(0xb05a20);
    this.life = this.scene.spawn(Graphics, { parent: this, y: -42, hitbox: 'none' });
  }

  override update() {
    const { health, maxHealth } = this.behavior(Fighter)!;
    this.life.draw
      .clear()
      .roundRect(-30, -4, 60, 8, 4)
      .fill(0x333338)
      .roundRect(-30, -4, (60 * health) / maxHealth, 8, 4)
      .fill(0xffffff);
    // Walks back to its place.
    if (this.behavior(Fighter)!.stunned) return;
    this.x += (this.home.x - this.x) * 0.02;
    this.y += (this.home.y - this.y) * 0.02;
  }
}

export default class Example extends Scene {
  private text!: Text;

  override create() {
    for (const [x, y] of [
      [760, 250],
      [860, 360],
      [760, 470],
    ] as const)
      this.spawn(Dummy, { x, y });
    this.spawn(Hero, { x: 560, y: 360 });
    this.spawn(Blows);
    this.text = this.spawn(Text, { x: 40, y: 40, style: { fontSize: 28, fill: 0xffffff } });
    this.text.anchor.set(0);
  }

  override update() {
    const { attacking, combo } = hero.of(this.find('Hero')!);
    this.text.text = `${attacking ?? ''}${combo > 1 ? `  ${combo} hits` : ''}`;
  }
}
