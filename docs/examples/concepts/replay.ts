// Arrows move the square through the coins for ten seconds; then the run plays again, with controls.
import {
  Graphics,
  Scene,
  Text,
  behaviors,
  playReplay,
  recordReplay,
  type GameObject,
  type Replay,
  type ReplayPlayer,
  type ReplayRecorder,
} from '@blacklight/core';
import { Button, uiOf, useScreen } from '@blacklight/ui';
import { defineComponent, h, onBeforeUnmount, ref } from 'vue';

const LENGTH = 10;

class Hero extends Graphics {
  static override hitbox = { type: 'box' as const, x: -28, y: -28, width: 56, height: 56 };
  static override behaviors = [behaviors.eightDirections({ speed: 520 })];
  override create() {
    this.draw.rect(-28, -28, 56, 56).fill(0xffffff);
  }

  override onCollide(other: GameObject) {
    if (other.is(Coin)) (this.scene as Example).collect(other as Coin);
  }
}

class Coin extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 18 };
  override create() {
    this.draw.circle(0, 0, 18).fill(0xe6b800);
  }
}

/** 1, 2, 4, then half speed. */
const faster = (player: ReplayPlayer) =>
  (player.speed = player.speed >= 4 ? 0.5 : player.speed * 2);

/** Pause, speed, two seconds back, the moments marked while recording. */
const Controls = defineComponent({
  props: { player: { type: Object as () => ReplayPlayer, required: true } },
  setup({ player }) {
    const screen = useScreen({ onBack: () => true });
    const shown = ref({ time: 0, paused: false, speed: 1 });
    const read = () => {
      const { time, paused, speed } = player;
      shown.value = { time, paused, speed };
    };
    const timer = setInterval(read, 50);
    onBeforeUnmount(() => clearInterval(timer));
    const button = (label: string, act: () => unknown, autofocus = false) =>
      h(
        Button,
        { key: label, variant: 'secondary', autofocus, onClick: () => void act() },
        () => label,
      );
    const bar = (left: number, width: string, color: string) =>
      h('div', {
        style: `position:absolute;top:0;bottom:0;left:${left * 100}%;width:${width};background:${color}`,
      });
    return () => {
      const { time, paused, speed } = shown.value;
      return h('div', { style: 'position:absolute;inset:auto 60px 40px;color:#fff' }, [
        h('div', { style: 'position:relative;height:20px;background:#333;margin-bottom:24px' }, [
          bar(0, `${(time / player.duration) * 100}%`, '#fff'),
          ...player.marks.map((mark) => bar(mark.step / player.steps, '6px', '#e6b800')),
        ]),
        h('div', { style: 'display:flex;gap:20px;align-items:center;font-size:32px' }, [
          button('Play / pause', () => (paused ? player.resume() : player.pause()), true),
          button('-2 s', () => player.seek(player.time - 2)),
          button('Speed', () => faster(player)),
          button('New run', () => screen.close()),
          h('span', `${time.toFixed(1)} s, x${speed}`),
        ]),
      ]);
    };
  },
});

export default class Example extends Scene {
  private replay!: ReplayRecorder;
  private info!: Text;
  private coins = 0;
  private over = false;

  override create() {
    // First: a replay starts from the beginning of the scene.
    this.replay = recordReplay(this);
    this.spawn(Graphics).draw.rect(0, 0, this.width, this.height).fill(0x181818);
    this.spawn(Hero, { x: this.width / 2, y: 320 });
    for (let i = 0; i < 12; i++) this.spawn(Coin, this.place());
    this.info = this.spawn(Text, {
      layer: 'hud',
      x: this.width / 2,
      y: 44,
      text: '',
      style: { fill: 0xededed, fontFamily: 'system-ui, sans-serif', fontSize: 32 },
    });
  }

  collect(coin: Coin) {
    coin.destroy();
    this.coins++;
    this.replay.mark('coin');
    this.spawn(Coin, this.place());
  }

  override update() {
    const left = LENGTH - this.steps / this.game.config.tickRate!;
    this.info.text = this.replay.playing
      ? `REPLAY · ${this.coins} coins`
      : `${Math.max(0, left).toFixed(1)} s · ${this.coins} coins`;
    if (left > 0 || this.over || this.replay.playing) return;
    this.over = true;
    void watch(this, this.replay.finish());
  }

  private place() {
    return { x: this.random.int(60, this.width - 60), y: this.random.int(100, 520) };
  }
}

/** The controls are a global screen: the scene starts again when a replay jumps back far. */
async function watch(scene: Scene, replay: Replay) {
  const { game } = scene;
  const player = await playReplay(game, replay);
  await uiOf(game).global.open(Controls, { player }).result;
  player.stop();
  await game.goto('main');
}
