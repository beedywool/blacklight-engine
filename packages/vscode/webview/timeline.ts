// UI timeline editor: one row per step on a time ruler; drag a bar to move it (sets `at`), drag
// its right edge to change the duration; the form edits the step.
import type { TimelineStep } from '../src/core/timeline';
import type { TimelineState } from '../src/editors/timeline';
import {
  button,
  card,
  connect,
  field,
  h,
  iconButton,
  levels,
  memory,
  note,
  numberInput,
  pageTitle,
  render,
  select,
  send,
  textInput,
  tip,
  type IconName,
} from './common';

const ui = memory({ selected: 0, pxPerSecond: 400 });
let state: TimelineState | undefined;

const update = (index: number, step: TimelineStep) =>
  send('edit', { edit: { op: 'update', index, step } });
const round = (n: number) => Math.round(n * 100) / 100;

function ruler(duration: number): HTMLElement {
  const marks: HTMLElement[] = [];
  for (let t = 0; t <= duration + 0.0001; t += 0.1)
    marks.push(
      h(
        'span',
        { style: `position:absolute;left:${t * ui.pxPerSecond}px` },
        // A label every 0.1 s when there is room, else every 0.5 s.
        ui.pxPerSecond >= 300 || Math.round(t * 10) % 5 === 0 ? `${round(t)}s` : '·',
      ),
    );
  return h('div', { class: 'timeline-ruler' }, marks);
}

function bar(index: number): HTMLElement {
  const row = state!.rows[index]!;
  const step = state!.timeline!.steps[index]!;
  const marker = row.duration === 0;
  const element = tip(
    h('div', {
      class: `timeline-bar${marker ? ' timeline-bar--marker' : ''}${index === ui.selected ? ' selected' : ''}`,
      style: `left:${row.start * ui.pxPerSecond}px;width:${Math.max(3, row.duration * ui.pxPerSecond)}px`,
    }),
    `${round(row.start)} s to ${round(row.start + row.duration)} s`,
  );
  element.addEventListener('mousedown', (event) => {
    ui.selected = index;
    const startX = event.clientX;
    const rect = element.getBoundingClientRect();
    const resizing = !marker && event.clientX > rect.right - 6;
    const move = (e: MouseEvent) => {
      const dt = (e.clientX - startX) / ui.pxPerSecond;
      if (resizing) element.style.width = `${Math.max(3, (row.duration + dt) * ui.pxPerSecond)}px`;
      else element.style.left = `${Math.max(0, row.start + dt) * ui.pxPerSecond}px`;
    };
    const up = (e: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      const dt = (e.clientX - startX) / ui.pxPerSecond;
      if (Math.abs(e.clientX - startX) < 2) return view();
      if (resizing && 'to' in step)
        update(index, { ...step, duration: Math.max(0, round(row.duration + dt)) });
      else update(index, { ...step, at: Math.max(0, round(row.start + dt)) });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
  return element;
}

/** `"at"` from the form: a number when it is one, else the text (`<`, `+0.1`, `label+0.2`). */
export function parseAt(text: string): number | string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  return /^\d*\.?\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
}

const KINDS: Record<string, IconName> = { to: 'animation', label: 'label', sound: 'music_note' };

function form(): HTMLElement {
  const index = ui.selected;
  const step = state?.timeline?.steps[index];
  if (!step)
    return card(
      { icon: 'tune', title: 'Step' },
      h('p', { class: 'muted small' }, 'Select a step.'),
    );
  const at = field(
    'Starts at',
    textInput('at', step.at === undefined ? '' : String(step.at), (v) =>
      update(index, { ...step, at: parseAt(v) }),
    ),
    'Seconds, <, +0.1, a label or label+0.2; empty: after the previous step',
  );
  const actions = [
    h(
      'div',
      { class: 'icon-group', role: 'group', 'aria-label': 'Order' },
      iconButton(
        'arrow_upward',
        'Move up',
        () => send('edit', { edit: { op: 'move', index, to: index - 1 } }),
        { disabled: index === 0 },
      ),
      iconButton(
        'arrow_downward',
        'Move down',
        () => send('edit', { edit: { op: 'move', index, to: index + 1 } }),
        { disabled: index === state!.rows.length - 1 },
      ),
    ),
    iconButton('delete', 'Delete the step', () => {
      ui.selected = Math.max(0, index - 1);
      send('edit', { edit: { op: 'remove', index } });
    }),
  ];
  const head = (kind: string, name: string) => ({
    icon: KINDS[kind] ?? 'tune',
    title: `${name} · step ${index}`,
    actions,
  });
  if ('to' in step) {
    const keyframes = h(
      'textarea',
      {
        'data-key': 'keyframes',
        spellcheck: 'false',
        onchange: (e: Event) => {
          const box = e.target as HTMLTextAreaElement;
          try {
            update(index, {
              ...step,
              keyframes: JSON.parse(box.value) as Record<string, unknown>,
            });
          } catch {
            box.closest('.tf')?.classList.add('invalid');
          }
        },
      },
      JSON.stringify(step.keyframes),
    );
    return card(
      head('to', 'Animation'),
      h(
        'div',
        { class: 'stack' },
        field(
          'Elements',
          textInput('to', step.to, (v) => update(index, { ...step, to: v })),
          'CSS selector inside the screen',
        ),
        field('Keyframes', keyframes, 'JSON: { "x": [-40, 0], "opacity": [0, 1] }'),
        at,
        h(
          'div',
          { class: 'pair' },
          field(
            'Duration',
            numberInput(
              'duration',
              step.duration ?? 0.3,
              (v) => update(index, { ...step, duration: v }),
              { step: 0.05, min: 0 },
            ),
            'Seconds',
          ),
          field(
            'Easing',
            textInput(
              'ease',
              Array.isArray(step.ease) ? step.ease.join(', ') : (step.ease ?? ''),
              (v) => {
                const numbers = v.split(',').map((n) => Number(n.trim()));
                update(index, {
                  ...step,
                  ease:
                    v.trim() === ''
                      ? undefined
                      : numbers.length === 4 && numbers.every((n) => !Number.isNaN(n))
                        ? numbers
                        : v.trim(),
                });
              },
            ),
            'easeOut, backOut or a cubic bezier',
          ),
        ),
      ),
    );
  }
  if ('label' in step)
    return card(
      head('label', 'Label'),
      h(
        'div',
        { class: 'stack' },
        field(
          'Name',
          textInput('label', step.label, (v) => update(index, { ...step, label: v })),
        ),
        at,
      ),
    );
  return card(
    head('sound', 'Sound'),
    h(
      'div',
      { class: 'stack' },
      field(
        'Sound',
        textInput('sound', step.sound, (v) => update(index, { ...step, sound: v })),
        'Asset key of a UI sound',
      ),
      at,
    ),
  );
}

function view(): void {
  if (!state) return;
  if (state.error || !state.timeline) {
    render(
      pageTitle('Timeline', state.file),
      card(
        { icon: 'error', title: 'This file cannot be read' },
        h('p', { class: 'error' }, `${state.error ?? 'Invalid file.'} Fix it in the text editor.`),
      ),
    );
    return;
  }
  const width = Math.max(1, state.duration + 0.3) * ui.pxPerSecond;
  render(
    pageTitle(
      'Timeline',
      `${state.file} · ${round(state.duration)} s`,
      button('Play in game', () => send('play'), {
        style: 'filled',
        icon: 'play_arrow',
        disabled: !state.live,
        tip: state.live
          ? 'Plays over the screens open in the running game.'
          : 'Start the game with blacklight dev.',
      }),
    ),
    h(
      'div',
      { class: 'toolbar' },
      button(
        'Add animation',
        () =>
          send('edit', {
            edit: {
              op: 'add',
              step: { to: '.title', keyframes: { opacity: [0, 1] }, duration: 0.3 },
            },
          }),
        { icon: 'animation' },
      ),
      button(
        'Add label',
        () => send('edit', { edit: { op: 'add', step: { label: `label-${state!.rows.length}` } } }),
        { icon: 'label' },
      ),
      button(
        'Add sound',
        () => send('edit', { edit: { op: 'add', step: { sound: 'ui-move', at: '<' } } }),
        { icon: 'music_note' },
      ),
      h('span', { class: 'grow' }),
      select({
        key: 'zoom',
        label: 'Zoom',
        compact: true,
        options: levels([100, 200, 300, 400, 600, 800, 1200], ui.pxPerSecond, (v) => `${v} px/s`),
        value: String(ui.pxPerSecond),
        onChange: (v) => ((ui.pxPerSecond = Number(v)), view()),
      }),
    ),
    h(
      'section',
      { class: 'card timeline' },
      state.rows.length === 0
        ? note('timeline', 'No steps yet: add an animation, a label or a sound.')
        : h(
            'div',
            { class: 'timeline-grid' },
            h(
              'div',
              { class: 'timeline-row' },
              h('span'),
              h('div', { style: `width:${width}px` }, ruler(state.duration)),
            ),
            state.rows.map((row, i) =>
              h(
                'div',
                { class: 'timeline-row', onclick: () => ((ui.selected = i), view()) },
                h(
                  'button',
                  {
                    type: 'button',
                    class: `item st${i === ui.selected ? ' selected' : ''}`,
                    'aria-pressed': String(i === ui.selected),
                  },
                  h('span', { class: 'chip' }, row.kind),
                  h('span', { class: 'grow ellipsis' }, row.title),
                  row.error && tip(h('span', { class: 'error' }, 'Error'), row.error),
                ),
                h('div', { class: 'timeline-track', style: `width:${width}px` }, bar(i)),
              ),
            ),
          ),
    ),
    form(),
  );
}

connect<TimelineState>((next) => {
  state = next;
  view();
});
