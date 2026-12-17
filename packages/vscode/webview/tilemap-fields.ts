// Fields for the custom properties of maps, layers, tiles and objects: typed when the type of the
// object says what a property is, free otherwise.
import type { ObjectProperty } from '../src/core/map-objects';
import type { Json, Properties } from '../src/core/tilemap';
import { h, icon, iconButton, numberInput, select as menu, tip, toast } from './common';

/** A value as typed: JSON when it parses (numbers, booleans, lists), else a text. */
export function parseValue(text: string, previous?: Json): Json {
  if (typeof previous === 'string') return text;
  try {
    return JSON.parse(text) as Json;
  } catch {
    return text;
  }
}

const showValue = (value: Json | undefined): string =>
  value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);

const typeName = (value: Json): string =>
  Array.isArray(value) ? 'list' : value === null ? 'null' : typeof value;

/** A number field that commits on change; `undefined` when emptied. */
export function num(
  key: string,
  label: string,
  value: number | undefined,
  commit: (n: number | undefined) => void,
  options: { step?: number; min?: number; placeholder?: string } = {},
): HTMLElement {
  return h(
    'label',
    { class: 'tf' },
    h('span', { class: 'lbl' }, label),
    numberInput(key, value, commit, options),
  );
}

const without = (properties: Properties, name: string): Properties => {
  const next = { ...properties };
  delete next[name];
  return next;
};

/**
 * One known property. Nothing is written until it is set: the placeholder shows what the object
 * has by itself, and an emptied field goes back to it.
 */
function known(
  key: string,
  p: ObjectProperty,
  properties: Properties,
  names: string[] | undefined,
  onChange: (next: Properties) => void,
): HTMLElement {
  const value = properties[p.name];
  const set = (next: Json | undefined) =>
    onChange(next === undefined ? without(properties, p.name) : { ...properties, [p.name]: next });
  const label = `${p.name}${p.required ? ' (required)' : ''}`;
  const id = `${key}:${p.name}`;
  const explain = (element: HTMLElement) => {
    const target = element.querySelector<HTMLElement>('.lbl');
    if (target && p.description) tip(target, p.description);
    return element;
  };
  const choices =
    p.kind === 'boolean'
      ? ['true', 'false']
      : p.kind === 'choice'
        ? p.options!
        : p.kind === 'string' && names?.length
          ? names
          : undefined;
  if (choices) {
    const current = value === undefined ? '' : showValue(value);
    // '' may be one of the choices: "not set" needs a value of its own.
    const unset = '\0';
    const byDefault =
      p.default === undefined ? 'Not set' : `${showValue(p.default) || 'None'} (default)`;
    const list =
      value !== undefined && !choices.includes(current) ? [...choices, current] : choices;
    return explain(
      menu({
        key: id,
        label,
        options: [
          { value: unset, label: byDefault },
          ...list.map((c) => ({ value: c, label: c || 'None' })),
        ],
        value: value === undefined ? unset : current,
        onChange: (next) =>
          set(next === unset ? undefined : p.kind === 'boolean' ? next === 'true' : next),
      }),
    );
  }
  if (p.kind === 'number' && (value === undefined || typeof value === 'number'))
    return explain(
      num(id, label, value, set, {
        placeholder: p.default === undefined ? '' : showValue(p.default),
      }),
    );
  return explain(
    h(
      'label',
      { class: 'tf' },
      h('span', { class: 'lbl' }, label),
      h('input', {
        type: 'text',
        autocomplete: 'off',
        spellcheck: 'false',
        'data-key': id,
        value: showValue(value),
        placeholder: showValue(p.default),
        onchange: (event: Event) => {
          const text = (event.target as HTMLInputElement).value;
          if (text === '') return set(undefined);
          if (p.kind === 'json') {
            try {
              return set(JSON.parse(text) as Json);
            } catch {
              return toast(`"${p.name}" is JSON: ${showValue(p.default) || '{"x": 1}'}`, true);
            }
          }
          set(text);
        },
      }),
    ),
  );
}

/**
 * Every property of something: the known ones first, then the others with a way to remove them,
 * then a form for a new one. `onChange` gets `null` when none is left.
 */
export function propertyFields(config: {
  key: string;
  properties: Properties | undefined;
  known?: ObjectProperty[];
  names?: (property: ObjectProperty) => string[] | undefined;
  onChange: (next: Properties | null) => void;
}): HTMLElement[] {
  const { key, known: types = [] } = config;
  const properties = config.properties ?? {};
  const changed = (next: Properties) => config.onChange(Object.keys(next).length > 0 ? next : null);
  const free = Object.entries(properties).filter(([name]) => !types.some((p) => p.name === name));
  return [
    ...types.map((p) => known(key, p, properties, config.names?.(p), changed)),
    ...free.map(([name, value]) =>
      h(
        'div',
        { class: 'prop-custom' },
        h(
          'label',
          { class: 'tf' },
          h('span', { class: 'lbl' }, name, h('span', { class: 'muted' }, ` · ${typeName(value)}`)),
          h('input', {
            type: 'text',
            autocomplete: 'off',
            'data-key': `${key}:${name}`,
            value: showValue(value),
            onchange: (event: Event) =>
              changed({
                ...properties,
                [name]: parseValue((event.target as HTMLInputElement).value, value),
              }),
          }),
        ),
        iconButton('close', `Remove ${name}`, () => changed(without(properties, name))),
      ),
    ),
    h(
      'form',
      {
        class: 'prop-custom',
        onsubmit: (event: Event) => {
          event.preventDefault();
          const form = event.target as HTMLFormElement;
          const read = (name: string) =>
            (form.elements.namedItem(name) as HTMLInputElement).value.trim();
          if (read('name')) changed({ ...properties, [read('name')]: parseValue(read('value')) });
        },
      },
      h(
        'div',
        { class: 'pair' },
        newField(`${key}:new-name`, 'New property', 'name', 'music'),
        newField(`${key}:new-value`, 'Value', 'value', '5, true, "a"'),
      ),
      tip(
        h(
          'button',
          { class: 'icon-btn st', type: 'submit', 'aria-label': 'Add the property' },
          icon('add'),
        ),
        'Add the property',
      ),
    ),
  ];
}

const newField = (key: string, label: string, name: string, placeholder: string) =>
  h(
    'label',
    { class: 'tf' },
    h('span', { class: 'lbl' }, label),
    h('input', { type: 'text', name, placeholder, autocomplete: 'off', 'data-key': key }),
  );
