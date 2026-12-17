import { describe, expect, it } from 'vitest';
import {
  blocksSight,
  circleTouchesRect,
  cornerEdges,
  edgeDistance,
  edgeSide,
  insideCorners,
  mergeEdges,
  shapeCorners,
  visibilityPolygon,
  type Edge,
  type LightPoint,
} from '../src/geometry';

const box = (x: number, y: number, width: number, height = width): LightPoint[] =>
  shapeCorners({ kind: 'box', rect: { x, y, width, height } });

function area(points: LightPoint[]): number {
  let sum = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]!;
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2;
}

/** Even-odd test: the polygon need not be convex. */
function contains(points: LightPoint[], x: number, y: number): boolean {
  let inside = false;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  });
  return inside;
}

describe('hitboxes as outlines', () => {
  it('go clockwise whatever the order of the points', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0, y: 10 },
      { x: 10, y: 10 },
    ];
    expect(shapeCorners({ kind: 'polygon', points })).toEqual([...points].reverse());
  });

  it('turn a circle into 16 corners on it', () => {
    const corners = shapeCorners({ kind: 'circle', x: 5, y: 5, radius: 10 });
    expect(corners).toHaveLength(16);
    for (const p of corners) expect(Math.hypot(p.x - 5, p.y - 5)).toBeCloseTo(10, 9);
    expect(area(corners)).toBeGreaterThan(300);
    expect(insideCorners(corners, 5, 5)).toBe(true);
    expect(insideCorners(corners, 15.1, 5)).toBe(false);
  });

  it('tell which side of an edge a point is on', () => {
    const [top, right] = cornerEdges(box(0, 0, 10));
    expect(edgeSide(top!, 5, -5)).toBe(1);
    expect(edgeSide(top!, 5, 5)).toBe(-1);
    expect(edgeSide(top!, 50, 0)).toBe(0);
    expect(edgeSide(right!, 20, 5)).toBe(1);
    expect(edgeDistance(right!, 14, 13)).toBeCloseTo(5, 9);
  });
});

describe('merging solid tiles', () => {
  it('makes a row of tiles four edges', () => {
    const tiles = Array.from({ length: 200 }, (_, i) => box(i * 16, 0, 16));
    const edges = mergeEdges(tiles);
    expect(edges).toHaveLength(4);
    expect(edges).toContainEqual({ ax: 0, ay: 0, bx: 3200, by: 0 });
    expect(edges).toContainEqual({ ax: 3200, ay: 16, bx: 0, by: 16 });
  });

  it('keeps the hole of a ring', () => {
    const tiles: LightPoint[][] = [];
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 3; x++) if (x !== 1 || y !== 1) tiles.push(box(x * 10, y * 10, 10));
    const edges = mergeEdges(tiles);
    expect(edges).toHaveLength(8);
    // Seen from the hole, its four sides face the light; the outer ones do not.
    expect(edges.filter((e) => edgeSide(e, 15, 15) === 1)).toHaveLength(4);
  });

  it('does not join tiles that only touch at a corner', () => {
    expect(mergeEdges([box(0, 0, 10), box(10, 10, 10)])).toHaveLength(8);
  });

  it('joins slopes and isometric diamonds with their neighbors', () => {
    const slope = shapeCorners({
      kind: 'polygon',
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 0 },
        { x: 20, y: 10 },
      ],
    });
    // Slope up to a block: the side they share is gone, the floor is one edge.
    const ramp = mergeEdges([slope, box(20, 0, 10)]);
    expect(ramp).toHaveLength(4);

    const diamond = (column: number, row: number) => {
      const x = (column - row) * 16;
      const y = (column + row) * 8;
      return [
        { x, y: y - 8 },
        { x: x + 16, y },
        { x, y: y + 8 },
        { x: x - 16, y },
      ];
    };
    const floor = [];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) floor.push(diamond(c, r));
    expect(mergeEdges(floor)).toHaveLength(4);
  });

  it('returns only the edges of the solids asked for, hiding the ones shared with others', () => {
    const edges = mergeEdges([box(0, 0, 10), box(10, 0, 10)], (i) => i === 0);
    expect(edges).toHaveLength(3);
    expect(edges.some((e) => e.ax === 10 && e.bx === 10)).toBe(false);
  });
});

describe('visibility polygon', () => {
  it('is the whole square without edges', () => {
    const polygon = visibilityPolygon([], 100, 50, 80);
    expect(area(polygon)).toBeCloseTo(160 * 160, 3);
  });

  it('cuts the shadow behind a wall', () => {
    const wall: Edge = { ax: 50, ay: -10, bx: 50, by: 10 };
    const polygon = visibilityPolygon([wall], 0, 0, 100);
    expect(contains(polygon, 40, 0)).toBe(true);
    expect(contains(polygon, 60, 0)).toBe(false);
    expect(contains(polygon, 90, 17)).toBe(false);
    expect(contains(polygon, 90, 19)).toBe(true);
    // The shadow is the trapezoid from the wall (20 high) to the side (40 high), 50 deep.
    expect(area(polygon)).toBeCloseTo(200 * 200 - 1500, 2);
  });

  it('handles walls across the direction the sweep starts in, and around the light', () => {
    for (const [dx, dy] of [
      [50, 0],
      [-50, 0],
      [0, 50],
      [0, -50],
    ] as const) {
      const solid = cornerEdges(box(dx - 10, dy - 10, 20));
      const polygon = visibilityPolygon(solid, 0, 0, 100);
      expect(contains(polygon, dx * 0.7, dy * 0.7)).toBe(true);
      expect(contains(polygon, dx * 1.5, dy * 1.5)).toBe(false);
      expect(contains(polygon, -dx * 1.5, -dy * 1.5)).toBe(true);
    }
    const room = visibilityPolygon(cornerEdges(box(-30, -20, 60, 40)), 0, 0, 100);
    expect(area(room)).toBeCloseTo(60 * 40, 3);
  });

  it('finds where two overlapping solids cross', () => {
    const edges: Edge[] = [
      { ax: 40, ay: -40, bx: 80, by: 40 },
      { ax: 80, ay: -40, bx: 40, by: 40 },
    ];
    const polygon = visibilityPolygon(edges, 0, 0, 100);
    expect(polygon.some((p) => Math.abs(p.x - 60) < 1e-6 && Math.abs(p.y) < 1e-6)).toBe(true);
    expect(contains(polygon, 59, 0)).toBe(true);
    expect(contains(polygon, 61, 0)).toBe(false);
  });

  it('agrees with line-of-sight tests on a crowded map', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 20; round++) {
      const edges = Array.from({ length: 25 }, () =>
        cornerEdges(box(random() * 360 - 180, random() * 360 - 180, 8 + random() * 30)),
      )
        .filter(
          (solid) =>
            !insideCorners(
              solid.map((e) => ({ x: e.ax, y: e.ay })),
              0,
              0,
            ),
        )
        .flat();
      const polygon = visibilityPolygon(edges, 0, 0, 200);
      let wrong = 0;
      for (let i = 0; i < 500; i++) {
        const x = random() * 390 - 195;
        const y = random() * 390 - 195;
        // Points within a hair of an edge may fall on either side.
        if (edges.some((e) => edgeDistance(e, x, y) < 0.01)) continue;
        if (contains(polygon, x, y) === blocksSight(edges, 0, 0, x, y)) wrong++;
      }
      expect(wrong, `round ${round}`).toBeLessThanOrEqual(1);
    }
  });
});

describe('culling', () => {
  it('keeps circles that reach into a rectangle', () => {
    const view = { x: 0, y: 0, width: 100, height: 100 };
    expect(circleTouchesRect(50, 50, 1, view)).toBe(true);
    expect(circleTouchesRect(-9, 50, 10, view)).toBe(true);
    expect(circleTouchesRect(-11, 50, 10, view)).toBe(false);
    // Near the corner the box around the circle overlaps, the circle does not.
    expect(circleTouchesRect(-8, -8, 10, view)).toBe(false);
  });
});
