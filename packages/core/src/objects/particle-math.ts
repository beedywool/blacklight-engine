// Where a particle is born and what it looks like at each moment, without the renderer: the editor
// of the VS Code extension runs the same code as the game.
import { DEG, lerp } from '../math';
import type { Random } from '../random';
import type { ColorPoint, CurvePoint, EmitterOptions } from './particles';

/** A number drawn in a range. */
export function between(
  value: number | [number, number] | undefined,
  fallback: [number, number],
  random: Random,
): number {
  const [min, max] =
    value === undefined ? fallback : typeof value === 'number' ? [value, value] : value;
  return random.float(min, max);
}

/** Place and speed of a new particle. The order of the random draws is part of replays. */
export function birth(
  o: EmitterOptions,
  random: Random,
): { x: number; y: number; vx: number; vy: number } {
  const angle = between(o.angle, [0, 360], random) * DEG;
  const speed = between(o.speed, [60, 120], random);
  let x = 0;
  let y = 0;
  if (typeof o.area === 'number') {
    const a = random.float(0, Math.PI * 2);
    const r = Math.sqrt(random.next()) * o.area;
    x = Math.cos(a) * r;
    y = Math.sin(a) * r;
  } else if (o.area) {
    x = random.float(-o.area.width / 2, o.area.width / 2);
    y = random.float(-o.area.height / 2, o.area.height / 2);
  }
  return { x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed };
}

/** Size, opacity and tint at a moment of the life, from 0 to 1. */
export function lookAt(
  o: EmitterOptions,
  t: number,
): { scale: number; alpha: number; tint: number | undefined } {
  const { tint, scaleCurve, alphaCurve, colors } = o;
  const [s0, s1] = o.scale ?? [1, 1];
  const [a0, a1] = o.alpha ?? [1, 0];
  return {
    scale: scaleCurve?.length ? curveAt(scaleCurve, t) : lerp(s0, s1, t),
    alpha: alphaCurve?.length ? curveAt(alphaCurve, t) : lerp(a0, a1, t),
    tint: colors?.length
      ? colorAt(colors, t)
      : typeof tint === 'object'
        ? mixColor(tint[0], tint[1], t)
        : tint,
  };
}

/** Index of the last point at or before `t`, `-1` before the first one. */
function pointBefore(points: readonly { at: number }[], t: number): number {
  let i = points.length - 1;
  while (i >= 0 && points[i]!.at > t) i--;
  return i;
}

function curveAt(points: readonly CurvePoint[], t: number): number {
  const i = pointBefore(points, t);
  const a = points[Math.max(0, i)]!;
  const b = points[i + 1];
  return i < 0 || !b ? a.value : lerp(a.value, b.value, (t - a.at) / (b.at - a.at));
}

export function colorAt(points: readonly ColorPoint[], t: number): number {
  const i = pointBefore(points, t);
  const a = points[Math.max(0, i)]!;
  const b = points[i + 1];
  if (i < 0 || !b) return colorOf(a.color);
  return mixColor(colorOf(a.color), colorOf(b.color), (t - a.at) / (b.at - a.at));
}

const parsed = new Map<string, number>();

/** A color as a number; `'#f50'` and `'#ff5500'` are read once. */
export function colorOf(color: number | string): number {
  if (typeof color === 'number') return color;
  let value = parsed.get(color);
  if (value === undefined) {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
    if (!hex)
      throw new Error(`"${color}" is not a particle color: write it as "#ff5500" or 0xff5500.`);
    value = parseInt(hex.length === 3 ? hex.replace(/./g, '$&$&') : hex, 16);
    parsed.set(color, value);
  }
  return value;
}

function mixColor(a: number, b: number, t: number): number {
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, t));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
  const bl = Math.round(lerp(a & 255, b & 255, t));
  return (r << 16) | (g << 8) | bl;
}
