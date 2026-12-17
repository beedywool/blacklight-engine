/** Red, green and blue, 0 to 1. */
export type Rgb = [number, number, number];

export function toRgb(color: number): Rgb {
  return [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];
}

export function toNumber([r, g, b]: Rgb): number {
  const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return (byte(r) << 16) | (byte(g) << 8) | byte(b);
}

export function mixColor(a: number, b: number, t: number): number {
  const from = toRgb(a);
  const to = toRgb(b);
  return toNumber([
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ]);
}
