// The content of a `.tilemap.json` file and every edit the tile map editor makes to it. Pure: the
// editor's page and the extension apply the same edits to their own copy, so only the edits
// travel between them. Nothing is changed in place: what an edit does not touch stays the same
// object, which is how `patchMapText` knows what to leave alone in the file.
import { TileGrid, type Projection } from './engine';

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Properties = Record<string, Json>;

export type CornerMode = 'blob' | 'edge' | 'corner';

/** A tile of a terrain and the neighbors it fits (bits as in `terrain.ts`). */
export interface TerrainTile {
  tile: number;
  mask: number;
  weight?: number;
}

export interface Terrain {
  name: string;
  color?: string;
  mode: CornerMode;
  tiles: TerrainTile[];
}

export interface TileAnimation {
  frames: number[];
  fps: number;
}

/** A tileset of the file. Tile numbers in it are its own, from 1. */
export interface Tileset {
  name?: string;
  image: string;
  tileWidth: number;
  tileHeight: number;
  firstTile?: number;
  margin?: number;
  spacing?: number;
  offsetX?: number;
  offsetY?: number;
  solid?: number[];
  jumpThru?: number[];
  shapes?: Record<string, [number, number][]>;
  animated?: Record<string, TileAnimation>;
  heights?: Record<string, number>;
  sortOffsets?: Record<string, number>;
  properties?: Record<string, Properties>;
  terrains?: Terrain[];
}

export type ObjectShape = 'point' | 'rectangle' | 'ellipse' | 'polygon' | 'polyline' | 'tile';

export interface MapObject {
  id: number;
  name?: string;
  type?: string;
  shape?: ObjectShape;
  x: number;
  y: number;
  width?: number;
  height?: number;
  points?: [number, number][];
  angle?: number;
  tile?: number;
  visible?: boolean;
  properties?: Properties;
}

export interface TileLayer {
  type: 'tiles';
  name: string;
  tiles: number[];
  solid?: boolean;
  sort?: boolean;
  layer?: string;
  visible?: boolean;
  opacity?: number;
  offsetX?: number;
  offsetY?: number;
  properties?: Properties;
}

export interface ObjectLayer {
  type: 'objects';
  name: string;
  objects: MapObject[];
  layer?: string;
  visible?: boolean;
  opacity?: number;
  properties?: Properties;
}

export type MapLayer = TileLayer | ObjectLayer;

/** The file as written: several layers, or the older shape with one tile layer. */
export type MapFile = Record<string, unknown> & {
  columns: number;
  rows: number;
  projection?: Projection;
  staggerAxis?: 'x' | 'y';
  staggerIndex?: 'odd' | 'even';
  cellWidth?: number;
  cellHeight?: number;
  heights?: number[];
  // Several layers
  tilesets?: Tileset[];
  layers?: MapLayer[];
  properties?: Properties;
  // One layer
  tileset?: Tileset;
  tiles?: number[];
};

/** Most cells a map may have here: a wrong size typed in a field must not freeze VS Code. */
export const MAX_CELLS = 4_000_000;

// ——— Tile values: the number and its flips in the high bits, as in Tiled ———

const NUMBER = 0x1fffffff;
export const FLIP_X = 0x80000000;
export const FLIP_Y = 0x40000000;
export const FLIP_DIAGONAL = 0x20000000;

/** The tile number of a value, without its flips. */
export const tileOf = (value: number): number => value & NUMBER;

/** The flips of a value, as a number to add to a tile. */
export const flipsOf = (value: number): number => value - (value & NUMBER);

// ——— Reading ———

/** `true` for the older shape: one tile layer, shown with `spawn(TilemapLayer, { map })`. */
export const isSingle = (file: MapFile): boolean => !Array.isArray(file.layers);

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Parses a map file and checks what the editor needs to show it. Fields it does not know are kept.
 *
 * @throws Error that says what is wrong and where.
 */
export function parseMap(text: string): MapFile {
  const json = JSON.parse(text) as unknown;
  if (!isObject(json)) throw new Error('A map file is a JSON object with columns, rows and tiles.');
  const file = json as MapFile;
  for (const key of ['columns', 'rows'] as const)
    if (!Number.isInteger(file[key]) || file[key] < 1)
      throw new Error(`"${key}" must be a whole number of cells, 1 or more.`);
  if (file.columns * file.rows > MAX_CELLS)
    throw new Error(`The map has more than ${MAX_CELLS} cells: the editor cannot open it.`);
  if (file.projection && !['orthogonal', 'isometric', 'staggered'].includes(file.projection))
    throw new Error(
      `Unknown projection "${file.projection}": use "orthogonal", "isometric" or "staggered".`,
    );
  if (!isSingle(file) && !Array.isArray(file.tilesets))
    throw new Error('A map with "layers" needs a "tilesets" list.');
  if (isSingle(file) && !isObject(file.tileset))
    throw new Error('The file has neither "layers" nor a "tileset": it is not a tile map.');
  tilesetsOf(file).forEach((tileset, i) => {
    if (!isObject(tileset) || typeof tileset.image !== 'string')
      throw new Error(`Tileset ${i + 1} needs an "image".`);
    if (!(tileset.tileWidth > 0) || !(tileset.tileHeight > 0))
      throw new Error(`Tileset ${i + 1} needs a "tileWidth" and a "tileHeight" above 0.`);
  });
  if (!isSingle(file) && !(file.cellWidth! > 0 && file.cellHeight! > 0))
    throw new Error('A map with "layers" needs a "cellWidth" and a "cellHeight" above 0.');
  const cells = file.columns * file.rows;
  layersOf(file).forEach((layer, i) => {
    const name = isObject(layer) && layer.name ? `Layer "${String(layer.name)}"` : `Layer ${i + 1}`;
    if (!isObject(layer)) throw new Error(`${name} is not an object.`);
    if (layer.type === 'tiles') {
      if (!Array.isArray(layer.tiles)) throw new Error(`${name} needs a "tiles" list.`);
      if (layer.tiles.length !== cells)
        throw new Error(
          `${name} has ${layer.tiles.length} tiles; ${file.columns} × ${file.rows} cells need ${cells}.`,
        );
    } else if (layer.type === 'objects') {
      if (!Array.isArray(layer.objects)) throw new Error(`${name} needs an "objects" list.`);
    } else
      throw new Error(
        `${name} has the type "${String((layer as { type?: unknown }).type)}"; use "tiles" or "objects".`,
      );
  });
  if (file.heights && file.heights.length !== cells)
    throw new Error(`"heights" has ${file.heights.length} values; the map needs ${cells}.`);
  return file;
}

/** Every tileset, whichever shape the file has. */
export const tilesetsOf = (file: MapFile): Tileset[] =>
  isSingle(file)
    ? [file.tileset!, ...((file.tilesets as Tileset[] | undefined) ?? [])]
    : file.tilesets!;

const SINGLE_LAYER_KEYS = ['solid', 'sort', 'offsetX', 'offsetY'] as const;

// The single layer of an older file, as a layer. Cached by file: the same file gives the same
// object, so "did the layer change" stays a comparison of references.
const singles = new WeakMap<MapFile, TileLayer>();

/** Every layer, back to front; an older file has one, named `tiles`. */
export function layersOf(file: MapFile): MapLayer[] {
  if (!isSingle(file)) return file.layers!;
  let layer = singles.get(file);
  if (!layer) {
    layer = { type: 'tiles', name: 'tiles', tiles: file.tiles as number[] };
    for (const key of SINGLE_LAYER_KEYS)
      if (file[key] !== undefined) (layer as unknown as Record<string, unknown>)[key] = file[key];
    singles.set(file, layer);
  }
  return [layer];
}

export function gridOf(file: MapFile): TileGrid {
  const first = tilesetsOf(file)[0];
  return new TileGrid({
    columns: file.columns,
    rows: file.rows,
    cellWidth: file.cellWidth ?? first?.tileWidth ?? 16,
    cellHeight: file.cellHeight ?? first?.tileHeight ?? 16,
    projection: file.projection,
    staggerAxis: file.staggerAxis,
    staggerIndex: file.staggerIndex,
  });
}

/** Index of the tileset a tile number belongs to, and the tile's number in it. */
export function tilesetAt(tilesets: Tileset[], tile: number): { index: number; local: number } {
  let index = 0;
  for (let i = 1; i < tilesets.length; i++) {
    const first = tilesets[i]!.firstTile ?? 1;
    if (first <= tile && first >= (tilesets[index]!.firstTile ?? 1)) index = i;
  }
  return { index, local: tile - (tilesets[index]?.firstTile ?? 1) + 1 };
}

/** Tiles in a row of a tileset image, and how many rows it has. */
export function sheetSize(
  tileset: Tileset,
  image: { width: number; height: number },
): { columns: number; rows: number; count: number } {
  const { tileWidth, tileHeight, margin = 0, spacing = 0 } = tileset;
  const fit = (size: number, tile: number) =>
    Math.max(0, Math.floor((size - margin - tile) / (tile + spacing)) + 1);
  const columns = fit(image.width, tileWidth);
  const rows = fit(image.height, tileHeight);
  return { columns, rows, count: columns * rows };
}

/** First tile number free after the tilesets of a map. */
export function nextFirstTile(tilesets: Tileset[], counts: number[]): number {
  return Math.max(
    1,
    ...tilesets.map((t, i) => (t.firstTile ?? 1) + Math.max(counts[i] ?? 0, lastUsed(t))),
  );
}

/** Highest tile number a tileset says something about, for a tileset whose image is missing. */
function lastUsed(tileset: Tileset): number {
  const keyed = [tileset.shapes, tileset.animated, tileset.heights, tileset.properties].flatMap(
    (record) => Object.keys(record ?? {}).map(Number),
  );
  return Math.max(
    0,
    ...keyed,
    ...(tileset.solid ?? []),
    ...(tileset.jumpThru ?? []),
    ...(tileset.terrains ?? []).flatMap((t) => t.tiles.map((x) => x.tile)),
  );
}

export type Collision = 'none' | 'solid' | 'jumpThru';

/** What a tile does: `layerSolid` when a tile layer blocks with every tile. */
export function collisionOf(tileset: Tileset, local: number, layerSolid = false): Collision {
  if (tileset.jumpThru?.includes(local)) return 'jumpThru';
  return (tileset.solid ? tileset.solid.includes(local) : layerSolid) ? 'solid' : 'none';
}

/** Highest object id of the map; a new object takes the next one. */
export function lastObjectId(file: MapFile): number {
  let last = 0;
  for (const layer of layersOf(file))
    if (layer.type === 'objects') for (const o of layer.objects) last = Math.max(last, o.id || 0);
  return last;
}

// ——— Edits ———

export interface LayerPatch {
  name?: string;
  solid?: boolean | null;
  sort?: boolean | null;
  layer?: string | null;
  visible?: boolean | null;
  opacity?: number | null;
  offsetX?: number | null;
  offsetY?: number | null;
  properties?: Properties | null;
}

export interface MapPatch {
  projection?: Projection;
  staggerAxis?: 'x' | 'y';
  staggerIndex?: 'odd' | 'even';
  cellWidth?: number;
  cellHeight?: number;
  properties?: Properties | null;
}

export interface TilesetPatch {
  name?: string | null;
  image?: string;
  tileWidth?: number;
  tileHeight?: number;
  margin?: number | null;
  spacing?: number | null;
  offsetX?: number | null;
  offsetY?: number | null;
  terrains?: Terrain[] | null;
}

/** What one or several tiles do; `null` removes the field. */
export interface TilePatch {
  collision?: Collision;
  shape?: [number, number][] | null;
  animation?: TileAnimation | null;
  height?: number | null;
  sortOffset?: number | null;
  properties?: Properties | null;
}

export type ObjectPatch = {
  [K in keyof Omit<MapObject, 'id'>]?: MapObject[K] | null;
};

/** Everything the editor can do to a map. `null` in a patch removes the field. */
export type MapEdit =
  /** `cells`: index and value, in turn. */
  | { op: 'cells'; layer: number; cells: number[] }
  /** Ground of the map in pixels. `cells`: index and height, in turn. */
  | { op: 'heights'; cells: number[] }
  | { op: 'map'; patch: MapPatch }
  /** The old map lands `left` / `top` cells from the new corner (negative: cut). */
  | { op: 'resize'; columns: number; rows: number; left: number; top: number }
  | { op: 'convert' }
  | { op: 'layer.add'; at: number; layer: MapLayer }
  | { op: 'layer.update'; layer: number; patch: LayerPatch }
  | { op: 'layer.move'; layer: number; to: number }
  | { op: 'layer.remove'; layer: number }
  | { op: 'tileset.add'; tileset: Tileset }
  | { op: 'tileset.update'; tileset: number; patch: TilesetPatch }
  | { op: 'tileset.remove'; tileset: number }
  /** `count`: tiles of the image, to write the list out when a whole layer was solid. */
  | { op: 'tiles.update'; tileset: number; tiles: number[]; patch: TilePatch; count: number }
  | { op: 'objects.add'; layer: number; objects: MapObject[] }
  | { op: 'objects.update'; layer: number; objects: { id: number; patch: ObjectPatch }[] }
  | { op: 'objects.remove'; layer: number; ids: number[] };

/** A copy with the patch applied: `null` and `undefined` remove a field. */
function patched<T extends object>(target: T, patch: object): T {
  const out = { ...target } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined) delete out[key];
    else out[key] = value;
  }
  return out as T;
}

function at<T>(list: readonly T[], index: number, what: string): T {
  const item = list[index];
  if (item === undefined) throw new Error(`The map has no ${what} ${index + 1}.`);
  return item;
}

const replaceAt = <T>(list: T[], index: number, value: T): T[] =>
  list.map((item, i) => (i === index ? value : item));

/** Empty lists and records say nothing: they are left out of the file. */
const filled = <T extends object>(value: T): T | null =>
  (Array.isArray(value) ? value.length : Object.keys(value).length) > 0 ? value : null;

function withLayer(file: MapFile, index: number, layer: MapLayer): MapFile {
  if (!isSingle(file)) return { ...file, layers: replaceAt(file.layers!, index, layer) };
  const rest: Partial<TileLayer> = { ...(layer as TileLayer) };
  delete rest.name;
  delete rest.type;
  return patched(file, {
    ...Object.fromEntries(SINGLE_LAYER_KEYS.map((key) => [key, undefined])),
    ...rest,
  });
}

function withTileset(file: MapFile, index: number, tileset: Tileset): MapFile {
  if (!isSingle(file)) return { ...file, tilesets: replaceAt(file.tilesets!, index, tileset) };
  if (index === 0) return { ...file, tileset };
  return { ...file, tilesets: replaceAt(file.tilesets!, index - 1, tileset) };
}

function needLayers(file: MapFile, what: string): void {
  if (isSingle(file))
    throw new Error(
      `This file holds one tile layer, without a list of layers: convert it to a map with layers to ${what}.`,
    );
}

/** The edited map; the one given is not changed. */
export function applyMapEdit(file: MapFile, edit: MapEdit): MapFile {
  switch (edit.op) {
    case 'cells': {
      const layer = at(layersOf(file), edit.layer, 'layer');
      if (layer.type !== 'tiles') throw new Error(`"${layer.name}" holds objects, not tiles.`);
      const tiles = layer.tiles.slice();
      for (let i = 0; i + 1 < edit.cells.length; i += 2) {
        const index = edit.cells[i]!;
        if (index >= tiles.length) throw new Error(`The map has no cell ${index}.`);
        tiles[index] = edit.cells[i + 1]!;
      }
      return withLayer(file, edit.layer, { ...layer, tiles });
    }
    case 'heights': {
      const count = file.columns * file.rows;
      const heights = file.heights?.slice() ?? new Array<number>(count).fill(0);
      for (let i = 0; i + 1 < edit.cells.length; i += 2) {
        const index = edit.cells[i]!;
        if (index >= count) throw new Error(`The map has no cell ${index}.`);
        heights[index] = edit.cells[i + 1]!;
      }
      const next: MapFile = { ...file, heights };
      // A flat map has no heights to say.
      if (heights.every((height) => height === 0)) delete next.heights;
      return next;
    }
    case 'map': {
      const next = patched(file, edit.patch);
      // The defaults are not written: the file says what is particular about the map.
      if (next.projection === 'orthogonal' && file.projection === undefined) delete next.projection;
      if (next.projection !== 'staggered') {
        delete next.staggerAxis;
        delete next.staggerIndex;
      }
      return next;
    }
    case 'resize':
      return resize(file, edit);
    case 'convert':
      return convert(file);
    case 'layer.add': {
      needLayers(file, 'add a layer');
      checkLayerName(file, edit.layer.name);
      if (edit.layer.type === 'tiles' && edit.layer.tiles.length !== file.columns * file.rows)
        throw new Error('A new tile layer needs one value for each cell.');
      const layers = [...file.layers!];
      layers.splice(edit.at, 0, edit.layer);
      return { ...file, layers };
    }
    case 'layer.update': {
      const layer = at(layersOf(file), edit.layer, 'layer');
      if (edit.patch.name !== undefined && edit.patch.name !== layer.name) {
        needLayers(file, 'name its layer');
        checkLayerName(file, edit.patch.name);
      }
      if (isSingle(file))
        for (const key of Object.keys(edit.patch))
          if (key !== 'name' && !SINGLE_LAYER_KEYS.includes(key as never))
            needLayers(file, `set "${key}" on its layer`);
      return withLayer(file, edit.layer, patched(layer, edit.patch));
    }
    case 'layer.move': {
      needLayers(file, 'order its layers');
      const moved = at(file.layers!, edit.layer, 'layer');
      const layers = file.layers!.filter((_, i) => i !== edit.layer);
      layers.splice(edit.to, 0, moved);
      return { ...file, layers };
    }
    case 'layer.remove': {
      needLayers(file, 'remove a layer');
      const layer = at(file.layers!, edit.layer, 'layer');
      if (layer.type === 'tiles' && file.layers!.filter((l) => l.type === 'tiles').length === 1)
        throw new Error('A map needs a tile layer: add another one before removing this one.');
      return { ...file, layers: file.layers!.filter((_, i) => i !== edit.layer) };
    }
    case 'tileset.add':
      return { ...file, tilesets: [...((file.tilesets as Tileset[]) ?? []), edit.tileset] };
    case 'tileset.update': {
      const tileset = at(tilesetsOf(file), edit.tileset, 'tileset');
      return withTileset(file, edit.tileset, patched(tileset, edit.patch));
    }
    case 'tileset.remove':
      return removeTileset(file, edit.tileset);
    case 'tiles.update': {
      const tileset = at(tilesetsOf(file), edit.tileset, 'tileset');
      const wholeLayer = layersOf(file).some((l) => l.type === 'tiles' && l.solid);
      return withTileset(file, edit.tileset, updateTiles(tileset, edit, wholeLayer));
    }
    case 'objects.add': {
      const layer = objectLayer(file, edit.layer);
      let id = lastObjectId(file);
      const objects = edit.objects.map(({ id: _, name, type, shape, ...rest }) =>
        // What it is comes first in its line.
        cleanObject(patched({} as MapObject, { id: ++id, name, type, shape, ...rest })),
      );
      return withLayer(file, edit.layer, { ...layer, objects: [...layer.objects, ...objects] });
    }
    case 'objects.update': {
      const layer = objectLayer(file, edit.layer);
      const patches = new Map(edit.objects.map((o) => [o.id, o.patch]));
      const objects = layer.objects.map((o) => {
        const patch = patches.get(o.id);
        patches.delete(o.id);
        return patch ? cleanObject(patched(o, patch)) : o;
      });
      if (patches.size)
        throw new Error(`"${layer.name}" has no object ${[...patches.keys()].join(', ')}.`);
      return withLayer(file, edit.layer, { ...layer, objects });
    }
    case 'objects.remove': {
      const layer = objectLayer(file, edit.layer);
      const objects = layer.objects.filter((o) => !edit.ids.includes(o.id));
      return withLayer(file, edit.layer, { ...layer, objects });
    }
  }
}

function checkLayerName(file: MapFile, name: string): void {
  if (!name.trim()) throw new Error('A layer needs a name.');
  if (layersOf(file).some((l) => l.name === name))
    throw new Error(`The map already has a layer named "${name}".`);
}

function objectLayer(file: MapFile, index: number): ObjectLayer {
  const layer = at(layersOf(file), index, 'layer');
  if (layer.type !== 'objects') throw new Error(`"${layer.name}" holds tiles, not objects.`);
  return layer;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Positions on two decimals, defaults left out. */
function cleanObject(object: MapObject): MapObject {
  const out: MapObject = { ...object, x: round(object.x), y: round(object.y) };
  if (out.width !== undefined) out.width = round(out.width);
  if (out.height !== undefined) out.height = round(out.height);
  if (out.points) out.points = out.points.map(([x, y]) => [round(x), round(y)]);
  if (!out.angle) delete out.angle;
  if (!out.name) delete out.name;
  if (!out.type) delete out.type;
  if (out.visible === true) delete out.visible;
  if (out.properties && Object.keys(out.properties).length === 0) delete out.properties;
  return out;
}

function resize(file: MapFile, edit: Extract<MapEdit, { op: 'resize' }>): MapFile {
  const { columns, rows, left, top } = edit;
  if (columns * rows > MAX_CELLS)
    throw new Error(`A map may have ${MAX_CELLS} cells at most; ${columns} × ${rows} is more.`);
  const before = gridOf(file);
  const move = (values: number[]): number[] => {
    const out = new Array<number>(columns * rows).fill(0);
    for (let row = Math.max(0, -top); row < Math.min(file.rows, rows - top); row++)
      for (
        let column = Math.max(0, -left);
        column < Math.min(file.columns, columns - left);
        column++
      )
        out[(row + top) * columns + column + left] = values[row * file.columns + column]!;
    return out;
  };
  let next: MapFile = { ...file, columns, rows };
  if (file.heights) next.heights = move(file.heights);
  // Objects keep the cell they are on: the top left corner of an isometric map moves with its size.
  const a = before.center(0, 0);
  const b = gridOf(next).center(left, top);
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  layersOf(file).forEach((layer, i) => {
    if (layer.type === 'tiles') next = withLayer(next, i, { ...layer, tiles: move(layer.tiles) });
    else if ((dx || dy) && layer.objects.length)
      next = withLayer(next, i, {
        ...layer,
        objects: layer.objects.map((o) => cleanObject({ ...o, x: o.x + dx, y: o.y + dy })),
      });
  });
  return next;
}

/** An older file with one layer as a map with layers, for `loadTilemap`. */
function convert(file: MapFile): MapFile {
  if (!isSingle(file)) return file;
  const { tileset, tilesets, ...rest } = file;
  delete rest.tiles;
  for (const key of SINGLE_LAYER_KEYS) delete rest[key];
  const grid = gridOf(file);
  return {
    ...rest,
    columns: file.columns,
    rows: file.rows,
    cellWidth: grid.cellWidth,
    cellHeight: grid.cellHeight,
    tilesets: [tileset!, ...((tilesets as Tileset[]) ?? [])],
    layers: [{ ...(layersOf(file)[0] as TileLayer), name: 'ground' }],
  };
}

function removeTileset(file: MapFile, index: number): MapFile {
  const tilesets = tilesetsOf(file);
  const tileset = at(tilesets, index, 'tileset');
  if (tilesets.length === 1) throw new Error('A map needs a tileset: add another one first.');
  const uses = (value: number) =>
    tileOf(value) > 0 && tilesetAt(tilesets, tileOf(value)).index === index;
  for (const layer of layersOf(file)) {
    const used =
      layer.type === 'tiles'
        ? layer.tiles.some(uses)
        : layer.objects.some((o) => o.tile !== undefined && uses(o.tile));
    if (used)
      throw new Error(
        `"${layer.name}" uses tiles of ${tileset.name ?? tileset.image}: erase them before removing the tileset.`,
      );
  }
  const rest = tilesets.filter((_, i) => i !== index);
  if (!isSingle(file)) return { ...file, tilesets: rest };
  return patched(file, { tileset: rest[0], tilesets: filled(rest.slice(1)) });
}

const sorted = (values: Iterable<number>) => [...new Set(values)].sort((a, b) => a - b);

function updateTiles(
  tileset: Tileset,
  { tiles, patch, count }: Extract<MapEdit, { op: 'tiles.update' }>,
  wholeLayer: boolean,
): Tileset {
  let next = tileset;
  if (patch.collision) {
    // `solid` replaces the layer's own "every tile blocks": what was solid is written out first.
    const base =
      tileset.solid ?? (wholeLayer ? Array.from({ length: count }, (_, i) => i + 1) : []);
    const others = base.filter((t) => !tiles.includes(t));
    const solid = sorted(patch.collision === 'solid' ? [...others, ...tiles] : others);
    const jump = (tileset.jumpThru ?? []).filter((t) => !tiles.includes(t));
    const jumpThru = sorted(patch.collision === 'jumpThru' ? [...jump, ...tiles] : jump);
    next = patched(next, {
      solid: wholeLayer || tileset.solid ? solid : filled(solid),
      jumpThru: filled(jumpThru),
    });
    if (!wholeLayer && solid.length === 0) next = patched(next, { solid: null });
  }
  const perTile = (key: keyof Tileset, value: unknown) => {
    if (value === undefined) return;
    const record = { ...(next[key] as Record<string, unknown> | undefined) };
    for (const tile of tiles) {
      if (value === null || (isObject(value) && Object.keys(value).length === 0))
        delete record[tile];
      else record[tile] = value;
    }
    next = patched(next, { [key]: filled(record) });
  };
  perTile('shapes', patch.collision === 'none' ? null : patch.shape);
  perTile('animated', patch.animation);
  perTile('heights', patch.height === 0 ? null : patch.height);
  perTile('sortOffsets', patch.sortOffset === 0 ? null : patch.sortOffset);
  perTile('properties', patch.properties);
  return next;
}
