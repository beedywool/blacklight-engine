import { Graphics, Scene } from '@blacklight/core';
import { BlurFilter } from 'pixi.js';
import { measure } from '../../measure';

const query = new URLSearchParams(location.search);
const COUNT = Number(query.get('count') ?? 2000);
/** Objects with a filter: each one that is drawn costs two render passes. */
const FILTERED = Number(query.get('filtered') ?? 0);

class Wall extends Graphics {
  static override collision = { layer: 'wall', solid: true };
  override create() {
    this.draw.rect(0, 0, 120, 24).fill(0x556070);
  }
}

/**
 * OPT-01: 2,000 objects in a level of 16 screens. All of them move, animate and collide; a quarter
 * search the scene for the hero, 1 in 10 stops at walls.
 */
export default class Objects extends Scene {
  /** `?culling=0`: what the same scene costs when everything is drawn. */
  static override culling = query.get('culling') !== '0';
  static override size = { width: 7680, height: 4320 };

  override create() {
    const start = performance.now();
    const { random } = this;
    const { width, height } = this.bounds;
    const hero = this.spawn('Hero', { x: width / 2, y: height / 2 });
    this.camera.follow(hero, { lerp: 1 });
    const walls = Math.round(COUNT / 20);
    this.spawnMany(Wall, walls, () => ({ x: random.float(0, width), y: random.float(0, height) }));
    for (let i = walls + 1; i < COUNT; i++) {
      const runner = this.spawn('Runner', {
        x: random.float(0, width),
        y: random.float(0, height),
      });
      if (i <= walls + FILTERED) runner.filters = [new BlurFilter({ strength: 4 })];
      if (i % 10 === 0) runner.collision.blockedBySolids = true;
    }
    void measure(this as never, performance.now() - start);
  }

  override update() {
    // What a game does in a step: count its enemies, look one up.
    const enemies = this.findAll('enemy');
    this.byId(enemies[enemies.length - 1]?.id ?? 0);
  }
}
