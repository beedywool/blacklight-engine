// A large image, whose sides are not multiples of 4, and two small ones that share an atlas: all
// half transparent over a known background.
import { Graphics, Scene, Sprite } from '@blacklight/core';

export default class Main extends Scene {
  static override assets = ['./assets/'];
  private large!: Sprite;

  override create() {
    this.spawn(Graphics).draw.rect(0, 0, 640, 360).fill(0x204060);
    this.large = this.spawn(Sprite, { x: 20, y: 20 }).setTexture('/scenes/main/assets/glass.png');
    this.large.view.anchor.set(0);
    this.large.scale.set(0.25);
    this.spawn(Sprite, { x: 500, y: 80 }).setTexture('/scenes/main/assets/red.png');
    this.spawn(Sprite, { x: 500, y: 240 }).setTexture('/scenes/main/assets/green.png');
  }

  override update() {
    // What the graphics card holds, for the spec.
    const { texture } = this.large.view;
    this.game.mount.dataset.format = texture.source.format;
    this.game.mount.dataset.size = `${texture.width}x${texture.height}`;
  }
}
