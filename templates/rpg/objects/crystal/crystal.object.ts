import { Sprite } from '@blacklight/core';
import { PointLight } from '@blacklight/lights';

/** A stone of the Hollow that glows on its own. */
export default class Crystal extends Sprite {
  static override texture = './crystal.png';

  override create(): void {
    super.create();
    this.scene.spawn(PointLight, { parent: this, radius: 110, color: 0x6fe0e6, flicker: 0.1 });
  }
}
