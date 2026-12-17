import { Random, TileGrid, type Projection, type TilemapFileObject } from '@blacklight/core';
import { planCave } from './cave';
import { checkLevel } from './check';
import type { Graph } from './graph';
import { planJoined, readTemplates } from './joined';
import {
  AROUND,
  CORRIDOR,
  LOCKED,
  Retry,
  ROCK,
  cellAt,
  distances,
  draw,
  neighbors,
  otherEnd,
  type Plan,
} from './plan';
import {
  Cells,
  type GenerateOptions,
  type GeneratedLevel,
  type LevelCell,
  type LevelKey,
  type LevelRecipe,
  type LevelRoom,
  type ObjectRule,
} from './recipe';
import { planRooms } from './rooms';
import { drawPlan } from './tiles';

/** Attempts before a recipe is said to be impossible. */
const ATTEMPTS = 80;
const PLACES = ['start', 'exit', 'key', 'door', 'lock', 'rooms', 'corridors', 'dead-ends'];

/**
 * Makes a level from a recipe and a seed. The same two give the same level on every machine, so a
 * game saves or sends the seed alone. Every room can be reached, and the key of a lock is never
 * behind it: both are checked before the level is returned.
 *
 * @throws Error when the recipe is wrong, or when what it asks for does not fit; the message says
 *   what to change.
 * @example
 * ```ts
 * import { Scene, loadTilemap } from '@blacklight/core';
 * import { generateLevel } from '@blacklight/procgen';
 * import dungeon from './dungeon.procgen.json';
 *
 * export default class Dungeon extends Scene<{ seed: number }> {
 *   static assets = ['./assets/'];
 *
 *   create({ seed }: { seed: number }) {
 *     const level = generateLevel(dungeon, { seed });
 *     const map = loadTilemap(this, level.map);
 *     this.camera.bounds = map.area;
 *   }
 * }
 * ```
 */
export function generateLevel(recipe: LevelRecipe, options: GenerateOptions): GeneratedLevel {
  checkRecipe(recipe);
  const { seed } = options;
  const templates = recipe.generator === 'joined' ? readTemplates(options.templates) : [];
  let reason = '';
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const random = new Random(`${seed}/${attempt}`);
      if (recipe.generator === 'joined') {
        const { plan, graph, map, spots } = planJoined(random, recipe, templates);
        return finish(recipe, seed, plan, graph, map, spots);
      }
      const { plan, graph } =
        recipe.generator === 'cave' ? planCave(random, recipe) : planRooms(random, recipe);
      // Tiles have their own numbers: changing how a level looks does not change its shape.
      const map = drawPlan(new Random(`${seed}/tiles`), plan, recipe.tiles!);
      return finish(recipe, seed, plan, graph, map, new Map());
    } catch (error) {
      if (!(error instanceof Retry)) throw error;
      reason = error.message;
    }
  }
  throw new Error(
    `No level fits this recipe after ${ATTEMPTS} attempts with the seed "${seed}": ${reason}. ${
      recipe.generator === 'joined'
        ? 'Give the rooms more openings, ask for fewer rooms or fewer locks.'
        : 'Make the map larger, the rooms smaller or fewer, or ask for fewer locks.'
    }`,
  );
}

function checkRecipe(recipe: LevelRecipe): void {
  const { generator, columns = 60, rows = 40, corridor = 1, locks = 0, rock = 0.45 } = recipe;
  if (!['rooms', 'cave', 'joined'].includes(generator))
    throw new Error(`There is no level generator "${generator}": use "rooms", "cave" or "joined".`);
  const whole = (name: string, value: number, least: number, most: number) => {
    if (!Number.isInteger(value) || value < least || value > most)
      throw new Error(`\`${name}\` is ${value}: use a whole number from ${least} to ${most}.`);
  };
  whole('locks', locks, 0, 20);
  for (const name of ['rooms', 'roomWidth', 'roomHeight'] as const) {
    const range = recipe[name];
    if (range === undefined) continue;
    const ends = typeof range === 'number' ? [range] : range;
    if (ends.length === 0 || ends.length > 2)
      throw new Error(`\`${name}\` is a number, or the least and the most: [5, 10].`);
    for (const end of ends) whole(name, end, name === 'rooms' ? 1 : 2, 500);
    if (ends.length === 2 && ends[0]! > ends[1]!)
      throw new Error(`\`${name}\` is [${ends.join(', ')}]: put the least first.`);
  }
  for (const rule of recipe.objects ?? [])
    if (!PLACES.includes(rule.at))
      throw new Error(
        `The objects "${rule.type}" are placed at "${rule.at}": use ${PLACES.map((p) => `"${p}"`).join(', ')}.`,
      );
  if (generator === 'joined') return;
  whole('columns', columns, 12, 1000);
  whole('rows', rows, 12, 1000);
  whole('corridor', corridor, 1, 3);
  for (const name of ['roomWidth', 'roomHeight'] as const) {
    const range = recipe[name] ?? 5;
    if ((typeof range === 'number' ? range : range[0]!) < corridor)
      throw new Error(`\`${name}\` is smaller than \`corridor\`: a corridor has to fit in a room.`);
  }
  if (!(rock >= 0.2 && rock <= 0.65)) throw new Error('`rock` goes from 0.2 to 0.65.');
  if (!recipe.tiles)
    throw new Error('The recipe has no `tiles`: give its tilesets, its `floor` and its `wall`.');
}

/** Places the objects and describes the level. */
function finish(
  recipe: LevelRecipe,
  seed: string | number,
  plan: Plan,
  graph: Graph,
  map: GeneratedLevel['map'],
  spots: Map<number, Map<string, LevelCell>>,
): GeneratedLevel {
  const { columns, rows, area, links, doors } = plan;
  // Objects too: adding a slime does not move the walls.
  const random = new Random(`${seed}/objects`);
  const count = plan.rooms.length;
  const ways = neighbors(count, links);
  const far = distances(graph.start, count, links);
  const indexOf = ({ column, row }: LevelCell) => row * columns + column;

  const doorway = new Set(doors.flatMap((door) => door.cells.map(indexOf)));
  const taken = new Set(doorway);
  const own = new Map<number, number[]>();
  const corridors: number[] = [];
  area.forEach((value, cell) => {
    if (value > 0) {
      if (!own.has(value)) own.set(value, []);
      own.get(value)!.push(cell);
    } else if (value <= CORRIDOR && !doorway.has(cell)) corridors.push(cell);
  });
  const around = (cell: number) =>
    AROUND.map(([dc, dr]) => {
      const column = (cell % columns) + dc;
      const row = Math.floor(cell / columns) + dr;
      return column < 0 || row < 0 || column >= columns || row >= rows
        ? -1
        : row * columns + column;
    });
  /** Floor on every side: nothing placed there can close a way. */
  const clear = (cell: number) =>
    around(cell).every((c) => c >= 0 && area[c] !== ROCK && !doorway.has(c));
  const roomCells = (room: number) => {
    const free = own.get(room)?.filter((cell) => !taken.has(cell)) ?? [];
    const best = free.filter(clear);
    return best.length > 0 ? best : free;
  };
  const middleOf = (id: number): number => {
    const room = plan.rooms[id - 1]!;
    const x = room.column + (room.columns - 1) / 2;
    const y = room.row + (room.rows - 1) / 2;
    let best = -1;
    let least = Infinity;
    for (const cell of roomCells(id)) {
      const away = Math.abs((cell % columns) - x) + Math.abs(Math.floor(cell / columns) - y);
      if (away < least) [best, least] = [cell, away];
    }
    if (best < 0) throw new Retry(`room ${id} has no free cell`);
    return best;
  };
  const special = (room: number, spot: string, otherwise: () => number): LevelCell => {
    const given = spots.get(room)?.get(spot);
    const cell = given ? indexOf(given) : otherwise();
    taken.add(cell);
    return cellAt(cell, columns);
  };

  const centers = plan.rooms.map((room) => cellAt(middleOf(room.id), columns));
  const start = special(graph.start, 'start', () => middleOf(graph.start));
  const exit =
    graph.exit === graph.start
      ? special(graph.exit, 'exit', () => random.pick(some(roomCells(graph.exit))))
      : special(graph.exit, 'exit', () => middleOf(graph.exit));
  const keys: LevelKey[] = graph.keyRooms.slice(1).map((room, i) => ({
    lock: i + 1,
    room,
    cell: special(room, 'key', () => random.pick(some(roomCells(room)))),
  }));

  const rooms: LevelRoom[] = plan.rooms.map((room, i) => ({
    id: room.id,
    column: room.column,
    row: room.row,
    columns: room.columns,
    rows: room.rows,
    center: centers[i]!,
    role: room.id === graph.start ? 'start' : room.id === graph.exit ? 'exit' : 'room',
    distance: far[room.id]!,
    locks: graph.zones[room.id]!,
    to: ways
      .get(room.id)!
      .map((link) => otherEnd(link, room.id))
      .sort((a, b) => a - b),
    ...(room.template !== undefined && { template: room.template }),
  }));
  const level: GeneratedLevel = {
    seed,
    map,
    columns,
    rows,
    cells: Array.from(area, (value, cell) =>
      doorway.has(cell) && value !== ROCK
        ? Cells.door
        : value === ROCK
          ? Cells.blocked
          : value > 0
            ? Cells.room
            : value === LOCKED
              ? Cells.door
              : Cells.corridor,
    ),
    rooms,
    doors,
    keys,
    start,
    exit,
  };

  // The objects of the recipe.
  const grid = new TileGrid({
    columns,
    rows,
    cellWidth: map.cellWidth,
    cellHeight: map.cellHeight,
    projection: map.projection as Projection,
  });
  let id = Math.max(0, ...map.layers.flatMap((l) => (l.objects ?? []).map((o) => o.id)));
  const objects: TilemapFileObject[] = [];
  const named = new Set<ObjectRule>();
  const add = (rule: ObjectRule, cells: LevelCell[], more?: { lock?: number; facing?: string }) => {
    const properties = { ...rule.properties, ...more };
    const first = grid.center(cells[0]!.column, cells[0]!.row);
    const last = grid.center(cells.at(-1)!.column, cells.at(-1)!.row);
    const flat = grid.projection === 'orthogonal' && more?.facing;
    objects.push({
      id: ++id,
      ...(rule.name && !named.has(rule) && { name: rule.name }),
      type: rule.type,
      ...(flat
        ? {
            shape: 'rectangle',
            x: first.x - map.cellWidth / 2,
            y: first.y - map.cellHeight / 2,
            width: last.x - first.x + map.cellWidth,
            height: last.y - first.y + map.cellHeight,
          }
        : { shape: 'point', x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 }),
      ...(Object.keys(properties).length > 0 && { properties }),
    });
    named.add(rule);
  };
  for (const rule of recipe.objects ?? []) {
    const { at } = rule;
    if (at === 'start') add(rule, [start]);
    else if (at === 'exit') add(rule, [exit]);
    else if (at === 'key') for (const { lock, cell } of keys) add(rule, [cell], { lock });
    else if (at === 'door' || at === 'lock') {
      for (const { cells, facing, lock } of doors)
        if ((lock !== undefined) === (at === 'lock'))
          add(rule, cells, { facing, ...(lock !== undefined && { lock }) });
    } else if (at === 'corridors') {
      const free = random.shuffle(corridors.filter((cell) => !taken.has(cell)));
      for (const cell of free.slice(0, draw(random, rule.count ?? 1))) {
        taken.add(cell);
        add(rule, [cellAt(cell, columns)]);
      }
    } else {
      for (const room of rooms) {
        if (room.role === 'start' || room.distance < (rule.from ?? 0)) continue;
        if (at === 'dead-ends' && (room.role === 'exit' || room.to.length !== 1)) continue;
        if (!random.chance(rule.chance ?? 1)) continue;
        for (let n = draw(random, rule.count ?? 1); n > 0; n--) {
          const free = roomCells(room.id);
          if (free.length === 0) break;
          const cell = random.pick(free);
          taken.add(cell);
          add(rule, [cellAt(cell, columns)]);
        }
      }
    }
  }
  if (objects.length > 0) {
    const layer = map.layers.find((l) => l.type === 'objects' && l.name === 'objects');
    if (layer) layer.objects!.push(...objects);
    else map.layers.push({ type: 'objects', name: 'objects', objects });
  }
  if (recipe.properties) map.properties = { ...map.properties, ...recipe.properties };

  const problems = checkLevel(level);
  if (problems.length > 0) throw new Retry(problems[0]);
  return level;
}

function some(cells: number[]): number[] {
  if (cells.length === 0) throw new Retry('a room has no free cell');
  return cells;
}
