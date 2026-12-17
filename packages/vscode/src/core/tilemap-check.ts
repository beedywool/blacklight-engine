// Checks the edits a page sends before the extension applies them. A webview is not trusted: an
// edit that does not have the expected shape is refused, and only known fields get through.
import { convexParts } from './engine';
import {
  MAX_CELLS,
  type Json,
  type MapEdit,
  type MapLayer,
  type MapObject,
  type ObjectPatch,
  type Properties,
  type Terrain,
  type TileAnimation,
} from './tilemap';

type Check<T> = (value: unknown, name: string) => T;

function refuse(name: string, what: string): never {
  throw new Error(`The edit was refused: ${name} must be ${what}.`);
}

const text: Check<string> = (value, name) =>
  typeof value === 'string' && value.length <= 1000 ? value : refuse(name, 'a text');

const flag: Check<boolean> = (value, name) =>
  typeof value === 'boolean' ? value : refuse(name, 'true or false');

const number =
  (min = -1e7, max = 1e7): Check<number> =>
  (value, name) =>
    typeof value === 'number' && value >= min && value <= max
      ? value
      : refuse(name, `a number from ${min} to ${max}`);

const integer =
  (min: number, max: number): Check<number> =>
  (value, name) =>
    Number.isInteger(value) && (value as number) >= min && (value as number) <= max
      ? (value as number)
      : refuse(name, `a whole number from ${min} to ${max}`);

const oneOf =
  <T extends string>(...values: T[]): Check<T> =>
  (value, name) =>
    values.includes(value as T) ? (value as T) : refuse(name, values.join(' or '));

const list =
  <T>(item: Check<T>, min = 0, max = 100_000): Check<T[]> =>
  (value, name) =>
    Array.isArray(value) && value.length >= min && value.length <= max
      ? value.map((v, i) => item(v, `${name}[${i}]`))
      : refuse(name, `a list of ${min} to ${max} values`);

/** Many tile values: one loop, without a name built for each. */
const values =
  (min: number, max: number): Check<number[]> =>
  (value, name) => {
    if (!Array.isArray(value) || value.length < min || value.length > max)
      refuse(name, `a list of ${min} to ${max} values`);
    for (const v of value as unknown[])
      if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 0xffffffff)
        refuse(name, 'a list of tile values');
    return (value as number[]).slice();
  };

type Fields = Record<string, Check<unknown>>;
type Checked<F extends Fields> = { [K in keyof F]: F[K] extends Check<infer T> ? T : never };

/** An object with these fields only; `optional` ones may be missing. */
const shape =
  <R extends Fields, O extends Fields = Record<never, never>>(
    required: R,
    optional: O = {} as O,
  ): Check<Checked<R> & Partial<Checked<O>>> =>
  (value, name) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) refuse(name, 'an object');
    const from = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(from))
      if (!Object.hasOwn(required, key) && !Object.hasOwn(optional, key))
        refuse(`${name}.${key}`, 'left out: the editor does not know it');
    for (const [key, check] of Object.entries(required))
      out[key] = check(from[key], `${name}.${key}`);
    for (const [key, check] of Object.entries(optional))
      if (from[key] !== undefined) out[key] = check(from[key], `${name}.${key}`);
    return out as Checked<R> & Partial<Checked<O>>;
  };

const orNull =
  <T>(check: Check<T>): Check<T | null> =>
  (value, name) =>
    value === null ? null : check(value, name);

const tileNumber = integer(1, 0x1fffffff);
const index = integer(0, 10_000);

const point: Check<[number, number]> = (value, name) =>
  list(number(), 2, 2)(value, name) as [number, number];

function json(value: unknown, name: string, depth = 0): Json {
  if (depth > 20) refuse(name, 'less deeply nested');
  if (value === null || ['string', 'boolean'].includes(typeof value)) return value as Json;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map((v, i) => json(v, `${name}[${i}]`, depth + 1));
  if (typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as object).map(([k, v]) => [k, json(v, `${name}.${k}`, depth + 1)]),
    );
  return refuse(name, 'a JSON value');
}

const properties: Check<Properties> = (value, name) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) refuse(name, 'an object');
  return json(value, name) as Properties;
};

const animation: Check<TileAnimation> = shape({
  frames: list(tileNumber, 1, 1000),
  fps: number(0.01, 1000),
});

const terrain: Check<Terrain> = shape(
  {
    name: text,
    mode: oneOf('blob', 'edge', 'corner'),
    tiles: list(shape({ tile: tileNumber, mask: integer(0, 255) }, { weight: number(0.001, 1e6) })),
  },
  { color: text },
);

const collisionShape: Check<[number, number][]> = (value, name) => {
  const points = list(point, 3, 32)(value, name);
  // The engine takes convex shapes only: a concave one would be split, or block where it should not.
  if (convexParts(points).length !== 1) refuse(name, 'convex corners, in order');
  return points;
};

const objectFields = {
  name: text,
  type: text,
  shape: oneOf('point', 'rectangle', 'ellipse', 'polygon', 'polyline', 'tile'),
  width: number(0),
  height: number(0),
  points: list(point, 2, 10_000),
  angle: number(),
  tile: integer(1, 0xffffffff),
  visible: flag,
  properties,
};

const object: Check<MapObject> = shape(
  { id: integer(0, Number.MAX_SAFE_INTEGER), x: number(), y: number() },
  objectFields,
);

const nullable = <F extends Fields>(fields: F) =>
  Object.fromEntries(Object.entries(fields).map(([k, check]) => [k, orNull(check)])) as {
    [K in keyof F]: Check<Checked<F>[K] | null>;
  };

const objectPatch = shape(
  {},
  { x: number(), y: number(), ...nullable(objectFields) },
) as Check<ObjectPatch>;

const layerFields = {
  layer: text,
  visible: flag,
  opacity: number(0, 1),
  properties,
};
const tileLayerFields = { solid: flag, sort: flag, offsetX: number(), offsetY: number() };

const layer: Check<MapLayer> = (value, name) =>
  (value as { type?: unknown })?.type === 'objects'
    ? shape({ type: oneOf('objects'), name: text, objects: list(object) }, layerFields)(value, name)
    : shape(
        { type: oneOf('tiles'), name: text, tiles: values(1, MAX_CELLS) },
        { ...layerFields, ...tileLayerFields },
      )(value, name);

const tilesetSize = {
  image: text,
  tileWidth: integer(1, 4096),
  tileHeight: integer(1, 4096),
};
const tilesetFields = {
  name: text,
  margin: integer(0, 4096),
  spacing: integer(0, 4096),
  offsetX: number(),
  offsetY: number(),
  terrains: list(terrain, 0, 1000),
};

const size = integer(1, MAX_CELLS);

const EDITS: Record<MapEdit['op'], Check<unknown>> = {
  cells: shape({ op: text, layer: index, cells: values(0, MAX_CELLS * 2) }),
  heights: shape({ op: text, cells: values(0, MAX_CELLS * 2) }),
  map: shape({
    op: text,
    patch: shape(
      {},
      {
        projection: oneOf('orthogonal', 'isometric', 'staggered'),
        staggerAxis: oneOf('x', 'y'),
        staggerIndex: oneOf('odd', 'even'),
        cellWidth: number(1, 4096),
        cellHeight: number(1, 4096),
        properties: orNull(properties),
      },
    ),
  }),
  resize: shape({
    op: text,
    columns: size,
    rows: size,
    left: integer(-MAX_CELLS, MAX_CELLS),
    top: integer(-MAX_CELLS, MAX_CELLS),
  }),
  convert: shape({ op: text }),
  'layer.add': shape({ op: text, at: index, layer }),
  'layer.update': shape({
    op: text,
    layer: index,
    patch: shape({}, { name: text, ...nullable({ ...layerFields, ...tileLayerFields }) }),
  }),
  'layer.move': shape({ op: text, layer: index, to: index }),
  'layer.remove': shape({ op: text, layer: index }),
  'tileset.add': shape({
    op: text,
    tileset: shape({ ...tilesetSize, firstTile: tileNumber }, tilesetFields),
  }),
  'tileset.update': shape({
    op: text,
    tileset: index,
    patch: shape({}, { ...tilesetSize, ...nullable(tilesetFields) }),
  }),
  'tileset.remove': shape({ op: text, tileset: index }),
  'tiles.update': shape({
    op: text,
    tileset: index,
    tiles: list(tileNumber, 1),
    count: integer(0, 1_000_000),
    patch: shape(
      {},
      {
        collision: oneOf('none', 'solid', 'jumpThru'),
        shape: orNull(collisionShape),
        animation: orNull(animation),
        height: orNull(number(0)),
        sortOffset: orNull(number()),
        properties: orNull(properties),
      },
    ),
  }),
  'objects.add': shape({ op: text, layer: index, objects: list(object, 1) }),
  'objects.update': shape({
    op: text,
    layer: index,
    objects: list(shape({ id: integer(0, Number.MAX_SAFE_INTEGER), patch: objectPatch }), 1),
  }),
  'objects.remove': shape({
    op: text,
    layer: index,
    ids: list(integer(0, Number.MAX_SAFE_INTEGER), 1),
  }),
};

/**
 * The edits of a message, checked field by field.
 *
 * @throws Error naming the field that is wrong.
 */
export function checkMapEdits(value: unknown): MapEdit[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 1000)
    refuse('edits', 'a list of edits');
  return value.map((edit: unknown, i) => {
    const op = (edit as { op?: unknown } | null)?.op;
    if (typeof op !== 'string' || !Object.hasOwn(EDITS, op))
      refuse(`edits[${i}].op`, 'a known edit');
    const checked = EDITS[op as MapEdit['op']](edit, op) as MapEdit;
    if ((checked.op === 'cells' || checked.op === 'heights') && checked.cells.length % 2)
      refuse(`${checked.op}.cells`, 'an index and a value for each cell');
    return checked;
  });
}
