// How rooms are joined, before any corridor is dug: a tree that reaches them all, where it starts
// and ends, which of its links are locked and where the keys go.
import type { Random } from '@blacklight/core';
import { distances, neighbors, otherEnd, Retry, type Edge, type Link } from './plan';

/** The joined rooms. */
export interface Graph {
  links: Link[];
  start: number;
  exit: number;
  /** Zone of each room: locks to open before it, in the order of their numbers. Index 0 unused. */
  zones: number[];
  /** Room of the key of each lock; index 0 unused. */
  keyRooms: number[];
}

/**
 * A tree over the rooms, short links first but not always. Every room is in it.
 */
export function spanningTree(random: Random, count: number, edges: readonly Edge[]): Link[] {
  const weighted = edges
    .map((edge) => ({ ...edge, weight: edge.length * random.float(0.7, 1.4) }))
    .sort((x, y) => x.weight - y.weight || x.a - y.a || x.b - y.b);
  const group = Array.from({ length: count + 1 }, (_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  const links: Link[] = [];
  for (const { a, b } of weighted) {
    if (root(a) === root(b)) continue;
    group[root(a)] = root(b);
    links.push({ a, b });
  }
  if (links.length < count - 1) throw new Retry('some rooms cannot be joined');
  return links;
}

/**
 * Puts locks on a tree, so that the key of each one lies before it: cutting the locked links
 * leaves one zone more than there are locks, and the key of a zone is in an earlier one.
 *
 * @param ends - The start and the exit, when they are already known.
 */
export function lockTree(
  random: Random,
  count: number,
  links: Link[],
  locks: number,
  ends?: { start: number; exit: number },
): Graph {
  if (locks > count - 1) throw new Retry('more locks than ways between rooms');
  const next = neighbors(count, links);
  let { start, exit } = ends ?? { start: 0, exit: 0 };
  if (!ends) {
    // The two ends of the longest way through the tree.
    const furthest = (from: number) => {
      const far = distances(from, count, links);
      let best = from;
      for (let id = 1; id <= count; id++) if (far[id]! > far[best]!) best = id;
      return best;
    };
    start = furthest(random.int(1, count));
    exit = furthest(start);
    if (random.chance()) [start, exit] = [exit, start];
  }

  // The way to the exit, from the start.
  const cameBy = new Map<number, Link | undefined>([[start, undefined]]);
  for (const room of cameBy.keys())
    for (const link of next.get(room)!)
      if (!cameBy.has(otherEnd(link, room))) cameBy.set(otherEnd(link, room), link);
  const way: Link[] = [];
  for (let room = exit, link = cameBy.get(room); link; link = cameBy.get(room)) {
    way.unshift(link);
    room = otherEnd(link, room);
  }

  // One lock on the way to the exit, so it has to be opened; the others anywhere. The link next
  // to the start comes last: its key would be in the first room.
  const atStart = (link: Link) => link.a === start || link.b === start;
  const order = (list: Link[]) => {
    const mixed = random.shuffle(list);
    return [...mixed.filter((link) => !atStart(link)), ...mixed.filter(atStart)];
  };
  const locked = new Set<Link>();
  if (locks > 0 && way.length > 0) locked.add(order(way)[0]!);
  for (const link of order(links)) if (locked.size < locks) locked.add(link);
  if (locked.size < locks) throw new Retry('more locks than ways between rooms');

  // Zones in the order they open. The one with the exit opens as late as it can.
  const zones = new Array<number>(count + 1).fill(-1);
  const fill = (from: number, zone: number) => {
    zones[from] = zone;
    const queue = [from];
    for (const room of queue)
      for (const link of next.get(room)!) {
        const to = otherEnd(link, room);
        if (locked.has(link) || zones[to] !== -1) continue;
        zones[to] = zone;
        queue.push(to);
      }
  };
  fill(start, 0);
  for (let zone = 1; zone <= locks; zone++) {
    const open = [...locked].filter(
      (link) => link.lock === undefined && (zones[link.a] === -1) !== (zones[link.b] === -1),
    );
    const others = open.filter((link) => !way.includes(link));
    const link = random.pick(others.length > 0 ? others : open);
    link.lock = zone;
    fill(zones[link.a] === -1 ? link.a : link.b, zone);
  }

  // A key goes to the last zone opened before its lock when there is room, far from the way in.
  const far = distances(start, count, links);
  const keyRooms = [0];
  for (let lock = 1; lock <= locks; lock++) {
    const score = (room: number) =>
      (zones[room] === lock - 1 ? 100 : 0) +
      (next.get(room)!.length === 1 ? 20 : 0) +
      far[room]! -
      (keyRooms.includes(room) ? 50 : 0) -
      (room === start ? 200 : 0) -
      (room === exit ? 100 : 0);
    const rooms = [];
    for (let id = 1; id <= count; id++) if (zones[id]! < lock) rooms.push(id);
    const best = Math.max(...rooms.map(score));
    keyRooms.push(random.pick(rooms.filter((room) => score(room) >= best - 2)));
  }
  return { links, start, exit, zones, keyRooms };
}

/** Links added to a tree for loops: only inside a zone, so that no lock can be walked around. */
export function loopEdges(
  random: Random,
  graph: Graph,
  edges: readonly Edge[],
  chance: number,
): Edge[] {
  const joined = new Set(graph.links.map(({ a, b }) => `${Math.min(a, b)} ${Math.max(a, b)}`));
  return edges.filter(
    ({ a, b }) =>
      graph.zones[a] === graph.zones[b] &&
      !joined.has(`${Math.min(a, b)} ${Math.max(a, b)}`) &&
      random.chance(chance),
  );
}
