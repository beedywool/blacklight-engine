// The profiler: the work of each frame, what took it, slowest first, and how it compares with a
// recording made before.
import type { Bar, ProfileKind, ProfileRow } from '../src/core/profile';
import type { ProfilerState } from '../src/profiler';
import {
  button,
  card,
  connect,
  group,
  h,
  icon,
  iconButton,
  loader,
  memory,
  note,
  pageTitle,
  render,
  role,
  segmented,
  send,
  type IconName,
} from './common';
import { FONT } from './tilemap-store';

const ui = memory<{ kinds: 'all' | 'game' | 'engine'; all: boolean }>({ kinds: 'all', all: false });
let state: ProfilerState | undefined;

const KINDS: Record<ProfileKind, { icon: IconName; label: string }> = {
  scene: { icon: 'movie', label: 'Scene' },
  object: { icon: 'category', label: 'Object' },
  behavior: { icon: 'tune', label: 'Behavior' },
  effect: { icon: 'colorize', label: 'Effect' },
  render: { icon: 'layers', label: 'Drawing' },
  engine: { icon: 'settings', label: 'Engine' },
};
/** Lines shown before **Show all**. */
const FEW = 15;

const ms = (value: number) => `${value < 0.995 ? value.toFixed(2) : value.toFixed(1)} ms`;
const few = (value: number) =>
  value < 9.95 ? String(Math.round(value * 10) / 10) : String(Math.round(value));

// ——— The graph: kept from one state to the next, so a drag is not cut ———

const HEIGHT = 168;
const canvas = h('canvas', {
  class: 'prof-canvas',
  tabindex: 0,
  role: 'slider',
  'data-key': 'graph',
  'aria-label': 'Work of each frame. Arrow keys choose a frame, Escape goes back to all.',
});
const readout = h('p', { class: 'muted small num', 'aria-live': 'off' });
let hovered: number | undefined;
let width = 0;
new ResizeObserver(([entry]) => {
  width = entry!.contentRect.width;
  paint();
}).observe(canvas);

/** The bars drawn: one a pixel at most. The highest of those that share one stands for them. */
function drawn(): Bar[] {
  const { bars, selected } = state!;
  if (bars.length <= width) return bars;
  const out: Bar[] = [];
  for (const [i, bar] of bars.entries()) {
    const at = Math.floor((i / bars.length) * Math.floor(width));
    const there = out[at];
    if (!there || bar[0] === selected || (bar[1] > there[1] && there[0] !== selected))
      out[at] = bar;
  }
  return out;
}

/** Place of the bar at a pixel: the last ones are against the right side. */
function barAt(x: number): number | undefined {
  const bars = drawn();
  const step = width / Math.max(bars.length, 120);
  const i = Math.floor((x - (width - bars.length * step)) / step);
  return i >= 0 && i < bars.length ? i : undefined;
}

/** Top of the scale: room for the budget, and for the tallest bar unless it is out of all reason. */
function top(): number {
  const works = state!.bars.map(([, work]) => work).sort((a, b) => a - b);
  const high = works[Math.floor(works.length * 0.995)] ?? 0;
  return Math.max(state!.step * 1.25, Math.min(high * 1.1, state!.step * 8));
}

function paint(): void {
  if (!state || width === 0) return;
  const scale = devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(HEIGHT * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  const { step, selected } = state;
  const bars = drawn();
  const max = top();
  const floor = HEIGHT - 4;
  const y = (value: number) => floor - (Math.min(value, max) / max) * (floor - 18);
  const wide = width / Math.max(bars.length, 120);
  const left = width - bars.length * wide;
  const gap = wide >= 6 ? 2 : wide >= 3 ? 1 : 0;
  bars.forEach(([index, work], i) => {
    const on = index === selected || i === hovered;
    ctx.fillStyle = role(on ? 'on-surface' : work > step ? 'error' : 'outline');
    const at = y(work);
    ctx.fillRect(left + i * wide, at, Math.max(wide - gap, 0.75), Math.max(floor - at, 1));
    if (index === selected) ctx.fillRect(left + i * wide, floor + 1, Math.max(wide, 3), 3);
  });
  // What one frame may take.
  ctx.strokeStyle = role('on-sv');
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, Math.round(y(step)) + 0.5);
  ctx.lineTo(width, Math.round(y(step)) + 0.5);
  ctx.stroke();
  ctx.setLineDash([]);
  const label = `Budget ${step.toFixed(1)} ms`;
  ctx.font = `500 12px ${FONT}`;
  ctx.fillStyle = role('scl');
  ctx.globalAlpha = 0.85;
  ctx.fillRect(6, y(step) - 18, ctx.measureText(label).width + 8, 16);
  ctx.globalAlpha = 1;
  ctx.fillStyle = role('on-sv');
  ctx.fillText(label, 10, y(step) - 6);
  const bar = bars[hovered ?? bars.findIndex(([index]) => index === selected)];
  readout.textContent = bar
    ? `Frame ${bar[0]}: ${ms(bar[1])}${bar[1] > step ? ', over the budget' : ''}`
    : bars.length
      ? 'Each bar is the work of a frame. Choose one to see what it did.'
      : '';
  canvas.setAttribute('aria-valuemin', '0');
  canvas.setAttribute('aria-valuemax', String(Math.max(0, bars.length - 1)));
  canvas.setAttribute(
    'aria-valuenow',
    String(
      Math.max(
        0,
        bars.findIndex(([index]) => index === selected),
      ),
    ),
  );
  canvas.setAttribute('aria-valuetext', readout.textContent);
}

const choose = (i: number | undefined) =>
  send('select', i === undefined ? {} : { index: drawn()[i]![0] });
canvas.addEventListener('pointermove', (event) => {
  hovered = state && barAt(event.offsetX);
  if (event.buttons & 1 && hovered !== undefined) choose(hovered);
  paint();
});
canvas.addEventListener('pointerleave', () => {
  hovered = undefined;
  paint();
});
canvas.addEventListener('pointerdown', (event) => {
  const i = state && barAt(event.offsetX);
  if (i !== undefined) choose(drawn()[i]![0] === state!.selected ? undefined : i);
});
canvas.addEventListener('keydown', (event) => {
  if (!state?.bars.length) return;
  if (event.key === 'Escape') return choose(undefined);
  const bars = drawn();
  const last = bars.length - 1;
  const now = bars.findIndex(([index]) => index === state!.selected);
  const next = {
    ArrowLeft: now < 0 ? last : now - 1,
    ArrowRight: now < 0 ? last : now + 1,
    Home: 0,
    End: last,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  choose(Math.max(0, Math.min(last, next)));
});

// ——— Numbers ———

function figure(label: string, value: string, before?: string, bad = false): HTMLElement {
  return h(
    'div',
    { class: 'prof-figure' },
    h('span', { class: 'lbl' }, label),
    h('strong', { class: `num${bad ? ' bad' : ''}` }, value),
    before !== undefined && h('span', { class: 'muted small num' }, `before ${before}`),
  );
}

function figures(s: ProfilerState): HTMLElement {
  const { totals: t } = s;
  const b = s.baseline?.totals;
  const one = s.scope === 'frame';
  const late = (x: typeof t) => `${Math.round((x.late / Math.max(1, x.frames)) * 100)} %`;
  return h(
    'div',
    { class: 'prof-figures' },
    figure(one ? 'Work' : 'Work per frame', ms(t.work), b && ms(b.work), t.work > s.step),
    !one && figure('99 in 100 under', ms(t.p99), b && ms(b.p99), t.p99 > s.step),
    !one && figure('Over the budget', late(t), b && late(b)),
    !one && figure('FPS', String(Math.round(t.fps)), b && String(Math.round(b.fps))),
    figure('Draw calls', String(t.drawCalls), b && String(b.drawCalls)),
    figure('Objects', String(t.objects), b && String(b.objects)),
  );
}

function line(row: ProfileRow, most: number, compared: boolean): HTMLElement {
  const kind = KINDS[row.kind];
  const change = row.ms - (row.before ?? 0);
  // Under a fiftieth of a millisecond it is noise.
  const moved = compared && Math.abs(change) >= 0.02;
  const share = (value: number) => `width:${Math.min(100, (value / most) * 100)}%`;
  const content = [
    icon(kind.icon),
    h(
      'span',
      { class: 'grow prof-name' },
      h(
        'span',
        { class: 'ellipsis' },
        row.name,
        h(
          'span',
          { class: 'muted small' },
          ` ${kind.label}${row.scene && row.kind !== 'scene' ? ` in ${row.scene}` : ''}`,
        ),
      ),
      h(
        'span',
        { class: 'prof-track', 'aria-hidden': 'true' },
        h('span', { class: 'prof-bar', style: share(row.ms) }),
        compared &&
          h('span', {
            class: 'prof-before',
            style: `left:${Math.min(100, ((row.before ?? 0) / most) * 100)}%`,
          }),
      ),
    ),
    h(
      'span',
      { class: 'prof-numbers num' },
      h('strong', {}, ms(row.ms)),
      compared
        ? h(
            'span',
            { class: `small ${moved ? (change > 0 ? 'bad' : 'good') : 'muted'}` },
            moved ? `${change > 0 ? '+' : '−'}${ms(Math.abs(change))}` : 'same',
          )
        : h(
            'span',
            { class: 'muted small' },
            state!.scope === 'frame'
              ? `${few(row.calls)} call${row.calls === 1 ? '' : 's'}`
              : `worst ${ms(row.worst)}`,
            state!.scope !== 'frame' &&
              h('span', { class: 'prof-calls' }, ` · × ${few(row.calls)}`),
          ),
    ),
  ];
  return row.source
    ? h(
        'button',
        {
          type: 'button',
          class: 'item st prof-row',
          'data-key': `row:${row.key}`,
          'aria-label': `${row.name}, ${kind.label}, ${ms(row.ms)}. Opens ${row.source}`,
          onclick: () => send('source', { path: row.source }),
        },
        content,
      )
    : h('div', { class: 'item prof-row' }, content);
}

function table(s: ProfilerState): HTMLElement {
  const game = (row: ProfileRow) => row.kind !== 'engine' && row.kind !== 'render';
  const rows = s.rows.filter(
    (row) =>
      (ui.kinds === 'all' || game(row) === (ui.kinds === 'game')) &&
      Math.max(row.ms, row.before ?? 0) >= 0.005,
  );
  const shown = ui.all ? rows : rows.slice(0, FEW);
  const most = Math.max(0.001, ...rows.map((row) => Math.max(row.ms, row.before ?? 0)));
  const of = {
    recent: 'On average, over the last two seconds',
    all: `On average, over ${s.kept} frames`,
    frame: `In frame ${s.selected}`,
  }[s.scope];
  return card(
    {
      icon: 'bar_chart',
      title: s.baseline ? 'What changed' : 'What takes time',
    },
    h('p', { class: 'muted small' }, `${of}. Time spent in another line is counted there.`),
    segmented({
      key: 'kinds',
      label: 'Show',
      options: [
        { value: 'all', label: 'All' },
        { value: 'game', label: 'Game' },
        { value: 'engine', label: 'Engine' },
      ],
      value: ui.kinds,
      onChange: (value: string) => {
        ui.kinds = value as typeof ui.kinds;
        view();
      },
    }),
    rows.length === 0
      ? note('search', 'Nothing took time here.')
      : h(
          'div',
          { class: 'linked' },
          shown.map((row) => line(row, most, !!s.baseline)),
        ),
    rows.length > FEW &&
      button(
        ui.all ? 'Show fewer' : `Show all ${rows.length}`,
        () => {
          ui.all = !ui.all;
          view();
        },
        { attrs: { 'data-key': 'all' } },
      ),
  );
}

function warnings(s: ProfilerState): HTMLElement | false {
  return (
    s.warnings.length > 0 &&
    h(
      'section',
      { class: 'linked', role: 'status' },
      s.warnings.map((w) =>
        h(
          'div',
          { class: 'item prof-warning' },
          icon('warning'),
          h(
            'span',
            { class: 'grow' },
            h('strong', {}, w.message),
            h('span', { class: 'muted' }, w.fix),
          ),
          w.source &&
            button('Open', () => send('source', { path: w.source }), {
              attrs: { 'data-key': `warning:${w.code}`, 'aria-label': `Open ${w.source}` },
            }),
        ),
      ),
    )
  );
}

// ——— The page ———

function tools(s: ProfilerState): HTMLElement {
  const live = s.mode === 'live';
  const running = live && s.status === 'running';
  return h(
    'div',
    { class: 'toolbar' },
    live
      ? group(
          'Recording',
          running
            ? button('Stop', () => send('stop'), { icon: 'stop', attrs: { 'data-key': 'stop' } })
            : button('Start', () => send('start'), {
                icon: 'play_arrow',
                attrs: { 'data-key': 'start', ...(s.status !== 'stopped' && { disabled: true }) },
              }),
          iconButton('replay', 'Forget what was gathered', () => send('clear'), {
            attrs: { 'data-key': 'clear', ...(s.kept === 0 && { disabled: true }) },
          }),
        )
      : button('Back to the game', () => send('close'), {
          icon: 'close',
          attrs: { 'data-key': 'close' },
        }),
    group(
      'Recordings',
      live
        ? iconButton('save', 'Save as a recording', () => send('save'), {
            attrs: { 'data-key': 'save', ...(s.kept === 0 && { disabled: true }) },
          })
        : null,
      iconButton('folder', 'Open a recording', () => send('open'), {
        attrs: { 'data-key': 'open' },
      }),
    ),
    s.baseline
      ? button(`Compared with ${s.baseline.name}`, () => send('stopComparing'), {
          icon: 'close',
          attrs: { 'data-key': 'compare', 'aria-label': `Stop comparing with ${s.baseline.name}` },
        })
      : button('Compare with…', () => send('compare'), {
          icon: 'swap_vert',
          attrs: { 'data-key': 'compare' },
        }),
  );
}

function empty(s: ProfilerState): HTMLElement {
  if (s.status === 'missing')
    return note(
      'play_arrow',
      'The game is not running.',
      button('Start the dev server', () => send('startDevServer'), {
        attrs: { 'data-key': 'server' },
      }),
    );
  if (s.status === 'starting') return note('loading', 'The dev server is starting…');
  if (s.status === 'waiting')
    return note('open_in_new', 'Open the game in a browser: measuring starts with it.');
  return s.status === 'running' ? loader('Measuring') : note('play_arrow', 'Nothing is gathered.');
}

function view(): void {
  if (!state) return;
  const s = state;
  const seconds = `${Math.round(s.seconds)} s`;
  render(
    pageTitle(
      'Profiler',
      s.mode === 'file'
        ? `${s.file} · ${new Date(s.date!).toLocaleString()} · ${seconds}`
        : s.status === 'running'
          ? `${s.game ?? ''} · ${seconds} gathered`
          : (s.game ?? ''),
    ),
    s.error && note('error', s.error),
    tools(s),
    s.kept === 0
      ? empty(s)
      : [
          figures(s),
          warnings(s),
          h('section', { class: 'card prof-graph' }, canvas, readout),
          table(s),
        ],
  );
  paint();
}

connect<ProfilerState>((next) => {
  state = next;
  view();
});
