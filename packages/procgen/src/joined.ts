// Rooms drawn by hand, put side by side so that their openings meet.
import {
  TileGrid,
  type Projection,
  type Random,
  type TilemapFile,
  type TilemapFileLayer,
  type TilemapFileObject,
  type TilemapFileTileset,
} from '@blacklight/core';
import { lockTree, type Graph } from './graph';
import { distances, draw, LOCKED, Retry, ROCK, type Link, type Plan } from './plan';
import type { LevelCell, LevelRecipe } from './recipe';
import { blocks, splitTile } from './tiles';

type Side = 'top' | 'right' | 'bottom' | 'left';
const OPPOSITE: Record<Side, Side> = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' };
const STEP: Record<Side, [number, number]> = {
  top: [0, -1],
  right: [1, 0],
  bottom: [0, 1],
  left: [-1, 0],
};

/** An opening on the edge of a hand-made room. */
interface Connector {
  side: Side;
  /** First cell, the top or the left one. */
  column: number;
  row: number;
  /** Cells wide. */
  width: number;
  /** Only openings of the same kind meet. */
  kind: string;
}

/** A hand-made room, read once. */
export interface Template {
  name: string;
  file: TilemapFile;
  role: 'start' | 'exit' | 'room';
  weight: number;
  max: number;
  connectors: Connector[];
  /** Cells one can stand on. */
  walkable: boolean[];
  /** Cells with a tile. */
  filled: boolean[];
}

interface Placed {
  template: Template;
  column: number;
  row: number;
}

/** A level made of hand-made rooms, before its objects are placed. */
export interface JoinedPlan {
  plan: Plan;
  graph: Graph;
  map: TilemapFile;
  /** Cells the rooms themselves give for the start, the exit or a key, by room. */
  spots: Map<number, Map<string, LevelCell>>;
}

/** Reads the hand-made rooms and says what is wrong with them. */
export function readTemplates(templates: Record<string, unknown> | undefined): Template[] {
  const names = Object.keys(templates ?? {}).sort();
  if (names.length === 0)
    throw new Error(
      "A recipe with the generator \"joined\" needs its rooms: generateLevel(recipe, { seed, templates: import.meta.glob('./rooms/*.tilemap.json', { eager: true, import: 'default' }) }).",
    );
  const out = names.map((name) => readTemplate(name, templates![name] as TilemapFile));
  const [first] = out;
  for (const { name, file } of out)
    for (const key of ['cellWidth', 'cellHeight'] as const)
      if (file[key] !== first!.file[key])
        throw new Error(
          `The room "${name}" has a ${key} of ${file[key]} and "${first!.name}" one of ${first!.file[key]}: rooms joined together need cells of the same size.`,
        );
  if (!out.some((t) => t.role === 'room'))
    throw new Error('Every room is a start or an exit: add one without the map property `role`.');
  return out;
}

function readTemplate(name: string, file: TilemapFile): Template {
  const { columns, rows } = file;
  if (!Array.isArray(file?.layers))
    throw new Error(`The room "${name}" is not a map with \`layers\`: open it in the map editor.`);
  if (file.projection === 'staggered')
    throw new Error(`The room "${name}" is staggered: use orthogonal or isometric cells.`);
  const grid = gridOf(file);
  const cells = columns * rows;
  const filled = new Array<boolean>(cells).fill(false);
  const walkable = new Array<boolean>(cells).fill(false);
  for (let cell = 0; cell < cells; cell++) {
    const values = file.layers.flatMap((layer) => {
      const value = layer.type === 'tiles' ? layer.tiles?.[cell] : 0;
      return value ? [[layer, value] as const] : [];
    });
    filled[cell] = values.length > 0;
    walkable[cell] =
      values.length > 0 && !values.some(([layer, value]) => blocks(file.tilesets, layer, value));
  }
  const connectors: Connector[] = [];
  for (const layer of file.layers)
    for (const object of layer.objects ?? [])
      if (object.type === 'connector') connectors.push(readConnector(name, file, grid, object));
  if (connectors.length === 0)
    throw new Error(
      `The room "${name}" has no opening: place objects of type "connector" on the cells of its edge that lead out.`,
    );
  const template: Template = {
    name,
    file,
    role: role(name, file.properties?.role),
    weight: typeof file.properties?.weight === 'number' ? file.properties.weight : 1,
    max: typeof file.properties?.max === 'number' ? file.properties.max : Infinity,
    connectors,
    walkable,
    filled,
  };
  checkWays(template);
  return template;
}

function role(name: string, value: unknown): Template['role'] {
  if (value === undefined || value === 'room') return 'room';
  if (value === 'start' || value === 'exit') return value;
  throw new Error(
    `The room "${name}" has the role ${JSON.stringify(value)}: use "start" or "exit".`,
  );
}

const gridOf = (file: TilemapFile) =>
  new TileGrid({
    columns: file.columns,
    rows: file.rows,
    cellWidth: file.cellWidth,
    cellHeight: file.cellHeight,
    projection: file.projection as Projection | undefined,
  });

function readConnector(
  name: string,
  file: TilemapFile,
  grid: TileGrid,
  object: TilemapFileObject,
): Connector {
  const { columns, rows } = file;
  const { width = 0, height = 0 } = object;
  // The middle of the first cell of an area drawn over several.
  const { column, row } = grid.cellAt(
    object.x + Math.min(width, file.cellWidth) / 2,
    object.y + Math.min(height, file.cellHeight) / 2,
  );
  const wide = Math.max(1, Math.round(width / file.cellWidth));
  const high = Math.max(1, Math.round(height / file.cellHeight));
  const given = object.properties?.side;
  const touched: Side[] = [];
  if (row === 0 && high === 1) touched.push('top');
  if (row + high === rows && high === 1) touched.push('bottom');
  if (column === 0 && wide === 1) touched.push('left');
  if (column + wide === columns && wide === 1) touched.push('right');
  const side = touched.find((s) => s === given) ?? touched[0];
  if (!side || !grid.contains(column, row))
    throw new Error(
      `A connector of the room "${name}" is at cell ${column}, ${row}, which is not on the edge of the map (${columns} × ${rows} cells). Move it to the last cell before the outside.`,
    );
  const cells = object.properties?.cells;
  const along = side === 'top' || side === 'bottom' ? wide : high;
  return {
    side,
    column,
    row,
    width: typeof cells === 'number' ? cells : along,
    kind: typeof object.properties?.kind === 'string' ? object.properties.kind : '',
  };
}

/** Cells of an opening. */
const openingOf = ({ side, column, row, width }: Connector): LevelCell[] =>
  Array.from({ length: width }, (_, i) =>
    side === 'top' || side === 'bottom' ? { column: column + i, row } : { column, row: row + i },
  );

/** The cell beside an opening whose tiles close it. */
function besideOf(template: Template, connector: Connector): LevelCell | undefined {
  const flat = connector.side === 'top' || connector.side === 'bottom';
  const { columns, rows } = template.file;
  const before = {
    column: connector.column - (flat ? 1 : 0),
    row: connector.row - (flat ? 0 : 1),
  };
  const after = {
    column: connector.column + (flat ? connector.width : 0),
    row: connector.row + (flat ? 0 : connector.width),
  };
  return [before, after].find(
    (c) =>
      c.column >= 0 &&
      c.row >= 0 &&
      c.column < columns &&
      c.row < rows &&
      !template.walkable[c.row * columns + c.column],
  );
}

/** Every opening can be walked to from the others, and closed when nothing is behind it. */
function checkWays(template: Template): void {
  const { name, connectors, walkable, file } = template;
  const { columns } = file;
  const first = openingOf(connectors[0]!)[0]!;
  const seen = new Set<number>();
  const queue = [first.row * columns + first.column];
  for (const cell of queue) {
    if (seen.has(cell) || !walkable[cell]) continue;
    seen.add(cell);
    if (cell % columns > 0) queue.push(cell - 1);
    if (cell % columns < columns - 1) queue.push(cell + 1);
    queue.push(cell - columns, cell + columns);
  }
  for (const connector of connectors) {
    for (const { column, row } of openingOf(connector)) {
      const cell = row * columns + column;
      if (!walkable[cell])
        throw new Error(
          `The connector at cell ${column}, ${row} of the room "${name}" is on a tile that blocks, or on nothing. Draw the room open there: an opening that leads nowhere is closed with the tiles beside it.`,
        );
      if (!seen.has(cell))
        throw new Error(
          `In the room "${name}", nobody can walk from the connector at cell ${first.column}, ${first.row} to the one at ${column}, ${row}.`,
        );
    }
    if (!besideOf(template, connector))
      throw new Error(
        `The connector at cell ${connector.column}, ${connector.row} of the room "${name}" has no wall beside it on the edge: its tiles close the opening when it leads nowhere.`,
      );
  }
}

/** Grows a level from its first room, one opening at a time. */
export function planJoined(random: Random, recipe: LevelRecipe, templates: Template[]): JoinedPlan {
  const { locks = 0, loops = 0.15 } = recipe;
  const range = recipe.rooms ?? [6, 10];
  const wanted = draw(random, range);
  const least = typeof range === 'number' ? range : range[0]!;
  const placed: Placed[] = [];
  const used = new Map<Template, number>();
  const owner = new Map<string, number>();
  const at = (column: number, row: number) => `${column} ${row}`;
  const open: { room: number; connector: Connector }[] = [];
  const links: (Link & { door: LevelCell[]; facing: 'horizontal' | 'vertical' })[] = [];

  const free = (template: Template, column: number, row: number) =>
    template.filled.every(
      (filled, i) =>
        !filled ||
        !owner.has(
          at(column + (i % template.file.columns), row + Math.floor(i / template.file.columns)),
        ),
    );
  const put = (template: Template, column: number, row: number): number => {
    const room = placed.push({ template, column, row });
    used.set(template, (used.get(template) ?? 0) + 1);
    template.filled.forEach((filled, i) => {
      if (filled)
        owner.set(
          at(column + (i % template.file.columns), row + Math.floor(i / template.file.columns)),
          room,
        );
    });
    for (const connector of template.connectors) open.push({ room, connector });
    return room;
  };
  const link = (a: { room: number; connector: Connector }, b: typeof a) => {
    // The doorway is in the room further from the start.
    const { column, row } = placed[b.room - 1]!;
    links.push({
      a: a.room,
      b: b.room,
      door: openingOf(b.connector).map((c) => ({ column: c.column + column, row: c.row + row })),
      facing:
        b.connector.side === 'left' || b.connector.side === 'right' ? 'horizontal' : 'vertical',
    });
    for (const end of [a, b])
      open.splice(
        open.findIndex((o) => o.room === end.room && o.connector === end.connector),
        1,
      );
  };
  /** Puts one of the rooms against an opening. */
  const extend = (from: (typeof open)[number], choices: Template[]): boolean => {
    const { column, row } = placed[from.room - 1]!;
    const [dc, dr] = STEP[from.connector.side];
    const options = choices.flatMap((template) =>
      template.connectors
        .filter(
          (c) =>
            c.side === OPPOSITE[from.connector.side] &&
            c.width === from.connector.width &&
            c.kind === from.connector.kind,
        )
        .map((connector) => ({ template, connector })),
    );
    while (options.length > 0) {
      // Drawn by weight, without powers: those differ between machines.
      let left = random.next() * options.reduce((sum, o) => sum + o.template.weight, 0);
      let pick = options.findIndex((o) => (left -= o.template.weight) < 0);
      if (pick < 0) pick = options.length - 1;
      const [{ template, connector }] = options.splice(pick, 1) as [(typeof options)[number]];
      const x = column + from.connector.column + dc - connector.column;
      const y = row + from.connector.row + dr - connector.row;
      if (!free(template, x, y)) continue;
      const room = put(template, x, y);
      link(from, { room, connector });
      return true;
    }
    return false;
  };

  const available = () => templates.filter((t) => t.role === 'room' && (used.get(t) ?? 0) < t.max);
  const starts = templates.filter((t) => t.role === 'start');
  const exits = templates.filter((t) => t.role === 'exit');
  put(random.pick(starts.length > 0 ? starts : available()), 0, 0);
  const dead: typeof open = [];
  const inside = wanted - (exits.length > 0 ? 1 : 0);
  while (placed.length < inside && open.length > 0) {
    const from = random.pick(open);
    if (!extend(from, available())) {
      open.splice(open.indexOf(from), 1);
      dead.push(from);
    }
  }
  open.push(...dead);
  if (exits.length > 0) {
    const far = distances(1, placed.length, links);
    const order = random.shuffle(open).sort((x, y) => far[y.room]! - far[x.room]!);
    if (!order.some((from) => extend(from, exits))) throw new Retry('the exit does not fit');
  }
  if (placed.length < least) throw new Retry('the rooms do not fit');

  const count = placed.length;
  const far = distances(1, count, links);
  let exit = exits.length > 0 ? count : 1;
  if (exits.length === 0) for (let id = 1; id <= count; id++) if (far[id]! > far[exit]!) exit = id;
  const graph = lockTree(random, count, links, locks, { start: 1, exit });

  // Openings that happen to meet: a loop, or closed.
  for (const a of [...open])
    for (const b of [...open]) {
      if (a.room >= b.room || a.connector.side !== OPPOSITE[b.connector.side]) continue;
      if (!open.includes(a) || !open.includes(b)) continue;
      if (a.connector.width !== b.connector.width || a.connector.kind !== b.connector.kind)
        continue;
      const [dc, dr] = STEP[a.connector.side];
      const pa = placed[a.room - 1]!;
      const pb = placed[b.room - 1]!;
      if (
        pa.column + a.connector.column + dc === pb.column + b.connector.column &&
        pa.row + a.connector.row + dr === pb.row + b.connector.row &&
        graph.zones[a.room] === graph.zones[b.room] &&
        random.chance(loops)
      )
        link(a, b);
    }
  return assemble(placed, links, open, graph);
}

/** Draws the rooms into one map. */
function assemble(
  placed: Placed[],
  links: (Link & { door: LevelCell[]; facing: 'horizontal' | 'vertical' })[],
  open: { room: number; connector: Connector }[],
  graph: Graph,
): JoinedPlan {
  const left = Math.min(...placed.map((p) => p.column));
  const top = Math.min(...placed.map((p) => p.row));
  const columns = Math.max(...placed.map((p) => p.column + p.template.file.columns)) - left;
  const rows = Math.max(...placed.map((p) => p.row + p.template.file.rows)) - top;
  const first = placed[0]!.template.file;
  const { tilesets, renumber } = mergeTilesets(placed.map((p) => p.template));
  const map: TilemapFile = {
    projection: first.projection ?? 'orthogonal',
    columns,
    rows,
    cellWidth: first.cellWidth,
    cellHeight: first.cellHeight,
    tilesets,
    layers: [],
  };
  const grid = gridOf(map);
  const layers = new Map<string, TilemapFileLayer>();
  const area = new Int32Array(columns * rows).fill(ROCK);
  const spots: JoinedPlan['spots'] = new Map();
  let id = 0;
  let raised = false;
  const heights = new Array<number>(columns * rows).fill(0);

  placed.forEach(({ template, ...place }, i) => {
    const { file } = template;
    const room = i + 1;
    const column = place.column - left;
    const row = place.row - top;
    const own = gridOf(file);
    const to = (cell: number) =>
      (row + Math.floor(cell / file.columns)) * columns + column + (cell % file.columns);
    template.walkable.forEach((walkable, cell) => {
      if (walkable) area[to(cell)] = room;
    });
    file.heights?.forEach((height, cell) => {
      if (height) raised = true;
      if (template.filled[cell]) heights[to(cell)] = height;
    });
    // What the cells of the openings that lead nowhere are closed with.
    const closed = new Map<number, number>();
    for (const end of open) {
      if (end.room !== room) continue;
      const beside = besideOf(template, end.connector)!;
      for (const cell of openingOf(end.connector)) {
        const index = cell.row * file.columns + cell.column;
        closed.set(index, beside.row * file.columns + beside.column);
        area[to(index)] = ROCK;
      }
    }
    for (const layer of file.layers) {
      let target = layers.get(layer.name);
      if (!target) {
        target = {
          ...layer,
          ...(layer.type === 'tiles'
            ? { tiles: new Array<number>(columns * rows).fill(0) }
            : { objects: [] }),
        };
        layers.set(layer.name, target);
      }
      if (target.type !== layer.type)
        throw new Error(
          `The layer "${layer.name}" holds ${layer.type} in the room "${template.name}" and ${target.type} in another one: rename it.`,
        );
      layer.tiles?.forEach((value, cell) => {
        const tile = layer.tiles![closed.get(cell) ?? cell]!;
        if (tile || value) target.tiles![to(cell)] = renumber(template, tile);
      });
      for (const object of layer.objects ?? []) {
        if (object.type === 'connector') continue;
        const cell = own.cellAt(
          object.x + (object.width ?? 0) / 2,
          object.y + (object.height ?? 0) / 2,
        );
        const moved = { column: cell.column + column, row: cell.row + row };
        if (object.type === 'spot') {
          if (!spots.has(room)) spots.set(room, new Map());
          spots.get(room)!.set(object.name ?? '', moved);
          continue;
        }
        const was = own.center(cell.column, cell.row);
        const now = grid.center(moved.column, moved.row);
        target.objects!.push({
          ...object,
          id: ++id,
          x: object.x + now.x - was.x,
          y: object.y + now.y - was.y,
          ...(object.tile && { tile: renumber(template, object.tile) }),
        });
      }
    }
  });
  map.layers = [...layers.values()];
  if (raised) map.heights = heights;

  const doors = links.map(({ door, facing, b, a, lock }) => {
    const cells = door.map((cell) => ({ column: cell.column - left, row: cell.row - top }));
    if (lock !== undefined)
      for (const { column, row } of cells) area[row * columns + column] = LOCKED;
    const behind = graph.zones[a]! > graph.zones[b]! ? a : b;
    return { cells, room: behind, facing, ...(lock !== undefined && { lock }) };
  });
  const rooms = placed.map(({ template, column, row }, i) => ({
    id: i + 1,
    column: column - left,
    row: row - top,
    columns: template.file.columns,
    rows: template.file.rows,
    template: template.name,
  }));
  return {
    plan: {
      columns,
      rows,
      area,
      rooms,
      links: links.map(({ a, b, lock }) => ({ a, b, lock })),
      doors,
    },
    graph,
    map,
    spots,
  };
}

/** One list of tilesets for every room: the same ones are shared, whatever their numbers. */
function mergeTilesets(templates: Template[]): {
  tilesets: TilemapFileTileset[];
  renumber: (template: Template, value: number) => number;
} {
  const content = ({ firstTile: _, ...rest }: TilemapFileTileset) => JSON.stringify(rest);
  const unique = [...new Set(templates)];
  // The size of the images is not known here: a tileset is as long as the highest tile used.
  const longest = new Map<string, number>();
  for (const { file } of unique)
    for (const layer of file.layers)
      for (const value of [
        ...(layer.tiles ?? []),
        ...(layer.objects ?? []).map((o) => o.tile ?? 0),
      ]) {
        const found = splitTile(file.tilesets, value);
        if (!found) continue;
        const key = content(found.tileset);
        longest.set(key, Math.max(longest.get(key) ?? 1, found.local));
      }
  const tilesets: TilemapFileTileset[] = [];
  const first = new Map<string, number>();
  let next = 1;
  for (const { file } of unique)
    for (const tileset of file.tilesets) {
      const key = content(tileset);
      if (first.has(key)) continue;
      // The numbers of the first room stay as they are.
      const at = Math.max(next, file === unique[0]!.file ? (tileset.firstTile ?? 1) : 1);
      first.set(key, at);
      tilesets.push({ ...tileset, firstTile: at });
      next = at + (longest.get(key) ?? 1);
    }
  return {
    tilesets,
    renumber: ({ file }, value) => {
      const found = splitTile(file.tilesets, value);
      return found ? first.get(content(found.tileset))! + found.local - 1 + found.flips : 0;
    },
  };
}
