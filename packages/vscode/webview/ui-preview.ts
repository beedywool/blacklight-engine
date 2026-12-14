// Component preview: one .vue file in a frame, a scene's screen in its scene or any component alone,
// its prop variants from the .preview.ts file, its focus states (each focusable element in turn), and
// the screen sizes it must fit. The frame renders at the device's size and is scaled to the panel.
import type { UiPreviewState } from '../src/panels';
import { connect, h, memory, send } from './common';

interface Device {
  id: string;
  label: string;
  width: number;
  height: number;
}

const ui = memory({ cycle: false, device: 'game', zoom: 'fit', portrait: false });
let state: UiPreviewState | undefined;
let frame: HTMLIFrameElement | undefined;
let timer: ReturnType<typeof setInterval> | undefined;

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

const icon = (name: string, spin = false) =>
  h('span', { class: `codicon codicon-${name}${spin ? ' codicon-modifier-spin' : ''}` });

function iconButton(name: string, title: string, onclick: () => void): HTMLButtonElement {
  return h('button', { class: 'icon-button', title, 'aria-label': title, onclick }, icon(name));
}

function select(
  key: string,
  title: string,
  options: { value: string; label: string }[],
  value: string,
  onchange: (value: string) => void,
): HTMLSelectElement {
  const element = h(
    'select',
    {
      'data-key': key,
      title,
      onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value),
    },
    options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label)),
  );
  // The value itself too: a `selected` attribute is not always the selection (DOM test doubles).
  element.value = value;
  return element;
}

// The page is built once and only its parts are updated. Moving an iframe in the DOM reloads it:
// re-rendering the whole page on every state restarted the game, whose hello made the extension
// open the screen and push a new state, which restarted the game again (an endless reload loop).
const app = document.getElementById('app')!;
const title = h('h1', { class: 'grow' });
const file = h('span', { class: 'muted' });
const error = h('p', { class: 'error', hidden: true });
const tools = h('div', { class: 'toolbar' });
const overlay = h('div', { class: 'preview-overlay' });
const device = h('div', { class: 'preview-device' });
const stage = h('div', { class: 'preview-stage checker' }, device, overlay);
const status = h('p', { class: 'muted preview-status' });
const side = h('div', { class: 'card preview-side' });
app.replaceChildren(
  h('div', { class: 'row' }, title, file),
  error,
  tools,
  h('div', { class: 'preview-layout' }, h('div', { class: 'preview-main' }, stage, status), side),
);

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
  const scale = ui.zoom === 'fit' ? Math.max(0.05, fitScale) : Number(ui.zoom);
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  frame.style.transform = `scale(${scale})`;
  device.style.width = `${width * scale}px`;
  device.style.height = `${height * scale}px`;
  stage.classList.toggle('preview-stage--scroll', ui.zoom !== 'fit');
  device.dataset.scale = scale.toFixed(3);
  status.textContent = `${Math.round(width)} × ${Math.round(height)} at ${Math.round(scale * 100)} % · ${
    state?.ready
      ? "saving the component's files or its .preview.ts updates the preview"
      : 'waiting for the component…'
  }`;
}
new ResizeObserver(fit).observe(stage);

function toolbar(current: UiPreviewState): void {
  const zooms = [
    { value: 'fit', label: 'Fit' },
    { value: '0.25', label: '25 %' },
    { value: '0.5', label: '50 %' },
    { value: '1', label: '100 %' },
  ];
  const parts: Node[] = [
    select(
      'device',
      'Screen size',
      devices(current).map((d) => ({ value: d.id, label: d.label })),
      ui.device,
      (value) => ((ui.device = value), fit()),
    ),
    iconButton('arrow-swap', ui.portrait ? 'Landscape' : 'Portrait', () => {
      ui.portrait = !ui.portrait;
      fit();
    }),
    select('zoom', 'Zoom', zooms, ui.zoom, (value) => ((ui.zoom = value), fit())),
    mobileButton(current),
  ];
  if (current.scene)
    parts.push(
      h('span', { class: 'toolbar__label' }, 'Show'),
      select(
        'mode',
        'In its scene, as the game shows it, or alone',
        [
          { value: 'scene', label: `In scene ${current.scene}` },
          { value: 'alone', label: 'Alone' },
        ],
        current.mode,
        (mode) => send('mode', { mode }),
      ),
    );
  if (current.ready && !current.fromScene && current.hasPreviewFile && current.variants.length > 0)
    parts.push(
      h('span', { class: 'toolbar__label' }, 'Props'),
      select(
        'variant',
        `Variants of ${current.previewFile}`,
        current.variants.map((v) => ({ value: v, label: v })),
        current.variant ?? 'default',
        (variant) => send('variant', { variant }),
      ),
    );
  if (current.themes.length > 1)
    parts.push(
      h('span', { class: 'toolbar__label' }, 'Theme'),
      select(
        'theme',
        'UI theme',
        current.themes.map((t) => ({ value: t, label: t })),
        current.theme ?? current.themes[0]!,
        (theme) => send('theme', { theme }),
      ),
    );
  if (current.mode === 'alone')
    parts.push(
      h('span', { class: 'toolbar__label' }, 'Background'),
      select(
        'background',
        'What is behind the component',
        [
          { value: 'checker', label: 'Checkerboard' },
          { value: 'white', label: 'White' },
          { value: 'black', label: 'Black' },
        ],
        current.background ?? 'checker',
        (background) => send('background', { background }),
      ),
    );
  parts.push(
    h('span', { class: 'grow' }),
    iconButton('refresh', 'Reload the frame', () => {
      if (frame) frame.src = frame.dataset.url ?? frame.src;
    }),
    iconButton('link-external', 'Open in the browser', () => send('openInBrowser')),
  );
  tools.replaceChildren(...parts);
  tools.hidden = !current.url;
}

/**
 * Mobile view: the frame reloads as a touch screen (touch points, coarse pointer) and takes a phone's
 * size; off, it goes back to the game's size.
 */
function mobileButton(current: UiPreviewState): HTMLButtonElement {
  const on = current.touch === true;
  const button = iconButton(
    'device-mobile',
    on ? 'Mobile view (touch screen): on' : 'Mobile view: show it as on a touch screen',
    () => {
      if (!on && !['phone', 'tablet'].includes(ui.device)) ui.device = 'phone';
      if (on && ['phone', 'tablet'].includes(ui.device)) ui.device = 'game';
      fit();
      toolbar(current);
      send('touch', { touch: !on });
    },
  );
  button.classList.toggle('on', on);
  button.setAttribute('aria-pressed', String(on));
  return button;
}

/** What covers the stage when no component shows: never a blank panel. */
function cover(current: UiPreviewState): void {
  const message = (name: string, text: string, ...extra: Node[]) =>
    overlay.replaceChildren(
      h(
        'div',
        { class: 'preview-message' },
        icon(name, name === 'loading'),
        h('p', {}, text),
        ...extra,
      ),
    );
  overlay.hidden = false;
  if (current.devServer === 'starting') message('loading', 'Starting the dev server…');
  else if (!current.url)
    message(
      'debug-disconnect',
      'The preview runs the real game: no dev server runs for this game.',
      h(
        'button',
        { class: 'primary', onclick: () => send('startDevServer') },
        icon('play'),
        'Start the dev server',
      ),
      h('p', { class: 'muted' }, 'Or run `blacklight dev` in the game folder.'),
    );
  else if (current.error && !current.ready)
    message(
      'error',
      'The component could not be shown.',
      h('button', { onclick: () => send('reopen') }, icon('refresh'), 'Try again'),
    );
  else if (!current.ready) message('loading', 'Loading the component…');
  else overlay.hidden = true;
  stage.classList.toggle('preview-stage--empty', !current.url);
}

function view(): void {
  if (!state) return;
  title.textContent = `Preview · ${state.screen}`;
  file.textContent = state.file;
  error.textContent = state.error ?? '';
  error.hidden = !state.error;
  if (state.url && frame?.dataset.url !== state.url) {
    frame?.remove();
    frame = h('iframe', {
      src: state.url,
      'data-url': state.url,
      title: `Preview of ${state.screen}`,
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
  const empty = current.ready ? 'No focusable element on the top screen.' : '—';
  side.replaceChildren(
    h('h2', {}, 'Props'),
    ...props(current),
    h('h2', { style: 'margin-top:16px' }, 'Focus states'),
    ...(current.focusables.length === 0 ? [h('p', { class: 'muted' }, empty)] : []),
    h(
      'div',
      { class: 'list' },
      current.focusables.map((f) =>
        h(
          'div',
          {
            class: `list__item${f.focused ? ' selected' : ''}`,
            onclick: () => send('focus', { index: f.index }),
          },
          h('span', { class: 'badge' }, String(f.index)),
          f.label,
        ),
      ),
    ),
    h(
      'div',
      { class: 'row', style: 'margin-top:8px' },
      h(
        'button',
        {
          class: ui.cycle ? 'primary' : '',
          disabled: current.focusables.length === 0,
          onclick: () => (cycle(!ui.cycle), sidebar(current)),
        },
        icon(ui.cycle ? 'debug-stop' : 'play'),
        ui.cycle ? 'Stop cycling' : 'Cycle states',
      ),
      iconButton('refresh', 'Read the focus states again', () => send('refresh')),
    ),
  );
}

/** The `.preview.ts` file: its variants, or how to create one. */
function props(current: UiPreviewState): HTMLElement[] {
  if (!current.ready) return [h('p', { class: 'muted' }, '—')];
  if (current.fromScene) {
    return [
      h(
        'p',
        { class: 'muted' },
        `The scene ${current.scene} opened the component with its own props. Show it alone to use ${current.previewFile ?? 'a preview file'}.`,
      ),
    ];
  }
  if (!current.hasPreviewFile) {
    return [
      h(
        'p',
        { class: 'muted' },
        (current.placeholders ?? []).length > 0
          ? `No ${current.previewFile ?? 'preview file'}: placeholder values for ${(current.placeholders ?? []).join(', ')}.`
          : `No ${current.previewFile ?? 'preview file'}: the component gets no props.`,
      ),
      h(
        'button',
        { onclick: () => send('createPreviewFile') },
        icon('new-file'),
        'Create preview file',
      ),
    ];
  }
  return [
    h(
      'p',
      { class: 'muted' },
      `${current.variants.length} variant${current.variants.length === 1 ? '' : 's'}: the exports of ${current.previewFile}. Showing "${current.variant}".`,
    ),
    ...((current.placeholders ?? []).length > 0
      ? [
          h(
            'p',
            { class: 'muted' },
            `"${current.variant}" lacks ${(current.placeholders ?? []).join(', ')}: placeholder values.`,
          ),
        ]
      : []),
  ];
}

// Shown before the extension's first state: the panel is never blank.
overlay.replaceChildren(
  h('div', { class: 'preview-message' }, icon('loading', true), h('p', {}, 'Opening the preview…')),
);
connect<UiPreviewState>((next) => {
  state = next;
  view();
});
if (ui.cycle) cycle(true);
