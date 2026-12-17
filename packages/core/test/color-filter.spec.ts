import { describe, expect, it } from 'vitest';
import {
  colorFilterMatrix,
  colorSimulationMatrix,
  type ColorDeficiency,
  type ColorMatrix,
} from '../src/color-filter';

type Rgb = [number, number, number];
const hex = (color: string) =>
  [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255) as Rgb;
const apply = (m: ColorMatrix, [r, g, b]: Rgb) =>
  [0, 3, 6].map((i) => Math.min(1, Math.max(0, m[i]! * r + m[i + 1]! * g + m[i + 2]! * b))) as Rgb;
const linear = (c: Rgb) =>
  c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
const gamma = (c: Rgb) =>
  c.map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)) as Rgb;

/** CIE L*a*b*: distances in it follow what the eye tells apart (about 2 is just visible). */
function lab(color: Rgb): Rgb {
  const [r, g, b] = linear(color);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const distance = (a: Rgb, b: Rgb) => {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
/** How different two colors look to a player with `deficiency`, through the correction filter. */
const seen = (deficiency: ColorDeficiency, a: string, b: string, strength: number) => {
  const look = (color: string) =>
    gamma(
      apply(
        colorSimulationMatrix(deficiency),
        linear(apply(colorFilterMatrix(deficiency, strength), hex(color))),
      ),
    );
  return distance(look(a), look(b));
};

/** Colors each deficiency confuses. */
const CONFUSED: Record<ColorDeficiency, [string, string][]> = {
  protanopia: [
    ['#e60012', '#2fbf4a'],
    ['#8a9a2b', '#c97b2d'],
    ['#d98ca8', '#9aa5b0'],
    ['#2d6cdf', '#7a5cdf'],
  ],
  deuteranopia: [
    ['#e60012', '#2fbf4a'],
    ['#8a9a2b', '#c97b2d'],
    ['#d98ca8', '#9aa5b0'],
    ['#2d6cdf', '#7a5cdf'],
  ],
  tritanopia: [
    ['#2d8fa0', '#2fa050'],
    ['#f2e27a', '#f2c4d8'],
    ['#8060a0', '#807840'],
    ['#ffd60a', '#ffc0d0'],
  ],
};

describe('color filters (CB-01)', () => {
  it.each(Object.entries(CONFUSED) as [ColorDeficiency, [string, string][]][])(
    '%s: confused colors get further apart for the player, more with more strength',
    (deficiency, pairs) => {
      for (const [a, b] of pairs) {
        const plain = seen(deficiency, a, b, 0);
        const full = seen(deficiency, a, b, 1);
        expect(full, `${a} ${b}`).toBeGreaterThan(plain * 1.4);
        expect(seen(deficiency, a, b, 0.5), `${a} ${b}`).toBeLessThan(full);
      }
    },
  );

  it('keeps grays gray at every strength, and changes nothing at strength 0', () => {
    for (const filter of ['protanopia', 'deuteranopia', 'tritanopia', 'grayscale'] as const) {
      for (const strength of [0.3, 1]) {
        for (const value of apply(colorFilterMatrix(filter, strength), [0.5, 0.5, 0.5]))
          expect(value).toBeCloseTo(0.5, 2);
      }
      expect(colorFilterMatrix(filter, 0)).toEqual(colorFilterMatrix('none'));
      expect(colorFilterMatrix(filter, 7)).toEqual(colorFilterMatrix(filter));
    }
  });

  it('simulates: red and green look close without red or green cones, not with all three', () => {
    const look = (d: ColorDeficiency, c: string) =>
      gamma(apply(colorSimulationMatrix(d), linear(hex(c))));
    const normal = distance(hex('#e60012'), hex('#2fbf4a'));
    expect(distance(look('deuteranopia', '#e60012'), look('deuteranopia', '#2fbf4a'))).toBeLessThan(
      normal / 5,
    );
    const gray = apply(colorSimulationMatrix('achromatopsia'), [0.2, 0.6, 0.1]);
    expect(gray[0]).toBeCloseTo(gray[2]);
  });
});
