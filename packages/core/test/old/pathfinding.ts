// The search as it was before OPT-08, kept to compare with: the exploration order is part of the result.
/** A cell of a grid: column from the left, row from the top, both from 0. */
export interface Cell {
  /** Column, from 0 at the left. */
  column: number;
  /** Row, from 0 at the top. */
  row: number;
}

/** Options shared by {@link findPath} and {@link findReachable}. */
export interface PathSearchOptions {
  /** Diagonal steps too, never cutting a blocked corner. */
  diagonal?: boolean;
  /** Cells explored at most, so an unreachable goal costs a bounded time. @defaultValue `5000` */
  maxNodes?: number;
  /** Cost of entering a cell, at least 1 (a swamp costs 3). @defaultValue `1` everywhere */
  cost?: (column: number, row: number) => number;
  /** Whether one step between two neighbor cells is allowed (a cliff, a one-way passage). */
  canStep?: (from: Cell, to: Cell) => boolean;
}

interface Node extends Cell {
  key: string;
  /** Cost from the start. */
  g: number;
  /** Cost from the start plus the estimate to the goal. */
  f: number;
  /** When the cell was first opened: among equal costs, the oldest is explored first. */
  order: number;
}

/** Binary heap of open nodes: lowest `f`, then oldest. */
class Heap {
  private readonly items: Node[] = [];

  get size(): number {
    return this.items.length;
  }

  private before(a: Node, b: Node): boolean {
    return a.f < b.f || (a.f === b.f && a.order < b.order);
  }

  push(node: Node): void {
    const { items } = this;
    let at = items.length;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (!this.before(node, items[parent]!)) break;
      items[at] = items[parent]!;
      at = parent;
    }
    items[at] = node;
  }

  pop(): Node | undefined {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (!top || !last || items.length === 0) return top;
    let at = 0;
    for (;;) {
      let child = at * 2 + 1;
      if (child >= items.length) break;
      if (child + 1 < items.length && this.before(items[child + 1]!, items[child]!)) child++;
      if (!this.before(items[child]!, last)) break;
      items[at] = items[child]!;
      at = child;
    }
    items[at] = last;
    return top;
  }
}

const STRAIGHT: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const ALL: typeof STRAIGHT = [...STRAIGHT, [1, 1], [1, -1], [-1, 1], [-1, -1]];

const keyOf = (column: number, row: number) => `${column},${row}`;

/**
 * Explores cells from `start`, cheapest first, until `visit` returns `true`. The order is part of
 * the result (which of two equal paths is found), so online games depend on it: do not change it.
 */
function explore(
  start: Cell,
  blocked: (column: number, row: number) => boolean,
  options: PathSearchOptions,
  heuristic: (column: number, row: number) => number,
  visit: (node: Node, came: ReadonlyMap<string, Node>) => boolean,
  budget = Infinity,
): void {
  const steps = options.diagonal ? ALL : STRAIGHT;
  const maxNodes = options.maxNodes ?? 5000;
  const heap = new Heap();
  const open = new Map<string, Node>();
  const came = new Map<string, Node>();
  const cost = new Map<string, number>();
  let opened = 0;
  let explored = 0;
  const first: Node = {
    column: start.column,
    row: start.row,
    key: keyOf(start.column, start.row),
    g: 0,
    f: heuristic(start.column, start.row),
    order: opened++,
  };
  open.set(first.key, first);
  cost.set(first.key, 0);
  heap.push(first);
  while (heap.size > 0) {
    const current = heap.pop()!;
    // A cheaper way to this cell was found after it was queued.
    if (open.get(current.key) !== current) continue;
    if (explored++ >= maxNodes) return;
    open.delete(current.key);
    if (visit(current, came)) return;
    for (const [dc, dr] of steps) {
      const c = current.column + dc;
      const r = current.row + dr;
      if (blocked(c, r)) continue;
      const turn = dc !== 0 && dr !== 0;
      if (turn && (blocked(c, current.row) || blocked(current.column, r))) continue;
      if (options.canStep) {
        const to = { column: c, row: r };
        if (!options.canStep(current, to)) continue;
        if (turn) {
          // A diagonal is only open when both ways around the corner are.
          const a = { column: c, row: current.row };
          const b = { column: current.column, row: r };
          if (!options.canStep(current, a) || !options.canStep(a, to)) continue;
          if (!options.canStep(current, b) || !options.canStep(b, to)) continue;
        }
      }
      const key = keyOf(c, r);
      const g = current.g + (turn ? Math.SQRT2 : 1) * (options.cost?.(c, r) ?? 1);
      if (g > budget || g >= (cost.get(key) ?? Infinity)) continue;
      cost.set(key, g);
      came.set(key, current);
      const order = open.get(key)?.order ?? opened++;
      const node = { column: c, row: r, key, g, f: g + heuristic(c, r), order };
      open.set(key, node);
      heap.push(node);
    }
  }
}

/**
 * A* on a grid. Returns the cells from `start` (excluded) to `goal` (included), or `undefined`
 * when there is no path within `maxNodes` explored cells. {@link GridMovement.moveTo} uses it;
 * call it directly for AI that plans without moving, or for grids that are not tilemaps. On a
 * tilemap, `TilemapLayer.findPath` also knows solid tiles, cell heights and staggered rows.
 *
 * @param blocked - Whether a cell cannot be entered; also called for cells outside the grid.
 * @param options - `diagonal` allows diagonal steps (never cutting a blocked corner); `maxNodes`
 *   caps the search (default 5000) so an unreachable goal costs a bounded time; `cost` and
 *   `canStep` describe terrain.
 *
 * @example
 * ```ts
 * import { GridMovement, findPath } from '@blacklight/core';
 *
 * const path = findPath({ column: 1, row: 1 }, { column: 8, row: 5 }, (c, r) =>
 *   walls.getTile(c, r) !== 0,
 * );
 * const grid = guard.behavior(GridMovement);
 * if (path && grid) grid.path = path;
 * ```
 */
export function findPath(
  start: Cell,
  goal: Cell,
  blocked: (column: number, row: number) => boolean,
  options: PathSearchOptions = {},
): Cell[] | undefined {
  const heuristic = (c: number, r: number) => {
    const dx = Math.abs(c - goal.column);
    const dy = Math.abs(r - goal.row);
    return options.diagonal ? Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy) : dx + dy;
  };
  const startKey = keyOf(start.column, start.row);
  let path: Cell[] | undefined;
  explore(start, blocked, options, heuristic, (node, came) => {
    if (node.column !== goal.column || node.row !== goal.row) return false;
    path = [];
    for (let at: Node | undefined = node; at && at.key !== startKey; at = came.get(at.key))
      path.push({ column: at.column, row: at.row });
    path.reverse();
    return true;
  });
  return path;
}

/**
 * Every cell that can be reached from `start` for at most `budget`, with its cost, cheapest first
 * (`start` itself comes first, at cost 0). The move range of a unit in a tactics game.
 *
 * @param blocked - Whether a cell cannot be entered; also called for cells outside the grid.
 *
 * @example
 * ```ts
 * import { findReachable } from '@blacklight/core';
 *
 * const range = findReachable(unit.cell, 5, (c, r) => !board.contains(c, r), {
 *   cost: (c, r) => (board.getTile(c, r) === FOREST ? 2 : 1),
 * });
 * for (const { column, row } of range) highlight(column, row);
 * ```
 */
export function findReachable(
  start: Cell,
  budget: number,
  blocked: (column: number, row: number) => boolean,
  options: PathSearchOptions = {},
): (Cell & {
  /** Cost from the start. */
  cost: number;
})[] {
  const cells: (Cell & { cost: number })[] = [];
  explore(
    start,
    blocked,
    options,
    () => 0,
    (node) => {
      cells.push({ column: node.column, row: node.row, cost: node.g });
      return false;
    },
    budget,
  );
  return cells;
}
