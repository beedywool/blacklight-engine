// PRO-01, PRO-04 (core half): the profiler names what takes time, warns about common mistakes, and
// leaves nothing behind.
import { BlurFilter } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { Behavior } from '../../src/behaviors/behavior';
import { CollisionWorld } from '../../src/collision/world';
import { installDebugChannel, startProfiler, type ProfileData } from '../../src/debug';
import type { Game } from '../../src/game';
import { Graphics } from '../../src/objects/basic';
import { GameObject } from '../../src/objects/game-object';
import { TilemapLayer } from '../../src/objects/tilemap';
import { Scene } from '../../src/scene';
import { frames, gridPng, scenes, startGame } from './helpers';

/** Works for about `ms`. */
function busy(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end);
}

class Think extends Behavior<object> {
  readonly name = 'think';
  override update() {
    busy(2);
  }
}

class Slow extends Graphics {
  static override objectName = 'Slow';
  static override objectPath = 'objects/slow';
  override create() {
    this.draw.rect(0, 0, 20, 20).fill(0xffffff);
    this.filters = [new BlurFilter({ strength: 2 })];
    this.addBehavior(new Think({}));
  }
  override update() {
    busy(4);
  }
  override onCollide() {
    busy(1);
  }
}

class Main extends Scene {
  override create() {
    this.spawn(Slow, { x: 50, y: 50 });
    this.spawn(Slow, { x: 60, y: 50 });
  }
  override update() {
    busy(1);
  }
}

const play = async (game: Game, count: number) => {
  await frames(count);
  return startProfiler(game).read();
};
const entry = (data: ProfileData, kind: string, name: string) => {
  const found = data.entries.find((e) => e.kind === kind && e.name === name);
  expect(
    found,
    `${kind} ${name} in ${data.entries.map((e) => `${e.kind} ${e.name}`)}`,
  ).toBeDefined();
  return found!;
};
const prototypes = [Scene, GameObject, CollisionWorld, TilemapLayer, Slow, Think];
const methods = () =>
  prototypes.map((type) =>
    Object.entries(Object.getOwnPropertyDescriptors(type.prototype)).map(([name, d]) => [
      name,
      d.value ?? d.get,
      d.enumerable,
    ]),
  );

describe('the profiler', () => {
  it('splits the time of a frame by scene, object, behavior, effect and render pass', async () => {
    const before = methods();
    const game = await startGame({ scenes: scenes({ main: Main }) });
    const { render } = game.app.renderer;
    const profiler = startProfiler(game);
    expect(startProfiler(game)).toBe(profiler);
    const data = await play(game, 30);
    expect(data.frames.length).toBeGreaterThan(20);

    const step = (id: number) => {
      // Own milliseconds per fixed step.
      let ms = 0;
      for (const frame of data.frames) ms += frame.times.find((t) => t[0] === id)?.[1] ?? 0;
      return ms / data.frames.reduce((sum, f) => sum + f.steps, 0);
    };
    const object = entry(data, 'object', 'Slow');
    expect(object).toMatchObject({ scene: 'main', source: 'objects/slow/slow.object.ts' });
    // Two objects of 4 ms each; their behaviors (2 ms each) are counted apart.
    expect(step(object.id)).toBeGreaterThanOrEqual(7.9);
    const behavior = entry(data, 'behavior', 'think');
    expect(step(behavior.id)).toBeGreaterThanOrEqual(3.9);
    const scene = entry(data, 'scene', 'main');
    expect(scene.source).toBe('scenes/main/main.scene.ts');
    expect(step(scene.id)).toBeGreaterThanOrEqual(0.9);
    expect(step(object.id)).toBeGreaterThan(step(behavior.id));
    expect(step(behavior.id)).toBeGreaterThan(step(scene.id));
    entry(data, 'effect', 'BlurFilter');
    entry(data, 'render', 'screen');
    for (const name of ['collisions', 'tweens', 'cameras', 'input', 'audio', 'display', 'other'])
      entry(data, 'engine', name);

    for (const frame of data.frames) {
      const sum = frame.times.reduce((total, [, ms]) => total + ms, 0);
      expect(frame.work).toBeCloseTo(sum, 6);
      // Own times only: nothing is counted twice, so they fit in the frame.
      expect(frame.work).toBeGreaterThan(0);
      expect(frame.objects).toBe(2);
      expect(frame.drawCalls).toBeGreaterThan(0);
    }
    expect(data.frames.map((f) => f.index)).toEqual(data.frames.map((_, i) => i));
    expect(profiler.summary()[0]).toMatchObject({ kind: 'object', name: 'Slow' });

    profiler.stop();
    expect(methods()).toEqual(before);
    expect(game.app.renderer.render).toBe(render);
    expect(Object.hasOwn(game.app.renderer, 'render')).toBe(false);
    const { length } = profiler.read().frames;
    await frames(5);
    expect(profiler.read().frames).toHaveLength(length);
  });

  it('keeps the last frames, and names the cameras of a split screen', async () => {
    const game = await startGame({
      scenes: scenes({
        main: class extends Scene {
          override create() {
            this.camera.viewport = { x: 0, y: 0, width: 0.5, height: 1 };
            this.addCamera({ x: 0.5, y: 0, width: 0.5, height: 1 });
          }
        },
      }),
    });
    const profiler = startProfiler(game, { capacity: 10 });
    await frames(30);
    const data = profiler.read(1);
    expect(data.frames.length).toBeLessThanOrEqual(13);
    expect(data.dropped).toBe(data.frames[0]!.index - 2);
    entry(data, 'render', 'camera 1');
    entry(data, 'render', 'camera 2');
    expect(profiler.read(data.frames.at(-1)!.index).frames.length).toBeLessThan(2);
    profiler.stop();
  });

  it('answers on the debug channel', async () => {
    const game = await startGame({ scenes: scenes({ main: Main }) });
    const { methods: channel } = installDebugChannel(game, { on: () => {}, send: () => {} });
    expect(() => channel['profile.read']!({})).toThrow('profile.start');
    expect(channel['profile.start']!({ capacity: 50 })).toMatchObject({
      running: true,
      step: 1000 / 60,
    });
    await frames(5);
    const data = channel['profile.read']!({ since: 1 }) as ProfileData;
    expect(data.frames[0]!.index).toBe(2);
    expect(JSON.parse(JSON.stringify(data))).toBeTruthy();
    expect(channel['profile.stop']!({})).toEqual({ running: false });
  });
});

describe('warnings of the profiler', () => {
  const codes = (data: ProfileData) => data.warnings.map((w) => w.code);

  it('names a tile map that changes in every frame, until it stops', async () => {
    let change = true;
    class Lava extends Scene {
      override create() {
        this.spawn(TilemapLayer, {
          map: {
            columns: 4,
            rows: 4,
            tiles: Array<number>(16).fill(1),
            tileset: { image: 'tiles', tileWidth: 8, tileHeight: 8 },
          },
        });
      }
      override update() {
        const layer = this.find(TilemapLayer)!;
        if (change) layer.setTile(0, 0, layer.getTile(0, 0) === 1 ? 2 : 1);
      }
    }
    const game = await startGame({
      scenes: scenes({ main: class extends Scene {}, lava: Lava }),
      assets: { files: { 'scenes/lava/assets/tiles.png': gridPng(4, 1, 8) } },
    });
    await game.goto('lava' as never);
    const profiler = startProfiler(game);
    const data = await play(game, 130);
    expect(codes(data)).toEqual(['tilemap-redrawn']);
    expect(data.warnings[0]).toMatchObject({ scene: 'lava', source: 'scenes/lava/lava.scene.ts' });
    expect(data.warnings[0]!.message).toContain('tile map');
    change = false;
    expect(codes(await play(game, 130))).toEqual([]);
    profiler.stop();
  });

  it('names a class whose objects are never destroyed, not one that comes and goes', async () => {
    class Bullet extends GameObject {
      static override objectName = 'Bullet';
      static override objectPath = 'objects/bullet';
    }
    class Spark extends GameObject {
      static override objectName = 'Spark';
      override create() {
        this.after(200, () => this.destroy());
      }
    }
    class Range extends Scene {
      override update() {
        if (this.steps % 5 === 0) {
          this.spawn(Bullet);
          this.spawn(Spark);
        }
      }
    }
    const game = await startGame({ scenes: scenes({ main: Range }) });
    const profiler = startProfiler(game);
    await new Promise((r) => setTimeout(r, 12_500));
    const { warnings } = profiler.read();
    expect(warnings.map((w) => w.code)).toEqual(['objects-never-destroyed']);
    expect(warnings[0]!.message).toContain('Bullet');
    expect(warnings[0]!.fix).toContain('this.destroy()');
    expect(warnings[0]!.source).toBe('objects/bullet/bullet.object.ts');
    profiler.stop();
  }, 30_000);

  it('names a scene with more lights in view than are drawn', async () => {
    const game = await startGame({ scenes: scenes({ main: Main }) });
    // What `@blacklight/lights` leaves on a scene; its own tests cover the numbers.
    const stats = { lights: 12, skipped: 8 };
    Object.assign(game.scene!, { [Symbol.for('blacklight.lighting')]: { level: 'low', stats } });
    const profiler = startProfiler(game);
    const data = await play(game, 70);
    expect(codes(data)).toEqual(['too-many-lights']);
    expect(data.warnings[0]!.message).toContain('20 lights in view and quality "low" draws 12');
    profiler.stop();
  });
});
