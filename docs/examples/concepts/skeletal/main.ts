// Arrows or A and D run, Space jumps, click shoots, Down changes the skin. One image, 18 bones:
// the run, the shot and the aim of the gun are blended on the same character.
import { Graphics, Scene } from '@blacklight/core';
import Robot from './objects/robot/robot.object';

class Shot extends Graphics {
  override create() {
    this.draw.roundRect(-16, -4, 32, 8, 4).fill(0xffd60a);
  }
  override onLeave() {
    this.destroy();
  }
}

class Floor extends Graphics {
  static override hitbox = { type: 'box' as const, width: 1280, height: 120 };
  static override collision = { solid: true };
  override create() {
    this.draw.rect(0, 0, 1280, 120).fill(0x1f1f1f).rect(0, 0, 1280, 3).fill(0x474747);
  }
}

export default class Example extends Scene {
  private robot!: Robot;

  override create() {
    this.spawn(Floor, { y: this.height - 120 });
    this.robot = this.spawn(Robot, { x: 520, y: this.height - 120, scale: 1.6 });
  }

  override update() {
    if (this.input.pressed('down')) this.robot.wear(...(this.robot.skins.length ? [] : ['gold']));
    if (!this.pointer.pressed) return;
    const { x, y, angle } = this.robot.shoot();
    const shot = this.spawn(Shot, { x, y, rotation: (angle * Math.PI) / 180 });
    shot.velocity.set(Math.cos(shot.rotation) * 1400, Math.sin(shot.rotation) * 1400);
  }
}
