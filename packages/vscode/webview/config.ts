// `game.config.ts` form: each change edits only that value in the TypeScript file.
import type { ConfigField } from '../src/core/config';
import type { ConfigFormState } from '../src/panels';
import {
  button,
  card,
  connect,
  field,
  h,
  iconButton,
  numberInput,
  pageTitle,
  render,
  segmented,
  select,
  send,
  textInput,
  type IconName,
} from './common';

let state: ConfigFormState | undefined;

const set = (path: string, value: unknown) => send('set', { path, value });

/** One field of the form, as the control its type asks for. */
function control(f: ConfigField): HTMLElement {
  const value = state!.values[f.path];
  const hint = f.description || undefined;
  if (state!.computed.includes(f.path))
    return h(
      'div',
      { class: 'tf' },
      h('span', { class: 'lbl' }, f.label),
      h('span', { class: 'muted' }, 'Computed in code: edit game.config.ts.'),
    );
  switch (f.type) {
    case 'number':
      return field(
        f.label,
        numberInput(f.path, value as number | undefined, (v) => set(f.path, v)),
        hint,
      );
    case 'boolean':
      return h(
        'div',
        { class: 'stack stack--tight' },
        h('span', { class: 'muted small' }, f.label),
        segmented({
          key: f.path,
          label: f.label,
          options: [
            { value: '', label: 'Default' },
            { value: 'true', label: 'Yes' },
            { value: 'false', label: 'No' },
          ],
          value: value === true ? 'true' : value === false ? 'false' : '',
          onChange: (v) => set(f.path, v === '' ? undefined : v === 'true'),
        }),
        hint && h('span', { class: 'muted small' }, hint),
      );
    case 'enum':
    case 'scene': {
      const options = f.type === 'scene' ? state!.scenes : (f.options ?? []);
      return select({
        key: f.path,
        label: f.label,
        hint,
        placeholder: 'Default',
        options: [
          ...(!f.required ? [{ value: '', label: 'Default' }] : []),
          ...(value !== undefined && !options.includes(String(value))
            ? [{ value: String(value), label: `${String(value)} (missing)` }]
            : []),
          ...options.map((o) => ({ value: o, label: o })),
        ],
        value: value === undefined ? '' : String(value),
        onChange: (v) => set(f.path, v || undefined),
      });
    }
    case 'actions':
      return actions((value as Record<string, string[]>) ?? {});
    default:
      return field(
        f.label,
        textInput(f.path, value as string | undefined, (v) =>
          set(f.path, v === '' ? undefined : v),
        ),
        hint,
      );
  }
}

const list = (text: string) =>
  text
    .split(',')
    .map((b) => b.trim())
    .filter(Boolean);

/** Input actions: one field per action with its bindings, and a form to add one. */
function actions(map: Record<string, string[]>): HTMLElement {
  const write = (next: Record<string, string[]>) => set('input.actions', next);
  return h(
    'div',
    { class: 'stack stack--tight' },
    Object.entries(map).map(([name, bindings]) =>
      h(
        'div',
        { class: 'inline-form' },
        field(
          name,
          textInput(`action.${name}`, bindings.join(', '), (v) =>
            write({ ...map, [name]: list(v) }),
          ),
        ),
        iconButton('delete', `Remove ${name}`, () =>
          write(Object.fromEntries(Object.entries(map).filter(([n]) => n !== name))),
        ),
      ),
    ),
    h(
      'form',
      {
        class: 'pair',
        onsubmit: (e: Event) => {
          e.preventDefault();
          const form = e.target as HTMLFormElement;
          const name = (form.elements.namedItem('name') as HTMLInputElement).value.trim();
          const keys = (form.elements.namedItem('keys') as HTMLInputElement).value;
          if (name) write({ ...map, [name]: list(keys) });
        },
      },
      field('New action', h('input', { name: 'name', placeholder: 'fire', autocomplete: 'off' })),
      field(
        'Bindings',
        h('input', { name: 'keys', placeholder: 'KeyF, Mouse:Left, Pad:RT', autocomplete: 'off' }),
      ),
      h(
        'div',
        { class: 'actions' },
        button('Add action', () => {}, { icon: 'add', type: 'submit' }),
      ),
    ),
  );
}

const GROUPS: [string, IconName, (path: string) => boolean][] = [
  ['Game', 'label', (p) => ['name', 'id', 'version', 'entry'].includes(p)],
  ['Screen', 'aspect_ratio', (p) => p.startsWith('resolution.')],
  ['Loop', 'replay', (p) => ['tickRate', 'pauseOnBlur', 'seed'].includes(p)],
  ['Interface', 'grid_view', (p) => p.startsWith('ui.')],
  ['Input', 'keyboard', (p) => p.startsWith('input.')],
];

function view(): void {
  if (!state) return;
  render(
    pageTitle('Game settings', state.file),
    state.error && h('p', { class: 'error', role: 'alert' }, state.error),
    !state.error &&
      h(
        'div',
        { class: 'cols' },
        GROUPS.map(([title, name, test]) => {
          const fields = state!.fields.filter((f) => test(f.path));
          return (
            fields.length > 0 &&
            card(
              { icon: name, title },
              h(
                'div',
                { class: 'stack' },
                fields.map((f) => control(f)),
              ),
            )
          );
        }),
      ),
    h('p', { class: 'muted small' }, 'Changes are saved to game.config.ts; the game restarts.'),
  );
}

connect<ConfigFormState>((next) => {
  state = next;
  view();
});
