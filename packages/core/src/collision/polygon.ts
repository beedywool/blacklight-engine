/** Corner of an outline as `[x, y]`. */
type Corner = [number, number];

function turn(a: Corner, b: Corner, c: Corner): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Splits an outline into convex parts (collision shapes are convex): itself, or triangles. */
export function convexParts(outline: readonly Corner[]): Corner[][] {
  let area = 0;
  outline.forEach(([x, y], i) => {
    const [nx, ny] = outline[(i + 1) % outline.length]!;
    area += x * ny - nx * y;
  });
  // Clockwise on screen, so every convex corner turns the same way.
  const points = area < 0 ? [...outline].reverse() : [...outline];
  const count = points.length;
  const convex = points.every(
    (p, i) => turn(p, points[(i + 1) % count]!, points[(i + 2) % count]!) >= 0,
  );
  if (convex || count <= 3) return [points];
  const parts: Corner[][] = [];
  while (points.length > 3) {
    const ear = points.findIndex((b, i) => {
      const a = points[(i + points.length - 1) % points.length]!;
      const c = points[(i + 1) % points.length]!;
      if (turn(a, b, c) <= 0) return false;
      return points.every(
        (p) =>
          p === a ||
          p === b ||
          p === c ||
          turn(a, b, p) < 0 ||
          turn(b, c, p) < 0 ||
          turn(c, a, p) < 0,
      );
    });
    // An outline that crosses itself has no ear left: what remains is kept as it is.
    if (ear < 0) break;
    const n = points.length;
    parts.push([points[(ear + n - 1) % n]!, points[ear]!, points[(ear + 1) % n]!]);
    points.splice(ear, 1);
  }
  parts.push(points);
  return parts;
}
