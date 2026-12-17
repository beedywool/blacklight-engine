import { Graphics, Scene, behaviors } from '@blacklight/core';
import { brain, states } from '@blacklight/ai';

const guard = brain({
  start: 'patrol',
  speed: 120,
  targets: 'Hero',
  sight: { distance: 320, angle: 80 },
  states: {
    patrol: states.patrol({
      points: [
        { x: 300, y: 160 },
        { x: 900, y: 160 },
      ],
      onSight: 'chase',
    }),
    chase: states.chase({ speed: 200, close: 50, onClose: 'stop', onLost: 'search' }),
    stop: states.idle({ time: 500, onDone: 'chase' }),
    search: states.search({ time: 1000, onSight: 'chase', onDone: 'patrol' }),
  },
});

class Guard extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 18 };
  static override behaviors = [guard];
  override create() {
    this.draw.circle(0, 0, 18).fill(0xff9a4a);
  }
}

class Hero extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 16 };
  static override behaviors = [behaviors.eightDirections({ speed: 240 })];
  override create() {
    this.draw.circle(0, 0, 16).fill(0xffffff);
  }
}

class Wall extends Graphics {
  static override collision = { solid: true };
  static override hitbox = { type: 'box' as const, width: 300, height: 40 };
  override create() {
    this.draw.rect(0, 0, 300, 40).fill(0x55555c);
  }
}

export default class Watch extends Scene {
  override create() {
    this.spawn(Wall, { x: 500, y: 300 });
    this.spawn(Guard, { x: 300, y: 160 });
    this.spawn(Hero, { x: 640, y: 420 });
    // Absent from a release build: the spec looks for it there.
    if (import.meta.env.DEV)
      void import('@blacklight/ai/debug').then(({ showBrains }) => showBrains(this));
  }
}
