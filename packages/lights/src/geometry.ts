// Shadow geometry: edges of hitboxes and tiles, visibility polygons, line-of-sight tests. Plain
// arithmetic on numbers (no Math.sin or atan2), so `Lighting.lightAt` gives the same result for
// every player of an online game.
import type { WorldShape } from '@blacklight/core';

/** A point. */
export interface LightPoint {
  /** Horizontal position. */
  x: number;
  /** Vertical position. */
  y: number;
}

/**
 * One edge of something that blocks light, from a to b. Edges run clockwise on screen around the
 * solid they belong to, so the outside is on their left.
 */
export interface Edge {
  /** Start. */
  ax: number;
  /** Start. */
  ay: number;
  /** End. */
  bx: number;
  /** End. */
  by: number;
}

/** Corners of a round hitbox: enough for the shadow to look round, few enough to stay cheap. */
const CIRCLE: readonly [number, number][] = (() => {
  // A 16-gon from halved angles: square roots give the same digits in every JavaScript engine.
  const c1 = Math.sqrt(0.5);
  const c2 = Math.sqrt((1 + c1) / 2);
  const s2 = Math.sqrt((1 - c1) / 2);
  const quarter: [number, number][] = [
    [1, 0],
    [c2, s2],
    [c1, c1],
    [s2, c2],
  ];
  return [
    ...quarter,
    ...quarter.map(([x, y]): [number, number] => [-y, x]),
    ...quarter.map(([x, y]): [number, number] => [-x, -y]),
    ...quarter.map(([x, y]): [number, number] => [y, -x]),
  ];
})();

/** Corners of a hitbox, clockwise on screen. Pixel hitboxes count as their rectangle. */
export function shapeCorners(shape: WorldShape): LightPoint[] {
  if (shape.kind === 'circle')
    return CIRCLE.map(([x, y]) => ({
      x: shape.x + x * shape.radius,
      y: shape.y + y * shape.radius,
    }));
  if (shape.kind === 'polygon') {
    let area = 0;
    const { points } = shape;
    points.forEach((p, i) => {
      const q = points[(i + 1) % points.length]!;
      area += p.x * q.y - q.x * p.y;
    });
    return area >= 0 ? points : [...points].reverse();
  }
  const { x, y, width, height } = shape.rect;
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

/** Edges between consecutive corners. */
export function cornerEdges(corners: readonly LightPoint[]): Edge[] {
  return corners.map((a, i) => {
    const b = corners[(i + 1) % corners.length]!;
    return { ax: a.x, ay: a.y, bx: b.x, by: b.y };
  });
}

/** `true` when the point is inside (or on) the convex outline. */
export function insideCorners(corners: readonly LightPoint[], x: number, y: number): boolean {
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % corners.length]!;
    if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false;
  }
  return corners.length > 0;
}

/** 1 when (x, y) sees the outside of the edge, -1 when it sees the inside, 0 edge-on. */
export function edgeSide(edge: Edge, x: number, y: number): -1 | 0 | 1 {
  const cross = (x - edge.ax) * (edge.by - edge.ay) - (y - edge.ay) * (edge.bx - edge.ax);
  return cross > 1e-6 ? 1 : cross < -1e-6 ? -1 : 0;
}

/** Corner positions are compared on a 1/64 pixel grid. */
const key = (x: number, y: number) => `${Math.round(x * 64)},${Math.round(y * 64)}`;

/**
 * Outline of a group of touching solids: edges shared by two of them disappear and edges in line
 * become one, so a floor of 200 tiles costs four edges instead of 800. Works for rectangles,
 * isometric diamonds and slopes alike, as neighbors share their corners.
 *
 * @param solids - Clockwise corners of each solid.
 * @param keep - Which solids' edges to return; the others only hide shared edges.
 */
export function mergeEdges(
  solids: readonly (readonly LightPoint[])[],
  keep: (index: number) => boolean = () => true,
): Edge[] {
  const present = new Set<string>();
  const all: { edge: Edge; from: string; to: string; kept: boolean }[] = [];
  solids.forEach((corners, index) => {
    const kept = keep(index);
    for (const edge of cornerEdges(corners)) {
      const from = key(edge.ax, edge.ay);
      const to = key(edge.bx, edge.by);
      if (from === to) continue;
      present.add(`${from}>${to}`);
      all.push({ edge, from, to, kept });
    }
  });
  const starts = new Map<string, { edge: Edge; to: string; used: boolean }[]>();
  const ends = new Map<string, { edge: Edge; from: string; used: boolean }[]>();
  const outline: { edge: Edge; from: string; to: string; used: boolean }[] = [];
  const seen = new Set<string>();
  for (const { edge, from, to, kept } of all) {
    const id = `${from}>${to}`;
    if (!kept || present.has(`${to}>${from}`) || seen.has(id)) continue;
    seen.add(id);
    const item = { edge, from, to, used: false };
    outline.push(item);
    (starts.get(from) ?? starts.set(from, []).get(from)!).push(item);
    (ends.get(to) ?? ends.set(to, []).get(to)!).push(item);
  }
  const inLine = (a: Edge, b: Edge) => {
    const ux = a.bx - a.ax;
    const uy = a.by - a.ay;
    const vx = b.bx - b.ax;
    const vy = b.by - b.ay;
    const cross = ux * vy - uy * vx;
    const dot = ux * vx + uy * vy;
    return dot > 0 && cross * cross <= 1e-6 * dot * dot;
  };
  const out: Edge[] = [];
  for (const item of outline) {
    if (item.used) continue;
    item.used = true;
    const merged = { ...item.edge };
    for (let at = item.to; ;) {
      const next = starts.get(at)?.find((n) => !n.used && inLine(item.edge, n.edge));
      if (!next) break;
      next.used = true;
      merged.bx = next.edge.bx;
      merged.by = next.edge.by;
      at = next.to;
    }
    for (let at = item.from; ;) {
      const before = ends.get(at)?.find((n) => !n.used && inLine(item.edge, n.edge));
      if (!before) break;
      before.used = true;
      merged.ax = before.edge.ax;
      merged.ay = before.edge.ay;
      at = before.from;
    }
    out.push(merged);
  }
  return out;
}

/** Distance from (x, y) to the closest point of the edge. */
export function edgeDistance(edge: Edge, x: number, y: number): number {
  const dx = edge.bx - edge.ax;
  const dy = edge.by - edge.ay;
  const length = dx * dx + dy * dy;
  const t =
    length === 0 ? 0 : Math.min(1, Math.max(0, ((x - edge.ax) * dx + (y - edge.ay) * dy) / length));
  const px = edge.ax + dx * t - x;
  const py = edge.ay + dy * t - y;
  return Math.sqrt(px * px + py * py);
}

/** `true` when an edge crosses the segment between the two points. */
export function blocksSight(
  edges: Iterable<Edge>,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): boolean {
  const dx = toX - fromX;
  const dy = toY - fromY;
  for (const e of edges) {
    const ex = e.bx - e.ax;
    const ey = e.by - e.ay;
    const d = dx * ey - dy * ex;
    if (d === 0) continue;
    const t = ((e.ax - fromX) * ey - (e.ay - fromY) * ex) / d;
    const u = ((e.ax - fromX) * dy - (e.ay - fromY) * dx) / d;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) return true;
  }
  return false;
}

/** Order around the origin without atan2: grows with the angle, from 0 to 4. */
function turn(x: number, y: number): number {
  const p = x / (Math.abs(x) + Math.abs(y) || 1);
  return y >= 0 ? 1 - p : 3 + p;
}

/** Distance along the ray (dx, dy) from the origin to the line of an edge. */
function reach(e: Edge, dx: number, dy: number): number {
  const ex = e.bx - e.ax;
  const ey = e.by - e.ay;
  const d = dx * ey - dy * ex;
  if (Math.abs(d) < 1e-12) return Infinity;
  return (e.ax * ey - e.ay * ex) / d;
}

/**
 * The area seen from a point: everything within `radius` (a square of that half size) that no
 * edge hides, as a polygon to draw as a fan around the point. Corners are relative to the point.
 *
 * Sweeps once around the point with the list of edges under the ray, so the cost grows with the
 * number of edges times how many overlap, not with its square.
 *
 * @example
 * ```ts
 * const wall = { ax: 50, ay: -20, bx: 50, by: 20 };
 * visibilityPolygon([wall], 0, 0, 100); // the square, with the area behind the wall cut out
 * ```
 */
export function visibilityPolygon(
  edges: Iterable<Edge>,
  x: number,
  y: number,
  radius: number,
): LightPoint[] {
  const r = radius;
  const list: { edge: Edge; from: number; to: number }[] = [];
  const add = (ax: number, ay: number, bx: number, by: number) => {
    // Counter-clockwise around the origin in `turn` order; edges seen end-on hide nothing.
    const cross = ax * by - ay * bx;
    if (Math.abs(cross) < 1e-9) return;
    const edge = cross > 0 ? { ax, ay, bx, by } : { ax: bx, ay: by, bx: ax, by: ay };
    list.push({ edge, from: turn(edge.ax, edge.ay), to: turn(edge.bx, edge.by) });
  };
  add(-r, -r, r, -r);
  add(r, -r, r, r);
  add(r, r, -r, r);
  add(-r, r, -r, -r);
  for (const e of edges) {
    const clipped = clipEdge(e.ax - x, e.ay - y, e.bx - x, e.by - y, r);
    if (clipped) add(...clipped);
  }
  const events = new Map<number, LightPoint>();
  for (const { edge, from, to } of list) {
    events.set(from, { x: edge.ax, y: edge.ay });
    events.set(to, { x: edge.bx, y: edge.by });
  }
  const angles = [...events.keys()].sort((a, b) => a - b);
  const starts = [...list].sort((a, b) => a.from - b.from);
  // Edges under the ray just before the first angle: those that wrap around 0.
  const active = new Set(list.filter((e) => e.from > e.to));
  let next = 0;
  const out: LightPoint[] = [];
  const push = (px: number, py: number) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - px) < 1e-6 && Math.abs(last.y - py) < 1e-6) return;
    out.push({ x: px, y: py });
  };
  for (let i = 0; i < angles.length; i++) {
    const angle = angles[i]!;
    for (const item of active) if (item.to === angle) active.delete(item);
    while (next < starts.length && starts[next]!.from <= angle) active.add(starts[next++]!);
    const a = events.get(angle)!;
    const b = events.get(angles[(i + 1) % angles.length]!)!;
    // Nearest edge through the wedge from a to b, tested in its middle: at the corners themselves
    // edges that meet there are equally near.
    const la = Math.sqrt(a.x * a.x + a.y * a.y) || 1;
    const lb = Math.sqrt(b.x * b.x + b.y * b.y) || 1;
    const at = (t: number): [number, number] => [
      (a.x / la) * (1 - t) + (b.x / lb) * t,
      (a.y / la) * (1 - t) + (b.y / lb) * t,
    ];
    const nearest = (t: number) => {
      const [dx, dy] = at(t);
      let best: Edge | undefined;
      let distance = Infinity;
      for (const { edge } of active) {
        const d = reach(edge, dx, dy);
        if (d > 0 && d < distance) {
          distance = d;
          best = edge;
        }
      }
      return best;
    };
    const first = nearest(0.001);
    const last = nearest(0.999);
    const hit = (edge: Edge | undefined, t: number) => {
      if (!edge) return;
      const [dx, dy] = at(t);
      const d = reach(edge, dx, dy);
      push(dx * d, dy * d);
    };
    hit(first, 0);
    if (first && last && first !== last) {
      // Two overlapping solids cross inside the wedge: the outline changes where they meet.
      const ex = first.bx - first.ax;
      const ey = first.by - first.ay;
      const fx = last.bx - last.ax;
      const fy = last.by - last.ay;
      const d = ex * fy - ey * fx;
      if (d !== 0) {
        const t = ((last.ax - first.ax) * fy - (last.ay - first.ay) * fx) / d;
        push(first.ax + ex * t, first.ay + ey * t);
      }
    }
    hit(last, 1);
  }
  return out;
}

/** The part of an edge inside the square of half size `r` around the origin. */
function clipEdge(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  r: number,
): [number, number, number, number] | undefined {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  for (const [p, q] of [
    [-dx, ax + r],
    [dx, r - ax],
    [-dy, ay + r],
    [dy, r - ay],
  ] as const) {
    if (p === 0) {
      if (q < 0) return undefined;
    } else if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
  }
  if (t0 >= t1) return undefined;
  return [ax + dx * t0, ay + dy * t0, ax + dx * t1, ay + dy * t1];
}

/** `true` when a circle touches a rectangle. */
export function circleTouchesRect(
  x: number,
  y: number,
  radius: number,
  rect: { x: number; y: number; width: number; height: number },
): boolean {
  const dx = x - Math.min(Math.max(x, rect.x), rect.x + rect.width);
  const dy = y - Math.min(Math.max(y, rect.y), rect.y + rect.height);
  return dx * dx + dy * dy < radius * radius;
}
