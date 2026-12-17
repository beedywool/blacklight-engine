// Walk up to something and face it: X, Shift or the pad's X button uses it. A click works too.
import { Graphics, Scene, Text, behaviors, type GameObject } from '@blacklight/core';

class Hero extends Graphics {
  static override behaviors = [
    behaviors.eightDirections({ speed: 320 }),
    behaviors.interactor({ range: 40 }),
  ];

  override create() {
    this.draw.circle(0, 0, 26).fill(0xffffff);
  }
}

class Thing extends Graphics {
  static override collision = { solid: true };
  static override behaviors = [
    behaviors.interactable({
      onFocus: (thing) => ((thing as Thing).prompt.visible = true),
      onBlur: (thing) => ((thing as Thing).prompt.visible = false),
      onInteract: (thing) => (thing as Thing).use(),
    }),
  ];
  says = '';
  prompt!: GameObject;
  private used = 0;

  override create() {
    this.draw.rect(-44, -44, 88, 88).fill(0x3a3a3a);
    const prompt = this.scene.spawn(Text, {
      parent: this,
      text: 'X',
      y: -70,
      style: { fill: 0xe60012, fontSize: 34, fontWeight: '700' },
    });
    prompt.anchor.set(0.5);
    prompt.visible = false;
    this.prompt = prompt;
  }

  use() {
    this.used++;
    (this.scene as Example).label.text = `${this.says} (${this.used})`;
  }
}

export default class Example extends Scene {
  label!: Text;

  override create() {
    this.label = this.spawn(Text, {
      x: 640,
      y: 640,
      text: 'Nothing used yet',
      style: { fill: 0xc2c2c2, fontSize: 32 },
    });
    this.label.anchor.set(0.5);
    this.spawn(Hero, { x: 640, y: 360 });
    this.spawn(Thing, { x: 400, y: 280, says: 'A sign: north is that way' });
    this.spawn(Thing, { x: 860, y: 240, says: 'The chest is empty' });
    this.spawn(Thing, { x: 900, y: 460, says: 'The door is locked' });
  }
}
