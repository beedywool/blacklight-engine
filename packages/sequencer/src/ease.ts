import type { SequenceEase } from './format';

// Only + − × ÷ and sqrt: the same bits on every JavaScript engine, so a sequence can run in an
// online game. This file and format.ts import nothing: the VS Code editor bundles them too.

/** Cubic bezier easing from (0, 0) to (1, 1), like CSS `cubic-bezier()`. */
function bezier(x1: number, y1: number, x2: number, y2: number, t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const at = (a: number, b: number, s: number) =>
    ((1 - 3 * b + 3 * a) * s + (3 * b - 6 * a)) * s * s + 3 * a * s;
  let low = 0;
  let high = 1;
  // x is monotonic for x1 and x2 in [0, 1]: halving always converges.
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (at(x1, x2, middle) < t) low = middle;
    else high = middle;
  }
  return at(y1, y2, (low + high) / 2);
}

/** 2 to the power of x, for x in [-10, 0]. */
function exp2(x: number): number {
  const y = (x * 0.6931471805599453) / 1024;
  let out = 1 + y * (1 + (y / 2) * (1 + (y / 3) * (1 + y / 4)));
  for (let i = 0; i < 10; i++) out *= out;
  return out;
}

const CURVES: Record<string, [number, number, number, number]> = {
  linear: [0, 0, 1, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
  backOut: [0.33, 1.53, 0.69, 0.99],
};

const mirror = (ease: (t: number) => number) => (t: number) =>
  t <= 0.5 ? ease(2 * t) / 2 : (2 - ease(2 * (1 - t))) / 2;
const backOut = (t: number) => bezier(0.33, 1.53, 0.69, 0.99, t);
const backIn = (t: number) => 1 - backOut(1 - t);
const circIn = (t: number) => 1 - Math.sqrt(1 - t * t);

/**
 * Value of an easing curve at `t` (0 to 1). The names and shapes are those of `tween()`; `'hold'`
 * stays at 0 until the next key. The result is the same on every machine.
 *
 * @example
 * ```ts
 * import { easeAt } from '@blacklight/sequencer';
 *
 * easeAt('easeOut', 0.5); // 0.68…
 * easeAt([0.2, 0, 0, 1], 0.5); // a cubic bezier, as in CSS
 * ```
 */
export function easeAt(ease: SequenceEase | undefined, t: number): number {
  if (ease === 'hold') return t >= 1 ? 1 : 0;
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (Array.isArray(ease)) return bezier(ease[0], ease[1], ease[2], ease[3], t);
  switch (ease) {
    case 'linear':
      return t;
    case 'backIn':
      return backIn(t);
    case 'backOut':
      return backOut(t);
    case 'backInOut':
      return mirror(backIn)(t);
    case 'circIn':
      return circIn(t);
    case 'circOut':
      return 1 - circIn(1 - t);
    case 'circInOut':
      return mirror(circIn)(t);
    case 'anticipate':
      return t < 0.5 ? backIn(2 * t) / 2 : (2 - exp2(-10 * (2 * t - 1))) / 2;
    default:
      return bezier(...CURVES[ease ?? 'easeInOut']!, t);
  }
}

/**
 * The bezier of a named easing, when it is one: what an editor shows as its starting curve.
 * @internal
 */
export function curveOf(
  ease: SequenceEase | undefined,
): [number, number, number, number] | undefined {
  return Array.isArray(ease) ? ease : CURVES[ease ?? 'easeInOut'];
}
