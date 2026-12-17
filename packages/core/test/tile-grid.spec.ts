// Geometry of orthogonal, isometric and staggered maps.
import { describe, expect, it } from 'vitest';
import { TileGrid, type TileGridSpec } from '../src/objects/tile-grid';

const size = { columns: 6, rows: 5, cellWidth: 64, cellHeight: 32 };
const GRIDS: TileGridSpec[] = [
  { ...size },
  { ...size, projection: 'isometric' },
  ...(['x', 'y'] as const).flatMap((staggerAxis) =>
    (['odd', 'even'] as const).map((staggerIndex): TileGridSpec => ({
      ...size,
      projection: 'staggered',
      staggerAxis,
      staggerIndex,
    })),
  ),
];
const label = (g: TileGridSpec) =>
  `${g.projection ?? 'orthogonal'} ${g.staggerAxis ?? ''} ${g.staggerIndex ?? ''}`.trim();

describe.each(GRIDS.map((g) => [label(g), g] as const))('TileGrid %s', (_, spec) => {
  const grid = new TileGrid(spec);
  const cells = Array.from({ length: 30 }, (_, i) => ({ column: i % 6, row: Math.floor(i / 6) }));

  it('maps the center and the inside of each cell back to it', () => {
    for (const { column, row } of cells) {
      const { x, y } = grid.center(column, row);
      expect(grid.cellAt(x, y)).toEqual({ column, row });
      for (const corner of grid.outline(column, row, 0.98))
        expect(grid.cellAt(corner.x, corner.y)).toEqual({ column, row });
    }
  });

  it('fits in its size from 0, 0', () => {
    const corners = cells.flatMap(({ column, row }) => grid.outline(column, row));
    expect(Math.min(...corners.map((p) => p.x))).toBe(0);
    expect(Math.min(...corners.map((p) => p.y))).toBe(0);
    expect(Math.max(...corners.map((p) => p.x))).toBe(grid.width);
    expect(Math.max(...corners.map((p) => p.y))).toBe(grid.height);
  });

  it('steps to cells that share an edge, and back', () => {
    const from = { column: 2, row: 2 };
    const a = grid.center(2, 2);
    for (const [dc, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const to = grid.step(from, dc, dr);
      const b = grid.center(to.column, to.row);
      const flat = grid.projection === 'orthogonal';
      expect(b.x - a.x).toBe(flat ? dc * 64 : (dc - dr) * 32);
      expect(b.y - a.y).toBe(flat ? dr * 32 : (dc + dr) * 16);
      expect(grid.step(to, -dc, -dr)).toEqual(from);
      expect(grid.distance(from, to)).toBe(1);
    }
  });

  it('walks between neighbors only', () => {
    const start = { column: 0, row: 0 };
    const goal = { column: 5, row: 4 };
    const path = grid.findPath(start, goal, () => false)!;
    expect(path.at(-1)).toEqual(goal);
    expect(path).toHaveLength(grid.distance(start, goal));
    [start, ...path].reduce((a, b) => {
      expect(grid.contains(b.column, b.row)).toBe(true);
      expect(grid.distance(a, b)).toBe(1);
      return b;
    });
    expect(grid.findPath(start, { column: 6, row: 0 }, () => false)).toBeUndefined();
    const near = grid.findReachable({ column: 2, row: 2 }, 1, () => false);
    expect(near).toHaveLength(5);
  });
});

it('numbers staggered cells like Tiled', () => {
  const y = new TileGrid({ ...size, projection: 'staggered' });
  expect(y.center(0, 0)).toEqual({ x: 32, y: 16 });
  expect(y.center(0, 1)).toEqual({ x: 64, y: 32 });
  expect(y.center(1, 2)).toEqual({ x: 96, y: 48 });
  const x = new TileGrid({ ...size, projection: 'staggered', staggerAxis: 'x' });
  expect(x.center(1, 0)).toEqual({ x: 64, y: 32 });
  expect(x.center(2, 1)).toEqual({ x: 96, y: 48 });
});

it('explains wrong specs', () => {
  expect(() => new TileGrid({ ...size, projection: 'hexagonal' as never })).toThrow(
    /hexagonal maps are not supported/,
  );
  expect(() => new TileGrid({ ...size, cellWidth: 0 })).toThrow(/cell size above 0/);
});
