import type { Point } from '../math';
import { findPath, findReachable, type Cell, type PathSearchOptions } from '../pathfinding';

/**
 * How the cells of a map are laid out on screen:
 * - `'orthogonal'`: rectangles in rows and columns.
 * - `'isometric'`: diamonds; columns go down-right, rows go down-left.
 * - `'staggered'`: the same diamonds in a rectangular map, every other row (or column) shifted by
 *   half a cell.
 */
export type Projection = 'orthogonal' | 'isometric' | 'staggered';

/** Size, cell size and projection of a {@link TileGrid}. */
export interface TileGridSpec {
  /** Width in cells. */
  columns: number;
  /** Height in cells. */
  rows: number;
  /** Width of a cell in pixels (the full width of a diamond). */
  cellWidth: number;
  /** Height of a cell in pixels (the full height of a diamond, usually half its width). */
  cellHeight: number;
  /** @defaultValue `'orthogonal'` */
  projection?: Projection;
  /** Staggered maps: `'y'` shifts every other row, `'x'` every other column. @defaultValue `'y'` */
  staggerAxis?: 'x' | 'y';
  /** Staggered maps: which rows (or columns) are shifted, counted from 0. @defaultValue `'odd'` */
  staggerIndex?: 'odd' | 'even';
}

/**
 * The geometry of a tile map, without tiles or drawing: where each cell is, which cell a point is
 * in, which cells are neighbors. Positions are pixels from the top left corner of the map's
 * bounding box, on the ground (cell heights belong to `TilemapLayer`). Every tilemap layer has one
 * as `layer.grid`; create one for a board drawn in code or for tools.
 *
 * Isometric and staggered maps are the same lattice of diamonds with two ways of numbering it, so
 * `step`, `findPath` and `findReachable` work along the diamonds' edges in both.
 *
 * @example
 * ```ts
 * import { TileGrid } from '@blacklight/core';
 *
 * const board = new TileGrid({ columns: 8, rows: 8, cellWidth: 64, cellHeight: 32, projection: 'isometric' });
 * const { x, y } = board.center(0, 0); // 256, 16: the top corner of the board
 * board.cellAt(x, y); // { column: 0, row: 0 }
 * ```
 */
export class TileGrid {
  /** Width in cells. */
  readonly columns: number;
  /** Height in cells. */
  readonly rows: number;
  /** Width of a cell in pixels. */
  readonly cellWidth: number;
  /** Height of a cell in pixels. */
  readonly cellHeight: number;
  /** How cells are laid out. */
  readonly projection: Projection;
  /** Staggered maps: what is shifted, rows (`'y'`) or columns (`'x'`). */
  readonly staggerAxis: 'x' | 'y';
  /** Staggered maps: which rows or columns are shifted. */
  readonly staggerIndex: 'odd' | 'even';
  // Lattice origin: the center of diamond (i, j) is at
  // (originX + (i - j) · w/2, originY + (i + j + 1) · h/2).
  private readonly originX: number;
  private readonly originY: number;

  constructor(spec: TileGridSpec) {
    const { projection = 'orthogonal' } = spec;
    if (!['orthogonal', 'isometric', 'staggered'].includes(projection)) {
      throw new Error(
        `Unknown map projection "${String(projection)}". Use 'orthogonal', 'isometric' or 'staggered' (hexagonal maps are not supported).`,
      );
    }
    if (!(spec.cellWidth > 0) || !(spec.cellHeight > 0)) {
      throw new Error(
        `A tile grid needs a cell size above 0; got ${spec.cellWidth} × ${spec.cellHeight}.`,
      );
    }
    this.columns = spec.columns;
    this.rows = spec.rows;
    this.cellWidth = spec.cellWidth;
    this.cellHeight = spec.cellHeight;
    this.projection = projection;
    this.staggerAxis = spec.staggerAxis ?? 'y';
    this.staggerIndex = spec.staggerIndex ?? 'odd';
    const even = this.staggerIndex === 'even';
    const halfWidth = spec.cellWidth / 2;
    this.originX =
      projection === 'isometric'
        ? spec.rows * halfWidth
        : this.staggerAxis === 'y' && even
          ? spec.cellWidth
          : halfWidth;
    this.originY =
      projection === 'staggered' && this.staggerAxis === 'x' && even ? spec.cellHeight / 2 : 0;
  }

  /** Width of the whole map in pixels. */
  get width(): number {
    const { columns, rows, cellWidth: w } = this;
    if (this.projection === 'orthogonal') return columns * w;
    if (this.projection === 'isometric') return ((columns + rows) * w) / 2;
    return this.staggerAxis === 'y'
      ? columns * w + (rows > 1 ? w / 2 : 0)
      : ((columns + 1) * w) / 2;
  }

  /** Height of the whole map in pixels, without cell heights. */
  get height(): number {
    const { columns, rows, cellHeight: h } = this;
    if (this.projection === 'orthogonal') return rows * h;
    if (this.projection === 'isometric') return ((columns + rows) * h) / 2;
    return this.staggerAxis === 'y' ? ((rows + 1) * h) / 2 : rows * h + (columns > 1 ? h / 2 : 0);
  }

  /** `true` for a cell of the map. */
  contains(column: number, row: number): boolean {
    return column >= 0 && row >= 0 && column < this.columns && row < this.rows;
  }

  /** 1 when this row (or column) is shifted by half a cell, else 0. */
  private shift(index: number): number {
    const odd = index & 1;
    return this.staggerIndex === 'odd' ? odd : 1 - odd;
  }

  /**
   * Coordinates of a cell along the two axes of the diamonds. The cell itself except on staggered
   * maps, where moving along an edge changes the column every other row.
   */
  private toAxes({ column, row }: Cell): { i: number; j: number } {
    if (this.projection !== 'staggered') return { i: column, j: row };
    const even = this.staggerIndex === 'even' ? 1 : 0;
    const [sum, difference] =
      this.staggerAxis === 'y'
        ? [row, 2 * column + this.shift(row) - even]
        : [2 * row + this.shift(column) - even, column];
    return { i: (sum + difference) / 2, j: (sum - difference) / 2 };
  }

  private fromAxes(i: number, j: number): Cell {
    if (this.projection !== 'staggered') return { column: i, row: j };
    const even = this.staggerIndex === 'even' ? 1 : 0;
    const sum = i + j;
    const difference = i - j;
    return this.staggerAxis === 'y'
      ? { column: (difference + even - this.shift(sum)) / 2, row: sum }
      : { column: difference, row: (sum + even - this.shift(difference)) / 2 };
  }

  /** Center of a cell, in map pixels. Cells outside the map have one too. */
  center(column: number, row: number): Point {
    const { cellWidth: w, cellHeight: h } = this;
    if (this.projection === 'orthogonal') return { x: (column + 0.5) * w, y: (row + 0.5) * h };
    const { i, j } = this.toAxes({ column, row });
    return {
      x: this.originX + ((i - j) * w) / 2,
      y: this.originY + ((i + j + 1) * h) / 2,
    };
  }

  /** Cell under a point in map pixels; it may be outside the map (see {@link contains}). */
  cellAt(x: number, y: number): Cell {
    const { cellWidth: w, cellHeight: h } = this;
    if (this.projection === 'orthogonal')
      return { column: Math.floor(x / w), row: Math.floor(y / h) };
    const u = (x - this.originX) / w;
    const v = (y - this.originY) / h;
    return this.fromAxes(Math.floor(v + u), Math.floor(v - u));
  }

  /**
   * Corners of a cell in map pixels, clockwise from the top (left): a rectangle or a diamond.
   * `scale` shrinks it around its center.
   */
  outline(column: number, row: number, scale = 1): Point[] {
    const { x, y } = this.center(column, row);
    const w = (this.cellWidth / 2) * scale;
    const h = (this.cellHeight / 2) * scale;
    return this.projection === 'orthogonal'
      ? [
          { x: x - w, y: y - h },
          { x: x + w, y: y - h },
          { x: x + w, y: y + h },
          { x: x - w, y: y + h },
        ]
      : [
          { x, y: y - h },
          { x: x + w, y },
          { x, y: y + h },
          { x: x - w, y },
        ];
  }

  /**
   * The cell `columns` steps along the column axis and `rows` along the row axis from `cell`. On
   * isometric and staggered maps +1 column is the neighbor down-right, +1 row the one down-left.
   */
  step(cell: Cell, columns: number, rows: number): Cell {
    const { i, j } = this.toAxes(cell);
    return this.fromAxes(i + columns, j + rows);
  }

  /** Steps between two cells along the axes, diagonals counted as two (the range of an attack). */
  distance(a: Cell, b: Cell): number {
    const p = this.toAxes(a);
    const q = this.toAxes(b);
    return Math.abs(p.i - q.i) + Math.abs(p.j - q.j);
  }

  /** Runs a search along the axes of the map and converts its arguments and results. */
  private search<T>(
    blocked: (column: number, row: number) => boolean,
    options: PathSearchOptions,
    run: (
      blocked: (column: number, row: number) => boolean,
      options: PathSearchOptions,
      toAxes: (cell: Cell) => Cell,
      back: (cell: Cell) => Cell,
    ) => T,
  ): T {
    const outside = (cell: Cell) =>
      !this.contains(cell.column, cell.row) || blocked(cell.column, cell.row);
    if (this.projection !== 'staggered')
      return run(
        (column, row) => outside({ column, row }),
        options,
        (c) => c,
        (c) => c,
      );
    const back = ({ column, row }: Cell) => this.fromAxes(column, row);
    const { cost, canStep } = options;
    return run(
      (i, j) => outside(this.fromAxes(i, j)),
      {
        ...options,
        cost:
          cost &&
          ((i, j) => {
            const cell = this.fromAxes(i, j);
            return cost(cell.column, cell.row);
          }),
        canStep: canStep && ((from, to) => canStep(back(from), back(to))),
      },
      (cell) => {
        const { i, j } = this.toAxes(cell);
        return { column: i, row: j };
      },
      back,
    );
  }

  /** {@link findPath} over the cells of this map; cells outside it are blocked. */
  findPath(
    start: Cell,
    goal: Cell,
    blocked: (column: number, row: number) => boolean,
    options: PathSearchOptions = {},
  ): Cell[] | undefined {
    return this.search(blocked, options, (isBlocked, mapped, toAxes, back) =>
      findPath(toAxes(start), toAxes(goal), isBlocked, mapped)?.map(back),
    );
  }

  /** {@link findReachable} over the cells of this map; cells outside it are blocked. */
  findReachable(
    start: Cell,
    budget: number,
    blocked: (column: number, row: number) => boolean,
    options: PathSearchOptions = {},
  ): ReturnType<typeof findReachable> {
    return this.search(blocked, options, (isBlocked, mapped, toAxes, back) =>
      findReachable(toAxes(start), budget, isBlocked, mapped).map((cell) => ({
        ...back(cell),
        cost: cell.cost,
      })),
    );
  }
}
