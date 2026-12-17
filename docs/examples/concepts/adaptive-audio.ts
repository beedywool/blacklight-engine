// Up and down: intensity. Enter: the other track, on the next bar. The dark room echoes. Space: a
// voice that lowers the music.
import { AudioZone, Graphics, Scene, Text, behaviors } from '@blacklight/core';

class Ball extends Graphics {
  static override objectName = 'Ball';
  static override behaviors = [behaviors.eightDirections({ speed: 360 })];

  override create() {
    this.draw.circle(0, 0, 24).fill(0xffffff);
  }
}

export default class Example extends Scene {
  static override assets = [
    '@assets/blip.wav',
    '@assets/calm-loop.wav',
    '@assets/calm-drums.wav',
    '@assets/calm-lead.wav',
    '@assets/tense-loop.wav',
  ];
  private info!: Text;
  private bar!: Graphics;

  override create() {
    this.spawn(Graphics, { x: 760, y: 260 }).draw.rect(0, 0, 420, 360).fill(0x2a2a2a);
    this.spawn(AudioZone, {
      x: 760,
      y: 260,
      hitbox: { type: 'box', x: 0, y: 0, width: 420, height: 360 },
      detects: 'Ball',
      effect: { reverb: 0.7, room: 2.5, buses: ['sfx', 'voice', 'music'] },
    });
    this.bar = this.spawn(Graphics, { x: 100, y: 150 });
    this.info = this.spawn(Text, {
      x: 100,
      y: 60,
      text: '',
      style: { fill: 0xededed, fontFamily: 'system-ui, sans-serif', fontSize: 32 },
    });
    this.info.anchor.set(0);
    this.spawn(Ball, { x: 420, y: 440 });

    this.game.audio.ducking.voice = { to: 0.2 };
    this.calm();
  }

  private calm() {
    this.audio.music('calm-loop', {
      bpm: 120,
      layers: ['calm-drums', 'calm-lead'],
      on: 'bar',
      fade: 60,
    });
  }

  override update() {
    const { input, audio, game } = this;
    if (input.pressed('up')) audio.intensity(audio.intensity() + 0.25, 500);
    if (input.pressed('down')) audio.intensity(audio.intensity() - 0.25, 500);
    if (input.pressed('confirm')) {
      if (game.audio.currentMusic === 'calm-loop')
        audio.music('tense-loop', { bpm: 120, on: 'bar', fade: 60 });
      else this.calm();
    }
    if (input.pressed('jump')) audio.play('blip', { bus: 'voice', rate: 0.5 });

    const level = audio.intensity();
    this.bar.draw.clear().rect(0, 0, 400, 16).fill(0x2a2a2a);
    if (level > 0) this.bar.draw.rect(0, 0, 400 * level, 16).fill(0xffffff);
    this.info.text = `${game.audio.currentMusic} · intensity ${Math.round(level * 100)} %`;
  }
}
