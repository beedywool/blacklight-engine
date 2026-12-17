// The object side of the tile map editor: what can be placed, the objects of the layer, and the
// fields of the one that is selected.
import type { ObjectProperty, ObjectType } from '../src/core/map-objects';
import { shapeOf } from '../src/core/map-geometry';
import type { MapObject, ObjectPatch, ObjectShape } from '../src/core/tilemap';
import {
  button,
  fold,
  h,
  icon,
  iconButton,
  keepFocus,
  select as menu,
  send,
  switchRow,
  textInput,
  toast,
  type IconName,
} from './common';
import { num, propertyFields } from './tilemap-fields';
import {
  change,
  edit,
  head,
  layer,
  layers,
  locked,
  nodes,
  objectsHere,
  page,
  store,
  ui,
} from './tilemap-store';

const SHAPES: { value: ObjectShape; label: string; icon: IconName }[] = [
  { value: 'point', label: 'Point', icon: 'my_location' },
  { value: 'rectangle', label: 'Rectangle', icon: 'rectangle' },
  { value: 'ellipse', label: 'Ellipse', icon: 'circle' },
  { value: 'polygon', label: 'Polygon', icon: 'pentagon' },
  { value: 'polyline', label: 'Line', icon: 'polyline' },
  { value: 'tile', label: 'Tile', icon: 'image' },
];
export const shapeIcon = (shape: ObjectShape): IconName =>
  SHAPES.find((s) => s.value === shape)?.icon ?? 'category';

export const types = (): ObjectType[] => store.state?.types ?? [];
export const typeNamed = (name: string | undefined): ObjectType | undefined =>
  types().find((t) => t.name === name);

const FROM = { game: 'Object of the game', engine: 'Engine', package: 'RPG kit' } as const;

/** Most objects listed at once: a page with thousands of rows is slow and nobody reads it. */
const LISTED = 100;
let search = '';

/** Names a text property can refer to, for a menu. */
function names(object: MapObject, p: ObjectProperty): string[] | undefined {
  const known = store.state?.names;
  if (!known || !p.refers) return undefined;
  if (p.refers === 'scene' || p.refers === 'object' || p.refers === 'sound') return known[p.refers];
  const type = { spawn: 'Spawn', area: 'Area', route: 'Route' }[p.refers];
  if (!type) return undefined;
  // The spawn of a door is in the map of the scene it leads to.
  const to = p.refers === 'spawn' ? object.properties?.to : undefined;
  if (typeof to === 'string' && to && to !== store.state?.scene) return known.maps[to]?.[type];
  const here = layers().flatMap((l) => (l.type === 'objects' ? l.objects : []));
  return [...new Set(here.filter((o) => o.type === type && o.name).map((o) => o.name!))];
}

export function selectObjects(ids: number[]): void {
  store.selected = ids;
  page.panels();
  page.redraw();
}

export function removeSelected(): void {
  if (store.selected.length === 0) return;
  const ids = store.selected;
  store.selected = [];
  change({ op: 'objects.remove', layer: ui.layer, ids });
}

/** Adds objects and selects them. */
export function addObjects(objects: Omit<MapObject, 'id'>[]): void {
  const before = new Set(objectsHere().map((o) => o.id));
  if (
    edit({
      op: 'objects.add',
      layer: ui.layer,
      objects: objects.map((o, i) => ({ ...o, id: i + 1 }) as MapObject),
    })
  )
    store.selected = objectsHere()
      .map((o) => o.id)
      .filter((id) => !before.has(id));
  page.panels();
}

export function duplicate(objects: MapObject[], by: number): void {
  if (objects.length)
    addObjects(objects.map(({ id: _, ...o }) => ({ ...o, x: o.x + by, y: o.y + by })));
}

export function buildObjects(root: HTMLElement): void {
  const l = layer();
  if (l?.type !== 'objects') return;
  const selected = l.objects.filter((o) => store.selected.includes(o.id));
  keepFocus(root, () =>
    root.replaceChildren(
      ...nodes(
        ...(selected.length === 0 ? placeFields() : []),
        head('category', 'In this layer'),
        objectList(l.objects),
        ...(selected.length === 1
          ? objectFields(selected[0]!)
          : selected.length > 1
            ? severalFields(selected)
            : []),
      ),
    ),
  );
}

function placeFields(): Node[] {
  const type = typeNamed(ui.objectType);
  const shapes = SHAPES.filter((s) => !type || type.shapes.includes(s.value));
  return nodes(
    head('add', 'Place'),
    menu({
      key: 'place-type',
      label: 'Type',
      options: [
        { value: '', label: 'No type', hint: 'A name only, read by the game' },
        ...types().map((t) => ({
          value: t.name,
          label: t.name,
          hint: t.description ?? FROM[t.from],
        })),
      ],
      value: ui.objectType,
      onChange: (value) => {
        ui.objectType = value;
        const next = typeNamed(value);
        if (next) ui.objectShape = next.shapes[0]!;
        ui.tool = 'place';
        page.panels();
      },
    }),
    menu({
      key: 'place-shape',
      label: 'Shape',
      options: shapes.map(({ value, label }) => ({ value, label })),
      value: ui.objectShape,
      onChange: (value) => {
        ui.objectShape = value as ObjectShape;
        ui.tool = 'place';
        page.panels();
      },
    }),
    ui.tool === 'place'
      ? h('p', { class: 'small muted' }, PLACING[ui.objectShape])
      : button(
          `Place ${ui.objectType || 'an object'}`,
          () => {
            ui.tool = 'place';
            page.panels();
          },
          { icon: 'add' },
        ),
  );
}

const PLACING: Record<ObjectShape, string> = {
  point: 'Click a cell of the map. Shift keeps placing, Esc stops.',
  tile: 'Click a cell of the map: the tile chosen in the last tileset stands there.',
  rectangle: 'Drag over the cells of the area. With the keyboard: Enter, arrows, Enter.',
  ellipse: 'Drag over the cells of the area. With the keyboard: Enter, arrows, Enter.',
  polygon: 'Click each corner, then press Enter or click the first one. Backspace takes one back.',
  polyline: 'Click each corner, then press Enter. Backspace takes one back.',
};

function objectList(objects: MapObject[]): HTMLElement {
  const label = (o: MapObject) => o.name ?? o.type ?? `#${o.id}`;
  const list = h('div', { class: 'linked object-list' });
  const fill = () => {
    const text = search.toLowerCase();
    const found = objects.filter(
      (o) => !text || `${o.name ?? ''} ${o.type ?? ''} #${o.id}`.toLowerCase().includes(text),
    );
    list.replaceChildren(
      ...found.slice(0, LISTED).map((o) =>
        h(
          'button',
          {
            type: 'button',
            class: `item st${store.selected.includes(o.id) ? ' selected' : ''}`,
            'data-key': `object:${o.id}`,
            'aria-pressed': String(store.selected.includes(o.id)),
            onclick: (event: MouseEvent) =>
              selectObjects(
                event.shiftKey || event.ctrlKey || event.metaKey
                  ? store.selected.includes(o.id)
                    ? store.selected.filter((id) => id !== o.id)
                    : [...store.selected, o.id]
                  : [o.id],
              ),
          },
          icon(shapeIcon(shapeOf(o))),
          h('span', { class: 'grow ellipsis' }, label(o)),
          o.name && o.type ? h('span', { class: 'muted' }, o.type) : null,
        ),
      ),
      ...(found.length > LISTED
        ? [h('p', { class: 'small muted' }, `${found.length - LISTED} more: search for one.`)]
        : []),
    );
  };
  fill();
  return h(
    'div',
    { class: 'stack stack--tight' },
    objects.length === 0 && h('p', { class: 'small muted' }, 'Nothing placed yet.'),
    objects.length > 12 &&
      h(
        'label',
        { class: 'field' },
        icon('search'),
        h('input', {
          type: 'text',
          placeholder: 'Name or type',
          'aria-label': 'Search the objects',
          'data-key': 'object-search',
          value: search,
          oninput: (event: Event) => {
            search = (event.target as HTMLInputElement).value;
            fill();
          },
        }),
      ),
    list,
  );
}

function severalFields(selected: MapObject[]): Node[] {
  const same = new Set(selected.map((o) => o.type ?? ''));
  return nodes(
    head('select_all', `${selected.length} objects`),
    menu({
      key: 'types',
      label: 'Type',
      placeholder: 'Mixed',
      options: typeOptions([...same]),
      value: same.size === 1 ? [...same][0]! : '\0',
      onChange: (type) =>
        change({
          op: 'objects.update',
          layer: ui.layer,
          objects: selected.map(({ id }) => ({ id, patch: { type: type || null } })),
        }),
    }),
    actions(selected),
  );
}

const typeOptions = (used: string[]) => [
  { value: '', label: 'No type' },
  ...[...new Set([...types().map((t) => t.name), ...used.filter(Boolean)])].map((t) => ({
    value: t,
    label: t,
  })),
];

const actions = (selected: MapObject[]) =>
  h(
    'div',
    { class: 'actions' },
    button('Duplicate', () => duplicate(selected, 8), { icon: 'content_copy' }),
    button('Delete', removeSelected, { icon: 'delete', style: 'danger' }),
  );

let ownType = false;

function objectFields(o: MapObject): Node[] {
  const type = typeNamed(o.type);
  const shape = shapeOf(o);
  const patch = (next: ObjectPatch) =>
    change({ op: 'objects.update', layer: ui.layer, objects: [{ id: o.id, patch: next }] });
  const place = (key: 'x' | 'y' | 'width' | 'height', label: string) =>
    num(key, label, o[key] ?? 0, (n) => {
      if (n === undefined || ((key === 'width' || key === 'height') && n < 1)) return page.panels();
      patch({ [key]: n });
    });
  const sized = shape === 'rectangle' || shape === 'ellipse' || shape === 'tile';
  const missing = type?.properties.filter(
    (p) => p.required && (o.properties?.[p.name] === undefined || o.properties[p.name] === ''),
  );
  return nodes(
    head(
      shapeIcon(shape),
      o.name ?? o.type ?? `Object ${o.id}`,
      iconButton('close', 'Deselect (Esc)', () => selectObjects([])),
    ),
    h(
      'label',
      { class: 'tf' },
      h('span', { class: 'lbl' }, 'Name'),
      textInput('object-name', o.name, (name) => patch({ name: name.trim() || null }), {
        placeholder: 'door-inn',
      }),
    ),
    ownType
      ? h(
          'label',
          { class: 'tf' },
          h('span', { class: 'lbl' }, 'Type'),
          textInput('object-type-name', o.type, (name) => {
            ownType = false;
            if (name.trim() === (o.type ?? '')) return page.panels();
            patch({ type: name.trim() || null });
          }),
        )
      : menu({
          key: 'object-type',
          label: 'Type',
          options: [...typeOptions([o.type ?? '']), { value: '\0', label: 'Another…' }],
          value: o.type ?? '',
          onChange: (value) => {
            if (value !== '\0') return void patch({ type: value || null });
            ownType = true;
            page.panels();
            document.querySelector<HTMLElement>('[data-key="object-type-name"]')?.focus();
          },
        }),
    !!type?.description && h('p', { class: 'small muted' }, type.description),
    !!missing?.length &&
      h(
        'p',
        { class: 'small error' },
        `${o.type} needs ${missing.map((p) => `"${p.name}"`).join(' and ')}.`,
      ),
    ...(type?.properties.length || Object.keys(o.properties ?? {}).length
      ? properties(o, type)
      : [
          fold(
            'object-properties',
            'Properties',
            h('div', { class: 'stack stack--tight' }, properties(o, type)),
          ),
        ]),
    fold(
      'object-place',
      'Place and size',
      h(
        'div',
        { class: 'stack stack--tight' },
        h(
          'div',
          { class: 'pair' },
          place('x', 'X'),
          place('y', 'Y'),
          sized && place('width', 'Width'),
          sized && place('height', 'Height'),
          shape !== 'point' &&
            num('object-angle', 'Angle', o.angle ?? 0, (n) => patch({ angle: n || null })),
          shape === 'tile' &&
            num('object-tile', 'Tile', o.tile, (n) => {
              if (n && Number.isInteger(n) && n > 0) return void patch({ tile: n });
              toast('A tile is a whole number, 1 or more.', true);
              page.panels();
            }),
        ),
        switchRow({
          key: 'object-visible',
          label: 'Shown in the game',
          checked: o.visible !== false,
          onChange: (on) => patch({ visible: on ? null : false }),
        }),
      ),
    ),
    type?.from === 'game' &&
      button('Open its code', () => send('openObject', { name: o.type }), {
        icon: 'code',
        style: 'outlined',
      }),
    !locked(layer()!) && actions([o]),
  );
}

const properties = (o: MapObject, type: ObjectType | undefined) =>
  propertyFields({
    key: `prop:${o.id}`,
    properties: o.properties,
    known: type?.properties,
    names: (p) => names(o, p),
    onChange: (next) =>
      change({
        op: 'objects.update',
        layer: ui.layer,
        objects: [{ id: o.id, patch: { properties: next } }],
      }),
  });
