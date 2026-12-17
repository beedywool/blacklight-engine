import { Graphics } from '@blacklight/core';

/** Walks in circles through the crowd; the camera follows. */
export default class Hero extends Graphics {
  static override collision = { layer: 'hero' };
  private heading = 0;

  override create() {
    this.draw.rect(-20, -20, 40, 40).fill(0xffffff);
  }

  override update() {
    this.heading += 0.01;
    this.velocity.set(Math.cos(this.heading) * 300, Math.sin(this.heading) * 300);
  }
}
