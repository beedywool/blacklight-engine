// findPath: the heap must find the very paths the first version found (netcode relies on it).
import { describe, expect, it } from 'vitest';
import { findPath, findReachable, type Cell } from '../src/pathfinding';
import { Random } from '../src/random';

/** findPath as released in 1.8: it scans every open cell for the lowest cost. */
function reference(
  start: Cell,
  goal: Cell,
  blocked: (column: number, row: number) => boolean,
  options: { diagonal?: boolean; maxNodes?: number } = {},
): Cell[] | undefined {
  const key = (c: number, r: number) => `${c},${r}`;
  const straight = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  const turns = [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];
  const steps = options.diagonal ? [...straight, ...turns] : straight;
  const heuristic = (c: number, r: number) => {
    const dx = Math.abs(c - goal.column);
    const dy = Math.abs(r - goal.row);
    return options.diagonal ? Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy) : dx + dy;
  };
  const open = new Map<string, { column: number; row: number; g: number; f: number }>();
  const came = new Map<string, string>();
  const cost = new Map<string, number>();
  const startKey = key(start.column, start.row);
  open.set(startKey, { ...start, g: 0, f: heuristic(start.column, start.row) });
  cost.set(startKey, 0);
  let explored = 0;
  while (open.size > 0 && explored++ < (options.maxNodes ?? 5000)) {
    let currentKey = '';
    let current: { column: number; row: number; g: number; f: number } | undefined;
    for (const [k, node] of open)
      if (!current || node.f < current.f) [currentKey, current] = [k, node];
    open.delete(currentKey);
    if (current!.column === goal.column && current!.row === goal.row) {
      const path: Cell[] = [];
      for (let k: string | undefined = currentKey; k && k !== startKey; k = came.get(k)) {
        const [c, r] = k.split(',').map(Number) as [number, number];
        path.unshift({ column: c, row: r });
      }
      return path;
    }
    for (const [dc, dr] of steps as [number, number][]) {
      const c = current!.column + dc;
      const r = current!.row + dr;
      if (blocked(c, r)) continue;
      if (dc !== 0 && dr !== 0 && (blocked(c, current!.row) || blocked(current!.column, r)))
        continue;
      const k = key(c, r);
      const g = current!.g + (dc !== 0 && dr !== 0 ? Math.SQRT2 : 1);
      if (g >= (cost.get(k) ?? Infinity)) continue;
      cost.set(k, g);
      came.set(k, currentKey);
      open.set(k, { column: c, row: r, g, f: g + heuristic(c, r) });
    }
  }
  return undefined;
}

describe('findPath', () => {
  it('finds the same path as 1.8 on 600 random grids', () => {
    const random = new Random('grids');
    let found = 0;
    for (let i = 0; i < 600; i++) {
      const columns = random.int(3, 18);
      const rows = random.int(3, 18);
      const density = random.float(0, 0.45);
      const walls = Array.from({ length: columns * rows }, () => random.float(0, 1) < density);
      const blocked = (c: number, r: number) =>
        c < 0 || r < 0 || c >= columns || r >= rows || walls[r * columns + c]!;
      const at = () => ({ column: random.int(0, columns - 1), row: random.int(0, rows - 1) });
      const [start, goal] = [at(), at()];
      const options = {
        diagonal: random.float(0, 1) < 0.5,
        maxNodes: random.float(0, 1) < 0.2 ? random.int(1, 40) : undefined,
      };
      const path = findPath(start, goal, blocked, options);
      expect(path).toEqual(reference(start, goal, blocked, options));
      if (path) found++;
    }
    expect(found).toBeGreaterThan(200);
  });

  it('goes around costly cells and cliffs', () => {
    const inside = (c: number, r: number) => c < 0 || r < 0 || c > 4 || r > 2;
    const start = { column: 0, row: 1 };
    const goal = { column: 4, row: 1 };
    const swamp = (c: number, r: number) => (c === 2 && r === 1 ? 5 : 1);
    expect(findPath(start, goal, inside)).toHaveLength(4);
    expect(findPath(start, goal, inside, { cost: swamp })).toHaveLength(6);
    const height = (c: Cell) => (c.column >= 2 && c.row < 2 ? 1 : 0);
    const path = findPath(start, { column: 1, row: 0 }, inside, {
      canStep: (a, b) => height(a) === height(b),
    });
    expect(path).toHaveLength(2);
    expect(
      findPath(start, goal, inside, { canStep: (a, b) => height(a) === height(b) }),
    ).toBeUndefined();
  });
});

describe('findReachable', () => {
  it('lists the cells within a budget with their cost', () => {
    const free = (c: number, r: number) => c < 0 || r < 0 || c > 4 || r > 4;
    const start = { column: 2, row: 2 };
    expect(findReachable(start, 2, free)).toHaveLength(13);
    expect(findReachable(start, 0, free)).toEqual([{ ...start, cost: 0 }]);
    const forest = findReachable(start, 2, free, { cost: (c) => (c === 3 ? 2 : 1) });
    expect(forest.find((c) => c.column === 3 && c.row === 2)?.cost).toBe(2);
    expect(forest.some((c) => c.column === 4)).toBe(false);
    expect(forest.map((c) => c.cost)).toEqual(forest.map((c) => c.cost).sort((a, b) => a - b));
  });
});
