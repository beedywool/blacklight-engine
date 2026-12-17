// OPT-02: a frame with culling is the same picture as a frame without, pixel for pixel.
import {
  BlurFilter,
  Container as PixiContainer,
  Graphics as PixiGraphics,
  Rectangle,
  RenderTexture,
  type WebGLRenderer,
} from 'pixi.js';
import { describe, expect, it } from 'vitest';
import type { Game } from '../../src/game';
import { Container, Graphics } from '../../src/objects/basic';
import { GameObject } from '../../src/objects/game-object';
import { Particles } from '../../src/objects/particles';
import { TilemapLayer, type TilemapData } from '../../src/objects/tilemap';
import { Random } from '../../src/random';
import { Scene } from '../../src/scene';
import { gridPng, scenes, startGame } from './helpers';

class Box extends Graphics {
  override cullable = true;
  width2 = 20;
  color = 0xffffff;
  override create() {
    this.draw.rect(0, 0, this.width2, 12).fill(this.color);
  }
}

/** What is on the canvas, as RGBA bytes. */
function pixels(game: Game): Uint8Array {
  const { gl } = game.app.renderer as WebGLRenderer;
  game.app.render();
  const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
  const out = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
  return out;
}

const layered = {
  layers: ['back', 'main'],
  layerSort: { main: 'iso' as const },
  size: { width: 2000, height: 1500 },
};

/** Draws `frames` frames of the same scene with and without culling; `change` runs before each. */
async function compare(
  build: (scene: Scene<never>) => void,
  change: (scene: Scene<never>, frame: number) => void = () => {},
  frames = 6,
): Promise<{ culled: number; lit: number }> {
  const run = async (culling: boolean) => {
    class World extends Scene {
      static override layers = layered.layers;
      static override layerSort = layered.layerSort;
      static override size = layered.size;
      static override culling = culling;
    }
    const game = await startGame(
      {
        scenes: scenes({ main: World }),
        assets: { files: { 'assets/tiles@16x16.png': gridPng(4, 2, 16) } },
      },
      { seed: 'same' },
    );
    await game.assets.load(['assets/tiles@16x16.png']);
    game.pause();
    const scene = game.scene!;
    build(scene);
    const shots: Uint8Array[] = [];
    let culled = 0;
    for (let frame = 0; frame < frames; frame++) {
      change(scene, frame);
      game.step(1);
      shots.push(pixels(game));
      culled += scene.culled;
    }
    return { shots, culled };
  };
  const [on, off] = [await run(true), await run(false)];
  expect(off.culled).toBe(0);
  on.shots.forEach((shot, i) => {
    let different = 0;
    for (let at = 0; at < shot.length; at++) if (shot[at] !== off.shots[i]![at]) different++;
    expect(different, `bytes that differ in frame ${i}`).toBe(0);
  });
  const lit = off.shots.reduce(
    (sum, shot) => sum + shot.filter((v, i) => i % 4 < 3 && v).length,
    0,
  );
  expect(lit).toBeGreaterThan(0);
  return { culled: on.culled, lit };
}

/** Boxes all over the level: turned, scaled, flipped, skewed, with a pivot. */
function crowd(scene: Scene<never>, count = 300): Box[] {
  const random = new Random('crowd');
  return Array.from({ length: count }, () => {
    const box = scene.spawn(Box, {
      x: random.float(-100, 2100),
      y: random.float(-100, 1600),
      color: random.int(0x202020, 0xffffff),
      rotation: random.float(0, 6),
      scale: { x: random.float(-3, 3), y: random.float(0.2, 3) },
      width2: random.chance(0.1) ? 500 : 20,
      layer: random.pick(['back', 'main']),
      elevation: random.chance(0.2) ? 60 : 0,
    });
    if (random.chance(0.2)) box.skew.set(0.8, 0.3);
    if (random.chance(0.2)) box.pivot.set(40, -60);
    box.velocity.set(random.float(-900, 900), random.float(-900, 900));
    return box;
  });
}

const tiles = (data: Partial<TilemapData> = {}): TilemapData => {
  const random = new Random('tiles');
  const columns = data.columns ?? 100;
  const rows = data.rows ?? 80;
  return {
    columns,
    rows,
    tiles: Array.from({ length: columns * rows }, () => random.int(0, 8)),
    tileset: { image: 'tiles@16x16', tileWidth: 16, tileHeight: 16 },
    ...data,
  };
};

describe('culling', () => {
  it('draws the same picture while objects and the camera move, turn and zoom', async () => {
    const { culled } = await compare(
      (scene) => crowd(scene),
      (scene, frame) => {
        scene.camera.zoom = [1, 0.4, 3, 1, 1.7, 1][frame]!;
        scene.camera.rotation = frame * 0.5;
        scene.camera.centerOn(300 + frame * 250, 200 + frame * 200);
      },
    );
    expect(culled).toBeGreaterThan(500);
  });

  it('draws the same picture in a split screen', async () => {
    const { culled } = await compare(
      (scene) => {
        crowd(scene);
        scene.spawn(TilemapLayer, { map: tiles(), layer: 'back' });
        scene.camera.viewport = { x: 0, y: 0, width: 0.5, height: 1 };
        scene.addCamera({ x: 0.5, y: 0, width: 0.5, height: 1 }).zoom = 0.7;
      },
      (scene, frame) => {
        scene.camera.centerOn(200 + frame * 40, 300);
        scene.cameras[1]!.centerOn(1500 - frame * 100, 1000);
      },
    );
    expect(culled).toBeGreaterThan(500);
  });

  it('draws the same picture with moved and scaled layers (parallax)', async () => {
    const { culled } = await compare(
      (scene) => crowd(scene),
      (scene, frame) => {
        scene.camera.centerOn(800 + frame * 60, 700);
        const back = scene.layer('back');
        back.position.set(scene.camera.x * 0.6, scene.camera.y * 0.6);
        back.scale.set(0.5);
      },
    );
    expect(culled).toBeGreaterThan(500);
  });

  it('keeps children far from their parent, objects with filters, particles and Pixi children', async () => {
    const { culled } = await compare(
      (scene) => {
        const view = { x: 1000, y: 700 };
        scene.camera.centerOn(view.x, view.y);
        // The parent is off screen, its child is not.
        const parent = scene.spawn(Container, { cullable: true, x: 100, y: 100 });
        scene.spawn(Box, { x: 850, y: 600, color: 0xff0000, parent } as never);
        // A blur that reaches the screen from outside: the box itself is 40 px away.
        const glow = scene.spawn(Box, { x: view.x - 160 - 55, y: view.y, color: 0x00ff00 });
        glow.filters = [new BlurFilter({ strength: 40 })];
        // Particles from an emitter that is off screen, in a parent.
        const cart = scene.spawn(Container, { cullable: true, x: view.x - 400, y: view.y });
        const smoke = new Particles();
        smoke.options = { rate: 0, speed: 0.001, area: { width: 900, height: 50 }, lifetime: 9000 };
        scene.add(smoke, { parent: cart });
        smoke.burst(200);
        // Pixi objects the game adds by hand, deep in containers.
        const own = scene.spawn(GameObject, { cullable: true, x: view.x + 900, y: view.y });
        const deep = new PixiContainer({ x: -900, rotation: 0.4 });
        deep.addChild(new PixiGraphics().circle(0, 0, 20).fill(0x0000ff));
        own.addChild(new PixiContainer()).addChild(deep);
        // One that nothing keeps: it is off screen.
        scene.spawn(Box, { x: 1900, y: 100 });
      },
      () => {},
      3,
    );
    expect(culled).toBe(3);
  });

  it('draws the same picture of an orthogonal and of an isometric map with raised tiles', async () => {
    for (const map of [
      tiles(),
      tiles({
        projection: 'isometric',
        columns: 60,
        rows: 60,
        cellWidth: 32,
        cellHeight: 16,
        heights: Array.from({ length: 3600 }, (_, i) => (i * 7) % 40),
        tileset: { image: 'tiles@16x16', tileWidth: 16, tileHeight: 16, offsetX: 20, offsetY: -30 },
      }),
      tiles({ projection: 'staggered', columns: 60, rows: 90, cellWidth: 32, cellHeight: 16 }),
    ]) {
      let layer!: TilemapLayer;
      await compare(
        (scene) => {
          layer = scene.spawn(TilemapLayer, { map, layer: 'main', rotation: 0 });
          layer.scale.set(1.5);
        },
        (scene, frame) => {
          scene.camera.centerOn(layer.area.x + 200 + frame * 150, 200 + frame * 100);
          if (frame === 3) layer.setTile(20, 20, 5);
        },
      );
    }
  });

  it('counts what a layer filter reads outside the screen, and all of a cached layer', async () => {
    await compare(
      (scene) => {
        crowd(scene);
        scene.layer('back').filters = [new BlurFilter({ strength: 30 })];
      },
      (scene, frame) => scene.camera.centerOn(400 + frame * 200, 500),
    );
    const cached = await compare(
      (scene) => {
        for (const box of crowd(scene)) box.velocity.set(0, 0);
        scene.layer('back').cacheAsTexture(true);
        scene.layer('main').cacheAsTexture(true);
      },
      (scene, frame) => scene.camera.centerOn(400 + frame * 200, 500),
    );
    expect(cached.culled).toBe(0);
  });

  it('hides only objects that ask for it, lets them give its own area, and shows what a picture of the scene needs', async () => {
    class World extends Scene {
      static override size = layered.size;
    }
    const game = await startGame({ scenes: scenes({ main: World }) });
    game.pause();
    const scene = game.scene!;
    const far = { x: 1800, y: 1400 };
    const plain = scene.spawn(Box, far);
    const always = scene.spawn(Box, { ...far, cullable: false });
    const near = scene.spawn(Box, far);
    near.cullArea = new Rectangle(-2000, -2000, 3000, 3000);
    const empty = scene.spawn(GameObject, { ...far, cullable: true });
    game.step(1);
    game.app.render();
    expect([plain, always, near, empty].map((o) => o.culled)).toEqual([true, false, false, false]);
    expect(plain.visible).toBe(true);
    // The logic goes on: an object nobody sees keeps moving, and shows when it arrives.
    plain.velocity.set(-60 * 1700, -60 * 1300);
    game.step(1);
    game.app.render();
    expect([plain.x, plain.y, plain.culled]).toEqual([100, 100, false]);

    // A small map of the whole level, drawn by the game.
    plain.teleport(far.x, far.y);
    plain.velocity.set(0, 0);
    game.step(1);
    game.app.render();
    expect(plain.culled).toBe(true);
    const target = RenderTexture.create({ width: 200, height: 150 });
    scene.world.scale.set(0.1);
    scene.world.pivot.set(0, 0);
    scene.world.position.set(0, 0);
    game.app.renderer.render({ container: scene.world, target, clear: true });
    expect(plain.culled).toBe(false);
    target.destroy(true);
  });

  it('draws the chunks of a large map only when a camera comes near', async () => {
    class World extends Scene {
      static override size = { width: 8000, height: 8000 };
    }
    const game = await startGame({
      scenes: scenes({ main: World }),
      assets: { files: { 'assets/tiles@16x16.png': gridPng(4, 2, 16) } },
    });
    await game.assets.load(['assets/tiles@16x16.png']);
    game.pause();
    const scene = game.scene!;
    const layer = scene.spawn(TilemapLayer, { map: tiles({ columns: 500, rows: 500 }) });
    const { chunks, baked } = layer as unknown as {
      chunks: Map<number, unknown>;
      baked: Map<number, unknown>;
    };
    game.step(1);
    const first = baked.size;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(20);
    // Those that come next are drawn one per frame.
    game.step(1);
    game.step(0);
    expect(baked.size).toBe(first + 2);
    expect(chunks.size).toBe(baked.size);
    // Far away: the chunks near the start are hidden, not lost.
    scene.camera.centerOn(7000, 7000);
    game.step(1);
    game.app.render();
    const first00 = chunks.get(0) as { culled: boolean };
    expect(first00.culled).toBe(true);
    scene.camera.centerOn(100, 100);
    game.step(1);
    game.app.render();
    expect(first00.culled).toBe(false);
    // The whole map is there for the logic.
    expect(layer.getTile(499, 499)).toBe(layer.map!.tiles.at(-1));
  });
});
