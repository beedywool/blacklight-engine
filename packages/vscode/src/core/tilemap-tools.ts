// The drawing tools of the tile map editor, on plain lists of tile values: which cells a gesture
// covers, and what the brush puts in them.
import type { TileGrid } from './engine';
import { FLIP_DIAGONAL, FLIP_X, FLIP_Y, flipsOf, tileOf } from './tilemap';

export interface Cell {
  column: number;
  row: number;
}

/** A block of tiles to paint with, picked in the tileset or on the map. 0 leaves the cell alone. */
export interface Stamp {
  columns: number;
  rows: number;
  tiles: number[];
}

const inside = (grid: TileGrid, column: number, row: number) =>
  column >= 0 && row >= 0 && column < grid.columns && row < grid.rows;

/** Cells of a straight line, both ends included; the ones outside the map are left out. */
export function lineCells(grid: TileGrid, from: Cell, to: Cell): number[] {
  const out: number[] = [];
  let { column, row } = from;
  const dx = Math.abs(to.column - column);
  const dy = -Math.abs(to.row - row);
  const sx = column < to.column ? 1 : -1;
  const sy = row < to.row ? 1 : -1;
  let error = dx + dy;
  for (;;) {
    if (inside(grid, column, row)) out.push(row * grid.columns + column);
    if (column === to.column && row === to.row) return out;
    const twice = 2 * error;
    if (twice >= dy) {
      error += dy;
      column += sx;
    }
    if (twice <= dx) {
      error += dx;
      row += sy;
    }
  }
}

/** Cells between two corners; `outline` keeps the border only. */
export function rectangleCells(grid: TileGrid, a: Cell, b: Cell, outline = false): number[] {
  const left = Math.min(a.column, b.column);
  const right = Math.max(a.column, b.column);
  const top = Math.min(a.row, b.row);
  const bottom = Math.max(a.row, b.row);
  const out: number[] = [];
  for (let row = Math.max(0, top); row <= Math.min(grid.rows - 1, bottom); row++)
    for (let column = Math.max(0, left); column <= Math.min(grid.columns - 1, right); column++)
      if (!outline || row === top || row === bottom || column === left || column === right)
        out.push(row * grid.columns + column);
  return out;
}

/** Cells connected by their sides that hold the same tile as the first one. */
export function floodCells(grid: TileGrid, tiles: ArrayLike<number>, from: Cell): number[] {
  const { columns, rows } = grid;
  if (!inside(grid, from.column, from.row)) return [];
  const start = from.row * columns + from.column;
  const value = tiles[start];
  const seen = new Uint8Array(columns * rows);
  seen[start] = 1;
  const out = [start];
  const visit = (index: number) => {
    if (seen[index] || tiles[index] !== value) return;
    seen[index] = 1;
    out.push(index);
  };
  for (let i = 0; i < out.length; i++) {
    const index = out[i]!;
    const column = index % columns;
    const row = (index - column) / columns;
    if (grid.projection !== 'staggered') {
      if (column > 0) visit(index - 1);
      if (column < columns - 1) visit(index + 1);
      if (row > 0) visit(index - columns);
      if (row < rows - 1) visit(index + columns);
      continue;
    }
    for (const [dc, dr] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      const next = grid.step({ column, row }, dc, dr);
      if (inside(grid, next.column, next.row)) visit(next.row * columns + next.column);
    }
  }
  return out;
}

/** Cells under a stamp held by its top left tile. */
export function stampCells(grid: TileGrid, stamp: Stamp, at: Cell): number[] {
  return rectangleCells(grid, at, {
    column: at.column + stamp.columns - 1,
    row: at.row + stamp.rows - 1,
  });
}

const wrap = (value: number, size: number) => ((value % size) + size) % size;

/**
 * Fills cells with a stamp repeated from `origin`, and gives the values that change. A stroke
 * keeps its origin, so a stamp dragged over the map lines up with itself.
 */
export function paintStamp(
  grid: TileGrid,
  tiles: ArrayLike<number>,
  cells: Iterable<number>,
  stamp: Stamp,
  origin: Cell,
): Map<number, number> {
  const out = new Map<number, number>();
  for (const index of cells) {
    const column = index % grid.columns;
    const row = (index - column) / grid.columns;
    const value =
      stamp.tiles[
        wrap(row - origin.row, stamp.rows) * stamp.columns +
          wrap(column - origin.column, stamp.columns)
      ]!;
    if (value !== 0 && value !== tiles[index]) out.set(index, value);
  }
  return out;
}

/** Empties cells. */
export function eraseCells(tiles: ArrayLike<number>, cells: Iterable<number>): Map<number, number> {
  const out = new Map<number, number>();
  for (const index of cells) if (tiles[index] !== 0) out.set(index, 0);
  return out;
}

/** The tiles of an area of the map as a stamp (the picker tool). */
export function stampFrom(grid: TileGrid, tiles: ArrayLike<number>, a: Cell, b: Cell): Stamp {
  const clamp = (value: number, most: number) => Math.max(0, Math.min(most - 1, value));
  const left = clamp(Math.min(a.column, b.column), grid.columns);
  const right = clamp(Math.max(a.column, b.column), grid.columns);
  const top = clamp(Math.min(a.row, b.row), grid.rows);
  const bottom = clamp(Math.max(a.row, b.row), grid.rows);
  const out: number[] = [];
  for (let row = top; row <= bottom; row++)
    for (let column = left; column <= right; column++)
      out.push(tiles[row * grid.columns + column]!);
  return { columns: right - left + 1, rows: bottom - top + 1, tiles: out };
}

const toggle = (value: number, flip: number): number =>
  (value & flip) !== 0 ? value - flip : value + flip;

/** The stamp mirrored left to right (`x`), top to bottom (`y`), or turned clockwise (`turn`). */
export function turnStamp(stamp: Stamp, how: 'x' | 'y' | 'turn'): Stamp {
  const { columns, rows, tiles } = stamp;
  const at = (column: number, row: number) => tiles[row * columns + column]!;
  const build = (
    width: number,
    height: number,
    from: (column: number, row: number) => number,
    value: (value: number) => number,
  ): Stamp => {
    const out: number[] = [];
    for (let row = 0; row < height; row++)
      for (let column = 0; column < width; column++) {
        const tile = from(column, row);
        out.push(tileOf(tile) === 0 ? 0 : value(tile));
      }
    return { columns: width, rows: height, tiles: out };
  };
  if (how === 'x')
    return build(
      columns,
      rows,
      (c, r) => at(columns - 1 - c, r),
      (v) => toggle(v, FLIP_X),
    );
  if (how === 'y')
    return build(
      columns,
      rows,
      (c, r) => at(c, rows - 1 - r),
      (v) => toggle(v, FLIP_Y),
    );
  return build(
    rows,
    columns,
    (c, r) => at(r, rows - 1 - c),
    (value) => {
      // A quarter turn after a tile's own flips: diagonal toggles, x takes the opposite of y.
      const flips = flipsOf(value);
      const x = (flips & FLIP_X) !== 0;
      const y = (flips & FLIP_Y) !== 0;
      const diagonal = (flips & FLIP_DIAGONAL) !== 0;
      return tileOf(value) + (y ? 0 : FLIP_X) + (x ? FLIP_Y : 0) + (diagonal ? 0 : FLIP_DIAGONAL);
    },
  );
}

/** Changes as the `cells` of an edit: index and value in turn. */
export function flatten(changes: Map<number, number>): number[] {
  const out: number[] = [];
  for (const [index, value] of changes) out.push(index, value);
  return out;
}

// ——— Ground heights ———

/** Changes the ground of the cells under it, by `step` pixels or to the height `to`. */
export interface HeightBrush {
  mode: 'raise' | 'lower' | 'level';
  step: number;
  to: number;
}

/** The square of cells around one, `size` cells wide; an even size grows to the right and down. */
export function squareCells(grid: TileGrid, at: Cell, size: number): number[] {
  const before = Math.floor((size - 1) / 2);
  const left = at.column - before;
  const top = at.row - before;
  return rectangleCells(
    grid,
    { column: left, row: top },
    { column: left + size - 1, row: top + size - 1 },
  );
}

/** New heights of cells: once for each cell, whole pixels, never under 0. */
export function paintHeights(
  heights: ArrayLike<number> | undefined,
  cells: Iterable<number>,
  brush: HeightBrush,
): Map<number, number> {
  const out = new Map<number, number>();
  for (const index of cells) {
    const now = heights?.[index] ?? 0;
    const next =
      brush.mode === 'level' ? brush.to : now + (brush.mode === 'raise' ? brush.step : -brush.step);
    const height = Math.max(0, Math.round(next));
    if (height !== now) out.set(index, height);
  }
  return out;
}
