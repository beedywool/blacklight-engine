import { DMath } from '../dmath';
import { DEG } from '../math';
import type { AssetKey } from '../register';
import type {
  MapObjectShape,
  TilemapFile,
  TilemapFileLayer,
  TilemapFileObject,
  TilemapFileTileset,
} from './map-file';
import { TileGrid, type Projection } from './tile-grid';
import { readTile, writeTile, type MapProperties } from './tilemap';

/** A custom property in a Tiled file. */
export interface TiledProperty {
  /** Property name. */
  name: string;
  /** `bool`, `int`, `float`, `string`, `color`, `file`, `object` or `class`. */
  type?: string;
  /** Property value. */
  value: unknown;
}

/** An object of a Tiled object layer. */
export interface TiledObject {
  /** Unique in the map. */
  id: number;
  /** Name given in Tiled. */
  name?: string;
  /** Class given in Tiled (named `type` in its files, `class` in Tiled 1.9). */
  type?: string;
  /** Same as `type`, written by Tiled 1.9. */
  class?: string;
  /** Position in Tiled's coordinates. */
  x: number;
  /** Position in Tiled's coordinates. */
  y: number;
  /** Width, 0 for points. */
  width?: number;
  /** Height, 0 for points. */
  height?: number;
  /** Degrees, clockwise. */
  rotation?: number;
  /** A point. */
  point?: boolean;
  /** An ellipse. */
  ellipse?: boolean;
  /** Corners of a polygon. */
  polygon?: {
    /** Horizontal, relative to the object. */
    x: number;
    /** Vertical, relative to the object. */
    y: number;
  }[];
  /** Corners of an open line. */
  polyline?: {
    /** Horizontal, relative to the object. */
    x: number;
    /** Vertical, relative to the object. */
    y: number;
  }[];
  /** Tile shown by a tile object. */
  gid?: number;
  /** Hidden in Tiled. */
  visible?: boolean;
  /** Path of a template file; not supported. */
  template?: string;
  /** Custom properties. */
  properties?: TiledProperty[];
}

/** A layer of a Tiled map. */
export interface TiledLayer {
  /** Layer name. */
  name: string;
  /** `tilelayer`, `objectgroup`, `imagelayer` or `group`. */
  type: string;
  /** Tiles of a tile layer: a list of ids (the CSV format). Encoded data is a string. */
  data?: number[] | string;
  /** How `data` is encoded; only CSV (absent) is read. */
  encoding?: string;
  /** Objects of an object layer. */
  objects?: TiledObject[];
  /** Layers of a group. */
  layers?: TiledLayer[];
  /** Shown in Tiled. */
  visible?: boolean;
  /** 0 to 1. */
  opacity?: number;
  /** Horizontal offset in pixels. */
  offsetx?: number;
  /** Vertical offset in pixels. */
  offsety?: number;
  /** Custom properties. */
  properties?: TiledProperty[];
}

/** A Tiled tileset, embedded in a map or exported on its own (`.tsj`). */
export interface TiledTileset {
  /** Number of its first tile in the map. */
  firstgid?: number;
  /** Path of an external tileset, instead of everything below. */
  source?: string;
  /** Tileset name. */
  name?: string;
  /** Image path on the machine that made the map. */
  image?: string;
  /** Width of a tile. */
  tilewidth?: number;
  /** Height of a tile. */
  tileheight?: number;
  /** Pixels around the image. */
  margin?: number;
  /** Pixels between tiles. */
  spacing?: number;
  /** Drawing offset. */
  tileoffset?: {
    /** Pixels to the right. */
    x: number;
    /** Pixels down. */
    y: number;
  };
  /** Tiles with properties, animations or collision shapes. */
  tiles?: {
    /** Number of the tile in the tileset, from 0. */
    id: number;
    /** Class of the tile, given to tile objects that have none. */
    type?: string;
    /** Same as `type`, written by Tiled 1.9. */
    class?: string;
    /** Custom properties. */
    properties?: TiledProperty[];
    /** Frames of an animated tile. */
    animation?: {
      /** Tile shown. */
      tileid: number;
      /** Duration in ms. */
      duration: number;
    }[];
    /** Shapes drawn in Tiled's collision editor. */
    objectgroup?: {
      /** The shapes. */
      objects: TiledObject[];
    };
    /** Image of the tile, in a collection of images; not supported. */
    image?: string;
  }[];
}

/**
 * A whole map saved by Tiled as JSON (`.tmj`), as {@link importTiled} reads it. {@link TiledMap} is
 * the smaller part `TilemapLayer.fromTiled` uses.
 */
export interface TiledMapFile {
  /** Width in tiles. */
  width: number;
  /** Height in tiles. */
  height: number;
  /** Width of a cell in pixels. */
  tilewidth: number;
  /** Height of a cell in pixels. */
  tileheight: number;
  /** `orthogonal`, `isometric` or `staggered`. */
  orientation?: string;
  /** Staggered maps: `x` or `y`. */
  staggeraxis?: string;
  /** Staggered maps: `odd` or `even`. */
  staggerindex?: string;
  /** A map without edges; not supported. */
  infinite?: boolean;
  /** Layers, back to front. */
  layers: TiledLayer[];
  /** Tilesets, embedded or external. */
  tilesets: TiledTileset[];
  /** Custom properties. */
  properties?: TiledProperty[];
}

/** What {@link importTiled} needs besides the map. */
export interface ImportTiledOptions {
  /**
   * Image of each tileset, by tileset name, as an asset key or path.
   * @defaultValue the file name of the image in Tiled, without its extension (`'../art/town.png'` → `'town'`)
   */
  images?: Record<string, AssetKey>;
  /** Content of external tilesets (`.tsj`), by the path or the file name the map gives. */
  tilesets?: Record<string, TiledTileset>;
}

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

function propertiesOf(list: TiledProperty[] | undefined): MapProperties | undefined {
  if (!list?.length) return undefined;
  return Object.fromEntries(list.map((p) => [p.name, p.value])) as MapProperties;
}

/**
 * Converts a map saved by Tiled (`.tmj`, JSON) into a {@link TilemapFile} for {@link loadTilemap}:
 * every tileset and layer, object layers with their shapes and typed properties, flipped and
 * animated tiles, orthogonal, isometric and staggered orientations.
 *
 * Tile properties with a meaning: `solid` and `jumpThru` (booleans), `height` (a block, in px),
 * `sortOffset` (px). A shape drawn on a tile in Tiled's collision editor makes it solid with that
 * shape. Layer properties: `layer` (scene layer), `solid` and `sort` (booleans).
 *
 * @throws Error for what Tiled can save and the engine does not read: infinite maps, hexagonal
 *   maps, compressed layers, image collections, object templates. The message says what to change
 *   in Tiled.
 * @example
 * ```ts
 * import { importTiled, loadTilemap, type TiledMapFile } from '@blacklight/core';
 *
 * const tiled = this.game.assets.getJson<TiledMapFile>('town.tmj');
 * const map = loadTilemap(this, importTiled(tiled));
 * ```
 */
export function importTiled(map: TiledMapFile, options: ImportTiledOptions = {}): TilemapFile {
  const projection = (map.orientation ?? 'orthogonal') as Projection;
  if (map.infinite) {
    throw new Error(
      'The Tiled map is infinite. Turn off Map > Map Properties > Infinite in Tiled and save it again.',
    );
  }
  const grid = new TileGrid({
    columns: map.width,
    rows: map.height,
    cellWidth: map.tilewidth,
    cellHeight: map.tileheight,
    projection,
    staggerAxis: map.staggeraxis as 'x' | 'y' | undefined,
    staggerIndex: map.staggerindex as 'odd' | 'even' | undefined,
  });
  const sources = map.tilesets.map((tileset) => embedded(tileset, options));
  const file: TilemapFile = {
    projection,
    ...(projection === 'staggered' && {
      staggerAxis: grid.staggerAxis,
      staggerIndex: grid.staggerIndex,
    }),
    columns: map.width,
    rows: map.height,
    cellWidth: map.tilewidth,
    cellHeight: map.tileheight,
    tilesets: sources.map((tileset) => convertTileset(tileset, options)),
    layers: [],
    ...(map.properties?.length && { properties: propertiesOf(map.properties) }),
  };
  const visit = (layers: TiledLayer[], parent: Required<Inherited>) => {
    for (const layer of layers) {
      const inherited = {
        visible: parent.visible && layer.visible !== false,
        opacity: parent.opacity * (layer.opacity ?? 1),
        offsetX: parent.offsetX + (layer.offsetx ?? 0),
        offsetY: parent.offsetY + (layer.offsety ?? 0),
      };
      if (layer.type === 'group') {
        visit(layer.layers ?? [], inherited);
        continue;
      }
      // Image layers are backgrounds of the editor: scenes draw theirs with sprites.
      if (layer.type !== 'tilelayer' && layer.type !== 'objectgroup') continue;
      const converted = convertLayer(layer, inherited);
      if (layer.type === 'objectgroup') {
        converted.objects = (layer.objects ?? []).map((object) => {
          const placed = convertObject(object, map, grid, sources);
          placed.x += inherited.offsetX;
          placed.y += inherited.offsetY;
          return placed;
        });
      }
      file.layers.push(converted);
    }
  };
  visit(map.layers, { visible: true, opacity: 1, offsetX: 0, offsetY: 0 });
  return file;
}

interface Inherited {
  visible?: boolean;
  opacity?: number;
  offsetX?: number;
  offsetY?: number;
}

function embedded(tileset: TiledTileset, options: ImportTiledOptions): TiledTileset {
  const { source } = tileset;
  if (!source) return tileset;
  const found = options.tilesets?.[source] ?? options.tilesets?.[fileName(source)];
  if (!found) {
    throw new Error(
      `The Tiled map uses the external tileset "${source}". Embed it (the "Embed Tileset" button under the Tilesets panel in Tiled), or pass its JSON: importTiled(map, { tilesets: { '${fileName(source)}': tileset } }).`,
    );
  }
  return { ...found, firstgid: tileset.firstgid };
}

function convertTileset(tileset: TiledTileset, options: ImportTiledOptions): TilemapFileTileset {
  const name = tileset.name ?? '';
  const image =
    options.images?.[name] ??
    (tileset.image && fileName(tileset.image.replaceAll('\\', '/')).replace(/\.[^.]+$/, ''));
  if (!image) {
    throw new Error(
      `The Tiled tileset "${name}" is a collection of images. Make it one image ("Based on Tileset Image" in Tiled).`,
    );
  }
  const solid: number[] = [];
  const jumpThru: number[] = [];
  const shapes: Record<number, number[][]> = {};
  const animated: NonNullable<TilemapFileTileset['animated']> = {};
  const heights: Record<number, number> = {};
  const sortOffsets: Record<number, number> = {};
  const properties: Record<number, MapProperties> = {};
  for (const tile of tileset.tiles ?? []) {
    const number = tile.id + 1;
    const own = propertiesOf(tile.properties);
    if (own) properties[number] = own;
    const outline = tileShape(tile.objectgroup?.objects[0]);
    if (outline) shapes[number] = outline;
    if (own?.jumpThru === true) jumpThru.push(number);
    else if (own?.solid === true || (outline && own?.solid !== false)) solid.push(number);
    if (typeof own?.height === 'number') heights[number] = own.height;
    if (typeof own?.sortOffset === 'number') sortOffsets[number] = own.sortOffset;
    if (tile.animation?.length) {
      const total = tile.animation.reduce((sum, f) => sum + f.duration, 0);
      animated[number] = {
        frames: tile.animation.map((f) => f.tileid + 1),
        fps: (1000 * tile.animation.length) / total,
      };
    }
  }
  const filled = (record: object) => Object.keys(record).length > 0;
  return {
    ...(name && { name }),
    image,
    tileWidth: tileset.tilewidth ?? 0,
    tileHeight: tileset.tileheight ?? 0,
    firstTile: tileset.firstgid ?? 1,
    ...(tileset.margin && { margin: tileset.margin }),
    ...(tileset.spacing && { spacing: tileset.spacing }),
    ...(tileset.tileoffset?.x && { offsetX: tileset.tileoffset.x }),
    ...(tileset.tileoffset?.y && { offsetY: tileset.tileoffset.y }),
    ...(jumpThru.length > 0 && { jumpThru }),
    ...(solid.length > 0 && { solid }),
    ...(filled(shapes) && { shapes }),
    ...(filled(animated) && { animated }),
    ...(filled(heights) && { heights }),
    ...(filled(sortOffsets) && { sortOffsets }),
    ...(filled(properties) && { properties }),
  };
}

/** First shape of Tiled's collision editor as corners in tile pixels. */
function tileShape(object: TiledObject | undefined): number[][] | undefined {
  if (!object) return undefined;
  const { x, y, width = 0, height = 0 } = object;
  if (object.polygon) return object.polygon.map((p) => [x + p.x, y + p.y]);
  if (object.ellipse || object.point || width === 0 || height === 0) return undefined;
  return [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ];
}

function convertLayer(layer: TiledLayer, inherited: Required<Inherited>): TilemapFileLayer {
  const properties = propertiesOf(layer.properties);
  const base: TilemapFileLayer = {
    type: layer.type === 'tilelayer' ? 'tiles' : 'objects',
    name: layer.name,
    ...(typeof properties?.layer === 'string' && { layer: properties.layer }),
    ...(!inherited.visible && { visible: false }),
    ...(inherited.opacity !== 1 && { opacity: inherited.opacity }),
    ...(properties && { properties }),
  };
  if (layer.type !== 'tilelayer') return base;
  if (!Array.isArray(layer.data)) {
    throw new Error(
      `The Tiled layer "${layer.name}" is saved ${layer.encoding ? `as ${layer.encoding}` : 'without data'}. Set Map > Map Properties > Tile Layer Format to "CSV" in Tiled and save it again.`,
    );
  }
  return {
    ...base,
    // Tiled also marks tiles turned by 60° on hexagonal maps; the bit means nothing here.
    tiles: layer.data.map((gid) => {
      const { tile, flip } = readTile(gid);
      return writeTile(tile & 0x0fffffff, flip);
    }),
    ...(typeof properties?.solid === 'boolean' && { solid: properties.solid }),
    ...(typeof properties?.sort === 'boolean' && { sort: properties.sort }),
    ...(inherited.offsetX && { offsetX: inherited.offsetX }),
    ...(inherited.offsetY && { offsetY: inherited.offsetY }),
  };
}

function convertObject(
  object: TiledObject,
  map: TiledMapFile,
  grid: TileGrid,
  tilesets: TiledTileset[],
): TilemapFileObject {
  if (object.template) {
    throw new Error(
      `The Tiled object ${object.id} comes from the template "${object.template}". Detach it (right click > Detach) and save the map again.`,
    );
  }
  const isometric = grid.projection === 'isometric';
  // On isometric maps Tiled measures both axes of an object along the diamonds, in cell heights.
  const place = (x: number, y: number) => {
    if (!isometric) return { x, y };
    const column = x / map.tileheight;
    const row = y / map.tileheight;
    return {
      x: ((column - row + map.height) * map.tilewidth) / 2,
      y: ((column + row) * map.tileheight) / 2,
    };
  };
  const { width = 0, height = 0, rotation = 0 } = object;
  let type = object.type || object.class;
  let properties = propertiesOf(object.properties);
  const base = (shape: MapObjectShape, position: { x: number; y: number }): TilemapFileObject => ({
    id: object.id,
    ...(object.name && { name: object.name }),
    ...(type && { type }),
    x: position.x,
    y: position.y,
    shape,
    ...(object.visible === false && { visible: false }),
    ...(properties && { properties }),
  });

  if (object.gid) {
    const { tile, flip } = readTile(object.gid);
    const tileset = tilesets.findLast((t) => (t.firstgid ?? 1) <= tile);
    const info = tileset?.tiles?.find((t) => t.id === tile - (tileset.firstgid ?? 1));
    type = type || info?.type || info?.class;
    properties = { ...propertiesOf(info?.properties), ...properties };
    if (Object.keys(properties).length === 0) properties = undefined;
    const foot = place(object.x, object.y);
    // Tiled turns a tile object around the point it is placed by: its bottom left corner, or the
    // middle of its bottom edge on isometric maps. Here objects turn around their center.
    const center = turn(isometric ? 0 : width / 2, -height / 2, rotation);
    return {
      ...base('tile', {
        x: foot.x + center.x - width / 2,
        y: foot.y + center.y - height / 2,
      }),
      width,
      height,
      ...(rotation && { angle: rotation }),
      tile: writeTile(tile, flip),
    };
  }
  const outline = object.polygon ?? object.polyline;
  if (outline || (isometric && !object.point && (width || height))) {
    // A rectangle drawn on an isometric map is a diamond on screen.
    const corners =
      outline ??
      (object.ellipse
        ? CIRCLE.map((p) => ({ x: (p.x + 0.5) * width, y: (p.y + 0.5) * height }))
        : [
            { x: 0, y: 0 },
            { x: width, y: 0 },
            { x: width, y: height },
            { x: 0, y: height },
          ]);
    const origin = place(object.x, object.y);
    return {
      ...base(object.polyline ? 'polyline' : 'polygon', origin),
      points: corners.map((corner) => {
        const turned = turn(corner.x, corner.y, rotation);
        const p = place(object.x + turned.x, object.y + turned.y);
        return [p.x - origin.x, p.y - origin.y];
      }),
    };
  }
  if (object.point || (!width && !height)) return base('point', place(object.x, object.y));
  const center = turn(width / 2, height / 2, rotation);
  return {
    ...base(object.ellipse ? 'ellipse' : 'rectangle', {
      x: object.x + center.x - width / 2,
      y: object.y + center.y - height / 2,
    }),
    width,
    height,
    ...(rotation && { angle: rotation }),
  };
}

const CIRCLE = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
  const s = [0, Math.SQRT1_2, 1, Math.SQRT1_2, 0, -Math.SQRT1_2, -1, -Math.SQRT1_2];
  return { x: s[(i + 2) % 8]! / 2, y: s[i]! / 2 };
});

/** Turns (x, y) around (0, 0) by degrees. */
function turn(x: number, y: number, degrees: number): { x: number; y: number } {
  if (degrees === 0) return { x, y };
  const cos = DMath.cos(degrees * DEG);
  const sin = DMath.sin(degrees * DEG);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}
