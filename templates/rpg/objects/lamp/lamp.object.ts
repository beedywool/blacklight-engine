import { Sprite } from '@blacklight/core';
import { PointLight } from '@blacklight/lights';
import anims from './lamp.anim.json';

/** A lamp one saves at. Its light only shows in a scene that calls `lighting(this)`. */
export default class Lamp extends Sprite {
  static override animations = anims;

  override create(): void {
    super.create();
    this.scene.spawn(PointLight, {
      parent: this,
      y: -36,
      radius: 170,
      color: 0xffcf7a,
      flicker: 0.12,
    });
  }
}
