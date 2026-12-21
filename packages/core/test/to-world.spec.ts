// toWorld's axis-aligned fast paths (pixel masks, unturned boxes) give exactly the numbers of the
// general corner-by-corner placement they replaced: collisions, checksums and replays depend on it.
import { describe, expect, it } from 'vitest';
import { applyTransform, toWorld, type Transform } from '../src/collision/shapes';
import { Random } from '../src/random';

/** The general placement, as toWorld did it for every box and pixel mask before. */
function cornerBounds(t: Transform, x: number, y: number, width: number, height: number) {
  const corners = [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ].map(([px, py]) => applyTransform(t, px!, py!));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of corners) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function pixelBounds(t: Transform, x: number, y: number, width: number, height: number) {
  const a = applyTransform({ ...t, rotation: 0 }, x, y);
  const b = applyTransform({ ...t, rotation: 0 }, x + width, y + height);
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

describe('toWorld fast paths', () => {
  it('match the general placement bit for bit, mirrored, scaled, fractional and at -0', () => {
    const random = new Random(11);
    const value = () =>
      random.pick([
        0,
        -0,
        1,
        -1,
        0.5,
        1 / 3,
        random.next() * 2000 - 1000,
        Math.round(random.next() * 64),
      ]);
    const scale = () => random.pick([1, -1, 2, -2, 0.75, -0.5, 1.0000001, 0, -0]);
    const mask = { width: 4, height: 4, data: new Uint8Array(16) };
    for (let i = 0; i < 20000; i++) {
      const t: Transform = {
        x: value(),
        y: value(),
        rotation: random.pick([0, -0]),
        scaleX: scale(),
        scaleY: scale(),
      };
      const [x, y, width, height] = [value(), value(), Math.abs(value()), Math.abs(value())];
      const box = toWorld({ type: 'box', x, y, width, height }, t);
      expect(box).toEqual({ kind: 'box', rect: cornerBounds(t, x, y, width, height) });
      const pixel = toWorld({ type: 'pixel', rect: { x, y, width, height }, mask }, t);
      expect(pixel.kind === 'pixel' && pixel.rect).toEqual(pixelBounds(t, x, y, width, height));
      // toEqual treats 0 and -0 as different: the signs of zero match too.
      const boxRect = box.kind === 'box' ? box.rect : undefined;
      expect(Object.is(boxRect?.x, cornerBounds(t, x, y, width, height).x)).toBe(true);
    }
  });

  it('leave turned boxes to the general case', () => {
    const shape = toWorld(
      { type: 'box', width: 10, height: 10 },
      { x: 0, y: 0, rotation: 0.5, scaleX: 1, scaleY: 1 },
    );
    expect(shape.kind).toBe('polygon');
  });
});
