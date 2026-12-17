// The whole cutscene is in arrival.sequence.json: the code gives it the objects it moves and the
// function its marker calls, waits for its end, and plays it again.
import { Graphics, Scene, Text } from '@blacklight/core';
import { playSequence, setupSequencer } from '@blacklight/sequencer';
import { sequenceDialogue } from '@blacklight/sequencer/ui';
import arrival from './arrival.sequence.json';

export default class Example extends Scene {
  override create() {
    // A project with @blacklight/ui has this line in its generated entry.
    setupSequencer({ dialogue: sequenceDialogue });
    this.spawn(Graphics).draw.rect(-600, -400, 2600, 900).fill(0x10182a);
    this.spawn(Graphics).draw.rect(-600, 500, 2600, 500).fill(0x1d3350);
    const pier = this.spawn(Graphics, { x: 1010, y: 470 });
    pier.draw.rect(-160, 0, 700, 26).fill(0x5a4632).rect(-120, 26, 18, 200).fill(0x40311f);
    pier.draw.rect(60, -150, 10, 150).fill(0x8e8e8e).circle(65, -160, 16).fill(0xd4d4d4);
    const glow = this.spawn(Graphics, { x: 1075, y: 310, alpha: 0 });
    glow.draw.circle(0, 0, 130).fill({ color: 0xffd27a, alpha: 0.25 });
    glow.draw
      .circle(0, 0, 60)
      .fill({ color: 0xffd27a, alpha: 0.5 })
      .circle(0, 0, 18)
      .fill(0xfff2cf);
    const boat = this.spawn(Graphics, { x: 120, y: 490 });
    boat.draw.poly([-110, 0, 110, 0, 80, 46, -80, 46]).fill(0xb5654a);
    boat.draw.rect(-4, -150, 8, 150).fill(0x8e8e8e).poly([8, -146, 84, -30, 8, -30]).fill(0xe2e2e2);
    const log = this.spawn(Text, {
      parent: this.hud,
      x: this.width / 2,
      y: 40,
      text: '',
      style: { fill: 0xffffff, fontSize: 24 },
    });

    this.arrive = async () => {
      glow.alpha = 0;
      log.text = 'playing';
      const sequence = playSequence(this, arrival, {
        objects: { boat, glow },
        markers: {
          lampLit: ({ skipping }) => (log.text = skipping ? 'lampLit (skipped)' : 'lampLit()'),
        },
        skipWith: 'back',
      });
      await sequence.finished;
      log.text += ' · Enter plays it again';
      this.over = true;
    };
    void this.arrive();
  }

  private arrive!: () => Promise<void>;
  private over = false;

  override update() {
    if (!this.over || !this.input.pressed('confirm')) return;
    this.over = false;
    void this.arrive();
  }
}
