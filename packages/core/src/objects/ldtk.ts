import type { AssetKey } from '../register';
import type {
  TilemapFile,
  TilemapFileLayer,
  TilemapFileObject,
  TilemapFileTileset,
} from './map-file';
import { writeTile, type MapProperties, type MapPropertyValue } from './tilemap';

/** A custom field of a level or an entity in LDtk. */
export interface LdtkField {
  /** Field name. */
  __identifier: string;
  /** `Int`, `Bool`, `Point`, `EntityRef`, `Array<Int>`… */
  __type: string;
  /** Value; its form depends on the type. */
  __value?: unknown;
}

/** A tile drawn in an LDtk layer. */
export interface LdtkTile {
  /** Position in the layer, in pixels: `[x, y]`. */
  px: number[];
  /** Number of the tile in its tileset, from 0. */
  t: number;
  /** Mirrored: 1 left to right, 2 top to bottom, 3 both. */
  f?: number;
  /** Opacity, 0 to 1. */
  a?: number;
}

/** An entity placed in an LDtk level. */
export interface LdtkEntity {
  /** Unique id. */
  iid: string;
  /** Name of the entity. */
  __identifier: string;
  /** Point of the entity its position is measured at: `[0.5, 1]` is the middle of its feet. */
  __pivot?: number[];
  /** Position in the level, in pixels: `[x, y]`. */
  px: number[];
  /** Width in pixels. */
  width: number;
  /** Height in pixels. */
  height: number;
  /** Custom fields. */
  fieldInstances?: LdtkField[];
}

/** A layer of an LDtk level. */
export interface LdtkLayer {
  /** Layer name. */
  __identifier: string;
  /** `IntGrid`, `Entities`, `Tiles` or `AutoLayer`. */
  __type: string;
  /** Width in cells. */
  __cWid: number;
  /** Height in cells. */
  __cHei: number;
  /** Size of a cell in pixels. */
  __gridSize: number;
  /** 0 to 1. */
  __opacity?: number;
  /** Horizontal offset in pixels. */
  __pxTotalOffsetX?: number;
  /** Vertical offset in pixels. */
  __pxTotalOffsetY?: number;
  /** Tileset drawn with. */
  __tilesetDefUid?: number | null;
  /** Definition of the layer. */
  layerDefUid: number;
  /** Shown in LDtk. */
  visible?: boolean;
  /** Values of an IntGrid layer, row by row; 0 for none. */
  intGridCsv?: number[];
  /** Tiles placed by the rules, back to front. */
  autoLayerTiles?: LdtkTile[];
  /** Tiles placed by hand, back to front. */
  gridTiles?: LdtkTile[];
  /** Entities of an entity layer. */
  entityInstances?: LdtkEntity[];
}

/** A level of an LDtk project. */
export interface LdtkLevel {
  /** Unique id. */
  iid: string;
  /** Level name. */
  identifier: string;
  /** Position in the world, in pixels. */
  worldX: number;
  /** Position in the world, in pixels. */
  worldY: number;
  /** Floor of the world the level is on. */
  worldDepth?: number;
  /** Width in pixels. */
  pxWid: number;
  /** Height in pixels. */
  pxHei: number;
  /** Background color. */
  __bgColor?: string;
  /** Layers, front to back; `null` when levels are saved in their own files. */
  layerInstances?: LdtkLayer[] | null;
  /** Path of the level's own file, with "Save levels separately". */
  externalRelPath?: string | null;
  /** Custom fields. */
  fieldInstances?: LdtkField[];
}

/** A tileset of an LDtk project. */
export interface LdtkTileset {
  /** Unique number. */
  uid: number;
  /** Tileset name. */
  identifier: string;
  /** Image, relative to the project; `null` for the icons built into LDtk. */
  relPath?: string | null;
  /** Size of a tile. */
  tileGridSize: number;
  /** Width in tiles. */
  __cWid: number;
  /** Height in tiles. */
  __cHei: number;
  /** Pixels around the image. */
  padding?: number;
  /** Pixels between tiles. */
  spacing?: number;
  /** Tiles tagged with a value of an enum. */
  enumTags?: {
    /** The value. */
    enumValueId: string;
    /** Tiles that have it, from 0. */
    tileIds: number[];
  }[];
  /** Text written on tiles. */
  customData?: {
    /** The text. */
    data: string;
    /** The tile, from 0. */
    tileId: number;
  }[];
}

/** A project saved by LDtk (`.ldtk`), as {@link importLdtk} reads it. */
export interface LdtkProject {
  /** Version of LDtk's format. */
  jsonVersion?: string;
  /** Levels, unless the project has several worlds. */
  levels: LdtkLevel[];
  /** Worlds, with the advanced option "Multi-worlds". */
  worlds?: {
    /** World name. */
    identifier: string;
    /** Its levels. */
    levels: LdtkLevel[];
  }[];
  /** Definitions shared by the levels. */
  defs: {
    /** Tilesets. */
    tilesets: LdtkTileset[];
    /** Layers. */
    layers: {
      /** Unique number. */
      uid: number;
      /** Meaning of the values of an IntGrid layer. */
      intGridValues?: {
        /** The value. */
        value: number;
        /** Its name. */
        identifier?: string | null;
      }[];
    }[];
  };
}

/** What {@link importLdtk} can be told. */
export interface ImportLdtkOptions {
  /** Level to read, by name. @defaultValue the first one */
  level?: string;
  /**
   * Image of each tileset, by tileset name, as an asset key or path.
   * @defaultValue the file name of the image in LDtk, without its extension
   */
  images?: Record<string, AssetKey>;
  /** Names of the IntGrid values that block. @defaultValue `['solid']` */
  solid?: string[];
  /** Names of the IntGrid values one can jump through from below. @defaultValue `['jumpThru']` */
  jumpThru?: string[];
  /** Content of the level files (`.ldtkl`) of a project with "Save levels separately", by level name. */
  levels?: Record<string, LdtkLevel>;
}

/** A level of an LDtk project, from {@link ldtkLevels}. */
export interface LdtkLevelInfo {
  /** Level name, for `importLdtk(project, { level })`. */
  name: string;
  /** Left edge in the world, in pixels. */
  x: number;
  /** Top edge in the world, in pixels. */
  y: number;
  /** Floor of the world. */
  depth: number;
  /** Width in pixels. */
  width: number;
  /** Height in pixels. */
  height: number;
  /** Custom fields. */
  properties: MapProperties;
}

/** "Jump thru", "jump_thru" and "jumpThru" are one word. */
const word = (text: string) => text.replace(/[^a-z0-9]/gi, '').toLowerCase();

const levelsOf = (project: LdtkProject): LdtkLevel[] => [
  ...project.levels,
  ...(project.worlds ?? []).flatMap((world) => world.levels),
];

/**
 * The levels of an LDtk project with their place in the world: to show neighbors side by side, or
 * to know where a door leads.
 *
 * @example
 * ```ts
 * import { importLdtk, ldtkLevels, loadTilemap } from '@blacklight/core';
 *
 * for (const { name, x, y } of ldtkLevels(project))
 *   loadTilemap(this, importLdtk(project, { level: name }), { at: { x, y } });
 * ```
 */
export function ldtkLevels(project: LdtkProject): LdtkLevelInfo[] {
  const ids = entityIds(levelsOf(project));
  return levelsOf(project).map((level) => ({
    name: level.identifier,
    x: level.worldX,
    y: level.worldY,
    depth: level.worldDepth ?? 0,
    width: level.pxWid,
    height: level.pxHei,
    properties: fieldsOf(level.fieldInstances, level.identifier, 1, ids) ?? {},
  }));
}

/**
 * Converts a level of an LDtk project (`.ldtk`) into a {@link TilemapFile} for `loadTilemap`:
 * tiles placed by hand and by rules, IntGrid values, entities and their fields.
 *
 * - Each IntGrid layer also gives a hidden tile layer named `<layer>-grid`, placed before the
 *   others: `map.ground` is then the first of them, for paths and collisions. Its tiles have the
 *   properties `value` (number) and `name`. Values named `solid` and `jumpThru` block.
 * - Each entity is an object whose type is the entity's name. A text field `name` names it.
 * - Tile properties come from the custom data of a tile when it is a JSON object, and from the
 *   enum tags `solid` and `jumpThru`.
 *
 * @throws Error when a level is missing or saved in its own file and not given, and for tilesets
 *   without an image. The message says what to change.
 * @example
 * ```ts
 * import { importLdtk, loadTilemap, type LdtkProject } from '@blacklight/core';
 *
 * const project = this.game.assets.getJson<LdtkProject>('world.json');
 * const map = loadTilemap(this, importLdtk(project, { level: 'Cave', solid: ['walls'] }));
 * ```
 */
export function importLdtk(project: LdtkProject, options: ImportLdtkOptions = {}): TilemapFile {
  const all = levelsOf(project).map((level) => options.levels?.[level.identifier] ?? level);
  const level = options.level ? all.find((l) => l.identifier === options.level) : all[0];
  if (!level) {
    throw new Error(
      options.level
        ? `The LDtk project has no level "${options.level}". Its levels: ${all.map((l) => l.identifier).join(', ') || 'none'}.`
        : 'The LDtk project has no level.',
    );
  }
  const instances = level.layerInstances;
  if (!instances) {
    throw new Error(
      `The LDtk level "${level.identifier}" is saved in its own file${level.externalRelPath ? ` (${level.externalRelPath})` : ''}. Turn off "Save levels separately" in the project settings, or pass it: importLdtk(project, { levels: { ${level.identifier}: level } }).`,
    );
  }
  // LDtk lists the front layer first.
  const layers = [...instances].reverse();
  const drawn = layers.filter((layer) => layer.__type !== 'Entities');
  // One map has one cell size: layers with larger cells are cut to the size that fits them all.
  const cell = drawn.map((layer) => layer.__gridSize).reduce(gcd, 0) || layers[0]?.__gridSize || 16;
  const columns = Math.ceil(level.pxWid / cell);
  const rows = Math.ceil(level.pxHei / cell);

  const used = new Set(drawn.filter((l) => tilesOf(l).length > 0).map((l) => l.__tilesetDefUid));
  const tilesets: TilemapFileTileset[] = [];
  const first = new Map<number, { firstTile: number; size: number }>();
  let next = 1;
  for (const tileset of project.defs.tilesets) {
    if (!used.has(tileset.uid)) continue;
    tilesets.push(convertTileset(tileset, next, options));
    first.set(tileset.uid, { firstTile: next, size: tileset.tileGridSize });
    next += tileset.__cWid * tileset.__cHei;
  }

  const file: TilemapFile = {
    projection: 'orthogonal',
    columns,
    rows,
    cellWidth: cell,
    cellHeight: cell,
    tilesets,
    layers: [],
  };

  const grids = layers.filter((layer) => layer.__type === 'IntGrid');
  // Any image will do: these layers are never drawn.
  const image = tilesets[0]?.image ?? anyImage(project, options);
  for (const layer of grids) {
    if (!image) {
      throw new Error(
        `The LDtk project has no tileset image, and a map needs one. Add a tileset to the project in LDtk.`,
      );
    }
    const values =
      project.defs.layers.find((def) => def.uid === layer.layerDefUid)?.intGridValues ?? [];
    const blocks = (names: string[]) =>
      values.flatMap((v, i) =>
        v.identifier && names.some((name) => word(name) === word(v.identifier!)) ? [i + 1] : [],
      );
    tilesets.push({
      name: `${layer.__identifier}-grid`,
      image,
      tileWidth: cell,
      tileHeight: cell,
      firstTile: next,
      solid: blocks(options.solid ?? ['solid']),
      jumpThru: blocks(options.jumpThru ?? ['jumpThru']),
      properties: Object.fromEntries(
        values.map((v, i) => [i + 1, { value: v.value, name: v.identifier ?? '' }]),
      ),
    });
    const tiles = new Array<number>(columns * rows).fill(0);
    const scale = layer.__gridSize / cell;
    layer.intGridCsv?.forEach((value, index) => {
      const number = values.findIndex((v) => v.value === value);
      if (number < 0) return;
      const left = (index % layer.__cWid) * scale;
      const top = Math.floor(index / layer.__cWid) * scale;
      for (let row = top; row < Math.min(top + scale, rows); row++)
        for (let column = left; column < Math.min(left + scale, columns); column++)
          tiles[row * columns + column] = next + number;
    });
    file.layers.push({
      type: 'tiles',
      name: `${layer.__identifier}-grid`,
      visible: false,
      tiles,
      ...offsets(layer.__pxTotalOffsetX ?? 0, layer.__pxTotalOffsetY ?? 0),
    });
    next += Math.max(1, values.length);
  }

  const ids = entityIds(all);
  for (const layer of layers) {
    if (layer.__type === 'Entities') {
      file.layers.push({
        type: 'objects',
        name: layer.__identifier,
        ...look(layer),
        objects: (layer.entityInstances ?? []).map((entity) =>
          convertEntity(entity, layer, level.identifier, ids),
        ),
      });
      continue;
    }
    const tileset = first.get(layer.__tilesetDefUid ?? -1);
    if (tileset) file.layers.push(...tileLayers(layer, tileset, cell, columns, rows));
  }

  const properties: MapProperties = {
    ...(level.__bgColor && { background: level.__bgColor }),
    ...fieldsOf(level.fieldInstances, level.identifier, cell, ids),
  };
  if (Object.keys(properties).length > 0) file.properties = properties;
  return file;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

const tilesOf = (layer: LdtkLayer) => [...(layer.gridTiles ?? []), ...(layer.autoLayerTiles ?? [])];

const offsets = (x: number, y: number) => ({ ...(x && { offsetX: x }), ...(y && { offsetY: y }) });

const look = (layer: LdtkLayer, alpha = 1): Partial<TilemapFileLayer> => {
  const opacity = (layer.__opacity ?? 1) * alpha;
  return {
    ...(layer.visible === false && { visible: false }),
    ...(opacity !== 1 && { opacity }),
  };
};

function imageOf(tileset: LdtkTileset, options: ImportLdtkOptions): string | undefined {
  return (
    options.images?.[tileset.identifier] ??
    tileset.relPath
      ?.replaceAll('\\', '/')
      .replace(/^.*\//, '')
      .replace(/\.[^.]+$/, '')
  );
}

const anyImage = (project: LdtkProject, options: ImportLdtkOptions) =>
  project.defs.tilesets.map((tileset) => imageOf(tileset, options)).find(Boolean);

function convertTileset(
  tileset: LdtkTileset,
  firstTile: number,
  options: ImportLdtkOptions,
): TilemapFileTileset {
  const image = imageOf(tileset, options);
  if (!image) {
    throw new Error(
      `The LDtk tileset "${tileset.identifier}" has no image of its own (LDtk's built-in icons cannot be shipped in a game). Draw with another tileset, or pass its image: importLdtk(project, { images: { ${tileset.identifier}: 'my-image' } }).`,
    );
  }
  const properties: Record<number, MapProperties> = {};
  for (const { tileId, data } of tileset.customData ?? []) {
    try {
      const value: unknown = JSON.parse(data);
      if (value && typeof value === 'object' && !Array.isArray(value))
        properties[tileId + 1] = value as MapProperties;
    } catch {
      // Free text: a note of the level designer.
    }
  }
  const tagged = (name: string) =>
    [
      ...new Set([
        ...(tileset.enumTags ?? [])
          .filter((tag) => word(tag.enumValueId) === word(name))
          .flatMap((tag) => tag.tileIds.map((id) => id + 1)),
        ...Object.keys(properties)
          .map(Number)
          .filter((tile) => properties[tile]![name] === true),
      ]),
    ].sort((a, b) => a - b);
  const jumpThru = tagged('jumpThru');
  const solid = tagged('solid').filter((tile) => !jumpThru.includes(tile));
  return {
    name: tileset.identifier,
    image,
    tileWidth: tileset.tileGridSize,
    tileHeight: tileset.tileGridSize,
    firstTile,
    ...(tileset.padding && { margin: tileset.padding }),
    ...(tileset.spacing && { spacing: tileset.spacing }),
    ...(solid.length > 0 && { solid }),
    ...(jumpThru.length > 0 && { jumpThru }),
    ...(Object.keys(properties).length > 0 && { properties }),
  };
}

/**
 * LDtk stacks tiles in a cell and puts them between cells; a layer of a map holds one tile per
 * cell. Each tile goes to the lowest layer above everything it covers.
 */
function tileLayers(
  layer: LdtkLayer,
  tileset: { firstTile: number; size: number },
  cell: number,
  columns: number,
  rows: number,
): TilemapFileLayer[] {
  const out: { key: string; layer: TilemapFileLayer }[] = [];
  /** Highest layer drawn at each cell so far. */
  const top = new Array<number>(columns * rows).fill(-1);
  for (const { px, t, f = 0, a = 1 } of tilesOf(layer)) {
    const [x = 0, y = 0] = px;
    const column = Math.floor(x / cell);
    // The engine puts an image larger than a cell on the bottom of its cell.
    const bottom = y + tileset.size;
    const row = Math.ceil(bottom / cell) - 1;
    if (column < 0 || row < 0 || column >= columns || row >= rows) continue;
    const shiftX = x - column * cell;
    const shiftY = bottom - (row + 1) * cell;
    const covered: number[] = [];
    for (let r = Math.max(0, Math.floor(y / cell)); r <= row; r++)
      for (let c = column; c < Math.min(columns, Math.ceil((x + tileset.size) / cell)); c++)
        covered.push(r * columns + c);
    const above = Math.max(...covered.map((index) => top[index]!));
    const key = `${shiftX} ${shiftY} ${a}`;
    let place = out.findIndex((entry, i) => i > above && entry.key === key);
    if (place < 0) {
      place = out.length;
      out.push({
        key,
        layer: {
          type: 'tiles',
          name: place === 0 ? layer.__identifier : `${layer.__identifier}-${place + 1}`,
          ...look(layer, a),
          tiles: new Array<number>(columns * rows).fill(0),
          ...offsets(
            shiftX + (layer.__pxTotalOffsetX ?? 0),
            shiftY + (layer.__pxTotalOffsetY ?? 0),
          ),
        },
      });
    }
    out[place]!.layer.tiles![row * columns + column] = writeTile(tileset.firstTile + t, {
      x: (f & 1) !== 0,
      y: (f & 2) !== 0,
    });
    for (const index of covered) top[index] = place;
  }
  return out.map((entry) => entry.layer);
}

/** Level and number of every entity: numbers are unique within a level. */
function entityIds(levels: LdtkLevel[]): Map<string, { level: string; id: number }> {
  const out = new Map<string, { level: string; id: number }>();
  for (const level of levels) {
    let id = 0;
    for (const layer of [...(level.layerInstances ?? [])].reverse())
      for (const entity of layer.entityInstances ?? [])
        out.set(entity.iid, { level: level.identifier, id: ++id });
  }
  return out;
}

type Ids = ReturnType<typeof entityIds>;

function convertEntity(
  entity: LdtkEntity,
  layer: LdtkLayer,
  level: string,
  ids: Ids,
): TilemapFileObject {
  const [pivotX = 0, pivotY = 0] = entity.__pivot ?? [];
  const [x = 0, y = 0] = entity.px;
  const properties = fieldsOf(entity.fieldInstances, level, layer.__gridSize, ids);
  const name = properties?.name;
  return {
    id: ids.get(entity.iid)!.id,
    ...(typeof name === 'string' && name && { name }),
    type: entity.__identifier,
    shape: 'rectangle',
    x: x - pivotX * entity.width + (layer.__pxTotalOffsetX ?? 0),
    y: y - pivotY * entity.height + (layer.__pxTotalOffsetY ?? 0),
    width: entity.width,
    height: entity.height,
    ...(properties && { properties }),
  };
}

/** Fields as plain values; empty ones are left out so that an object keeps its own default. */
function fieldsOf(
  fields: LdtkField[] | undefined,
  level: string,
  grid: number,
  ids: Ids,
): MapProperties | undefined {
  const convert = (value: unknown): MapPropertyValue => {
    if (Array.isArray(value)) return value.map(convert);
    if (value === null || typeof value !== 'object') return value as MapPropertyValue;
    const { cx, cy, entityIid } = value as { cx?: number; cy?: number; entityIid?: string };
    // A point is a cell: its center in pixels, like every position of a map.
    if (typeof cx === 'number' && typeof cy === 'number')
      return { x: (cx + 0.5) * grid, y: (cy + 0.5) * grid };
    if (entityIid) {
      const found = ids.get(entityIid);
      return found ? { level: found.level, id: found.id } : { level, id: entityIid };
    }
    return value as MapPropertyValue;
  };
  const entries = (fields ?? [])
    .filter((field) => field.__value !== null && field.__value !== undefined)
    .map((field) => [field.__identifier, convert(field.__value)] as const);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}
