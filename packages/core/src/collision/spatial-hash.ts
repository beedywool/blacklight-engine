import type { Rect } from '../math';

/**
 * Uniform grid broadphase: items are bucketed by the cells their bounds cover, so only items
 * sharing a cell are tested against each other.
 */
export class SpatialHash<T> {
  /** Items by cell, as their place in `items`. Cells come out in the order they were first used. */
  private readonly cells = new Map<number, number[]>();
  private readonly items: T[] = [];
  /** Number of cells each item covers. */
  private readonly covers: number[] = [];
  /** Emptied lists, used again so that a step makes no garbage. */
  private readonly free: number[][] = [];
  private readonly seen = new Set<number>();

  constructor(readonly cellSize = 128) {}

  clear(): void {
    for (const cell of this.cells.values()) {
      cell.length = 0;
      this.free.push(cell);
    }
    this.cells.clear();
    this.items.length = this.covers.length = 0;
  }

  /** Adds an item. Returns its number, from 0 in the order of insertion. */
  insert(item: T, bounds: Rect): number {
    const index = this.items.push(item) - 1;
    let covers = 0;
    this.forCells(bounds, (key) => {
      let cell = this.cells.get(key);
      if (!cell) this.cells.set(key, (cell = this.free.pop() ?? []));
      cell.push(index);
      covers++;
    });
    this.covers.push(covers);
    return index;
  }

  /** Items whose cells intersect `bounds` (each once). */
  query(bounds: Rect, out = new Set<T>()): Set<T> {
    this.forCells(bounds, (key) => {
      for (const index of this.cells.get(key) ?? []) out.add(this.items[index]!);
    });
    return out;
  }

  /** Calls `visit` once for every pair of items sharing at least one cell, with their numbers. */
  pairs(visit: (a: T, b: T, indexA: number, indexB: number) => void): void {
    const { items, covers, seen } = this;
    const count = items.length;
    for (const cell of this.cells.values()) {
      for (let i = 0; i < cell.length; i++) {
        const a = cell[i]!;
        for (let j = i + 1; j < cell.length; j++) {
          const b = cell[j]!;
          // Two items can only meet twice when both cover several cells.
          if (covers[a]! > 1 && covers[b]! > 1) {
            const key = a < b ? a * count + b : b * count + a;
            if (seen.has(key)) continue;
            seen.add(key);
          }
          visit(items[a]!, items[b]!, a, b);
        }
      }
    }
    seen.clear();
  }

  private forCells(bounds: Rect, visit: (key: number) => void): void {
    const size = this.cellSize;
    const x0 = Math.floor(bounds.x / size);
    const y0 = Math.floor(bounds.y / size);
    const x1 = Math.floor((bounds.x + Math.max(bounds.width, 0)) / size);
    const y1 = Math.floor((bounds.y + Math.max(bounds.height, 0)) / size);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) visit(((cx + 32768) << 16) ^ (cy + 32768));
    }
  }
}
