// Asset browser: thumbnails, unused files, what each scene preloads.
import type { AssetBrowserState } from '../src/panels';
import {
  button,
  card,
  connect,
  fold,
  formatBytes,
  h,
  icon,
  memory,
  note,
  pageTitle,
  render,
  send,
  switchRow,
  tabs,
  tip,
  type IconName,
} from './common';

const ui = memory({ tab: 'assets', unusedOnly: false, filter: '' });
let state: AssetBrowserState | undefined;

const ICONS: Record<string, IconName> = {
  audio: 'music_note',
  font: 'text_fields',
  video: 'movie',
  model: 'view_in_ar',
  data: 'data_object',
  image: 'image',
};

function assets(): HTMLElement {
  const list = state!.assets.filter(
    (a) =>
      (!ui.unusedOnly || !a.used) &&
      (!ui.filter || a.path.toLowerCase().includes(ui.filter.toLowerCase())),
  );
  return h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'filters' },
      h(
        'label',
        { class: 'field' },
        icon('search'),
        h('input', {
          placeholder: 'Filter by path',
          'aria-label': 'Filter by path',
          'data-key': 'filter',
          value: ui.filter,
          autocomplete: 'off',
          oninput: (e: Event) => ((ui.filter = (e.target as HTMLInputElement).value), view()),
        }),
      ),
      switchRow({
        key: 'unused',
        label: 'Unused only',
        checked: ui.unusedOnly,
        onChange: (checked) => ((ui.unusedOnly = checked), view()),
      }),
    ),
    list.length === 0
      ? note('search', ui.filter || ui.unusedOnly ? 'No file matches.' : 'No assets yet.')
      : h(
          'div',
          { class: 'thumbs' },
          list.map((a) =>
            tip(
              h(
                'button',
                {
                  type: 'button',
                  class: 'thumb st',
                  onclick: () => send('open', { path: a.path }),
                },
                h(
                  'span',
                  { class: 'thumb__image checker' },
                  state!.thumbnails[a.path]
                    ? h('img', { src: state!.thumbnails[a.path], alt: '' })
                    : icon(ICONS[a.kind] ?? 'description'),
                ),
                h('span', { class: 'thumb__name' }, a.path),
                h(
                  'span',
                  { class: 'thumb__meta' },
                  h('span', { class: 'muted num' }, formatBytes(a.bytes)),
                  !a.used && h('span', { class: 'chip tone-warn' }, 'Unused'),
                ),
              ),
              a.used ? `Used by ${a.usedBy}` : 'Not referenced by code or data.',
            ),
          ),
        ),
  );
}

function scenes(): HTMLElement {
  const max = Math.max(1, ...state!.scenes.map((s) => s.bytes));
  if (state!.scenes.length === 0) return note('movie', 'No scenes yet.');
  return h(
    'div',
    { class: 'cols' },
    state!.scenes.map((scene) =>
      card(
        {
          icon: 'movie',
          title: scene.scene,
          actions: [
            h('strong', { class: 'num' }, formatBytes(scene.bytes)),
            h('span', { class: 'muted small' }, `${scene.files.length} files`),
          ],
        },
        h(
          'div',
          { class: 'bar-track' },
          h('div', { class: 'bar', style: `width:${(scene.bytes / max) * 100}%` }),
        ),
        fold(
          `scene:${scene.scene}`,
          'Files loaded before the scene starts',
          h(
            'div',
            { class: 'linked' },
            scene.files.map((f) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'item st',
                  onclick: () => send('open', { path: f.path }),
                },
                h('span', { class: 'grow ellipsis' }, f.path),
                h('span', { class: 'muted' }, f.reason),
                h('span', { class: 'num' }, formatBytes(f.bytes)),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

function view(): void {
  if (!state) return;
  const unused = state.assets.filter((a) => !a.used);
  render(
    pageTitle(
      'Assets',
      `${state.assets.length} files · ${formatBytes(state.totalBytes)} · ${unused.length} unused (${formatBytes(unused.reduce((s, a) => s + a.bytes, 0))})`,
      button('Refresh', () => send('refresh'), { icon: 'refresh' }),
    ),
    tabs(
      'Assets',
      [
        { value: 'assets', label: 'Files', icon: 'folder' },
        { value: 'scenes', label: 'Weight per scene', icon: 'bar_chart' },
      ],
      ui.tab,
      (tab) => ((ui.tab = tab), view()),
    ),
    ui.tab === 'assets' ? assets() : scenes(),
  );
}

connect<AssetBrowserState>((next) => {
  state = next;
  view();
});
