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
  key: number;
  /** Cost from the start. */
  g: number;
  /** Cost from the start plus the estimate to the goal. */
  f: number;
  /** When the cell was first opened: among equal costs, the oldest is explored first. */
  order: number;
  /** The cell it was reached from. */
  from: Node | undefined;
  /** `false` once explored, or once a cheaper way to the cell was found. */
  open: boolean;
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

/** Offsets from the start are exact numbers up to this far, two to a key. */
const FARTHEST = 2 ** 25;

/**
 * Explores cells from `start`, cheapest first. The order is part of the result (which of two equal
 * paths is found), so online games depend on it: do not change it.
 */
class Explorer {
  explored = 0;
  private readonly heap = new Heap();
  /** Last node of each cell seen. */
  private readonly nodes = new Map<number, Node>();
  private readonly steps: typeof STRAIGHT;
  private readonly maxNodes: number;
  /**
   * Cells in a column of keys. A search cannot leave the square of `maxNodes` cells around its
   * start, so keys stay small integers, the fastest kind.
   */
  private readonly span: number;
  private opened = 0;

  constructor(
    start: Cell,
    private readonly blocked: (column: number, row: number) => boolean,
    private readonly options: PathSearchOptions,
    private readonly heuristic: (column: number, row: number) => number,
    private readonly budget = Infinity,
  ) {
    this.steps = options.diagonal ? ALL : STRAIGHT;
    this.maxNodes = options.maxNodes ?? 5000;
    this.span = 2 * Math.ceil(Math.min(this.maxNodes + 1, FARTHEST)) + 1;
    const first: Node = {
      column: start.column,
      row: start.row,
      key: 0,
      g: 0,
      f: heuristic(start.column, start.row),
      order: this.opened++,
      from: undefined,
      open: true,
    };
    this.nodes.set(0, first);
    this.heap.push(first);
  }

  /** The next cell, or `undefined` when there is none left or `maxNodes` is reached. */
  next(): Node | undefined {
    const { heap } = this;
    for (;;) {
      const current = heap.pop();
      if (!current) return undefined;
      // A cheaper way to this cell was found after it was queued.
      if (!current.open) continue;
      if (this.explored >= this.maxNodes) return undefined;
      this.explored++;
      current.open = false;
      return current;
    }
  }

  /** Cells from the start, excluded, to an explored one. */
  pathTo(node: Node): Cell[] {
    const path: Cell[] = [];
    // Through the last node of each cell: rounding can make an explored cell a hair cheaper later.
    for (let at: Node | undefined = node; at && at.key !== 0; at = this.nodes.get(at.key)!.from)
      path.push({ column: at.column, row: at.row });
    return path.reverse();
  }

  /** Opens the cells around an explored one. */
  expand(current: Node): void {
    const { blocked, options, nodes } = this;
    for (const [dc, dr] of this.steps) {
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
      const key = current.key + dc * this.span + dr;
      const g = current.g + (turn ? Math.SQRT2 : 1) * (options.cost?.(c, r) ?? 1);
      const known = nodes.get(key);
      if (g > this.budget || (known && g >= known.g)) continue;
      let order: number;
      if (known?.open) {
        order = known.order;
        known.open = false;
      } else order = this.opened++;
      const node: Node = {
        column: c,
        row: r,
        key,
        g,
        f: g + this.heuristic(c, r),
        order,
        from: current,
        open: true,
      };
      nodes.set(key, node);
      this.heap.push(node);
    }
  }
}

/**
 * The search of {@link findPath} spread over several steps, so a long path does not cost one slow
 * frame. Each `step()` explores at most that many cells; the path is the one `findPath` returns.
 *
 * In an online game with rollback, keep `explored` in a field of your object and write it back
 * after a rollback: the search then answers as it did at that point. The grid must not change
 * during the search.
 *
 * @example
 * ```ts
 * import { PathSearch } from '@blacklight/core';
 *
 * // In create() of a guard:
 * this.search = new PathSearch(this.cell, goal, (c, r) => walls.isSolid(c, r));
 * // In update(): 200 cells per step.
 * if (!this.search.done && this.search.step(200)) this.follow(this.search.path);
 * ```
 */
export class PathSearch {
  private readonly explorer: Explorer;
  private readonly goal: Cell;
  private found: Cell[] | undefined;
  /** Cells explored when the search ended. */
  private endedAt = Infinity;
  private asked = 0;

  /**
   * @param blocked - Whether a cell cannot be entered; also called for cells outside the grid.
   * @param options - The same as {@link findPath}.
   */
  constructor(
    start: Cell,
    goal: Cell,
    blocked: (column: number, row: number) => boolean,
    options: PathSearchOptions = {},
  ) {
    this.goal = { column: goal.column, row: goal.row };
    const { column, row } = this.goal;
    const { diagonal } = options;
    this.explorer = new Explorer(start, blocked, options, (c, r) => {
      const dx = Math.abs(c - column);
      const dy = Math.abs(r - row);
      return diagonal ? Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy) : dx + dy;
    });
  }

  /** Cells explored so far; write back an earlier number to return to that point. */
  get explored(): number {
    return this.asked;
  }
  set explored(value: number) {
    this.asked = value;
    this.run();
  }

  /** `true` once the path is found, or known not to exist within `maxNodes` cells. */
  get done(): boolean {
    return this.asked >= this.endedAt;
  }

  /**
   * Cells from the start (excluded) to the goal (included) once found; `undefined` while searching
   * and when there is no path.
   */
  get path(): Cell[] | undefined {
    return this.done ? this.found : undefined;
  }

  /** Explores up to `cells` more cells. Returns {@link PathSearch.done}. */
  step(cells = 200): boolean {
    if (!this.done) this.explored = Math.min(this.asked + cells, this.endedAt);
    return this.done;
  }

  private run(): void {
    const { explorer, goal } = this;
    while (this.endedAt === Infinity && explorer.explored < this.asked) {
      const node = explorer.next();
      if (!node) {
        // Known only by asking for one cell more than there was.
        this.endedAt = explorer.explored + 1;
        return;
      }
      if (node.column !== goal.column || node.row !== goal.row) {
        explorer.expand(node);
        continue;
      }
      this.found = explorer.pathTo(node);
      this.endedAt = explorer.explored;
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
  const search = new PathSearch(start, goal, blocked, options);
  search.explored = Infinity;
  return search.path;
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
  const explorer = new Explorer(start, blocked, options, () => 0, budget);
  for (let node = explorer.next(); node; node = explorer.next()) {
    cells.push({ column: node.column, row: node.row, cost: node.g });
    explorer.expand(node);
  }
  return cells;
}
