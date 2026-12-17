// Walk around the pillars with the arrows: what stands lower on the screen is drawn in front.
import { Graphics, Scene, behaviors } from '@blacklight/core';

/** A pillar standing on its position. */
class Pillar extends Graphics {
  static override hitbox = { type: 'box' as const, x: -36, y: -24, width: 72, height: 24 };
  static override collision = { solid: true };

  override create() {
    this.draw.rect(-36, -190, 72, 190).fill(0x3a3a3a);
    this.draw.rect(-44, -206, 88, 24).fill(0x5a5a5a);
  }
}

class Hero extends Graphics {
  // Only the feet touch things: the head passes behind and in front of the pillars.
  static override hitbox = { type: 'box' as const, x: -20, y: -16, width: 40, height: 16 };
  static override behaviors = [behaviors.eightDirections({ speed: 320 })];

  override create() {
    this.draw.rect(-20, -90, 40, 90).fill(0xffffff);
    this.draw.rect(-20, -90, 40, 12).fill(0xe60012);
  }
}

export default class Example extends Scene {
  static override layers = ['floor', 'actors'];
  static override layerSort = { actors: 'y' as const };

  override create() {
    this.spawn(Graphics, { layer: 'floor' }).draw.rect(0, 0, 1280, 720).fill(0x141414);
    this.spawn(Hero, { x: 640, y: 400, layer: 'actors' });
    for (const [x, y] of [
      [380, 320],
      [640, 360],
      [900, 320],
      [500, 560],
      [780, 560],
    ] as const)
      this.spawn(Pillar, { x, y, layer: 'actors' });
  }
}
