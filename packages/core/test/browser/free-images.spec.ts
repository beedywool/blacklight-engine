// OPT-03: images go with the last scene that needs them, and only then.
import { Cache, type TextureSource, type WebGLRenderer } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import type { Game } from '../../src/game';
import { AnimatedSprite, Sprite } from '../../src/objects/sprite';
import { Scene } from '../../src/scene';
import { hotReplaceScene } from '../../src/debug/hot';
import { gridPng, scenes, startGame } from './helpers';

const IMAGES = {
  'assets/shared.png': gridPng(2, 1, 8),
  'assets/common.png': gridPng(3, 1, 8),
  'scenes/one/assets/own.png': gridPng(4, 1, 8),
  'scenes/two/assets/own.png': gridPng(5, 1, 8),
  'scenes/one/objects/crab/crab@8x8.png': gridPng(6, 1, 8),
};

class Crab extends AnimatedSprite {}
class One extends Scene {
  static override assets = ['@assets/shared.png'];
}
class Two extends Scene {
  static override assets = ['@assets/shared.png'];
}
class Empty extends Scene {}

const start = (
  extra: Record<string, unknown> = {},
  all = { main: Empty, one: One, two: Two },
  config: { freeImages?: boolean } = { freeImages: true },
) =>
  startGame(
    {
      scenes: scenes(all),
      assets: { files: IMAGES },
      objects: {
        global: {},
        scenes: {
          one: {
            Crab: {
              path: 'scenes/one/objects/crab',
              load: () => Promise.resolve({ default: Crab as never }),
            },
          },
        },
      },
      ...extra,
    },
    config,
  );

const loaded = (game: Game) => Object.keys(IMAGES).filter((path) => game.assets.isLoaded(path));
/** Whether the picture is on the graphics card. */
const onCard = (game: Game, source: TextureSource) =>
  (game.app.renderer as WebGLRenderer).texture.managedTextures.includes(source as never);

const OWN = 'scenes/one/assets/own.png';
const SHARED = 'assets/shared.png';
const CRAB = 'scenes/one/objects/crab/crab@8x8.png';

describe('images of a scene that ended, by default', () => {
  it('leave the graphics card only, and come back when they are drawn', async () => {
    const game = await start({}, undefined, {});
    await game.goto('one' as never);
    const own = game.assets.texture(OWN).source;
    const shared = game.assets.texture(SHARED).source;
    game.scene!.spawn(Sprite).setTexture('/scenes/one/assets/own.png');
    game.scene!.spawn(Sprite).setTexture('@assets/shared.png');
    game.app.render();

    // A scene that never listed the image, as games written before 1.10 may do.
    await game.goto('two' as never);
    expect(onCard(game, own)).toBe(false);
    expect(onCard(game, shared)).toBe(true);
    expect(game.assets.texture(OWN).source).toBe(own);
    const sprite = game.scene!.spawn(Sprite);
    sprite.view.texture = game.assets.texture(OWN);
    const crab = game.scene!.spawn(Crab);
    expect(crab.view.texture.source).toBe(game.assets.texture(CRAB).source);
    game.app.render();
    expect(onCard(game, own)).toBe(true);
  });
});

describe('images of a scene that ended, with freeImages', () => {
  it('are freed, in memory and on the graphics card, unless the next scene needs them', async () => {
    const game = await start();
    await game.goto('one' as never);
    expect(loaded(game)).toEqual([SHARED, OWN, CRAB]);
    const own = game.assets.texture(OWN).source;
    const shared = game.assets.texture(SHARED).source;
    game.scene!.spawn(Sprite).setTexture('/scenes/one/assets/own.png');
    game.scene!.spawn(Sprite).setTexture('@assets/shared.png');
    game.app.render();
    expect(onCard(game, own)).toBe(true);

    await game.goto('two' as never);
    expect(loaded(game)).toEqual([SHARED, 'scenes/two/assets/own.png']);
    expect(onCard(game, own)).toBe(false);
    expect(Cache.has(IMAGES[OWN])).toBe(false);
    expect(game.assets.texture(SHARED).source).toBe(shared);
    expect(() => game.assets.texture(OWN)).toThrow('freed when scene "one" ended');

    // And back: the image, the animations and what is drawn are there again.
    await game.goto('one' as never);
    const crab = game.scene!.spawn('Crab' as never) as unknown as Crab;
    expect(crab.view.texture.source).toBe(game.assets.texture(CRAB).source);
    expect(crab.view.texture.source.destroyed).toBe(false);
    game.app.render();
    expect(onCard(game, crab.view.texture.source)).toBe(true);
    await game.goto('main' as never);
    expect(loaded(game)).toEqual([]);
  });

  it('stay for an overlay, a hosted scene, a preload and an explicit load', async () => {
    const game = await start();
    await game.goto('one' as never);
    const overlay = await game.overlay('one' as never);
    const hosted = await overlay.hostScene('one' as never, { x: 0, y: 0, width: 9, height: 9 });
    await game.preload('two' as never);
    await game.assets.load(['assets/common.png']);
    overlay.closeHosted(hosted);
    expect(loaded(game)).toContain(OWN);
    game.closeOverlay();
    expect(loaded(game)).toContain(OWN);

    await game.goto('main' as never);
    const two = [SHARED, 'assets/common.png', 'scenes/two/assets/own.png'];
    expect(loaded(game)).toEqual(two);
    await game.goto('two' as never);
    expect(loaded(game)).toEqual(two);
    await game.goto('main' as never);
    expect(loaded(game)).toEqual(['assets/common.png']);
  });

  it('stay when the scene is restarted, hot reloaded or keeps its assets', async () => {
    class Kept extends Scene {
      static override assets = ['@assets/common.png'];
      static override keepAssets = true;
    }
    const game = await start({}, { main: Empty, one: One, two: Two, kept: Kept } as never);
    await game.goto('one' as never);
    const source = game.assets.texture(OWN).source;
    await game.goto('one' as never);
    expect(game.assets.texture(OWN).source).toBe(source);
    class Next extends One {}
    expect(await hotReplaceScene(game, 'one', Next as never)).toBe('replaced');
    expect(game.assets.texture(OWN).source).toBe(source);
    await game.goto('kept' as never);
    expect(loaded(game)).toEqual(['assets/common.png']);
    await game.goto('main' as never);
    expect(loaded(game)).toEqual(['assets/common.png']);
  });

  it('share an atlas until its last image goes', async () => {
    const atlas = { url: gridPng(8, 1, 8) };
    const frame = (x: number) => ({ ...atlas, frame: [x, 0, 8, 8] as never });
    const game = await start({
      assets: { files: IMAGES, atlases: { [OWN]: frame(0), [SHARED]: frame(8) } },
    });
    await game.goto('one' as never);
    const { source } = game.assets.texture(SHARED);
    expect(game.assets.texture(OWN).source).toBe(source);
    await game.goto('two' as never);
    expect(game.assets.isLoaded(OWN)).toBe(false);
    expect(Cache.has(atlas.url)).toBe(true);
    expect(game.assets.texture(SHARED).source).toBe(source);
    await game.goto('main' as never);
    expect(Cache.has(atlas.url)).toBe(false);
  });

  it('keeps drawing a sprite that outlives its scene', async () => {
    const game = await start();
    await game.goto('one' as never);
    const sprite = new Sprite();
    sprite.view.texture = game.assets.texture(OWN);
    game.app.stage.addChild(sprite.view);
    game.app.render();
    await game.goto('main' as never);
    game.app.render();
    expect(onCard(game, sprite.view.texture.source)).toBe(true);
    expect(sprite.view.texture.source.destroyed).toBe(false);
  });

  it('are freed when a scene fails to start', async () => {
    class Broken extends One {
      static override layerSort = { nowhere: 'y' as const };
    }
    const game = await start({}, { main: Empty, one: Broken, two: Two } as never);
    await expect(game.goto('one' as never)).rejects.toThrow('nowhere');
    expect(loaded(game)).toEqual([]);
  });
});
