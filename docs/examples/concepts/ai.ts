// Arrow keys move. Stay out of the cones, or hide behind a wall once a guard runs after you.
// X claps: guards who hear it come to look. F9 hides what they think.
import { Graphics, Scene, behaviors } from '@blacklight/core';
import { brain, makeNoise, states } from '@blacklight/ai';
import { showBrains } from '@blacklight/ai/debug';

class Wall extends Graphics {
  static override collision = { solid: true };
  long = 40;
  high = 40;

  override create() {
    const { long: width, high: height } = this;
    this.hitbox = { type: 'box', width, height };
    this.draw.roundRect(0, 0, width, height, 6).fill(0x3a3a3f);
  }
}

class Hero extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 16 };
  static override behaviors = [behaviors.eightDirections({ speed: 230 })];

  override create() {
    this.draw.circle(0, 0, 16).fill(0xffffff);
  }

  override update() {
    if (!this.input.pressed('action')) return;
    makeNoise(this.scene, { x: this.x, y: this.y, radius: 480, by: this });
    const ring = this.scene.spawn(Graphics, { x: this.x, y: this.y, hitbox: 'none' });
    ring.draw.circle(0, 0, 480).stroke({ color: 0xffffff, width: 3, alpha: 0.5 });
    ring.scale.set(0.1);
    ring.tween(
      { 'scale.x': 1, 'scale.y': 1, alpha: 0 },
      { duration: 500, onComplete: () => ring.destroy() },
    );
  }
}

const guard = brain({
  start: 'patrol',
  speed: 90,
  targets: 'Hero',
  sight: { distance: 300, angle: 70, near: 50 },
  states: {
    patrol: states.patrol({
      points: [
        { x: 0, y: 0 },
        { x: 360, y: 0 },
        { x: 360, y: 400 },
        { x: 0, y: 400 },
      ],
      relative: true,
      onSight: 'chase',
      onSound: 'search',
    }),
    chase: states.chase({ speed: 190, close: 44, onClose: 'catch', onLost: 'search' }),
    // A state of your own: it stands still for a second, then sends the hero back.
    catch: {
      update(me) {
        me.lookAt(me.target);
        if (me.time < 600) return;
        me.target?.teleport(80, 640);
        me.target = undefined;
        return 'return';
      },
    },
    search: states.search({ onSight: 'chase', onDone: 'return' }),
    return: states.returnHome({ onSight: 'chase', onSound: 'search', onDone: 'patrol' }),
  },
});

class Guard extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 18 };
  static override behaviors = [guard];

  override create() {
    this.draw.circle(0, 0, 18).fill(0xff9a4a).circle(10, 0, 5).fill(0x080808);
  }

  override update() {
    this.rotation = guard.of(this).angle;
  }
}

const escort = brain({
  start: 'follow',
  speed: 170,
  states: { follow: states.follow({ leader: 'Captain', formation: 'wedge', spacing: 44 }) },
});

class Captain extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 12 };
  static override behaviors = [
    brain({
      start: 'walk',
      speed: 80,
      states: {
        walk: states.patrol({
          points: [
            { x: 0, y: 0 },
            { x: 0, y: 440 },
            { x: 260, y: 440 },
            { x: 260, y: 0 },
          ],
          relative: true,
          wait: 0,
        }),
      },
    }),
  ];

  override create() {
    this.draw.circle(0, 0, 14).fill(0x9fc4ff);
  }
}

class Escort extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 9 };
  static override behaviors = [escort];

  override create() {
    this.draw.circle(0, 0, 9).fill(0x5f7fb0);
  }
}

export default class Example extends Scene {
  override create() {
    for (const [x, y, long, high] of [
      [250, 200, 200, 40],
      [250, 200, 40, 180],
      [520, 260, 40, 200],
      [200, 470, 180, 40],
      [760, 0, 30, 480],
    ] as const)
      this.spawn(Wall, { x, y, long, high });
    this.spawn(Hero, { x: 80, y: 640 });
    this.spawn(Guard, { x: 180, y: 130 });
    this.spawn(Captain, { x: 900, y: 140 });
    this.spawnMany(Escort, 4, (i) => ({ x: 860 + i * 30, y: 60 }));
    showBrains(this);
  }
}
