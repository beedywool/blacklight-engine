// Geometry of the objects of a map: where they snap, their outline, what is under the pointer,
// and how handles and corners change them. Positions are px from the corner of the map.
import type { TileGrid } from './engine';
import type { MapObject } from './tilemap';

export interface Point {
  x: number;
  y: number;
}

/** What positions snap to: the cells, half cells, or whole pixels. */
export type MapSnap = 'cell' | 'half' | 'off';

const nearest = (point: Point, to: Point[]): Point => {
  let best = to[0]!;
  let distance = Infinity;
  for (const p of to) {
    const d = (p.x - point.x) ** 2 + (p.y - point.y) ** 2;
    if (d < distance) [best, distance] = [p, d];
  }
  return best;
};

/**
 * A position moved to the grid, in every projection: `center` for what stands in a cell, `corner`
 * for the corners of an area.
 */
export function snapPoint(
  grid: TileGrid,
  point: Point,
  snap: MapSnap,
  to: 'center' | 'corner',
): Point {
  if (snap === 'off') return { x: Math.round(point.x), y: Math.round(point.y) };
  const { column, row } = grid.cellAt(point.x, point.y);
  const center = grid.center(column, row);
  if (snap === 'cell' && to === 'center') return center;
  const corners = grid.outline(column, row);
  if (snap === 'cell') return nearest(point, corners);
  const middles = corners.map((p, i) => {
    const next = corners[(i + 1) % 4]!;
    return { x: (p.x + next.x) / 2, y: (p.y + next.y) / 2 };
  });
  return nearest(point, [center, ...corners, ...middles]);
}

/**
 * The object that covers an area dragged from one point to another: a rectangle, on a
 * staggered map the box around the cells, and on an isometric one the polygon of the cells between them.
 */
export function areaBetween(
  grid: TileGrid,
  from: Point,
  to: Point,
  snap: MapSnap,
): Pick<MapObject, 'x' | 'y' | 'shape' | 'width' | 'height' | 'points'> | undefined {
  if (grid.projection === 'isometric' && snap !== 'off') {
    const a = grid.cellAt(from.x, from.y);
    const b = grid.cellAt(to.x, to.y);
    const left = Math.min(a.column, b.column);
    const right = Math.max(a.column, b.column);
    const top = Math.min(a.row, b.row);
    const bottom = Math.max(a.row, b.row);
    const corners = [
      grid.outline(left, top)[0]!,
      grid.outline(right, top)[1]!,
      grid.outline(right, bottom)[2]!,
      grid.outline(left, bottom)[3]!,
    ];
    return polygonOf(corners, 'polygon');
  }
  if (grid.projection === 'staggered' && snap === 'cell') {
    // The box around the diamonds: their corners alone would cut through the cells.
    const ends = [from, to].flatMap((p) => {
      const { column, row } = grid.cellAt(p.x, p.y);
      return grid.outline(column, row);
    });
    const x = Math.min(...ends.map((p) => p.x));
    const y = Math.min(...ends.map((p) => p.y));
    return {
      shape: 'rectangle',
      x,
      y,
      width: Math.max(...ends.map((p) => p.x)) - x,
      height: Math.max(...ends.map((p) => p.y)) - y,
    };
  }
  const a = snapPoint(grid, from, snap, 'corner');
  const b = snapPoint(grid, to, snap, 'corner');
  const width = Math.abs(a.x - b.x);
  const height = Math.abs(a.y - b.y);
  if (width < 1 || height < 1) return undefined;
  return { shape: 'rectangle', x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width, height };
}

/** Corners on the map as an object at the first of them. */
export function polygonOf(
  corners: Point[],
  shape: 'polygon' | 'polyline',
): Required<Pick<MapObject, 'x' | 'y' | 'shape' | 'points'>> {
  const { x, y } = corners[0]!;
  return { shape, x, y, points: corners.map((p) => [p.x - x, p.y - y]) };
}

export const shapeOf = (object: MapObject) =>
  object.shape ?? (object.tile ? ('tile' as const) : ('point' as const));

/** The outline of an object on the map, turned by its angle; one point for a point. */
export function objectOutline(object: MapObject): Point[] {
  const { x, y, width = 0, height = 0 } = object;
  const shape = shapeOf(object);
  let points: Point[];
  if (shape === 'point') return [{ x, y }];
  if (shape === 'polygon' || shape === 'polyline')
    points = (object.points ?? []).map(([px, py]) => ({ x: x + px, y: y + py }));
  else if (shape === 'ellipse')
    points = Array.from({ length: 32 }, (_, i) => {
      const a = (i / 32) * Math.PI * 2;
      return {
        x: x + width / 2 + (Math.cos(a) * width) / 2,
        y: y + height / 2 + (Math.sin(a) * height) / 2,
      };
    });
  else
    points = [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ];
  const angle = ((object.angle ?? 0) * Math.PI) / 180;
  if (!angle || points.length === 0) return points;
  // Around the center of its box, as the game turns it.
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return points.map((p) => ({
    x: cx + (p.x - cx) * Math.cos(angle) - (p.y - cy) * Math.sin(angle),
    y: cy + (p.x - cx) * Math.sin(angle) + (p.y - cy) * Math.cos(angle),
  }));
}

/** Distance from a point to a segment. */
function toSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** The side of an outline within `slack` px of a point: the index of its first corner, or -1. */
export function sideAt(outline: Point[], closed: boolean, point: Point, slack: number): number {
  let best = -1;
  let distance = slack;
  for (let i = 0; i < outline.length - (closed ? 0 : 1); i++) {
    const d = toSegment(point, outline[i]!, outline[(i + 1) % outline.length]!);
    if (d <= distance) [best, distance] = [i, d];
  }
  return best;
}

/** Whether an object is under a point, `slack` px around it included. */
export function hitsObject(object: MapObject, point: Point, slack: number): boolean {
  const outline = objectOutline(object);
  if (outline.length === 0) return false;
  if (outline.length === 1)
    return Math.hypot(point.x - outline[0]!.x, point.y - outline[0]!.y) <= slack * 2;
  const closed = shapeOf(object) !== 'polyline';
  if (sideAt(outline, closed, point, slack) >= 0) return true;
  if (!closed) return false;
  let inside = false;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  });
  return inside;
}

/** Handles of a selected object: its corners; a turned one is resized with its fields. */
export function objectHandles(object: MapObject): Point[] {
  const shape = shapeOf(object);
  if (shape === 'point' || object.angle) return [];
  if (shape === 'polygon' || shape === 'polyline') return objectOutline(object);
  const { x, y, width = 0, height = 0 } = object;
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

/** The change that puts handle `index` at a point; the opposite corner of a box stays. */
export function dragHandle(object: MapObject, index: number, to: Point): Partial<MapObject> {
  const { x, y, width = 0, height = 0, points } = object;
  if (points) {
    const moved = points.map((p, i): [number, number] => (i === index ? [to.x - x, to.y - y] : p));
    // The object stays at its first corner.
    const [dx, dy] = moved[0]!;
    return { x: x + dx, y: y + dy, points: moved.map(([px, py]) => [px - dx, py - dy]) };
  }
  const fixed = { x: index === 0 || index === 3 ? x + width : x, y: index < 2 ? y + height : y };
  return {
    x: Math.min(fixed.x, to.x),
    y: Math.min(fixed.y, to.y),
    width: Math.max(1, Math.abs(to.x - fixed.x)),
    height: Math.max(1, Math.abs(to.y - fixed.y)),
  };
}

/** A polygon or polyline with a corner added after `side`, or with corner `remove` left out. */
export function changeCorners(
  object: MapObject,
  change: { after: number; at: Point } | { remove: number },
): Partial<MapObject> | undefined {
  const points = [...(object.points ?? [])];
  if ('after' in change)
    points.splice(change.after + 1, 0, [change.at.x - object.x, change.at.y - object.y]);
  else {
    if (points.length <= (shapeOf(object) === 'polygon' ? 3 : 2)) return undefined;
    points.splice(change.remove, 1);
  }
  const [dx, dy] = points[0]!;
  return {
    x: object.x + dx,
    y: object.y + dy,
    points: points.map(([px, py]) => [px - dx, py - dy]),
  };
}
