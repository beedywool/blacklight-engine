// A map of 400 x 400 tiles: only the parts near the camera are drawn. Arrows move; Space switches
// the quality by hand. The path is searched a few cells per step while the rest goes on.
import {
  Graphics,
  Particles,
  PathSearch,
  Scene,
  Text,
  TilemapLayer,
  behaviors,
} from '@blacklight/core';

const SIZE = 400;

class Ball extends Graphics {
  static override hitbox = { type: 'circle' as const, radius: 5 };
  static override behaviors = [behaviors.eightDirections({ speed: 260 })];
  // Not drawn when no camera shows it. Worth it for objects that redraw themselves.
  override cullable = true;

  override create() {
    this.draw.circle(0, 0, 5).fill(0xffffff);
  }
}

export default class Example extends Scene {
  static override assets = ['@assets/tiles.png'];
  static override size = { width: SIZE * 16, height: SIZE * 16 };
  private label!: Text;
  private ground!: TilemapLayer;
  private route!: Graphics;
  private search?: PathSearch;

  override create() {
    const tiles = Array.from({ length: SIZE * SIZE }, () => (this.random.chance(0.15) ? 2 : 0));
    this.ground = this.spawn(TilemapLayer, {
      map: {
        tileset: { image: '@assets/tiles.png', tileWidth: 16, tileHeight: 16, solid: [2] },
        columns: SIZE,
        rows: SIZE,
        tiles,
      },
    });
    this.route = this.spawn(Graphics);
    for (let i = 0; i < 9; i++) this.ground.setTile(10 + (i % 3), 10 + Math.floor(i / 3), 0);
    const ball = this.spawn(Ball, { x: 184, y: 184 });
    const smoke = this.spawn(Particles, { x: 184, y: 184 });
    smoke.configure({
      rate: 80,
      speed: [20, 60],
      lifetime: [600, 1200],
      tint: [0xffd60a, 0xe60012],
    });
    this.camera.follow(ball, { lerp: 1 });
    this.label = this.spawn(Text, {
      layer: 'hud',
      x: 6,
      y: 4,
      style: { fontSize: 10, fill: 0xffffff },
    });
    this.label.anchor.set(0);
    this.restart();
  }

  private restart() {
    const free = (column: number, row: number) => {
      while (this.ground.isSolid(column, row)) column++;
      return { column, row };
    };
    this.search = new PathSearch(
      free(12, 12),
      free(60, 50),
      (column, row) => column < 0 || row < 0 || this.ground.isSolid(column, row),
    );
    this.route.draw.clear();
  }

  override update() {
    const { search, game } = this;
    // 20 cells per step: a long search never makes a frame late.
    if (search && !search.done && search.step(20) && search.path) {
      for (const { column, row } of search.path)
        this.route.draw.rect(column * 16 + 6, row * 16 + 6, 4, 4).fill(0xffd60a);
      this.after(2000, () => this.restart());
    }
    if (this.input.pressed('jump')) game.quality.level = (game.quality.level + 1) % 4;
    this.label.text = `Quality ${game.quality.level}   cells searched ${search?.explored ?? 0}`;
  }
}

export const config = {
  resolution: { width: 320, height: 180, mode: 'letterbox' as const },
};
