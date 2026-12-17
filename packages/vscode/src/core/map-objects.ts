// What can be placed in an object layer: the game's own objects with their fields, the engine's
// zones, and the types a package describes (the events of @blacklight/rpg). The editor offers
// them by name with a typed field for each property; any other type can still be typed by hand.
import type * as TS from 'typescript';
import type { Json, ObjectShape } from './tilemap';

/** How a property is edited. */
export type PropertyKind = 'string' | 'number' | 'boolean' | 'choice' | 'json';

export interface ObjectProperty {
  name: string;
  kind: PropertyKind;
  /** Values of a `choice`. */
  options?: string[];
  /** What the object has when the map does not set it. */
  default?: Json;
  required?: boolean;
  description?: string;
  /** What a string names (`scene`, `object`, `sound`, `spawn`…): the editor lists the known ones. */
  refers?: string;
}

export interface ObjectType {
  name: string;
  /** Where it comes from, shown next to its name. */
  from: 'game' | 'engine' | 'package';
  description?: string;
  /** Shapes it can have; a new one is drawn with the first. */
  shapes: ObjectShape[];
  properties: ObjectProperty[];
}

/** Types of `@blacklight/core` a map can name without the game declaring anything. */
export const ENGINE_TYPES: ObjectType[] = [
  {
    name: 'TriggerZone',
    from: 'engine',
    description: 'An area that tells when objects enter and leave it.',
    shapes: ['rectangle', 'polygon', 'ellipse'],
    properties: [
      {
        name: 'detects',
        kind: 'string',
        description: 'Object name or tag it reacts to; every object when empty.',
      },
    ],
  },
  {
    name: 'WaterZone',
    from: 'engine',
    description: 'Water: objects float, slow down and swim in it.',
    shapes: ['rectangle', 'polygon', 'ellipse'],
    properties: [
      {
        name: 'buoyancy',
        kind: 'number',
        default: 0.85,
        description: 'Part of the weight the water carries.',
      },
      {
        name: 'drag',
        kind: 'number',
        default: 3,
        description: 'How fast the water slows objects down.',
      },
      {
        name: 'gravity',
        kind: 'number',
        default: 0,
        description: 'Pull on objects that have none of their own.',
      },
      {
        name: 'current',
        kind: 'json',
        default: { x: 0, y: 0 },
        description: 'Speed of the water, px per second.',
      },
      { name: 'detects', kind: 'string', description: 'Object name or tag it reacts to.' },
    ],
  },
  {
    name: 'AudioZone',
    from: 'engine',
    description: 'A place with its own sound: the echo of a cave, muffled under water.',
    shapes: ['rectangle', 'polygon', 'ellipse'],
    properties: [
      {
        name: 'effect',
        kind: 'json',
        default: { reverb: 0.4 },
        description: 'reverb (0 to 1), room (seconds), lowpass and highpass (hertz), buses.',
      },
      { name: 'fade', kind: 'number', default: 400, description: 'Time to change the sound, ms.' },
      {
        name: 'priority',
        kind: 'number',
        default: 0,
        description: 'The highest is heard where zones overlap.',
      },
      {
        name: 'detects',
        kind: 'string',
        description: 'Object name or tag that has to be inside; the camera when empty.',
      },
    ],
  },
  {
    name: 'spawn',
    from: 'engine',
    description: 'A named place the scene reads with map.find(name).',
    shapes: ['point'],
    properties: [],
  },
];

interface ClassInfo {
  parent?: string;
  description?: string;
  properties: ObjectProperty[];
}

/** Properties of an object every game object has: set by the place and shape, not by a field. */
const PLACED = new Set(['x', 'y', 'rotation', 'angle', 'layer', 'hitbox', 'elevation', 'points']);

/** The default-exported class of an object file: its parent and the fields a map can set. */
export function readObjectClass(ts: typeof TS, source: string): ClassInfo | undefined {
  const file = ts.createSourceFile('object.ts', source, ts.ScriptTarget.Latest, true);
  const classes = file.statements.filter(ts.isClassDeclaration);
  const isDefault = (c: TS.ClassDeclaration) =>
    c.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
  const found = classes.find(isDefault) ?? classes.at(-1);
  if (!found) return undefined;
  const parent = found.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)
    ?.types[0]?.expression;
  const comment = (node: TS.Node): string | undefined => {
    const doc = ts.getJSDocCommentsAndTags(node).find(ts.isJSDoc)?.comment;
    const text = ts.getTextOfJSDocComment(doc)?.replace(/\s+/g, ' ').trim();
    return text || undefined;
  };
  const hidden = new Set([
    ts.SyntaxKind.StaticKeyword,
    ts.SyntaxKind.PrivateKeyword,
    ts.SyntaxKind.ProtectedKeyword,
    ts.SyntaxKind.ReadonlyKeyword,
    ts.SyntaxKind.OverrideKeyword,
  ]);
  const properties: ObjectProperty[] = [];
  for (const member of found.members) {
    if (!ts.isPropertyDeclaration(member) || !ts.isIdentifier(member.name)) continue;
    if (member.modifiers?.some((m) => hidden.has(m.kind))) continue;
    const name = member.name.text;
    if (name.startsWith('_') || PLACED.has(name)) continue;
    const described = describe(ts, member);
    if (!described) continue;
    const description = comment(member);
    properties.push({ name, ...described, ...(description && { description }) });
  }
  const description = comment(found);
  return {
    ...(parent && ts.isIdentifier(parent) && { parent: parent.text }),
    ...(description && { description }),
    properties,
  };
}

function describe(
  ts: typeof TS,
  member: TS.PropertyDeclaration,
): Omit<ObjectProperty, 'name'> | undefined {
  const value = member.initializer && literal(ts, member.initializer);
  const given = value === undefined ? {} : { default: value };
  const types = member.type
    ? (ts.isUnionTypeNode(member.type) ? [...member.type.types] : [member.type]).filter(
        (t) =>
          t.kind !== ts.SyntaxKind.UndefinedKeyword &&
          !(ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword),
      )
    : [];
  const options = types.map((t) =>
    ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal) ? t.literal.text : undefined,
  );
  if (options.length > 0 && options.every((o) => o !== undefined))
    return { kind: 'choice', options: options as string[], ...given };
  const only = types.length === 1 ? types[0]!.kind : undefined;
  if (only === ts.SyntaxKind.StringKeyword) return { kind: 'string', ...given };
  if (only === ts.SyntaxKind.NumberKeyword) return { kind: 'number', ...given };
  if (only === ts.SyntaxKind.BooleanKeyword) return { kind: 'boolean', ...given };
  if (value === undefined || value === null) return undefined;
  const kind = typeof value;
  return {
    kind: kind === 'string' || kind === 'number' || kind === 'boolean' ? kind : 'json',
    default: value,
  };
}

/** The JSON value of a literal expression, `undefined` when it needs to run. */
function literal(ts: typeof TS, node: TS.Expression): Json | undefined {
  if (
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isParenthesizedExpression(node)
  )
    return literal(ts, node.expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    const value = literal(ts, node.operand);
    return typeof value === 'number' ? -value : undefined;
  }
  if (ts.isArrayLiteralExpression(node)) {
    const items = node.elements.map((e) => literal(ts, e));
    return items.every((i) => i !== undefined) ? items : undefined;
  }
  if (ts.isObjectLiteralExpression(node)) {
    const out: Record<string, Json> = {};
    for (const p of node.properties) {
      if (!ts.isPropertyAssignment(p) || ts.isComputedPropertyName(p.name)) return undefined;
      const value = literal(ts, p.initializer);
      if (value === undefined) return undefined;
      out[(p.name as TS.Identifier | TS.StringLiteral).text] = value;
    }
    return out;
  }
  return undefined;
}

/**
 * The game's objects as types of a map. Fields of a parent that is another object of the game, or
 * a zone of the engine, are listed after the object's own.
 */
export function gameTypes(
  ts: typeof TS,
  objects: { name: string; source: string }[],
  known: ObjectType[] = ENGINE_TYPES,
): ObjectType[] {
  const classes = new Map(objects.map((o) => [o.name, readObjectClass(ts, o.source)]));
  return objects.map(({ name }) => {
    const info = classes.get(name);
    const properties = [...(info?.properties ?? [])];
    let shapes: ObjectShape[] = ['point', 'rectangle', 'polygon', 'ellipse', 'tile'];
    const seen = new Set([name]);
    for (let parent = info?.parent; parent && !seen.has(parent);) {
      seen.add(parent);
      const base = known.find((t) => t.name === parent);
      const inherited = base?.properties ?? classes.get(parent)?.properties ?? [];
      properties.push(...inherited.filter((p) => !properties.some((q) => q.name === p.name)));
      if (base) shapes = base.shapes;
      parent = classes.get(parent)?.parent;
    }
    return {
      name,
      from: 'game' as const,
      ...(info?.description && { description: info.description }),
      shapes,
      properties,
    };
  });
}

const SHAPES: ObjectShape[] = ['point', 'rectangle', 'ellipse', 'polygon', 'polyline', 'tile'];

/**
 * Types a package describes in JSON, as `RPG_MAP_OBJECTS` of `@blacklight/rpg` does: by name, a
 * description, the shapes, and for each property its type, default and allowed values. Checked:
 * what is not understood is left out rather than breaking the editor.
 */
export function packageTypes(json: unknown): ObjectType[] {
  if (!isRecord(json)) return [];
  return Object.entries(json).flatMap(([name, type]) => {
    if (!isRecord(type)) return [];
    const shapes = (Array.isArray(type.shapes) ? type.shapes : []).filter((s): s is ObjectShape =>
      SHAPES.includes(s as ObjectShape),
    );
    const properties = Object.entries(isRecord(type.properties) ? type.properties : {}).flatMap(
      ([key, p]): ObjectProperty[] => {
        if (!isRecord(p) || !['string', 'number', 'boolean'].includes(p.type as string)) return [];
        const options = Array.isArray(p.values)
          ? p.values.filter((v): v is string => typeof v === 'string')
          : [];
        return [
          {
            name: key,
            kind: options.length ? 'choice' : (p.type as PropertyKind),
            ...(options.length && { options }),
            ...(p.default !== undefined && { default: p.default as Json }),
            ...(p.required === true && { required: true }),
            ...(typeof p.description === 'string' && { description: p.description }),
            ...(typeof p.refers === 'string' && { refers: p.refers }),
          },
        ];
      },
    );
    return [
      {
        name,
        from: 'package' as const,
        ...(typeof type.description === 'string' && { description: type.description }),
        shapes: shapes.length ? shapes : ['point' as const],
        properties,
      },
    ];
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Every type once: the game's first, since an object of the game wins over one of the engine. */
export function mergeTypes(...lists: ObjectType[][]): ObjectType[] {
  const out = new Map<string, ObjectType>();
  for (const type of lists.flat()) if (!out.has(type.name)) out.set(type.name, type);
  return [...out.values()];
}
