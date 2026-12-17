// @blacklight-deterministic
import { DMath, type Point, type Rect } from '@blacklight/core';

/** Part of a shape under water. */
export interface Submerged {
  /** Area in px². */
  area: number;
  /** Center of that area, where buoyancy pushes. */
  x: number;
  /** Center of that area, where buoyancy pushes. */
  y: number;
}

const CIRCLE_SIDES = 24;
// A regular polygon is smaller than its circle; this radius factor gives both the same area.
const CIRCLE_SCALE = DMath.sqrt(
  (2 * DMath.PI) / (CIRCLE_SIDES * DMath.sin((2 * DMath.PI) / CIRCLE_SIDES)),
);

/** A circle as a polygon of the same area. */
export function circlePolygon(x: number, y: number, radius: number): Point[] {
  return Array.from({ length: CIRCLE_SIDES }, (_, i) => {
    const angle = (2 * DMath.PI * i) / CIRCLE_SIDES;
    return {
      x: x + DMath.cos(angle) * radius * CIRCLE_SCALE,
      y: y + DMath.sin(angle) * radius * CIRCLE_SCALE,
    };
  });
}

/** Keeps the part of a convex polygon where `side` is positive or zero. */
function clip(points: Point[], side: (p: Point) => number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    const a = side(p);
    const b = side(q);
    if (a >= 0) out.push(p);
    if (a >= 0 !== b >= 0) {
      const t = a / (a - b);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

/**
 * Area and center of the part of a convex polygon inside `rect` and under the surface, a straight
 * line through (`x0`, `y0`) and (`x1`, `y1`) with `x0 < x1`. `undefined` when the shape is dry.
 */
export function submergedPart(
  points: Point[],
  rect: Rect,
  surface: { x0: number; y0: number; x1: number; y1: number },
): Submerged | undefined {
  const slope = (surface.y1 - surface.y0) / (surface.x1 - surface.x0);
  let part = clip(points, (p) => p.y - (surface.y0 + (p.x - surface.x0) * slope));
  part = clip(part, (p) => p.x - rect.x);
  part = clip(part, (p) => rect.x + rect.width - p.x);
  part = clip(part, (p) => rect.y + rect.height - p.y);
  if (part.length < 3) return undefined;
  // Relative to the first corner, so large scene coordinates do not cost precision.
  const o = part[0]!;
  let twice = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 1; i < part.length - 1; i++) {
    const ax = part[i]!.x - o.x;
    const ay = part[i]!.y - o.y;
    const bx = part[i + 1]!.x - o.x;
    const by = part[i + 1]!.y - o.y;
    const cross = ax * by - ay * bx;
    twice += cross;
    cx += (ax + bx) * cross;
    cy += (ay + by) * cross;
  }
  if (DMath.abs(twice) < 1e-6) return undefined;
  return { area: DMath.abs(twice) / 2, x: o.x + cx / (3 * twice), y: o.y + cy / (3 * twice) };
}
