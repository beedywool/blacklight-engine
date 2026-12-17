// Click the lever and the coins. Enter saves, Backspace loads, Space starts a new game: the labels
// follow `game.state`, whoever changes it.
import { Graphics, Scene, Text, behaviors } from '@blacklight/core';

declare module '@blacklight/core' {
  interface StateValues {
    'bridge-open': boolean;
    coins: number;
  }
}

class Lever extends Graphics {
  static override behaviors = [
    behaviors.pointer({ onClick: (lever) => lever.game.state.toggle('bridge-open') }),
  ];

  override create() {
    this.draw.rect(-70, -70, 140, 140).fill(0x3a3a3a);
    const handle = this.scene.spawn(Graphics, { parent: this });
    handle.draw.rect(-8, -60, 16, 60).fill(0xe60012);
    const turn = () => (handle.rotation = this.game.state.is('bridge-open') ? 0.7 : -0.7);
    turn();
    this.listen(this.game.state.events, 'change', turn);
  }
}

class Coin extends Graphics {
  static override behaviors = [
    behaviors.pointer({ onClick: (coin) => coin.game.state.add('coins', 1) }),
  ];

  override create() {
    this.draw.circle(0, 0, 34).fill(0xffd60a);
  }
}

export default class Example extends Scene {
  private label!: Text;

  override create() {
    const { state } = this.game;
    state.define({ coins: 0 });
    this.spawn(Lever, { x: 420, y: 320 });
    for (let i = 0; i < 4; i++) this.spawn(Coin, { x: 720 + i * 100, y: 320 });
    this.label = this.spawn(Text, {
      x: 640,
      y: 540,
      style: { fill: 0xffffff, fontSize: 36, align: 'center' },
    });
    this.label.anchor.set(0.5);
    this.show();
    this.listen(state.events, 'change', () => this.show());
  }

  private show() {
    const { state } = this.game;
    this.label.text = `Bridge ${state.is('bridge-open') ? 'open' : 'closed'} · ${state.get('coins')} coins`;
  }

  override update() {
    const { save } = this.game;
    if (this.input.pressed('confirm')) void save.save(1, { thumbnail: false });
    if (this.input.pressed('back'))
      void save.exists(1).then((found) => (found ? save.load(1) : undefined));
    if (this.input.pressed('jump')) save.reset();
  }
}
