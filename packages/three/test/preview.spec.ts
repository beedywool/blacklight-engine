import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Mesh, MeshBasicMaterial } from 'three';
import type { Game } from '@blacklight/core';
import { ModelPreview, unpremultiply } from '../src/preview';
import { readAtlas } from '../src/preview-readback';

/** A game with what a preview touches before it draws: its frame event and its text resolution. */
function fakeGame(): Game & { offs: number } {
  const game = {
    offs: 0,
    textResolution: 1,
    events: { on: () => () => game.offs++ },
  };
  return game as unknown as Game & { offs: number };
}

/** Tests run in Node: a stand-in for the canvas the preview would create. */
const canvas = () => ({ style: {} }) as HTMLCanvasElement;

/** A box two units tall, standing on the origin. */
function box(): Mesh {
  const mesh = new Mesh(new BoxGeometry(1, 2, 1), new MeshBasicMaterial());
  mesh.position.y = 1;
  return mesh;
}

/** Where the model's origin is drawn in the canvas, and its scale. */
function placement(preview: ModelPreview): { x: number; y: number; pixelsPerUnit: number } {
  const inside = preview as unknown as {
    display: { position: { x: number; y: number } };
    pixelsPerUnit: number;
  };
  const { x, y } = inside.display.position;
  return { x, y, pixelsPerUnit: inside.pixelsPerUnit };
}

describe('ModelPreview', () => {
  it('shows an object built by code, centered on its bounds', async () => {
    const object = box();
    const preview = new ModelPreview(fakeGame(), {
      object,
      width: 100,
      height: 200,
      canvas: canvas(),
    });
    await preview.ready;
    expect(preview.object3d.children[0]).toBe(object);
    // The bounding sphere (radius √6 / 2, center 1 unit up) fills 90 % of the height.
    const { x, y, pixelsPerUnit } = placement(preview);
    expect(pixelsPerUnit).toBeCloseTo(180 / Math.sqrt(6));
    expect(x).toBeCloseTo(50);
    expect(y).toBeCloseTo(100 + pixelsPerUnit);
    preview.destroy();
  });

  it('puts the given center at the middle of the canvas', async () => {
    const preview = new ModelPreview(fakeGame(), {
      object: box(),
      width: 100,
      height: 100,
      pixelsPerUnit: 40,
      center: { x: 0.5, y: 1.5 },
      canvas: canvas(),
    });
    await preview.ready;
    expect(placement(preview)).toEqual({ x: 50 - 20, y: 50 + 60, pixelsPerUnit: 40 });
    preview.destroy();
  });

  it('needs exactly one of a model file and an object', () => {
    expect(() => new ModelPreview(fakeGame(), { width: 10, height: 10, canvas: canvas() })).toThrow(
      /either `model`/,
    );
    expect(
      () =>
        new ModelPreview(fakeGame(), {
          model: 'hero',
          object: box(),
          width: 10,
          height: 10,
          canvas: canvas(),
        }),
    ).toThrow(/not both/);
  });

  it('draws a still once, then lets go of the frame event', async () => {
    const inside = ModelPreview.prototype as unknown as { draw(): void; copyToCanvas(): void };
    const draw = vi.spyOn(inside, 'draw').mockImplementation(() => {});
    const copy = vi.spyOn(inside, 'copyToCanvas').mockImplementation(() => {});
    try {
      const game = fakeGame();
      const target = canvas();
      const still = await ModelPreview.still(game, {
        object: box(),
        width: 10,
        height: 10,
        canvas: target,
      });
      expect(still).toBe(target);
      expect(draw).toHaveBeenCalledTimes(1);
      expect(copy).toHaveBeenCalledTimes(1);
      expect(game.offs).toBe(1);
    } finally {
      draw.mockRestore();
      copy.mockRestore();
    }
  });
});

describe('ModelPreview on a canvas that shows textures', () => {
  it('hands its drawn texture over instead of reading pixels back', async () => {
    const shown: unknown[] = [];
    const target = Object.assign(canvas(), {
      showTexture: (texture: unknown) => shown.push(texture),
    });
    const preview = new ModelPreview(fakeGame(), {
      object: box(),
      width: 10,
      height: 10,
      canvas: target,
    });
    await preview.ready;
    const inside = preview as unknown as { draw(): void; texture: unknown; copyToCanvas(): void };
    const drawn = { destroy: () => {} };
    const draw = vi.spyOn(inside, 'draw').mockImplementation(() => (inside.texture = drawn));
    const copy = vi.spyOn(inside, 'copyToCanvas');
    preview.render();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(copy).not.toHaveBeenCalled();
    expect(shown).toEqual([drawn]);
    preview.destroy();
  });
});

describe('unpremultiply', () => {
  it('divides the colors of half-clear pixels by their alpha and copies the others', () => {
    const source = new Uint8Array([10, 20, 30, 255, 0, 0, 0, 0, 64, 32, 0, 128]);
    const target = new Uint8ClampedArray(source.length);
    unpremultiply(source, target);
    expect([...target]).toEqual([10, 20, 30, 255, 0, 0, 0, 0, 128, 64, 0, 128]);
  });
});

describe('readAtlas', () => {
  /** Records the calls a read makes, with WebGL2's constant values. */
  function recorder() {
    const calls: unknown[][] = [];
    const gl = {
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      PACK_ROW_LENGTH: 0x0d02,
      readPixels: (...args: unknown[]) => calls.push(['read', ...args]),
      pixelStorei: (...args: unknown[]) => calls.push(['store', ...args]),
    };
    return { gl: gl as unknown as WebGL2RenderingContext, calls };
  }

  it('reads a narrow atlas in one call', () => {
    const { gl, calls } = recorder();
    readAtlas(gl, 256, 512);
    expect(calls).toEqual([['read', 0, 0, 256, 512, 0x1908, 0x1401, 0]]);
  });

  it('reads a wide atlas as strips into the full-width layout, then resets the row length', () => {
    const { gl, calls } = recorder();
    readAtlas(gl, 600, 300);
    expect(calls).toEqual([
      ['store', 0x0d02, 600],
      ['read', 0, 0, 256, 300, 0x1908, 0x1401, 0],
      ['read', 256, 0, 256, 300, 0x1908, 0x1401, 1024],
      ['read', 512, 0, 88, 300, 0x1908, 0x1401, 2048],
      ['store', 0x0d02, 0],
    ]);
  });

  it('draws live previews within the budget, those waiting longest first, catching up on time', async () => {
    let listener: ((e: { deltaMS: number }) => void) | undefined;
    const game = {
      textResolution: 1,
      platform: { lowMemory: true },
      events: {
        on: (_: string, f: typeof listener) => {
          listener = f;
          return () => (listener = undefined);
        },
      },
    } as unknown as Game;
    const previews = Array.from(
      { length: 8 },
      () => new ModelPreview(game, { object: box(), width: 10, height: 10, canvas: canvas() }),
    );
    await Promise.all(previews.map((p) => p.ready));
    const drawn = previews.map((p) =>
      vi.spyOn(p as unknown as { renderLive(): void }, 'renderLive').mockImplementation(() => {}),
    );
    const steps = previews.map((p) => vi.spyOn(p.animator!, 'step'));
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    for (let frame = 0; frame < 4; frame++) {
      listener!({ deltaMS: 50 });
      now += 50;
    }
    // Two a frame (lowMemory's budget): each of the eight drawn once in four frames.
    expect(drawn.map((d) => d.mock.calls.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    // The last two waited four frames: their animation is stepped by all of it at once.
    expect(steps[7]!.mock.calls.at(-1)![0]).toBeCloseTo(0.2);
    for (const p of previews) p.destroy();
    expect(listener).toBeUndefined();
    vi.restoreAllMocks();
  });
});
