// `.anim.json` editor: form on the left, live preview on the right. Every change rewrites the
// JSON document; the preview follows the document (also when it is edited as text).
import type { AnimationState } from '../src/editors/animation';
import {
  button,
  card,
  connect,
  field,
  h,
  iconButton,
  image,
  levels,
  memory,
  note,
  numberInput,
  pageTitle,
  render,
  select,
  send,
  switchRow,
  textInput,
  tip,
} from './common';

const ui = memory({ selected: '', scale: 4, playing: true });
let state: AnimationState | undefined;
let frameIndex = 0;
let elapsed = 0;
let last = performance.now();

/** `0-3` → range, `0, 2, 5` → list, anything else → Aseprite tag name. */
export function parseFrames(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const range = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed);
  if (range) return { from: Number(range[1]), to: Number(range[2]) };
  if (/^\d+(\s*,\s*\d+)*$/.test(trimmed)) return trimmed.split(',').map((n) => Number(n.trim()));
  return trimmed;
}

/** Inverse of {@link parseFrames} for the input field. */
export function printFrames(frames: unknown): string {
  if (frames === undefined) return '';
  if (Array.isArray(frames)) return frames.join(', ');
  if (frames && typeof frames === 'object') {
    const range = frames as { from: number; to: number };
    return `${range.from}-${range.to}`;
  }
  return String(frames);
}

function current() {
  const list = state?.preview?.animations ?? [];
  return list.find((a) => a.name === ui.selected) ?? list[0];
}

function draw(): void {
  const canvas = document.getElementById('preview') as HTMLCanvasElement | null;
  const animation = current();
  if (!canvas || !animation || !state?.imageUrl) return;
  const frame = animation.frames[frameIndex % Math.max(1, animation.frames.length)];
  if (!frame) return;
  const img = image(state.imageUrl);
  canvas.width = frame.width * ui.scale;
  canvas.height = frame.height * ui.scale;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (img.complete)
    ctx.drawImage(
      img,
      frame.x,
      frame.y,
      frame.width,
      frame.height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  const label = document.getElementById('frame-label');
  const events = animation.events[frameIndex];
  if (label)
    label.textContent = `Frame ${frameIndex + 1} of ${animation.frames.length}${events ? ` · ${events.join(', ')}` : ''}`;
}

function tick(now: number): void {
  const animation = current();
  if (animation && ui.playing && animation.frames.length > 0) {
    elapsed += now - last;
    const duration = animation.durations[frameIndex] ?? 100;
    if (elapsed >= duration) {
      elapsed -= duration;
      if (frameIndex + 1 < animation.frames.length) frameIndex++;
      else if (animation.loop) frameIndex = 0;
      else if (animation.next) {
        ui.selected = animation.next;
        frameIndex = 0;
        view();
      }
    }
  }
  last = now;
  draw();
  requestAnimationFrame(tick);
}

function strip(): HTMLElement {
  const animation = current();
  if (!animation || !state?.imageUrl) return h('div');
  const img = image(state.imageUrl);
  return h(
    'div',
    { class: 'frames' },
    animation.frames.map((frame, i) => {
      const canvas = tip(
        h('canvas', {
          class: `checker${i === frameIndex ? ' selected' : ''}`,
          tabindex: 0,
          role: 'button',
          'aria-label': `Step ${i}`,
          onkeydown: (event: KeyboardEvent) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              canvas.click();
            }
          },
        }),
        `Step ${i}`,
      );
      const scale = Math.max(1, Math.floor(48 / Math.max(frame.width, frame.height)));
      canvas.width = frame.width * scale;
      canvas.height = frame.height * scale;
      const paint = () => {
        const ctx = canvas.getContext('2d')!;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          img,
          frame.x,
          frame.y,
          frame.width,
          frame.height,
          0,
          0,
          canvas.width,
          canvas.height,
        );
      };
      image(state!.imageUrl!, paint);
      canvas.addEventListener('click', () => {
        ui.playing = false;
        frameIndex = i;
        view();
      });
      return canvas;
    }),
  );
}

function animationForm(name: string, def: Record<string, unknown>): HTMLElement {
  const set = (key: string, value: unknown) => send('set', { animation: name, key, value });
  const names = Object.keys((state?.json?.animations as object) ?? {});
  return card(
    {
      icon: 'animation',
      title: name,
      actions: [iconButton('delete', `Remove ${name}`, () => send('remove', { name }))],
    },
    h(
      'div',
      { class: 'stack' },
      field(
        'Name',
        textInput(
          `${name}.name`,
          name,
          (to) => to && to !== name && send('rename', { from: name, to }),
        ),
      ),
      field(
        'Frames',
        textInput(`${name}.frames`, printFrames(def.frames), (text) =>
          set('frames', parseFrames(text)),
        ),
        '0-3, a list (0, 2, 4) or an Aseprite tag',
      ),
      field(
        'FPS',
        numberInput(`${name}.fps`, def.fps as number | undefined, (v) => set('fps', v), { min: 1 }),
      ),
      h(
        'div',
        { class: 'linked' },
        switchRow({
          key: `${name}.loop`,
          label: 'Loop',
          checked: def.loop !== false && !def.next,
          onChange: (on) => set('loop', on ? undefined : false),
        }),
        switchRow({
          key: `${name}.pingPong`,
          label: 'Ping-pong',
          hint: 'Plays forward, then back',
          checked: !!def.pingPong,
          onChange: (on) => set('pingPong', on || undefined),
        }),
        switchRow({
          key: `${name}.reverse`,
          label: 'Reverse',
          checked: !!def.reverse,
          onChange: (on) => set('reverse', on || undefined),
        }),
      ),
      select({
        key: `${name}.next`,
        label: 'Then play',
        placeholder: 'Nothing',
        options: [
          { value: '', label: 'Nothing' },
          ...names.filter((n) => n !== name).map((n) => ({ value: n, label: n })),
        ],
        value: (def.next as string | undefined) ?? '',
        onChange: (v) => set('next', v || undefined),
      }),
      field(
        'Events',
        textInput(
          `${name}.events`,
          Object.entries((def.events as Record<string, string | string[]>) ?? {})
            .map(([frame, event]) => `${frame}:${[event].flat().join('|')}`)
            .join(', '),
          (text) => {
            const events: Record<string, string | string[]> = {};
            for (const part of text
              .split(',')
              .map((p) => p.trim())
              .filter(Boolean)) {
              const [frame, list] = part.split(':');
              const names = (list ?? '')
                .split('|')
                .map((n) => n.trim())
                .filter(Boolean);
              if (frame && names.length)
                events[frame.trim()] = names.length === 1 ? names[0]! : names;
            }
            set('events', Object.keys(events).length ? events : undefined);
          },
        ),
        'step:event, as in 1:step, 3:step|dust',
      ),
    ),
  );
}

function view(): void {
  if (!state) return;
  const json = state.json;
  const animations = (json?.animations as Record<string, Record<string, unknown>>) ?? {};
  if (!ui.selected || !animations[ui.selected])
    ui.selected = state.preview.default ?? Object.keys(animations)[0] ?? '';
  const selected = ui.selected;
  const names = Object.keys(animations);
  render(
    pageTitle('Animations', state.file),
    state.preview.error && h('p', { class: 'error', role: 'alert' }, state.preview.error),
    !json &&
      h(
        'p',
        { class: 'error', role: 'alert' },
        'The file is not valid JSON: fix it in the text editor.',
      ),
    h(
      'div',
      { class: 'layout' },
      h(
        'div',
        {},
        json &&
          card(
            { icon: 'description', title: 'File' },
            h(
              'div',
              { class: 'stack' },
              field(
                'Source',
                textInput('source', json.source as string, (v) =>
                  send('set', { key: 'source', value: v || undefined }),
                ),
                'Sheet image or Aseprite JSON, relative to this folder',
              ),
              h(
                'div',
                { class: 'pair' },
                field(
                  'Default FPS',
                  numberInput('fps', json.fps as number | undefined, (v) =>
                    send('set', { key: 'fps', value: v }),
                  ),
                ),
                select({
                  key: 'default',
                  label: 'Default',
                  options: names.map((n) => ({ value: n, label: n })),
                  value: (json.default as string | undefined) ?? names[0] ?? '',
                  onChange: (v) => send('set', { key: 'default', value: v || undefined }),
                }),
              ),
            ),
          ),
        card(
          { icon: 'movie', title: 'Animations' },
          names.length === 0
            ? h('p', { class: 'muted small' }, 'No animations yet.')
            : h(
                'div',
                { class: 'linked' },
                names.map((name) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      class: `item st${name === selected ? ' selected' : ''}`,
                      'aria-pressed': String(name === selected),
                      onclick: () => (
                        (ui.selected = name),
                        (frameIndex = 0),
                        (ui.playing = true),
                        view()
                      ),
                    },
                    h('span', { class: 'grow ellipsis' }, name),
                    name === (json?.default ?? names[0]) &&
                      h('span', { class: 'chip chip-outline' }, 'Default'),
                  ),
                ),
              ),
          h(
            'form',
            {
              class: 'inline-form',
              onsubmit: (e: Event) => {
                e.preventDefault();
                const input = (e.target as HTMLFormElement).elements.namedItem(
                  'name',
                ) as HTMLInputElement;
                if (input.value.trim()) send('add', { name: input.value.trim() });
                ui.selected = input.value.trim();
              },
            },
            field(
              'New animation',
              h('input', { name: 'name', placeholder: 'run', autocomplete: 'off' }),
            ),
            button('Add', () => {}, { icon: 'add', type: 'submit' }),
          ),
        ),
        animations[selected] && animationForm(selected, animations[selected]),
      ),
      h(
        'div',
        {},
        card(
          {
            icon: 'play_arrow',
            title: selected ? `Preview · ${selected}` : 'Preview',
            actions: [
              select({
                key: 'zoom',
                label: 'Zoom',
                compact: true,
                options: levels([1, 2, 3, 4, 6, 8, 12, 16], ui.scale, (v) => `${v}×`),
                value: String(ui.scale),
                onChange: (v) => ((ui.scale = Number(v)), view()),
              }),
            ],
          },
          state.imageUrl
            ? h('div', { class: 'picture checker' }, h('canvas', { id: 'preview' }))
            : note('image', 'No picture: set the source of the file.'),
          h('p', { id: 'frame-label', class: 'muted small num' }),
          h(
            'div',
            { class: 'actions' },
            button(ui.playing ? 'Pause' : 'Play', () => ((ui.playing = !ui.playing), view()), {
              style: 'filled',
              icon: ui.playing ? 'pause' : 'play_arrow',
            }),
            button('Restart', () => ((frameIndex = 0), (elapsed = 0), (ui.playing = true)), {
              icon: 'replay',
            }),
            button('Show JSON', () => send('source'), { style: 'text', icon: 'data_object' }),
          ),
        ),
        card({ icon: 'grid_view', title: 'Frames' }, strip()),
      ),
    ),
  );
  draw();
}

connect<AnimationState>((next) => {
  state = next;
  if (state.imageUrl) image(state.imageUrl, draw);
  view();
});
requestAnimationFrame(tick);
