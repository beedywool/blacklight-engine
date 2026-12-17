// Core maps gate (e2e/core-maps.spec.ts): objects of a layer drawn from back to front.
import { Graphics, Scene } from '@blacklight/core';

/** A colored box 40 × 60 standing on its position. */
class Post extends Graphics {
  color = 0xffffff;

  override create() {
    this.draw.rect(-20, -60, 40, 60).fill(this.color);
  }
}

export default class Depth extends Scene<{ sorted?: boolean }> {
  static override layers = ['plain', 'actors'];
  static override layerSort = { actors: 'y' as const };

  override create({ sorted = true }: { sorted?: boolean } = {}) {
    const layer = sorted ? 'actors' : 'plain';
    // Spawned front to back: spawn order alone would draw them the wrong way round.
    this.spawn(Post, { label: 'front', x: 100, y: 120, layer, color: 0xff0000 });
    this.spawn(Post, { label: 'middle', x: 115, y: 105, layer, color: 0x00ff00 });
    this.spawn(Post, { label: 'back', x: 130, y: 90, layer, color: 0x0000ff });
  }
}
