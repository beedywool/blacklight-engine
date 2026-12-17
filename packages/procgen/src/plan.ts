import type { Random } from '@blacklight/core';
import type { LevelCell, LevelDoor, Range } from './recipe';

/** An attempt that did not work out; the next one uses other random numbers. */
export class Retry extends Error {}

/** Values of {@link Plan.area} that are not a room. */
export const ROCK = 0;
/** A locked door: nothing else may touch it. */
export const LOCKED = -1;
/** Corridors are `CORRIDOR - zone`: two corridors of different zones may not touch. */
export const CORRIDOR = -2;

/** A level before it is drawn: who owns each cell, and how the rooms are joined. */
export interface Plan {
  columns: number;
  rows: number;
  /** Room id, {@link ROCK}, {@link LOCKED} or a corridor. */
  area: Int32Array;
  rooms: PlanRoom[];
  links: Link[];
  doors: LevelDoor[];
}

/** A room of a plan. */
export interface PlanRoom {
  id: number;
  column: number;
  row: number;
  columns: number;
  rows: number;
  template?: string;
}

/** Two rooms with a way between them. */
export interface Link {
  a: number;
  b: number;
  lock?: number;
}

/** A pair of rooms that could be joined. */
export interface Edge {
  a: number;
  b: number;
  length: number;
}

/** A whole number from a range. */
export function draw(random: Random, range: Range): number {
  if (typeof range === 'number') return range;
  const [least = 0, most = least] = range;
  return random.int(least, most);
}

/** The eight steps around a cell; the first four are the sides. */
export const AROUND = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
] as const;
/** The four sides. */
export const SIDES = AROUND.slice(0, 4);

/** Cell of an index. */
export const cellAt = (index: number, columns: number): LevelCell => ({
  column: index % columns,
  row: Math.floor(index / columns),
});

/** Links out of each room. */
export function neighbors(count: number, links: readonly Link[]): Map<number, Link[]> {
  const out = new Map<number, Link[]>();
  for (let id = 1; id <= count; id++) out.set(id, []);
  for (const link of links) {
    out.get(link.a)!.push(link);
    out.get(link.b)!.push(link);
  }
  return out;
}

/** The room at the other end of a link. */
export const otherEnd = (link: Link, room: number): number => (link.a === room ? link.b : link.a);

/** Rooms to cross from one to each other. */
export function distances(from: number, count: number, links: readonly Link[]): number[] {
  const next = neighbors(count, links);
  const out = new Array<number>(count + 1).fill(Infinity);
  out[from] = 0;
  const queue = [from];
  for (const room of queue)
    for (const link of next.get(room)!) {
      const to = otherEnd(link, room);
      if (out[to] !== Infinity) continue;
      out[to] = out[room]! + 1;
      queue.push(to);
    }
  return out;
}
