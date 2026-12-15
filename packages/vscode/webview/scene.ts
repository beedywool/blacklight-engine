// Visual scene editor: the scene's world on a canvas you pan and zoom, objects you select, move,
// scale and rotate with handles, a hierarchy by layer and a typed inspector. Placement is saved in
// `<scene>.layout.json`; the scene spawns it with `this.load(layout)`. With a dev server, a frame
// runs the scene paused: the world and the objects are drawn as the game draws them.
//
// The page is built once. A new state redraws the canvas and rebuilds the side panels; the canvas
// element itself stays, so it keeps the keyboard focus (arrow nudges, Delete) across edits.
import type { DrawnObject, SceneEditorState } from '../src/editors/scene';
import type { LayoutEdit, Placement } from '../src/core/layout';
import {
  button,
  connect,
  group,
  h,
  icon,
  iconButton,
  keepFocus,
  levels,
  loader,
  memory,
  numberInput,
  pageTitle,
  role,
  select as menu,
  send,
  tip,
  type IconName,
} from './common';
import {
  aabb,
  angleTo,
  corners,
  fitView,
  gridStep,
  handles,
  hits,
  intersects,
  localToWorld,
  rectFrom,
  scaleFromHandle,
  scaleOf,
  scaleValue,
  snap,
  toScreen,
  toWorld,
  zoomAt,
  type HandleName,
  type Point,
  type Rect,
  type View,
} from './scene-geometry';

const ui = memory({
  selected: [] as number[],
  tool: '',
  snap: 8,
  grid: true,
  view: undefined as View | undefined,
  hidden: [] as string[],
  locked: [] as string[],
  showGame: true,
});

let state: SceneEditorState | undefined;
/** Placements shown while dragging, before the edit is sent. */
let preview: Map<number, Placement> | undefined;
let marquee: { from: Point; to: Point; add: boolean } | undefined;
let hover: Point | undefined;
let spaceDown = false;
let clipboard: Placement[] = [];

type Drag =
  | { kind: 'move'; start: Point; origin: Map<number, Placement>; moved: boolean }
  | { kind: 'scale'; index: number; handle: Exclude<HandleName, 'rotate'>; origin: Placement }
  | { kind: 'rotate'; index: number; origin: Placement }
  | { kind: 'pan'; start: Point; view: View }
  | { kind: 'marquee' };
let drag: Drag | undefined;

const nodes = (...items: (Node | null)[]): Node[] => items.filter((n): n is Node => n !== null);
// Pictures by URL (sprites, and the game's data URLs). Each redraws the canvas once decoded; a
// data URL can be complete before a load listener is added, so decode() is awaited instead.
const pictures = new Map<string, HTMLImageElement>();
function image(url: string, onReady?: () => void): HTMLImageElement {
  let img = pictures.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    pictures.set(url, img);
    void img.decode().then(
      () => onReady?.(),
      () => undefined,
    );
  }
  return img;
}
/** Forgets pictures the state no longer uses (the game's pictures change with every edit). */
function forgetPictures(keep: Set<string>): void {
  for (const url of pictures.keys())
    if (url.startsWith('data:') && !keep.has(url)) pictures.delete(url);
}

const objects = (): Placement[] => state?.layout?.objects ?? [];
const placement = (i: number): Placement | undefined => preview?.get(i) ?? objects()[i];
const edits = (list: LayoutEdit[]) => list.length && send('edits', { edits: list });

/** Theme roles for the canvas, read once from the stylesheet. */
let paint: Record<
  'stage' | 'world' | 'line' | 'design' | 'text' | 'fill' | 'mark' | 'onMark',
  string
>;
function colors(): typeof paint {
  paint ??= {
    stage: role('scc'),
    world: role('surface'),
    line: role('outline-v'),
    design: role('outline'),
    text: role('on-surface'),
    fill: role('secc'),
    mark: role('primary'),
    onMark: role('on-primary'),
  };
  return paint;
}
const FONT = "'Google Sans Flex', system-ui, sans-serif";

// ——— What each object looks like ———

function defaultLayer(): string {
  const layers = state?.layers ?? [];
  return layers.includes('main') ? 'main' : (layers[0] ?? 'main');
}

const layerOf = (p: Placement) => p.layer ?? defaultLayer();

/** The game's picture of a layout object: by index when the type matches, else any of its type. */
function drawn(index: number, type: string): DrawnObject | undefined {
  const live = state?.live.objects ?? [];
  const exact = live.find((o) => o.index === index);
  if (exact?.type === type) return exact;
  return live.find((o) => o.type === type && o.image) ?? live.find((o) => o.type === type);
}

interface Look {
  bounds: Rect;
  draw?: (ctx: CanvasRenderingContext2D) => boolean;
}

/** Box and picture of an object: the game's, else its sprite, else a labelled box. */
function look(index: number, p: Placement): Look {
  const live = drawn(index, p.type);
  if (live && live.bounds.width > 0 && live.bounds.height > 0) {
    const img = live.image ? image(live.image, redraw) : undefined;
    return {
      bounds: live.bounds,
      draw: (ctx) => {
        if (!img?.complete || !img.naturalWidth) return false;
        const b = live.bounds;
        ctx.drawImage(img, b.x, b.y, b.width, b.height);
        return true;
      },
    };
  }
  const entry = state?.palette.find((e) => e.name === p.type);
  const img = entry?.imageUrl ? image(entry.imageUrl, redraw) : undefined;
  const size = entry?.frame ??
    (img?.naturalWidth ? { width: img.naturalWidth, height: img.naturalHeight } : undefined) ?? {
      width: 64,
      height: 64,
    };
  const bounds = { x: -size.width / 2, y: -size.height / 2, ...size };
  return {
    bounds,
    draw: (ctx) => {
      if (!img?.complete || !img.naturalWidth) return false;
      const f = entry!.frame ?? { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight };
      ctx.drawImage(
        img,
        f.x,
        f.y,
        f.width,
        f.height,
        bounds.x,
        bounds.y,
        bounds.width,
        bounds.height,
      );
      return true;
    },
  };
}

function worldBox(index: number, p: Placement): Rect {
  return aabb(corners(p, look(index, p).bounds));
}

// ——— Page ———

const app = document.getElementById('app')!;
const title = h('h1', {});
const file = h('span', { class: 'muted ellipsis' });
const errorBox = h('section', { class: 'card scene-error', role: 'alert', hidden: true });
const toolbar = h('div', { class: 'toolbar' });
const status = h('div', { class: 'scene-status' });
const canvas = h('canvas', {
  class: 'scene-canvas',
  tabindex: 0,
  'aria-label': 'Scene: arrows move the selection, Delete removes it',
});
const empty = h('div', { class: 'scene-empty', hidden: true });
const frameBox = h('div', { class: 'scene-game', hidden: true });
const stage = h('div', { class: 'scene-stage' }, canvas, empty, frameBox);
const palette = h('section', { class: 'card scene-palette' });
const hierarchy = h('section', { class: 'card scene-tree' });
const inspector = h('section', { class: 'card scene-inspector' });
const footer = h('div', { class: 'muted scene-footer' });
let frame: HTMLIFrameElement | undefined;

app.replaceChildren(
  pageTitle(title, file),
  errorBox,
  toolbar,
  h(
    'div',
    { class: 'scene-layout' },
    h('div', { class: 'scene-left' }, palette, hierarchy),
    h('div', { class: 'scene-center' }, stage, footer),
    inspector,
  ),
);

// ——— Drawing ———

let size = { width: 0, height: 0 };
let queued = false;

function redraw(): void {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    draw();
  });
}

function view(): View {
  if (!ui.view) ui.view = fitView(sceneRect(), size.width || 800, size.height || 450);
  return ui.view;
}

/** The world plus every object outside it. */
function sceneRect(): Rect {
  const world = state?.world ?? { width: 1920, height: 1080 };
  const boxes = objects().map((p, i) => worldBox(i, p));
  const all = [{ x: 0, y: 0, ...world }, ...boxes];
  return aabb(all.flatMap((r) => [r, { x: r.x + r.width, y: r.y + r.height }]));
}

function draw(): void {
  if (!state || size.width === 0) return;
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(size.width * dpr)) canvas.width = Math.round(size.width * dpr);
  if (canvas.height !== Math.round(size.height * dpr))
    canvas.height = Math.round(size.height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const v = view();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const c = colors();
  ctx.fillStyle = c.stage;
  ctx.fillRect(0, 0, size.width, size.height);
  // World coordinates from here.
  ctx.save();
  ctx.scale(v.zoom, v.zoom);
  ctx.translate(-v.x, -v.y);
  ctx.imageSmoothingEnabled = v.zoom < 1;
  const world = state.world;
  ctx.fillStyle = c.world;
  ctx.fillRect(0, 0, world.width, world.height);
  const backdrop = state.live.image ? image(state.live.image, redraw) : undefined;
  if (backdrop?.complete && backdrop.naturalWidth)
    ctx.drawImage(backdrop, 0, 0, world.width, world.height);
  if (ui.grid) drawGrid(ctx, v);
  ctx.lineWidth = 1 / v.zoom;
  ctx.strokeStyle = c.line;
  ctx.strokeRect(0, 0, world.width, world.height);
  ctx.setLineDash([6 / v.zoom, 4 / v.zoom]);
  ctx.strokeStyle = c.design;
  ctx.strokeRect(0, 0, state.resolution.width, state.resolution.height);
  ctx.setLineDash([]);

  const layers = state.layers;
  const order = objects()
    .map((_, i) => i)
    .filter((i) => !ui.hidden.includes(layerOf(placement(i)!)))
    .sort(
      (a, b) =>
        layers.indexOf(layerOf(placement(a)!)) - layers.indexOf(layerOf(placement(b)!)) || a - b,
    );
  for (const i of order) drawObject(ctx, i, placement(i)!, v);
  if (ui.tool && hover) {
    ctx.globalAlpha = 0.5;
    drawObject(ctx, -1, { type: ui.tool, x: snap(hover.x, ui.snap), y: snap(hover.y, ui.snap) }, v);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  drawSelection(ctx, v);
  if (marquee) {
    const a = toScreen(v, marquee.from);
    const b = toScreen(v, marquee.to);
    const r = rectFrom(a, b);
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = c.text;
    ctx.fillRect(r.x, r.y, r.width, r.height);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = c.mark;
    ctx.lineWidth = 1;
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.width, r.height);
  }
}

function drawGrid(ctx: CanvasRenderingContext2D, v: View): void {
  const step = gridStep(ui.snap > 1 ? ui.snap : 16, v.zoom, 10);
  const x0 = Math.floor(v.x / step) * step;
  const y0 = Math.floor(v.y / step) * step;
  const x1 = v.x + size.width / v.zoom;
  const y1 = v.y + size.height / v.zoom;
  ctx.lineWidth = 1 / v.zoom;
  ctx.beginPath();
  for (let x = x0; x <= x1; x += step) {
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y1);
  }
  for (let y = y0; y <= y1; y += step) {
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
  }
  ctx.save();
  ctx.globalAlpha = 0.06;
  ctx.strokeStyle = colors().text;
  ctx.stroke();
  ctx.restore();
}

function drawObject(ctx: CanvasRenderingContext2D, index: number, p: Placement, v: View): void {
  const { bounds, draw: picture } = look(index, p);
  const s = scaleOf(p);
  const c = colors();
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(((p.angle ?? 0) * Math.PI) / 180);
  ctx.scale(s.x, s.y);
  if (!picture?.(ctx)) {
    // Nothing to draw yet (no sprite, no dev server): a labelled box.
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * 0.6;
    ctx.fillStyle = c.fill;
    ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = c.design;
    ctx.lineWidth = 1 / v.zoom / Math.max(Math.abs(s.x), 0.01);
    ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
    const font = 12 / v.zoom / Math.max(Math.abs(s.x), 0.01);
    if (font < bounds.height) {
      ctx.fillStyle = c.text;
      ctx.font = `600 ${font}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.type, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, bounds.width);
    }
  }
  ctx.restore();
  // Origin cross.
  const r = 4 / v.zoom;
  ctx.save();
  ctx.globalAlpha *= 0.5;
  ctx.strokeStyle = c.text;
  ctx.lineWidth = 1 / v.zoom;
  ctx.beginPath();
  ctx.moveTo(p.x - r, p.y);
  ctx.lineTo(p.x + r, p.y);
  ctx.moveTo(p.x, p.y - r);
  ctx.lineTo(p.x, p.y + r);
  ctx.stroke();
  ctx.restore();
}

const HANDLE = 8;
const LIFT = 28;

function drawSelection(ctx: CanvasRenderingContext2D, v: View): void {
  const c = colors();
  const selected = ui.selected.filter((i) => placement(i));
  for (const i of selected) {
    const p = placement(i)!;
    const points = corners(p, look(i, p).bounds).map((c) => toScreen(v, c));
    ctx.strokeStyle = c.mark;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    points.forEach((c, k) => (k ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y)));
    ctx.closePath();
    ctx.stroke();
  }
  if (selected.length !== 1) return;
  const i = selected[0]!;
  const p = placement(i)!;
  for (const [name, point] of Object.entries(screenHandles(i, p, v))) {
    ctx.fillStyle = name === 'rotate' ? c.onMark : c.mark;
    ctx.strokeStyle = name === 'rotate' ? c.mark : c.onMark;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (name === 'rotate') ctx.arc(point.x, point.y, HANDLE / 2 + 1, 0, Math.PI * 2);
    else ctx.rect(point.x - HANDLE / 2, point.y - HANDLE / 2, HANDLE, HANDLE);
    ctx.fill();
    ctx.stroke();
  }
}

/** Handle positions on screen; the rotate handle floats `LIFT` screen px above the box. */
/**
 * The box the handles sit on: the object's box, grown around its center to at least 32 screen px
 * per side, so a small object keeps its body free for moving.
 */
function handleBounds(i: number, p: Placement, v: View): Rect {
  const b = look(i, p).bounds;
  const s = scaleOf(p);
  const min = 32 / v.zoom;
  const w = Math.max(b.width, min / Math.max(Math.abs(s.x), 0.01));
  const hgt = Math.max(b.height, min / Math.max(Math.abs(s.y), 0.01));
  return { x: b.x + b.width / 2 - w / 2, y: b.y + b.height / 2 - hgt / 2, width: w, height: hgt };
}

function screenHandles(i: number, p: Placement, v: View): Record<HandleName, Point> {
  const bounds = handleBounds(i, p, v);
  const s = scaleOf(p);
  const lift = LIFT / v.zoom / Math.max(Math.abs(s.y), 0.01);
  const local = handles(bounds, lift);
  const out = {} as Record<HandleName, Point>;
  for (const [name, point] of Object.entries(local))
    out[name as HandleName] = toScreen(v, localToWorld(p, point));
  return out;
}

// ——— Pointer ———

function pointer(event: MouseEvent): Point {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function selectable(i: number): boolean {
  const p = objects()[i];
  if (!p) return false;
  const layer = layerOf(p);
  return !ui.hidden.includes(layer) && !ui.locked.includes(layer);
}

/** Topmost selectable object under a world point. */
function objectAt(world: Point, v: View): number {
  const layers = state?.layers ?? [];
  const order = objects()
    .map((_, i) => i)
    .filter(selectable)
    .sort(
      (a, b) =>
        layers.indexOf(layerOf(objects()[b]!)) - layers.indexOf(layerOf(objects()[a]!)) || b - a,
    );
  return (
    order.find((i) => hits(objects()[i]!, look(i, objects()[i]!).bounds, world, 3 / v.zoom)) ?? -1
  );
}

function handleAt(screen: Point, v: View): HandleName | undefined {
  if (ui.selected.length !== 1) return undefined;
  const i = ui.selected[0]!;
  const p = objects()[i];
  if (!p || !selectable(i)) return undefined;
  const all = screenHandles(i, p, v);
  return (Object.keys(all) as HandleName[]).find(
    (name) => Math.hypot(all[name].x - screen.x, all[name].y - screen.y) <= HANDLE,
  );
}

function select(indices: number[]): void {
  ui.selected = [...new Set(indices)].sort((a, b) => a - b);
  panels();
  redraw();
}

canvas.addEventListener('pointerdown', (event) => {
  if (!state?.layout) return;
  canvas.focus();
  canvas.setPointerCapture(event.pointerId);
  const v = view();
  const screen = pointer(event);
  const world = toWorld(v, screen);
  if (event.button === 1 || event.button === 2 || spaceDown) {
    drag = { kind: 'pan', start: screen, view: { ...v } };
    return;
  }
  if (event.button !== 0) return;
  if (ui.tool) {
    const at = { type: ui.tool, x: snap(world.x, ui.snap), y: snap(world.y, ui.snap) };
    edits([{ op: 'add', placement: at }]);
    ui.selected = [objects().length];
    if (!event.shiftKey) ui.tool = '';
    panels();
    return;
  }
  const handle = handleAt(screen, v);
  if (handle) {
    const index = ui.selected[0]!;
    const origin = { ...objects()[index]! };
    drag =
      handle === 'rotate'
        ? { kind: 'rotate', index, origin }
        : { kind: 'scale', index, handle, origin };
    return;
  }
  const hit = objectAt(world, v);
  if (hit >= 0) {
    const toggle = event.shiftKey || event.ctrlKey || event.metaKey;
    if (toggle) {
      select(
        ui.selected.includes(hit) ? ui.selected.filter((i) => i !== hit) : [...ui.selected, hit],
      );
      if (!ui.selected.includes(hit)) return;
    } else if (!ui.selected.includes(hit)) select([hit]);
    const origin = new Map(ui.selected.filter(selectable).map((i) => [i, { ...objects()[i]! }]));
    drag = { kind: 'move', start: world, origin, moved: false };
    return;
  }
  marquee = { from: world, to: world, add: event.shiftKey || event.ctrlKey || event.metaKey };
  drag = { kind: 'marquee' };
});

canvas.addEventListener('pointermove', (event) => {
  const v = view();
  const screen = pointer(event);
  const world = toWorld(v, screen);
  hover = world;
  status.textContent = `${Math.round(world.x)}, ${Math.round(world.y)}`;
  if (!drag) {
    canvas.style.cursor = spaceDown
      ? 'grab'
      : ui.tool
        ? 'copy'
        : handleAt(screen, v)
          ? 'crosshair'
          : objectAt(world, v) >= 0
            ? 'move'
            : 'default';
    if (ui.tool) redraw();
    return;
  }
  switch (drag.kind) {
    case 'pan':
      touched = true;
      ui.view = {
        ...drag.view,
        x: drag.view.x - (screen.x - drag.start.x) / v.zoom,
        y: drag.view.y - (screen.y - drag.start.y) / v.zoom,
      };
      canvas.style.cursor = 'grabbing';
      break;
    case 'move': {
      const dx = world.x - drag.start.x;
      const dy = world.y - drag.start.y;
      if (!drag.moved && Math.hypot(dx * v.zoom, dy * v.zoom) < 3) return;
      drag.moved = true;
      preview = new Map();
      for (const [i, p] of drag.origin)
        preview.set(i, {
          ...p,
          x: snap(p.x + dx, event.altKey ? 1 : ui.snap),
          y: snap(p.y + dy, event.altKey ? 1 : ui.snap),
        });
      break;
    }
    case 'scale': {
      const bounds = handleBounds(drag.index, drag.origin, v);
      let s = scaleFromHandle(drag.origin, bounds, drag.handle, world);
      if (event.shiftKey) {
        // Shift: steps of 0.25.
        s = { x: Math.round(s.x * 4) / 4 || 0.25, y: Math.round(s.y * 4) / 4 || 0.25 };
      }
      preview = new Map([[drag.index, { ...drag.origin, scale: scaleValue(s.x, s.y) }]]);
      break;
    }
    case 'rotate': {
      const angle = angleTo(drag.origin, world, event.shiftKey ? 15 : 0);
      preview = new Map([[drag.index, { ...drag.origin, angle }]]);
      break;
    }
    case 'marquee':
      if (marquee) marquee.to = world;
      break;
  }
  redraw();
});

function endDrag(): void {
  const current = drag;
  drag = undefined;
  if (current?.kind === 'move' && current.moved && preview) {
    edits([...preview].map(([index, p]) => ({ op: 'move', index, x: p.x, y: p.y })));
  } else if ((current?.kind === 'scale' || current?.kind === 'rotate') && preview) {
    const p = preview.get(current.index)!;
    const patch: Partial<Placement> =
      current.kind === 'scale' ? { scale: p.scale ?? 1 } : { angle: p.angle ?? 0 };
    edits([{ op: 'update', index: current.index, patch }]);
  } else if (current?.kind === 'marquee' && marquee) {
    const box = rectFrom(marquee.from, marquee.to);
    const inside = objects()
      .map((p, i) => i)
      .filter((i) => selectable(i) && intersects(box, worldBox(i, objects()[i]!)));
    const dragged = box.width * view().zoom > 3 || box.height * view().zoom > 3;
    select(marquee.add ? [...ui.selected, ...inside] : dragged ? inside : []);
    marquee = undefined;
  }
  // The preview stays until the extension's new state arrives, so the object does not jump back.
  if (current?.kind === 'pan' || current?.kind === 'marquee') preview = undefined;
  redraw();
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('pointerleave', () => {
  hover = undefined;
  if (ui.tool) redraw();
});
canvas.addEventListener('contextmenu', (event) => event.preventDefault());
canvas.addEventListener('dblclick', (event) => {
  const hit = objectAt(toWorld(view(), pointer(event)), view());
  if (hit >= 0) send('openObject', { type: objects()[hit]!.type });
});

canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    const v = view();
    if (event.ctrlKey || event.metaKey || !event.shiftKey) {
      // Wheel and pinch zoom around the pointer; Shift+wheel pans.
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
      touched = true;
      ui.view = zoomAt(v, pointer(event), factor);
    } else {
      touched = true;
      ui.view = { ...v, x: v.x + event.deltaY / v.zoom, y: v.y };
    }
    toolbarZoom();
    redraw();
  },
  { passive: false },
);

// ——— Keyboard ———

function nudge(dx: number, dy: number): void {
  edits(
    ui.selected.filter(selectable).map((index) => ({
      op: 'move',
      index,
      x: objects()[index]!.x + dx,
      y: objects()[index]!.y + dy,
    })),
  );
}

/** Moves an object one step in the list: the spawn and draw order within its layer. */
function reorder(index: number, step: number): void {
  const to = index + step;
  if (to < 0 || to >= objects().length) return;
  edits([{ op: 'order', index, to }]);
  ui.selected = [to];
}

function removeSelected(): void {
  const indices = ui.selected.filter(selectable).sort((a, b) => b - a);
  edits(indices.map((index) => ({ op: 'remove', index })));
  select([]);
}

/** Copies of the selection appended to the layout, offset by `offset`, and selected. */
function duplicate(list: Placement[], offset: number): void {
  const start = objects().length;
  edits(list.map((p) => ({ op: 'add', placement: { ...p, x: p.x + offset, y: p.y + offset } })));
  select(list.map((_, k) => start + k));
}

canvas.addEventListener('keydown', (event) => {
  const mod = event.ctrlKey || event.metaKey;
  const step = (event.shiftKey ? 10 : 1) * Math.max(1, ui.snap);
  const key = event.key;
  let handled = true;
  if (key === 'ArrowLeft') nudge(-step, 0);
  else if (key === 'ArrowRight') nudge(step, 0);
  else if (key === 'ArrowUp') nudge(0, -step);
  else if (key === 'ArrowDown') nudge(0, step);
  else if (key === 'Delete' || key === 'Backspace') removeSelected();
  else if (key === 'Escape') {
    ui.tool = '';
    select([]);
  } else if (mod && key.toLowerCase() === 'a')
    select(
      objects()
        .map((_, i) => i)
        .filter(selectable),
    );
  else if (mod && key.toLowerCase() === 'd')
    duplicate(
      ui.selected.map((i) => objects()[i]!),
      Math.max(16, ui.snap * 2),
    );
  else if (mod && key.toLowerCase() === 'c')
    clipboard = ui.selected.map((i) => ({ ...objects()[i]! }));
  else if (mod && key.toLowerCase() === 'v') duplicate(clipboard, Math.max(16, ui.snap * 2));
  else if (!mod && key.toLowerCase() === 'f') frameSelection();
  else if (!mod && key === '0') fit();
  else if (!mod && key === '1') setZoom(1);
  else if (key === ' ') {
    spaceDown = true;
    canvas.style.cursor = 'grab';
  } else handled = false;
  if (handled) event.preventDefault();
});
canvas.addEventListener('keyup', (event) => {
  if (event.key === ' ') {
    spaceDown = false;
    canvas.style.cursor = 'default';
  }
});

// ——— View commands ———

/** Whether the user moved the view; until then it follows the panel's size. */
let touched = false;

function fit(user = true): void {
  if (user) touched = false;
  ui.view = fitView(sceneRect(), size.width, size.height);
  toolbarZoom();
  redraw();
}

function frameSelection(): void {
  const boxes = ui.selected.filter((i) => objects()[i]).map((i) => worldBox(i, objects()[i]!));
  if (!boxes.length) return fit();
  const r = aabb(boxes.flatMap((b) => [b, { x: b.x + b.width, y: b.y + b.height }]));
  const pad = Math.max(r.width, r.height, 64) * 0.5;
  touched = true;
  ui.view = fitView(
    { x: r.x - pad, y: r.y - pad, width: r.width + pad * 2, height: r.height + pad * 2 },
    size.width,
    size.height,
  );
  toolbarZoom();
  redraw();
}

function setZoom(zoom: number): void {
  const v = view();
  touched = true;
  ui.view = zoomAt(v, { x: size.width / 2, y: size.height / 2 }, zoom / v.zoom);
  toolbarZoom();
  redraw();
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
  if ((first || !touched) && state) fit(false);
  redraw();
}).observe(stage);

// ——— Toolbar ———

const zoomLabel = h('span', { class: 'toolbar__value', 'aria-live': 'polite' });
function toolbarZoom(): void {
  zoomLabel.textContent = `${Math.round(view().zoom * 100)} %`;
}

/** Where the editor's pictures come from: the running game, or the sprites alone. */
function liveChip(live: SceneEditorState['live']): HTMLElement {
  const chip = (name: IconName | null, text: string, hint?: string, tone = '') => {
    const element = h(
      'span',
      { class: `chip${tone ? ` ${tone}` : ''}`, tabindex: hint ? 0 : undefined },
      name ? icon(name) : loader(),
      text,
    );
    return hint ? tip(element, hint) : element;
  };
  if (live.status === 'ready')
    return chip(
      'check_circle',
      'Drawn by the game',
      'The world and the objects are drawn by the running game.',
      'tone-ok',
    );
  if (live.status === 'loading' || live.status === 'starting')
    return chip(
      null,
      live.status === 'starting' ? 'Starting the dev server…' : 'Loading the scene…',
    );
  if (live.status === 'error')
    return chip('warning', 'Game view failed', live.error ?? undefined, 'tone-warn');
  return chip(
    'link_off',
    'Sprites only',
    'Start the dev server to see the scene as the game draws it and edit the running game live.',
    'chip-outline',
  );
}

function buildToolbar(): void {
  if (!state) return;
  const live = state.live;
  keepFocus(toolbar, () =>
    toolbar.replaceChildren(
      ...nodes(
        group(
          'History',
          iconButton('undo', 'Undo (Ctrl+Z)', () => send('undo')),
          iconButton('redo', 'Redo (Ctrl+Shift+Z)', () => send('redo')),
        ),
        group(
          'View',
          iconButton('zoom_out', 'Zoom out', () => setZoom(view().zoom / 1.25)),
          iconButton('zoom_in', 'Zoom in', () => setZoom(view().zoom * 1.25)),
          iconButton('fit_screen', 'Fit the scene (0)', () => fit()),
          iconButton('center_focus_strong', 'Frame the selection (F)', frameSelection),
        ),
        zoomLabel,
        iconButton(
          'grid_on',
          ui.grid ? 'Hide the grid' : 'Show the grid',
          () => {
            ui.grid = !ui.grid;
            buildToolbar();
            redraw();
          },
          { pressed: ui.grid },
        ),
        menu({
          key: 'snap',
          label: 'Snap',
          tip: 'Snap positions to this grid (Alt while dragging: no snap)',
          compact: true,
          options: levels([1, 4, 8, 16, 32, 64], ui.snap, (n) =>
            n === 1 ? 'No snap' : `Snap ${n} px`,
          ),
          value: String(ui.snap),
          onChange: (value) => {
            ui.snap = Number(value);
            buildToolbar();
            redraw();
          },
        }),
        group(
          'Selection',
          iconButton(
            'content_copy',
            'Duplicate (Ctrl+D)',
            () =>
              duplicate(
                ui.selected.map((i) => objects()[i]!),
                Math.max(16, ui.snap * 2),
              ),
            { disabled: !ui.selected.length },
          ),
          iconButton('delete', 'Delete (Del)', removeSelected, { disabled: !ui.selected.length }),
        ),
        h('span', { class: 'grow' }),
        liveChip(live),
        live.status === 'missing'
          ? button('Start dev server', () => send('startDevServer'), {
              icon: 'play_arrow',
              style: 'tonal',
            })
          : null,
        group(
          'Game',
          iconButton('refresh', 'Draw the scene again', () => send('refresh')),
          live.url
            ? iconButton(
                ui.showGame ? 'visibility' : 'visibility_off',
                ui.showGame ? 'Hide the game view' : 'Show the game view',
                () => {
                  ui.showGame = !ui.showGame;
                  buildToolbar();
                  gameFrame();
                },
                { pressed: ui.showGame },
              )
            : null,
          state!.sceneFile
            ? iconButton('code', `Open ${state!.sceneFile}`, () => send('openSceneCode'))
            : null,
        ),
      ),
    ),
  );
  toolbarZoom();
}

/** The running game (a small view in the corner): the editor's pictures come from it. */
function gameFrame(): void {
  const url = state?.live.url;
  if (url && frame?.dataset.url !== url) {
    frame?.remove();
    // The frame's title is its accessible name; Chromium shows no tooltip for it.
    frame = h('iframe', { src: url, 'data-url': url, title: `Scene ${state!.scene} in the game` });
    frameBox.replaceChildren(frame, h('span', { class: 'scene-game__label' }, 'Game'));
  } else if (!url && frame) {
    frame.remove();
    frame = undefined;
  }
  if (frame) {
    const { width, height } = state!.resolution;
    const k = 200 / width;
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
    frame.style.transform = `scale(${k})`;
    frameBox.style.width = `${200}px`;
    frameBox.style.height = `${height * k}px`;
  }
  // Kept in the page when hidden (moved off-screen, not removed): a removed frame reloads the game.
  frameBox.hidden = !frame;
  frameBox.classList.toggle('scene-game--off', !ui.showGame);
}

// ——— Side panels ———

function panels(): void {
  if (!state) return;
  buildPalette();
  buildTree();
  buildInspector();
  buildToolbar();
}

/** A card's head: icon, title and actions. */
const head = (name: IconName, text: string, ...actions: (Node | null)[]) =>
  h('div', { class: 'card-head' }, icon(name), h('h2', {}, text), ...nodes(...actions));

function buildPalette(): void {
  const s = state!;
  palette.replaceChildren(
    ...nodes(
      head('category', 'Objects'),
      s.palette.length === 0
        ? h(
            'p',
            { class: 'muted small' },
            'No objects yet: create one with Blacklight: New Object.',
          )
        : h(
            'div',
            { class: 'linked' },
            s.palette.map((entry) =>
              tip(
                h(
                  'button',
                  {
                    type: 'button',
                    class: `item st scene-palette__item${ui.tool === entry.name ? ' selected' : ''}`,
                    'aria-pressed': String(ui.tool === entry.name),
                    onclick: () => {
                      ui.tool = ui.tool === entry.name ? '' : entry.name;
                      panels();
                      canvas.focus();
                    },
                  },
                  thumb(entry.name),
                  h('span', { class: 'grow ellipsis' }, entry.name),
                ),
                `Click, then click the scene to place ${entry.name} (Shift keeps placing)`,
              ),
            ),
          ),
      ui.tool
        ? h(
            'p',
            { class: 'muted small' },
            `Click the scene to place ${ui.tool} (Shift keeps placing, Esc stops).`,
          )
        : null,
    ),
  );
}

/** Palette thumbnail: the game's picture, else the sprite's first frame, else an icon. */
function thumb(type: string): HTMLElement {
  const box = h('span', { class: 'scene-thumb checker' });
  const live = state!.live.objects.find((o) => o.type === type && o.image);
  const entry = state!.palette.find((e) => e.name === type);
  const url = live?.image ?? entry?.imageUrl;
  if (!url) {
    box.append(icon('category', { size: 20 }));
    return box;
  }
  const c = h('canvas', { width: 32, height: 32 });
  box.append(c);
  const img = image(url, () => paint());
  const paint = () => {
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const f = live
      ? { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight }
      : (entry?.frame ?? { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight });
    const k = Math.min(32 / f.width, 32 / f.height);
    ctx.imageSmoothingEnabled = k < 1;
    ctx.drawImage(
      img,
      f.x,
      f.y,
      f.width,
      f.height,
      (32 - f.width * k) / 2,
      (32 - f.height * k) / 2,
      f.width * k,
      f.height * k,
    );
  };
  if (img.complete && img.naturalWidth) paint();
  return box;
}

function buildTree(): void {
  const s = state!;
  const byLayer = new Map<string, number[]>(s.layers.map((l) => [l, []]));
  objects().forEach((p, i) => {
    const layer = layerOf(p);
    if (!byLayer.has(layer)) byLayer.set(layer, []);
    byLayer.get(layer)!.push(i);
  });
  const toggle = (list: string[], layer: string) =>
    list.includes(layer) ? list.filter((l) => l !== layer) : [...list, layer];
  hierarchy.replaceChildren(
    ...nodes(
      head('layers', 'Hierarchy'),
      ...[...byLayer].reverse().map(([layer, indices]) => {
        const known = s.layers.includes(layer);
        return h(
          'div',
          { class: 'tree-layer' },
          h(
            'div',
            { class: 'tree-row tree-row--layer' },
            h('span', { class: 'grow' }, layer),
            !known &&
              tip(
                h('span', { class: 'ms', 'data-icon': 'warning', tabindex: 0, role: 'img' }),
                'Not in the static layers of the scene',
              ),
            h('span', { class: 'count' }, String(indices.length)),
            iconButton(
              ui.hidden.includes(layer) ? 'visibility_off' : 'visibility',
              ui.hidden.includes(layer) ? `Show ${layer}` : `Hide ${layer}`,
              () => {
                ui.hidden = toggle(ui.hidden, layer);
                select(ui.selected.filter(selectable));
              },
            ),
            iconButton(
              ui.locked.includes(layer) ? 'lock' : 'lock_open',
              ui.locked.includes(layer) ? `Unlock ${layer}` : `Lock ${layer}`,
              () => {
                ui.locked = toggle(ui.locked, layer);
                select(ui.selected.filter(selectable));
              },
            ),
          ),
          indices
            .slice()
            .reverse()
            .map((i) => {
              const p = objects()[i]!;
              return h(
                'div',
                {
                  class: `tree-row${ui.selected.includes(i) ? ' selected' : ''}${selectable(i) ? '' : ' tree-row--off'}`,
                  'data-index': i,
                  onclick: (event: MouseEvent) => {
                    if (!selectable(i)) return;
                    select(
                      event.shiftKey || event.ctrlKey || event.metaKey
                        ? ui.selected.includes(i)
                          ? ui.selected.filter((k) => k !== i)
                          : [...ui.selected, i]
                        : [i],
                    );
                    canvas.focus();
                  },
                  ondblclick: () => frameSelection(),
                },
                icon('category', { filled: ui.selected.includes(i) }),
                h(
                  'span',
                  { class: 'grow' },
                  p.type,
                  p.tags?.length ? h('span', { class: 'muted' }, ` #${p.tags.join(' #')}`) : null,
                ),
                h('span', { class: 'muted' }, `${Math.round(p.x)}, ${Math.round(p.y)}`),
              );
            }),
        );
      }),
      objects().length === 0 ? h('p', { class: 'muted small' }, 'Nothing placed yet.') : null,
    ),
  );
}

/** A number field that commits on change (Enter or leaving it); arrows step it. */
function num(
  key: string,
  label: string,
  value: number,
  commit: (n: number) => void,
  step = 1,
): HTMLElement {
  return h(
    'label',
    { class: 'tf' },
    h('span', { class: 'lbl' }, label),
    numberInput(key, value, (n) => n !== undefined && commit(n), { step }),
  );
}

/** A text field of the inspector. */
function text(key: string, label: string, input: HTMLInputElement): HTMLElement {
  input.dataset.key = key;
  return h('label', { class: 'tf' }, h('span', { class: 'lbl' }, label), input);
}

function typeOf(value: unknown): string {
  return Array.isArray(value) ? 'list' : value === null ? 'null' : typeof value;
}

/** A prop value as typed: JSON when it parses (numbers, booleans, lists), else a string. */
function parseValue(text: string, previous: unknown): unknown {
  if (typeof previous === 'string') return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function buildInspector(): void {
  const s = state!;
  const selected = ui.selected.filter((i) => objects()[i]);
  const update = (index: number, patch: Partial<Placement>) =>
    edits([{ op: 'update', index, patch }]);
  const actions = (...items: Node[]) => h('div', { class: 'actions' }, items);
  let body: (Node | null)[];
  if (!s.layout)
    body = [
      head('error', 'Layout'),
      h('p', { class: 'muted small' }, 'The layout file has an error: fix it to edit the scene.'),
    ];
  else if (selected.length === 0) {
    body = [
      head('movie', 'Scene'),
      h(
        'p',
        { class: 'small' },
        `World ${s.world.width} × ${s.world.height} · design ${s.resolution.width} × ${s.resolution.height}`,
      ),
      h(
        'p',
        { class: 'muted small' },
        `${objects().length} placed objects · layers ${s.layers.join(', ')}`,
      ),
      head('keyboard', 'Keys'),
      h(
        'dl',
        { class: 'keys' },
        ...[
          ['Click, Shift+click', 'Select, add to the selection'],
          ['Drag on empty space', 'Select an area'],
          ['Arrows (Shift ×10)', 'Move by the snap step'],
          ['Wheel', 'Zoom · Space or middle drag: pan'],
          ['Shift while rotating', 'Steps of 15°'],
          ['Ctrl+D · Ctrl+C/V · Del', 'Duplicate · copy, paste · delete'],
          ['F · 0 · 1', 'Frame selection · fit · 100 %'],
          ['Double-click', "Open the object's code"],
        ].flatMap(([k, d]) => [h('dt', {}, k), h('dd', {}, d)]),
      ),
    ];
  } else if (selected.length > 1) {
    const layers = new Set(selected.map((i) => layerOf(objects()[i]!)));
    body = [
      head('select_all', `${selected.length} objects`),
      menu({
        key: 'layer',
        label: 'Layer',
        placeholder: 'Mixed',
        options: s.layers.map((l) => ({ value: l, label: l })),
        value: layers.size === 1 ? [...layers][0]! : '',
        onChange: (layer) =>
          edits(
            selected.map((index) => ({
              op: 'update',
              index,
              patch: { layer: layer === defaultLayer() ? undefined : layer },
            })),
          ),
      }),
      actions(
        button(
          'Duplicate',
          () =>
            duplicate(
              selected.map((i) => objects()[i]!),
              Math.max(16, ui.snap * 2),
            ),
          { icon: 'content_copy' },
        ),
        button('Delete', removeSelected, { icon: 'delete', style: 'danger' }),
      ),
    ];
  } else {
    const index = selected[0]!;
    const p = objects()[index]!;
    const sc = scaleOf(p);
    const types = [...new Set([p.type, ...s.palette.map((e) => e.name)])];
    const props = Object.entries(p.props ?? {});
    const setProps = (next: Record<string, unknown>) => update(index, { props: next });
    body = [
      head('category', `${p.type} #${index}`),
      h(
        'div',
        { class: 'stack stack--tight' },
        menu({
          key: 'type',
          label: 'Type',
          options: types.map((t) => ({ value: t, label: t })),
          value: p.type,
          onChange: (type) => update(index, { type }),
        }),
        h(
          'div',
          { class: 'pair' },
          num('x', 'X', p.x, (x) => update(index, { x })),
          num('y', 'Y', p.y, (y) => update(index, { y })),
        ),
        h(
          'div',
          { class: 'pair' },
          num(
            'scale-x',
            'Scale X',
            sc.x,
            (x) => update(index, { scale: scaleValue(x, sc.y) }),
            0.1,
          ),
          num(
            'scale-y',
            'Scale Y',
            sc.y,
            (y) => update(index, { scale: scaleValue(sc.x, y) }),
            0.1,
          ),
        ),
        h(
          'div',
          { class: 'pair' },
          num('angle', 'Angle °', p.angle ?? 0, (angle) => update(index, { angle }), 1),
          menu({
            key: 'layer',
            label: 'Layer',
            options: [...new Set([...s.layers, layerOf(p)])].map((l) => ({ value: l, label: l })),
            value: layerOf(p),
            onChange: (layer) =>
              update(index, { layer: layer === defaultLayer() ? undefined : layer }),
          }),
        ),
        text(
          'tags',
          'Tags',
          h('input', {
            type: 'text',
            placeholder: 'door-1, enemy',
            autocomplete: 'off',
            value: (p.tags ?? []).join(', '),
            onchange: (e: Event) =>
              update(index, {
                tags: (e.target as HTMLInputElement).value
                  .split(',')
                  .map((t) => t.trim())
                  .filter(Boolean),
              }),
          }),
        ),
      ),
      head('tune', 'Props'),
      props.length === 0
        ? h('p', { class: 'muted small' }, 'Props are passed to the object when it spawns.')
        : null,
      ...props.map(([name, value]) =>
        h(
          'div',
          { class: 'prop-custom' },
          h(
            'label',
            { class: 'tf' },
            h(
              'span',
              { class: 'lbl' },
              tip(h('span', {}, name), name),
              h('span', { class: 'muted' }, ` · ${typeOf(value)}`),
            ),
            h('input', {
              type: 'text',
              autocomplete: 'off',
              'data-key': `prop:${name}`,
              value: typeof value === 'string' ? value : JSON.stringify(value),
              onchange: (e: Event) =>
                setProps({
                  ...p.props,
                  [name]: parseValue((e.target as HTMLInputElement).value, value),
                }),
            }),
          ),
          iconButton('close', `Remove ${name}`, () => {
            const next = { ...p.props };
            delete next[name];
            setProps(next);
          }),
        ),
      ),
      h(
        'form',
        {
          class: 'prop-custom',
          onsubmit: (e: Event) => {
            e.preventDefault();
            const form = e.target as HTMLFormElement;
            const name = (form.elements.namedItem('name') as HTMLInputElement).value.trim();
            const value = (form.elements.namedItem('value') as HTMLInputElement).value;
            if (!name) return;
            setProps({ ...p.props, [name]: parseValue(value, undefined) });
          },
        },
        h(
          'div',
          { class: 'pair' },
          text('new-prop', 'New prop', h('input', { name: 'name', placeholder: 'speed' })),
          text('new-value', 'Value', h('input', { name: 'value', placeholder: '5, true, "a"' })),
        ),
        h(
          'button',
          {
            class: 'icon-btn st',
            type: 'submit',
            'aria-label': 'Add the prop',
            tip: 'Add the prop',
          },
          icon('add'),
        ),
      ),
      actions(
        button('Open code', () => send('openObject', { type: p.type }), { icon: 'code' }),
        button('Duplicate', () => duplicate([p], Math.max(16, ui.snap * 2)), {
          icon: 'content_copy',
        }),
        button('Delete', removeSelected, { icon: 'delete', style: 'danger' }),
      ),
      h(
        'div',
        { class: 'toolbar' },
        h('span', { class: 'muted small grow' }, 'Spawn and draw order'),
        group(
          'Order',
          iconButton(
            'arrow_downward',
            'Back (spawned and drawn earlier)',
            () => reorder(index, -1),
            { disabled: index === 0 },
          ),
          iconButton('arrow_upward', 'Forward (spawned and drawn later)', () => reorder(index, 1), {
            disabled: index === objects().length - 1,
          }),
        ),
      ),
    ];
  }
  keepFocus(inspector, () =>
    inspector.replaceChildren(...body.filter((n): n is Node => n !== null)),
  );
}

// ——— States ———

function update(next: SceneEditorState): void {
  const first = !state;
  state = next;
  forgetPictures(
    new Set(
      [next.live.image ?? '', ...next.live.objects.map((o) => o.image ?? '')].filter(Boolean),
    ),
  );
  preview = undefined;
  title.textContent = `Scene ${next.scene}`;
  file.textContent = next.file;
  errorBox.hidden = !next.error && next.live.status !== 'error';
  errorBox.replaceChildren(
    ...(next.error
      ? [
          h('p', {}, icon('error'), `${next.file} is not a valid layout: ${next.error}`),
          button('Open as JSON', () => send('openText'), { icon: 'data_object' }),
        ]
      : next.live.status === 'error'
        ? [
            h(
              'p',
              { class: 'muted' },
              icon('warning'),
              `The game could not draw the scene: ${next.live.error ?? ''}. Objects are drawn from their sprites.`,
            ),
            button('Try again', () => send('refresh'), { icon: 'refresh' }),
          ]
        : []),
  );
  ui.selected = ui.selected.filter((i) => i < objects().length);
  const none = next.layout && objects().length === 0;
  empty.hidden = !none && !!next.layout;
  empty.replaceChildren(
    h(
      'div',
      {},
      ...(next.layout
        ? [
            icon('add'),
            h(
              'p',
              {},
              next.palette.length
                ? 'Pick an object, then click the scene to place it.'
                : 'No objects yet: create one with Blacklight: New Object.',
            ),
          ]
        : [icon('error'), h('p', {}, 'The layout cannot be read: fix the JSON error above.')]),
    ),
  );
  footer.textContent = `${objects().length} objects · world ${next.world.width} × ${next.world.height} · dashed: design area ${next.resolution.width} × ${next.resolution.height}`;
  footer.append(status);
  gameFrame();
  panels();
  if (first && size.width > 0 && !ui.view) fit();
  redraw();
}

connect<SceneEditorState>(update);
