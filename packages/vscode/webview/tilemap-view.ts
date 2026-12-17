// Draws a tile map on a canvas. Layers are cached in square blocks of pixels at the scale nearest
// to the zoom, so a large map costs a few dozen pictures a frame; a painted cell redraws only its
// own rectangle of the blocks it touches. Blocks are drawn within a time budget: opening a large
// map fills in over a few frames instead of holding the page.
import {
  FLIP_DIAGONAL,
  FLIP_X,
  FLIP_Y,
  flipsOf,
  gridOf,
  layersOf,
  sheetSize,
  tileOf,
  tilesetAt,
  tilesetsOf,
  type MapFile,
  type Tileset,
} from '../src/core/tilemap';
import type { TileGrid } from '../src/core/engine';
import type { Point, Rect, View } from './scene-geometry';

const BLOCK = 256;
/** Time for drawing blocks in one frame, in ms. */
const BUDGET = 8;
/** Most cells drawn in one go: a far-out block holds thousands, and is drawn strip by strip. */
const STRIP = 1500;
/** Cells smaller than this on screen, in px, show the first frame of their animation. */
const SMALLEST_MOVING = 4;

interface Block {
  canvas: HTMLCanvasElement | undefined;
  /** Scale of its pixels: 1, 1/2, 1/4… */
  scale: number;
  x: number;
  y: number;
  /** What to draw again, in map pixels. */
  dirty: Rect | undefined;
  /** Drawn whole at least once. */
  ready: boolean;
  used: number;
}

interface Sheet {
  tileset: Tileset;
  first: number;
  image: HTMLImageElement | undefined;
  columns: number;
  count: number;
}

interface DrawnLayer {
  name: string;
  /** Values shown: those of the map, or of the stroke being drawn. */
  cells: number[];
  offsetX: number;
  offsetY: number;
  blocks: Map<string, Block>;
  /** Set of blocks last shown complete (`scale`, with or without the animated tiles). */
  shown: string;
  /** Cells with an animated tile, drawn apart from the blocks. */
  animated: number[] | undefined;
}

export interface DrawOptions {
  width: number;
  height: number;
  /** Device pixels for one CSS pixel. */
  dpr: number;
  /** Opacity of a layer; 0 skips it. */
  alpha(index: number): number;
  /** Called between layers, for what is drawn with them (the objects). */
  between(ctx: CanvasRenderingContext2D, index: number): void;
  /** Time of the tile animations in ms, or `undefined` to show their first frame. */
  time: number | undefined;
  /** Draws what blocks, over the map. */
  solid?: { fill: string; line: string; alpha: number };
}

const union = (a: Rect | undefined, b: Rect): Rect => {
  if (!a) return b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

export class MapView {
  grid!: TileGrid;
  map!: MapFile;
  sheets: Sheet[] = [];
  private layers: (DrawnLayer | undefined)[] = [];
  private readonly solid: DrawnLayer = {
    name: '',
    cells: [],
    offsetX: 0,
    offsetY: 0,
    blocks: new Map(),
    shown: '',
    animated: undefined,
  };
  private look = '';
  private heights: number[] | undefined;
  private heightsVersion = 0;
  private solidLook = '';
  private frame = 0;
  /** How far a tile reaches around the center of its cell, in map pixels. */
  private reach = { left: 0, right: 0, up: 0, down: 0 };
  private top = 0;
  private animations = false;

  constructor(private readonly image: (ref: string) => HTMLImageElement | undefined) {}

  /** Shows a map: only what differs from the one shown is drawn again. */
  show(map: MapFile): void {
    this.map = map;
    this.grid = gridOf(map);
    const tilesets = tilesetsOf(map);
    this.sheets = tilesets.map((tileset) => {
      const image = this.image(tileset.image);
      const ready = image?.complete && image.naturalWidth ? image : undefined;
      const size = ready
        ? sheetSize(tileset, { width: ready.naturalWidth, height: ready.naturalHeight })
        : { columns: 0, count: 0 };
      return { tileset, first: tileset.firstTile ?? 1, image: ready, ...size };
    });
    // What a stroke showed is compared with what it became: it is not drawn again.
    const shown = this.raised ?? this.heights;
    this.raised = undefined;
    if (map.heights !== shown) {
      const cells = map.columns * map.rows;
      let same = !shown || shown.length === cells;
      for (let i = 0; same && i < cells; i++) same = (map.heights?.[i] ?? 0) === (shown?.[i] ?? 0);
      if (!same) this.heightsVersion++;
      this.heights = map.heights;
    }
    this.top = highest(map.heights);
    const look = JSON.stringify([
      map.columns,
      map.rows,
      map.cellWidth,
      map.cellHeight,
      map.projection,
      map.staggerAxis,
      map.staggerIndex,
      this.heightsVersion,
      this.sheets.map(({ tileset: t, count, image }) => [
        image?.src,
        count,
        t.tileWidth,
        t.tileHeight,
        t.firstTile,
        t.margin,
        t.spacing,
        t.offsetX,
        t.offsetY,
        t.animated,
      ]),
    ]);
    const layers = layersOf(map);
    const solidLook = JSON.stringify([
      look,
      tilesets.map((t) => [t.solid, t.jumpThru, t.shapes]),
      layers.map((l) => l.type === 'tiles' && l.solid),
    ]);
    if (look !== this.look) {
      this.look = look;
      this.layers = [];
      this.measure();
    }
    const old = new Map(this.layers.filter((l) => !!l).map((l) => [l.name, l]));
    let solidChanged =
      solidLook !== this.solidLook || old.size !== layers.filter((l) => l.type === 'tiles').length;
    this.solidLook = solidLook;
    this.layers = layers.map((layer) => {
      if (layer.type !== 'tiles') return undefined;
      const { name, offsetX = 0, offsetY = 0 } = layer;
      const same = old.get(name);
      old.delete(name);
      if (same && same.offsetX === offsetX && same.offsetY === offsetY) {
        this.put(same, layer.tiles);
        return same;
      }
      solidChanged = true;
      return {
        name,
        cells: layer.tiles.slice(),
        offsetX,
        offsetY,
        blocks: new Map<string, Block>(),
        shown: '',
        animated: undefined,
      };
    });
    if (solidChanged) this.solid.blocks.clear();
  }

  private measure(): void {
    const { cellWidth: w, cellHeight: h } = this.grid;
    const reach = { left: w / 2, right: w / 2, up: h / 2, down: h / 2 };
    this.animations = false;
    for (const { tileset: t } of this.sheets) {
      // A quarter turn swaps the sides of a tile.
      const side = Math.max(t.tileWidth, t.tileHeight);
      const { offsetX: x = 0, offsetY: y = 0 } = t;
      reach.left = Math.max(reach.left, w / 2 - x);
      reach.right = Math.max(reach.right, side - w / 2 + x);
      reach.up = Math.max(reach.up, side - h / 2 - y);
      reach.down = Math.max(reach.down, h / 2 + y);
      if (t.animated && Object.keys(t.animated).length) this.animations = true;
    }
    this.reach = reach;
  }

  /** Changes cells of a layer on screen without changing the map: the stroke being drawn. */
  preview(index: number, base: ArrayLike<number>, changes: Map<number, number>): void {
    const layer = this.layers[index];
    if (!layer) return;
    const touched: number[] = [];
    for (const cell of this.previewed)
      if (!changes.has(cell) && layer.cells[cell] !== base[cell]) {
        layer.cells[cell] = base[cell]!;
        touched.push(cell);
      }
    for (const [cell, value] of changes)
      if (layer.cells[cell] !== value) {
        layer.cells[cell] = value;
        touched.push(cell);
      }
    this.previewed = [...changes.keys()];
    this.touch(layer, touched);
  }
  private previewed: number[] = [];

  /** Shows the ground at other heights without changing the map: the stroke being drawn. */
  previewHeights(changes: Map<number, number>): void {
    const { heights } = this.map;
    const next = heights?.slice() ?? new Array<number>(this.grid.columns * this.grid.rows).fill(0);
    for (const [cell, height] of changes) next[cell] = height;
    const touched = [...new Set([...this.lifted, ...changes.keys()])].filter(
      (cell) => next[cell] !== this.heightAt(cell),
    );
    const mark = () => {
      for (const layer of this.layers) if (layer) this.touch(layer, touched);
    };
    // Where the tiles were, then where they are.
    mark();
    this.lifted = [...changes.keys()];
    this.raised = next;
    this.top = highest(next);
    mark();
  }
  private lifted: number[] = [];
  private raised: number[] | undefined;

  private put(layer: DrawnLayer, tiles: number[]): void {
    const touched: number[] = [];
    for (let i = 0; i < tiles.length; i++)
      if (layer.cells[i] !== tiles[i]) {
        layer.cells[i] = tiles[i]!;
        touched.push(i);
      }
    this.previewed = [];
    this.touch(layer, touched);
  }

  private touch(layer: DrawnLayer, cells: number[]): void {
    if (cells.length === 0) return;
    layer.animated = undefined;
    const { columns } = this.grid;
    const mark = (target: DrawnLayer, rect: Rect) => {
      for (const block of target.blocks.values()) {
        const size = BLOCK / block.scale;
        if (
          rect.x < block.x + size &&
          rect.y < block.y + size &&
          rect.x + rect.width > block.x &&
          rect.y + rect.height > block.y
        )
          block.dirty = union(block.dirty, rect);
      }
    };
    // Grouped by place: a fill must not test each cell against each block.
    const groups = new Map<number, Rect>();
    for (const cell of cells) {
      const column = cell % columns;
      const row = (cell - column) / columns;
      const key = cells.length < 64 ? cell : (row >> 4) * 4096 + (column >> 4);
      groups.set(key, union(groups.get(key), this.cellRect(column, row, layer)));
    }
    for (const rect of groups.values()) {
      mark(layer, rect);
      mark(this.solid, rect);
    }
  }

  /** Everything the tile of a cell can cover. */
  private cellRect(column: number, row: number, layer: DrawnLayer): Rect {
    const { x, y } = this.grid.center(column, row);
    const { left, right, up, down } = this.reach;
    const lift = this.heightAt(row * this.grid.columns + column);
    return {
      x: x - left + layer.offsetX,
      y: y - up + layer.offsetY - lift,
      width: left + right,
      height: up + down + lift,
    };
  }

  private heightAt(index: number): number {
    return (this.raised ?? this.map.heights)?.[index] ?? 0;
  }

  /** Calls `visit` for the cells whose tiles can show in a rectangle, back to front. */
  cells(
    rect: Rect,
    visit: (column: number, row: number, x: number, y: number) => void,
    offset = { x: 0, y: 0 },
  ): void {
    const { grid, reach } = this;
    const { cellWidth: w, cellHeight: h, columns, rows } = grid;
    const left = rect.x - offset.x - reach.right;
    const right = rect.x - offset.x + rect.width + reach.left;
    const top = rect.y - offset.y - reach.down;
    const bottom = rect.y - offset.y + rect.height + reach.up + this.top;
    if (grid.projection === 'orthogonal') {
      const c1 = Math.min(columns - 1, Math.ceil(right / w - 0.5));
      const r1 = Math.min(rows - 1, Math.ceil(bottom / h - 0.5));
      for (let row = Math.max(0, Math.floor(top / h - 0.5) + 1); row <= r1; row++) {
        const y = (row + 0.5) * h;
        if (y >= bottom) break;
        for (let column = Math.max(0, Math.floor(left / w - 0.5) + 1); column <= c1; column++) {
          const x = (column + 0.5) * w;
          if (x >= right) break;
          visit(column, row, x, y);
        }
      }
      return;
    }
    // Centers are on a lattice of half cells, one place out of two.
    const origin = grid.center(0, 0);
    const iso = grid.projection === 'isometric';
    const halfW = w / 2;
    const halfH = h / 2;
    const d0 = Math.ceil((left - origin.x) / halfW);
    const d1 = Math.floor((right - origin.x) / halfW);
    for (
      let s = Math.ceil((top - origin.y) / halfH), last = Math.floor((bottom - origin.y) / halfH);
      s <= last;
      s++
    ) {
      const y = origin.y + s * halfH;
      for (let d = d0 + ((((d0 + s) % 2) + 2) % 2); d <= d1; d += 2) {
        const x = origin.x + d * halfW;
        let column = (s + d) / 2;
        let row = (s - d) / 2;
        if (!iso) ({ column, row } = grid.cellAt(x, y));
        if (column >= 0 && row >= 0 && column < columns && row < rows) visit(column, row, x, y);
      }
    }
  }

  /** Draws the map. `true` when blocks are left for the next frame. */
  draw(ctx: CanvasRenderingContext2D, view: View, options: DrawOptions): boolean {
    this.frame++;
    const started = performance.now();
    const wanted = view.zoom * options.dpr;
    const scale = wanted >= 1 ? 1 : 2 ** Math.round(Math.log2(wanted));
    const area = {
      x: view.x,
      y: view.y,
      width: options.width / view.zoom,
      height: options.height / view.zoom,
    };
    let left = false;
    const moving =
      options.time !== undefined &&
      this.animations &&
      this.grid.cellWidth * view.zoom >= SMALLEST_MOVING;
    const blocks = (
      layer: DrawnLayer,
      paint: (c: CanvasRenderingContext2D, r: Rect) => boolean,
    ) => {
      if (this.drawBlocks(ctx, layer, view, area, scale, moving, options.dpr, started, paint))
        left = true;
    };
    this.layers.forEach((layer, index) => {
      const alpha = options.alpha(index);
      if (layer && alpha > 0) {
        ctx.globalAlpha = alpha;
        blocks(layer, (c, r) => this.paintTiles(c, layer, r, scale, moving));
        if (moving) this.drawAnimated(ctx, layer, view, area, options);
        ctx.globalAlpha = 1;
      }
      options.between(ctx, index);
    });
    if (options.solid) {
      const { solid } = options;
      ctx.globalAlpha = solid.alpha;
      blocks(this.solid, (c, r) => this.paintSolid(c, r, scale, solid, options));
      ctx.globalAlpha = 1;
    }
    this.forget();
    return left;
  }

  private drawBlocks(
    ctx: CanvasRenderingContext2D,
    layer: DrawnLayer,
    view: View,
    area: Rect,
    scale: number,
    moving: boolean,
    dpr: number,
    started: number,
    paint: (ctx: CanvasRenderingContext2D, rect: Rect) => boolean,
  ): boolean {
    const set = `${scale}${moving ? 'a' : ''}:`;
    const size = BLOCK / scale;
    let left = false;
    let complete = true;
    const bounds = {
      x: -this.reach.left + layer.offsetX,
      y: -this.reach.up + layer.offsetY - this.top,
      right: this.grid.width + this.reach.right + layer.offsetX,
      bottom: this.grid.height + this.reach.down + layer.offsetY,
    };
    const x1 = Math.min(area.x + area.width, bounds.right);
    const y1 = Math.min(area.y + area.height, bounds.bottom);
    const visible: Block[] = [];
    for (let by = Math.floor(Math.max(area.y, bounds.y) / size); by * size < y1; by++) {
      for (let bx = Math.floor(Math.max(area.x, bounds.x) / size); bx * size < x1; bx++) {
        const key = `${set}${bx}:${by}`;
        let block = layer.blocks.get(key);
        if (!block) {
          const [x, y] = [bx * size, by * size];
          const dirty = { x, y, width: size, height: size };
          block = { canvas: undefined, scale, x, y, dirty, ready: false, used: 0 };
          layer.blocks.set(key, block);
        }
        block.used = this.frame;
        while (block.dirty && performance.now() - started < BUDGET) this.fill(block, paint);
        if (block.dirty) left = true;
        if (!block.ready) complete = false;
        visible.push(block);
      }
    }
    ctx.imageSmoothingEnabled = view.zoom * dpr < 1;
    if (complete) layer.shown = set;
    else if (layer.shown && layer.shown !== set)
      // Changing scale: the last one stays under the new blocks until they are drawn.
      for (const [key, block] of layer.blocks)
        if (key.startsWith(layer.shown)) {
          block.used = this.frame;
          this.drawBlock(ctx, block, view, dpr);
        }
    for (const block of visible) this.drawBlock(ctx, block, view, dpr);
    return left;
  }

  private drawBlock(ctx: CanvasRenderingContext2D, block: Block, view: View, dpr: number): void {
    if (!block.canvas) return;
    const size = BLOCK / block.scale;
    // On whole device pixels, so blocks meet without a seam.
    const at = (value: number, from: number) => Math.round((value - from) * view.zoom * dpr) / dpr;
    const sx = at(block.x, view.x);
    const sy = at(block.y, view.y);
    ctx.drawImage(
      block.canvas,
      sx,
      sy,
      at(block.x + size, view.x) - sx,
      at(block.y + size, view.y) - sy,
    );
  }

  private fill(block: Block, paint: (ctx: CanvasRenderingContext2D, rect: Rect) => boolean): void {
    const { scale } = block;
    let dirty = block.dirty!;
    block.dirty = undefined;
    const { cellWidth, cellHeight } = this.grid;
    const cells = (dirty.width * dirty.height) / (cellWidth * cellHeight);
    if (cells > STRIP) {
      // The rest is drawn by the next call. Strips end on whole pixels of the block.
      const wanted = (dirty.height * STRIP) / cells;
      const height = Math.max(1, Math.ceil(wanted * scale)) / scale;
      if (height < dirty.height) {
        block.dirty = { ...dirty, y: dirty.y + height, height: dirty.height - height };
        dirty = { ...dirty, height };
      }
    }
    if (!block.dirty) block.ready = true;
    // Whole pixels of the block.
    const x0 = Math.max(0, Math.floor((dirty.x - block.x) * scale));
    const y0 = Math.max(0, Math.floor((dirty.y - block.y) * scale));
    const x1 = Math.min(BLOCK, Math.ceil((dirty.x + dirty.width - block.x) * scale));
    const y1 = Math.min(BLOCK, Math.ceil((dirty.y + dirty.height - block.y) * scale));
    if (x1 <= x0 || y1 <= y0) return;
    const whole = !block.canvas || (x1 - x0 === BLOCK && y1 - y0 === BLOCK);
    const canvas = block.canvas ?? document.createElement('canvas');
    if (!block.canvas) canvas.width = canvas.height = BLOCK;
    const ctx = canvas.getContext('2d')!;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.clip();
    ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
    ctx.translate(-block.x * scale, -block.y * scale);
    ctx.imageSmoothingEnabled = scale < 1;
    const some = paint(ctx, {
      x: block.x + x0 / scale,
      y: block.y + y0 / scale,
      width: (x1 - x0) / scale,
      height: (y1 - y0) / scale,
    });
    ctx.restore();
    // An empty block costs no picture.
    block.canvas = some || !whole ? canvas : undefined;
  }

  private paintTiles(
    ctx: CanvasRenderingContext2D,
    layer: DrawnLayer,
    rect: Rect,
    scale: number,
    still: boolean,
  ): boolean {
    let some = false;
    const { columns } = this.grid;
    this.cells(
      rect,
      (column, row, x, y) => {
        const index = row * columns + column;
        const value = layer.cells[index]!;
        if (value === 0) return;
        some = true;
        if (still && this.animationOf(value)) return;
        this.drawTile(
          ctx,
          value,
          x + layer.offsetX,
          y + layer.offsetY - this.heightAt(index),
          scale,
        );
      },
      { x: layer.offsetX, y: layer.offsetY },
    );
    return some;
  }

  private animationOf(value: number) {
    const { sheet, local } = this.sheetOf(tileOf(value));
    return sheet?.tileset.animated?.[local];
  }

  sheetOf(tile: number): { sheet: Sheet | undefined; local: number } {
    if (this.sheets.length === 1) {
      const sheet = this.sheets[0]!;
      return { sheet, local: tile - sheet.first + 1 };
    }
    const { index, local } = tilesetAt(
      this.sheets.map((s) => s.tileset),
      tile,
    );
    return { sheet: this.sheets[index], local };
  }

  /** Where a tile is in its image. */
  source(sheet: Sheet, local: number): Rect {
    const { tileWidth: width, tileHeight: height, margin = 0, spacing = 0 } = sheet.tileset;
    const column = (local - 1) % sheet.columns;
    const row = Math.floor((local - 1) / sheet.columns);
    return {
      x: margin + column * (width + spacing),
      y: margin + row * (height + spacing),
      width,
      height,
    };
  }

  /**
   * Draws a tile in the cell centered on a point, the way the game does: it stands on the bottom
   * left of its cell. The context is in `scale` pixels for one of the map.
   */
  drawTile(
    ctx: CanvasRenderingContext2D,
    value: number,
    x: number,
    y: number,
    scale: number,
  ): void {
    const { sheet, local } = this.sheetOf(tileOf(value));
    if (!sheet) return;
    const { cellWidth, cellHeight } = this.grid;
    const { tileWidth: w, tileHeight: h, offsetX = 0, offsetY = 0 } = sheet.tileset;
    const flips = flipsOf(value);
    const [width, height] = (flips & FLIP_DIAGONAL) !== 0 ? [h, w] : [w, h];
    const left = x - cellWidth / 2 + offsetX;
    const bottom = y + cellHeight / 2 + offsetY;
    this.drawSprite(
      ctx,
      value,
      sheet,
      local,
      { x: left, y: bottom - height, width, height },
      scale,
    );
  }

  private drawSprite(
    ctx: CanvasRenderingContext2D,
    value: number,
    sheet: Sheet,
    local: number,
    to: Rect,
    scale: number,
  ): void {
    // Whole pixels: neighbors share their edge, without a line between them.
    const x0 = Math.round(to.x * scale);
    const y0 = Math.round(to.y * scale);
    const x1 = Math.round((to.x + to.width) * scale);
    const y1 = Math.round((to.y + to.height) * scale);
    if (x1 <= x0 || y1 <= y0) return;
    if (!sheet.image || local < 1 || local > sheet.count) {
      // No picture: the image is missing, or the number is past its last tile.
      ctx.fillStyle = 'rgba(145, 145, 145, 0.5)';
      ctx.fillRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
      return;
    }
    const s = this.source(sheet, local);
    const flips = flipsOf(value);
    if (flips === 0) {
      ctx.drawImage(sheet.image, s.x, s.y, s.width, s.height, x0, y0, x1 - x0, y1 - y0);
      return;
    }
    ctx.save();
    ctx.translate((x0 + x1) / 2, (y0 + y1) / 2);
    ctx.scale((flips & FLIP_X) !== 0 ? -1 : 1, (flips & FLIP_Y) !== 0 ? -1 : 1);
    let [w, h] = [x1 - x0, y1 - y0];
    if ((flips & FLIP_DIAGONAL) !== 0) {
      ctx.transform(0, 1, 1, 0, 0, 0);
      [w, h] = [h, w];
    }
    ctx.drawImage(sheet.image, s.x, s.y, s.width, s.height, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  /** Draws a tile in a rectangle, for a tile placed as an object. */
  drawTileIn(ctx: CanvasRenderingContext2D, value: number, to: Rect): void {
    const { sheet, local } = this.sheetOf(tileOf(value));
    if (sheet) this.drawSprite(ctx, value, sheet, local, to, 1);
  }

  private drawAnimated(
    ctx: CanvasRenderingContext2D,
    layer: DrawnLayer,
    view: View,
    area: Rect,
    options: DrawOptions,
  ): void {
    layer.animated ??= layer.cells.flatMap((value, i) =>
      value !== 0 && this.animationOf(value) ? [i] : [],
    );
    if (layer.animated.length === 0) return;
    const { columns } = this.grid;
    ctx.save();
    ctx.scale(view.zoom, view.zoom);
    ctx.translate(-view.x, -view.y);
    for (const index of layer.animated) {
      const column = index % columns;
      const row = (index - column) / columns;
      const r = this.cellRect(column, row, layer);
      if (
        r.x > area.x + area.width ||
        r.y > area.y + area.height ||
        r.x + r.width < area.x ||
        r.y + r.height < area.y
      )
        continue;
      const value = layer.cells[index]!;
      const { frames, fps } = this.animationOf(value)!;
      const { local } = this.sheetOf(tileOf(value));
      const frame = frames[Math.floor((options.time! * fps) / 1000) % frames.length]!;
      const { x, y } = this.grid.center(column, row);
      this.drawTile(
        ctx,
        value - local + frame,
        x + layer.offsetX,
        y + layer.offsetY - this.heightAt(index),
        1,
      );
    }
    ctx.restore();
  }

  /** Shapes that block: filled, with the top line only for one-way tiles. */
  private paintSolid(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    scale: number,
    style: { fill: string; line: string },
    options: DrawOptions,
  ): boolean {
    const { grid } = this;
    const layers = layersOf(this.map);
    const sets = this.sheets.map(({ tileset }) => ({
      solid: tileset.solid && new Set(tileset.solid),
      jumpThru: new Set(tileset.jumpThru),
    }));
    const index = new Map(this.sheets.map((s, i) => [s, i]));
    let some = false;
    ctx.fillStyle = style.fill;
    ctx.strokeStyle = style.line;
    ctx.lineWidth = 2;
    this.cells(rect, (column, row, x, y) => {
      const cell = row * grid.columns + column;
      for (let i = 0; i < layers.length; i++) {
        const value = this.layers[i]?.cells[cell];
        if (!value || options.alpha(i) === 0) continue;
        const { sheet, local } = this.sheetOf(tileOf(value));
        if (!sheet) continue;
        const set = sets[index.get(sheet)!]!;
        const oneWay = set.jumpThru.has(local);
        const layer = layers[i]!;
        const whole = layer.type === 'tiles' && !!layer.solid;
        if (!oneWay && !(set.solid ? set.solid.has(local) : whole)) continue;
        some = true;
        const left = x - grid.cellWidth / 2;
        const top = y - grid.cellHeight / 2;
        const shape = sheet.tileset.shapes?.[local];
        const points = shape
          ? shape
              .map((p) => flipPoint(p, sheet.tileset, value))
              .map(([px, py]) => ({ x: left + px, y: top + py }))
          : grid.outline(column, row);
        ctx.beginPath();
        points.forEach((p, k) =>
          k ? ctx.lineTo(p.x * scale, p.y * scale) : ctx.moveTo(p.x * scale, p.y * scale),
        );
        if (!oneWay) {
          ctx.closePath();
          ctx.fill();
          continue;
        }
        // One-way: the side objects land on.
        ctx.beginPath();
        const [a, b] = highestSide(points);
        ctx.moveTo(a.x * scale, a.y * scale + 1);
        ctx.lineTo(b.x * scale, b.y * scale + 1);
        ctx.stroke();
      }
    });
    return some;
  }

  /** Drops the pictures not used for the longest time. */
  private forget(): void {
    if (this.frame % 30) return;
    const all = [...this.layers.filter((l) => !!l), this.solid];
    const kept = all.flatMap((l) => [...l.blocks].map(([key, block]) => ({ l, key, block })));
    const now = kept.filter((b) => b.block.used >= this.frame - 1).length;
    const most = Math.max(400, now * 1.5);
    if (kept.length <= most) return;
    kept.sort((a, b) => a.block.used - b.block.used);
    for (const { l, key } of kept.slice(0, kept.length - most)) l.blocks.delete(key);
  }

  /**
   * Cell seen at a point of the map: its ground, or what the height of a cell hides. A stroke that
   * changes heights picks as before it began: the ground must not slip from under the pointer.
   */
  pick(point: Point): { column: number; row: number } | undefined {
    const { grid } = this;
    if (!this.top) {
      const cell = grid.cellAt(point.x, point.y);
      return grid.contains(cell.column, cell.row) ? cell : undefined;
    }
    for (let at = point.y + this.top; ;) {
      const cell = grid.cellAt(point.x, at);
      const center = grid.center(cell.column, cell.row);
      const half =
        grid.projection === 'orthogonal'
          ? grid.cellHeight / 2
          : (1 - Math.abs(point.x - center.x) / (grid.cellWidth / 2)) * (grid.cellHeight / 2);
      const back = center.y - half;
      if (
        grid.contains(cell.column, cell.row) &&
        back - (this.map.heights?.[cell.row * grid.columns + cell.column] ?? 0) <= point.y
      )
        return cell;
      at = Math.min(back, at) - 0.001;
      if (at < point.y) return undefined;
    }
  }

  /** Corners of a cell where it is seen, its height included. */
  outline(column: number, row: number): Point[] {
    const lift = this.grid.contains(column, row)
      ? this.heightAt(row * this.grid.columns + column)
      : 0;
    return this.grid.outline(column, row).map((p) => ({ x: p.x, y: p.y - lift }));
  }
}

const highest = (heights: number[] | undefined): number =>
  (heights ?? []).reduce((a, b) => Math.max(a, b), 0);

function flipPoint([x, y]: [number, number], t: Tileset, value: number): [number, number] {
  const flips = flipsOf(value);
  let [w, h] = [t.tileWidth, t.tileHeight];
  if ((flips & FLIP_DIAGONAL) !== 0) [x, y, w, h] = [y, x, h, w];
  return [(flips & FLIP_X) !== 0 ? w - x : x, (flips & FLIP_Y) !== 0 ? h - y : y];
}

function highestSide(points: Point[]): [Point, Point] {
  let best: [Point, Point] = [points[0]!, points[1]!];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    if (a.y + b.y < best[0].y + best[1].y) best = [a, b];
  });
  return best;
}
