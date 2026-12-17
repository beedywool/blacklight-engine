// Tile map editor: layers of tiles and objects on a canvas you pan and zoom, a tileset picker with
// the rules of its tiles and its terrains, and object layers with typed properties. The page is
// built once; a new state redraws the canvas and rebuilds the panels, never the canvas element,
// which keeps the keyboard focus.
import type { TilemapEditorState } from '../src/editors/tilemap';
import {
  areaBetween,
  changeCorners,
  dragHandle,
  hitsObject,
  objectHandles,
  objectOutline,
  polygonOf,
  shapeOf,
  sideAt,
  snapPoint,
  type MapSnap,
} from '../src/core/map-geometry';
import { tileOf, type MapLayer, type MapObject } from '../src/core/tilemap';
import { paintTerrain } from '../src/core/terrain';
import {
  eraseCells,
  flatten,
  floodCells,
  lineCells,
  paintHeights,
  paintStamp,
  rectangleCells,
  squareCells,
  stampCells,
  stampFrom,
  turnStamp,
  type Cell,
  type HeightBrush,
} from '../src/core/tilemap-tools';
import {
  button,
  connect,
  fold,
  group,
  h,
  icon,
  iconButton,
  keepFocus,
  loader,
  pageTitle,
  segmented,
  select as menu,
  send,
  switchRow,
  textInput,
  tip,
  toast,
  type IconName,
} from './common';
import { num, propertyFields } from './tilemap-fields';
import {
  addObjects,
  buildObjects,
  duplicate,
  removeSelected,
  selectObjects,
  typeNamed,
} from './tilemap-objects';
import {
  change,
  colors,
  edit,
  FONT,
  head,
  hidden,
  layer,
  layers,
  locked,
  map,
  nodes,
  objectById,
  objectsHere,
  ONE_WAY,
  page,
  settle,
  single,
  SOLID,
  store,
  terrain,
  ui,
  type Tool,
} from './tilemap-store';
import { buildTiles, onTurn, showPicked } from './tilemap-tiles';
import { aabb, fitView, rectFrom, toScreen, toWorld, zoomAt, type Point } from './scene-geometry';

// ——— Page ———

const app = document.getElementById('app')!;
const title = h('h1', {}, 'Tile map');
const file = h('span', { class: 'muted ellipsis' });
const errorBox = h('section', { class: 'card scene-error', role: 'alert', hidden: true });
const toolbar = h('div', { class: 'toolbar' });
const canvas = h('canvas', {
  class: 'scene-canvas',
  tabindex: 0,
  role: 'application',
  'data-key': 'map',
  'aria-label': 'Map: arrows move the cell cursor, Enter uses the tool there',
});
const stage = h('div', { class: 'scene-stage' }, canvas);
const status = h('div', { class: 'scene-status', role: 'status' });
const about = h('div', {});
const groundCard = h('section', { class: 'card map-ground', hidden: true });
const layersCard = h('section', { class: 'card map-layers' });
const mapCard = h('section', { class: 'card map-settings' });
const side = h('section', { class: 'card map-side' });
const layout = h(
  'div',
  { class: 'scene-layout map-layout' },
  h('div', { class: 'scene-left' }, groundCard, layersCard, mapCard),
  h(
    'div',
    { class: 'scene-center' },
    stage,
    h('div', { class: 'muted scene-footer' }, about, status),
  ),
  side,
);
app.replaceChildren(pageTitle(title, file), errorBox, toolbar, layout);

let size = { width: 0, height: 0 };
let queued = false;
page.redraw = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame((time) => {
    queued = false;
    draw(time);
  });
};

// ——— View ———

/** Whether the user moved the view; until then it follows the size of the panel. */
let touched = false;
const mapRect = () => {
  const { width, height } = map.grid;
  return { x: 0, y: 0, width, height };
};
function fit(): void {
  if (!store.map || !size.width) return;
  touched = false;
  ui.view = fitView(mapRect(), size.width, size.height);
  zoomText();
  page.redraw();
}
const view = () => (ui.view ??= fitView(mapRect(), size.width || 800, size.height || 450));
function setZoom(zoom: number, at: Point = { x: size.width / 2, y: size.height / 2 }): void {
  const v = view();
  touched = true;
  ui.view = zoomAt(v, at, zoom / v.zoom);
  zoomText();
  page.redraw();
}
function show(point: Point): void {
  // Moves the view when the point is out of it.
  const v = view();
  const s = toScreen(v, point);
  const edge = Math.min(40, size.width / 4);
  const dx = s.x < edge ? s.x - edge : s.x > size.width - edge ? s.x - size.width + edge : 0;
  const dy = s.y < edge ? s.y - edge : s.y > size.height - edge ? s.y - size.height + edge : 0;
  if (!dx && !dy) return;
  touched = true;
  ui.view = { ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom };
}

new ResizeObserver(() => {
  const rect = stage.getBoundingClientRect();
  const first = size.width === 0;
  size = {
    width: Math.max(1, Math.floor(rect.width)),
    height: Math.max(1, Math.floor(rect.height)),
  };
  canvas.style.width = `${size.width}px`;
  canvas.style.height = `${size.height}px`;
  if (store.map && !touched && (!first || !ui.view)) fit();
  page.redraw();
}).observe(stage);

// ——— Drawing ———

let hover: Cell | undefined;
let hoverPoint: Point | undefined;
/** The keyboard was used last: the cursor is shown instead of the pointer's cell. */
let byKeys = false;

function draw(time: number): void {
  if (!store.map || !size.width) return;
  followPointer();
  const dpr = window.devicePixelRatio || 1;
  const [w, height] = [Math.round(size.width * dpr), Math.round(size.height * dpr)];
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const v = view();
  const c = colors();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = c.stage;
  ctx.fillRect(0, 0, size.width, size.height);
  groundPath(ctx);
  ctx.fillStyle = c.ground;
  ctx.fill();
  const all = layers();
  const more = map.draw(ctx, v, {
    width: size.width,
    height: size.height,
    dpr,
    time: ui.play ? time : undefined,
    alpha: (i) => {
      const l = all[i]!;
      if (hidden(l)) return 0;
      return (l.opacity ?? 1) * (ui.dim && i !== ui.layer ? 0.3 : 1);
    },
    between: (context, i) => {
      const l = all[i]!;
      if (l.type !== 'objects' || hidden(l)) return;
      context.globalAlpha = ui.dim && i !== ui.layer ? 0.3 : 1;
      drawObjects(context, l.objects, i === ui.layer);
      context.globalAlpha = 1;
    },
    ...(ui.solid && { solid: { fill: SOLID, line: ONE_WAY, alpha: 0.9 } }),
  });
  if (ui.grid) drawGrid(ctx);
  groundPath(ctx);
  ctx.strokeStyle = c.dim;
  ctx.lineWidth = 1;
  ctx.stroke();
  drawCursor(ctx);
  drawSelection(ctx);
  if (more || ui.play) page.redraw();
}

/** The outline of the map on screen. */
function groundPath(ctx: CanvasRenderingContext2D): void {
  const { grid } = map;
  const v = view();
  ctx.beginPath();
  const corners =
    grid.projection === 'isometric'
      ? [
          grid.outline(0, 0)[0]!,
          grid.outline(grid.columns - 1, 0)[1]!,
          grid.outline(grid.columns - 1, grid.rows - 1)[2]!,
          grid.outline(0, grid.rows - 1)[3]!,
        ]
      : [
          { x: 0, y: 0 },
          { x: grid.width, y: 0 },
          { x: grid.width, y: grid.height },
          { x: 0, y: grid.height },
        ];
  path(
    ctx,
    corners.map((p) => toScreen(v, p)),
  );
}

function path(ctx: CanvasRenderingContext2D, points: Point[], closed = true): void {
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (closed) ctx.closePath();
}

function drawGrid(ctx: CanvasRenderingContext2D): void {
  const { grid } = map;
  const v = view();
  const small = Math.min(grid.cellWidth, grid.cellHeight) * v.zoom;
  if (small < 5) return;
  ctx.save();
  groundPath(ctx);
  ctx.clip();
  ctx.globalAlpha = 0.14;
  ctx.strokeStyle = colors().text;
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (grid.projection === 'orthogonal') {
    const { cellWidth: cw, cellHeight: ch } = grid;
    for (let c = Math.max(0, Math.floor(v.x / cw)); c <= grid.columns; c++) {
      const x = Math.round((c * cw - v.x) * v.zoom) + 0.5;
      if (x > size.width) break;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size.height);
    }
    for (let r = Math.max(0, Math.floor(v.y / ch)); r <= grid.rows; r++) {
      const y = Math.round((r * ch - v.y) * v.zoom) + 0.5;
      if (y > size.height) break;
      ctx.moveTo(0, y);
      ctx.lineTo(size.width, y);
    }
  } else {
    // Both families of diagonals through the corners of the diamonds, over what is in view.
    const top = grid.outline(0, 0)[0]!;
    const slope = grid.cellHeight / grid.cellWidth;
    const area = { w: size.width / v.zoom, h: size.height / v.zoom };
    const step = grid.cellHeight;
    for (const sign of [1, -1]) {
      // y = sign · slope · x + k, with k in steps from the first corner.
      const k0 = top.y - sign * slope * top.x;
      const ends = [0, area.w].flatMap((dx) =>
        [0, area.h].map((dy) => v.y + dy - sign * slope * (v.x + dx)),
      );
      for (
        let n = Math.floor((Math.min(...ends) - k0) / step);
        n <= Math.ceil((Math.max(...ends) - k0) / step);
        n++
      ) {
        const k = k0 + n * step;
        const a = toScreen(v, { x: v.x, y: sign * slope * v.x + k });
        const b = toScreen(v, { x: v.x + area.w, y: sign * slope * (v.x + area.w) + k });
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

function drawObjects(ctx: CanvasRenderingContext2D, objects: MapObject[], active: boolean): void {
  const v = view();
  const c = colors();
  const alpha = ctx.globalAlpha;
  ctx.font = `600 12px ${FONT}`;
  ctx.textBaseline = 'middle';
  for (const given of objects) {
    const o = (active && store.moving?.get(given.id)) || given;
    const outline = objectOutline(o).map((p) => toScreen(v, p));
    if (outline.length === 0) continue;
    const box = aabb(outline);
    if (
      box.x > size.width + 20 ||
      box.y > size.height + 20 ||
      box.x + box.width < -20 ||
      box.y + box.height < -20
    )
      continue;
    const shape = shapeOf(o);
    ctx.globalAlpha = alpha * (o.visible === false ? 0.5 : 1);
    if (shape === 'tile' && o.tile) {
      const { x, y } = toScreen(v, o);
      ctx.imageSmoothingEnabled = v.zoom < 1;
      map.drawTileIn(ctx, o.tile, {
        x,
        y,
        width: (o.width ?? 0) * v.zoom,
        height: (o.height ?? 0) * v.zoom,
      });
    }
    ctx.beginPath();
    if (shape === 'point') ctx.arc(outline[0]!.x, outline[0]!.y, 6, 0, Math.PI * 2);
    else path(ctx, outline, shape !== 'polyline');
    // Dark under light, to be seen on any tile.
    ctx.strokeStyle = c.onMark;
    ctx.lineWidth = 4;
    ctx.stroke();
    if (shape !== 'polyline' && shape !== 'tile') {
      ctx.fillStyle = shape === 'point' ? c.mark : 'rgba(255, 255, 255, 0.14)';
      ctx.fill();
    }
    ctx.strokeStyle = active ? c.mark : c.dim;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    const text = o.name ?? o.type;
    if (text && (shape === 'point' || box.width > 24 || store.selected.includes(o.id))) {
      const tw = ctx.measureText(text).width;
      const [x, y] =
        shape === 'point' ? [outline[0]!.x - tw / 2, outline[0]!.y - 18] : [box.x + 4, box.y - 12];
      ctx.globalAlpha = alpha * 0.85;
      ctx.fillStyle = c.onMark;
      ctx.beginPath();
      ctx.roundRect(x - 5, y - 9, tw + 10, 18, 6);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = c.text;
      ctx.fillText(text, x, y + 1);
    }
  }
  ctx.globalAlpha = alpha;
}

function drawCursor(ctx: CanvasRenderingContext2D): void {
  const l = layer();
  const c = colors();
  const v = view();
  const at = byKeys ? store.cursor : hover;
  const line = (cells: Cell[], width = 2) => {
    for (const [color, w] of [
      [c.onMark, width + 2],
      [c.mark, width],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.beginPath();
      for (const cell of cells)
        path(
          ctx,
          map.outline(cell.column, cell.row).map((p) => toScreen(v, p)),
        );
      ctx.stroke();
    }
  };
  if (l?.type === 'tiles' && at && !drag) {
    const brush = ui.tool === 'brush' && !ui.terrain && !byKeys;
    if (brush && ui.stamp.tiles.length > 1 && ui.stamp.tiles.length <= 400) {
      const cells = stampCells(map.grid, ui.stamp, at).map(cellOf);
      ctx.save();
      ctx.globalAlpha = 0.6;
      ctx.scale(v.zoom, v.zoom);
      ctx.translate(-v.x, -v.y);
      ctx.imageSmoothingEnabled = v.zoom < 1;
      for (const cell of cells) {
        const value =
          ui.stamp.tiles[(cell.row - at.row) * ui.stamp.columns + cell.column - at.column]!;
        const p = map.grid.center(cell.column, cell.row);
        if (value) map.drawTile(ctx, value, p.x, p.y, 1);
      }
      ctx.restore();
      line([at], 1);
    } else if (ui.tool === 'height') {
      line(squareCells(map.grid, at, ui.groundSize).map(cellOf), 1);
    } else {
      if (brush && map.grid.contains(at.column, at.row)) {
        const p = map.grid.center(at.column, at.row);
        ctx.save();
        ctx.globalAlpha = 0.6;
        ctx.scale(v.zoom, v.zoom);
        ctx.translate(-v.x, -v.y);
        ctx.imageSmoothingEnabled = v.zoom < 1;
        if (ui.stamp.tiles[0]) map.drawTile(ctx, ui.stamp.tiles[0], p.x, p.y, 1);
        ctx.restore();
      }
      line([at]);
    }
  } else if (byKeys && store.map) line([store.cursor], 1);
  if (drag?.kind === 'cells' && (ui.tool === 'pick' || ui.tool === 'rectangle')) {
    const { from, to } = drag;
    if (map.grid.projection === 'orthogonal') {
      const a = toScreen(
        v,
        map.grid.outline(Math.min(from.column, to.column), Math.min(from.row, to.row))[0]!,
      );
      const b = toScreen(
        v,
        map.grid.outline(Math.max(from.column, to.column), Math.max(from.row, to.row))[2]!,
      );
      const r = rectFrom(a, b);
      ctx.strokeStyle = c.mark;
      ctx.lineWidth = 2;
      ctx.strokeRect(r.x, r.y, r.width, r.height);
    } else line([from, to], 1);
  }
}

const HANDLE = 8;
function drawSelection(ctx: CanvasRenderingContext2D): void {
  const v = view();
  const c = colors();
  ctx.strokeStyle = c.mark;
  if (layer()?.type === 'objects')
    for (const id of store.selected) {
      const o = objectById(id);
      if (!o) continue;
      const outline = objectOutline(o).map((p) => toScreen(v, p));
      ctx.lineWidth = 3;
      ctx.beginPath();
      if (outline.length === 1) ctx.arc(outline[0]!.x, outline[0]!.y, 10, 0, Math.PI * 2);
      else path(ctx, outline, shapeOf(o) !== 'polyline');
      ctx.stroke();
      if (store.selected.length > 1) continue;
      for (const p of objectHandles(o).map((p) => toScreen(v, p))) {
        ctx.fillStyle = c.mark;
        ctx.strokeStyle = c.onMark;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.rect(p.x - HANDLE / 2, p.y - HANDLE / 2, HANDLE, HANDLE);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = c.mark;
      }
    }
  // What is being drawn.
  const preview = placing();
  if (preview) {
    const outline = objectOutline({ id: 0, ...preview } as MapObject).map((p) => toScreen(v, p));
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (outline.length === 1) ctx.arc(outline[0]!.x, outline[0]!.y, 6, 0, Math.PI * 2);
    else path(ctx, outline, preview.shape !== 'polyline' && preview.shape !== 'polygon');
    ctx.stroke();
    for (const p of corners.map((q) => toScreen(v, q))) {
      ctx.fillStyle = c.mark;
      ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
    }
  }
  if (drag?.kind === 'marquee') {
    const r = rectFrom(toScreen(v, drag.from), toScreen(v, drag.to));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fillRect(r.x, r.y, r.width, r.height);
    ctx.lineWidth = 1;
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.width, r.height);
  }
}

// ——— Painting ———

type Drag =
  | { kind: 'pan'; start: Point; x: number; y: number }
  | {
      kind: 'cells';
      from: Cell;
      to: Cell;
      cells: Set<number>;
      changes: Map<number, number>;
      erase: boolean;
    }
  | { kind: 'ground'; last: Cell; cells: Set<number>; brush: HeightBrush }
  | { kind: 'move'; start: Point; moved: boolean }
  | { kind: 'handle'; id: number; index: number }
  | { kind: 'area'; from: Point; to: Point }
  | { kind: 'marquee'; from: Point; to: Point; add: boolean };
let drag: Drag | undefined;
/** Corners of the polygon being drawn. */
let corners: Point[] = [];
let spaceDown = false;
/** Where the keyboard started a rectangle, a line or an area. */
let anchor: Cell | undefined;
let clipboard: MapObject[] = [];

const cellOf = (index: number): Cell => ({
  column: index % map.grid.columns,
  row: Math.floor(index / map.grid.columns),
});

function tilesLayer(): Extract<MapLayer, { type: 'tiles' }> | undefined {
  const l = layer();
  if (l?.type !== 'tiles') return undefined;
  if (locked(l) || hidden(l)) {
    toast(
      `"${l.name}" is ${locked(l) ? 'locked' : 'hidden'}: ${locked(l) ? 'unlock' : 'show'} it to paint.`,
    );
    return undefined;
  }
  return l;
}

/** The cells a tool covers from one cell to another. */
function covered(from: Cell, to: Cell, tool: Tool): number[] {
  const { grid } = map;
  if (tool === 'rectangle') return rectangleCells(grid, from, to, ui.outline);
  if (tool === 'line') return lineCells(grid, from, to);
  return lineCells(grid, from, to);
}

/** What painting cells changes: with the terrain, the stamp, or nothing in them. */
function painted(tiles: number[], cells: Iterable<number>, origin: Cell, erase: boolean) {
  const t = terrain();
  if (t) return paintTerrain(map.grid, tiles, t.terrain, t.first, cells, !erase);
  if (erase) return eraseCells(tiles, cells);
  return paintStamp(map.grid, tiles, cells, ui.stamp, origin);
}

function commit(changes: Map<number, number>): void {
  if (changes.size) edit({ op: 'cells', layer: ui.layer, cells: flatten(changes) });
  page.redraw();
}

function startCells(at: Cell, erase: boolean): void {
  const l = tilesLayer();
  if (!l) return;
  const t = terrain();
  if (t && t.terrain.tiles.length === 0 && !erase)
    return toast(
      `"${t.terrain.name}" has no tiles yet: choose Set up tiles in the Terrain tab.`,
      true,
    );
  if (ui.tool === 'fill') {
    commit(painted(l.tiles, floodCells(map.grid, l.tiles, at), at, erase));
    return;
  }
  drag = { kind: 'cells', from: at, to: at, cells: new Set(), changes: new Map(), erase };
  moveCells(at);
}

function moveCells(to: Cell): void {
  const l = layer();
  if (drag?.kind !== 'cells' || l?.type !== 'tiles') return;
  const last = drag.to;
  drag.to = to;
  if (ui.tool !== 'pick') {
    const free = ui.tool === 'brush' || ui.tool === 'erase';
    if (!free) drag.cells = new Set(covered(drag.from, to, ui.tool));
    else {
      const path = lineCells(map.grid, last, to);
      for (const index of path)
        if (ui.tool === 'brush' && !ui.terrain && !drag.erase && ui.stamp.tiles.length > 1)
          for (const cell of stampCells(map.grid, ui.stamp, cellOf(index))) drag.cells.add(cell);
        else drag.cells.add(index);
    }
    drag.changes = painted(l.tiles, drag.cells, drag.from, drag.erase);
    map.preview(ui.layer, l.tiles, drag.changes);
  }
  page.redraw();
}

// ——— Ground heights ———

/** Pixels the ground brush raises by; half a cell, which characters climb by default. */
const groundStep = () => ui.groundStep || Math.max(1, Math.round(map.grid.cellHeight / 2));

const heightOf = (cell: Cell): number =>
  store.map?.heights?.[cell.row * map.grid.columns + cell.column] ?? 0;

function startGround(at: Cell, opposite: boolean): void {
  const mode =
    opposite && ui.ground !== 'level' ? (ui.ground === 'raise' ? 'lower' : 'raise') : ui.ground;
  const brush = { mode, step: groundStep(), to: heightOf(at) };
  drag = { kind: 'ground', last: at, cells: new Set(), brush };
  moveGround(at);
}

function moveGround(to: Cell): void {
  if (drag?.kind !== 'ground') return;
  for (const index of lineCells(map.grid, drag.last, to))
    for (const cell of squareCells(map.grid, cellOf(index), ui.groundSize)) drag.cells.add(cell);
  drag.last = to;
  map.previewHeights(paintHeights(store.map?.heights, drag.cells, drag.brush));
  page.redraw();
}

function endGround(): void {
  if (drag?.kind !== 'ground') return;
  const changes = paintHeights(store.map?.heights, drag.cells, drag.brush);
  drag = undefined;
  if (changes.size) edit({ op: 'heights', cells: flatten(changes) });
  statusText();
  page.redraw();
}

function buildGround(): void {
  const on = ui.tool === 'height' && layer()?.type === 'tiles';
  groundCard.hidden = !on;
  if (!on) return;
  keepFocus(groundCard, () =>
    groundCard.replaceChildren(
      head('landscape', 'Ground height'),
      h(
        'div',
        { class: 'stack stack--tight' },
        segmented({
          key: 'ground-mode',
          label: 'What the brush does',
          options: [
            { value: 'raise', label: 'Raise' },
            { value: 'lower', label: 'Lower' },
            { value: 'level', label: 'Level' },
          ],
          value: ui.ground,
          onChange: (value) => {
            ui.ground = value as HeightBrush['mode'];
            buildGround();
          },
        }),
        h(
          'div',
          { class: 'pair' },
          num(
            'ground-size',
            'Size in cells',
            ui.groundSize,
            (n) => {
              ui.groundSize = Math.max(1, Math.min(32, Math.round(n ?? 1)));
              buildGround();
            },
            { min: 1 },
          ),
          ui.ground !== 'level' &&
            num(
              'ground-step',
              'Step in px',
              groundStep(),
              (n) => {
                ui.groundStep = Math.max(0, Math.round(n ?? 0));
                buildGround();
              },
              { min: 1 },
            ),
        ),
        h(
          'p',
          { class: 'small muted' },
          ui.ground === 'level'
            ? 'Drag from a cell: the others take its height.'
            : 'A stroke changes each cell once, for every layer. Alt does the opposite.',
        ),
      ),
    ),
  );
}

/** Where the pointer dragged a rectangle or a line since the last frame. */
let nextCell: Cell | undefined;
function followPointer(): void {
  const to = nextCell;
  nextCell = undefined;
  if (to && drag?.kind === 'cells' && (to.column !== drag.to.column || to.row !== drag.to.row))
    moveCells(to);
}

function endCells(): void {
  followPointer();
  if (drag?.kind !== 'cells') return;
  const { from, to, changes } = drag;
  drag = undefined;
  if (ui.tool === 'pick') pick(from, to);
  else commit(changes);
}

/** Takes the tiles of an area of the map as the brush. */
function pick(from: Cell, to: Cell): void {
  const l = layer();
  if (l?.type !== 'tiles') return;
  ui.stamp = stampFrom(map.grid, l.tiles, from, to);
  ui.terrain = '';
  ui.marking = false;
  ui.tool = 'brush';
  const one = ui.stamp.tiles.length === 1 ? tileOf(ui.stamp.tiles[0]!) : 0;
  if (one) showPicked(one);
  else page.panels();
  page.redraw();
}

onTurn((how) => {
  ui.stamp = turnStamp(ui.stamp, how);
  ui.terrain = '';
  page.panels();
  page.redraw();
});

// ——— Objects ———

const snapOf = (event?: { altKey: boolean }): MapSnap => (event?.altKey ? 'off' : ui.snap);
const isArea = () => ['rectangle', 'ellipse'].includes(ui.objectShape);
const isPath = () => ['polygon', 'polyline'].includes(ui.objectShape);
/** Where a corner or a point of the shape being placed goes. */
const snapped = (point: Point, snap: MapSnap) =>
  snapPoint(map.grid, point, snap, ui.objectShape === 'polygon' ? 'corner' : 'center');

/** The object being drawn, as it is now. */
function placing(): Omit<MapObject, 'id'> | undefined {
  if (layer()?.type !== 'objects' || ui.tool !== 'place') return undefined;
  if (drag?.kind === 'area') return areaBetween(map.grid, drag.from, drag.to, ui.snap);
  if (anchor && isArea()) return areaBetween(map.grid, ...keyArea(anchor, store.cursor), 'cell');
  const at = byKeys ? cursorPoint() : hoverPoint && snapped(hoverPoint, ui.snap);
  if (isPath()) {
    const all = at ? [...corners, at] : corners;
    return all.length ? polygonOf(all, ui.objectShape as 'polygon') : undefined;
  }
  return at && !isArea() && !drag ? { shape: 'point', ...at } : undefined;
}

/** Two points inside the cells at the ends of an area drawn with the keyboard. */
function keyArea(a: Cell, b: Cell): [Point, Point] {
  const p = map.grid.center(a.column, a.row);
  const q = map.grid.center(b.column, b.row);
  if (map.grid.projection === 'isometric') return [p, q];
  const [w, height] = [map.grid.cellWidth * 0.4, map.grid.cellHeight * 0.4];
  return [
    { x: Math.min(p.x, q.x) - w, y: Math.min(p.y, q.y) - height },
    { x: Math.max(p.x, q.x) + w, y: Math.max(p.y, q.y) + height },
  ];
}

const cursorPoint = (): Point => {
  const center = map.grid.center(store.cursor.column, store.cursor.row);
  return ui.objectShape === 'polygon'
    ? map.grid.outline(store.cursor.column, store.cursor.row)[0]!
    : center;
};

function place(object: Omit<MapObject, 'id'> | undefined, keep: boolean): void {
  if (!object) return;
  const type = typeNamed(ui.objectType);
  // Required properties are written empty, so the file shows what is left to fill in.
  const required = type?.properties.filter((p) => p.required && p.default !== undefined) ?? [];
  addObjects([
    {
      ...object,
      // An area on an isometric map is a polygon of cells: an ellipse has no such outline.
      ...(ui.objectShape === 'ellipse' && object.shape === 'rectangle' && { shape: 'ellipse' }),
      ...(ui.objectType && { type: ui.objectType }),
      ...(required.length && {
        properties: Object.fromEntries(required.map((p) => [p.name, p.default!])),
      }),
    },
  ]);
  corners = [];
  anchor = undefined;
  if (!keep) ui.tool = 'select';
  else store.selected = [];
  page.panels();
  page.redraw();
}

function placeAt(point: Point, keep: boolean): void {
  if (ui.objectShape === 'tile') {
    const value = ui.stamp.tiles[0];
    const t = value ? map.sheetOf(tileOf(value)).sheet?.tileset : undefined;
    if (!value || !t) return toast('Choose a tile first: select a tile layer, then a tile.', true);
    const { cellWidth, cellHeight } = map.grid;
    // It stands on the bottom of its cell, like the tiles of a layer.
    const [width, height] = [t.tileWidth, t.tileHeight];
    const x = map.grid.projection === 'orthogonal' ? point.x - cellWidth / 2 : point.x - width / 2;
    place(
      { shape: 'tile', tile: value, x, y: point.y + cellHeight / 2 - height, width, height },
      keep,
    );
  } else place({ shape: 'point', ...point }, keep);
}

function finishPath(keep: boolean): void {
  const least = ui.objectShape === 'polygon' ? 3 : 2;
  if (corners.length < least)
    return toast(`A ${ui.objectShape === 'polygon' ? 'polygon' : 'line'} needs ${least} corners.`);
  place(polygonOf(corners, ui.objectShape as 'polygon'), keep);
}

const editable = (): boolean => {
  const l = layer();
  return l?.type === 'objects' && !locked(l) && !hidden(l);
};

function objectAt(point: Point): MapObject | undefined {
  return editable()
    ? objectsHere().findLast((o) => hitsObject(o, point, 4 / view().zoom))
    : undefined;
}

function moveSelected(dx: number, dy: number): void {
  const objects = store.selected.flatMap((id) => {
    const o = objectsHere().find((x) => x.id === id);
    return o && editable() ? [{ id, patch: { x: o.x + dx, y: o.y + dy } }] : [];
  });
  if (objects.length) change({ op: 'objects.update', layer: ui.layer, objects });
}

function pressObjects(event: PointerEvent, point: Point): void {
  if (!editable()) {
    const l = layer()!;
    return toast(`"${l.name}" is ${locked(l) ? 'locked' : 'hidden'}.`);
  }
  if (ui.tool === 'place') {
    if (isArea()) drag = { kind: 'area', from: point, to: point };
    else if (isPath()) {
      const at = snapped(point, snapOf(event));
      const first = corners[0] && toScreen(view(), corners[0]);
      const s = toScreen(view(), at);
      if (first && corners.length > 2 && Math.hypot(first.x - s.x, first.y - s.y) < 6)
        finishPath(event.shiftKey);
      else corners.push(at);
      sameCell = true;
      store.cursor = clampCell(map.grid.cellAt(point.x, point.y));
    } else placeAt(snapped(point, snapOf(event)), event.shiftKey);
    return page.redraw();
  }
  const one = store.selected.length === 1 ? objectById(store.selected[0]!) : undefined;
  if (one) {
    const s = toScreen(view(), point);
    const index = objectHandles(one).findIndex((p) => {
      const q = toScreen(view(), p);
      return Math.hypot(q.x - s.x, q.y - s.y) < 9;
    });
    if (index >= 0) {
      if (event.altKey && one.points) {
        const next = changeCorners(one, { remove: index });
        if (next)
          change({ op: 'objects.update', layer: ui.layer, objects: [{ id: one.id, patch: next }] });
        else toast('It has no corner to spare.');
        return;
      }
      drag = { kind: 'handle', id: one.id, index };
      return;
    }
  }
  const hit = objectAt(point);
  const add = event.shiftKey || event.ctrlKey || event.metaKey;
  if (!hit) {
    drag = { kind: 'marquee', from: point, to: point, add };
    return;
  }
  if (add)
    return selectObjects(
      store.selected.includes(hit.id)
        ? store.selected.filter((id) => id !== hit.id)
        : [...store.selected, hit.id],
    );
  if (!store.selected.includes(hit.id)) selectObjects([hit.id]);
  drag = { kind: 'move', start: point, moved: false };
}

/** How far a drag moves the selection, so that the first object lands on the grid. */
function shift(from: Point, to: Point, snap: MapSnap): Point {
  const lead = objectsHere().find((o) => o.id === store.selected[0]);
  if (!lead) return { x: 0, y: 0 };
  const shape = shapeOf(lead);
  const corner = shape !== 'point' && shape !== 'polyline';
  const wanted = { x: lead.x + to.x - from.x, y: lead.y + to.y - from.y };
  const at = snapPoint(map.grid, wanted, snap, corner ? 'corner' : 'center');
  return { x: at.x - lead.x, y: at.y - lead.y };
}

// ——— Pointer ———

const pointer = (event: MouseEvent): Point => {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
};
const clampCell = (cell: Cell): Cell => ({
  column: Math.max(0, Math.min(map.grid.columns - 1, cell.column)),
  row: Math.max(0, Math.min(map.grid.rows - 1, cell.row)),
});

canvas.addEventListener('pointerdown', (event) => {
  if (!store.map) return;
  canvas.focus();
  canvas.setPointerCapture(event.pointerId);
  byKeys = false;
  anchor = undefined;
  const at = pointer(event);
  if (event.button === 1 || spaceDown) {
    const v = view();
    drag = { kind: 'pan', start: at, x: v.x, y: v.y };
    canvas.style.cursor = 'grabbing';
    return;
  }
  const point = toWorld(view(), at);
  if (layer()?.type === 'objects') {
    if (event.button === 0) pressObjects(event, point);
    return;
  }
  const cell = map.pick(point);
  if (event.button === 2) {
    // The right button picks what is under it, as in most tile editors.
    if (cell) pick(cell, cell);
    return;
  }
  if (event.button !== 0) return;
  if (ui.tool === 'pick') {
    if (cell)
      drag = {
        kind: 'cells',
        from: cell,
        to: cell,
        cells: new Set(),
        changes: new Map(),
        erase: false,
      };
    return;
  }
  if (cell && ui.tool === 'height') startGround(cell, event.altKey);
  else if (cell) startCells(cell, ui.tool === 'erase' || event.altKey);
});

canvas.addEventListener('pointermove', (event) => {
  if (!store.map) return;
  const at = pointer(event);
  if (drag?.kind === 'pan') {
    const v = view();
    touched = true;
    ui.view = {
      zoom: v.zoom,
      x: drag.x - (at.x - drag.start.x) / v.zoom,
      y: drag.y - (at.y - drag.start.y) / v.zoom,
    };
    return page.redraw();
  }
  const point = toWorld(view(), at);
  hoverPoint = point;
  byKeys = false;
  const cell = map.pick(point);
  const same = cell?.column === hover?.column && cell?.row === hover?.row;
  hover = cell;
  if (!same) statusText();
  if (drag?.kind === 'cells') {
    const to = cell ?? clampCell(map.grid.cellAt(point.x, point.y));
    if (ui.tool === 'rectangle' || ui.tool === 'line') {
      // The whole shape is computed again: once a frame is enough.
      nextCell = to;
      page.redraw();
    } else if (to.column !== drag.to.column || to.row !== drag.to.row) moveCells(to);
    return;
  }
  if (drag?.kind === 'ground') {
    if (cell && (cell.column !== drag.last.column || cell.row !== drag.last.row)) moveGround(cell);
    return;
  }
  if (drag?.kind === 'area') drag.to = point;
  else if (drag?.kind === 'marquee') drag.to = point;
  else if (drag?.kind === 'move') {
    const s = toScreen(view(), drag.start);
    if (!drag.moved && Math.hypot(at.x - s.x, at.y - s.y) < 4) return;
    drag.moved = true;
    const by = shift(drag.start, point, snapOf(event));
    store.moving = new Map(
      objectsHere()
        .filter((o) => store.selected.includes(o.id))
        .map((o) => [o.id, { ...o, x: o.x + by.x, y: o.y + by.y }]),
    );
  } else if (drag?.kind === 'handle') {
    const { id, index } = drag;
    const o = objectsHere().find((x) => x.id === id)!;
    const to = snapPoint(
      map.grid,
      point,
      snapOf(event),
      shapeOf(o) === 'polyline' ? 'center' : 'corner',
    );
    store.moving = new Map([[id, { ...o, ...dragHandle(o, index, to) }]]);
  } else if (same && ui.tool !== 'place') return;
  page.redraw();
});

function release(event: PointerEvent): void {
  canvas.style.cursor = spaceDown ? 'grab' : '';
  const done = drag;
  if (done?.kind === 'cells') return endCells();
  if (done?.kind === 'ground') return endGround();
  drag = undefined;
  if (done?.kind === 'area')
    place(areaBetween(map.grid, done.from, done.to, snapOf(event)), event.shiftKey);
  else if (done?.kind === 'marquee') {
    const box = rectFrom(done.from, done.to);
    const big = Math.max(box.width, box.height) * view().zoom > 4;
    const found = big
      ? objectsHere()
          .filter((o) => {
            const b = aabb(objectOutline(o));
            return (
              b.x < box.x + box.width &&
              b.y < box.y + box.height &&
              b.x + b.width > box.x &&
              b.y + b.height > box.y
            );
          })
          .map((o) => o.id)
      : [];
    selectObjects(done.add ? [...new Set([...store.selected, ...found])] : found);
  } else if ((done?.kind === 'move' || done?.kind === 'handle') && store.moving) {
    const objects = [...store.moving].map(([id, o]) => ({
      id,
      patch: {
        x: o.x,
        y: o.y,
        ...(done.kind === 'handle' &&
          (o.points ? { points: o.points } : { width: o.width, height: o.height })),
      },
    }));
    store.moving = undefined;
    change({ op: 'objects.update', layer: ui.layer, objects });
  }
  page.redraw();
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', cancel);
canvas.addEventListener('pointerleave', () => {
  hover = hoverPoint = undefined;
  statusText();
  page.redraw();
});
canvas.addEventListener('contextmenu', (event) => event.preventDefault());
canvas.addEventListener('dblclick', (event) => {
  if (layer()?.type !== 'objects' || ui.tool !== 'select') return;
  const point = toWorld(view(), pointer(event));
  const one = store.selected.length === 1 ? objectById(store.selected[0]!) : undefined;
  if (one?.points) {
    // On a side: a new corner there.
    const after = sideAt(objectOutline(one), shapeOf(one) === 'polygon', point, 6 / view().zoom);
    const next =
      after >= 0 && changeCorners(one, { after, at: snapPoint(map.grid, point, 'off', 'corner') });
    if (next)
      change({ op: 'objects.update', layer: ui.layer, objects: [{ id: one.id, patch: next }] });
    return;
  }
  const hit = objectAt(point);
  if (hit && typeNamed(hit.type)?.from === 'game') send('openObject', { name: hit.type });
});
canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    const v = view();
    if (event.shiftKey && !event.ctrlKey) {
      touched = true;
      ui.view = { ...v, x: v.x + (event.deltaX || event.deltaY) / v.zoom };
      return page.redraw();
    }
    setZoom(v.zoom * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), pointer(event));
  },
  { passive: false },
);

/** Stops what is being drawn or dragged, without changing the map. */
function cancel(): void {
  const l = layer();
  if (drag?.kind === 'cells' && l?.type === 'tiles') map.preview(ui.layer, l.tiles, new Map());
  if (drag?.kind === 'ground') map.previewHeights(new Map());
  drag = undefined;
  anchor = undefined;
  corners = [];
  store.moving = undefined;
  page.redraw();
}

// ——— Keyboard ———

function setTool(tool: Tool): void {
  cancel();
  ui.tool = tool;
  page.panels();
  page.redraw();
}

const TILE_KEYS: Record<string, Tool> = {
  b: 'brush',
  e: 'erase',
  g: 'fill',
  r: 'rectangle',
  l: 'line',
  i: 'pick',
  h: 'height',
};
const OBJECT_KEYS: Record<string, Tool> = { v: 'select', o: 'place' };

function moveCursor(dc: number, dr: number, extend: boolean): void {
  if (extend && !anchor) anchor = store.cursor;
  store.cursor = clampCell({ column: store.cursor.column + dc, row: store.cursor.row + dr });
  byKeys = true;
  show(map.grid.center(store.cursor.column, store.cursor.row));
  if (anchor && layer()?.type === 'tiles' && ui.tool === 'height') {
    if (drag) moveGround(store.cursor);
    else {
      startGround(anchor, false);
      moveGround(store.cursor);
    }
  } else if (anchor && layer()?.type === 'tiles') {
    drag ??= {
      kind: 'cells',
      from: anchor,
      to: anchor,
      cells: new Set(),
      changes: new Map(),
      erase: ui.tool === 'erase',
    };
    if (ui.tool !== 'fill') moveCells(store.cursor);
  }
  statusText();
  page.redraw();
}

/** Enter: uses the tool on the cell cursor. Tools with two ends start there, then finish. */
function useTool(keep: boolean): void {
  const l = layer();
  byKeys = true;
  if (l?.type === 'objects') {
    if (ui.tool !== 'place') {
      const at = map.grid.center(store.cursor.column, store.cursor.row);
      const hit = objectAt(at);
      return selectObjects(hit ? [hit.id] : []);
    }
    if (!editable()) return toast(`"${l.name}" is ${locked(l) ? 'locked' : 'hidden'}.`);
    if (isArea()) {
      if (!anchor) anchor = store.cursor;
      else place(areaBetween(map.grid, ...keyArea(anchor, store.cursor), 'cell'), keep);
    } else if (isPath()) {
      // Enter without moving since the last corner: that was the last one.
      if (corners.length && sameCell) finishPath(keep);
      else corners.push(cursorPoint());
      sameCell = true;
    } else placeAt(cursorPoint(), keep);
    return page.redraw();
  }
  if (drag?.kind === 'cells') {
    anchor = undefined;
    return endCells();
  }
  if (ui.tool === 'height') {
    if (!drag) startGround(store.cursor, false);
    anchor = undefined;
    return endGround();
  }
  const twoEnds = ui.tool === 'rectangle' || ui.tool === 'line' || ui.tool === 'pick';
  if (ui.tool === 'pick') {
    anchor = store.cursor;
    drag = {
      kind: 'cells',
      from: anchor,
      to: anchor,
      cells: new Set(),
      changes: new Map(),
      erase: false,
    };
    return page.redraw();
  }
  startCells(store.cursor, ui.tool === 'erase');
  if (twoEnds) anchor = store.cursor;
  else endCells();
}
/** The cursor has not moved since the last corner. */
let sameCell = false;

function switchLayer(by: number): void {
  cancel();
  ui.layer = Math.max(0, Math.min(layers().length - 1, ui.layer + by));
  store.selected = [];
  settle();
  page.panels();
  page.redraw();
}

canvas.addEventListener('keydown', (event) => {
  if (!store.map) return;
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const objects = layer()?.type === 'objects';
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
    key
  ];
  let handled = true;
  if (arrow && !mod) {
    const [dc, dr] = arrow as [number, number];
    if (objects && store.selected.length && ui.tool === 'select') {
      const { cellWidth, cellHeight } = map.grid;
      const by =
        event.altKey || ui.snap === 'off'
          ? [1, 1]
          : ui.snap === 'half'
            ? [cellWidth / 2, cellHeight / 2]
            : [cellWidth, cellHeight];
      moveSelected(dc * by[0]!, dr * by[1]!);
    } else {
      sameCell = false;
      moveCursor(dc, dr, event.shiftKey && !objects);
    }
  } else if (key === 'Enter') useTool(event.shiftKey);
  else if (key === 'Escape') {
    if (drag || anchor || corners.length) cancel();
    else if (objects && ui.tool === 'place') setTool('select');
    else if (store.selected.length) selectObjects([]);
    else if (ui.terrain) {
      ui.terrain = '';
      ui.marking = false;
      page.panels();
    } else handled = false;
  } else if ((key === 'Delete' || key === 'Backspace') && objects) {
    if (corners.length) corners.pop();
    else if (key === 'Delete' || ui.tool === 'select') removeSelected();
    page.redraw();
  } else if (key === 'Delete') {
    const l = tilesLayer();
    if (l)
      commit(
        painted(
          l.tiles,
          [store.cursor.row * map.grid.columns + store.cursor.column],
          store.cursor,
          true,
        ),
      );
  } else if (key === 'PageUp') switchLayer(1);
  else if (key === 'PageDown') switchLayer(-1);
  else if (mod && key === 'a' && objects) selectObjects(objectsHere().map((o) => o.id));
  else if (mod && key === 'd' && objects)
    duplicate(
      objectsHere().filter((o) => store.selected.includes(o.id)),
      8,
    );
  else if (mod && key === 'c' && objects)
    clipboard = objectsHere().filter((o) => store.selected.includes(o.id));
  else if (mod && key === 'v' && objects) duplicate(clipboard, 8);
  else if (mod) handled = false;
  else if (!objects && TILE_KEYS[key]) setTool(TILE_KEYS[key]);
  else if (objects && OBJECT_KEYS[key]) setTool(OBJECT_KEYS[key]);
  else if (!objects && (key === 'x' || key === 'y' || key === 'z')) {
    ui.stamp = turnStamp(ui.stamp, key === 'z' ? 'turn' : key);
    page.redraw();
  } else if (key === '0') fit();
  else if (key === '1') setZoom(1);
  else if (key === '+' || key === '=') setZoom(view().zoom * 1.25);
  else if (key === '-') setZoom(view().zoom / 1.25);
  else if (key === ' ') {
    spaceDown = true;
    if (!drag) canvas.style.cursor = 'grab';
  } else handled = false;
  if (handled) event.preventDefault();
});
const spaceUp = () => {
  spaceDown = false;
  if (drag?.kind !== 'pan') canvas.style.cursor = '';
};
canvas.addEventListener('keyup', (event) => {
  if (event.key === ' ') spaceUp();
});
canvas.addEventListener('blur', () => {
  spaceUp();
  byKeys = false;
  page.redraw();
});
canvas.addEventListener('focus', () => {
  if (canvas.matches(':focus-visible')) byKeys = true;
  page.redraw();
});

// ——— Toolbar ———

const zoomLabel = h('span', { class: 'toolbar__value' });
const zoomText = () => (zoomLabel.textContent = `${Math.round(view().zoom * 100)} %`);

function statusText(): void {
  const at = byKeys ? store.cursor : hover;
  const l = layer();
  if (!at || !store.map) return void (status.textContent = '');
  const value = l?.type === 'tiles' ? l.tiles[at.row * map.grid.columns + at.column]! : 0;
  const height = map.grid.contains(at.column, at.row) ? heightOf(at) : 0;
  status.textContent = `Cell ${at.column}, ${at.row}${value ? ` · tile ${tileOf(value)}` : ''}${height || ui.tool === 'height' ? ` · height ${height}` : ''}`;
}

function liveChip(live: TilemapEditorState['live']): HTMLElement {
  const chip = (name: IconName | null, text: string, hint: string, tone: string) =>
    tip(
      h('span', { class: `chip ${tone}`, tabindex: 0 }, name ? icon(name) : loader(), text),
      hint,
    );
  if (live.status === 'starting')
    return h('span', { class: 'chip' }, loader(), 'Starting the dev server…');
  if (live.status === 'error')
    return chip('warning', 'Game not updated', live.error ?? '', 'tone-warn');
  if (live.status === 'connected')
    return live.maps
      ? chip('check_circle', 'Live in the game', 'The running game shows each edit.', 'tone-ok')
      : chip(
          'link_off',
          'Not on screen',
          'No running game shows this map now. Open its scene to see the edits.',
          'chip-outline',
        );
  return chip(
    'link_off',
    'No game running',
    'Start the dev server to see each edit in the running game.',
    'chip-outline',
  );
}

const toolButton = (tool: Tool, name: IconName, label: string) =>
  iconButton(name, label, () => setTool(tool), {
    pressed: ui.tool === tool,
    attrs: { 'data-key': `tool:${tool}` },
  });

const toggle = (key: 'grid' | 'solid' | 'dim' | 'play', name: IconName, label: string) =>
  iconButton(
    name,
    label,
    () => {
      ui[key] = !ui[key];
      buildToolbar();
      page.redraw();
    },
    { pressed: ui[key], attrs: { 'data-key': `show:${key}` } },
  );

function buildToolbar(): void {
  const { state } = store;
  if (!state) return;
  const objects = layer()?.type === 'objects';
  keepFocus(toolbar, () =>
    toolbar.replaceChildren(
      ...nodes(
        group(
          'History',
          iconButton('undo', 'Undo (Ctrl+Z)', () => send('undo'), {
            attrs: { 'data-key': 'undo' },
          }),
          iconButton('redo', 'Redo (Ctrl+Shift+Z)', () => send('redo'), {
            attrs: { 'data-key': 'redo' },
          }),
        ),
        objects
          ? group(
              'Tools',
              toolButton('select', 'arrow_selector_tool', 'Select (V)'),
              toolButton('place', 'add', 'Place an object (O)'),
            )
          : group(
              'Tools',
              toolButton('brush', 'brush', 'Brush (B)'),
              toolButton('erase', 'ink_eraser', 'Eraser (E, or Alt with another tool)'),
              toolButton('fill', 'format_color_fill', 'Fill (G)'),
              toolButton('rectangle', 'rectangle', 'Rectangle (R)'),
              toolButton('line', 'diagonal_line', 'Line (L)'),
              toolButton('pick', 'colorize', 'Pick tiles from the map (I, or right click)'),
              toolButton('height', 'landscape', 'Ground height (H)'),
            ),
        ui.tool === 'rectangle' &&
          !objects &&
          iconButton(
            'crop_square',
            'Outline only',
            () => {
              ui.outline = !ui.outline;
              buildToolbar();
            },
            { pressed: ui.outline, attrs: { 'data-key': 'outline' } },
          ),
        objects &&
          menu({
            key: 'snap',
            label: 'Snap',
            tip: 'What positions snap to (Alt: whole pixels)',
            compact: true,
            options: [
              { value: 'cell', label: 'Snap to cells' },
              { value: 'half', label: 'Snap to half cells' },
              { value: 'off', label: 'No snap' },
            ],
            value: ui.snap,
            onChange: (value) => {
              ui.snap = value as MapSnap;
              buildToolbar();
            },
          }),
        group(
          'View',
          iconButton('zoom_out', 'Zoom out (-)', () => setZoom(view().zoom / 1.25)),
          iconButton('zoom_in', 'Zoom in (+)', () => setZoom(view().zoom * 1.25)),
          iconButton('fit_screen', 'Fit the map (0)', fit),
        ),
        zoomLabel,
        group(
          'Show',
          toggle('grid', 'grid_on', 'Grid'),
          toggle('solid', 'block', 'What blocks'),
          toggle('dim', 'highlight', 'Dim the other layers'),
          toggle('play', ui.play ? 'pause' : 'play_arrow', 'Play the animated tiles'),
        ),
        h('span', { class: 'grow' }),
        liveChip(state.live),
        state.live.status === 'missing' &&
          button('Start dev server', () => send('startDevServer'), { icon: 'play_arrow' }),
      ),
    ),
  );
  if (store.map) zoomText();
}

// ——— Layers and map ———

const toggled = (list: string[], name: string) =>
  list.includes(name) ? list.filter((n) => n !== name) : [...list, name];

function buildLayers(): void {
  const all = layers();
  const l = layer();
  keepFocus(layersCard, () =>
    layersCard.replaceChildren(
      ...nodes(
        head('layers', 'Layers'),
        h(
          'div',
          { class: 'linked' },
          all
            .map((x, i) =>
              h(
                'div',
                { class: `item map-layer${i === ui.layer ? ' selected' : ''}` },
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'map-layer__name',
                    'data-key': `layer:${x.name}`,
                    'aria-pressed': String(i === ui.layer),
                    onclick: () => switchLayer(i - ui.layer),
                  },
                  icon(x.type === 'tiles' ? 'grid_view' : 'category', {
                    filled: i === ui.layer,
                    size: 20,
                  }),
                  h('span', { class: 'ellipsis' }, x.name),
                ),
                iconButton(
                  hidden(x) ? 'visibility_off' : 'visibility',
                  `${hidden(x) ? 'Show' : 'Hide'} ${x.name}`,
                  () => {
                    ui.hidden = toggled(ui.hidden, x.name);
                    buildLayers();
                    page.redraw();
                  },
                  { attrs: { 'data-key': `hide:${x.name}` } },
                ),
                iconButton(
                  locked(x) ? 'lock' : 'lock_open',
                  `${locked(x) ? 'Unlock' : 'Lock'} ${x.name}`,
                  () => {
                    ui.locked = toggled(ui.locked, x.name);
                    buildLayers();
                  },
                  { attrs: { 'data-key': `lock:${x.name}` } },
                ),
              ),
            )
            .reverse(),
        ),
        single()
          ? h(
              'div',
              { class: 'stack stack--tight' },
              h(
                'p',
                { class: 'small muted' },
                'This file holds one tile layer. With a list of layers it can hold more, and objects; its scene then shows it with loadTilemap(this, map).',
              ),
              button('Convert to layers', () => change({ op: 'convert' }), { icon: 'layers' }),
            )
          : h(
              'div',
              { class: 'toolbar' },
              button('Tiles', () => addLayer('tiles'), { icon: 'add', tip: 'Add a tile layer' }),
              button('Objects', () => addLayer('objects'), {
                icon: 'add',
                tip: 'Add an object layer',
              }),
              h('span', { class: 'grow' }),
              group(
                'Selected layer',
                iconButton('arrow_upward', 'Move the layer up', () => moveLayer(1), {
                  disabled: ui.layer >= all.length - 1,
                  attrs: { 'data-key': 'layer-up' },
                }),
                iconButton('arrow_downward', 'Move the layer down', () => moveLayer(-1), {
                  disabled: ui.layer <= 0,
                  attrs: { 'data-key': 'layer-down' },
                }),
                iconButton('delete', 'Remove the layer', () =>
                  change({ op: 'layer.remove', layer: ui.layer }),
                ),
              ),
            ),
        l &&
          fold(
            'layer',
            `Settings of ${l.name}`,
            h('div', { class: 'stack stack--tight' }, layerFields(l)),
          ),
      ),
    ),
  );
}

function addLayer(type: 'tiles' | 'objects'): void {
  const taken = new Set(layers().map((l) => l.name));
  const base = type === 'tiles' ? 'layer' : 'objects';
  let name = type === 'tiles' ? 'layer-2' : 'objects';
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
  const at = ui.layer + 1;
  const added = edit({
    op: 'layer.add',
    at,
    layer:
      type === 'tiles'
        ? { type, name, tiles: new Array<number>(map.grid.columns * map.grid.rows).fill(0) }
        : { type, name, objects: [] },
  });
  if (added) ui.layer = at;
  settle();
  page.panels();
}

function moveLayer(by: number): void {
  const to = ui.layer + by;
  if (edit({ op: 'layer.move', layer: ui.layer, to })) ui.layer = to;
  page.panels();
}

function layerFields(l: MapLayer): Node[] {
  const patch = (next: Extract<Parameters<typeof change>[0], { op: 'layer.update' }>['patch']) =>
    change({ op: 'layer.update', layer: ui.layer, patch: next });
  const tiles = l.type === 'tiles';
  const solid =
    tiles &&
    switchRow({
      key: 'layer-solid',
      label: 'Blocks',
      hint: 'Every tile, or those set solid in the tileset',
      checked: !!l.solid,
      onChange: (on) => patch({ solid: on || null }),
    });
  const sort =
    tiles &&
    switchRow({
      key: 'layer-sort',
      label: 'Sorts with the objects',
      hint: 'Trees and walls that objects walk behind',
      checked: !!l.sort,
      onChange: (on) => patch({ sort: on || null }),
    });
  if (single()) return nodes(solid, sort);
  return nodes(
    h(
      'label',
      { class: 'tf' },
      h('span', { class: 'lbl' }, 'Name'),
      textInput('layer-name', l.name, (name) => {
        const was = l.name;
        if (!change({ op: 'layer.update', layer: ui.layer, patch: { name: name.trim() } }))
          return page.panels();
        // What is hidden or locked goes by name.
        ui.hidden = ui.hidden.map((n) => (n === was ? name.trim() : n));
        ui.locked = ui.locked.map((n) => (n === was ? name.trim() : n));
        page.panels();
      }),
    ),
    h(
      'div',
      { class: 'linked' },
      nodes(
        solid,
        sort,
        switchRow({
          key: 'layer-visible',
          label: 'Shown in the game',
          checked: l.visible !== false,
          onChange: (on) => patch({ visible: on ? null : false }),
        }),
      ),
    ),
    menu({
      key: 'layer-scene',
      label: 'Layer of the scene',
      options: [
        { value: '', label: 'The one given to loadTilemap' },
        ...[...new Set([...(store.state?.sceneLayers ?? []), ...(l.layer ? [l.layer] : [])])].map(
          (n) => ({ value: n, label: n }),
        ),
      ],
      value: l.layer ?? '',
      onChange: (value) => patch({ layer: value || null }),
    }),
    h(
      'div',
      { class: 'pair' },
      num(
        'opacity',
        'Opacity',
        l.opacity,
        (n) => {
          if (n !== undefined && (n < 0 || n > 1)) {
            toast('Opacity goes from 0 to 1.', true);
            return page.panels();
          }
          patch({ opacity: n === undefined || n === 1 ? null : n });
        },
        { step: 0.1, placeholder: '1' },
      ),
      tiles &&
        num('layer-x', 'Offset X', l.offsetX, (n) => patch({ offsetX: n || null }), {
          placeholder: '0',
        }),
      tiles &&
        num('layer-y', 'Offset Y', l.offsetY, (n) => patch({ offsetY: n || null }), {
          placeholder: '0',
        }),
    ),
    ...propertyFields({
      key: 'layer-prop',
      properties: l.properties,
      onChange: (properties) => patch({ properties }),
    }),
  );
}

/** Sides of the map cells are added to or cut from. */
let keepSide = 'top-left';

function buildMap(): void {
  const m = store.map;
  if (!m) return;
  const patch = (next: Extract<Parameters<typeof change>[0], { op: 'map' }>['patch']) => {
    const before = [map.grid.width, map.grid.height].join();
    change({ op: 'map', patch: next });
    if (!touched && [map.grid.width, map.grid.height].join() !== before) fit();
  };
  const { grid } = map;
  const resize = (columns: number, rows: number) => {
    const [dc, dr] = [columns - m.columns, rows - m.rows];
    const [y, x] = keepSide === 'center' ? ['middle', 'middle'] : keepSide.split('-');
    const place = (side: string | undefined, by: number, end: string) =>
      side === end ? by : side === 'middle' ? Math.floor(by / 2) : 0;
    if (
      change({
        op: 'resize',
        columns,
        rows,
        left: place(x, dc, 'right'),
        top: place(y, dr, 'bottom'),
      })
    )
      fit();
  };
  const cells = (n: number | undefined, use: (n: number) => void) => {
    if (n && Number.isInteger(n) && n > 0) use(n);
    else page.panels();
  };
  const cell = (n: number | undefined, key: 'cellWidth' | 'cellHeight') =>
    n && n > 0 ? patch({ [key]: n }) : page.panels();
  keepFocus(mapCard, () =>
    mapCard.replaceChildren(
      head('map', 'Map'),
      h(
        'div',
        { class: 'stack stack--tight' },
        menu({
          key: 'projection',
          label: 'Cells',
          options: [
            { value: 'orthogonal', label: 'Orthogonal' },
            { value: 'isometric', label: 'Isometric' },
            { value: 'staggered', label: 'Staggered' },
          ],
          value: grid.projection,
          onChange: (value) => patch({ projection: value as typeof grid.projection }),
        }),
        fold(
          'map-size',
          `Size: ${m.columns} × ${m.rows} cells`,
          h(
            'div',
            { class: 'stack stack--tight' },
            h(
              'div',
              { class: 'pair' },
              num('columns', 'Columns', m.columns, (n) => cells(n, (c) => resize(c, m.rows)), {
                min: 1,
              }),
              num('rows', 'Rows', m.rows, (n) => cells(n, (r) => resize(m.columns, r)), { min: 1 }),
              num('cell-w', 'Cell width', grid.cellWidth, (n) => cell(n, 'cellWidth'), { min: 1 }),
              num('cell-h', 'Cell height', grid.cellHeight, (n) => cell(n, 'cellHeight'), {
                min: 1,
              }),
            ),
            menu({
              key: 'keep',
              label: 'When the size changes, keep',
              options: [
                { value: 'top-left', label: 'The top left corner' },
                { value: 'top-right', label: 'The top right corner' },
                { value: 'bottom-left', label: 'The bottom left corner' },
                { value: 'bottom-right', label: 'The bottom right corner' },
                { value: 'center', label: 'The center' },
              ],
              value: keepSide,
              onChange: (value) => {
                keepSide = value;
                buildMap();
              },
            }),
            grid.projection === 'staggered' &&
              h(
                'div',
                { class: 'pair' },
                menu({
                  key: 'stagger-axis',
                  label: 'Shifted',
                  options: [
                    { value: 'y', label: 'Rows' },
                    { value: 'x', label: 'Columns' },
                  ],
                  value: m.staggerAxis ?? 'y',
                  onChange: (value) => patch({ staggerAxis: value as 'x' | 'y' }),
                }),
                menu({
                  key: 'stagger-index',
                  label: 'Which',
                  options: [
                    { value: 'odd', label: 'Odd' },
                    { value: 'even', label: 'Even' },
                  ],
                  value: m.staggerIndex ?? 'odd',
                  onChange: (value) => patch({ staggerIndex: value as 'odd' | 'even' }),
                }),
              ),
          ),
        ),
        !single() &&
          fold(
            'map-properties',
            'Properties',
            h(
              'div',
              { class: 'stack stack--tight' },
              propertyFields({
                key: 'map-prop',
                properties: m.properties,
                onChange: (properties) => patch({ properties }),
              }),
            ),
          ),
        fold(
          'keys',
          'Keys',
          h(
            'dl',
            { class: 'keys' },
            KEYS.flatMap(([k, d]) => [h('dt', {}, k), h('dd', {}, d)]),
          ),
        ),
      ),
    ),
  );
}

const KEYS = [
  ['Arrows, Enter', 'Move the cell cursor, use the tool'],
  ['Shift+arrows', 'Paint along the way; Enter ends'],
  ['B E G R L I', 'Brush, erase, fill, rectangle, line, pick'],
  ['H', 'Raise, lower or level the ground'],
  ['X Y Z', 'Flip and turn the brush'],
  ['V O', 'Select objects, place one'],
  ['Page up, down', 'Next layer, layer below'],
  ['0 1 + -', 'Fit, 100 %, zoom'],
  ['Space, middle drag', 'Pan'],
  ['Alt', 'Erase · objects: no snap'],
  ['Double-click a side', 'Add a corner; Alt+click removes one'],
  ['Esc', 'Cancel, deselect'],
];

// ——— States ———

page.panels = () => {
  if (!store.state) return;
  buildToolbar();
  if (!store.map) return;
  buildGround();
  buildLayers();
  buildMap();
  if (layer()?.type === 'objects') buildObjects(side);
  else buildTiles(side);
  about.textContent = `${map.grid.columns} × ${map.grid.rows} cells · ${layers().length} ${layers().length > 1 ? 'layers' : 'layer'}`;
  statusText();
};

function update(next: TilemapEditorState): void {
  const first = !store.state;
  store.state = next;
  if (next.map || next.error) {
    cancel();
    store.map = next.map;
    store.rev = next.rev;
  }
  file.textContent = next.file;
  title.textContent = next.file.split('/').at(-1)!.replace('.tilemap.json', '');
  errorBox.hidden = !next.error;
  layout.hidden = !!next.error;
  errorBox.replaceChildren(
    ...(next.error
      ? [
          h('p', {}, icon('error'), h('span', {}, `The map cannot be read. ${next.error}`)),
          button('Open as JSON', () => send('openText'), { icon: 'data_object' }),
        ]
      : []),
  );
  if (store.map) {
    map.show(store.map);
    settle();
    // A view kept from before the tab was hidden stays; else the whole map is shown.
    if (first && ui.view) touched = true;
    else if (next.map && !touched) fit();
  }
  page.panels();
  page.redraw();
}

connect<TilemapEditorState>(update);
