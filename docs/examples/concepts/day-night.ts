// A day lasts 24 seconds. The lamps are lit at night; hold the pointer to make time fly.
import { Graphics, Scene, Text } from '@blacklight/core';
import { DayNight, PointLight, lighting } from '@blacklight/lights';

class House extends Graphics {
  static override hitbox = { type: 'box' as const, x: -90, y: -80, width: 180, height: 160 };

  override create() {
    this.draw.rect(-90, -80, 180, 160).fill(0x9a8f86).rect(-90, -8, 180, 16).fill(0x7c726a);
  }
}

class StreetLamp extends PointLight {
  override radius = 300;
  override color = 0xffc478;

  override create() {
    this.visible = false;
  }
}

export default class Example extends Scene {
  // The clock face is in an unlit layer.
  static override layers = ['main', 'front'];
  static lighting = { layers: ['main'] };
  private clock!: DayNight;
  private label!: Text;

  override create() {
    lighting(this);
    this.spawn(Graphics, { hitbox: 'none' })
      .draw.rect(0, 0, this.width, this.height)
      .fill(0x8fae84)
      .rect(0, 300, this.width, 120)
      .fill(0xb9ad98);
    for (const x of [260, 640, 1020]) this.spawn(House, { x, y: 160 });
    for (const x of [450, 830]) this.spawn(House, { x, y: 560 });
    for (const x of [140, 450, 830, 1140]) this.spawn(StreetLamp, { x, y: 320 });
    this.label = this.spawn(Text, {
      x: 40,
      y: 660,
      layer: 'front',
      style: { fill: 0xffffff, fontSize: 32 },
    });
    this.label.anchor.set(0, 0.5);
    this.clock = this.spawn(DayNight, { hour: 16, dayLength: 24 });
    this.clock.onMoment(({ name }) => this.light(name === 'night'));
  }

  private light(on: boolean) {
    for (const lamp of this.findAll(StreetLamp)) lamp.visible = on;
  }

  override update() {
    this.clock.dayLength = this.pointer.down ? 6 : 24;
    const { hour, moment } = this.clock;
    const minutes = String(Math.floor((hour % 1) * 60)).padStart(2, '0');
    this.label.text = `${Math.floor(hour)}:${minutes}  ${moment}`;
  }
}
