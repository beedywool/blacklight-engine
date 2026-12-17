import type { Random } from '@blacklight/core';
import { lockTree, loopEdges, spanningTree, type Graph } from './graph';
import { AROUND, draw, Retry, ROCK, SIDES, type Edge, type Plan, type PlanRoom } from './plan';
import type { LevelRecipe } from './recipe';
import { digTunnel } from './route';

/** Smallest chamber kept, in cells. */
const SMALLEST = 12;

/** Caves: rock worn away until it looks natural, then tunnels between the chambers. */
export function planCave(random: Random, recipe: LevelRecipe): { plan: Plan; graph: Graph } {
  const { columns = 60, rows = 40, rock = 0.45, locks = 0, loops = 0.15 } = recipe;
  let open = new Uint8Array(columns * rows);
  for (let row = 1; row < rows - 1; row++)
    for (let column = 1; column < columns - 1; column++)
      open[row * columns + column] = random.chance(rock) ? 0 : 1;
  for (let pass = 0; pass < 5; pass++) open = wear(open, columns, rows);

  // Chambers, and as many as there have to be for the locks.
  const least = Math.max(draw(random, recipe.rooms ?? 1), locks + 1);
  let area = separate(label(open, columns), columns);
  let count = area.reduce((a, b) => Math.max(a, b), 0);
  for (let tries = 0; count < least && tries < least * 3; tries++) {
    area = separate(split(random, area, count, columns), columns);
    count = area.reduce((a, b) => Math.max(a, b), 0);
  }
  if (count < least || count === 0) throw new Retry('the cave has too few chambers');

  const rooms: PlanRoom[] = [];
  for (let id = 1; id <= count; id++) {
    const box = { left: columns, top: rows, right: 0, bottom: 0 };
    area.forEach((value, cell) => {
      if (value !== id) return;
      const column = cell % columns;
      const row = Math.floor(cell / columns);
      box.left = Math.min(box.left, column);
      box.right = Math.max(box.right, column);
      box.top = Math.min(box.top, row);
      box.bottom = Math.max(box.bottom, row);
    });
    rooms.push({
      id,
      column: box.left,
      row: box.top,
      columns: box.right - box.left + 1,
      rows: box.bottom - box.top + 1,
    });
  }
  const edges = closest(area, columns);
  const graph = lockTree(random, count, spanningTree(random, count, edges), locks);
  const plan: Plan = { columns, rows, area, rooms, links: [], doors: [] };
  for (const link of graph.links) {
    digTunnel(random, plan, link, graph.zones);
    plan.links.push(link);
  }
  for (const { a, b } of loopEdges(random, graph, edges, loops)) {
    try {
      digTunnel(random, plan, { a, b }, graph.zones);
      plan.links.push({ a, b });
    } catch (error) {
      if (!(error instanceof Retry)) throw error;
    }
  }
  return { plan, graph };
}

/** A cell with more rock than floor around it becomes rock, and the other way round. */
function wear(open: Uint8Array, columns: number, rows: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(open.length);
  for (let row = 1; row < rows - 1; row++)
    for (let column = 1; column < columns - 1; column++) {
      const cell = row * columns + column;
      let floor = 0;
      for (const [dc, dr] of AROUND) floor += open[cell + dr * columns + dc]!;
      out[cell] = floor > 4 || (floor === 4 && open[cell]) ? 1 : 0;
    }
  return out;
}

/** Numbers the chambers from 1 and fills the ones too small to be one. */
function label(open: ArrayLike<number>, columns: number): Int32Array {
  const area = new Int32Array(open.length).fill(ROCK);
  const seen = new Uint8Array(open.length);
  let id = 0;
  for (let first = 0; first < open.length; first++) {
    if (!open[first] || seen[first]) continue;
    const cells = [first];
    seen[first] = 1;
    for (const cell of cells)
      for (const [dc, dr] of SIDES) {
        const next = cell + dr * columns + dc;
        if (!open[next] || seen[next]) continue;
        seen[next] = 1;
        cells.push(next);
      }
    if (cells.length < SMALLEST) continue;
    id++;
    for (const cell of cells) area[cell] = id;
  }
  return area;
}

/** Takes chambers apart until there are two cells of rock between them: a tunnel has a wall. */
function separate(area: Int32Array, columns: number): Int32Array {
  const rows = area.length / columns;
  for (;;) {
    const open = Uint8Array.from(area, (value) => (value > 0 ? 1 : 0));
    let changed = false;
    for (let cell = 0; cell < area.length; cell++) {
      const id = area[cell]!;
      if (id === ROCK) continue;
      const column = cell % columns;
      const row = Math.floor(cell / columns);
      let near = false;
      for (let r = Math.max(0, row - 2); r <= Math.min(rows - 1, row + 2); r++)
        for (let c = Math.max(0, column - 2); c <= Math.min(columns - 1, column + 2); c++) {
          const other = area[r * columns + c]!;
          // The later one gives way.
          if (other !== ROCK && other < id) near = true;
        }
      if (near) {
        open[cell] = 0;
        changed = true;
      }
    }
    const next = label(open, columns);
    if (!changed) return next;
    area = next;
  }
}

/** Cuts the largest chamber in two with a wall halfway between two far cells. */
function split(random: Random, area: Int32Array, count: number, columns: number): Int32Array {
  const sizes = new Array<number>(count + 1).fill(0);
  for (const id of area) sizes[id]!++;
  sizes[0] = 0;
  const largest = sizes.indexOf(Math.max(...sizes));
  const cells = [...area.keys()].filter((cell) => area[cell] === largest);
  if (cells.length < SMALLEST * 3) return area;
  const spread = (from: number[]): Map<number, number> => {
    const owner = new Map(from.map((cell) => [cell, cell]));
    const queue = [...from];
    for (const cell of queue)
      for (const [dc, dr] of SIDES) {
        const next = cell + dr * columns + dc;
        if (area[next] !== largest || owner.has(next)) continue;
        owner.set(next, owner.get(cell)!);
        queue.push(next);
      }
    return owner;
  };
  const far = (from: number) => [...spread([from]).keys()].at(-1)!;
  const a = far(random.pick(cells));
  const b = far(a);
  const owner = spread([a, b]);
  const out = area.slice();
  // A new number is higher than the others: separate() makes the wall on its side.
  for (const cell of cells) if (owner.get(cell) === b) out[cell] = count + 1;
  return out;
}

/** Pairs of chambers that are next to each other through the rock, and how far. */
function closest(area: Int32Array, columns: number): Edge[] {
  const owner = area.slice();
  const depth = new Int32Array(area.length);
  const queue: number[] = [];
  const rows = area.length / columns;
  area.forEach((id, cell) => id !== ROCK && queue.push(cell));
  const found = new Map<string, Edge>();
  for (const cell of queue)
    for (const [dc, dr] of SIDES) {
      const column = (cell % columns) + dc;
      const row = Math.floor(cell / columns) + dr;
      if (column < 1 || row < 1 || column >= columns - 1 || row >= rows - 1) continue;
      const next = row * columns + column;
      if (owner[next] === ROCK) {
        owner[next] = owner[cell]!;
        depth[next] = depth[cell]! + 1;
        queue.push(next);
      } else if (owner[next] !== owner[cell]) {
        const [a, b] = [owner[cell]!, owner[next]!].sort((x, y) => x - y) as [number, number];
        const length = depth[cell]! + depth[next]!;
        const known = found.get(`${a} ${b}`);
        if (!known) found.set(`${a} ${b}`, { a, b, length });
        else known.length = Math.min(known.length, length);
      }
    }
  return [...found.values()];
}
