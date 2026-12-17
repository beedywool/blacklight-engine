// OPT-08: the search keeps the exploration order, the paths and the results it had with string keys.
import { describe, expect, it } from 'vitest';
import { findPath, findReachable, PathSearch, type PathSearchOptions } from '../src/pathfinding';
import { Random } from '../src/random';
import * as old from './old/pathfinding';

/** A random board and search; `calls` records every question asked to the board, in order. */
function board(seed: number) {
  const random = new Random(seed);
  const size = random.int(3, 30);
  const walls = new Set<string>();
  for (let i = 0; i < size * size * random.float(0, 0.45); i++)
    walls.add(`${random.int(-size, size)},${random.int(-size, size)}`);
  const calls: string[] = [];
  const at = () => ({ column: random.int(-size, size), row: random.int(-size, size) });
  const open = random.chance(0.1);
  const options: PathSearchOptions = {
    diagonal: random.chance(0.5),
    ...(random.chance(0.4) && { maxNodes: random.int(0, 300) }),
    ...(random.chance(0.4) && { cost: (c, r) => 1 + (Math.abs(c * 7 + r * 3) % 4) / 2 }),
    ...(random.chance(0.4) && {
      canStep: (a, b) => {
        calls.push(`s${a.column},${a.row}>${b.column},${b.row}`);
        return (a.column * 5 + b.row * 3) % 7 !== 0;
      },
    }),
  };
  const blocked = (c: number, r: number) => {
    calls.push(`${c},${r}`);
    return (!open && (Math.abs(c) > size || Math.abs(r) > size)) || walls.has(`${c},${r}`);
  };
  return { start: at(), goal: at(), blocked, options, calls, budget: random.float(1, 12) };
}

describe('path search against the previous implementation', () => {
  it('asks the same cells in the same order and finds the same path on 400 random boards', () => {
    let found = 0;
    for (let seed = 0; seed < 400; seed++) {
      const a = board(seed);
      const b = board(seed);
      const path = findPath(a.start, a.goal, a.blocked, a.options);
      expect(path, `seed ${seed}`).toEqual(old.findPath(b.start, b.goal, b.blocked, b.options));
      expect(a.calls, `seed ${seed}`).toEqual(b.calls);
      if (path) found++;
    }
    expect(found).toBeGreaterThan(100);
    expect(found).toBeLessThan(390);
  });

  it('lists reachable cells in the same order', () => {
    for (let seed = 0; seed < 200; seed++) {
      const a = board(seed);
      const b = board(seed);
      expect(findReachable(a.start, a.budget, a.blocked, a.options), `seed ${seed}`).toEqual(
        old.findReachable(b.start, b.budget, b.blocked, b.options),
      );
    }
  });

  it('takes any numbers as a start, and a search without limit', () => {
    const start = { column: 0.5, row: -1e6 };
    const goal = { column: 40.5, row: -1e6 + 3 };
    const free = () => false;
    for (const options of [{}, { maxNodes: Infinity }, { maxNodes: 1e9, diagonal: true }])
      expect(findPath(start, goal, free, options)).toEqual(
        old.findPath(start, goal, free, options),
      );
  });
});

describe('PathSearch', () => {
  it('finds the path of findPath whatever the cells per step', () => {
    for (let seed = 0; seed < 100; seed++) {
      const { start, goal, blocked, options } = board(seed);
      const whole = findPath(start, goal, blocked, options);
      for (const cells of [1, 7, 200]) {
        const search = new PathSearch(start, goal, blocked, options);
        let steps = 0;
        while (!search.step(cells)) {
          expect(search.path).toBeUndefined();
          expect(++steps).toBeLessThan(6000);
        }
        expect(search.path, `seed ${seed}`).toEqual(whole);
        expect(search.step(cells)).toBe(true);
      }
    }
  });

  it('explores no more cells per step than asked', () => {
    let asked = 0;
    const search = new PathSearch({ column: 0, row: 0 }, { column: 60, row: 0 }, () => {
      asked++;
      return false;
    });
    search.step(10);
    expect(asked).toBeLessThanOrEqual(40);
    expect(search.explored).toBe(10);
    expect(search.done).toBe(false);
  });

  it('answers as it did when `explored` is written back, for a path and for none', () => {
    const wall = (c: number) => c === 3;
    for (const blocked of [() => false, wall]) {
      const limit = (c: number, r: number) => Math.abs(c) > 6 || Math.abs(r) > 6 || blocked(c);
      const search = new PathSearch({ column: 0, row: 0 }, { column: 5, row: 2 }, limit);
      const seen: [number, boolean][] = [];
      while (!search.step(3)) seen.push([search.explored, search.done]);
      const end = search.explored;
      const path = search.path;
      for (const [explored, done] of seen) {
        search.explored = explored;
        expect(search.done).toBe(done);
        expect(search.path).toBeUndefined();
      }
      search.explored = end;
      expect(search.done).toBe(true);
      expect(search.path).toEqual(path);
    }
  });
});
