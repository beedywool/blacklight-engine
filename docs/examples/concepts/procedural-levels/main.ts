// Every level comes from vault.procgen.json and a seed. Keys have the color of their gate, and are
// always on your side of it. Arrows move, Enter makes the next level: so do the stairs.
import { Graphics, Scene, Text, behaviors, loadTilemap, type GameObject } from '@blacklight/core';
import { generateLevel, type LevelRecipe } from '@blacklight/procgen';
import vault from './vault.procgen.json';

const COLORS = [0xffd60a, 0x64d2ff, 0xff9f0a];

class Hero extends Graphics {
  static override objectName = 'Hero';
  static override hitbox = { type: 'circle' as const, radius: 10 };
  static override behaviors = [behaviors.eightDirections({ speed: 220 })];
  readonly keys = new Set<number>();

  override create() {
    this.draw.circle(0, 0, 10).fill(0xffffff);
  }
}

class Key extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 10 };
  lock = 1;

  override create() {
    this.draw.circle(0, 0, 7).stroke({ color: COLORS[this.lock - 1], width: 4 });
  }

  override onCollide(other: GameObject) {
    if (!(other instanceof Hero)) return;
    other.keys.add(this.lock);
    this.destroy();
  }
}

class Gate extends Graphics {
  static override collision = { solid: true };
  lock = 1;

  override create() {
    this.draw.rect(-16, -16, 32, 32).fill(COLORS[this.lock - 1]);
  }

  override onCollide(other: GameObject) {
    if (other instanceof Hero && other.keys.has(this.lock)) this.destroy();
  }
}

class Coin extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 8 };

  override create() {
    this.draw.circle(0, 0, 4).fill(0xffffff);
    this.alpha = 0.6;
  }

  override onCollide(other: GameObject) {
    if (other instanceof Hero) this.destroy();
  }
}

class Stairs extends Graphics {
  static override hitbox = { type: 'box' as const, width: 24, height: 24 };

  override create() {
    for (let step = 0; step < 4; step++) this.draw.rect(-12, -12 + step * 7, 24, 4).fill(0xffffff);
  }

  override onCollide(other: GameObject) {
    if (other instanceof Hero) (this.scene as Example).next();
  }
}

export default class Example extends Scene<{ seed?: number }> {
  static override assets = ['@assets/fen-tiles.png'];
  private seed = 1;

  next() {
    void this.goto('main', { seed: this.seed + 1 });
  }

  override create({ seed = 1 }: { seed?: number } = {}) {
    this.seed = seed;
    const { map, rooms } = generateLevel(vault as LevelRecipe, { seed });
    const loaded = loadTilemap(this, map, {
      on: {
        // The classes of this page are not in an objects/ folder, so the map cannot find them.
        Hero: ({ placement }) => this.spawn(Hero, placement),
        Stairs: ({ placement }) => this.spawn(Stairs, placement),
        Key: ({ placement, properties }) => this.spawn(Key, { ...placement, ...properties }),
        Gate: ({ placement, properties, width = 32, height = 32 }) =>
          this.spawn(Gate, {
            ...placement,
            ...properties,
            hitbox: { type: 'box', width, height },
          }),
        Coin: ({ placement }) => this.spawn(Coin, placement),
      },
    });
    this.camera.follow(this.find(Hero)!);
    this.camera.bounds = loaded.area;
    this.spawn(Text, {
      layer: 'hud',
      x: 12,
      y: 12,
      text: `Seed ${seed} · ${rooms.length} rooms`,
      style: { fill: 0xffffff, fontSize: 18 },
    });
  }

  override update() {
    if (this.input.pressed('next')) this.next();
  }
}

export const config = { input: { actions: { next: ['Enter', 'Pad:A'] } } };
