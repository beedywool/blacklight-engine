// Sequence editor: the scene on top, under it the timeline (a ruler, tracks with their keys and
// clips) and the fields of what is selected. The page is built once: the frame with the game must
// never move in the DOM, and only the parts that changed are drawn again. A change shows at once
// and goes to the extension as one edit, which is one undo step.
import type { SequenceState } from '../src/editors/sequence';
import {
  addItem,
  addTrack,
  allItems,
  clock,
  copyItems,
  defaultLength,
  edges,
  hasLength,
  itemAt,
  itemsOf,
  itemTitle,
  lanesOf,
  moveItems,
  moveTrack,
  newItem,
  newTrack,
  pasteItems,
  refId,
  removeItems,
  removeProperty,
  removeTrack,
  round,
  rulerStep,
  sequenceDuration,
  shownLength,
  snapTimes,
  trackTitle,
  TRACK_TYPES,
  trimItems,
  updateItems,
  updateTrack,
  valueAt,
  type Edited,
  type ItemRef,
  type Lane,
  type SequenceEase,
  type SequenceFile,
  type SequenceItem,
  type SequenceTrack,
  type SequenceValue,
} from '../src/core/sequence';
import {
  button,
  card,
  connect,
  field,
  group,
  h,
  icon,
  iconButton,
  keepFocus,
  memory,
  note,
  numberInput,
  pageTitle,
  segmented,
  select,
  send,
  switchRow,
  textInput,
  toast,
  type Child,
  type IconName,
} from './common';
import { followPress, type PressHandlers } from './press';
import { easeFields } from './sequence-curve';

const ui = memory<{
  /** Pixels per second; 0 fits the sequence in the panel. */
  zoom: number;
  snap: boolean;
  selected: ItemRef[];
  /** Track whose own fields show, when no item is selected. */
  track: number | null;
  closed: number[];
  time: number;
}>({ zoom: 0, snap: true, selected: [], track: null, closed: [], time: 0 });

const MIN_ZOOM = 4;
const MAX_ZOOM = 1200;
/** Reach of the snap, in pixels. */
const REACH = 8;
const FRAME = 1 / 60;
/** Room before 0 s in pixels, so that a key there is whole. */
const LEAD = 14;

const KINDS: Record<SequenceTrack['type'], { icon: IconName; label: string; hint: string }> = {
  camera: { icon: 'movie', label: 'Camera', hint: 'Position, zoom, angle, follow, shake' },
  object: { icon: 'category', label: 'Object', hint: 'Position and properties over time' },
  animation: { icon: 'animation', label: 'Animation', hint: 'Animations of an object' },
  dialogue: { icon: 'text_fields', label: 'Dialogue', hint: 'Lines, or translation keys' },
  sound: { icon: 'bar_chart', label: 'Sounds', hint: 'Sound effects and ambiences' },
  music: { icon: 'music_note', label: 'Music', hint: 'Changes of music' },
  fade: { icon: 'format_color_fill', label: 'Fade', hint: 'Covers the scene with a color' },
  light: { icon: 'highlight', label: 'Light', hint: 'Color, intensity and radius of a light' },
  marker: { icon: 'code', label: 'Markers', hint: 'Calls functions of the game' },
};

let state: SequenceState | undefined;
let file: SequenceFile = { tracks: [] };
let version = 0;
/** A pointer holds something: states of the extension wait. */
let dragging = false;
let frame: HTMLIFrameElement | undefined;
let stageScale = 1;
let playing = false;

// ——— The page ———

const app = document.getElementById('app')!;
const title = h('h1', {}, 'Sequence');
const path = h('span', { class: 'muted ellipsis' });
const titleActions = h('div', { class: 'toolbar' });
const error = h('p', { class: 'error', role: 'alert', hidden: true });
const overlay = h('div', { class: 'preview-overlay' });
const device = h('div', { class: 'preview-device' });
const handles = h('div', { class: 'seq-handles' });
const stage = h('div', { class: 'preview-stage seq-stage' }, device, overlay);
const transport = h('div', {
  class: 'toolbar seq-transport',
  role: 'toolbar',
  'aria-label': 'Play',
});
const ruler = h('div', {
  class: 'seq-ruler',
  role: 'slider',
  tabindex: '0',
  'aria-label': 'Playhead',
  'data-key': 'playhead',
});
/** The head of the playhead, on the ruler. */
const flag = h('span', { class: 'seq-flag', 'aria-hidden': 'true' });
const corner = h('div', { class: 'seq-corner' });
const rows = h('div', { class: 'seq-rows' });
const playhead = h('div', { class: 'seq-playhead', 'aria-hidden': 'true' });
const snapLine = h('div', { class: 'seq-snapline', 'aria-hidden': 'true', hidden: true });
const marquee = h('div', { class: 'seq-marquee', 'aria-hidden': 'true', hidden: true });
const body = h(
  'div',
  { class: 'seq-body' },
  h('div', { class: 'seq-top' }, corner, ruler),
  rows,
  snapLine,
  playhead,
  marquee,
);
const scroll = h('div', { class: 'seq-scroll', role: 'region', 'aria-label': 'Timeline' }, body);
const empty = h('div', { class: 'seq-empty' });
const problems = h('div', { class: 'seq-problems' });
const side = h('div', { class: 'stack preview-side seq-side' });

device.append(handles);
app.replaceChildren(
  pageTitle(title, path, titleActions),
  error,
  h(
    'div',
    { class: 'seq-layout' },
    h(
      'div',
      { class: 'seq-main' },
      stage,
      transport,
      h('div', { class: 'card seq-card' }, scroll, empty),
      problems,
    ),
    side,
  ),
);

// ——— Time and pixels ———

const headWidth = () => corner.offsetWidth || 200;
const length = () => shownLength(file);

/** Pixels per second now. */
function pps(): number {
  if (ui.zoom > 0) return ui.zoom;
  const width = Math.max(120, scroll.clientWidth - headWidth() - LEAD - 16);
  return Math.max(MIN_ZOOM, width / length());
}

const timeAt = (clientX: number) =>
  (clientX - body.getBoundingClientRect().left - headWidth() - LEAD) / pps();

/** Place of a time on a lane or the ruler. */
const left = (time: number, scale = pps()) => LEAD + time * scale;

/** Zooms keeping what is under `clientX` (the playhead by default) where it is. */
function zoom(next: number, clientX?: number): void {
  const edge = scroll.getBoundingClientRect().left;
  const anchor = clientX ?? edge + headWidth() + left(ui.time) - scroll.scrollLeft;
  const time = timeAt(anchor);
  ui.zoom = next === 0 ? 0 : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
  timeline();
  scroll.scrollLeft = next === 0 ? 0 : left(time) - (anchor - edge - headWidth());
}

// ——— Changes ———

/** Shows a change and writes it. */
function commit(next: SequenceFile, selection?: ItemRef[]): void {
  file = next;
  version++;
  if (selection) ui.selected = selection;
  if (state) state.duration = sequenceDuration(file);
  send('edit', { sequence: file, version });
  view();
}
const apply = ({ file: next, selection }: Edited) => commit(next, selection);

function pick(refs: ItemRef[]): void {
  ui.selected = refs;
  if (refs.length > 0) ui.track = null;
  timeline();
  inspector();
}

const isSelected = (ref: ItemRef) => ui.selected.some((s) => refId(s) === refId(ref));

/** Moves the playhead, and the game with it. */
function seek(time: number, reveal = false): void {
  ui.time = round(Math.max(0, Math.min(length(), time)));
  playing = false;
  send('seek', { time: ui.time });
  placePlayhead(reveal);
  toolbar();
  inspector();
}

function toggle(): void {
  if (!state?.ready) {
    toast(
      state?.devServer === 'running'
        ? 'The game is not ready yet: see the message over the scene.'
        : 'Playing needs the game: start the dev server.',
    );
    return;
  }
  if (playing) send('stop');
  else {
    const from = ui.time >= sequenceDuration(file) - FRAME ? 0 : ui.time;
    send('play', { from });
    if (document.activeElement === document.body) scroll.focus?.();
  }
  playing = !playing;
  toolbar();
  drawHandles();
}

// ——— What the game knows ———

const objects = () => state?.info?.objects ?? [];
const nowOf = (track: SequenceTrack, property: string): SequenceValue | undefined => {
  const name = track.type === 'camera' ? 'camera' : 'target' in track ? track.target : '';
  return (
    state?.info?.values[name]?.[property] ??
    objects().find((o) => o.name === name)?.properties[property]
  );
};

function addTrackOf(type: SequenceTrack['type']): void {
  const lights = objects().filter((o) => /light/i.test(o.type));
  const used = new Set(
    file.tracks.flatMap((t) => (t.type === type && 'target' in t ? t.target : [])),
  );
  const pool =
    type === 'light'
      ? lights
      : type === 'animation'
        ? objects().filter((o) => o.animations.length > 0)
        : objects().filter((o) => !lights.includes(o));
  const target = pool.find((o) => !used.has(o.name)) ?? pool[0];
  const values = type === 'camera' ? state?.info?.values.camera : target?.properties;
  apply(
    addTrack(
      file,
      newTrack(type, {
        at: type === 'fade' ? 0 : ui.time,
        target: target?.name ?? (type === 'light' ? 'PointLight' : 'Hero'),
        ...(values && { values }),
        ...(target?.animations[0] && { animation: target.animations[0] }),
        ...(state?.sounds[0] && { audio: state.sounds[0] }),
        ...(state?.info?.markers[0] && { marker: state.info.markers[0] }),
      }),
    ),
  );
  scroll.scrollTop = scroll.scrollHeight;
}

function addAt(track: number, lane: string, time: number): void {
  const at = ui.snap ? snapped([time], []).time : time;
  const to = file.tracks[track]!;
  const now = lane.startsWith('key:') ? nowOf(to, lane.slice(4)) : undefined;
  apply(addItem(file, track, lane, newItem(file, track, lane, at, now)));
}

function snapped(times: number[], except: ItemRef[]): { time: number; by: number } {
  const grid = rulerStep(pps()) / 5;
  const fixed = [...edges(file, except), ui.time];
  const { by, line } = snapTimes(times, fixed, grid, REACH / pps());
  snapLine.hidden = line === undefined || !dragging;
  if (line !== undefined) snapLine.style.left = `${headWidth() + left(line)}px`;
  return { time: times[0]! + by, by };
}

// ——— Timeline ———

function timeline(): void {
  const scale = pps();
  const width = length() * scale;
  body.style.width = `${headWidth() + LEAD + width + 16}px`;
  drawRuler(scale, width);
  keepFocus(rows, () =>
    rows.replaceChildren(...file.tracks.map((track, index) => trackRows(track, index, scale))),
  );
  empty.hidden = file.tracks.length > 0;
  if (file.tracks.length === 0)
    empty.replaceChildren(
      note(
        'timeline',
        'No track yet. Add one for the camera, an object of the scene, a fade or a line of dialogue.',
        addMenu('add-first'),
      ),
    );
  placePlayhead();
}

function drawRuler(scale: number, width: number): void {
  const step = rulerStep(scale);
  const digits = step < 0.1 ? 2 : step < 1 ? (step === 0.25 ? 2 : 1) : 0;
  const marks: Node[] = [];
  for (let i = 0; i * step * scale <= width; i++)
    marks.push(
      h(
        'span',
        { class: 'seq-tick', style: `left:${left(i * step, scale)}px` },
        clock(i * step, digits),
      ),
    );
  ruler.replaceChildren(
    ...marks,
    h('span', {
      class: 'seq-end',
      style: `left:${left(sequenceDuration(file), scale)}px`,
      'aria-hidden': 'true',
    }),
    flag,
  );
  ruler.style.setProperty('--seq-sub', `${(step * scale) / 5}px`);
}

function placePlayhead(reveal = false): void {
  const x = left(ui.time);
  playhead.style.left = `${headWidth() + x}px`;
  flag.style.left = `${x}px`;
  ruler.setAttribute('aria-valuemin', '0');
  ruler.setAttribute('aria-valuemax', String(round(length())));
  ruler.setAttribute('aria-valuenow', String(ui.time));
  ruler.setAttribute('aria-valuetext', `${ui.time} seconds`);
  if (!reveal) return;
  const view = scroll.clientWidth - headWidth();
  if (x < scroll.scrollLeft || x > scroll.scrollLeft + view - 24)
    scroll.scrollLeft = Math.max(0, x - view * 0.25);
}

function trackRows(track: SequenceTrack, index: number, scale: number): HTMLElement {
  const lanes = lanesOf(track);
  const nested = 'properties' in track || track.type === 'camera';
  const closed = nested && ui.closed.includes(index);
  const name = trackTitle(track);
  const head = h(
    'div',
    { class: 'seq-head' },
    nested
      ? h(
          'button',
          {
            type: 'button',
            class: `seq-fold st${closed ? '' : ' open'}`,
            'aria-expanded': String(!closed),
            'aria-label': `${closed ? 'Show' : 'Hide'} the properties of ${name}`,
            'data-key': `fold:${index}`,
            onclick: () => {
              ui.closed = closed ? ui.closed.filter((i) => i !== index) : [...ui.closed, index];
              timeline();
            },
          },
          icon('expand_more', { size: 18 }),
        )
      : h('span', { class: 'seq-fold' }),
    h(
      'button',
      {
        type: 'button',
        class: `seq-name st${ui.track === index ? ' on' : ''}`,
        'aria-pressed': String(ui.track === index),
        'data-key': `track:${index}`,
        onclick: () => {
          ui.selected = [];
          ui.track = ui.track === index ? null : index;
          timeline();
          inspector();
        },
      },
      icon(KINDS[track.type].icon, { size: 18 }),
      h('span', { class: 'ellipsis' }, name),
    ),
    iconButton(
      track.off ? 'visibility_off' : 'visibility',
      track.off ? `${name}: off` : `${name}: on`,
      () => commit(updateTrack(file, index, { off: track.off ? undefined : true })),
      { attrs: { 'data-key': `off:${index}`, class: 'icon-btn st seq-eye' } },
    ),
  );
  return h(
    'div',
    {
      class: `seq-track${track.off ? ' off' : ''}`,
      role: 'group',
      'aria-label': `${KINDS[track.type].label}: ${name}`,
    },
    nested
      ? [
          h(
            'div',
            { class: 'seq-row' },
            head,
            h('div', { class: 'seq-lane' }, summary(track, scale)),
          ),
          !closed &&
            lanes.map((lane) =>
              h(
                'div',
                { class: 'seq-row' },
                h(
                  'div',
                  { class: 'seq-head seq-head--prop' },
                  h('span', { class: 'grow ellipsis' }, lane.label),
                  lane.kind === 'key' &&
                    h('span', { class: 'seq-now ellipsis' }, shown(valueNow(index, lane))),
                ),
                laneOf(track, index, lane, scale),
              ),
            ),
        ]
      : h('div', { class: 'seq-row' }, head, laneOf(track, index, lanes[0]!, scale)),
  );
}

/** Dots of every key of a track, on its title row. */
function summary(track: SequenceTrack, scale: number): HTMLElement[] {
  const times = new Set(lanesOf(track).flatMap((l) => itemsOf(track, l.id).map((i) => i.at)));
  return [...times].map((at) =>
    h('span', { class: 'seq-dot', style: `left:${left(at, scale)}px` }),
  );
}

const valueNow = (track: number, lane: Lane) =>
  valueAt(file, track, lane.id, ui.time, nowOf(file.tracks[track]!, lane.id.slice(4)));

function shown(value: SequenceValue | undefined): string {
  if (value === undefined) return '';
  return typeof value === 'number' ? String(Math.round(value * 100) / 100) : String(value);
}

function laneOf(track: SequenceTrack, index: number, lane: Lane, scale: number): HTMLElement {
  const items = itemsOf(track, lane.id);
  const children: Node[] = [];
  if (lane.kind === 'key')
    items.slice(0, -1).forEach((item, i) => {
      const next = items[i + 1]!;
      const still = item.ease === 'hold' || item.value === next.value;
      children.push(
        h('span', {
          class: `seq-span${still ? ' seq-span--still' : ''}`,
          style: `left:${left(item.at, scale)}px;width:${(next.at - item.at) * scale}px`,
        }),
      );
    });
  items.forEach((item, i) =>
    children.push(itemNode(track, { track: index, lane: lane.id, index: i }, item, lane, scale)),
  );
  return h('div', { class: 'seq-lane', 'data-track': index, 'data-lane': lane.id }, children);
}

function itemNode(
  track: SequenceTrack,
  ref: ItemRef,
  item: SequenceItem,
  lane: Lane,
  scale: number,
): HTMLElement {
  const id = refId(ref);
  const selected = isSelected(ref);
  const edgesToo = hasLength(track, lane.id);
  const text = itemTitle(track, item);
  const open = edgesToo && item.duration === undefined;
  const width = (item.duration ?? defaultLength(track)) * scale;
  const spoken = `${trackTitle(track)}, ${lane.label || KINDS[track.type].label}: ${text}, at ${item.at} s${
    edgesToo && item.duration ? `, ${item.duration} s long` : ''
  }`;
  // One stop of the Tab key for the timeline: arrows go from item to item.
  const entry = ui.selected[0]
    ? refId(ui.selected[0]) === id
    : allItems(file)[0] && refId(allItems(file)[0]!) === id;
  return h(
    'button',
    {
      type: 'button',
      class: `seq-item seq-${lane.kind}${selected ? ' selected' : ''}${open ? ' seq-open' : ''}${
        item.ease === 'hold' ? ' seq-hold' : ''
      }${lane.kind === 'clip' ? ` seq-clip--${track.type}` : ''}`,
      style: `left:${left(item.at, scale)}px${edgesToo ? `;width:${Math.max(6, width)}px` : ''}`,
      'data-item': id,
      'data-key': `item:${id}`,
      'aria-label': spoken,
      'aria-pressed': String(selected),
      tabindex: entry ? '0' : '-1',
    },
    lane.kind !== 'key' && h('span', { class: 'seq-text' }, text),
    edgesToo && [
      h('span', { class: 'seq-edge', 'data-edge': 'start' }),
      h('span', { class: 'seq-edge seq-edge--end', 'data-edge': 'end' }),
    ],
  );
}

const refOf = (element: Element | null): ItemRef | undefined => {
  const id = element?.closest<HTMLElement>('[data-item]')?.dataset.item;
  return id === undefined ? undefined : allItems(file).find((r) => refId(r) === id);
};

// ——— Pointer ———

/** A press that takes the timeline along near the edges of the panel. */
function follow(event: PointerEvent, handlers: PressHandlers, from?: number): void {
  followPress(
    event,
    {
      move(e) {
        dragging = true;
        const box = scroll.getBoundingClientRect();
        if (scroll.contains(event.target as Node) || event.target === ruler) {
          if (e.clientX > box.right - 24) scroll.scrollLeft += 12;
          else if (e.clientX < box.left + headWidth() + 8) scroll.scrollLeft -= 12;
        }
        handlers.move(e);
      },
      end(moved, kept) {
        dragging = false;
        snapLine.hidden = marquee.hidden = true;
        document.body.classList.remove('seq-grabbing');
        handlers.end(moved, kept);
      },
    },
    from,
  );
}

ruler.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const to = (e: PointerEvent) => {
    const time = timeAt(e.clientX);
    const reach = REACH / pps();
    const near =
      ui.snap && !e.altKey ? snapTimes([time], edges(file), rulerStep(pps()) / 5, reach).by : 0;
    seek(time + near);
  };
  ruler.focus({ preventScroll: true });
  to(event);
  follow(event, { move: to, end: () => {} }, 0);
});

rows.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const target = event.target as Element;
  const ref = refOf(target);
  if (ref) return pressItem(event, ref, target.closest<HTMLElement>('[data-edge]')?.dataset.edge);
  // A finger on an empty lane scrolls; a mouse draws a selection.
  if (target.closest('.seq-lane') && event.pointerType !== 'touch') pressLane(event);
});

function pressItem(event: PointerEvent, ref: ItemRef, edge: string | undefined): void {
  const more = event.shiftKey || event.ctrlKey || event.metaKey;
  const was = isSelected(ref);
  if (more) pick(was ? ui.selected.filter((s) => refId(s) !== refId(ref)) : [...ui.selected, ref]);
  else if (!was) pick([ref]);
  rows.querySelector<HTMLElement>(`[data-item="${CSS.escape(refId(ref))}"]`)?.focus({
    preventScroll: true,
  });
  if (more && was) return;
  event.preventDefault();

  const start = file;
  const refs = ui.selected;
  const from = event.clientX;
  const scrolled = scroll.scrollLeft;
  const base = refs.map((r) => itemAt(start, r)!);
  let last: Edited | undefined;
  document.body.classList.toggle('seq-grabbing', !edge);
  follow(event, {
    move(e) {
      let by = (e.clientX - from + scroll.scrollLeft - scrolled) / pps();
      if (ui.snap && !e.altKey) {
        // The item under the pointer leads, then the others it carries.
        const times = base.flatMap((i) => {
          const end = i.at + (i.duration ?? 0);
          if (edge) return edge === 'start' ? [i.at] : [end];
          return i.duration ? [i.at, end] : [i.at];
        });
        file = start;
        by += snapped(
          times.map((t) => t + by),
          refs,
        ).by;
      } else snapLine.hidden = true;
      last = edge ? trimItems(start, refs, edge as 'start', by) : moveItems(start, refs, by);
      file = last.file;
      ui.selected = last.selection;
      timeline();
      inspector();
      send('draft', { sequence: file });
    },
    end(moved, kept) {
      if (moved && last && kept) return apply(last);
      file = start;
      ui.selected = refs;
      if (moved) {
        send('draft', { sequence: file });
        view();
      } else if (!more && was && refs.length > 1) pick([ref]);
    },
  });
}

/** The last click on an empty lane. The first of two draws the lanes again: no `dblclick` comes. */
let clicked = { time: 0, x: 0, lane: '' };

function pressLane(event: PointerEvent): void {
  const before = event.shiftKey || event.ctrlKey || event.metaKey ? ui.selected : [];
  const box = () => body.getBoundingClientRect();
  const x = event.clientX - box().left;
  const y = event.clientY - box().top;
  const lane = (event.target as Element).closest<HTMLElement>('.seq-lane');
  follow(event, {
    move(e) {
      const b = box();
      const [left, right] = [x, e.clientX - b.left].sort((m, n) => m - n) as [number, number];
      const [top, bottom] = [y, e.clientY - b.top].sort((m, n) => m - n) as [number, number];
      marquee.hidden = false;
      Object.assign(marquee.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${right - left}px`,
        height: `${bottom - top}px`,
      });
      const inside = [...rows.querySelectorAll<HTMLElement>('[data-item]')].filter((node) => {
        const r = node.getBoundingClientRect();
        return (
          r.right >= b.left + left &&
          r.left <= b.left + right &&
          r.bottom >= b.top + top &&
          r.top <= b.top + bottom
        );
      });
      const found = inside.map((node) => refOf(node)!);
      ui.selected = [...before, ...found.filter((r) => !before.some((o) => refId(o) === refId(r)))];
      ui.track = null;
      for (const node of rows.querySelectorAll<HTMLElement>('[data-item]'))
        node.classList.toggle('selected', isSelected(refOf(node)!));
    },
    end(moved) {
      if (moved) return pick(ui.selected);
      const here = `${lane?.dataset.track}/${lane?.dataset.lane}`;
      const twice =
        event.timeStamp - clicked.time < 500 &&
        Math.abs(event.clientX - clicked.x) < 6 &&
        clicked.lane === here;
      clicked = { time: twice ? 0 : event.timeStamp, x: event.clientX, lane: here };
      if (twice && lane?.dataset.lane)
        return addAt(Number(lane.dataset.track), lane.dataset.lane, timeAt(event.clientX));
      ui.selected = before;
      const track = Number(lane?.dataset.track ?? NaN);
      ui.track = Number.isNaN(track) ? null : track;
      timeline();
      inspector();
    },
  });
}

scroll.addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
    zoom(pps() * Math.exp(-Math.max(-100, Math.min(100, delta)) * 0.004), event.clientX);
  },
  { passive: false },
);

// ——— Keyboard ———

/** The item arrows go to from the focused one. */
function neighbour(ref: ItemRef, key: string): ItemRef | undefined {
  const items = allItems(file).filter((r) => !laneHidden(r));
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const index = ref.index + (key === 'ArrowLeft' ? -1 : 1);
    return items.find((r) => refId(r) === refId({ ...ref, index }));
  }
  const lanes = [...new Set(items.map((r) => `${r.track}/${r.lane}`))];
  const lane = lanes[lanes.indexOf(`${ref.track}/${ref.lane}`) + (key === 'ArrowUp' ? -1 : 1)];
  const at = itemAt(file, ref)?.at ?? 0;
  const gap = (r: ItemRef) => Math.abs(itemAt(file, r)!.at - at);
  return items.filter((r) => `${r.track}/${r.lane}` === lane).sort((a, b) => gap(a) - gap(b))[0];
}
const laneHidden = (ref: ItemRef) =>
  ui.closed.includes(ref.track) &&
  (ref.lane.startsWith('key:') || file.tracks[ref.track]?.type === 'camera');

function focusItem(ref: ItemRef): void {
  const node = rows.querySelector<HTMLElement>(`[data-item="${CSS.escape(refId(ref))}"]`);
  node?.focus({ preventScroll: true });
  const x = left(itemAt(file, ref)?.at ?? 0);
  const view = scroll.clientWidth - headWidth();
  if (x < scroll.scrollLeft) scroll.scrollLeft = Math.max(0, x - 24);
  else if (x > scroll.scrollLeft + view - 24) scroll.scrollLeft = x - view + 80;
  node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

function remove(): void {
  if (ui.selected.length > 0) apply(removeItems(file, ui.selected));
}
function paste(): void {
  const copied = state?.copied;
  if (!copied) return toast('Nothing to paste: copy keys or clips first (Ctrl+C).');
  const next = pasteItems(file, copied, ui.time, ui.track ?? ui.selected[0]?.track);
  if (next.selection.length === 0)
    return toast(`Nothing here takes a ${copied.items[0]?.type ?? ''} item: add that track first.`);
  apply(next);
}
function copy(): void {
  if (ui.selected.length === 0) return;
  const copied = copyItems(file, ui.selected);
  if (state) state.copied = copied;
  send('copy', { copied });
}
/** A key on each property of the track at hand, where the playhead is. */
function addHere(): void {
  const track = ui.track ?? ui.selected[0]?.track;
  if (track === undefined) return toast('Select a track or a key first.');
  const selected = ui.selected.find((s) => s.track === track)?.lane;
  let next: Edited = { file, selection: [] };
  const added: string[] = [];
  for (const lane of lanesOf(file.tracks[track]!)) {
    if (
      selected ? lane.id !== selected : lane.kind === 'clip' && 'properties' in file.tracks[track]!
    )
      continue;
    const there = itemsOf(next.file.tracks[track], lane.id).some(
      (i) => Math.abs(i.at - ui.time) < 0.0005,
    );
    if (lane.kind === 'key' && there) continue;
    const now = lane.id.startsWith('key:')
      ? nowOf(file.tracks[track]!, lane.id.slice(4))
      : undefined;
    const one = addItem(
      next.file,
      track,
      lane.id,
      newItem(next.file, track, lane.id, ui.time, now),
    );
    next = { file: one.file, selection: [...next.selection, ...one.selection] };
    added.push(lane.id);
  }
  if (added.length === 0) return toast('There is a key at the playhead already.');
  apply(next);
}

function duplicate(): void {
  if (ui.selected.length === 0) return;
  const spans = ui.selected.map((r) => {
    const item = itemAt(file, r)!;
    return [item.at, item.at + (item.duration ?? rulerStep(pps()) / 5)] as const;
  });
  const start = Math.min(...spans.map(([from]) => from));
  const end = Math.max(...spans.map(([, to]) => to));
  apply(pasteItems(file, copyItems(file, ui.selected), start + Math.max(0.05, end - start)));
}

function nudge(item: ItemRef, by: number): void {
  const refs = ui.selected.length > 0 ? ui.selected : [item];
  const next = moveItems(file, refs, by);
  const lead = next.selection[refs.findIndex((r) => refId(r) === refId(item))];
  apply(next);
  if (lead) focusItem(lead);
}

function walk(item: ItemRef, key: string, more: boolean): void {
  const next = neighbour(item, key);
  if (!next) return;
  pick(more ? [...ui.selected.filter((s) => refId(s) !== refId(next)), next] : [next]);
  focusItem(next);
}

/** With Ctrl or Cmd. */
const COMMANDS: Record<string, () => void> = {
  c: copy,
  x: () => {
    copy();
    remove();
  },
  v: paste,
  a: () => pick(allItems(file)),
  d: duplicate,
  '=': () => zoom(pps() * 1.5),
  '+': () => zoom(pps() * 1.5),
  '-': () => zoom(pps() / 1.5),
  '0': () => zoom(0),
};

const KEYS: Record<string, () => void> = {
  Delete: remove,
  Backspace: remove,
  Home: () => seek(0, true),
  End: () => seek(sequenceDuration(file), true),
  ',': () => seek(ui.time - FRAME, true),
  '.': () => seek(ui.time + FRAME, true),
  k: addHere,
  s: () => {
    ui.snap = !ui.snap;
    toolbar();
  },
  f: () => zoom(0),
  Escape: () => {
    ui.track = null;
    pick([]);
  },
};

/** What a key does where the focus is, or nothing. */
function shortcut(event: KeyboardEvent, target: HTMLElement): (() => void) | undefined {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  // Ctrl+Shift+… are VS Code's (redo, the command palette).
  if (event.ctrlKey || event.metaKey) return event.shiftKey ? undefined : COMMANDS[key];
  const item = refOf(target);
  const back = key === 'ArrowLeft';
  const sideways = back || key === 'ArrowRight';
  if (item && sideways && event.altKey)
    return () => nudge(item, (back ? -1 : 1) * (event.shiftKey ? 0.5 : 0.05));
  if (event.altKey) return undefined;
  if (item && key.startsWith('Arrow')) return () => walk(item, key, event.shiftKey);
  if (sideways && [ruler, scroll, document.body].includes(target))
    return () => seek(ui.time + (back ? -1 : 1) * (event.shiftKey ? 1 : 0.1), true);
  // On another button, Space presses it.
  if (key === ' ') return target.closest('button') && !item ? undefined : toggle;
  return KEYS[key];
}

window.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement;
  if (event.defaultPrevented || !state?.sequence) return;
  if (target.closest?.('input, textarea, [role="combobox"], [role="listbox"], .seq-curve')) return;
  const run = shortcut(event, target);
  if (!run) return;
  event.preventDefault();
  run();
});
// Space releases on an item would click it.
rows.addEventListener('keyup', (event) => {
  if (event.key === ' ' && refOf(event.target as Element)) event.preventDefault();
});
// Enter on an item selects it, as a click of a screen reader does.
rows.addEventListener('click', (event) => {
  const ref = event.detail === 0 ? refOf(event.target as Element) : undefined;
  if (!ref) return;
  pick([ref]);
  focusItem(ref);
});

// ——— The scene ———

/** Fits the frame in the stage, at the game's size. */
function fit(): void {
  const size = state?.resolution ?? { width: 16, height: 9 };
  const box = stage.getBoundingClientRect();
  stageScale = Math.max(
    0.02,
    Math.min((box.width - 16) / size.width, (box.height - 16) / size.height),
  );
  device.style.width = `${size.width * stageScale}px`;
  device.style.height = `${size.height * stageScale}px`;
  if (frame) {
    frame.style.width = `${size.width}px`;
    frame.style.height = `${size.height}px`;
    frame.style.transform = `scale(${stageScale})`;
  }
  drawHandles();
}

function scene(): void {
  if (!state) return;
  if (state.url && frame?.dataset.url !== state.url) {
    frame?.remove();
    frame = h('iframe', {
      src: state.url,
      'data-url': state.url,
      title: `Preview of scene ${state.scene}`,
      tabindex: '-1',
    });
    device.prepend(frame);
  } else if (!state.url) {
    frame?.remove();
    frame = undefined;
  }
  device.hidden = !frame;
  const game = state.where === 'game';
  stage.classList.toggle('seq-stage--game', game && state.ready);
  const message = (name: IconName | 'loading', text: string, ...extra: Node[]) => {
    overlay.replaceChildren(note(name, text, ...extra));
    overlay.classList.remove('gone');
  };
  if (state.devServer === 'starting') message('loading', 'Starting the dev server…');
  else if (state.devServer === 'missing')
    message(
      'link_off',
      'The scene shows here while the dev server runs. The timeline can be edited without it.',
      h(
        'div',
        { class: 'actions' },
        button('Start the dev server', () => send('startDevServer'), {
          style: 'filled',
          icon: 'play_arrow',
        }),
      ),
    );
  else if (state.problem)
    message(
      'error',
      state.problem,
      h(
        'div',
        { class: 'actions' },
        button('Try again', () => send('reopen'), { icon: 'refresh' }),
      ),
    );
  else if (!state.ready)
    message('loading', game ? 'Waiting for the game…' : `Loading the scene ${state.scene}…`);
  else if (game)
    message('smartphone', `The playhead moves the running game, held in ${state.scene}.`);
  else overlay.classList.add('gone');
  fit();
}

/** Handles over the objects the sequence moves, to put them somewhere by hand. */
function drawHandles(): void {
  const places = state?.info?.places ?? {};
  const free = !!frame && !!state?.ready && !playing;
  const active = ui.track ?? ui.selected[0]?.track;
  handles.replaceChildren(
    ...(free ? file.tracks : []).flatMap((track, index) => {
      if (track.type !== 'object' || track.off || !places[track.target]) return [];
      if (!track.properties.x && !track.properties.y) return [];
      const at = places[track.target]!;
      const handle = h(
        'button',
        {
          type: 'button',
          class: `seq-handle${active === index ? ' selected' : ''}`,
          style: `left:${at.x * stageScale}px;top:${at.y * stageScale}px`,
          'aria-label': `Move ${track.target}: drag it, or use the arrow keys`,
          'data-key': `handle:${index}`,
          onkeydown: (event: KeyboardEvent) => {
            const way = {
              ArrowLeft: [-1, 0],
              ArrowRight: [1, 0],
              ArrowUp: [0, -1],
              ArrowDown: [0, 1],
            }[event.key];
            if (!way) return;
            event.preventDefault();
            event.stopPropagation();
            const by = event.shiftKey ? 10 : 1;
            send('place', {
              track: index,
              x: at.x + way[0]! * by,
              y: at.y + way[1]! * by,
              sequence: file,
              version: ++version,
            });
          },
          onpointerdown: (event: PointerEvent) => {
            if (event.button !== 0) return;
            event.preventDefault();
            handle.focus();
            ui.selected = [];
            ui.track = index;
            timeline();
            inspector();
            const box = handles.getBoundingClientRect();
            const point = (e: PointerEvent) => ({
              x: (e.clientX - box.left) / stageScale,
              y: (e.clientY - box.top) / stageScale,
            });
            let last: { x: number; y: number } | undefined;
            handles.classList.add('active');
            follow(event, {
              move(e) {
                last = point(e);
                handle.style.left = `${last.x * stageScale}px`;
                handle.style.top = `${last.y * stageScale}px`;
                send('place', { track: index, ...last, sequence: file, draft: true });
              },
              end(moved, kept) {
                handles.classList.remove('active');
                if (moved && last && kept)
                  send('place', { track: index, ...last, sequence: file, version: ++version });
                else if (moved) send('draft', { sequence: file });
              },
            });
          },
        },
        h('span', {}, track.target),
      );
      return [handle];
    }),
  );
}

new ResizeObserver(fit).observe(stage);
new ResizeObserver(() => !dragging && state && timeline()).observe(scroll);

// ——— Toolbars ———

function addMenu(key: string): HTMLElement {
  return select({
    key,
    label: 'Add a track',
    compact: true,
    placeholder: 'Add track',
    options: TRACK_TYPES.map((t) => ({ value: t, label: KINDS[t].label, hint: KINDS[t].hint })),
    value: '',
    onChange: (type) => addTrackOf(type as SequenceTrack['type']),
  });
}

function toolbar(): void {
  const off = !state?.sequence;
  const b = (name: IconName, label: string, key: string, act: () => void, more = {}) =>
    iconButton(name, label, act, { attrs: { 'data-key': key }, disabled: off, ...more });
  keepFocus(transport, () =>
    transport.replaceChildren(
      group(
        'Play',
        b('replay', 'Back to the start (Home)', 'home', () => seek(0, true)),
        b(
          playing ? 'pause' : 'play_arrow',
          playing ? 'Pause (Space)' : 'Play (Space)',
          'play',
          toggle,
          {
            disabled: off || !state?.ready,
          },
        ),
      ),
      h(
        'span',
        { class: 'seq-clock' },
        clock(ui.time),
        h('span', { class: 'muted' }, ` / ${clock(sequenceDuration(file))}`),
      ),
      addMenu('add-track'),
      h('span', { class: 'grow' }),
      group(
        'Edit',
        b('add', 'Add a key at the playhead (K)', 'add-key', addHere),
        b('content_copy', 'Duplicate (Ctrl+D)', 'duplicate', duplicate, {
          disabled: off || ui.selected.length === 0,
        }),
        b('delete', 'Delete (Del)', 'delete', remove, {
          disabled: off || ui.selected.length === 0,
        }),
      ),
      group(
        'History',
        b('undo', 'Undo (Ctrl+Z)', 'undo', () => send('undo')),
        b('redo', 'Redo (Ctrl+Shift+Z)', 'redo', () => send('redo')),
      ),
      b(
        'grid_on',
        'Snap to keys, clips and the ruler (S); Alt while dragging does without',
        'snap',
        () => ((ui.snap = !ui.snap), toolbar()),
        { pressed: ui.snap },
      ),
      group(
        'Zoom',
        b('zoom_out', 'Zoom out (Ctrl + -)', 'zoom-out', () => zoom(pps() / 1.5)),
        b('zoom_in', 'Zoom in (Ctrl + =)', 'zoom-in', () => zoom(pps() * 1.5)),
        b('fit_screen', 'Show everything (F)', 'fit', () => zoom(0)),
      ),
    ),
  );
}

function head(): void {
  if (!state) return;
  const { scenes, scene: current } = state;
  keepFocus(titleActions, () =>
    titleActions.replaceChildren(
      select({
        key: 'scene',
        label: 'Scene',
        compact: true,
        options: scenes.map((s) => ({ value: s, label: s })),
        value: current,
        tip: 'Scene the sequence is previewed in',
        onChange: (value) => send('scene', { scene: value }),
      }),
      segmented({
        key: 'where',
        label: 'What the playhead moves',
        options: [
          { value: 'scene', label: 'Preview' },
          { value: 'game', label: 'Game' },
        ],
        value: state!.where,
        onChange: (where) => send('where', { where }),
      }),
      iconButton('data_object', 'Open as text', () => send('openText')),
    ),
  );
}

// ——— Fields of the selection ———

function inspector(): void {
  const track = ui.track !== null ? file.tracks[ui.track] : undefined;
  const refs = ui.selected.filter((r) => itemAt(file, r));
  keepFocus(side, () =>
    side.replaceChildren(
      refs.length === 1
        ? itemCard(refs[0]!)
        : refs.length > 1
          ? manyCard(refs)
          : track
            ? trackCard(track, ui.track!)
            : helpCard(),
    ),
  );
}

const targets = () => objects().map((o) => o.name);

/** A name of the game: from a menu when the game is there to list them, else typed. */
function nameField(
  key: string,
  label: string,
  value: string | undefined,
  known: string[],
  onChange: (value: string | undefined) => void,
  none?: string,
): HTMLElement {
  if (known.length === 0)
    return field(
      label,
      textInput(key, value, (v) => onChange(v.trim() || undefined)),
    );
  const options = [...new Set(known)].map((v) => ({ value: v, label: v }));
  if (value && !known.includes(value)) options.unshift({ value, label: `${value} (not found)` });
  if (none) options.unshift({ value: '', label: none });
  return select({
    key,
    label,
    options,
    value: value ?? '',
    onChange: (v) => onChange(v || undefined),
  });
}

const row = (...children: Child[]) => h('div', { class: 'cols' }, children);

function valueField(
  ref: ItemRef,
  item: SequenceItem,
  set: (f: Record<string, unknown>) => void,
): Child {
  const track = file.tracks[ref.track]!;
  const property = ref.lane.slice(4);
  const now = valueAt(file, ref.track, ref.lane, item.at, nowOf(track, property)) ?? 0;
  const kind = typeof (item.value ?? now);
  const start = switchRow({
    key: 'from-here',
    label: 'From where it is',
    hint: 'The value the property has when the sequence gets there',
    checked: item.value === undefined,
    onChange: (on) => set({ value: on ? undefined : now }),
  });
  const first = ref.index === 0 && track.type !== 'fade';
  if (item.value === undefined) return start;
  const hex = typeof item.value === 'string' && /^#[0-9a-f]{6}$/i.test(item.value);
  const control =
    kind === 'boolean'
      ? switchRow({
          key: 'value',
          label: property,
          checked: item.value === true,
          onChange: (value) => set({ value }),
        })
      : kind === 'number' && !hex
        ? field(
            track.type === 'fade' ? 'Opacity' : property,
            numberInput('value', Number(item.value), (v) => v !== undefined && set({ value: v }), {
              step:
                /alpha|scale|zoom|opacity|intensity/.test(property) || track.type === 'fade'
                  ? 0.1
                  : 1,
              ...(track.type === 'fade' && { min: 0, max: 1 }),
            }),
          )
        : h(
            'div',
            { class: 'seq-color' },
            hex && h('span', { class: 'seq-swatch', style: `background:${String(item.value)}` }),
            field(
              property,
              textInput('value', String(item.value), (value) => set({ value })),
            ),
          );
  return [control, first && start];
}

function itemCard(ref: ItemRef): HTMLElement {
  const track = file.tracks[ref.track]!;
  const item = itemAt(file, ref)!;
  const set = (fields: Record<string, unknown>) => apply(updateItems(file, [ref], fields));
  const str = (key: string) => item[key] as string | undefined;
  const num = (
    key: string,
    label: string,
    options: { step?: number; min?: number; max?: number } = {},
  ) =>
    field(
      label,
      numberInput(key, item[key] as number | undefined, (v) => set({ [key]: v }), {
        step: 0.1,
        min: 0,
        ...options,
      }),
    );
  const time = field(
    'Time',
    numberInput('at', item.at, (v) => v !== undefined && set({ at: v }), { step: 0.05, min: 0 }),
  );
  const isKey = ref.lane.startsWith('key:') || ref.lane === 'keys';
  const fields: Child[] = [];
  if (isKey) {
    const last = ref.index === itemsOf(track, ref.lane).length - 1;
    fields.push(time, valueField(ref, item, set));
    if (!last)
      fields.push(easeFields(item.ease as SequenceEase | undefined, (ease) => set({ ease })));
  } else if (ref.lane === 'clips' && track.type !== 'music')
    fields.push(row(time, num('duration', 'Length', { step: 0.05 })));
  else fields.push(time);
  const animations =
    'target' in track ? (objects().find((o) => o.name === track.target)?.animations ?? []) : [];
  const sounds = state?.sounds ?? [];
  if (!isKey)
    switch (track.type) {
      case 'camera':
        fields.push(
          nameField(
            'follow',
            'Follow',
            str('follow'),
            targets(),
            (follow) => set({ follow }),
            'Nothing',
          ),
          item.follow !== undefined && num('lerp', 'Speed (0 to 1)', { max: 1, step: 0.05 }),
          num('shake', 'Shake (pixels)', { step: 1 }),
        );
        break;
      case 'animation':
        fields.push(
          nameField('play', 'Animation', str('play'), animations, (play) => play && set({ play })),
          num('speed', 'Speed', { min: 0.05 }),
          nameField('then', 'Then', str('then'), animations, (then) => set({ then }), 'Goes on'),
        );
        break;
      case 'sound':
        fields.push(
          nameField('sound', 'Sound', str('sound'), sounds, (sound) => sound && set({ sound })),
          row(num('volume', 'Volume', { max: 1 }), num('rate', 'Rate', { min: 0.05 })),
          num('fade', 'Fade (seconds)'),
          select({
            key: 'bus',
            label: 'Volume bus',
            value: str('bus') ?? 'sfx',
            options: ['sfx', 'voice', 'ui'].map((v) => ({ value: v, label: v })),
            onChange: (bus) => set({ bus: bus === 'sfx' ? undefined : bus }),
          }),
          switchRow({
            key: 'loop',
            label: 'Repeat',
            hint: 'Until the end of the clip, or of the sequence',
            checked: item.loop === true,
            onChange: (on) => set({ loop: on || undefined }),
          }),
        );
        break;
      case 'music':
        fields.push(
          switchRow({
            key: 'silence',
            label: 'Stop the music',
            checked: item.music === null,
            onChange: (on) => set({ music: on ? null : (sounds[0] ?? 'music') }),
          }),
          item.music !== null &&
            nameField('music', 'Music', str('music'), sounds, (music) => music && set({ music })),
          row(
            num('fade', 'Cross-fade (s)'),
            item.music !== null && num('volume', 'Volume', { max: 1 }),
          ),
        );
        break;
      case 'dialogue':
        fields.push(
          field(
            'Text, or translation key',
            h(
              'textarea',
              {
                rows: 3,
                'data-key': 'text',
                onchange: (e: Event) => set({ text: (e.target as HTMLTextAreaElement).value }),
              },
              str('text') ?? '',
            ),
          ),
          field(
            'Speaker',
            textInput('speaker', str('speaker'), (v) => set({ speaker: v.trim() || undefined })),
          ),
          field(
            'Portrait',
            textInput(
              'portrait',
              str('portrait'),
              (v) => set({ portrait: v.trim() || undefined }),
              {
                placeholder: 'mira happy',
              },
            ),
          ),
          nameField('voice', 'Voice', str('voice'), sounds, (voice) => set({ voice }), 'None'),
          switchRow({
            key: 'wait',
            label: 'Wait for the player',
            hint: 'The sequence stops at the end of the line until it is read',
            checked: item.wait !== false,
            onChange: (on) => set({ wait: on ? undefined : false }),
          }),
        );
        break;
      case 'marker':
        fields.push(
          field(
            'Function',
            textInput('call', str('call'), (v) => v.trim() && set({ call: v.trim() })),
            'A name in the markers option of playSequence()',
          ),
          field(
            'Data (JSON)',
            textInput('data', item.data ? JSON.stringify(item.data) : '', (v) => {
              try {
                const data = v.trim() ? (JSON.parse(v) as unknown) : undefined;
                if (
                  data !== undefined &&
                  (typeof data !== 'object' || data === null || Array.isArray(data))
                )
                  throw new Error('not an object');
                set({ data });
              } catch {
                toast('Data is a JSON object of plain values, such as { "slow": true }.', true);
              }
            }),
          ),
        );
        break;
    }
  return card(
    {
      icon: isKey ? 'timeline' : KINDS[track.type].icon,
      title: isKey ? 'Key' : KINDS[track.type].label,
    },
    (isKey || trackTitle(track) !== KINDS[track.type].label) &&
      h(
        'p',
        { class: 'muted small' },
        isKey && ref.lane !== 'keys'
          ? `${trackTitle(track)} · ${ref.lane.slice(4)}`
          : trackTitle(track),
      ),
    fields,
    h('div', { class: 'actions' }, button('Delete', remove, { style: 'text', icon: 'delete' })),
  );
}

function manyCard(refs: ItemRef[]): HTMLElement {
  const keys = refs.filter((r) => r.lane.startsWith('key:') || r.lane === 'keys');
  const start = Math.min(...refs.map((r) => itemAt(file, r)!.at));
  const eases = new Set(keys.map((r) => JSON.stringify(itemAt(file, r)!.ease ?? 'easeInOut')));
  return card(
    { icon: 'select_all', title: `${refs.length} selected` },
    field(
      'Start',
      numberInput(
        'start',
        start,
        (v) => v !== undefined && apply(moveItems(file, refs, v - start)),
        {
          step: 0.05,
          min: 0,
        },
      ),
    ),
    keys.length > 0 &&
      easeFields(
        eases.size === 1 ? (JSON.parse([...eases][0]!) as SequenceEase) : undefined,
        (ease) => apply({ file: updateItems(file, keys, { ease }).file, selection: refs }),
        eases.size > 1,
      ),
    h('div', { class: 'actions' }, button('Delete', remove, { style: 'text', icon: 'delete' })),
  );
}

function trackCard(track: SequenceTrack, index: number): HTMLElement {
  const set = (fields: Record<string, unknown>) => commit(updateTrack(file, index, fields));
  const fields: Child[] = [];
  if ('target' in track) {
    const known =
      track.type === 'animation'
        ? objects()
            .filter((o) => o.animations.length > 0)
            .map((o) => o.name)
        : targets();
    fields.push(
      nameField('target', 'Object', track.target, known, (target) => target && set({ target })),
    );
  }
  fields.push(
    field(
      'Name',
      textInput('name', track.name, (v) => set({ name: v.trim() || undefined }), {
        placeholder: trackTitle({ ...track, name: undefined } as unknown as SequenceTrack),
      }),
    ),
  );
  if (track.type === 'object' || track.type === 'light' || track.type === 'camera') {
    const have = new Set(Object.keys(track.properties ?? {}));
    const known =
      track.type === 'camera'
        ? ['x', 'y', 'zoom', 'angle']
        : Object.keys(
            objects().find((o) => o.name === track.target)?.properties ?? {
              x: 0,
              y: 0,
              alpha: 0,
              angle: 0,
              'scale.x': 0,
              'scale.y': 0,
              visible: 0,
              tint: 0,
            },
          );
    const left = known.filter((p) => !have.has(p));
    const add = (property: string) => {
      const now = nowOf(track, property);
      const value =
        now ??
        (property === 'visible'
          ? true
          : property === 'tint'
            ? '#ffffff'
            : /alpha|scale|zoom/.test(property)
              ? 1
              : 0);
      apply(addItem(file, index, `key:${property}`, { at: ui.time, value }));
    };
    fields.push(
      [...have].length > 0 &&
        h(
          'div',
          { class: 'linked' },
          [...have].map((property) =>
            h(
              'div',
              { class: 'item seq-prop' },
              h('span', { class: 'grow ellipsis' }, property),
              iconButton(
                'delete',
                `Remove ${property}`,
                () => commit(removeProperty(file, index, property)),
                {
                  attrs: { 'data-key': `remove:${property}` },
                },
              ),
            ),
          ),
        ),
      left.length > 0 &&
        select({
          key: 'add-property',
          label: 'Add a property',
          placeholder: 'Choose',
          options: left.map((p) => ({ value: p, label: p })),
          value: '',
          onChange: add,
        }),
    );
    if (track.type !== 'camera')
      fields.push(
        switchRow({
          key: 'takeControl',
          label: 'Take control',
          hint: 'Its own code stops until the sequence ends',
          checked: track.takeControl === true,
          onChange: (on) => set({ takeControl: on || undefined }),
        }),
      );
    else
      fields.push(
        !track.clips?.length &&
          h(
            'div',
            { class: 'actions' },
            button(
              'Add a follow or a shake',
              () => apply(addItem(file, index, 'clips', { at: ui.time, duration: 0.5, shake: 6 })),
              { icon: 'add' },
            ),
          ),
        switchRow({
          key: 'after',
          label: 'Give the camera back',
          hint: 'It follows again what it followed before',
          checked: track.after !== 'stay',
          onChange: (on) => set({ after: on ? undefined : 'stay' }),
        }),
      );
  }
  if (track.type === 'fade')
    fields.push(
      h(
        'div',
        { class: 'seq-color' },
        h('span', { class: 'seq-swatch', style: `background:${track.color ?? '#000000'}` }),
        field(
          'Color',
          textInput('color', track.color ?? '#000000', (v) =>
            /^#[0-9a-f]{6}$/i.test(v.trim())
              ? set({ color: v.trim() })
              : toast('A color is written #rrggbb.', true),
          ),
        ),
      ),
    );
  return card(
    { icon: KINDS[track.type].icon, title: KINDS[track.type].label },
    fields,
    h(
      'div',
      { class: 'actions' },
      group(
        'Order',
        iconButton('arrow_upward', 'Move the track up', () => reorder(index, index - 1), {
          disabled: index === 0,
          attrs: { 'data-key': 'up' },
        }),
        iconButton('arrow_downward', 'Move the track down', () => reorder(index, index + 1), {
          disabled: index === file.tracks.length - 1,
          attrs: { 'data-key': 'down' },
        }),
      ),
      button('Delete track', () => ((ui.track = null), commit(removeTrack(file, index), [])), {
        style: 'text',
        icon: 'delete',
      }),
    ),
  );
}

function reorder(from: number, to: number): void {
  ui.track = to;
  commit(moveTrack(file, from, to), []);
}

function helpCard(): HTMLElement {
  const keys: [string, string][] = [
    ['Space', 'play, pause'],
    ['K', 'key at the playhead'],
    ['Double click', 'add a key or a clip'],
    ['Alt + ← →', 'move the selection'],
    [', .', 'one frame'],
    ['Ctrl + wheel', 'zoom'],
  ];
  return card(
    { icon: 'keyboard', title: 'Keys' },
    h(
      'dl',
      { class: 'seq-keys' },
      keys.map(([k, what]) => [h('dt', {}, k), h('dd', {}, what)]),
    ),
    file.duration !== undefined || file.tracks.length > 0
      ? field(
          'Length of the sequence',
          numberInput(
            'duration',
            file.duration,
            (v) => {
              const next = { ...file };
              if (v === undefined) delete next.duration;
              else next.duration = Math.max(0, v);
              commit(next);
            },
            { step: 0.5, min: 0, placeholder: String(round(sequenceDuration(file))) },
          ),
          'Empty: until the last key or clip',
        )
      : null,
  );
}

// ——— State ———

function view(): void {
  if (!state) return;
  path.textContent = state.file;
  title.textContent = state.file
    .slice(state.file.lastIndexOf('/') + 1)
    .replace('.sequence.json', '');
  error.textContent = state.error ?? '';
  error.hidden = !state.error;
  head();
  toolbar();
  scene();
  timeline();
  inspector();
  said();
}

/** What the game found wrong in the sequence. */
function said(): void {
  const list = state?.info?.problems ?? [];
  problems.hidden = list.length === 0;
  problems.replaceChildren(
    ...list.map((text) =>
      h('p', { class: 'seq-problem' }, icon('warning', { size: 18 }), h('span', {}, text)),
    ),
  );
}

overlay.replaceChildren(note('loading', 'Opening the sequence…'));
let lastSequence = '';
connect<SequenceState>((next) => {
  const before = state;
  state = next;
  const info = next.info;
  if (info) {
    if (info.playing) ui.time = info.time;
    // The sequence got to its end: the playhead stays there.
    else if (playing && before?.info?.playing) ui.time = info.time;
    playing = info.playing || (playing && !before?.info?.playing && next.ready);
  }
  if (!next.ready) playing = false;
  if (dragging) return;
  const text = JSON.stringify(next.sequence);
  // A state from before a change that is on its way does not bring the old file back.
  const fresh = next.version >= version && !!next.sequence && text !== lastSequence;
  const same =
    before &&
    before.ready === next.ready &&
    before.error === next.error &&
    before.devServer === next.devServer &&
    before.problem === next.problem &&
    before.url === next.url &&
    before.where === next.where &&
    before.scene === next.scene;
  if (fresh) {
    file = next.sequence!;
    lastSequence = text;
    ui.selected = ui.selected.filter((r) => itemAt(file, r));
    if (ui.track !== null && !file.tracks[ui.track]) ui.track = null;
  }
  if (!same || fresh) return view();
  // Only the game moved: the playhead, the values of the properties and the handles.
  placePlayhead(playing);
  toolbar();
  drawHandles();
  said();
  if (!playing) timeline();
  if (
    JSON.stringify(before.info?.objects.map((o) => o.name)) !==
    JSON.stringify(info?.objects.map((o) => o.name))
  )
    inspector();
});
send('seek', { time: ui.time });
