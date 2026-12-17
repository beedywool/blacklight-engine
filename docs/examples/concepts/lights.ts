// Move the pointer: the white light follows it. The two domes are flat images with a normal map.
// Click to switch the orange lamp on and off.
import { Graphics, Scene, Sprite, behaviors } from '@blacklight/core';
import { PointLight, SpotLight, lighting, normalMap } from '@blacklight/lights';

class Pillar extends Graphics {
  static override hitbox = { type: 'box' as const, x: -30, y: -30, width: 60, height: 60 };

  override create() {
    this.draw.roundRect(-30, -30, 60, 60, 8).fill(0x8a8a90);
  }
}

class Guard extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 24 };
  static override behaviors = [behaviors.sineWave({ property: 'y', amplitude: 220, period: 8 })];

  override create() {
    this.draw.circle(0, 0, 24).fill(0xe6e6ea);
    // A child of the guard: it follows him, and he does not block it.
    this.scene.spawn(SpotLight, {
      parent: this,
      rotation: Math.PI,
      radius: 620,
      cone: 40,
      color: 0x9fc4ff,
    });
  }
}

class Dome extends Sprite {
  static castsShadow = false;
  static override behaviors = [normalMap({ image: '@assets/dome_n.png' })];

  override create() {
    this.setTexture('@assets/dome.png');
    this.scale.set(2);
  }
}

export default class Example extends Scene {
  static override assets = ['@assets/dome.png', '@assets/dome_n.png'];
  static lighting = { ambient: 0x1a1a22 };
  private torch!: PointLight;
  private lamp!: PointLight;

  override create() {
    lighting(this);
    const floor = this.spawn(Graphics, { hitbox: 'none' });
    floor.draw.rect(0, 0, this.width, this.height).fill(0x6c6c74);
    for (let x = 0; x < this.width; x += 80)
      for (let y = (x / 80) % 2 ? 80 : 0; y < this.height; y += 160)
        floor.draw.rect(x, y, 80, 80).fill(0x626269);
    for (const [x, y] of [
      [420, 200],
      [420, 520],
      [760, 200],
      [760, 520],
    ] as const)
      this.spawn(Pillar, { x, y });
    this.spawn(Dome, { x: 590, y: 250 });
    this.spawn(Dome, { x: 590, y: 470 });
    this.spawn(Guard, { x: 1120, y: 360 });
    this.lamp = this.spawn(PointLight, {
      x: 160,
      y: 360,
      radius: 420,
      color: 0xff9a4a,
      flicker: 0.25,
    });
    this.torch = this.spawn(PointLight, { x: 590, y: 360, radius: 460, color: 0xfff4e0 });
  }

  override update() {
    // At 0, 0 until the pointer first moves over the game.
    if (this.pointer.x || this.pointer.y) {
      this.torch.x = this.pointer.x;
      this.torch.y = this.pointer.y;
    }
    if (this.pointer.pressed) this.lamp.visible = !this.lamp.visible;
  }
}
