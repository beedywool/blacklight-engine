// Component preview: one .vue file alone in a frame (the dev server started without a scene), its
// prop variants from the .preview.ts file, and its focus states (each focusable element in turn).
import type { UiPreviewState } from '../src/panels';
import { connect, h, memory, send } from './common';

const ui = memory({ cycle: false, width: 960 });
let state: UiPreviewState | undefined;
let frame: HTMLIFrameElement | undefined;
let timer: ReturnType<typeof setInterval> | undefined;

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
const title = h('h1', { class: 'grow' });
const file = h('span', { class: 'muted' });
const error = h('p', { class: 'error', hidden: true });
const missing = h(
  'p',
  { class: 'muted', hidden: true },
  'Run `blacklight dev` in the game folder, then reopen this preview.',
);
const status = h('p', { class: 'muted' });
const stage = h('div', { style: `max-width:${ui.width}px` }, status);
const side = h('div', { class: 'card' });
const body = h(
  'div',
  { class: 'layout', style: 'grid-template-columns: minmax(0, 1fr) 260px', hidden: true },
  stage,
  side,
);
app.replaceChildren(h('div', { class: 'row' }, title, file), error, missing, body);

function view(): void {
  if (!state) return;
  title.textContent = `Preview · ${state.screen}`;
  file.textContent = state.file;
  error.textContent = state.error ?? '';
  error.hidden = !state.error;
  missing.hidden = !!state.url;
  body.hidden = !state.url;
  if (state.url && frame?.dataset.url !== state.url) {
    frame?.remove();
    frame = h('iframe', {
      src: state.url,
      'data-url': state.url,
      title: `Preview of ${state.screen}`,
    });
    stage.prepend(frame);
  }
  status.textContent = state.ready
    ? 'Saving the .vue or .preview.ts file updates the preview.'
    : 'Waiting for the component in the frame…';
  const empty = state.ready ? 'No focusable element on the top screen.' : '—';
  side.replaceChildren(
    h('h2', {}, 'Props'),
    ...props(state),
    h('h2', { style: 'margin-top:16px' }, 'Focus states'),
    ...(state.focusables.length === 0 ? [h('p', { class: 'muted' }, empty)] : []),
    h(
      'div',
      { class: 'list' },
      state.focusables.map((f) =>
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
        { class: ui.cycle ? 'primary' : '', onclick: () => (cycle(!ui.cycle), view()) },
        ui.cycle ? 'Stop cycling' : 'Cycle states',
      ),
      h('button', { onclick: () => send('refresh') }, 'Refresh'),
      h('button', { onclick: () => send('reopen') }, 'Show again'),
    ),
  );
}

/** Variant picker of the `.preview.ts` file, or how to create one. */
function props(current: UiPreviewState): HTMLElement[] {
  if (!current.ready) return [h('p', { class: 'muted' }, '—')];
  if (!current.hasPreviewFile) {
    return [
      h(
        'p',
        { class: 'muted' },
        `No ${current.previewFile ?? 'preview file'}: the component gets no props.`,
      ),
      h('button', { onclick: () => send('createPreviewFile') }, 'Create preview file'),
    ];
  }
  return [
    h(
      'select',
      {
        'data-key': 'variant',
        title: current.previewFile,
        onchange: (e: Event) => send('variant', { variant: (e.target as HTMLSelectElement).value }),
      },
      current.variants.map((v) => h('option', { value: v, selected: v === current.variant }, v)),
    ),
    h('p', { class: 'muted' }, `Variants are the exports of ${current.previewFile}.`),
  ];
}

connect<UiPreviewState>((next) => {
  state = next;
  view();
});
if (ui.cycle) cycle(true);
