// Arrows move. The L-shaped room lights up while the ball is in it; the red pad hurts every step.
import { Graphics, Scene, Text, TriggerZone, behaviors } from '@blacklight/core';

const ROOM: [number, number][] = [
  [0, 0],
  [420, 0],
  [420, 180],
  [200, 180],
  [200, 440],
  [0, 440],
];

class Ball extends Graphics {
  static override objectName = 'Ball';
  static override behaviors = [behaviors.eightDirections({ speed: 360 })];

  override create() {
    this.draw.circle(0, 0, 24).fill(0xffffff);
  }
}

export default class Example extends Scene {
  override create() {
    const floor = this.spawn(Graphics, { x: 140, y: 140 });
    floor.draw.poly(ROOM.flat()).fill(0xffffff);
    floor.tint = 0x2a2a2a;
    this.spawn(TriggerZone, {
      x: 140,
      y: 140,
      points: ROOM,
      detects: 'Ball',
      onEnter: () => (floor.tint = 0x6a6a6a),
      onExit: () => (floor.tint = 0x2a2a2a),
    });

    this.spawn(Graphics, { x: 800, y: 240 }).draw.rect(0, 0, 260, 260).fill(0xe60012);
    const label = this.spawn(Text, {
      x: 930,
      y: 190,
      text: '0 hits',
      style: { fill: 0xffffff, fontSize: 36 },
    });
    label.anchor.set(0.5);
    let hits = 0;
    this.spawn(TriggerZone, {
      x: 800,
      y: 240,
      hitbox: { type: 'box', width: 260, height: 260 },
      detects: 'Ball',
      onStay: () => (label.text = `${++hits} hits`),
    });

    this.spawn(Ball, { x: 640, y: 600 });
  }
}
