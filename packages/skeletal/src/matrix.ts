import { DMath } from '@blacklight/core';

/** A 2D transform: `x' = a x + c y + x0`, `y' = b x + d y + y0`. Six numbers of a larger array. */
export type Matrix = Float64Array | number[];

const RAD = Math.PI / 180;

/** Writes the matrix of a transform at `o`. */
export function compose(
  m: Matrix,
  o: number,
  x: number,
  y: number,
  rotation: number,
  skew: number,
  scaleX: number,
  scaleY: number,
): void {
  const r = rotation * RAD;
  const cos = DMath.cos(r);
  const sin = DMath.sin(r);
  m[o] = cos * scaleX;
  m[o + 1] = sin * scaleX;
  if (skew === 0) {
    m[o + 2] = -sin * scaleY;
    m[o + 3] = cos * scaleY;
  } else {
    const s = (rotation + skew) * RAD;
    m[o + 2] = -DMath.sin(s) * scaleY;
    m[o + 3] = DMath.cos(s) * scaleY;
  }
  m[o + 4] = x;
  m[o + 5] = y;
}

/** `out = p · l`, each six numbers at its own place. `out` may be `l`. */
export function multiply(
  out: Matrix,
  oo: number,
  p: Matrix,
  po: number,
  l: Matrix,
  lo: number,
): void {
  const pa = p[po]!;
  const pb = p[po + 1]!;
  const pc = p[po + 2]!;
  const pd = p[po + 3]!;
  const la = l[lo]!;
  const lb = l[lo + 1]!;
  const lc = l[lo + 2]!;
  const ld = l[lo + 3]!;
  const lx = l[lo + 4]!;
  const ly = l[lo + 5]!;
  out[oo] = pa * la + pc * lb;
  out[oo + 1] = pb * la + pd * lb;
  out[oo + 2] = pa * lc + pc * ld;
  out[oo + 3] = pb * lc + pd * ld;
  out[oo + 4] = pa * lx + pc * ly + p[po + 4]!;
  out[oo + 5] = pb * lx + pd * ly + p[po + 5]!;
}

/** The inverse of a matrix; of one flattened to a line, the one of no transform. */
export function invert(m: Matrix, o = 0): number[] {
  const [a, b, c, d, x, y] = [m[o]!, m[o + 1]!, m[o + 2]!, m[o + 3]!, m[o + 4]!, m[o + 5]!];
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 1, 0, 0];
  return [d / det, -b / det, -c / det, a / det, (c * y - d * x) / det, (b * x - a * y) / det];
}

/** A point moved by a matrix. */
export const apply = (m: Matrix, o: number, x: number, y: number) => ({
  x: m[o]! * x + m[o + 2]! * y + m[o + 4]!,
  y: m[o + 1]! * x + m[o + 3]! * y + m[o + 5]!,
});

/** Direction of the x axis of a matrix, in degrees. */
export const angleOf = (m: Matrix, o: number): number => DMath.atan2(m[o + 1]!, m[o]!) / RAD;

/** The same angle between -180 and 180. */
export function shortest(degrees: number): number {
  const turn = degrees % 360;
  return turn > 180 ? turn - 360 : turn < -180 ? turn + 360 : turn;
}

/**
 * How far a key is towards the next one, for a share `t` of the time between them. The curve is
 * solved by halving, with a fixed number of steps: the same result on every machine.
 */
export function eased(ease: string | number[] | undefined, t: number): number {
  if (ease === undefined || ease === 'linear') return t;
  if (typeof ease === 'string') return 0; // 'hold'
  const [x1 = 0, y1 = 0, x2 = 1, y2 = 1] = ease;
  let low = 0;
  let high = 1;
  let s = t;
  for (let i = 0; i < 24; i++) {
    const x = cubic(x1, x2, s);
    if (x < t) low = s;
    else high = s;
    s = (low + high) / 2;
  }
  return cubic(y1, y2, s);
}

const cubic = (p1: number, p2: number, s: number) => {
  const r = 1 - s;
  return 3 * r * r * s * p1 + 3 * r * s * s * p2 + s * s * s;
};
