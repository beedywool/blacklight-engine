// Component preview: one .vue file in a frame, a scene's screen in its scene or any component alone,
// or a whole scene (the scene preview, same panel without the props and theme tools),
// its prop variants from the .preview.ts file, its focus states (each focusable element in turn), and
// the screen sizes it must fit. The frame renders at the device's size and is scaled to the panel,
// or zoomed: the zoom buttons and menu, Ctrl/Cmd + wheel (a trackpad pinch) around the pointer, and
// Ctrl/Cmd + =, -, 0. The game page hands over the gestures made over the component (its frame is
// of another origin, so this page does not see them).
import type { UiPreviewState } from '../src/panels';
import {
  button,
  card,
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
  select,
  send,
} from './common';
import { VISIONS, showVision } from './vision';

interface Device {
  id: string;
  label: string;
  width: number;
  height: number;
}

const ui = memory({ cycle: false, device: 'game', zoom: 'fit', portrait: false, vision: 'normal' });
let state: UiPreviewState | undefined;
let frame: HTMLIFrameElement | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
/** The scale the frame is drawn at, whether fitted or zoomed. */
let scale = 1;

/** The zoom menu's levels; the buttons and the shortcuts step through them. */
const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;

function devices(current: UiPreviewState | undefined): Device[] {
  const game = current?.resolution ?? { width: 1920, height: 1080 };
  return [
    { id: 'game', label: `Game · ${game.width} × ${game.height}`, ...game },
    { id: 'hd', label: 'HD · 1280 × 720', width: 1280, height: 720 },
    { id: 'fhd', label: 'Full HD · 1920 × 1080', width: 1920, height: 1080 },
    { id: 'qhd', label: 'QHD · 2560 × 1440', width: 2560, height: 1440 },
    { id: 'handheld', label: 'Handheld · 1280 × 800', width: 1280, height: 800 },
    { id: 'tablet', label: 'Tablet · 1180 × 820', width: 1180, height: 820 },
    { id: 'phone', label: 'Phone · 844 × 390', width: 844, height: 390 },
    { id: 'fill', label: 'Fill the panel', width: 0, height: 0 },
  ];
}

function cycle(on: boolean): void {
  ui.cycle = on;
  clearInterval(timer);
  if (!on) return;
  timer = setInterval(() => {
    const items = state?.focusables ?? [];
    if (!items.length) return;
    const current = items.findIndex((f) => f.focused);
    send('focus', { index: (current + 1) % items.length });
  }, 1200);
}

// The page is built once and only its parts are updated. Moving an iframe in the DOM reloads it:
// re-rendering the whole page on every state restarted the game, whose hello made the extension
// open the screen and push a new state, which restarted the game again (an endless reload loop).
const app = document.getElementById('app')!;
const title = h('h1', {});
const file = h('span', { class: 'muted ellipsis' });
const error = h('p', { class: 'error', role: 'alert', hidden: true });
const tools = h('div', { class: 'toolbar' });
const overlay = h('div', { class: 'preview-overlay' });
const device = h('div', { class: 'preview-device' });
showVision(device, ui.vision);
const stage = h('div', { class: 'preview-stage checker' }, device, overlay);
const status = h('p', { class: 'muted preview-status' });
const side = h('div', { class: 'stack preview-side' });
app.replaceChildren(
  pageTitle(title, file),
  error,
  tools,
  h('div', { class: 'preview-layout' }, h('div', { class: 'preview-main' }, stage, status), side),
);

const percent = (value: number) => `${Math.round(value * 100)} %`;

/** Size of the frame in CSS pixels, and the scale that fits it in the stage. */
function fit(): void {
  if (!frame) return;
  const box = stage.getBoundingClientRect();
  const all = devices(state);
  const chosen = all.find((d) => d.id === ui.device) ?? all[0]!;
  let { width, height } = chosen;
  if (chosen.id === 'fill') [width, height] = [Math.max(1, box.width), Math.max(1, box.height)];
  else if (ui.portrait) [width, height] = [height, width];
  const fitScale = Math.min((box.width - 16) / width, (box.height - 16) / height);
  scale = ui.zoom === 'fit' ? Math.max(MIN_ZOOM, fitScale) : Number(ui.zoom) || 1;
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  frame.style.transform = `scale(${scale})`;
  device.style.width = `${width * scale}px`;
  device.style.height = `${height * scale}px`;
  stage.classList.toggle('preview-stage--scroll', ui.zoom !== 'fit');
  device.dataset.scale = scale.toFixed(3);
  // The menu's "Fit" says the scale it gives, which changes with the panel's size.
  const fitLabel = tools.querySelector('[data-key="zoom"] .val');
  if (fitLabel && ui.zoom === 'fit') fitLabel.textContent = `Fit · ${percent(scale)}`;
  const scene = state?.kind === 'scene';
  status.textContent = `${Math.round(width)} × ${Math.round(height)} at ${Math.round(scale * 100)} % · ${
    state?.ready
      ? scene
        ? "saving the scene's files updates the preview; it stays in this scene"
        : "saving the component's files or its .preview.ts updates the preview"
      : scene
        ? 'waiting for the scene…'
        : 'waiting for the component…'
  }`;
}
new ResizeObserver(fit).observe(stage);

/**
 * Zooms to `next` (or back to fitting the stage), keeping the point under `anchor` (page
 * coordinates) where it is, as image viewers do; without an anchor, around the stage's center.
 */
function zoom(next: number | 'fit', anchor?: { x: number; y: number }): void {
  const before = device.getBoundingClientRect();
  const old = scale;
  ui.zoom =
    next === 'fit'
      ? 'fit'
      : String(Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next)) * 1000) / 1000);
  fit();
  if (next !== 'fit' && old > 0) {
    const box = stage.getBoundingClientRect();
    const at = anchor ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    const after = device.getBoundingClientRect();
    stage.scrollLeft += after.left + ((at.x - before.left) / old) * scale - at.x;
    stage.scrollTop += after.top + ((at.y - before.top) / old) * scale - at.y;
  }
  if (state) toolbar(state);
}

/** One step of the zoom menu in or out from the scale on screen (a fitted one included). */
function step(direction: 1 | -1, anchor?: { x: number; y: number }): void {
  const next =
    direction > 0
      ? ZOOM_STEPS.find((s) => s > scale * 1.001)
      : ZOOM_STEPS.findLast((s) => s < scale * 0.999);
  zoom(next ?? (direction > 0 ? MAX_ZOOM : MIN_ZOOM), anchor);
}

/** A wheel step (pixels, negative in): smooth for a trackpad pinch, about 10 % for a mouse notch. */
function wheel(deltaY: number, anchor: { x: number; y: number }): void {
  zoom(scale * Math.exp(-Math.max(-100, Math.min(100, deltaY)) * 0.002), anchor);
}

function shortcut(key: 'in' | 'out' | 'reset'): void {
  if (key === 'reset') zoom(1);
  else step(key === 'in' ? 1 : -1);
}

stage.addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    wheel(event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1), {
      x: event.clientX,
      y: event.clientY,
    });
  },
  { passive: false },
);
window.addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const key = ({ '=': 'in', '+': 'in', '-': 'out', _: 'out', '0': 'reset' } as const)[
    event.key as '='
  ];
  if (!key || (event.target as HTMLElement | null)?.closest?.('input, textarea')) return;
  event.preventDefault();
  shortcut(key);
});
// Gestures made over the component, from the game page in the frame (`forwardZoomGestures`).
window.addEventListener(
  'message',
  (
    event: MessageEvent<{ type?: string; deltaY?: number; x?: number; y?: number; key?: string }>,
  ) => {
    const data = event.data;
    if (!frame || event.source !== frame.contentWindow || data?.type !== 'blacklight-preview-zoom')
      return;
    if (data.key === 'in' || data.key === 'out' || data.key === 'reset') shortcut(data.key);
    else if (typeof data.deltaY === 'number') {
      const rect = frame.getBoundingClientRect();
      wheel(data.deltaY, {
        x: rect.left + (Number(data.x) || 0) * scale,
        y: rect.top + (Number(data.y) || 0) * scale,
      });
    }
  },
);

function toolbar(current: UiPreviewState): void {
  const zooms = [
    { value: 'fit', label: ui.zoom === 'fit' ? `Fit · ${percent(scale)}` : 'Fit' },
    ...ZOOM_STEPS.map((s) => ({ value: String(s), label: percent(s) })),
  ];
  // A zoom reached with the wheel is between two levels: the menu shows it as it is.
  if (ui.zoom !== 'fit' && !ZOOM_STEPS.includes(Number(ui.zoom))) {
    const above = zooms.findIndex((z) => z.value !== 'fit' && Number(z.value) > Number(ui.zoom));
    zooms.splice(above < 0 ? zooms.length : above, 0, {
      value: ui.zoom,
      label: percent(Number(ui.zoom)),
    });
  }
  keepFocus(tools, () =>
    tools.replaceChildren(
      select({
        key: 'device',
        label: 'Screen size',
        compact: true,
        options: devices(current).map((d) => ({ value: d.id, label: d.label })),
        value: ui.device,
        onChange: (value) => ((ui.device = value), fit(), toolbar(current)),
      }),
      iconButton('screen_rotation', ui.portrait ? 'Landscape' : 'Portrait', () => {
        ui.portrait = !ui.portrait;
        fit();
        toolbar(current);
      }),
      mobileButton(current),
      h(
        'div',
        { class: 'icon-group', role: 'group', 'aria-label': 'Zoom' },
        iconButton('zoom_out', 'Zoom out (Ctrl + -)', () => step(-1)),
        iconButton('zoom_in', 'Zoom in (Ctrl + =)', () => step(1)),
      ),
      select({
        key: 'zoom',
        label: 'Zoom',
        tip: 'Zoom: Ctrl + wheel, Ctrl + 0 for 100 %',
        compact: true,
        options: zooms,
        value: ui.zoom,
        onChange: (value) => zoom(value === 'fit' ? 'fit' : Number(value)),
      }),
      select({
        key: 'vision',
        label: 'Seen with',
        tip: 'See the colors as a color-blind player does',
        compact: true,
        options: VISIONS.map(({ value, label }) => ({ value, label })),
        value: ui.vision,
        onChange: (value) => ((ui.vision = value), showVision(device, value), toolbar(current)),
      }),
      h('span', { class: 'grow' }),
      group(
        'Frame',
        iconButton('refresh', 'Reload the frame', () => {
          if (frame) frame.src = frame.dataset.url ?? frame.src;
        }),
        iconButton('open_in_new', 'Open in the browser', () => send('openInBrowser')),
      ),
    ),
  );
  tools.hidden = !current.url;
}

/**
 * Mobile view: the frame reloads as a touch screen (touch points, coarse pointer) and takes a phone's
 * size; off, it goes back to the game's size.
 */
function mobileButton(current: UiPreviewState): HTMLButtonElement {
  const on = current.touch === true;
  return iconButton(
    'smartphone',
    on ? 'Mobile view: on' : 'Mobile view: show it as on a touch screen',
    () => {
      if (!on && !['phone', 'tablet'].includes(ui.device)) ui.device = 'phone';
      if (on && ['phone', 'tablet'].includes(ui.device)) ui.device = 'game';
      fit();
      toolbar(current);
      send('touch', { touch: !on });
    },
    { pressed: on },
  );
}

/** What covers the stage when no component shows: never a blank panel. It fades in and out. */
function cover(current: UiPreviewState): void {
  const message = (name: Parameters<typeof note>[0], text: string, ...extra: Node[]) => {
    overlay.replaceChildren(note(name, text, ...extra));
    overlay.classList.remove('gone');
    overlay.removeAttribute('aria-hidden');
  };
  const what = current.kind === 'scene' ? 'scene' : 'component';
  if (current.devServer === 'starting') message('loading', 'Starting the dev server…');
  else if (!current.url || current.devServer === 'missing')
    message(
      'link_off',
      current.url
        ? `The dev server stopped. The ${what} shows again as soon as it runs.`
        : 'The preview runs the real game: no dev server runs for this game.',
      h(
        'div',
        { class: 'actions' },
        button('Start the dev server', () => send('startDevServer'), {
          style: 'filled',
          icon: 'play_arrow',
        }),
      ),
      h('p', { class: 'muted small' }, 'Or run blacklight dev in the game folder.'),
    );
  else if (current.error && !current.ready)
    message(
      'error',
      `The ${what} could not be shown.`,
      h(
        'div',
        { class: 'actions' },
        button('Try again', () => send('reopen'), { icon: 'refresh' }),
      ),
    );
  else if (!current.ready) message('loading', `Loading the ${what}…`);
  else {
    overlay.classList.add('gone');
    overlay.setAttribute('aria-hidden', 'true');
  }
  stage.classList.toggle('preview-stage--empty', !current.url);
}

function view(): void {
  if (!state) return;
  title.textContent =
    state.kind === 'scene' ? `Preview · scene ${state.screen}` : `Preview · ${state.screen}`;
  file.textContent = state.file;
  error.textContent = state.error ?? '';
  error.hidden = !state.error;
  if (state.url && frame?.dataset.url !== state.url) {
    frame?.remove();
    frame = h('iframe', {
      src: state.url,
      'data-url': state.url,
      // The frame's accessible name (Chromium shows no tooltip for a frame's title).
      title:
        state.kind === 'scene' ? `Preview of scene ${state.screen}` : `Preview of ${state.screen}`,
    });
    device.append(frame);
  } else if (!state.url && frame) {
    frame.remove();
    frame = undefined;
  }
  device.hidden = !frame;
  toolbar(state);
  cover(state);
  fit();
  sidebar(state);
}

function sidebar(current: UiPreviewState): void {
  const empty = current.ready ? 'No focusable element on the top screen.' : 'Waiting for the game.';
  keepFocus(side, () =>
    side.replaceChildren(
      ...(current.kind === 'scene'
        ? [
            card(
              { icon: 'movie', title: 'Scene' },
              h(
                'p',
                { class: 'muted small' },
                `The scene ${current.screen} runs as in the game, but stays here: goto() does nothing in a preview.`,
              ),
            ),
          ]
        : [card({ icon: 'tune', title: 'Props' }, ...props(current)), display(current)].filter(
            (c): c is HTMLElement => c !== null,
          )),
      card(
        {
          icon: 'keyboard',
          title: 'Focus states',
          actions: [iconButton('refresh', 'Read the focus states again', () => send('refresh'))],
        },
        current.focusables.length === 0
          ? h('p', { class: 'muted small' }, empty)
          : h(
              'div',
              { class: 'linked' },
              current.focusables.map((f) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: `item st${f.focused ? ' selected' : ''}`,
                    'aria-pressed': String(f.focused),
                    onclick: () => send('focus', { index: f.index }),
                  },
                  h('span', { class: 'count' }, String(f.index)),
                  h('span', { class: 'grow ellipsis' }, f.label),
                  f.focused && icon('check', { size: 18 }),
                ),
              ),
            ),
        h(
          'div',
          { class: 'actions' },
          button(
            ui.cycle ? 'Stop cycling' : 'Cycle states',
            () => (cycle(!ui.cycle), sidebar(current)),
            {
              style: ui.cycle ? 'filled' : 'tonal',
              icon: ui.cycle ? 'stop' : 'play_arrow',
              disabled: current.focusables.length === 0,
            },
          ),
        ),
      ),
    ),
  );
}

/** How a component shows: in its scene or alone, its theme, what is behind it. */
function display(current: UiPreviewState): HTMLElement | null {
  const parts: HTMLElement[] = [];
  if (current.scene)
    parts.push(
      segmented({
        key: 'mode',
        label: 'Show the component',
        options: [
          { value: 'scene', label: `In ${current.scene}` },
          { value: 'alone', label: 'Alone' },
        ],
        value: current.mode,
        onChange: (mode) => send('mode', { mode }),
      }),
    );
  if (current.themes.length > 1)
    parts.push(
      select({
        key: 'theme',
        label: 'Theme',
        options: current.themes.map((t) => ({ value: t, label: t })),
        value: current.theme ?? current.themes[0]!,
        onChange: (theme) => send('theme', { theme }),
      }),
    );
  if (current.mode === 'alone')
    parts.push(
      h('span', { class: 'muted small' }, 'Background'),
      segmented({
        key: 'background',
        label: 'Background',
        options: [
          { value: 'checker', label: 'Checker' },
          { value: 'white', label: 'White' },
          { value: 'black', label: 'Black' },
        ],
        value: current.background ?? 'checker',
        onChange: (background) => send('background', { background }),
      }),
    );
  return parts.length ? card({ icon: 'visibility', title: 'Display' }, ...parts) : null;
}

/** The `.preview.ts` file: its variants, or how to create one. */
function props(current: UiPreviewState): HTMLElement[] {
  const text = (value: string) => h('p', { class: 'muted small' }, value);
  if (!current.ready) return [text('Waiting for the game.')];
  if (current.fromScene) {
    return [
      text(
        `The scene ${current.scene} opened the component with its own props. Show it alone to use ${current.previewFile ?? 'a preview file'}.`,
      ),
    ];
  }
  if (!current.hasPreviewFile) {
    return [
      text(
        (current.placeholders ?? []).length > 0
          ? `No ${current.previewFile ?? 'preview file'}: placeholder values for ${(current.placeholders ?? []).join(', ')}.`
          : `No ${current.previewFile ?? 'preview file'}: the component gets no props.`,
      ),
      h(
        'div',
        { class: 'actions' },
        button('Create preview file', () => send('createPreviewFile'), {
          icon: 'note_add',
          tip: 'Writes sample values made from the prop types.',
        }),
      ),
    ];
  }
  return [
    ...(current.variants.length > 0
      ? [
          select({
            key: 'variant',
            label: 'Variant',
            options: current.variants.map((v) => ({ value: v, label: v })),
            value: current.variant ?? 'default',
            hint: `Exports of ${current.previewFile}`,
            onChange: (variant) => send('variant', { variant }),
          }),
        ]
      : []),
    ...(current.created && current.created === current.previewFile
      ? [text(`Created ${current.created} with sample props: change them to what the game shows.`)]
      : []),
    ...((current.placeholders ?? []).length > 0
      ? [
          text(
            `"${current.variant}" lacks ${(current.placeholders ?? []).join(', ')}: placeholder values.`,
          ),
        ]
      : []),
    h(
      'div',
      { class: 'actions' },
      (current.placeholders ?? []).length > 0 &&
        button('Add missing props', () => send('addMissingProps'), {
          icon: 'add',
          tip: `Adds sample values to "${current.variant}".`,
        }),
      button('Open preview file', () => send('openPreviewFile'), { icon: 'description' }),
    ),
  ];
}

// Shown before the extension's first state: the panel is never blank.
overlay.replaceChildren(note('loading', 'Opening the preview…'));
connect<UiPreviewState>((next) => {
  state = next;
  view();
});
if (ui.cycle) cycle(true);
