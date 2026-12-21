import { GameObject } from './objects/game-object';
import { Vector2 } from './math';

/** JSON-safe value with references to game objects. */
export type Encoded = unknown;

/** `true` for an object literal (not an array, a Map or an instance of a class). */
export function isPlain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Encodes a value for a snapshot: numbers, strings, booleans, null, plain objects, arrays, Maps,
 * Sets and `Vector2` are copied; game objects become `{ $ref: id }`; everything else (functions,
 * display objects, class instances) is left out and returns `undefined`.
 */
export function encode(value: unknown, depth = 0): Encoded {
  if (depth > 32) return undefined;
  if (
    value === null ||
    typeof value === 'number' ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  )
    return value;
  if (typeof value !== 'object') return undefined;
  if (value instanceof GameObject) return { $ref: value.id };
  if (value instanceof Vector2) return { $v: [value.x, value.y] };
  // Loops rather than `map` and `Object.entries`: snapshots encode every field of every object at
  // each step of an online game, and the callbacks and pairs showed in its profile.
  if (Array.isArray(value)) {
    const out = new Array<Encoded>(value.length);
    for (let i = 0; i < value.length; i++) {
      const item: unknown = value[i];
      // A hole stays a hole, as with `map`.
      if (item === undefined && !(i in value)) continue;
      out[i] = encode(item, depth + 1) ?? null;
    }
    return out;
  }
  if (value instanceof Map)
    return { $map: [...value].map(([k, v]) => [encode(k, depth + 1), encode(v, depth + 1)]) };
  if (value instanceof Set) return { $set: [...value].map((v) => encode(v, depth + 1)) };
  if (!isPlain(value)) return undefined;
  const out: Record<string, Encoded> = {};
  for (const key of Object.keys(value)) {
    const encoded = encode((value as Record<string, unknown>)[key], depth + 1);
    if (encoded !== undefined) out[key] = encoded;
  }
  return out;
}

/** `true` when `value` has this one field and no other: `{ $ref: 3 }`, `{ $v: [1, 2] }`. */
function isTag(value: object, tag: string): boolean {
  return tag in value && Object.keys(value).length === 1;
}

/**
 * `true` when `encode(value)` would give `encoded` again, found without building it. Answers
 * `false` in doubt (Maps and Sets, fields that are left out), where the caller encodes.
 */
export function isEncodedAs(value: unknown, encoded: Encoded): boolean {
  if (typeof value !== 'object' || value === null)
    return Object.is(value, encoded) && value !== undefined;
  if (typeof encoded !== 'object' || encoded === null) return false;
  if (value instanceof GameObject)
    return isTag(encoded, '$ref') && (encoded as { $ref: number }).$ref === value.id;
  if (value instanceof Vector2) {
    if (!isTag(encoded, '$v')) return false;
    const [x, y] = (encoded as { $v: [number, number] }).$v;
    return Object.is(value.x, x) && Object.is(value.y, y);
  }
  if (Array.isArray(value)) {
    if (!Array.isArray(encoded) || encoded.length !== value.length) return false;
    for (let i = 0; i < value.length; i++) if (!isEncodedAs(value[i], encoded[i])) return false;
    return true;
  }
  if (!isPlain(value) || Array.isArray(encoded)) return false;
  return sameFields(value as Record<string, unknown>, Object.keys(value), encoded, isEncodedAs);
}

/** The order of the fields counts too: a restored object lists them in the saved order. */
function sameFields(
  target: Record<string, unknown>,
  keys: readonly string[],
  encoded: object,
  same: (value: unknown, encoded: Encoded) => boolean,
): boolean {
  const saved = Object.keys(encoded);
  if (saved.length !== keys.length) return false;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    if (saved[i] !== key || !same(target[key], (encoded as Record<string, Encoded>)[key]))
      return false;
  }
  return true;
}

/** {@link isEncodedAs} for the fields of an object or behavior, see {@link encodeFields}. */
export function areFieldsEncodedAs(
  target: object,
  keys: readonly string[],
  encoded: Record<string, Encoded>,
): boolean {
  return sameFields(target as Record<string, unknown>, keys, encoded, isFieldEncodedAs);
}

function isFieldEncodedAs(value: unknown, encoded: Encoded): boolean {
  if (value !== undefined) return isEncodedAs(value, encoded);
  return typeof encoded === 'object' && encoded !== null && isTag(encoded, '$undefined');
}

/**
 * `true` when `copy` is what `JSON.parse(JSON.stringify(value))` gives. Answers `false` in doubt
 * (a `toJSON`, a number JSON cannot hold), where the caller makes a copy.
 */
export function sameJson(value: unknown, copy: unknown): boolean {
  if (typeof value !== 'object' || value === null) return value === copy && value !== undefined;
  if (typeof copy !== 'object' || copy === null) return false;
  if (Array.isArray(value)) {
    if (!Array.isArray(copy) || value.length !== copy.length) return false;
    for (let i = 0; i < value.length; i++) if (!sameJson(value[i], copy[i])) return false;
    return true;
  }
  if (Array.isArray(copy) || !isPlain(value) || 'toJSON' in value) return false;
  const other = Object.keys(copy);
  let count = 0;
  for (const key of Object.keys(value)) {
    const item = (value as Record<string, unknown>)[key];
    if (item === undefined) continue;
    if (other[count++] !== key) return false;
    if (!sameJson(item, (copy as Record<string, unknown>)[key])) return false;
  }
  return count === other.length;
}

/** Reverses {@link encode}; `lookup` resolves object references. */
export function decode(value: Encoded, lookup: (id: number) => GameObject | undefined): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => decode(item, lookup));
  const record = value as Record<string, unknown>;
  if ('$undefined' in record) return undefined;
  if ('$ref' in record) return lookup(record.$ref as number);
  if ('$v' in record) {
    const [x, y] = record.$v as [number, number];
    return new Vector2(x, y);
  }
  if ('$map' in record)
    return new Map(
      (record.$map as [Encoded, Encoded][]).map(([k, v]) => [decode(k, lookup), decode(v, lookup)]),
    );
  if ('$set' in record) return new Set((record.$set as Encoded[]).map((v) => decode(v, lookup)));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(record)) out[key] = decode(item, lookup);
  return out;
}

/** Data fields of an object or behavior: own enumerable fields minus `skip`. */
export function encodeFields(target: object, keys: Iterable<string>): Record<string, Encoded> {
  const out: Record<string, Encoded> = {};
  for (const key of keys) {
    const value = (target as Record<string, unknown>)[key];
    // Undefined is saved too, so restoring clears a value set after the snapshot.
    const encoded = value === undefined ? { $undefined: true } : encode(value);
    if (encoded !== undefined) out[key] = encoded;
  }
  return out;
}

/** Writes decoded fields back; existing `Vector2` fields are updated in place. */
export function applyFields(
  target: object,
  fields: Record<string, Encoded>,
  lookup: (id: number) => GameObject | undefined,
): void {
  const record = target as Record<string, unknown>;
  for (const [key, encoded] of Object.entries(fields)) {
    const value = decode(encoded, lookup);
    const current = record[key];
    if (current instanceof Vector2 && value instanceof Vector2) current.copy(value);
    else record[key] = value;
  }
}
