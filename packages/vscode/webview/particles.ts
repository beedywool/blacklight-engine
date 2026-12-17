// Particle editor: the effect plays with the code of the engine, drawn on a canvas, next to its
// settings. What is dragged shows at once here and in the running game; the file is written when
// it is let go.
import { between, birth, lookAt } from '../../core/src/objects/particle-math';
import type { ColorPoint, CurvePoint } from '../../core/src/objects/particles';
import { Random } from '../../core/src/random';
import { DEG } from '../../core/src/math';
import { PRESETS, costOf, type ParticlesFile } from '../src/core/particles';
import type { ParticlesState } from '../src/editors/particles';
import {
  button,
  connect,
  group,
  h,
  icon,
  iconButton,
  keepFocus,
  memory,
  pageTitle,
  rangeSlider,
  select,
  send,
  slider,
  switchRow,
  type Child,
} from './common';
import { lifeColors, lifeCurve } from './life-curves';
import type { Rect } from './scene-geometry';
import { stage } from './stage';
import { colors, head } from './tilemap-store';

const STEP = 1 / 60;
const ui = memory({ color: 0 });
let state: ParticlesState | undefined;
let effect: ParticlesFile = {};
/** What the page wrote last: the same text coming back changes nothing here. */
let written = '';
let random = new Random('editor');
let playing = true;
let last = 0;
let debt = 0;
let silence = 0;
let place = { x: 0, y: 0 };

interface Live {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  spin: number;
  rotation: number;
}
let alive: Live[] = [];
/** What the view shows when it is not moved by hand. */
let room: Rect | undefined;

const title = h('h1', {}, 'Particles');
const file = h('span', { class: 'muted ellipsis' });
const errorBox = h('section', { class: 'card scene-error', role: 'alert', hidden: true });
const toolbar = h('div', { class: 'toolbar' });
const view = stage({
  label: 'The effect. Drag to move the emitter.',
  bounds: () => (room ??= reach()),
  draw,
  onDrag(at) {
    // Particles are held by their emitter: those in the air move with it, as in the game.
    place = at;
    view.redraw();
    return true;
  },
});
const cost = h('div', { role: 'status' });
const game = h('div', {});
const left = h('div', { class: 'scene-left' });
const layout = h(
  'div',
  { class: 'scene-layout particles-layout' },
  left,
  h(
    'div',
    { class: 'scene-center' },
    view.element,
    h('div', { class: 'muted scene-footer' }, cost, game),
  ),
);
document.getElementById('app')!.replaceChildren(pageTitle(title, file), errorBox, toolbar, layout);

// ——— The effect, as Particles.stepInternal() plays it ———

function emit(): void {
  if (alive.length >= (effect.max ?? 500)) return;
  const born = birth(effect, random);
  alive.push({
    ...born,
    age: 0,
    life: between(effect.lifetime, [600, 1000], random),
    spin: between(effect.spin, [0, 0], random) * DEG,
    rotation: between(effect.rotation, [0, 0], random) * DEG,
  });
}

function burst(): void {
  for (let i = 0; i < (effect.burst ?? 0); i++) emit();
}

function restart(): void {
  alive = [];
  debt = 0;
  silence = 0;
  random = new Random('editor');
  burst();
  view.redraw();
}

function step(): void {
  const rate = effect.rate ?? 20;
  if (effect.emitting !== false && rate > 0) {
    debt += rate * STEP;
    while (debt >= 1) {
      emit();
      debt--;
    }
  }
  const gravity = effect.gravity ?? { x: 0, y: 0 };
  alive = alive.filter((p) => {
    p.age += STEP * 1000;
    if (p.age >= p.life) return false;
    p.vx += gravity.x * STEP;
    p.vy += gravity.y * STEP;
    p.x += p.vx * STEP;
    p.y += p.vy * STEP;
    p.rotation = effect.align ? Math.atan2(p.vy, p.vx) : p.rotation + p.spin * STEP;
    return true;
  });
  // An effect that only bursts plays again after a moment, or there is nothing to look at.
  silence = alive.length ? 0 : silence + 1;
  if (silence === 30 && effect.burst) burst();
}

/** Room the effect needs: where its particles go, without the few that go furthest. */
function reach(): Rect {
  const at: { x: number; y: number }[] = [];
  const draw = new Random('reach');
  const gravity = effect.gravity ?? { x: 0, y: 0 };
  for (let i = 0; i < 200; i++) {
    const p = birth(effect, draw);
    const life = between(effect.lifetime, [600, 1000], draw) / 1000;
    for (const t of [0, life * 0.5, life * 0.85])
      at.push({
        x: p.x + p.vx * t + (gravity.x * t * t) / 2,
        y: p.y + p.vy * t + (gravity.y * t * t) / 2,
      });
  }
  const span = (axis: 'x' | 'y', least: number): [number, number] => {
    const all = at.map((p) => p[axis]).sort((a, b) => a - b);
    const [low, high] = [all[Math.floor(all.length * 0.02)]!, all[Math.floor(all.length * 0.98)]!];
    const spare = Math.max(30, (least - (high - low)) / 2);
    return [low - spare, high + spare];
  };
  const [left, right] = span('x', 260);
  const [top, bottom] = span('y', 220);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// ——— Drawing ———

let picture: HTMLImageElement | undefined;
const shapes = new Map<string, HTMLCanvasElement>();
/** The built-in images, 4 times finer than they are drawn. */
function shapeOf(name: string): HTMLCanvasElement {
  let canvas = shapes.get(name);
  if (canvas) return canvas;
  canvas = h('canvas', { width: 64, height: 64 });
  const ctx = canvas.getContext('2d')!;
  ctx.scale(4, 4);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  if (name === 'square') ctx.rect(0, 0, 16, 16);
  else if (name === 'star')
    for (let i = 0; i < 8; i++) {
      const r = i % 2 ? 1.8 : 8;
      const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
      ctx.lineTo(8 + Math.cos(a) * r, 8 + Math.sin(a) * r);
    }
  else if (name === 'soft') {
    ctx.globalAlpha = 0.16;
    for (let r = 16; r > 0; r--) {
      ctx.beginPath();
      ctx.arc(8, 8, r / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
  } else ctx.arc(8, 8, 8, 0, Math.PI * 2);
  ctx.fill();
  shapes.set(name, canvas);
  return canvas;
}

const tinted = new Map<string, HTMLCanvasElement>();
/** The image in a color. Colors a step of 8 apart share one: nobody sees it, and few are made. */
function imageIn(tint: number | undefined): {
  image: CanvasImageSource;
  width: number;
  height: number;
} {
  const custom = effect.texture && picture?.complete && picture.naturalWidth ? picture : undefined;
  const source = custom ?? shapeOf(effect.shape ?? 'circle');
  const [width, height] = custom ? [custom.naturalWidth, custom.naturalHeight] : [16, 16];
  if (tint === undefined || tint === 0xffffff) return { image: source, width, height };
  const color = tint & 0xf8f8f8;
  const key = `${custom?.src ?? effect.shape ?? 'circle'} ${color}`;
  let canvas = tinted.get(key);
  if (!canvas) {
    if (tinted.size > 600) tinted.clear();
    canvas = h('canvas', {
      width: custom ? width : 64,
      height: custom ? height : 64,
    });
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(source, 0, 0);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(source, 0, 0);
    tinted.set(key, canvas);
  }
  return { image: canvas, width, height };
}

function draw(ctx: CanvasRenderingContext2D, v: { zoom: number }): boolean {
  const now = performance.now();
  if (playing) {
    let left = last ? Math.min(0.1, (now - last) / 1000) + carry : 0;
    for (; left >= STEP; left -= STEP) step();
    carry = left;
  }
  last = playing ? now : 0;
  ctx.save();
  ctx.translate(place.x, place.y);
  for (const p of alive) {
    const look = lookAt(effect, p.age / p.life);
    if (look.alpha <= 0 || look.scale <= 0) continue;
    const { image, width, height } = imageIn(look.tint);
    ctx.save();
    ctx.globalAlpha = Math.min(1, look.alpha);
    ctx.globalCompositeOperation = effect.additive ? 'lighter' : 'source-over';
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rotation);
    ctx.scale(look.scale * (effect.stretch ?? 1), look.scale);
    ctx.drawImage(image, -width / 2, -height / 2, width, height);
    ctx.restore();
  }
  // Where the emitter is.
  ctx.strokeStyle = colors().dim;
  ctx.lineWidth = 1 / v.zoom;
  const arm = 6 / v.zoom;
  ctx.beginPath();
  ctx.moveTo(-arm, 0);
  ctx.lineTo(arm, 0);
  ctx.moveTo(0, -arm);
  ctx.lineTo(0, arm);
  ctx.stroke();
  ctx.restore();
  return playing;
}
let carry = 0;
/** Another effect is on its way: it starts from its beginning, in full view. */
let fresh = false;

// ——— Changes ———

type Patch = { [K in keyof ParticlesFile]?: ParticlesFile[K] | undefined };
function patched(patch: Patch): void {
  const next = { ...effect } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch))
    if (value === undefined) delete next[key];
    else next[key] = value;
  effect = next as ParticlesFile;
  showCost();
  view.redraw();
}
/** Shows a change that is not over. */
function input(patch: Patch): void {
  patched(patch);
  send('draft', { effect });
}
/** Writes a change. */
function change(patch: Patch, rebuild = false): void {
  patched(patch);
  written = JSON.stringify(effect);
  send('change', { effect });
  if (rebuild) build();
}

const NAMES = { light: 'light', medium: 'medium', heavy: 'heavy' };
function showCost(): void {
  const { alive: count, screens, level } = costOf(effect);
  const part =
    screens < 0.1 ? 'little of the screen' : `${screens.toFixed(1)} × the screen drawn over`;
  cost.replaceChildren(
    h(
      'span',
      {
        class: `chip ${level === 'heavy' ? 'tone-bad' : level === 'medium' ? 'tone-warn' : 'tone-ok'}`,
      },
      NAMES[level],
    ),
    ` About ${count} at once · ${part}`,
  );
}

// ——— Panels ———

function build(): void {
  if (!state) return;
  file.textContent = state.file;
  errorBox.hidden = !state.error;
  if (state.error)
    errorBox.replaceChildren(
      h('p', {}, icon('error'), h('span', {}, state.error)),
      button('Open as JSON', () => send('openText'), { icon: 'data_object' }),
    );
  layout.hidden = toolbar.hidden = !state.effect;
  if (!state.effect) return;
  keepFocus(toolbar, () => toolbar.replaceChildren(...tools()));
  keepFocus(left, () => left.replaceChildren(...panels()));
  showCost();
  game.textContent =
    state.emitters === undefined
      ? ''
      : state.emitters === 0
        ? 'The running game does not show it now'
        : `Live in the running game: ${state.emitters} emitter${state.emitters > 1 ? 's' : ''}`;
}

function tools(): HTMLElement[] {
  return [
    group(
      'History',
      iconButton('undo', 'Undo (Ctrl+Z)', () => send('undo'), { attrs: { 'data-key': 'undo' } }),
      iconButton('redo', 'Redo (Ctrl+Shift+Z)', () => send('redo'), {
        attrs: { 'data-key': 'redo' },
      }),
    ),
    group(
      'Playback',
      iconButton(
        playing ? 'pause' : 'play_arrow',
        playing ? 'Pause' : 'Play',
        () => {
          playing = !playing;
          last = 0;
          build();
          view.redraw();
        },
        { attrs: { 'data-key': 'play' } },
      ),
      iconButton('replay', 'From the beginning', restart, { attrs: { 'data-key': 'replay' } }),
    ),
    select({
      key: 'preset',
      label: 'Start from',
      compact: true,
      placeholder: 'Start from…',
      options: Object.entries(PRESETS).map(([value, { label }]) => ({ value, label })),
      value: '',
      onChange: (name) => {
        alive = [];
        fresh = true;
        send('preset', { name });
      },
    }),
    iconButton(
      'fit_screen',
      'Back to the middle (0)',
      () => {
        place = { x: 0, y: 0 };
        room = undefined;
        view.fit();
      },
      { attrs: { 'data-key': 'fit' } },
    ),
  ];
}

const card = (name: Parameters<typeof head>[0], text: string, ...fields: Child[]) =>
  h('section', { class: 'card' }, head(name, text), h('div', { class: 'stack' }, fields));

/** The end of a track: the usual one, or more when the file already goes further. */
const upTo = (usual: number, ...values: number[]) =>
  Math.max(usual, ...values.map((v) => Math.ceil((v * 1.25) / 10) * 10));

function panels(): HTMLElement[] {
  const e = effect;
  const pair = (
    key: 'lifetime' | 'speed' | 'angle' | 'spin' | 'rotation',
    label: string,
    otherwise: [number, number],
    track: { min: number; max: number; step: number; unit: string },
  ) => {
    const given = e[key];
    const value: [number, number] =
      given === undefined ? otherwise : typeof given === 'number' ? [given, given] : given;
    const tidy = ([a, b]: [number, number]): Patch => ({ [key]: a === b ? a : [a, b] });
    return rangeSlider({
      key,
      label,
      value,
      min: Math.min(track.min, ...value),
      max: Math.max(track.max, ...value),
      step: track.step,
      format: (v) => `${v}${track.unit}`,
      onInput: (v) => input(tidy(v)),
      onChange: (v) => change(tidy(v)),
    });
  };
  const one = (
    key: 'rate' | 'burst' | 'max' | 'stretch',
    label: string,
    otherwise: number,
    track: { min: number; max: number; step: number },
  ) =>
    slider({
      key,
      label,
      value: e[key] ?? otherwise,
      min: track.min,
      max: upTo(track.max, e[key] ?? 0),
      step: track.step,
      onInput: (v) => input({ [key]: v }),
      onChange: (v) => change({ [key]: v === otherwise && key !== 'rate' ? undefined : v }),
    });
  const pull = (axis: 'x' | 'y', label: string) => {
    const value = e.gravity?.[axis] ?? 0;
    const next = (v: number): Patch => {
      const gravity = { x: 0, y: 0, ...effect.gravity, [axis]: v };
      return { gravity: gravity.x || gravity.y ? gravity : undefined };
    };
    const far = Math.max(1200, Math.abs(value));
    return slider({
      key: `gravity:${axis}`,
      label,
      value,
      min: -far,
      max: far,
      step: 10,
      onInput: (v) => input(next(v)),
      onChange: (v) => change(next(v)),
    });
  };
  const area = e.area ?? 0;
  const shape = typeof area === 'number' ? 'circle' : 'box';
  const side = (name: 'width' | 'height', label: string) => {
    const box = area as { width: number; height: number };
    const next = (v: number): Patch => ({
      area: { ...(effect.area as { width: number; height: number }), [name]: v },
    });
    return slider({
      key: `area:${name}`,
      label,
      value: box[name],
      min: 0,
      max: upTo(1280, box[name]),
      step: 2,
      onInput: (v) => input(next(v)),
      onChange: (v) => change(next(v)),
    });
  };
  const curve = (
    key: 'scaleCurve' | 'alphaCurve',
    simple: 'scale' | 'alpha',
    label: string,
    otherwise: [number, number],
    format: (v: number) => string,
    top: number,
  ) => {
    const [a, b] = e[simple] ?? otherwise;
    const points: CurvePoint[] = e[key]?.length
      ? e[key]
      : [
          { at: 0, value: a },
          { at: 1, value: b },
        ];
    // Two points are written the short way.
    const tidy = (next: CurvePoint[]): Patch =>
      next.length === 2
        ? { [key]: undefined, [simple]: [next[0]!.value, next[1]!.value] }
        : { [key]: next.map((p) => ({ ...p })), [simple]: undefined };
    return lifeCurve({
      key,
      label,
      points,
      max: top,
      format,
      onInput: (next) => input(tidy(next)),
      onChange: (next) => change(tidy(next), key === 'scaleCurve'),
    });
  };
  const sizes = [...(e.scale ?? [1, 1]), ...(e.scaleCurve ?? []).map((p) => p.value)];
  const tints: ColorPoint[] = e.colors?.length
    ? e.colors
    : e.tint === undefined
      ? [{ at: 0, color: '#ffffff' }]
      : typeof e.tint === 'number'
        ? [{ at: 0, color: e.tint }]
        : e.tint.map((color, at) => ({ at, color }));
  const painted = (next: ColorPoint[]): Patch => ({
    colors: next.map((p) => ({ ...p })),
    tint: undefined,
  });
  const image = e.texture ?? `shape:${e.shape ?? 'circle'}`;
  return [
    card(
      'grid_view',
      'How many',
      one('rate', 'Each second', 20, { min: 0, max: 300, step: 1 }),
      one('burst', 'At once when it starts', 0, { min: 0, max: 200, step: 1 }),
      pair('lifetime', 'Life', [600, 1000], { min: 50, max: 4000, step: 50, unit: ' ms' }),
      one('max', 'At most', 500, { min: 10, max: 2000, step: 10 }),
    ),
    card(
      'my_location',
      'Where and how fast',
      pair('speed', 'Speed', [60, 120], { min: 0, max: 1200, step: 5, unit: ' px/s' }),
      pair('angle', 'Direction: 0 is right, 90 is down', [0, 360], {
        min: 0,
        max: 360,
        step: 1,
        unit: '°',
      }),
      pull('y', 'Pull down (up below 0)'),
      pull('x', 'Pull right (left below 0)'),
      select({
        key: 'area',
        label: 'Born in',
        options: [
          { value: 'circle', label: 'A circle' },
          { value: 'box', label: 'A rectangle' },
        ],
        value: shape,
        onChange: (value) =>
          change({ area: value === 'box' ? { width: 100, height: 20 } : 20 }, true),
      }),
      typeof area === 'number'
        ? slider({
            key: 'area:radius',
            label: 'Radius',
            value: area,
            min: 0,
            max: upTo(300, area),
            onInput: (v) => input({ area: v || undefined }),
            onChange: (v) => change({ area: v || undefined }),
          })
        : [side('width', 'Width'), side('height', 'Height')],
    ),
    card(
      'colorize',
      'What it looks like',
      select({
        key: 'image',
        label: 'Image',
        options: [
          { value: 'shape:circle', label: 'Circle' },
          { value: 'shape:soft', label: 'Soft' },
          { value: 'shape:square', label: 'Square' },
          { value: 'shape:star', label: 'Star' },
          ...state!.images.map(({ ref }) => ({ value: ref, label: ref })),
        ],
        value: image,
        placeholder: image,
        onChange: (value) =>
          change(
            value.startsWith('shape:')
              ? {
                  texture: undefined,
                  shape: value === 'shape:circle' ? undefined : (value.slice(6) as 'soft'),
                }
              : { texture: value, shape: undefined },
          ),
      }),
      curve('scaleCurve', 'scale', 'Size over its life', [1, 1], (v) => `× ${v}`, upTo2(sizes)),
      curve(
        'alphaCurve',
        'alpha',
        'Opacity over its life',
        [1, 0],
        (v) => `${Math.round(v * 100)} %`,
        1,
      ),
      lifeColors({
        key: 'colors',
        points: tints,
        selected: ui.color,
        onSelect: (i) => {
          ui.color = i;
          build();
        },
        onInput: (next) => input(painted(next)),
        onChange: (next) => change(painted(next), true),
      }),
      h(
        'div',
        { class: 'linked' },
        switchRow({
          key: 'additive',
          label: 'Adds its light',
          hint: 'Fire, sparks, magic',
          checked: e.additive === true,
          onChange: (on) => change({ additive: on || undefined }),
        }),
        switchRow({
          key: 'align',
          label: 'Faces where it goes',
          hint: 'Rain, sparks',
          checked: e.align === true,
          onChange: (on) => change({ align: on || undefined }, true),
        }),
      ),
      one('stretch', 'Stretch', 1, { min: 0.5, max: 20, step: 0.5 }),
      !e.align && [
        pair('rotation', 'Angle at birth', [0, 0], { min: 0, max: 360, step: 5, unit: '°' }),
        pair('spin', 'Spin', [0, 0], { min: -360, max: 360, step: 5, unit: '°/s' }),
      ],
    ),
  ];
}

const upTo2 = (sizes: number[]) => Math.max(2, Math.ceil(Math.max(...sizes) * 1.25));

connect<ParticlesState>((next) => {
  const first = !state;
  const old = state;
  state = next;
  if (next.texture && picture?.src !== next.texture) {
    picture = new Image();
    picture.onload = () => view.redraw();
    picture.src = next.texture;
  }
  const same = JSON.stringify(next.effect) === written;
  if (next.effect && (!same || first)) {
    effect = next.effect;
    written = JSON.stringify(effect);
    if (first || fresh) {
      fresh = false;
      room = undefined;
      view.fit();
      restart();
    }
  }
  // A state that only brings back what the page wrote must not rebuild a slider being dragged.
  if (
    first ||
    !same ||
    old?.error !== next.error ||
    old?.emitters !== next.emitters ||
    old?.images.length !== next.images.length
  )
    if (!document.querySelector('.dragging')) build();
  view.redraw();
});
