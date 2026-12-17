import { Container as PixiContainer, Rectangle, Sprite as PixiSprite, Texture } from 'pixi.js';
import type { Camera } from '../camera';
import type { SolidProvider } from '../collision/world';
import { toWorld, type WorldShape } from '../collision/shapes';
import { DepthLayer, DepthTile } from '../depth';
import type { Point, Rect } from '../math';
import { IMAGE_EXTENSIONS } from '../assets';
import type { Cell, PathSearchOptions } from '../pathfinding';
import type { AssetKey } from '../register';
import { GameObject } from './game-object';
import { sameJson } from '../serialize';
import { TileGrid, type Projection } from './tile-grid';
import { TIME_EPSILON_MS } from '../time-epsilon';

/** Value of a custom property of a tile, a layer or a map object. */
export type MapPropertyValue =
  | string
  | number
  | boolean
  | null
  | MapPropertyValue[]
  | {
      /** A field of the object. */
      [key: string]: MapPropertyValue;
    };

/** Custom properties by name. */
export type MapProperties = Record<string, MapPropertyValue | undefined>;

/**
 * Rules an editor paints a terrain with (auto-tiling): which tile fits which neighbors. The engine
 * ignores them: a painted map holds plain tile numbers.
 *
 * A mask adds up the neighbors that belong to the terrain: `1` top, `2` top right, `4` right,
 * `8` bottom right, `16` bottom, `32` bottom left, `64` left, `128` top left. On isometric maps
 * "top" is the previous row (up-right on screen) and "right" the next column (down-right).
 */
export interface TerrainRule {
  /** Name shown in the editor (`'grass'`). */
  name: string;
  /** CSS color of the terrain in the editor. */
  color?: string;
  /**
   * Which bits count: `'blob'` uses edges, and corners between two set edges (47 tiles);
   * `'edge'` the four edges (16 tiles); `'corner'` the four corners (16-tile Wang sets).
   */
  mode: 'blob' | 'edge' | 'corner' | (string & {});
  /** Tiles of the terrain (numbers in this tileset); several with the same mask are variants. */
  tiles: {
    /** Tile number in this tileset. */
    tile: number;
    /** Neighbors it fits. */
    mask: number;
    /** How often a variant is picked, relative to the others. @defaultValue `1` */
    weight?: number;
  }[];
}

/** Tile images and per-tile properties. Tile numbers start at 1; 0 is an empty cell. */
export interface Tileset {
  /** Tileset image (asset key or path). */
  image: AssetKey;
  /** Width of one tile in pixels. */
  tileWidth: number;
  /** Height of one tile in pixels. */
  tileHeight: number;
  /** Pixels around the image. @defaultValue `0` */
  margin?: number;
  /** Pixels between tiles. @defaultValue `0` */
  spacing?: number;
  /** Solid tiles. Omitted: every tile is solid when the layer is `solid`. */
  solid?: number[];
  /** One-way tiles: solid from above only. */
  jumpThru?: number[];
  /** Non-rectangular solid tiles (slopes): polygon points in tile pixels. */
  shapes?: Record<number, [number, number][]>;
  /** Animated tiles: tile → frames (tile numbers) and frame rate. */
  animated?: Record<
    number,
    {
      /** Tile numbers shown in turn. */
      frames: number[];
      /** Frames per second. */
      fps: number;
    }
  >;
  /** Name shown in editors. */
  name?: string;
  /**
   * Number its first tile has in the map, for maps with several tilesets. The tile numbers of
   * `solid`, `shapes` and the other fields stay the tileset's own, from 1. @defaultValue `1`
   */
  firstTile?: number;
  /** Pixels its tiles are drawn to the right of their cell. @defaultValue `0` */
  offsetX?: number;
  /** Pixels its tiles are drawn below their cell. @defaultValue `0` */
  offsetY?: number;
  /** Tiles that are blocks: height in pixels of what stands on them (crates, stairs). */
  heights?: Record<number, number>;
  /**
   * Where a tile stands for depth sorting, in pixels below the default (the bottom of its cell,
   * the middle on isometric maps).
   */
  sortOffsets?: Record<number, number>;
  /** Custom properties by tile, read with `getTileProperties()`. */
  properties?: Record<number, MapProperties>;
  /** Auto-tiling rules for editors; the engine ignores them. */
  terrains?: TerrainRule[];
}

/** A tile layer written by hand or exported from the VS Code scene editor. */
export interface TilemapData {
  /** Images and properties of the tiles. */
  tileset: Tileset;
  /** Width in tiles. */
  columns: number;
  /** Height in tiles. */
  rows: number;
  /** Row-major tile numbers, `columns × rows` long; 0 = empty. */
  tiles: number[];
  /** Every non-empty tile blocks movement (unless `tileset.solid` lists the solid ones). */
  solid?: boolean;
  /** Tilesets after the first one, each with its `firstTile`. */
  tilesets?: Tileset[];
  /** How cells are laid out. @defaultValue `'orthogonal'` */
  projection?: Projection;
  /** Staggered maps: `'y'` shifts every other row, `'x'` every other column. @defaultValue `'y'` */
  staggerAxis?: 'x' | 'y';
  /** Staggered maps: which rows or columns are shifted. @defaultValue `'odd'` */
  staggerIndex?: 'odd' | 'even';
  /** Width of a cell in pixels, when tiles are drawn larger. @defaultValue the tileset's tile width */
  cellWidth?: number;
  /** Height of a cell in pixels, when tiles are drawn larger. @defaultValue the tileset's tile height */
  cellHeight?: number;
  /** Height of the ground of each cell in pixels, row by row, 0 or more. @defaultValue flat */
  heights?: number[];
  /**
   * In a scene layer of `static layerSort`: `true` sorts every tile among the objects, `false`
   * none. @defaultValue the tiles that rise above their cell (tall images, blocks, raised ground)
   */
  sort?: boolean;
  /** Pixels the tiles are drawn to the right; collisions and cells do not move. @defaultValue `0` */
  offsetX?: number;
  /** Pixels the tiles are drawn lower. @defaultValue `0` */
  offsetY?: number;
}

/**
 * The subset of a Tiled JSON map (`.tmj`, embedded tilesets) the importer reads. Field names are
 * Tiled's.
 */
export interface TiledMap {
  /** Map width in tiles. */
  width: number;
  /** Map height in tiles. */
  height: number;
  /** Tile width in pixels. */
  tilewidth: number;
  /** Tile height in pixels. */
  tileheight: number;
  /** Layers; only `tilelayer` layers become tilemap layers. */
  layers: {
    /** Layer name in Tiled. */
    name: string;
    /** Layer type: `tilelayer`, `objectgroup`, `imagelayer` or `group`; only tile layers are read. */
    type: string;
    /** Row-major global tile ids of a tile layer (0 = empty, high bits = flips). */
    data?: number[];
    /** Layer width in tiles. */
    width?: number;
    /** Layer height in tiles. */
    height?: number;
  }[];
  /** Tilesets embedded in the map; the importer uses the first one. */
  tilesets: {
    /** Global id of the tileset's first tile. */
    firstgid: number;
    /** Tileset image in Tiled; ignored, `fromTiled` takes the image as an argument. */
    image?: string;
    /** Pixels around the image. */
    margin?: number;
    /** Pixels between tiles. */
    spacing?: number;
    /** Tiles with properties or animations. */
    tiles?: {
      /** Local tile id (0-based within the tileset). */
      id: number;
      /** Custom properties (`solid`, `jumpThru` are read). */
      properties?: {
        /** Property name. */
        name: string;
        /** Property value. */
        value: unknown;
      }[];
      /** Animation frames of the tile. */
      animation?: {
        /** Local tile id of the frame. */
        tileid: number;
        /** Frame duration in ms. */
        duration: number;
      }[];
    }[];
  }[];
}

const CHUNK = 16;
const MAX_TEXTURE = 4096;
/** Chunks in a row of chunk keys. */
/** @internal Chunks are numbered by row: this many per row at most. */
export const CHUNK_ROW = 4096;
const TILED_FLAGS = 0x1fffffff;

/** Bits added to a tile number to draw the tile mirrored; the same ones as Tiled's. */
const FLIP_X = 0x80000000;
const FLIP_Y = 0x40000000;
const FLIP_DIAGONAL = 0x20000000;

/** How a tile is drawn in its cell. */
export interface TileFlip {
  /** Mirrored left to right. */
  x: boolean;
  /** Mirrored top to bottom. */
  y: boolean;
  /** Mirrored over its diagonal first; with `x` or `y`, a quarter turn. */
  diagonal: boolean;
}

/**
 * Splits a value of a map's `tiles` into the tile number and how it is mirrored. Flips are high
 * bits of the value, as in Tiled: `0x80000000` horizontal, `0x40000000` vertical, `0x20000000`
 * diagonal.
 *
 * @example
 * ```ts
 * import { readTile } from '@blacklight/core';
 *
 * readTile(2147483653); // { tile: 5, flip: { x: true, y: false, diagonal: false } }
 * ```
 */
export function readTile(value: number): {
  /** The tile number, 0 for an empty cell. */
  tile: number;
  /** How it is mirrored. */
  flip: TileFlip;
} {
  return {
    tile: value & TILED_FLAGS,
    flip: {
      x: (value & FLIP_X) !== 0,
      y: (value & FLIP_Y) !== 0,
      diagonal: (value & FLIP_DIAGONAL) !== 0,
    },
  };
}

/**
 * The value that puts a tile in a map's `tiles`, mirrored: the opposite of {@link readTile}.
 *
 * @example
 * ```ts
 * import { writeTile } from '@blacklight/core';
 *
 * map.tiles[0] = writeTile(5, { x: true });
 * ```
 */
export function writeTile(tile: number, flip: Partial<TileFlip> = {}): number {
  if (tile === 0) return 0;
  return tile + (flip.x ? FLIP_X : 0) + (flip.y ? FLIP_Y : 0) + (flip.diagonal ? FLIP_DIAGONAL : 0);
}

/** Turns a point of a tile image like the tile (Tiled's order: diagonal, then x, then y). */
function flipPoint(x: number, y: number, w: number, h: number, flip: TileFlip): [number, number] {
  if (flip.diagonal) [x, y, w, h] = [y, x, h, w];
  return [flip.x ? w - x : x, flip.y ? h - y : y];
}

/**
 * The map object each layer was given, which its own copy drifts from as the game changes tiles.
 * An edited map is compared to it. `loaded`: by a later `load()`, not by its spawn props.
 * @internal
 */
export const MAP_SOURCES = new WeakMap<TilemapLayer, { map: TilemapData; loaded: boolean }>();

/** `now`, changed as `was` became `next`; what `now` changed on its own stays where they agree. */
const merge = (now: number[], was: number[], next: number[]) =>
  next.map((value, i) => (was[i] === value ? now[i]! : value));

/** Refuses a map whose lists do not have one value per cell. */
function checkSize(map: TilemapData): void {
  if (map.tiles.length !== map.columns * map.rows) {
    throw new Error(
      `Tilemap has ${map.tiles.length} tiles; columns × rows is ${map.columns * map.rows}.`,
    );
  }
  if (map.heights && map.heights.length !== map.tiles.length) {
    throw new Error(
      `Tilemap has ${map.heights.length} heights; it needs one for each of its ${map.tiles.length} cells.`,
    );
  }
}

/** Everything about how a map looks except the content of its cells. */
const look = (map: TilemapData) => JSON.stringify({ ...map, tiles: 0, heights: 0 });

function sameAreas(
  a: readonly Rect[] | undefined | 'nothing',
  b: readonly Rect[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a === 'nothing' || a.length !== b.length) return false;
  return a.every((r, i) => {
    const s = b[i]!;
    return r.x === s.x && r.y === s.y && r.width === s.width && r.height === s.height;
  });
}

/**
 * A grid of tiles: rectangles, isometric or staggered diamonds. Tiles are drawn in cached chunks;
 * solid tiles block objects that move with `move()` and behaviors, and stop raycasts.
 *
 * In a scene layer of `static layerSort`, tiles that rise above their cell (trees, walls, raised
 * ground) are drawn one by one among the objects, so characters pass behind them.
 *
 * @example
 * ```ts
 * import level from './level-1.tilemap.json';
 * const ground = this.spawn(TilemapLayer, { map: level });
 * ground.setTile(4, 10, 0); // dig a hole
 * ```
 */
export class TilemapLayer extends GameObject implements SolidProvider {
  /** Geometry of the map: cells, neighbors, paths. Positions are relative to the layer. */
  grid = new TileGrid({ columns: 0, rows: 0, cellWidth: 1, cellHeight: 1 });
  /** Map to show; set with spawn props or `load()`. */
  map: TilemapData | undefined;
  private data: TilemapData | undefined;
  private textures: Texture[] = [];
  /** Cells side by side in a chunk. */
  private chunkColumns = CHUNK;
  private chunks = new Map<number, PixiContainer>();
  /** Chunks whose tiles changed since they were drawn, or that were never drawn. */
  private readonly stale = new Set<number>();
  /** Where each chunk can draw, relative to the layer. */
  private readonly chunkAreas = new Map<number, Rect>();
  /** The areas of the last {@link TilemapLayer.showChunks}, when there is nothing left to draw. */
  private shown: readonly Rect[] | undefined | 'nothing' = 'nothing';
  private peak: number | undefined;
  /** Chunks whose tiles are still drawn one by one, to be drawn in a texture. */
  private readonly unbaked = new Set<number>();
  private readonly baked = new Map<number, Texture>();
  private readonly animatedLayer = new PixiContainer();
  private animatedSprites: { sprite: PixiSprite; tile: number; chunk: number | undefined }[] = [];
  /** Tiles drawn one by one in the scene layer, by cell index, with their place in the map. */
  private readonly raised = new Map<
    number,
    { sprite: DepthTile; x: number; y: number; scaleX: number; scaleY: number; depth: number }
  >();
  /** Where the raised tiles were last drawn: `x y scaleX scaleY alpha visible`. */
  private raisedAt = '';
  /** Game time since the map was shown, in ms (whole steps add up exactly in ms, not in s). */
  private animationMs = 0;

  constructor() {
    super();
    this.markEngineKeys();
  }

  override create(): void {
    this.scene.collisions.providers.add(this);
    if (!this.map) return;
    this.load(this.map);
    MAP_SOURCES.get(this)!.loaded = false;
  }

  override onRestore(): void {
    this.create();
  }

  override snapshotState(previous?: Record<string, unknown>) {
    // Copying a large map takes milliseconds; comparing it does not.
    if (previous && sameJson(this.data, previous.map)) return { map: previous.map };
    return { map: this.data ? JSON.parse(JSON.stringify(this.data)) : undefined };
  }

  override restoreState(state: Record<string, unknown>): void {
    const map = state.map as TilemapData | undefined;
    if (!map) return;
    this.map = map;
    // A layer already on screen redraws now; a re-created one loads in onRestore.
    if (
      this.data &&
      (JSON.stringify(map.tiles) !== JSON.stringify(this.data.tiles) ||
        JSON.stringify(map.heights) !== JSON.stringify(this.data.heights))
    ) {
      const source = MAP_SOURCES.get(this)!;
      this.load(map);
      MAP_SOURCES.set(this, source);
    }
  }

  override onDestroy(): void {
    this.scene?.collisions.providers.delete(this);
    for (const { sprite } of this.raised.values()) sprite.destroy();
    this.raised.clear();
    for (const key of [...this.chunks.keys()]) this.dropChunk(key);
  }

  /** @internal The flat part of a map is under everything else in its layer. */
  override sortDepth(): number {
    return -Infinity;
  }

  /** Width of a tile in pixels (0 before a map is loaded). */
  get tileWidth(): number {
    return this.data?.tileset.tileWidth ?? 0;
  }
  /** Height of a tile in pixels (0 before a map is loaded). */
  get tileHeight(): number {
    return this.data?.tileset.tileHeight ?? 0;
  }
  /** Width of a cell in pixels: the tile width unless the map sets `cellWidth`. */
  get cellWidth(): number {
    return this.data ? this.grid.cellWidth : 0;
  }
  /** Height of a cell in pixels: the tile height unless the map sets `cellHeight`. */
  get cellHeight(): number {
    return this.data ? this.grid.cellHeight : 0;
  }
  /** How the cells are laid out. */
  get projection(): Projection {
    return this.grid.projection;
  }
  /**
   * Area the map covers in the scene, raised ground included: `camera.bounds = ground.area` keeps
   * the camera inside the map.
   */
  get area(): Rect {
    const t = this.sceneTransform();
    const top = this.highest();
    return {
      x: t.x,
      y: t.y - top,
      width: this.grid.width * t.scaleX,
      height: this.grid.height * t.scaleY + top,
    };
  }
  /** Width of the map in tiles. */
  get columns(): number {
    return this.data?.columns ?? 0;
  }
  /** Height of the map in tiles. */
  get rows(): number {
    return this.data?.rows ?? 0;
  }

  /** Shows a map (the images of its tilesets must be loaded). */
  load(map: TilemapData): void {
    if ('layers' in map) {
      throw new Error(
        'This map has several layers: show it with `loadTilemap(scene, map)`, which spawns one TilemapLayer for each tile layer.',
      );
    }
    checkSize(map);
    if (map.heights?.some((height) => !(height >= 0)))
      throw new Error('Tilemap heights are pixels above the ground: use 0 or more.');
    this.grid = new TileGrid({
      ...map,
      cellWidth: map.cellWidth ?? map.tileset.tileWidth,
      cellHeight: map.cellHeight ?? map.tileset.tileHeight,
    });
    this.data = {
      ...map,
      tiles: [...map.tiles],
      ...(map.heights && { heights: [...map.heights] }),
    };
    MAP_SOURCES.set(this, { map, loaded: true });
    this.textures = [];
    for (const tileset of this.tilesets()) this.loadTextures(tileset);
    for (const { sprite } of this.animatedSprites) sprite.destroy();
    this.animatedSprites = [];
    for (const { sprite } of this.raised.values()) sprite.destroy();
    this.raised.clear();
    for (const key of [...this.chunks.keys()]) this.dropChunk(key);
    this.removeChildren();
    // Tiles larger than their cell cover the chunk behind: chunks are then drawn back to front.
    this.sortableChildren = this.overlapping();
    // Staggered rows are interleaved from one side of the map to the other.
    this.chunkColumns = this.projection === 'staggered' ? Math.max(1, map.columns) : CHUNK;
    this.stale.clear();
    this.measureAgain();
    // Drawn when a camera first shows them: a large map has thousands.
    for (let cy = 0; cy < Math.ceil(map.rows / CHUNK); cy++) {
      for (let cx = 0; cx < Math.ceil(map.columns / this.chunkColumns); cx++)
        this.stale.add(cy * CHUNK_ROW + cx);
    }
    // Under every chunk.
    if (this.sortableChildren) this.animatedLayer.zIndex = -CHUNK_ROW;
    this.addChild(this.animatedLayer);
  }

  /**
   * @internal Shows an edited version of its map and keeps the cells the game changed, unless they
   * were edited too. `redraw`: draw every cell again.
   */
  edit(next: TilemapData, redraw = false): void {
    checkSize(next);
    const { data } = this;
    const source = MAP_SOURCES.get(this);
    if (!data || !source) return this.load(next);
    const { map: was, loaded } = source;
    let map = next;
    if (next.columns === was.columns && next.rows === was.rows) {
      const flat = next.tiles.map(() => 0);
      map = { ...next, tiles: merge(data.tiles, was.tiles, next.tiles) };
      if (data.heights || was.heights || next.heights)
        map.heights = merge(data.heights ?? flat, was.heights ?? flat, next.heights ?? flat);
    }
    if (redraw || map === next || look(next) !== look(was)) this.load(map);
    else {
      const chunks = new Set<number>();
      map.tiles.forEach((tile, i) => {
        if (tile === data.tiles[i] && (map.heights?.[i] ?? 0) === (data.heights?.[i] ?? 0)) return;
        const row = Math.floor(i / data.columns);
        const column = i - row * data.columns;
        chunks.add(Math.floor(row / CHUNK) * CHUNK_ROW + Math.floor(column / this.chunkColumns));
      });
      data.tiles = map.tiles;
      data.heights = map.heights;
      for (const key of chunks) this.stale.add(key);
      this.measureAgain();
    }
    MAP_SOURCES.set(this, { map: next, loaded });
  }

  private loadTextures(tileset: Tileset): void {
    const path = this.game.assets.find(tileset.image, {
      baseDir: (this.constructor as typeof TilemapLayer).objectPath,
      preferDirs: [`scenes/${this.scene.name}`],
      extensions: IMAGE_EXTENSIONS,
    })[0]!;
    const image = this.game.assets.texture(path);
    const { tileWidth: tw, tileHeight: th, margin = 0, spacing = 0, firstTile = 1 } = tileset;
    let at = firstTile - 1;
    for (let y = margin; y + th <= image.frame.height; y += th + spacing) {
      for (let x = margin; x + tw <= image.frame.width; x += tw + spacing) {
        this.textures[at++] = new Texture({
          source: image.source,
          frame: new Rectangle(image.frame.x + x, image.frame.y + y, tw, th),
        });
      }
    }
  }

  private overlapping(): boolean {
    const { cellWidth, cellHeight, projection } = this.grid;
    return (
      projection !== 'orthogonal' ||
      this.tilesets().some((t) => t.tileWidth !== cellWidth || t.tileHeight !== cellHeight)
    );
  }

  /** Every tileset of the map, first tile numbers growing. */
  private tilesets(): Tileset[] {
    const data = this.data!;
    return data.tilesets?.length ? [data.tileset, ...data.tilesets] : [data.tileset];
  }

  /** Tileset of a tile, and the tile's number in it. */
  private tilesetOf(tile: number): { tileset: Tileset; local: number } {
    const data = this.data!;
    let tileset = data.tileset;
    for (const other of data.tilesets ?? []) {
      const first = other.firstTile ?? 1;
      if (first <= tile && first >= (tileset.firstTile ?? 1)) tileset = other;
    }
    return { tileset, local: tile - (tileset.firstTile ?? 1) + 1 };
  }

  private highest(): number {
    return (this.peak ??= this.findHighest());
  }

  private findHighest(): number {
    let top = 0;
    for (const height of this.data?.heights ?? []) top = Math.max(top, height);
    let block = 0;
    if (this.data)
      for (const tileset of this.tilesets())
        for (const height of Object.values(tileset.heights ?? {})) block = Math.max(block, height);
    return top + block;
  }

  private value(column: number, row: number): number {
    if (!this.data || !this.grid.contains(column, row)) return 0;
    return this.data.tiles[row * this.data.columns + column]!;
  }

  /** Tile number at a cell (0 when empty or outside), without its flips. */
  getTile(column: number, row: number): number {
    return this.value(column, row) & TILED_FLAGS;
  }

  /** How the tile of a cell is mirrored. */
  getFlip(column: number, row: number): TileFlip {
    return readTile(this.value(column, row)).flip;
  }

  /** Custom properties of the tile of a cell; empty when it has none. */
  getTileProperties(column: number, row: number): MapProperties {
    const tile = this.getTile(column, row);
    if (tile === 0) return {};
    const { tileset, local } = this.tilesetOf(tile);
    return tileset.properties?.[local] ?? {};
  }

  /** Changes a cell and redraws its chunk. */
  setTile(column: number, row: number, tile: number, flip?: Partial<TileFlip>): void {
    if (!this.data || !this.grid.contains(column, row)) return;
    this.data.tiles[row * this.data.columns + column] = flip ? writeTile(tile, flip) : tile;
    this.redraw(column, row);
  }

  /** Raises or lowers the ground of a cell, in pixels from 0. */
  setHeight(column: number, row: number, height: number): void {
    const { data } = this;
    if (!data || !this.grid.contains(column, row)) return;
    data.heights ??= data.tiles.map(() => 0);
    data.heights[row * data.columns + column] = Math.max(0, height);
    // Higher ground may show from further away.
    this.measureAgain();
    this.redraw(column, row);
  }

  /** Height of the ground of a cell, without its tile. */
  private groundHeight(column: number, row: number): number {
    return this.grid.contains(column, row)
      ? (this.data?.heights?.[row * this.grid.columns + column] ?? 0)
      : 0;
  }

  /**
   * Height in pixels of what stands on a cell: its ground plus its tile when that is a block
   * (`tileset.heights`). 0 outside the map.
   */
  getHeight(column: number, row: number): number {
    const tile = this.getTile(column, row);
    const ground = this.groundHeight(column, row);
    if (tile === 0) return ground;
    const { tileset, local } = this.tilesetOf(tile);
    return ground + (tileset.heights?.[local] ?? 0);
  }

  /** `true` when the cell holds a solid tile (one-way tiles do not count). */
  isSolid(column: number, row: number): boolean {
    const tile = this.getTile(column, row);
    if (!this.data || tile === 0) return false;
    const { tileset, local } = this.tilesetOf(tile);
    if (tileset.jumpThru?.includes(local)) return false;
    return tileset.solid ? tileset.solid.includes(local) : !!this.data.solid;
  }

  /**
   * Cell whose ground is at a point of the scene, as if the map were flat: the cell an object
   * stands on. For the cell seen under the pointer on a map with heights, use {@link pickCell}.
   */
  cellAt(x: number, y: number): Cell {
    const t = this.sceneTransform();
    const { grid } = this;
    if (grid.projection === 'orthogonal') {
      return {
        column: Math.floor((x - t.x) / (this.cellWidth * t.scaleX)),
        row: Math.floor((y - t.y) / (this.cellHeight * t.scaleY)),
      };
    }
    return grid.cellAt((x - t.x) / t.scaleX, (y - t.y) / t.scaleY);
  }

  /**
   * Where an object standing on a cell is: the center of the cell on the ground, and the height
   * it stands at. Spawn props take it as is.
   *
   * @example
   * ```ts
   * this.spawn(Chest, { ...ground.cellToScene(4, 2) });
   * ```
   */
  cellToScene(
    column: number,
    row: number,
  ): Point & {
    /** Height of the cell, for `GameObject.elevation`. */
    elevation: number;
  } {
    const t = this.sceneTransform();
    const { x, y } = this.grid.center(column, row);
    return {
      x: t.x + x * t.scaleX,
      y: t.y + y * t.scaleY,
      elevation: this.getHeight(column, row) * t.scaleY,
    };
  }

  /** Height of the ground under a point of the scene, for objects that move freely. */
  elevationAt(x: number, y: number): number {
    const { column, row } = this.cellAt(x, y);
    return this.getHeight(column, row) * this.sceneTransform().scaleY;
  }

  /**
   * Cell seen at a point of the scene, heights included: the top or the front side of the cell
   * nearest to the viewer. `undefined` outside the map.
   *
   * @example
   * ```ts
   * if (this.pointer.pressed) {
   *   const cell = ground.pickCell(this.pointer.x, this.pointer.y);
   *   if (cell) grid.moveTo(cell.column, cell.row);
   * }
   * ```
   */
  pickCell(x: number, y: number): Cell | undefined {
    const t = this.sceneTransform();
    const { grid } = this;
    const px = (x - t.x) / t.scaleX;
    const py = (y - t.y) / t.scaleY;
    // Down the screen from the point, the front cells come last: start with the lowest ground a
    // raised cell could be seen here from, and go up to the point itself.
    let at = py + this.highest();
    while (at >= py) {
      const cell = grid.cellAt(px, at);
      const center = grid.center(cell.column, cell.row);
      const half =
        grid.projection === 'orthogonal'
          ? grid.cellHeight / 2
          : (1 - Math.abs(px - center.x) / (grid.cellWidth / 2)) * (grid.cellHeight / 2);
      const back = center.y - half;
      if (grid.contains(cell.column, cell.row)) {
        if (back - this.getHeight(cell.column, cell.row) <= py) return cell;
      }
      // Just above the far edge of this cell; a corner of a diamond has no width to cross.
      at = Math.min(back, at) - 0.001;
    }
    return undefined;
  }

  /** Where a cell is on screen, in virtual pixels of the design area (through the camera). */
  cellToScreen(column: number, row: number, camera: Camera = this.scene.camera): Point {
    const { x, y, elevation } = this.cellToScene(column, row);
    return camera.toScreen({ x, y: y - elevation });
  }

  /** Cell seen at a point of the screen (`this.pointer.screen`), heights included. */
  screenToCell(screen: Point, camera: Camera = this.scene.camera): Cell | undefined {
    const { x, y } = camera.toWorld(screen);
    return this.pickCell(x, y);
  }

  /**
   * Shortest path between two cells around solid tiles and cliffs, without the start. Pass
   * `blocked` to add what else is in the way; `maxStep` is the height in pixels one step can climb
   * or go down.
   *
   * @example
   * ```ts
   * const path = ground.findPath(ground.cellAt(npc.x, npc.y), { column: 8, row: 3 });
   * ```
   */
  findPath(
    start: Cell,
    goal: Cell,
    options: PathSearchOptions & {
      /** Cells blocked besides solid tiles. */
      blocked?: (column: number, row: number) => boolean;
      /** @defaultValue half a cell height */
      maxStep?: number;
    } = {},
  ): Cell[] | undefined {
    return this.grid.findPath(
      start,
      goal,
      (c, r) => this.isSolid(c, r) || !!options.blocked?.(c, r),
      {
        ...options,
        canStep: (from, to) =>
          this.canStep(from, to, options.maxStep) && (options.canStep?.(from, to) ?? true),
      },
    );
  }

  /** `true` when the heights of two cells differ by at most `maxStep` (half a cell by default). */
  canStep(from: Cell, to: Cell, maxStep = this.cellHeight / 2): boolean {
    const a = this.getHeight(from.column, from.row);
    return Math.abs(this.getHeight(to.column, to.row) - a) <= maxStep;
  }

  private measureAgain(): void {
    this.peak = undefined;
    this.chunkAreas.clear();
    this.shown = 'nothing';
  }

  private redraw(column: number, row: number): void {
    this.shown = 'nothing';
    this.stale.add(this.chunkOf(column, row));
  }

  /**
   * @internal Draws the chunks that show in `areas` (relative to the layer, every chunk when
   * `undefined`) and hides the others. `ahead`: between two frames, when there is time to put them
   * in textures and to draw one of those that come next.
   */
  showChunks(areas: readonly Rect[] | undefined, ahead: boolean): void {
    const { stale, data } = this;
    if (!data || (this.unbaked.size === 0 && sameAreas(this.shown, areas))) return;
    const total = Math.ceil(data.rows / CHUNK);
    const across = Math.ceil(data.columns / this.chunkColumns);
    let next: number | undefined;
    for (let cy = 0; cy < total; cy++) {
      for (let cx = 0; cx < across; cx++) {
        const key = cy * CHUNK_ROW + cx;
        const near = areas ? this.distance(key, areas) : 0;
        if (near === 0 && stale.has(key)) this.buildChunk(cx, cy);
        else if (near === 1 && stale.has(key)) next ??= key;
        this.hideChunk(key, near > 0);
      }
    }
    if (ahead) {
      if (next !== undefined) {
        this.buildChunk(next % CHUNK_ROW, Math.floor(next / CHUNK_ROW));
        this.hideChunk(next, true);
      }
      if (this.unbaked.size > 0) this.bake();
    }
    this.shown = next === undefined ? areas && [...areas] : 'nothing';
    this.placeRaised();
  }

  private hideChunk(key: number, hide: boolean): void {
    const chunk = this.chunks.get(key);
    if (!chunk || chunk.culled === hide) return;
    chunk.culled = hide;
    for (const [index, { sprite }] of this.raised)
      if (this.chunkOf(index % this.data!.columns, Math.floor(index / this.data!.columns)) === key)
        sprite.culled = hide;
  }

  private chunkOf(column: number, row: number): number {
    return Math.floor(row / CHUNK) * CHUNK_ROW + Math.floor(column / this.chunkColumns);
  }

  /** 0: the chunk shows in an area; 1: it is less than its size away; 2: further. */
  private distance(key: number, areas: readonly Rect[]): 0 | 1 | 2 {
    const r = this.chunkArea(key);
    let result: 0 | 1 | 2 = 2;
    for (const a of areas) {
      const dx = Math.max(a.x - r.x - r.width, r.x - a.x - a.width);
      const dy = Math.max(a.y - r.y - r.height, r.y - a.y - a.height);
      if (dx <= 0 && dy <= 0) return 0;
      if (dx <= r.width && dy <= r.height) result = 1;
    }
    return result;
  }

  /** The cells of a chunk and as far as their tiles can reach: large images, offsets, heights. */
  private chunkArea(key: number): Rect {
    let area = this.chunkAreas.get(key);
    if (area) return area;
    const data = this.data!;
    const { grid } = this;
    const cx = key % CHUNK_ROW;
    const cy = Math.floor(key / CHUNK_ROW);
    const columns = [
      cx * this.chunkColumns,
      Math.min(data.columns, (cx + 1) * this.chunkColumns) - 1,
    ];
    const rows = [cy * CHUNK, Math.min(data.rows, (cy + 1) * CHUNK) - 1];
    // The second to last row: the one that is shifted on staggered maps.
    const corners = [...rows, Math.max(rows[0]!, rows[1]! - 1)].flatMap((row) =>
      [...columns, Math.max(columns[0]!, columns[1]! - 1)].map((column) =>
        grid.center(column, row),
      ),
    );
    let reach = 0;
    for (const t of this.tilesets())
      reach = Math.max(
        reach,
        Math.max(t.tileWidth, t.tileHeight) + Math.abs(t.offsetX ?? 0) + Math.abs(t.offsetY ?? 0),
      );
    const x = reach + grid.cellWidth + Math.abs(data.offsetX ?? 0);
    const y = reach + grid.cellHeight + Math.abs(data.offsetY ?? 0);
    const left = Math.min(...corners.map((p) => p.x)) - x;
    const top = Math.min(...corners.map((p) => p.y)) - y - this.highest();
    area = {
      x: left,
      y: top,
      width: Math.max(...corners.map((p) => p.x)) + x - left,
      height: Math.max(...corners.map((p) => p.y)) + y - top,
    };
    this.chunkAreas.set(key, area);
    return area;
  }

  private buildChunk(cx: number, cy: number): void {
    const data = this.data!;
    const key = cy * CHUNK_ROW + cx;
    this.dropChunk(key);
    this.animatedSprites = this.animatedSprites.filter(({ sprite, chunk }) => {
      if (chunk !== key) return true;
      sprite.destroy();
      return false;
    });
    const sorted = this.parent instanceof DepthLayer;
    const chunk = new PixiContainer();
    const lastRow = Math.min(data.rows, (cy + 1) * CHUNK);
    const first = cx * this.chunkColumns;
    const columns = Array.from(
      { length: Math.min(data.columns, first + this.chunkColumns) - first },
      (_, i) => first + i,
    );
    // Back to front: on maps with staggered columns, the shifted ones come after the others.
    columns.sort((a, b) => this.grid.center(a, 0).y - this.grid.center(b, 0).y || a - b);
    for (let row = cy * CHUNK; row < lastRow; row++) {
      for (const column of columns) {
        const index = row * data.columns + column;
        this.raised.get(index)?.sprite.destroy();
        this.raised.delete(index);
        const { tile, flip } = readTile(data.tiles[index]!);
        if (tile <= 0) continue;
        const { tileset, local } = this.tilesetOf(tile);
        const raised = sorted && this.rises(column, row, tileset, local);
        const sprite = raised ? new DepthTile() : new PixiSprite();
        sprite.texture = this.textures[tile - 1] ?? Texture.EMPTY;
        this.placeTile(sprite, column, row, tileset, flip);
        const animated = tileset.animated?.[local];
        if (sprite instanceof DepthTile) this.raise(sprite, index, tileset, local);
        else (animated ? this.animatedLayer : chunk).addChild(sprite);
        if (animated) {
          const entry = { sprite, tile, chunk: key };
          this.animatedSprites.push(entry);
          this.animate(entry);
        }
      }
    }
    this.chunks.set(key, chunk);
    this.addChildAt(chunk, 0);
    // Chunks of the same depth: the ones further down and right are behind, in whatever order the
    // camera met them.
    if (this.sortableChildren)
      chunk.zIndex =
        data.projection === 'isometric' ? (cx + cy) * CHUNK_ROW - cy : cy * CHUNK_ROW - cx;

    // A row of a wide staggered map may be larger than a texture can be.
    if (chunk.children.length > 0 && columns.length * this.cellWidth <= MAX_TEXTURE)
      this.unbaked.add(key);
  }

  private dropChunk(key: number): void {
    this.chunks.get(key)?.destroy({ children: true });
    this.chunks.delete(key);
    this.unbaked.delete(key);
    this.stale.delete(key);
    this.baked.get(key)?.destroy(true);
    this.baked.delete(key);
  }

  /**
   * Draws new chunks in textures. Not with `cacheAsTexture`: its textures come from a pool of
   * powers of two, and the empty pixels past the edge of a chunk bleed into it when the map is
   * scaled, which shows as a line between chunks. These have the size of the chunk.
   */
  private bake(): void {
    const renderer = this.game.app?.renderer;
    if (!renderer) return;
    for (const key of this.unbaked) {
      const chunk = this.chunks.get(key)!;
      const bounds = chunk.getLocalBounds();
      let x = Math.floor(bounds.x);
      let y = Math.floor(bounds.y);
      let right = Math.ceil(bounds.x + bounds.width);
      let bottom = Math.ceil(bounds.y + bounds.height);
      const { cellWidth, cellHeight, projection, columns, rows } = this.grid;
      if (projection === 'orthogonal') {
        // An empty pixel around the tiles, inside the chunk: a wall across two chunks has edges of
        // the same softness in both, whatever else they hold.
        const left = (key % CHUNK_ROW) * this.chunkColumns;
        const top = Math.floor(key / CHUNK_ROW) * CHUNK;
        x = Math.min(x, Math.max(x - 1, left * cellWidth));
        y = Math.min(y, Math.max(y - 1, top * cellHeight));
        const endX = Math.min(left + this.chunkColumns, columns) * cellWidth;
        const endY = Math.min(top + CHUNK, rows) * cellHeight;
        right = Math.max(right, Math.min(right + 1, endX));
        bottom = Math.max(bottom, Math.min(bottom + 1, endY));
      }
      // Drawn on its own: not where the camera puts the map.
      const tiles = new PixiContainer();
      tiles.addChild(...chunk.children);
      const texture = renderer.generateTexture({
        target: tiles,
        frame: new Rectangle(x, y, right - x, bottom - y),
      });
      tiles.destroy({ children: true });
      const picture = new PixiSprite(texture);
      picture.position.set(x, y);
      chunk.addChild(picture);
      this.baked.set(key, texture);
    }
    this.unbaked.clear();
  }

  /** Whether a tile of a sorted layer is drawn among the objects. */
  private rises(column: number, row: number, tileset: Tileset, local: number): boolean {
    return (
      this.data!.sort ??
      (tileset.tileHeight > this.grid.cellHeight ||
        (tileset.heights?.[local] ?? 0) > 0 ||
        this.groundHeight(column, row) > 0)
    );
  }

  /** Puts a tile in its cell: images larger than the cell grow up and right from its bottom left. */
  private placeTile(
    sprite: PixiSprite,
    column: number,
    row: number,
    tileset: Tileset,
    flip: TileFlip,
  ): void {
    const { grid } = this;
    const { x, y } = grid.center(column, row);
    const { tileWidth: w, tileHeight: h } = tileset;
    const left = x - grid.cellWidth / 2 + (tileset.offsetX ?? 0) + (this.data!.offsetX ?? 0);
    const bottom =
      y +
      grid.cellHeight / 2 +
      (tileset.offsetY ?? 0) +
      (this.data!.offsetY ?? 0) -
      this.groundHeight(column, row);
    if (!flip.x && !flip.y && !flip.diagonal) {
      sprite.position.set(left, bottom - h);
      return;
    }
    const [width, height] = flip.diagonal ? [h, w] : [w, h];
    const sx = flip.x ? -1 : 1;
    const sy = flip.y ? -1 : 1;
    sprite.anchor.set(0.5);
    sprite.position.set(left + width / 2, bottom - height / 2);
    // A mirror over the diagonal is a quarter turn and a mirror.
    if (flip.diagonal) {
      sprite.rotation = Math.PI / 2;
      sprite.scale.set(sy, -sx);
    } else {
      sprite.scale.set(sx, sy);
    }
  }

  /** Draws a tile in the scene layer instead of the map; `interpolate` keeps it in place. */
  private raise(sprite: DepthTile, index: number, tileset: Tileset, local: number): void {
    const { grid } = this;
    const row = Math.floor(index / grid.columns);
    const column = index - row * grid.columns;
    sprite.order = index;
    sprite.lift = this.groundHeight(column, row);
    this.raised.set(index, {
      sprite,
      x: sprite.x,
      y: sprite.y,
      scaleX: sprite.scale.x,
      scaleY: sprite.scale.y,
      // Standing in a cell is in front of it on rectangles, on top of it on diamonds.
      depth:
        grid.center(column, row).y +
        (grid.projection === 'orthogonal' ? grid.cellHeight / 2 : 0) +
        (tileset.sortOffsets?.[local] ?? 0),
    });
    this.parent!.addChild(sprite);
    this.raisedAt = '';
  }

  override interpolate(alpha: number, round: boolean): void {
    super.interpolate(alpha, round);
    this.placeRaised();
  }

  /** Puts the tiles drawn one by one where the map is drawn. */
  private placeRaised(): void {
    if (this.raised.size === 0) return;
    const { x: sx, y: sy } = this.scale;
    const { x, y } = this._position;
    const at = `${x} ${y} ${sx} ${sy} ${this.alpha} ${this.visible}`;
    if (at === this.raisedAt) return;
    this.raisedAt = at;
    for (const { sprite, ...place } of this.raised.values()) {
      const turned = sprite.rotation !== 0;
      sprite.position.set(x + place.x * sx, y + place.y * sy);
      sprite.scale.set(place.scaleX * (turned ? sy : sx), place.scaleY * (turned ? sx : sy));
      sprite.depth = y + place.depth * sy;
      sprite.alpha = this.alpha;
      sprite.visible = this.visible;
    }
  }

  protected override stepInternal(dt: number): void {
    this.animationMs += dt * 1000;
    for (const entry of this.animatedSprites) this.animate(entry);
  }

  private animate({ sprite, tile }: { sprite: PixiSprite; tile: number }): void {
    // The epsilon absorbs float drift: six steps of 1/60 s make 0.0999… s, so a 10 fps tile
    // would change one step late.
    const ms = this.animationMs + TIME_EPSILON_MS;
    const { tileset, local } = this.tilesetOf(tile);
    const { frames, fps } = tileset.animated![local]!;
    const frame = frames[Math.floor((ms * fps) / 1000) % frames.length]!;
    sprite.texture = this.textures[tile - local + frame - 1] ?? Texture.EMPTY;
  }

  /** Solid tiles overlapping `bounds`, in scene coordinates. */
  solidShapes(bounds: Rect): ReturnType<SolidProvider['solidShapes']> {
    const data = this.data;
    if (!data || !this.alive) return [];
    const sets = this.tilesets().map((tileset) => ({
      tileset,
      solid: tileset.solid && new Set(tileset.solid),
      jumpThru: new Set(tileset.jumpThru ?? []),
    }));
    if (!data.solid && sets.every((s) => !s.solid && s.jumpThru.size === 0)) return [];
    const { grid } = this;
    const t = this.sceneTransform();
    const tw = grid.cellWidth * t.scaleX;
    const th = grid.cellHeight * t.scaleY;
    const out: { shape: WorldShape; jumpThru: boolean }[] = [];
    const visit = (column: number, row: number) => {
      const { tile, flip } = readTile(data.tiles[row * data.columns + column]!);
      if (tile <= 0) return;
      const { tileset, local } = this.tilesetOf(tile);
      const set = sets.find((s) => s.tileset === tileset)!;
      const isJumpThru = set.jumpThru.has(local);
      if (!isJumpThru && !(set.solid ? set.solid.has(local) : data.solid)) return;
      const polygon = tileset.shapes?.[local];
      const flat = grid.projection === 'orthogonal';
      const center = grid.center(column, row);
      const x = flat ? t.x + column * tw : t.x + (center.x - grid.cellWidth / 2) * t.scaleX;
      const y = flat ? t.y + row * th : t.y + (center.y - grid.cellHeight / 2) * t.scaleY;
      let shape: WorldShape;
      if (polygon) {
        const turned = flip.x || flip.y || flip.diagonal;
        shape = toWorld(
          {
            type: 'polygon',
            points: turned
              ? polygon.map(([px, py]) =>
                  flipPoint(px, py, tileset.tileWidth, tileset.tileHeight, flip),
                )
              : polygon,
          },
          { x, y, rotation: 0, scaleX: t.scaleX, scaleY: t.scaleY },
        );
      } else if (flat) {
        shape = { kind: 'box', rect: { x, y, width: tw, height: th } };
      } else {
        shape = {
          kind: 'polygon',
          points: grid
            .outline(column, row)
            .map((p) => ({ x: t.x + p.x * t.scaleX, y: t.y + p.y * t.scaleY })),
        };
      }
      out.push({ shape, jumpThru: isJumpThru });
    };
    if (grid.projection === 'orthogonal') {
      const c0 = Math.max(0, Math.floor((bounds.x - t.x) / tw));
      const c1 = Math.min(data.columns - 1, Math.floor((bounds.x + bounds.width - t.x) / tw));
      const r0 = Math.max(0, Math.floor((bounds.y - t.y) / th));
      const r1 = Math.min(data.rows - 1, Math.floor((bounds.y + bounds.height - t.y) / th));
      for (let row = r0; row <= r1; row++)
        for (let column = c0; column <= c1; column++) visit(column, row);
      return out;
    }
    // The rectangle in steps along the diamonds' edges from the cell under its top left corner.
    const left = (bounds.x - t.x) / t.scaleX;
    const top = (bounds.y - t.y) / t.scaleY;
    const across = bounds.width / tw;
    const down = bounds.height / th;
    const origin = grid.cellAt(left, top);
    for (let i = -1; i <= Math.ceil(across + down) + 1; i++) {
      for (let j = -Math.ceil(across) - 1; j <= Math.ceil(down) + 1; j++) {
        const { column, row } = grid.step(origin, i, j);
        if (!grid.contains(column, row)) continue;
        const { x, y } = grid.center(column, row);
        if (
          x + grid.cellWidth / 2 < left ||
          x - grid.cellWidth / 2 > left + bounds.width / t.scaleX ||
          y + grid.cellHeight / 2 < top ||
          y - grid.cellHeight / 2 > top + bounds.height / t.scaleY
        )
          continue;
        visit(column, row);
      }
    }
    return out;
  }

  /**
   * Converts a tile layer of a Tiled JSON map. Tiles with a boolean `solid` or `jumpThru`
   * property, and Tiled tile animations, carry over.
   *
   * @param image - Tileset image as an asset key or path (Tiled's own path is ignored).
   */
  static fromTiled(map: TiledMap, layerName: string, image: AssetKey): TilemapData {
    const layer = map.layers.find((l) => l.name === layerName && l.type === 'tilelayer');
    if (!layer?.data) {
      const names = map.layers.filter((l) => l.type === 'tilelayer').map((l) => `"${l.name}"`);
      throw new Error(
        `The Tiled map has no tile layer "${layerName}". Tile layers: ${names.join(', ') || 'none'}.`,
      );
    }
    const tileset = map.tilesets[0];
    if (!tileset) throw new Error('The Tiled map has no tileset.');
    const offset = tileset.firstgid - 1;
    const solid: number[] = [];
    const jumpThru: number[] = [];
    const animated: Tileset['animated'] = {};
    for (const tile of tileset.tiles ?? []) {
      const number = tile.id + 1;
      for (const property of tile.properties ?? []) {
        if (property.name === 'solid' && property.value === true) solid.push(number);
        if (property.name === 'jumpThru' && property.value === true) jumpThru.push(number);
      }
      if (tile.animation?.length) {
        const duration =
          tile.animation.reduce((sum, f) => sum + f.duration, 0) / tile.animation.length;
        animated[number] = {
          frames: tile.animation.map((f) => f.tileid + 1),
          fps: 1000 / duration,
        };
      }
    }
    return {
      columns: layer.width ?? map.width,
      rows: layer.height ?? map.height,
      tiles: layer.data.map((gid) => {
        const id = gid & TILED_FLAGS;
        return id === 0 ? 0 : id - offset;
      }),
      tileset: {
        image,
        tileWidth: map.tilewidth,
        tileHeight: map.tileheight,
        margin: tileset.margin,
        spacing: tileset.spacing,
        solid: solid.length > 0 ? solid : undefined,
        jumpThru,
        animated,
      },
    };
  }
}
