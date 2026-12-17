import { AnimatedSprite, type GameObject } from '@blacklight/core';
import anims from './runner.anim.json';

/** One of the crowd: crosses the level, touches the hero; one in four looks for the hero. */
export default class Runner extends AnimatedSprite {
  static override animations = anims;
  static override collision: GameObject['collision'] = { layer: 'crowd', blockedBySolids: false };
  static override tags = ['enemy'];
  hits = 0;

  override create() {
    const { random } = this.scene;
    this.velocity.set(random.float(-150, 150), random.float(-150, 150));
    this.view.tint = random.int(0x404040, 0xffffff);
  }

  override update() {
    const { width, height } = this.scene.bounds;
    if (this.x < 0 || this.x > width) this.velocity.x *= -1;
    if (this.y < 0 || this.y > height) this.velocity.y *= -1;
    if (this.id % 4 === 0) {
      const hero = this.scene.find('Hero');
      if (hero) this.flipX = hero.x < this.x;
    }
  }

  override onCollide() {
    this.hits++;
  }
}
