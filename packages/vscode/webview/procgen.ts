// Preview of a generated level: the page runs the generator the game uses, draws the map it makes
// and what it knows of it (rooms, ways, locks, keys), and edits the numbers of the recipe.
import { generateLevel, type GeneratedLevel, type LevelRecipe } from '../../procgen/src/index';
import type { ProcgenState } from '../src/editors/procgen';
import type { MapFile } from '../src/core/tilemap';
import {
  button,
  connect,
  group,
  h,
  icon,
  iconButton,
  keepFocus,
  memory,
  note,
  pageTitle,
  segmented,
  send,
  textInput,
  type Child,
} from './common';
import { fitView, toScreen, zoomAt, type Point, type View } from './scene-geometry';
import { num } from './tilemap-fields';
import { colors, FONT, head } from './tilemap-store';
import { MapView } from './tilemap-view';

const ui = memory({ seed: '1', ways: true, objects: true });
let state: ProcgenState | undefined;
let level: GeneratedLevel | undefined;
let problem = '';
let took = 0;
let view: View | undefined;
/** The view was moved by hand: a new level keeps it. */
let touched = false;
let size = { width: 0, height: 0 };
let frame = 0;
let hover: Point | undefined;

const title = h('h1', {}, 'Generated level');
const file = h('span', { class: 'muted ellipsis' });
const errorBox = h('section', { class: 'card scene-error', role: 'alert', hidden: true });
const toolbar = h('div', { class: 'toolbar' });
const canvas = h('canvas', {
  class: 'scene-canvas',
  tabindex: 0,
  role: 'img',
  'data-key': 'level',
  'aria-label': 'The generated level',
});
const stage = h('div', { class: 'scene-stage' }, canvas);
const about = h('div', { role: 'status' });
const where = h('div', {});
const side = h('section', { class: 'card' });
const legend = h('section', { class: 'card' });
const layout = h(
  'div',
  { class: 'scene-layout procgen-layout' },
  h('div', { class: 'scene-left' }, side, legend),
  h(
    'div',
    { class: 'scene-center' },
    stage,
    h('div', { class: 'muted scene-footer' }, about, where),
  ),
);
document.getElementById('app')!.replaceChildren(pageTitle(title, file), errorBox, toolbar, layout);

const pictures = new Map<string, HTMLImageElement>();
const map = new MapView((ref) => {
  const url = state?.images[ref];
  if (!url) return undefined;
  let img = pictures.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    pictures.set(url, img);
    void img.decode().then(
      () => {
        if (level) map.show(level.map as MapFile);
        redraw();
      },
      () => undefined,
    );
  }
  return img;
});

// ——— The level ———

function generate(): void {
  if (!state?.recipe) return;
  const started = performance.now();
  try {
    level = generateLevel(state.recipe, { seed: ui.seed, templates: state.templates });
    problem = '';
    map.show(level.map as MapFile);
  } catch (error) {
    level = undefined;
    problem = (error as Error).message;
  }
  took = performance.now() - started;
  if (!touched) view = undefined;
  build();
  redraw();
}

function setSeed(seed: string): void {
  ui.seed = seed.trim() || '1';
  generate();
}

/** The next number, or the same text with a number after it. */
function step(by: number): void {
  const [, text = '', digits] = /^(.*?)(\d*)$/.exec(ui.seed)!;
  setSeed(`${text}${Math.max(0, Number(digits || 0) + by)}`);
}

// ——— Drawing ———

function redraw(): void {
  frame ||= requestAnimationFrame(draw);
}

function draw(): void {
  frame = 0;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const [w, height] = [Math.round(size.width * dpr), Math.round(size.height * dpr)];
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== height) canvas.height = height;
  const c = colors();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = c.stage;
  ctx.fillRect(0, 0, size.width, size.height);
  if (!level) return;
  const { grid } = map;
  view ??= fitView({ x: 0, y: 0, width: grid.width, height: grid.height }, size.width, size.height);
  const v = view;
  // Without its images, a level is still drawn: floor and walls in two greys.
  if (Object.keys(state!.images).length === 0) drawCells(ctx, v);
  const more = map.draw(ctx, v, {
    width: size.width,
    height: size.height,
    dpr,
    time: undefined,
    alpha: () => 1,
    between: () => {},
  });
  if (ui.objects) drawObjects(ctx, v);
  if (ui.ways) drawWays(ctx, v);
  if (more) redraw();
}

function drawCells(ctx: CanvasRenderingContext2D, v: View): void {
  const c = colors();
  level!.cells.forEach((cell, i) => {
    if (cell === 0) return;
    const points = map.grid
      .outline(i % level!.columns, Math.floor(i / level!.columns))
      .map((p) => toScreen(v, p));
    ctx.fillStyle = cell === 1 ? c.dim : c.line;
    ctx.beginPath();
    points.forEach((p, n) => (n ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.fill();
  });
}

const at = (v: View, cell: { column: number; row: number }) =>
  toScreen(v, map.grid.center(cell.column, cell.row));

/** A label readable over any tile. */
function label(ctx: CanvasRenderingContext2D, text: string, p: Point, filled: boolean): void {
  const c = colors();
  ctx.font = `600 12px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const width = Math.max(20, ctx.measureText(text).width + 12);
  ctx.beginPath();
  ctx.roundRect(p.x - width / 2, p.y - 10, width, 20, 10);
  ctx.fillStyle = filled ? c.mark : c.onMark;
  ctx.fill();
  ctx.strokeStyle = filled ? c.onMark : c.mark;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = filled ? c.onMark : c.text;
  ctx.fillText(text, p.x, p.y + 1);
  ctx.textAlign = 'start';
}

function drawWays(ctx: CanvasRenderingContext2D, v: View): void {
  const c = colors();
  const { rooms, doors, keys, start, exit } = level!;
  for (const [color, width] of [
    [c.onMark, 4],
    [c.mark, 1.5],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const room of rooms)
      for (const to of room.to)
        if (to > room.id) {
          const a = at(v, room.center);
          const b = at(v, rooms[to - 1]!.center);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
    ctx.stroke();
  }
  for (const { cells, lock } of doors)
    if (lock !== undefined) label(ctx, `Lock ${lock}`, at(v, cells[0]!), true);
  for (const { cell, lock } of keys) label(ctx, `Key ${lock}`, at(v, cell), false);
  label(ctx, 'Start', at(v, start), false);
  label(ctx, 'Exit', at(v, exit), false);
}

function drawObjects(ctx: CanvasRenderingContext2D, v: View): void {
  const c = colors();
  const near = hover;
  let named: { text: string; p: Point } | undefined;
  for (const layer of level!.map.layers)
    for (const o of layer.objects ?? []) {
      const p = toScreen(v, { x: o.x + (o.width ?? 0) / 2, y: o.y + (o.height ?? 0) / 2 });
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = c.mark;
      ctx.fill();
      ctx.strokeStyle = c.onMark;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (near && Math.hypot(near.x - p.x, near.y - p.y) < 9) named = { text: o.type ?? '', p };
    }
  if (named?.text) label(ctx, named.text, { x: named.p.x, y: named.p.y - 18 }, true);
}

// ——— Panels ———

function build(): void {
  if (!state) return;
  file.textContent = state.file;
  const wrong = state.error ?? problem;
  errorBox.hidden = !wrong;
  if (wrong)
    errorBox.replaceChildren(
      h('p', {}, icon('error'), h('span', {}, wrong)),
      button('Open as JSON', () => send('openText'), { icon: 'data_object' }),
    );
  layout.hidden = !state.recipe;
  toolbar.hidden = !state.recipe;
  if (!state.recipe) return;
  keepFocus(toolbar, () => toolbar.replaceChildren(...tools()));
  keepFocus(side, () => side.replaceChildren(...options(state!.recipe!)));
  keepFocus(legend, () => legend.replaceChildren(...facts()));
  about.textContent = level
    ? `${level.columns} × ${level.rows} cells · ${level.rooms.length} rooms · ${Math.max(1, Math.round(took))} ms`
    : '';
}

function tools(): HTMLElement[] {
  const show = (key: 'ways' | 'objects', name: 'timeline' | 'category', text: string) =>
    iconButton(
      name,
      text,
      () => {
        ui[key] = !ui[key];
        build();
        redraw();
      },
      { pressed: ui[key], attrs: { 'data-key': `show:${key}` } },
    );
  return [
    group(
      'History',
      iconButton('undo', 'Undo (Ctrl+Z)', () => send('undo'), { attrs: { 'data-key': 'undo' } }),
      iconButton('redo', 'Redo (Ctrl+Shift+Z)', () => send('redo'), {
        attrs: { 'data-key': 'redo' },
      }),
    ),
    h(
      'label',
      { class: 'tf procgen-seed' },
      h('span', { class: 'lbl' }, 'Seed'),
      textInput('seed', ui.seed, setSeed),
    ),
    group(
      'Seed',
      iconButton('arrow_downward', 'Previous seed', () => step(-1), {
        attrs: { 'data-key': 'previous' },
      }),
      iconButton('arrow_upward', 'Next seed', () => step(1), { attrs: { 'data-key': 'next' } }),
      iconButton('content_copy', 'Copy the seed', () => send('copySeed', { seed: ui.seed }), {
        attrs: { 'data-key': 'copy' },
      }),
    ),
    group(
      'Show',
      show('ways', 'timeline', 'Ways, locks and keys'),
      show('objects', 'category', 'Objects'),
      iconButton('fit_screen', 'Fit the level (0)', fit, { attrs: { 'data-key': 'fit' } }),
    ),
  ];
}

const patch = (change: Record<string, unknown>) => send('patch', { patch: change });

/** Two fields for the least and the most. */
function range(
  key: 'rooms' | 'roomWidth' | 'roomHeight',
  text: string,
  value: LevelRecipe['rooms'],
  otherwise: [number, number],
): HTMLElement {
  const [least, most] =
    value === undefined
      ? otherwise
      : typeof value === 'number'
        ? [value, value]
        : [value[0] ?? 1, value.at(-1) ?? 1];
  const set = (a: number, b: number) => {
    const [low, high] = [Math.round(Math.min(a, b)), Math.round(Math.max(a, b))];
    patch({ [key]: low === high ? low : [low, high] });
  };
  return h(
    'div',
    { class: 'pair' },
    num(`${key}:least`, `${text}, least`, least, (n) => set(n ?? otherwise[0], most), { min: 1 }),
    num(`${key}:most`, 'Most', most, (n) => set(least, n ?? otherwise[1]), { min: 1 }),
  );
}

function options(recipe: LevelRecipe): Node[] {
  const { generator } = recipe;
  const one = (
    key: 'columns' | 'rows' | 'corridor' | 'rock' | 'locks' | 'loops',
    text: string,
    otherwise: number,
    more: { step?: number; min?: number } = {},
  ) =>
    num(key, text, recipe[key] ?? otherwise, (n) => patch({ [key]: n ?? null }), {
      min: 0,
      ...more,
    });
  const joined = generator === 'joined';
  const rooms = generator === 'rooms';
  const fields: Child[] = [
    segmented({
      key: 'generator',
      label: 'Generator',
      options: [
        { value: 'rooms', label: 'Rooms' },
        { value: 'cave', label: 'Cave' },
        { value: 'joined', label: 'Joined' },
      ],
      value: generator,
      onChange: (value) => patch({ generator: value }),
    }),
    !joined &&
      h(
        'div',
        { class: 'pair' },
        one('columns', 'Columns', 60, { min: 12 }),
        one('rows', 'Rows', 40, { min: 12 }),
      ),
    range(
      'rooms',
      generator === 'cave' ? 'Chambers' : 'Rooms',
      recipe.rooms,
      generator === 'cave' ? [1, 1] : [6, 10],
    ),
    rooms && range('roomWidth', 'Width', recipe.roomWidth, [5, 10]),
    rooms && range('roomHeight', 'Height', recipe.roomHeight, [5, 8]),
    h(
      'div',
      { class: 'pair' },
      one('locks', 'Locks', 0),
      one('loops', 'Loops, 0 to 1', 0.15, { step: 0.05 }),
    ),
    rooms && one('corridor', 'Corridor width', 1, { min: 1 }),
    generator === 'cave' && one('rock', 'Rock, 0.2 to 0.65', 0.45, { step: 0.01 }),
    joined &&
      h(
        'p',
        { class: 'small muted' },
        `${Object.keys(state!.templates).length} rooms found by "templates" in the file.`,
      ),
  ];
  return [head('tune', 'Recipe'), h('div', { class: 'stack stack--tight' }, fields)];
}

function facts(): Node[] {
  const counts = new Map<string, number>();
  for (const layer of level?.map.layers ?? [])
    for (const o of layer.objects ?? [])
      if (o.type) counts.set(o.type, (counts.get(o.type) ?? 0) + 1);
  const rows = [...counts].sort((a, b) => a[0].localeCompare(b[0]));
  return [
    head('category', 'Objects'),
    rows.length
      ? h(
          'dl',
          { class: 'keys' },
          rows.flatMap(([type, count]) => [h('dt', {}, String(count)), h('dd', {}, type)]),
        )
      : note('category', 'The recipe places no object: add some to "objects" in the file.'),
  ];
}

// ——— Moving around ———

function fit(): void {
  touched = false;
  view = undefined;
  redraw();
}

let pan: { start: Point; x: number; y: number } | undefined;
const pointer = (event: MouseEvent): Point => {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
};
canvas.addEventListener('pointerdown', (event) => {
  if (!view) return;
  canvas.setPointerCapture(event.pointerId);
  pan = { start: pointer(event), x: view.x, y: view.y };
});
canvas.addEventListener('pointermove', (event) => {
  hover = pointer(event);
  if (pan && view) {
    touched = true;
    view = {
      zoom: view.zoom,
      x: pan.x - (hover.x - pan.start.x) / view.zoom,
      y: pan.y - (hover.y - pan.start.y) / view.zoom,
    };
  } else if (view && level) {
    const cell = map.pick({ x: hover.x / view.zoom + view.x, y: hover.y / view.zoom + view.y });
    where.textContent = cell ? `Cell ${cell.column}, ${cell.row}` : '';
  }
  redraw();
});
for (const type of ['pointerup', 'pointercancel'] as const)
  canvas.addEventListener(type, () => (pan = undefined));
canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    zoom(Math.exp(-event.deltaY * 0.0015), pointer(event));
  },
  { passive: false },
);
function zoom(by: number, around: Point = { x: size.width / 2, y: size.height / 2 }): void {
  if (!view) return;
  touched = true;
  view = zoomAt(view, around, by);
  redraw();
}
canvas.addEventListener('keydown', (event) => {
  const { key } = event;
  const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  if (by && view) {
    touched = true;
    view = {
      ...view,
      x: view.x + (by[0]! * 40) / view.zoom,
      y: view.y + (by[1]! * 40) / view.zoom,
    };
    redraw();
  } else if (key === '+' || key === '=') zoom(1.25);
  else if (key === '-') zoom(0.8);
  else if (key === '0') fit();
  else return;
  event.preventDefault();
});
new ResizeObserver(() => {
  const rect = stage.getBoundingClientRect();
  size = {
    width: Math.max(1, Math.floor(rect.width)),
    height: Math.max(1, Math.floor(rect.height)),
  };
  canvas.style.width = `${size.width}px`;
  canvas.style.height = `${size.height}px`;
  if (!touched) view = undefined;
  redraw();
}).observe(stage);

connect<ProcgenState>((next) => {
  state = next;
  generate();
  if (!next.recipe) build();
});
