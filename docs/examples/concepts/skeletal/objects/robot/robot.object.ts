import { behaviors } from '@blacklight/core';
import { Skeletal } from '@blacklight/skeletal';
import skeleton from './robot.skeleton.json';

/** Bones, pictures and animations come from robot.skeleton.json; the gun aims at the pointer. */
export default class Robot extends Skeletal {
  static override skeleton = skeleton;
  static override blend = 140;
  static override hitbox = { type: 'box' as const, x: -26, y: -190, width: 52, height: 190 };
  static override behaviors = [behaviors.platformer({ speed: 420, jumpStrength: 910 })];

  override create() {
    this.onEnd((name) => {
      if (name === 'shoot') this.stop({ layer: 1, blend: 60 });
    });
  }

  override update() {
    const air = Math.abs(this.velocity.y) > 1;
    this.play(air ? 'jump' : this.velocity.x !== 0 ? 'run' : 'idle');
    this.flipX = this.scene.pointer.x < this.x;
    this.aim('gun', this.scene.pointer);
    this.aim('head', this.scene.pointer, 0.3);
  }

  /** The shot goes over whatever the legs do, on its own layer. */
  shoot() {
    this.play('shoot', { layer: 1, blend: 0, restart: true });
    return this.bone('muzzle');
  }
}
