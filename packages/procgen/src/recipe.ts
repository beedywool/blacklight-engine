import type { MapProperties, TilemapFile, TilemapFileTileset } from '@blacklight/core';

/** A number, or `[least, most]` to draw one between them, both included. */
export type Range = number | number[];

/**
 * Tiles to fill with: a tile number of the map, several to choose from, or the name of a terrain of
 * a tileset, whose borders and corners then come by themselves.
 */
export type TileChoice = number | number[] | string;

/** How a generated level is drawn. */
export interface LevelTiles {
  /** Tilesets, as in a `.tilemap.json`. */
  tilesets: TilemapFileTileset[];
  /** Tiles of the ground, drawn under everything. */
  floor: TileChoice;
  /** Tiles of the walls. They block. */
  wall: TileChoice;
  /** Width of a cell in pixels. @defaultValue the tile width of the first tileset */
  cellWidth?: number;
  /** Height of a cell in pixels. @defaultValue the tile height of the first tileset */
  cellHeight?: number;
  /** @defaultValue `'orthogonal'` */
  projection?: 'orthogonal' | 'isometric' | (string & {});
  /** Cells of wall kept around the floor; the rest is empty. @defaultValue everywhere */
  wallThickness?: number;
  /** Height of the walls in pixels, for isometric maps. @defaultValue `0` */
  wallHeight?: number;
}

/** Objects to place in a generated level. */
export interface ObjectRule {
  /** Type of the map objects: an object of the game, or a word `loadTilemap`'s `on` handles. */
  type: string;
  /**
   * Where: `'start'` and `'exit'` (one), `'key'` (one for each lock), `'door'` (every doorway
   * without a lock), `'lock'` (every locked door), `'rooms'`, `'corridors'`, or `'dead-ends'`
   * (rooms with one way in, the start and the exit aside).
   */
  at:
    | 'start'
    | 'exit'
    | 'key'
    | 'door'
    | 'lock'
    | 'rooms'
    | 'corridors'
    | 'dead-ends'
    | (string & {});
  /** How many: in each room, or in all for corridors. @defaultValue `1` */
  count?: Range;
  /** Chance from 0 to 1 that a room has any. @defaultValue `1` */
  chance?: number;
  /** Rooms at least this many rooms away from the start. @defaultValue `0`, the start room left out */
  from?: number;
  /** Name of the first one, which becomes a tag. */
  name?: string;
  /** Properties of each one. Keys and locked doors also get `lock`, the number they share. */
  properties?: MapProperties;
}

/** Fields every recipe has. */
interface RecipeBase {
  /** Path or URL of the JSON Schema, for editors; ignored by the engine. */
  $schema?: string;
  /** Locked doors, each with its key before it. @defaultValue `0` */
  locks?: number;
  /** Chance from 0 to 1 of a second way between neighbors, so a level has loops. @defaultValue `0.15` */
  loops?: number;
  /** What to place in the level. */
  objects?: ObjectRule[];
  /** Properties of the map. */
  properties?: MapProperties;
}

/**
 * How to make a level: the content of a `.procgen.json` file, or an object written in code.
 *
 * @example
 * ```json
 * {
 *   "generator": "rooms",
 *   "columns": 60, "rows": 40,
 *   "rooms": [8, 12], "roomWidth": [5, 11], "roomHeight": [5, 8],
 *   "locks": 1,
 *   "tiles": {
 *     "tilesets": [{ "image": "dungeon", "tileWidth": 16, "tileHeight": 16 }],
 *     "floor": [1, 2], "wall": 5
 *   },
 *   "objects": [
 *     { "type": "Hero", "at": "start" },
 *     { "type": "Stairs", "at": "exit" },
 *     { "type": "Key", "at": "key" },
 *     { "type": "LockedDoor", "at": "lock" },
 *     { "type": "Slime", "at": "rooms", "count": [0, 3] }
 *   ]
 * }
 * ```
 */
export interface LevelRecipe extends RecipeBase {
  /** `'rooms'`: rooms and corridors. `'cave'`: caves. `'joined'`: rooms drawn by hand, joined. */
  generator: 'rooms' | 'cave' | 'joined' | (string & {});
  /** Rooms and caves: width in cells. */
  columns?: number;
  /** Rooms and caves: height in cells. */
  rows?: number;
  /** How many rooms. For a cave: how many chambers at least. @defaultValue `[6, 10]`, a cave `1` */
  rooms?: Range;
  /** Rooms: width of a room in cells. @defaultValue `[5, 10]` */
  roomWidth?: Range;
  /** Rooms: height of a room in cells. @defaultValue `[5, 8]` */
  roomHeight?: Range;
  /** Rooms: width of the corridors in cells, 1 to 3. @defaultValue `1` */
  corridor?: number;
  /** Caves: part of the cells that start as rock, 0.3 (open) to 0.55 (narrow). @defaultValue `0.45` */
  rock?: number;
  /** Rooms and caves: how the level is drawn. */
  tiles?: LevelTiles;
  /**
   * Joined rooms: the files they are drawn in, for the preview of VS Code. `*` stands for any name:
   * `['./rooms/*.tilemap.json']`.
   */
  templates?: string[];
}

/** What {@link generateLevel} needs besides the recipe. */
export interface GenerateOptions {
  /** Same seed, same level, on every machine. A number or any text. */
  seed: string | number;
  /**
   * Joined rooms: the maps, by name. `import.meta.glob('./rooms/*.tilemap.json', { eager: true,
   * import: 'default' })` gives them all.
   */
  templates?: Record<string, unknown>;
}

/** A cell of a level. */
export interface LevelCell {
  /** Column, from 0. */
  column: number;
  /** Row, from 0. */
  row: number;
}

/** A room of a generated level; for a cave, a chamber. */
export interface LevelRoom {
  /** Number of the room, from 1. */
  id: number;
  /** Left column. */
  column: number;
  /** Top row. */
  row: number;
  /** Width in cells. */
  columns: number;
  /** Height in cells. */
  rows: number;
  /** A free cell near the middle. */
  center: LevelCell;
  /** `'start'`, `'exit'` or `'room'`. */
  role: 'start' | 'exit' | 'room';
  /** Rooms to cross from the start, by the shortest way. */
  distance: number;
  /** Locks opened before getting in. */
  locks: number;
  /** Ids of the rooms it leads to. */
  to: number[];
  /** Name of the hand-made room, for joined rooms. */
  template?: string;
}

/** A doorway of a generated level. */
export interface LevelDoor {
  /** Cells it takes. */
  cells: LevelCell[];
  /** Room it opens into. */
  room: number;
  /** Which way it is crossed. */
  facing: 'horizontal' | 'vertical';
  /** Number of the lock, when it has one. */
  lock?: number;
}

/** Where the key of a lock is. */
export interface LevelKey {
  /** Number of the lock it opens. */
  lock: number;
  /** Room it is in. */
  room: number;
  /** Its cell. */
  cell: LevelCell;
}

/** Content of a cell in {@link GeneratedLevel.cells}. */
export const Cells = {
  /** Wall or nothing: no way through. */
  blocked: 0,
  /** Floor of a room. */
  room: 1,
  /** Floor of a corridor or a tunnel. */
  corridor: 2,
  /** A doorway. */
  door: 3,
} as const;

/** A level made by {@link generateLevel}: a map to show and what the game may want to know. */
export interface GeneratedLevel {
  /** Seed it was made with. */
  seed: string | number;
  /** The map, for `loadTilemap`: tile layers `floor` and `walls`, object layer `objects`. */
  map: TilemapFile;
  /** Width in cells. */
  columns: number;
  /** Height in cells. */
  rows: number;
  /** What each cell is, row by row: a value of {@link Cells}. For a minimap. */
  cells: number[];
  /** The rooms, in the order of their ids. */
  rooms: LevelRoom[];
  /** Every doorway. */
  doors: LevelDoor[];
  /** The keys, by lock number. */
  keys: LevelKey[];
  /** Where the level starts. */
  start: LevelCell;
  /** Where it ends: the room furthest from the start. */
  exit: LevelCell;
}
