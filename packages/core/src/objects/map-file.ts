import { Sprite as PixiSprite, Texture, Rectangle } from 'pixi.js';
import { IMAGE_EXTENSIONS } from '../assets';
import { convexParts } from '../collision/polygon';
import type { HitboxSpec } from '../collision/shapes';
import { DEG, type Point, type Rect } from '../math';
import type { Cell } from '../pathfinding';
import type { Scene } from '../scene';
import { didYouMean } from '../suggest';
import { GameObject, type GameObjectClass } from './game-object';
import type { TileGrid, Projection } from './tile-grid';
import {
  TilemapLayer,
  readTile,
  type MapProperties,
  type TilemapData,
  type Tileset,
} from './tilemap';
import { AudioZone } from './audio-zone';
import { TriggerZone, WaterZone } from './zones';

/** Shape of an object of a map. */
export type MapObjectShape = 'point' | 'rectangle' | 'ellipse' | 'polygon' | 'polyline' | 'tile';

/**
 * An object of a map file: a spawn point, a door, an event, an area. Positions are pixels from
 * the top left corner of the map's bounding box, on the ground, in every projection.
 */
export interface TilemapFileObject {
  /** Unique in the map. */
  id: number;
  /** Name of this one (`'door-inn'`): becomes a tag of the spawned object. */
  name?: string;
  /** What it is: an object of the game to spawn, or a word the game gives a meaning to. */
  type?: string;
  /** Left edge of a rectangle, an ellipse or a tile; the position of other shapes. */
  x: number;
  /** Top edge of a rectangle, an ellipse or a tile; the position of other shapes. */
  y: number;
  /** @defaultValue `'point'` */
  shape?: MapObjectShape | (string & {});
  /** Width of a rectangle, an ellipse or a tile. */
  width?: number;
  /** Height of a rectangle, an ellipse or a tile. */
  height?: number;
  /** Corners of a polygon or a polyline as `[x, y]`, relative to `x` / `y`. */
  points?: number[][];
  /** Rotation in degrees around the center. @defaultValue `0` */
  angle?: number;
  /** Tile shown by a `'tile'` object: a value like those of `tiles`, flips included. */
  tile?: number;
  /** `false` hides the spawned object. @defaultValue `true` */
  visible?: boolean;
  /** Custom properties: props of the spawned object, or data for the game. */
  properties?: MapProperties;
}

/** A layer of a map file: tiles (`type: 'tiles'`) or objects (`type: 'objects'`). */
export interface TilemapFileLayer {
  /** What the layer holds. */
  type: 'tiles' | 'objects' | (string & {});
  /** Name of the layer, unique in the map. */
  name: string;
  /** Tiles: row-major tile values, `columns × rows` long, as in {@link TilemapData}. */
  tiles?: number[];
  /** Tiles: every tile blocks, unless its tileset lists the `solid` ones. */
  solid?: boolean;
  /** Tiles: see {@link TilemapData.sort}. */
  sort?: boolean;
  /** Objects: what is placed on the layer. */
  objects?: TilemapFileObject[];
  /** Scene layer it is drawn in. @defaultValue the scene layer with the same name, else the default one */
  layer?: string;
  /** @defaultValue `true` */
  visible?: boolean;
  /** 0 to 1. @defaultValue `1` */
  opacity?: number;
  /** Pixels its tiles are drawn to the right. @defaultValue `0` */
  offsetX?: number;
  /** Pixels its tiles are drawn lower. @defaultValue `0` */
  offsetY?: number;
  /** Custom properties. */
  properties?: MapProperties;
}

type PerTile = 'shapes' | 'animated' | 'heights' | 'sortOffsets' | 'properties';

/**
 * {@link Tileset} as imported from a JSON file, where TypeScript widens `[x, y]` pairs to arrays
 * and gives every tileset of a list the tile numbers of the others.
 */
export interface TilemapFileTileset extends Omit<Tileset, PerTile> {
  /** Non-rectangular solid tiles: corners in tile pixels. */
  shapes?: Record<number, number[][] | undefined>;
  /** Animated tiles. */
  animated?: Record<number, NonNullable<Tileset['animated']>[number] | undefined>;
  /** Height in pixels of what stands on the tile. */
  heights?: Record<number, number | undefined>;
  /** Pixels below the default foot of the tile, for depth sorting. */
  sortOffsets?: Record<number, number | undefined>;
  /** Custom properties by tile. */
  properties?: Record<number, MapProperties | undefined>;
}

/**
 * A whole map: the content of a `.tilemap.json` file with several layers, written by the tile
 * editor or by {@link importTiled} and shown with {@link loadTilemap} (JSON Schema:
 * `@blacklight/core/schema/tilemap.schema.json`). Files with one layer and one tileset
 * ({@link TilemapData}) are still valid.
 *
 * @example
 * ```json
 * {
 *   "projection": "isometric",
 *   "columns": 2, "rows": 1, "cellWidth": 64, "cellHeight": 32,
 *   "tilesets": [{ "image": "ground", "tileWidth": 64, "tileHeight": 32 }],
 *   "heights": [0, 16],
 *   "layers": [
 *     { "type": "tiles", "name": "ground", "tiles": [1, 2] },
 *     { "type": "objects", "name": "events", "objects": [{ "id": 1, "type": "Hero", "x": 32, "y": 16 }] }
 *   ]
 * }
 * ```
 */
export interface TilemapFile {
  /** Path or URL of the JSON Schema, for editors; ignored by the engine. */
  $schema?: string;
  /** How cells are laid out. @defaultValue `'orthogonal'` */
  projection?: Projection | (string & {});
  /** Staggered maps: `'y'` shifts every other row, `'x'` every other column. @defaultValue `'y'` */
  staggerAxis?: 'x' | 'y' | (string & {});
  /** Staggered maps: which rows or columns are shifted. @defaultValue `'odd'` */
  staggerIndex?: 'odd' | 'even' | (string & {});
  /** Width in cells. */
  columns: number;
  /** Height in cells. */
  rows: number;
  /** Width of a cell in pixels. */
  cellWidth: number;
  /** Height of a cell in pixels. */
  cellHeight: number;
  /** Tilesets, each with its `firstTile` (1 for the first). */
  tilesets: TilemapFileTileset[];
  /** Height of the ground of each cell in pixels, for every tile layer. @defaultValue flat */
  heights?: number[];
  /** Layers, back to front. */
  layers: TilemapFileLayer[];
  /** Custom properties of the map. */
  properties?: MapProperties;
}

/** An object of a loaded map, placed in the scene. */
export interface MapObject {
  /** Its id in the map. */
  id: number;
  /** Its name, `''` without one. */
  name: string;
  /** Its type, `''` without one. */
  type: string;
  /** Name of the map layer it is on. */
  layer: string;
  /** Shape drawn in the editor. */
  shape: MapObjectShape;
  /** Center in the scene, on the ground. */
  x: number;
  /** Center in the scene, on the ground. */
  y: number;
  /** Height of the ground there. */
  elevation: number;
  /** Cell of its center. */
  cell: Cell;
  /** Size of a rectangle, an ellipse or a tile; of the bounds of a polygon; 0 for a point. */
  width: number;
  /** Size of a rectangle, an ellipse or a tile; of the bounds of a polygon; 0 for a point. */
  height: number;
  /** Rotation in degrees. */
  angle: number;
  /** Corners in the scene of a polygon or a polyline (a patrol route), else empty. */
  points: Point[];
  /** Hitbox of its area around its center; `'none'` for points and polylines. */
  hitbox: HitboxSpec;
  /** Spawn props that put an object there: `this.spawn(Door, { ...object.placement })`. */
  placement: {
    /** Same as {@link MapObject.x}. */
    x: number;
    /** Same as {@link MapObject.y}. */
    y: number;
    /** Same as {@link MapObject.elevation}. */
    elevation: number;
    /** {@link MapObject.angle} in radians. */
    rotation: number;
    /** Scene layer of its map layer. */
    layer: string;
  };
  /** Custom properties. */
  properties: MapProperties;
  /** The object as written in the file. */
  source: TilemapFileObject;
}

/** What {@link loadTilemap} can be told. */
export interface LoadTilemapOptions {
  /** Where the map goes in the scene. @defaultValue 0, 0 */
  at?: Point;
  /**
   * What to do with the objects of a type, instead of spawning the game's object of that name. The
   * object it returns is found again with `map.spawned`.
   */
  on?: Record<string, (object: MapObject, map: LoadedTilemap) => GameObject | void>;
  /** `false` only reads the objects: nothing is spawned from them. @defaultValue `true` */
  spawn?: boolean;
}

/** A map in a scene, from {@link loadTilemap}. */
export interface LoadedTilemap {
  /** The first tile layer: cells, heights, paths, picking. */
  readonly ground: TilemapLayer;
  /** Every tile layer by its name in the map. */
  readonly layers: ReadonlyMap<string, TilemapLayer>;
  /** Geometry shared by the layers. */
  readonly grid: TileGrid;
  /** Area of the map in the scene, for `camera.bounds`. */
  readonly area: Rect;
  /** Every object of the map, in file order, spawned or not. */
  readonly objects: readonly MapObject[];
  /** Objects spawned for the map, by the id of the map object. */
  readonly spawned: ReadonlyMap<number, GameObject>;
  /** Custom properties of the map. */
  readonly properties: MapProperties;
  /** First map object with that name, else with that type. */
  find(what: string): MapObject | undefined;
}

/**
 * The tile layers of a map file as the data {@link TilemapLayer} shows, by layer name.
 * {@link loadTilemap} uses it; call it to show one layer on its own.
 *
 * @example
 * ```ts
 * import { TilemapLayer, tilemapLayers } from '@blacklight/core';
 * import town from './town.tilemap.json';
 *
 * this.spawn(TilemapLayer, { map: tilemapLayers(town).get('roofs') });
 * ```
 */
export function tilemapLayers(file: TilemapFile): Map<string, TilemapData> {
  if (!Array.isArray(file.layers)) {
    throw new Error(
      'This map has no `layers`: it is a single tile layer. Show it with `this.spawn(TilemapLayer, { map })`.',
    );
  }
  const [tileset, ...tilesets] = file.tilesets as Tileset[];
  if (!tileset) throw new Error('The map has no tileset: add one to `tilesets`.');
  const out = new Map<string, TilemapData>();
  for (const layer of file.layers) {
    if (layer.type !== 'tiles') {
      if (layer.type === 'objects') continue;
      throw new Error(
        `The map layer "${layer.name}" has the type "${layer.type}"; use "tiles" or "objects".`,
      );
    }
    out.set(layer.name, {
      tileset,
      ...(tilesets.length > 0 && { tilesets }),
      columns: file.columns,
      rows: file.rows,
      tiles: layer.tiles ?? [],
      solid: layer.solid,
      sort: layer.sort,
      projection: file.projection as Projection | undefined,
      staggerAxis: file.staggerAxis as 'x' | 'y' | undefined,
      staggerIndex: file.staggerIndex as 'odd' | 'even' | undefined,
      cellWidth: file.cellWidth,
      cellHeight: file.cellHeight,
      heights: file.heights,
      offsetX: layer.offsetX,
      offsetY: layer.offsetY,
    });
  }
  return out;
}

/** Engine classes a map can name without the game declaring them. */
const BUILT_IN: Record<string, GameObjectClass> = {
  TriggerZone: TriggerZone as unknown as GameObjectClass,
  WaterZone: WaterZone as unknown as GameObjectClass,
  AudioZone: AudioZone as unknown as GameObjectClass,
};

/**
 * Shows a map and spawns its objects. Each tile layer becomes a {@link TilemapLayer} in the scene
 * layer of the same name (or `layer`, or the default one). Each object is, in this order:
 *
 * 1. given to `options.on[type]` when there is one;
 * 2. spawned when its type is an object of the game, `TriggerZone`, `WaterZone` or `AudioZone`: at
 *    its center, with its `properties` as props, its name as a tag, and its area as hitbox when its class has
 *    none;
 * 3. drawn when it is a tile without a type (a tree placed by hand);
 * 4. left in `map.objects` for the game to read: spawn points, events.
 *
 * The images of the tilesets must be loaded (`static assets` of the scene).
 *
 * @example
 * ```ts
 * import { Scene, loadTilemap } from '@blacklight/core';
 * import town from './town.tilemap.json';
 *
 * export default class Town extends Scene<{ door?: string }> {
 *   static layers = ['ground', 'actors'];
 *   static layerSort = { actors: 'y' as const };
 *
 *   create({ door = 'start' }) {
 *     const map = loadTilemap(this, town, {
 *       on: {
 *         Door: (door) =>
 *           this.spawn(DoorZone, { ...door.placement, hitbox: door.hitbox, to: String(door.properties.to) }),
 *       },
 *     });
 *     const { x, y } = map.find(door)!;
 *     this.camera.follow(this.spawn('Hero', { x, y, layer: 'actors' }));
 *     this.camera.bounds = map.area;
 *   }
 * }
 * ```
 */
export function loadTilemap(
  scene: Scene<never>,
  file: TilemapFile,
  options: LoadTilemapOptions = {},
): LoadedTilemap {
  const maps = LOADED_MAPS.get(scene) ?? [];
  LOADED_MAPS.set(scene, maps);
  const map = new LoadedMap(scene, MAP_REPLAY.get(scene)?.[maps.length] ?? file, file, options);
  maps.push(map);
  map.show();
  return map;
}

/**
 * Maps shown in each scene, in the order of the `loadTilemap` calls.
 * @internal
 */
export const LOADED_MAPS = new WeakMap<Scene<never>, LoadedMap[]>();

/**
 * Files the next `loadTilemap` calls of a scene show instead of their own. Hot reload runs the new
 * `create()` on the maps of the first time, so every object gets the id it had, then edits them.
 * @internal
 */
export const MAP_REPLAY = new WeakMap<Scene<never>, TilemapFile[]>();

/**
 * What `loadTilemap` returns. Objects are kept by id: a rollback re-creates destroyed ones.
 * @internal
 */
export class LoadedMap implements LoadedTilemap {
  readonly objects: MapObject[] = [];
  /** Ids of the tile layers by name. */
  readonly layerIds = new Map<string, number>();
  /** By map object: the object spawned for it, and every object made while doing so. */
  readonly made = new Map<number, { object?: number; ids: number[] }>();
  private cache = new Map<string, TilemapLayer>();
  /** The file shown when the scene was created. */
  readonly first: TilemapFile;

  constructor(
    readonly scene: Scene<never>,
    /** The file shown. */
    public file: TilemapFile,
    /** The file `loadTilemap` was given. */
    readonly given: TilemapFile,
    private readonly options: LoadTilemapOptions,
  ) {
    this.first = file;
  }

  get layers(): ReadonlyMap<string, TilemapLayer> {
    const { cache, layerIds, scene } = this;
    let valid = cache.size === layerIds.size;
    for (const [name, layer] of cache)
      if (!layer.alive || layerIds.get(name) !== layer.id) valid = false;
    if (!valid) {
      this.cache = new Map();
      for (const [name, id] of layerIds) {
        const layer = scene.byId(id);
        if (layer instanceof TilemapLayer) this.cache.set(name, layer);
      }
    }
    return this.cache;
  }

  get ground(): TilemapLayer {
    const ground = this.layers.values().next().value;
    if (!ground) throw new Error('The map has no tile layer: add a layer with `"type": "tiles"`.');
    return ground;
  }

  get grid(): TileGrid {
    return this.ground.grid;
  }

  get area(): Rect {
    return this.ground.area;
  }

  get properties(): MapProperties {
    return this.file.properties ?? {};
  }

  get spawned(): ReadonlyMap<number, GameObject> {
    const out = new Map<number, GameObject>();
    for (const [id, { object }] of this.made) {
      const found = object === undefined ? undefined : this.scene.byId(object);
      if (found) out.set(id, found);
    }
    return out;
  }

  find(what: string): MapObject | undefined {
    return this.objects.find((o) => o.name === what) ?? this.objects.find((o) => o.type === what);
  }

  /** Spawns everything. */
  show(): void {
    const data = tilemapLayers(this.file);
    for (const layer of this.file.layers) {
      const map = data.get(layer.name);
      if (layer.type === 'tiles' && map) this.addLayer(layer, map);
    }
    // Every object is known before the first handler runs: a door can look for its other side.
    const placed = this.read(this.file);
    this.objects.push(...placed.map(([object]) => object));
    for (const [object, layer] of placed) this.make(object, layer);
  }

  addLayer(layer: TilemapFileLayer, map: TilemapData): void {
    const { x, y } = this.options.at ?? { x: 0, y: 0 };
    const spawned = this.scene.spawn(TilemapLayer, {
      map,
      x,
      y,
      layer: this.sceneLayer(layer),
      alpha: layer.opacity ?? 1,
      visible: layer.visible ?? true,
    });
    spawned.tags.add(layer.name);
    this.layerIds.set(layer.name, spawned.id);
  }

  /** Scene layer a layer of the map is drawn in. */
  sceneLayer(layer: TilemapFileLayer): string {
    if (layer.layer !== undefined) return layer.layer;
    const names = (this.scene.constructor as typeof Scene).layers;
    return names.includes(layer.name) ? layer.name : this.scene.defaultLayer;
  }

  /** The objects of a version of the file, placed on the ground as it is now. */
  read(file: TilemapFile): [MapObject, TilemapFileLayer][] {
    const { ground } = this;
    const at = this.options.at ?? { x: 0, y: 0 };
    return file.layers
      .filter((layer) => layer.type === 'objects')
      .flatMap((layer) =>
        (layer.objects ?? []).map((source): [MapObject, TilemapFileLayer] => [
          readObject(source, layer.name, this.sceneLayer(layer), at, ground),
          layer,
        ]),
      );
  }

  /** Spawns what a map object stands for. */
  make(object: MapObject, layer: TilemapFileLayer): void {
    const { scene, options } = this;
    if (options.spawn === false) return;
    const firstId = scene.newestId;
    const handler = options.on?.[object.type];
    const result = handler
      ? handler(object, this)
      : spawnObject(scene, this.file, object, Object.keys(options.on ?? {}));
    if (result && !handler) {
      if (layer.visible === false) result.visible = false;
      if (layer.opacity !== undefined) result.alpha *= layer.opacity;
    }
    const ids = [];
    for (let id = firstId + 1; id <= scene.newestId; id++) ids.push(id);
    if (result || ids.length > 0) this.made.set(object.id, { object: result?.id, ids });
  }
}

/** Places an object of the file in the scene. */
function readObject(
  source: TilemapFileObject,
  layer: string,
  sceneLayer: string,
  at: Point,
  ground: TilemapLayer,
): MapObject {
  const shape = (source.shape ?? (source.tile ? 'tile' : 'point')) as MapObjectShape;
  let { width = 0, height = 0 } = source;
  let x = source.x;
  let y = source.y;
  let points: Point[] = [];
  let hitbox: HitboxSpec = 'none';
  if (shape === 'polygon' || shape === 'polyline') {
    const corners = (source.points ?? []).map(([px = 0, py = 0]) => ({ x: x + px, y: y + py }));
    if (corners.length === 0)
      throw new Error(`Map object ${source.id} is a ${shape} without \`points\`.`);
    const left = Math.min(...corners.map((p) => p.x));
    const top = Math.min(...corners.map((p) => p.y));
    width = Math.max(...corners.map((p) => p.x)) - left;
    height = Math.max(...corners.map((p) => p.y)) - top;
    x = left + width / 2;
    y = top + height / 2;
    points = corners.map((p) => ({ x: p.x + at.x, y: p.y + at.y }));
    const local = corners.map((p): [number, number] => [p.x - x, p.y - y]);
    if (shape === 'polygon') {
      const parts = convexParts(local);
      hitbox =
        parts.length === 1
          ? { type: 'polygon', points: parts[0]! }
          : { type: 'box', x: -width / 2, y: -height / 2, width, height };
    }
  } else if (shape !== 'point') {
    x += width / 2;
    y += height / 2;
    hitbox =
      shape !== 'ellipse'
        ? { type: 'box', x: -width / 2, y: -height / 2, width, height }
        : width === height
          ? { type: 'circle', radius: width / 2 }
          : { type: 'polygon', points: ELLIPSE.map(([ex, ey]) => [ex * width, ey * height]) };
  }
  x += at.x;
  y += at.y;
  const elevation = ground.elevationAt(x, y);
  const angle = source.angle ?? 0;
  return {
    id: source.id,
    name: source.name ?? '',
    type: source.type ?? '',
    layer,
    shape,
    x,
    y,
    elevation,
    cell: ground.cellAt(x, y),
    width,
    height,
    angle,
    points,
    hitbox,
    placement: { x, y, elevation, rotation: angle * DEG, layer: sceneLayer },
    properties: source.properties ?? {},
    source,
  };
}

/** Corners of an ellipse of size 1: sixteen points, written out so every machine has the same. */
const ELLIPSE: [number, number][] = (() => {
  const quarter = [
    [0.5, 0],
    [0.4619397662556434, 0.1913417161825449],
    [0.35355339059327373, 0.35355339059327373],
    [0.1913417161825449, 0.4619397662556434],
  ] as const;
  return [
    ...quarter.map(([x, y]): [number, number] => [x, y]),
    ...quarter.map(([x, y]): [number, number] => [-y, x]),
    ...quarter.map(([x, y]): [number, number] => [-x, -y]),
    ...quarter.map(([x, y]): [number, number] => [y, -x]),
  ];
})();

function spawnObject(
  scene: Scene<never>,
  file: TilemapFile,
  object: MapObject,
  handled: string[],
): GameObject | undefined {
  const { source } = object;
  const Class = object.type ? findClass(scene, object.type, handled) : undefined;
  if (!Class && (object.type || !source.tile)) return undefined;
  const { x, y } = object;
  const props: Record<string, unknown> = {
    ...(Class && object.properties),
    ...object.placement,
    ...(source.visible === false && { visible: false }),
  };
  if (Class) {
    const own = (Class as typeof GameObject).hitbox;
    if (own === 'none' && object.hitbox !== 'none' && !('hitbox' in props)) {
      // A zone takes the outline itself: it may be concave.
      const isZone = (Class as unknown) === TriggerZone || Class.prototype instanceof TriggerZone;
      if (object.shape === 'polygon' && isZone)
        props.points = object.points.map((p) => [p.x - x, p.y - y]);
      else props.hitbox = object.hitbox;
    }
  } else {
    const { tile } = readTile(source.tile!);
    const tileset = (file.tilesets as Tileset[]).findLast((t) => (t.firstTile ?? 1) <= tile);
    Object.assign(props, {
      // It stands on its bottom edge, where trees and houses are sorted by.
      y: y + object.height / 2,
      size: { width: object.width, height: object.height },
      tile: source.tile,
      tileset,
    });
  }
  const result = scene.spawn((Class ?? MapTile) as GameObjectClass, props as never);
  if (object.name) result.tags.add(object.name);
  return result;
}

function findClass(
  scene: Scene<never>,
  type: string,
  handled: string[],
): GameObjectClass | undefined {
  try {
    const found = scene.game.objectClass(type, scene.name) as GameObjectClass | undefined;
    if (found) return found;
  } catch (error) {
    // Not an object of the game: data, unless it looks like a typo.
    const close = /Did you mean "[^"]+"\?/.exec(String(error))?.[0] ?? didYouMean(type, handled);
    if (close && !BUILT_IN[type])
      console.warn(
        `[blacklight] The map has an object of type "${type}", which no object of the game has. ${close.trim()} It is kept in \`map.objects\`.`,
      );
  }
  return BUILT_IN[type];
}

/**
 * A single tile placed as an object in a map: a tree, a lamp, a house. {@link loadTilemap} spawns
 * one for each tile object without a type. Its position is the middle of its bottom edge, so it
 * sorts by depth from there.
 *
 * @example
 * ```ts
 * import { MapTile } from '@blacklight/core';
 *
 * const tree = this.spawn(MapTile, { x: 320, y: 400, tile: 12, tileset: outdoor });
 * ```
 */
export class MapTile extends GameObject {
  /** Tile shown: a value like those of a map, flips included. Set it at spawn. */
  tile = 0;
  /** Tileset it comes from. Set it at spawn. */
  tileset: Tileset | undefined;
  /** Size it is drawn at. @defaultValue the size of the tile */
  size:
    | {
        /** Width in pixels. */
        width: number;
        /** Height in pixels. */
        height: number;
      }
    | undefined;
  private readonly view = new PixiSprite();

  constructor() {
    super();
    this.view.anchor.set(0.5);
    this.addChild(this.view);
    this.markEngineKeys();
  }

  override create(): void {
    const { tileset } = this;
    if (!tileset) return;
    const { tile, flip } = readTile(this.tile);
    const { tileWidth: w, tileHeight: h, margin = 0, spacing = 0 } = tileset;
    const path = this.game.assets.find(tileset.image, {
      preferDirs: [`scenes/${this.scene.name}`],
      extensions: IMAGE_EXTENSIONS,
    })[0]!;
    const image = this.game.assets.texture(path);
    const across = Math.max(1, Math.floor((image.frame.width - margin + spacing) / (w + spacing)));
    const index = tile - (tileset.firstTile ?? 1);
    const row = Math.floor(index / across);
    this.view.texture = new Texture({
      source: image.source,
      frame: new Rectangle(
        image.frame.x + margin + (index - row * across) * (w + spacing),
        image.frame.y + margin + row * (h + spacing),
        w,
        h,
      ),
    });
    const { width, height } = this.size ?? { width: w, height: h };
    this.view.y = -height / 2;
    const sx = flip.x ? -1 : 1;
    const sy = flip.y ? -1 : 1;
    if (flip.diagonal) {
      this.view.rotation = Math.PI / 2;
      this.view.scale.set((sy * height) / w, (-sx * width) / h);
    } else {
      this.view.scale.set((sx * width) / w, (sy * height) / h);
    }
  }

  override onRestore(): void {
    this.create();
  }

  override snapshotState() {
    return {
      tile: this.tile,
      tileset: this.tileset && (JSON.parse(JSON.stringify(this.tileset)) as Tileset),
      size: this.size && { ...this.size },
    };
  }

  override restoreState(state: Record<string, unknown>): void {
    this.tile = state.tile as number;
    this.tileset = state.tileset as Tileset | undefined;
    this.size = state.size as MapTile['size'];
  }
}
