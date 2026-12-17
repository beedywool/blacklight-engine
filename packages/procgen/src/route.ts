// Digs the corridors between the rooms of a plan. A corridor never touches a room it does not lead
// to nor a corridor of another zone, so a locked door cannot be walked around.
import type { Random } from '@blacklight/core';
import {
  AROUND,
  CORRIDOR,
  LOCKED,
  Retry,
  ROCK,
  SIDES,
  cellAt,
  type Link,
  type Plan,
  type PlanRoom,
} from './plan';

/** A place a straight corridor can leave a room from. */
interface Exit {
  /** Cells of the doorway, against the room. */
  door: number[];
  /** Top left cell of the first piece of corridor after it. */
  from: number;
  /** Index in {@link SIDES}. */
  side: number;
}

/** Cells waiting to be visited, the cheapest first; first in, first out at the same cost. */
class Queue {
  private readonly buckets: number[][] = [];
  private at = 0;
  push(item: number, cost: number): void {
    (this.buckets[cost] ??= []).push(item);
  }
  pop(): { item: number; cost: number } | undefined {
    for (; this.at < this.buckets.length; this.at++) {
      const item = this.buckets[this.at]?.shift();
      if (item !== undefined) return { item, cost: this.at };
    }
    return undefined;
  }
}

/** Joins two rectangular rooms with a corridor `width` cells wide that leaves them straight. */
export function digCorridor(
  random: Random,
  plan: Plan,
  link: Link,
  zones: readonly number[],
  width: number,
): void {
  const { columns, rows, area } = plan;
  // A lock is at the door of the room behind it.
  const [from, to] = zones[link.a]! <= zones[link.b]! ? [link.a, link.b] : [link.b, link.a];
  const corridor = CORRIDOR - zones[from]!;

  const block = (at: number): number[] => {
    const out: number[] = [];
    for (let r = 0; r < width; r++) for (let c = 0; c < width; c++) out.push(at + r * columns + c);
    return out;
  };
  /** Whether a piece of corridor fits there. */
  const fits = (at: number): boolean => {
    const column = at % columns;
    const row = Math.floor(at / columns);
    if (column < 1 || row < 1 || column + width > columns - 1 || row + width > rows - 1)
      return false;
    return block(at).every((cell) => {
      if (area[cell] === corridor) return true;
      if (area[cell] !== ROCK) return false;
      return AROUND.every(([dc, dr]) => {
        const value = area[cell + dr * columns + dc]!;
        return value === ROCK || value === corridor;
      });
    });
  };

  const exitsOf = (room: PlanRoom, all: boolean): Exit[] => {
    const out: Exit[] = [];
    SIDES.forEach(([dc, dr], side) => {
      const along = dc === 0 ? room.columns : room.rows;
      // Not at the corners when the room is wide enough.
      const edge = along > width + 1 ? 1 : 0;
      const offsets: number[] = [];
      for (let i = edge; i <= along - width - edge; i++) offsets.push(i);
      const found: Exit[] = [];
      for (const offset of random.shuffle(offsets)) {
        const column =
          dc === 0 ? room.column + offset : dc < 0 ? room.column - 1 : room.column + room.columns;
        const row = dr === 0 ? room.row + offset : dr < 0 ? room.row - 1 : room.row + room.rows;
        if (column < 1 || row < 1 || column >= columns - 1 || row >= rows - 1) continue;
        const door: number[] = [];
        for (let i = 0; i < width; i++)
          door.push((row + (dc === 0 ? 0 : i)) * columns + column + (dc === 0 ? i : 0));
        // A doorway has wall on both sides and nothing else near it.
        const free = door.every(
          (cell) =>
            area[cell] === ROCK &&
            AROUND.every(([x, y]) => {
              const value = area[cell + y * columns + x];
              return value === ROCK || value === room.id;
            }),
        );
        const ahead =
          (dr < 0 ? row - width : dr > 0 ? row + 1 : row) * columns +
          (dc < 0 ? column - width : dc > 0 ? column + 1 : column);
        if (!free || !fits(ahead)) continue;
        found.push({ door, from: ahead, side });
        if (!all) break;
      }
      out.push(...found);
    });
    return out;
  };

  const a = plan.rooms[from - 1]!;
  const b = plan.rooms[to - 1]!;
  const path =
    search(plan, exitsOf(a, false), exitsOf(b, false), fits, corridor) ??
    search(plan, exitsOf(a, true), exitsOf(b, true), fits, corridor);
  if (!path) throw new Retry(`no way between rooms ${from} and ${to}`);

  for (const at of path.cells) for (const cell of block(at)) area[cell] = corridor;
  for (const [exit, room, lock] of [
    [path.first, from, undefined],
    [path.last, to, link.lock],
  ] as const) {
    for (const cell of exit.door) area[cell] = lock === undefined ? corridor : LOCKED;
    plan.doors.push({
      cells: exit.door.map((cell) => cellAt(cell, columns)),
      room,
      facing: exit.side % 2 === 1 ? 'horizontal' : 'vertical',
      ...(lock !== undefined && { lock }),
    });
  }
}

/** The cheapest way from one of the exits to one of the others: short, with few turns. */
function search(
  plan: Plan,
  starts: Exit[],
  ends: Exit[],
  fits: (at: number) => boolean,
  corridor: number,
): { cells: number[]; first: Exit; last: Exit } | undefined {
  const { columns, area } = plan;
  const goals = new Map(ends.map((exit) => [exit.from, exit]));
  const firsts = new Map<number, Exit>();
  const cameFrom = new Map<number, number>();
  const costs = new Map<number, number>();
  const queue = new Queue();
  // A state is a cell and the side it was entered by.
  for (const exit of starts) {
    const state = exit.from * 4 + exit.side;
    firsts.set(state, exit);
    costs.set(state, 0);
    queue.push(state, 0);
  }
  for (let next = queue.pop(); next; next = queue.pop()) {
    const { item: state, cost } = next;
    if (costs.get(state) !== cost) continue;
    const at = state >> 2;
    const side = state & 3;
    const last = goals.get(at);
    if (last) {
      const cells = [at];
      let first = state;
      for (let before = cameFrom.get(first); before !== undefined; before = cameFrom.get(first)) {
        first = before;
        cells.unshift(first >> 2);
      }
      return { cells, first: firsts.get(first)!, last };
    }
    SIDES.forEach(([dc, dr], to) => {
      if (to === (side + 2) % 4) return;
      const cell = at + dr * columns + dc;
      if (!fits(cell)) return;
      // Following a corridor that is there is cheaper than digging one beside it.
      const total = cost + (area[cell] === corridor ? 1 : 3) + (to === side ? 0 : 4);
      const key = cell * 4 + to;
      if (total >= (costs.get(key) ?? Infinity)) return;
      costs.set(key, total);
      cameFrom.set(key, state);
      firsts.delete(key);
      queue.push(key, total);
    });
  }
  return undefined;
}

/** Joins two chambers of any shape with the shortest tunnel between them. */
export function digTunnel(random: Random, plan: Plan, link: Link, zones: readonly number[]): void {
  const { columns, rows, area } = plan;
  const [from, to] = zones[link.a]! <= zones[link.b]! ? [link.a, link.b] : [link.b, link.a];
  const corridor = CORRIDOR - zones[from]!;
  const inside = (cell: number) => {
    const column = cell % columns;
    const row = Math.floor(cell / columns);
    return column > 0 && row > 0 && column < columns - 1 && row < rows - 1;
  };
  /** Rock that touches nothing but the two chambers and the corridors of the zone. */
  const free = (cell: number): boolean =>
    inside(cell) &&
    area[cell] === ROCK &&
    AROUND.every(([dc, dr]) => {
      const value = area[cell + dr * columns + dc]!;
      return value === ROCK || value === corridor || value === from || value === to;
    });
  const touches = (cell: number, room: number) =>
    SIDES.some(([dc, dr]) => area[cell + dr * columns + dc] === room);

  const cameFrom = new Map<number, number>();
  const queue: number[] = [];
  for (let cell = 0; cell < area.length; cell++)
    if (area[cell] === ROCK && free(cell) && touches(cell, from)) {
      queue.push(cell);
      cameFrom.set(cell, -1);
    }
  let end = -1;
  for (const cell of queue) {
    if (touches(cell, to)) {
      end = cell;
      break;
    }
    for (const [dc, dr] of random.shuffle(SIDES)) {
      const next = cell + dr * columns + dc;
      if (cameFrom.has(next) || !free(next)) continue;
      cameFrom.set(next, cell);
      queue.push(next);
    }
  }
  if (end < 0) throw new Retry(`no way between chambers ${from} and ${to}`);
  const path: number[] = [];
  for (let cell = end; cell >= 0; cell = cameFrom.get(cell)!) path.push(cell);

  const { lock } = link;
  // The last cell before the chamber is its door: the only one that touches it.
  const vertical = [-columns, columns].some((step) => area[end + step] === to);
  for (const cell of path) area[cell] = corridor;
  if (lock !== undefined) area[end] = LOCKED;
  plan.doors.push({
    cells: [cellAt(end, columns)],
    room: to,
    facing: vertical ? 'vertical' : 'horizontal',
    ...(lock !== undefined && { lock }),
  });
  // Wider where it can be, so that it looks dug by water; a door stays one cell wide.
  for (const cell of path.slice(lock === undefined ? 0 : 2))
    for (const step of [1, columns])
      if (
        free(cell + step) &&
        (lock === undefined || !touches(cell + step, to)) &&
        random.chance(0.7)
      )
        area[cell + step] = corridor;
}
