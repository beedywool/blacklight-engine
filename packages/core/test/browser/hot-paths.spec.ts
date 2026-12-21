import { Graphics, Rectangle, type Container as PixiContainer } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';
import { GameObject } from '../../src/objects/game-object';
import { Scene } from '../../src/scene';
import { frames, scenes, startGame, until } from './helpers';

/** A red 20×20 square. */
class Square extends GameObject {
  override create(): void {
    this.addChild(new Graphics().rect(0, 0, 20, 20).fill(0xff0000));
  }
}

class Board extends Scene {
  static override layers = ['board', 'main'];
  static override cachedLayers = ['board'];
  square!: Square;
  override create(): void {
    this.square = this.spawn(Square, { x: 10, y: 10, layer: 'board' });
  }
}

/** The red channel of the canvas at a design point (the mount is 640×360 for 320×180: scale 2). */
function redAt(game: Awaited<ReturnType<typeof startGame>>, x: number, y: number): number {
  const renderer = game.app.renderer;
  const { width, height } = renderer.screen;
  const frame = new Rectangle(0, 0, width, height);
  const pixels = renderer.extract.pixels({ target: game.app.stage, frame });
  const scale = pixels.width / 320;
  const index = (Math.floor(y * scale) * pixels.width + Math.floor(x * scale)) * 4;
  return pixels.pixels[index] ?? 0;
}

describe('Game.warmUp', () => {
  it('draws the stage once off screen when a scene starts, and is safe to call again', async () => {
    const game = await startGame({ scenes: scenes({ main: Board }) });
    const render = vi.spyOn(game.app.renderer, 'render');
    game.warmUp();
    expect(render).toHaveBeenCalledTimes(1);
    expect((render.mock.calls[0]?.[0] as unknown as { container: PixiContainer }).container).toBe(
      game.app.stage,
    );
    game.warmUp();
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe('Scene.cachedLayers', () => {
  it('draws a cached layer from its texture and redraws it when an object moves', async () => {
    const game = await startGame({ scenes: scenes({ main: Board }) });
    const scene = game.scene as Board;
    const board = scene.layer('board');
    await until(() => board.isCachedAsTexture);
    await frames(1);
    expect(redAt(game, 15, 15)).toBeGreaterThan(200);
    const update = vi.spyOn(board, 'updateCacheTexture');
    await frames(3);
    expect(update).not.toHaveBeenCalled();
    // Teleported: drawn there at the next frame, whether or not a fixed step runs in between.
    scene.square.teleport(100, 10);
    await until(() => update.mock.calls.length > 0);
    await frames(1);
    expect(redAt(game, 15, 15)).toBeLessThan(50);
    expect(redAt(game, 105, 15)).toBeGreaterThan(200);
  });

  it('redraws when asked, after a change inside an object', async () => {
    const game = await startGame({ scenes: scenes({ main: Board }) });
    const scene = game.scene as Board;
    const board = scene.layer('board');
    await until(() => board.isCachedAsTexture);
    const update = vi.spyOn(board, 'updateCacheTexture');
    scene.refreshLayer('board');
    await until(() => update.mock.calls.length > 0);
    await frames(2);
    expect(update).toHaveBeenCalledTimes(1);
  });
});
