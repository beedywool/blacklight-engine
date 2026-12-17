import type { Random } from '@blacklight/core';
import { lockTree, loopEdges, spanningTree, type Graph } from './graph';
import { draw, Retry, ROCK, type Edge, type Plan, type PlanRoom } from './plan';
import type { LevelRecipe } from './recipe';
import { digCorridor } from './route';

/** Rectangular rooms anywhere on the map, joined by corridors. */
export function planRooms(random: Random, recipe: LevelRecipe): { plan: Plan; graph: Graph } {
  const { columns = 60, rows = 40, corridor = 1, locks = 0, loops = 0.15 } = recipe;
  const range = recipe.rooms ?? [6, 10];
  const wanted = draw(random, range);
  const least = Math.max(1, typeof range === 'number' ? range : range[0]!);
  // Room for a doorway on each side and the corridor between them.
  const gap = corridor + 2;
  const area = new Int32Array(columns * rows).fill(ROCK);
  const rooms: PlanRoom[] = [];
  for (let tries = 0; tries < wanted * 60 && rooms.length < wanted; tries++) {
    const width = draw(random, recipe.roomWidth ?? [5, 10]);
    const height = draw(random, recipe.roomHeight ?? [5, 8]);
    // A corridor can pass between a room and the edge.
    const margin = gap;
    if (width > columns - 2 * margin || height > rows - 2 * margin) continue;
    const column = random.int(margin, columns - margin - width);
    const row = random.int(margin, rows - margin - height);
    const clear = rooms.every(
      (r) =>
        column >= r.column + r.columns + gap ||
        r.column >= column + width + gap ||
        row >= r.row + r.rows + gap ||
        r.row >= row + height + gap,
    );
    if (clear) rooms.push({ id: rooms.length + 1, column, row, columns: width, rows: height });
  }
  if (rooms.length < least) throw new Retry('the rooms do not fit');
  for (const room of rooms)
    for (let r = room.row; r < room.row + room.rows; r++)
      area.fill(room.id, r * columns + room.column, r * columns + room.column + room.columns);

  const edges: Edge[] = [];
  for (const a of rooms)
    for (const b of rooms) if (a.id < b.id) edges.push({ a: a.id, b: b.id, length: apart(a, b) });
  const graph = lockTree(random, rooms.length, spanningTree(random, rooms.length, edges), locks);
  const plan: Plan = { columns, rows, area, rooms, links: [], doors: [] };
  for (const link of graph.links) {
    digCorridor(random, plan, link, graph.zones, corridor);
    plan.links.push(link);
  }
  // Loops between close rooms; one that does not fit is left out.
  const close = rooms.flatMap((room) =>
    edges
      .filter((e) => e.a === room.id || e.b === room.id)
      .sort((x, y) => x.length - y.length || x.a - y.a || x.b - y.b)
      .slice(0, 3),
  );
  for (const { a, b } of loopEdges(random, graph, [...new Set(close)], loops)) {
    try {
      digCorridor(random, plan, { a, b }, graph.zones, corridor);
      plan.links.push({ a, b });
    } catch (error) {
      if (!(error instanceof Retry)) throw error;
    }
  }
  return { plan, graph };
}

/** Cells between two rooms. */
const apart = (a: PlanRoom, b: PlanRoom): number =>
  Math.max(0, a.column - b.column - b.columns, b.column - a.column - a.columns) +
  Math.max(0, a.row - b.row - b.rows, b.row - a.row - a.rows);
