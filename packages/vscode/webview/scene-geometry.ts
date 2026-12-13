// Geometry of the scene editor: the view (pan and zoom), object boxes with their angle and scale,
// hit tests, handles and snapping. No DOM: the unit tests run it as is.
import type { Placement } from '../src/core/layout';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the canvas shows: world point `(x, y)` at the top-left corner, `zoom` screen px per world px. */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 32;

export const toScreen = (view: View, p: Point): Point => ({
  x: (p.x - view.x) * view.zoom,
  y: (p.y - view.y) * view.zoom,
});

export const toWorld = (view: View, p: Point): Point => ({
  x: p.x / view.zoom + view.x,
  y: p.y / view.zoom + view.y,
});

/** Zooms by `factor` keeping the world point under `screen` in place. */
export function zoomAt(view: View, screen: Point, factor: number): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));
  const anchor = toWorld(view, screen);
  return { zoom, x: anchor.x - screen.x / zoom, y: anchor.y - screen.y / zoom };
}

/** The view that shows `rect` whole and centered in a `width × height` canvas, with a margin. */
export function fitView(rect: Rect, width: number, height: number, margin = 24): View {
  const zoom = Math.min(
    MAX_ZOOM,
    Math.max(
      MIN_ZOOM,
      Math.min(
        (width - margin * 2) / Math.max(1, rect.width),
        (height - margin * 2) / Math.max(1, rect.height),
      ),
    ),
  );
  return {
    zoom,
    x: rect.x + rect.width / 2 - width / 2 / zoom,
    y: rect.y + rect.height / 2 - height / 2 / zoom,
  };
}

export function scaleOf(p: Placement): Point {
  if (typeof p.scale === 'number') return { x: p.scale, y: p.scale };
  return { x: p.scale?.x ?? 1, y: p.scale?.y ?? 1 };
}

/** A placement's scale as the layout writes it: a number when both axes match. */
export function scaleValue(x: number, y: number): Placement['scale'] {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return round(x) === round(y) ? round(x) : { x: round(x), y: round(y) };
}

const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** World position of a point of the object's local space (bounds space, before angle and scale). */
export function localToWorld(p: Placement, local: Point): Point {
  const s = scaleOf(p);
  const a = rad(p.angle ?? 0);
  const x = local.x * s.x;
  const y = local.y * s.y;
  return {
    x: p.x + x * Math.cos(a) - y * Math.sin(a),
    y: p.y + x * Math.sin(a) + y * Math.cos(a),
  };
}

export function worldToLocal(p: Placement, world: Point): Point {
  const s = scaleOf(p);
  const a = rad(-(p.angle ?? 0));
  const dx = world.x - p.x;
  const dy = world.y - p.y;
  return {
    x: (dx * Math.cos(a) - dy * Math.sin(a)) / (s.x || 1),
    y: (dx * Math.sin(a) + dy * Math.cos(a)) / (s.y || 1),
  };
}

/** The four corners of an object's box in the world, clockwise from top-left. */
export function corners(p: Placement, bounds: Rect): Point[] {
  return [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height },
  ].map((c) => localToWorld(p, c));
}

/** Axis-aligned world box around objects. */
export function aabb(points: Point[]): Rect {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Whether a world point is on the object, `slack` world px around its box included. */
export function hits(p: Placement, bounds: Rect, world: Point, slack = 0): boolean {
  const local = worldToLocal(p, world);
  const s = scaleOf(p);
  const sx = slack / Math.abs(s.x || 1);
  const sy = slack / Math.abs(s.y || 1);
  return (
    local.x >= bounds.x - sx &&
    local.x <= bounds.x + bounds.width + sx &&
    local.y >= bounds.y - sy &&
    local.y <= bounds.y + bounds.height + sy
  );
}

export function intersects(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  );
}

/** Rectangle between two points, whatever their order. */
export function rectFrom(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export function snap(value: number, step: number): number {
  return step > 1 ? Math.round(value / step) * step : Math.round(value * 100) / 100;
}

/** Handles of one selected object: 4 corners scale both axes, 4 edges one, `rotate` above. */
export type HandleName = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';

/** Handle positions in the object's local space; `rotate` sits `lift` world px above the top edge. */
export function handles(bounds: Rect, lift: number): Record<HandleName, Point> {
  const { x, y, width: w, height: h } = bounds;
  return {
    nw: { x, y },
    n: { x: x + w / 2, y },
    ne: { x: x + w, y },
    e: { x: x + w, y: y + h / 2 },
    se: { x: x + w, y: y + h },
    s: { x: x + w / 2, y: y + h },
    sw: { x, y: y + h },
    w: { x, y: y + h / 2 },
    rotate: { x: x + w / 2, y: y - lift },
  };
}

/**
 * New scale when a handle is dragged to `world`: the object's origin stays put (layout objects
 * scale around their origin, as the game does). Corners keep the proportions.
 */
export function scaleFromHandle(
  p: Placement,
  bounds: Rect,
  handle: Exclude<HandleName, 'rotate'>,
  world: Point,
): Point {
  const start = handles(bounds, 0)[handle];
  const s = scaleOf(p);
  // The pointer in the object's unscaled, unrotated space.
  const a = rad(-(p.angle ?? 0));
  const dx = world.x - p.x;
  const dy = world.y - p.y;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  // Edges: the scale that puts the dragged edge under the pointer, keeping a flip's sign.
  const ratio = (to: number, from: number, current: number) =>
    Math.abs(from) < 1e-6 ? current : Math.sign(current || 1) * Math.max(0.01, Math.abs(to / from));
  if (handle.length === 2) {
    // Corners keep the proportions: one factor along the diagonal of the scaled box.
    const cx = start.x * s.x;
    const cy = start.y * s.y;
    const length = cx * cx + cy * cy;
    const f =
      length < 1e-9
        ? 1
        : Math.max(
            0.01 / Math.max(Math.abs(s.x), Math.abs(s.y), 0.01),
            (lx * cx + ly * cy) / length,
          );
    return { x: s.x * f, y: s.y * f };
  }
  const x = handle === 'e' || handle === 'w' ? ratio(lx, start.x, s.x) : s.x;
  const y = handle === 'n' || handle === 's' ? ratio(ly, start.y, s.y) : s.y;
  return { x, y };
}

/** Angle in degrees from the object's origin to `world`, the rotate handle being straight up. */
export function angleTo(p: Placement, world: Point, step = 0): number {
  const degrees = (Math.atan2(world.y - p.y, world.x - p.x) * 180) / Math.PI + 90;
  const snapped = step > 0 ? Math.round(degrees / step) * step : Math.round(degrees * 10) / 10;
  return ((((snapped + 180) % 360) + 360) % 360) - 180;
}

/** Grid lines to draw: every `step` world px, doubled until lines are at least `min` screen px apart. */
export function gridStep(step: number, zoom: number, min = 8): number {
  let s = Math.max(1, step);
  while (s * zoom < min) s *= 2;
  return s;
}
