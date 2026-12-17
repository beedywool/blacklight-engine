// Translation table: every key next to its text in each language, edited in place.
import type { TranslationCell, TranslationLanguage, TranslationRow } from '../src/core/i18n';
import type { TranslationsState } from '../src/localization';
import {
  button,
  card,
  connect,
  h,
  icon,
  iconButton,
  memory,
  note,
  pageTitle,
  render,
  select,
  send,
  switchRow,
  textInput,
} from './common';

/** Rows drawn at first and added by "Show more": a large game has thousands of keys. */
const PAGE = 100;

const ui = memory({
  filter: '',
  problems: false,
  language: 'all',
  adding: false,
  plural: false,
  newKey: '',
  filterId: 0,
});
let shown = PAGE;
let state: TranslationsState | undefined;

const textsOf = (cell: TranslationCell) =>
  cell.forms ? Object.values(cell.forms) : cell.text !== undefined ? [cell.text] : [];

function languages(): TranslationLanguage[] {
  const all = state!.languages;
  if (!all.some((l) => l.tag === ui.language)) return all;
  // One language is translated next to the text it is translated from.
  return all.filter((l) => l.tag === ui.language || l.tag === state!.fallback);
}

function rows(columns: TranslationLanguage[]): TranslationRow[] {
  const wanted = ui.filter.trim().toLowerCase();
  return state!.rows.filter(
    (row) =>
      (!ui.problems ||
        row.used === 'no' ||
        columns.some((l) => row.cells[l.tag]!.problems.length > 0)) &&
      (!wanted ||
        row.key.toLowerCase().includes(wanted) ||
        columns.some((l) =>
          textsOf(row.cells[l.tag]!).some((text) => text.toLowerCase().includes(wanted)),
        )),
  );
}

/** One editable text. Enter or leaving the field saves it; Shift+Enter adds a line. */
function textField(
  row: TranslationRow,
  language: TranslationLanguage,
  value: string,
  form: string | undefined,
  placeholder: string,
  invalid: boolean,
): HTMLElement {
  const label = form === undefined ? language.tag : `${language.tag} · ${form}`;
  const control = h(
    'textarea',
    {
      rows: 1,
      lang: language.tag,
      dir: 'auto',
      spellcheck: 'false',
      placeholder,
      disabled: !!language.error,
      'aria-label': `${row.key}, ${language.name}${form === undefined ? '' : `, ${form}`}`,
      'data-key': `${row.key}|${language.tag}|${form ?? ''}`,
      'data-saved': value,
      onkeydown: (event: KeyboardEvent) => {
        // Enter that ends an IME composition belongs to the composition.
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        control.blur();
      },
      onchange: () =>
        send('set', {
          key: row.key,
          language: language.tag,
          value: control.value,
          ...(form !== undefined && { form }),
        }),
    },
    value,
  );
  return h(
    'label',
    { class: `tf tr-field${invalid ? ' invalid' : ''}` },
    h('span', { class: 'lbl' }, label),
    control,
  );
}

function cell(row: TranslationRow, language: TranslationLanguage): HTMLElement {
  const own = row.cells[language.tag]!;
  const source = row.cells[state!.fallback];
  const missing = own.text === undefined && own.forms === undefined;
  const invalid = own.problems.length > 0;
  // A missing plural is written as plural forms: the ones this language uses.
  const forms = own.forms ?? (missing && source?.forms ? {} : undefined);
  const fields = forms
    ? // Exact counts first, then the usual order, which ends with "other".
      [
        ...new Set([
          ...Object.keys(forms).filter((form) => form.startsWith('=')),
          ...language.forms,
          ...Object.keys(forms),
        ]),
      ].map((form) =>
        textField(
          row,
          language,
          forms[form] ?? '',
          form,
          source?.forms?.[form] ?? source?.forms?.other ?? '',
          invalid && forms[form] === undefined,
        ),
      )
    : [textField(row, language, own.text ?? '', undefined, source?.text ?? '', invalid)];
  return h(
    'div',
    { class: 'tr-cell' },
    fields,
    own.problems.map((problem) =>
      h('p', { class: 'tr-problem' }, icon('warning', { size: 16 }), h('span', {}, problem)),
    ),
  );
}

function tableRow(row: TranslationRow, columns: TranslationLanguage[]): HTMLElement {
  const home = columns.find((l) => row.cells[l.tag]!.problems.length === 0) ?? columns[0]!;
  return h(
    'div',
    { class: 'tr-row' },
    h(
      'div',
      { class: 'tr-key' },
      h('code', {}, row.key),
      h(
        'div',
        { class: 'tr-key__meta' },
        row.used === 'no' && h('span', { class: 'chip tone-warn' }, 'Unused'),
        row.used === 'maybe' && h('span', { class: 'chip chip-outline' }, 'Maybe unused'),
        iconButton('open_in_new', `Open ${row.key} in ${home.file}`, () =>
          send('open', { key: row.key, language: home.tag }),
        ),
      ),
    ),
    columns.map((language) => cell(row, language)),
  );
}

function addForm(): HTMLElement {
  const add = () => {
    const key = ui.newKey.trim();
    if (!key) return;
    send('add', { key, plural: ui.plural });
    ui.newKey = '';
    ui.adding = false;
    // The new row is the one to fill in.
    ui.filter = key;
    ui.problems = false;
    view();
  };
  return card(
    { icon: 'add', title: 'New key' },
    h(
      'div',
      { class: 'filters' },
      h(
        'label',
        { class: 'tf tf--code tr-new' },
        h('span', { class: 'lbl' }, 'Key'),
        textInput('new-key', ui.newKey, () => {}, {
          placeholder: 'shop.sign',
          oninput: (event: Event) => (ui.newKey = (event.target as HTMLInputElement).value),
          onkeydown: (event: KeyboardEvent) => event.key === 'Enter' && add(),
        }),
      ),
      switchRow({
        key: 'new-plural',
        label: 'Plural forms',
        checked: ui.plural,
        onChange: (checked) => (ui.plural = checked),
      }),
      button('Add', add, { style: 'filled' }),
      button('Cancel', () => ((ui.adding = false), view()), { style: 'text' }),
    ),
  );
}

function view(): void {
  if (!state) return;
  if (state.languages.length === 0) {
    render(
      pageTitle('Translations'),
      note('text_fields', 'No languages yet. Create locales/en.json, then one file per language.'),
    );
    return;
  }
  // What is being typed when a state arrives stays in its field.
  const active = document.activeElement;
  const typing =
    active instanceof HTMLTextAreaElement && active.dataset.key
      ? {
          key: active.dataset.key,
          value: active.value,
          changed: active.value !== active.dataset.saved,
          selection: [active.selectionStart, active.selectionEnd] as const,
        }
      : undefined;
  const columns = languages();
  const found = rows(columns);
  const missing = state.languages.reduce((sum, l) => sum + l.missing, 0);
  render(
    pageTitle(
      'Translations',
      `${state.rows.length} keys · ${state.languages.length} languages · ${missing} missing`,
      button('New key', () => ((ui.adding = true), view()), { icon: 'add' }),
    ),
    ui.adding && addForm(),
    state.languages
      .filter((l) => l.error)
      .map((l) =>
        h(
          'div',
          { class: 'card tr-broken' },
          icon('error'),
          h('span', { class: 'grow' }, `${l.file}: ${l.error}`),
          button('Open', () => send('open', { key: '', language: l.tag })),
        ),
      ),
    h(
      'div',
      { class: 'filters' },
      h(
        'label',
        { class: 'field' },
        icon('search'),
        h('input', {
          placeholder: 'Search keys and texts',
          'aria-label': 'Search keys and texts',
          'data-key': 'filter',
          value: ui.filter,
          autocomplete: 'off',
          oninput: (event: Event) => {
            ui.filter = (event.target as HTMLInputElement).value;
            shown = PAGE;
            view();
          },
        }),
      ),
      state.languages.length > 1 &&
        select({
          key: 'language',
          label: 'Languages shown',
          compact: true,
          value: state.languages.some((l) => l.tag === ui.language) ? ui.language : 'all',
          options: [
            { value: 'all', label: 'All languages' },
            ...state.languages.map((l) => ({
              value: l.tag,
              label: l.name,
              hint: l.missing === 0 ? 'Complete' : `${l.missing} missing`,
            })),
          ],
          onChange: (value) => ((ui.language = value), view()),
        }),
      switchRow({
        key: 'problems',
        label: 'Problems only',
        checked: ui.problems,
        onChange: (checked) => ((ui.problems = checked), (shown = PAGE), view()),
      }),
    ),
    found.length === 0
      ? note(
          ui.problems && !ui.filter ? 'check_circle' : 'search',
          ui.problems && !ui.filter ? 'Every text is translated.' : 'No key matches.',
        )
      : h(
          'div',
          { class: 'tr-scroll' },
          h(
            'div',
            { class: 'linked tr-table', style: `--languages:${columns.length}` },
            found.slice(0, shown).map((row) => tableRow(row, columns)),
          ),
        ),
    found.length > shown &&
      h(
        'div',
        { class: 'actions' },
        button(`Show ${Math.min(PAGE, found.length - shown)} more`, () => {
          shown += PAGE;
          view();
        }),
        h('span', { class: 'muted small' }, `${shown} of ${found.length} keys`),
      ),
  );
  if (!typing) return;
  const again = document.activeElement;
  if (!(again instanceof HTMLTextAreaElement) || again.dataset.key !== typing.key) return;
  if (typing.changed) again.value = typing.value;
  again.setSelectionRange(...typing.selection);
}

connect<TranslationsState>((next) => {
  state = next;
  if (next.filter && next.filter.id !== ui.filterId) {
    ui.filterId = next.filter.id;
    ui.filter = next.filter.key;
    ui.problems = false;
    ui.language = 'all';
  }
  view();
});
