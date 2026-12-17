import { Graphics, Scene } from '@blacklight/core';
import Mill from '@objects/mill/mill.object';
import { rpgFor } from '../../data/rpg';

/** A hill at dusk, its mill turning: the valley before the story. The menu is ui/TitleScreen.vue. */
export default class Title extends Scene {
  static override assets = ['@assets/music/valley'];

  override create(): void {
    // Saves are read by the RPG of the game: it has to be there before one is loaded.
    rpgFor(this.game);
    const { width, height } = this.game.config.resolution;
    const sky = this.spawn(Graphics, { x: width / 2, y: height / 2 });
    // Bands from far above to far below: `extend` shows more than the resolution on most screens.
    const bands = [0x4a3f6e, 0x6d527f, 0x9a6686, 0xc98083, 0xe8a583, 0xf6cd92];
    sky.draw.rect(-600, -700, 1200, 1400).fill(bands[0]);
    bands.forEach((color, i) => sky.draw.rect(-600, i * 26 - 70, 1200, 800).fill(color));
    sky.draw.circle(-70, 46, 22).fill(0xfff0c4);
    for (const [x, y, radius, color] of [
      [-190, 250, 190, 0x86648a],
      [170, 290, 210, 0x735680],
      [-60, 460, 370, 0x4c5a68],
      [90, 560, 450, 0x3c5a52],
    ] as const)
      sky.draw.circle(x, y, radius).fill(color);
    this.spawn(Mill, { x: width / 2 + 74, y: height / 2 + 112, windy: true });
    this.ui.open('TitleScreen');
    this.audio.music('valley', { fade: 800 });
  }
}
