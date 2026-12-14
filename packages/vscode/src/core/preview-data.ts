import type * as TS from 'typescript';

// Sample props for a component's `.preview.ts`, read from the TypeScript types of its
// `defineProps<…>()`: each prop gets a value of its type, chosen by its name (a `score` is a score,
// a `title` reads like a title, a list has three entries), so a new component previews with
// believable data instead of `'title'`, `1` and `[]`. Types the source does not describe (a class
// from a package, a game object) get an empty object and a note saying what to fill in.

/** A prop with the text of its sample value, as written in the preview file. */
export interface SampleProp {
  name: string;
  required: boolean;
  /** TypeScript expression of the value (may span lines, indented from column 0). */
  value: string;
  /** Why the value is only a stand-in, written as a comment next to it. */
  note?: string;
}

/** Reads a module of the game: its source, or `undefined` when it is missing. */
export type ReadModule = (path: string) => string | undefined;

/** Where the sample values come from besides the types. */
export interface SampleContext {
  /** Reads a file by absolute path (the relative imports of the component). */
  read: ReadModule;
  /** An image of the game (project path), for props that take one. */
  image?: string;
}

/** The `<script>` blocks of a `.vue` file (setup and plain), joined; `undefined` without one. */
export function vueScript(vue: string): string | undefined {
  const blocks = [...vue.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  return blocks.length > 0 ? blocks.join('\n') : undefined;
}

/**
 * Sample props of the component in `vueFile` (an absolute path; `vue` is its text), from its
 * `defineProps<T>()` type, its `defineProps({ … })` runtime declaration, or `undefined` when it
 * declares props neither way.
 *
 * @example
 * ```ts
 * sampleProps(ts, '/game/ui/Hud.vue', text, { read: (p) => readFileSync(p, 'utf8') });
 * // [{ name: 'score', required: true, value: '1250' }]
 * ```
 */
export function sampleProps(
  ts: typeof TS,
  vueFile: string,
  vue: string,
  context: SampleContext,
): SampleProp[] | undefined {
  const script = vueScript(vue);
  if (script === undefined) return undefined;
  const file = ts.createSourceFile(vueFile + '.ts', script, ts.ScriptTarget.Latest, true);
  const call = findDefineProps(ts, file);
  if (!call) return undefined;
  const sampler = new Sampler(ts, context);
  const scope = sampler.scopeOf(file, vueFile);
  const optional = defaultsOf(ts, call);
  const typeArg = call.typeArguments?.[0];
  if (typeArg) {
    return sampler
      .members(typeArg, scope)
      .filter((m) => !m.method)
      .map((m) => ({ ...sampler.prop(m), required: !m.optional && !optional.has(m.name) }));
  }
  const runtime = call.arguments[0];
  if (runtime && ts.isObjectLiteralExpression(runtime)) return sampler.runtimeProps(runtime);
  if (runtime && ts.isArrayLiteralExpression(runtime)) {
    return runtime.elements.filter(ts.isStringLiteralLike).map((e) => ({
      name: e.text,
      required: false,
      value: sampler.byName(e.text, 'string', 0),
    }));
  }
  return [];
}

/** `defineProps(…)`, also inside `withDefaults(defineProps<…>(), { … })`. */
function findDefineProps(ts: typeof TS, file: TS.SourceFile): TS.CallExpression | undefined {
  let found: TS.CallExpression | undefined;
  const visit = (node: TS.Node): void => {
    if (found) return;
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'defineProps'
    ) {
      found = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** Props given a default by `withDefaults(…, { … })` or a destructured default: never required. */
function defaultsOf(ts: typeof TS, call: TS.CallExpression): Set<string> {
  const names = new Set<string>();
  const parent = call.parent;
  if (
    ts.isCallExpression(parent) &&
    ts.isIdentifier(parent.expression) &&
    parent.expression.text === 'withDefaults'
  ) {
    const defaults = parent.arguments[1];
    if (defaults && ts.isObjectLiteralExpression(defaults))
      for (const p of defaults.properties) if (p.name) names.add(nameText(ts, p.name));
  }
  const holder = ts.isCallExpression(parent) ? parent.parent : parent;
  if (ts.isVariableDeclaration(holder) && ts.isObjectBindingPattern(holder.name))
    for (const e of holder.name.elements)
      if (e.initializer) names.add(nameText(ts, e.propertyName ?? e.name));
  return names;
}

function entityName(ts: typeof TS, name: TS.EntityName): string {
  return ts.isIdentifier(name) ? name.text : `${entityName(ts, name.left)}.${name.right.text}`;
}

function nameText(ts: typeof TS, name: TS.Node): string {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name))
    return name.text;
  return name.getText();
}

// ---------------------------------------------------------------- types to values

/** A type declaration visible from a file, and the file it is in. */
interface Declared {
  node:
    TS.InterfaceDeclaration | TS.TypeAliasDeclaration | TS.EnumDeclaration | TS.ClassDeclaration;
  scope: Scope;
}

/** Names a file can use: its own declarations and the ones it imports from relative paths. */
interface Scope {
  file: string;
  get(name: string): Declared | undefined;
}

interface Member {
  name: string;
  /** Where its type is written: the names its type uses resolve there. */
  scope: Scope;
  optional: boolean;
  method: boolean;
  type?: TS.TypeNode;
}

/** Deeper than this, objects and lists are left empty: self-referencing types end. */
const MAX_DEPTH = 4;
const LIST_LENGTH = 3;

class Sampler {
  private readonly scopes = new Map<string, Scope>();

  constructor(
    private readonly ts: typeof TS,
    private readonly context: SampleContext,
  ) {}

  /** The declarations a file sees, its relative imports resolved lazily. */
  scopeOf(file: TS.SourceFile, path: string): Scope {
    const ts = this.ts;
    const local = new Map<string, Declared['node']>();
    const imported = new Map<string, { from: string; name: string }>();
    const reexports: string[] = [];
    for (const s of file.statements) {
      if (
        ts.isInterfaceDeclaration(s) ||
        ts.isTypeAliasDeclaration(s) ||
        ts.isEnumDeclaration(s) ||
        ts.isClassDeclaration(s)
      ) {
        if (s.name) local.set(s.name.text, s);
      } else if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
        const from = s.moduleSpecifier.text;
        const bindings = s.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings))
          for (const e of bindings.elements)
            imported.set(e.name.text, { from, name: (e.propertyName ?? e.name).text });
      } else if (
        ts.isExportDeclaration(s) &&
        s.moduleSpecifier &&
        ts.isStringLiteral(s.moduleSpecifier)
      ) {
        const from = s.moduleSpecifier.text;
        if (!s.exportClause) reexports.push(from);
        else if (ts.isNamedExports(s.exportClause))
          for (const e of s.exportClause.elements)
            imported.set(e.name.text, { from, name: (e.propertyName ?? e.name).text });
      }
    }
    const scope: Scope = {
      file: path,
      get: (name) => {
        const node = local.get(name);
        if (node) return { node, scope };
        const link = imported.get(name);
        if (link) return this.moduleScope(path, link.from)?.get(link.name);
        for (const from of reexports) {
          const found = this.moduleScope(path, from)?.get(name);
          if (found) return found;
        }
        return undefined;
      },
    };
    return scope;
  }

  /** The scope of a relative module (`./state`, `../match.ts`); packages are not read. */
  private moduleScope(from: string, specifier: string): Scope | undefined {
    if (!specifier.startsWith('.')) return undefined;
    const dir = from.replace(/[\\/][^\\/]*$/, '');
    const base = join(dir, specifier).replace(/\.(js|mjs|ts)$/, '');
    for (const path of [`${base}.ts`, `${base}.d.ts`, `${base}/index.ts`, `${base}.tsx`]) {
      const cached = this.scopes.get(path);
      if (cached) return cached;
      const text = this.context.read(path);
      if (text === undefined) continue;
      // Set before reading so modules that import each other end.
      const scope: Scope = { file: path, get: () => undefined };
      this.scopes.set(path, scope);
      const file = this.ts.createSourceFile(path, text, this.ts.ScriptTarget.Latest, true);
      Object.assign(scope, this.scopeOf(file, path));
      return scope;
    }
    return undefined;
  }

  /** The members of an object-like type: literal, interface (and what it extends), intersection. */
  members(node: TS.TypeNode, scope: Scope, seen = new Set<TS.Node>()): Member[] {
    const ts = this.ts;
    if (ts.isParenthesizedTypeNode(node)) return this.members(node.type, scope, seen);
    if (ts.isTypeLiteralNode(node)) return this.literalMembers(node.members, scope);
    if (ts.isIntersectionTypeNode(node)) {
      const all = node.types.flatMap((t) => this.members(t, scope, seen));
      return [...new Map(all.map((m) => [m.name, m])).values()];
    }
    if (ts.isTypeReferenceNode(node)) {
      const name = entityName(ts, node.typeName);
      const arg = node.typeArguments?.[0];
      if (arg && ['Partial', 'Readonly', 'Required'].includes(name)) {
        const inner = this.members(arg, scope, seen);
        if (name === 'Partial') return inner.map((m) => ({ ...m, optional: true }));
        if (name === 'Required') return inner.map((m) => ({ ...m, optional: false }));
        return inner;
      }
      if (arg && (name === 'Pick' || name === 'Omit')) {
        const keys = new Set(literalStrings(ts, node.typeArguments?.[1]));
        return this.members(arg, scope, seen).filter((m) =>
          name === 'Pick' ? keys.has(m.name) : !keys.has(m.name),
        );
      }
      const declared = scope.get(name);
      if (!declared || seen.has(declared.node)) return [];
      seen.add(declared.node);
      const d = declared.node;
      if (ts.isTypeAliasDeclaration(d)) return this.members(d.type, declared.scope, seen);
      if (ts.isInterfaceDeclaration(d)) {
        const inherited = (d.heritageClauses ?? []).flatMap((h) =>
          h.types.flatMap((t) =>
            this.members(
              ts.factory.createTypeReferenceNode(t.expression.getText(), t.typeArguments),
              declared.scope,
              seen,
            ),
          ),
        );
        const own = this.literalMembers(d.members, declared.scope);
        const names = new Set(own.map((m) => m.name));
        return [...inherited.filter((m) => !names.has(m.name)), ...own];
      }
    }
    return [];
  }

  private literalMembers(members: TS.NodeArray<TS.TypeElement>, scope: Scope): Member[] {
    const ts = this.ts;
    const out: Member[] = [];
    for (const m of members) {
      if (!m.name) continue;
      if (ts.isPropertySignature(m)) {
        out.push({
          name: nameText(ts, m.name),
          scope,
          optional: !!m.questionToken,
          method: false,
          ...(m.type && { type: m.type }),
        });
      } else if (ts.isMethodSignature(m)) {
        out.push({ name: nameText(ts, m.name), scope, optional: !!m.questionToken, method: true });
      }
    }
    return out;
  }

  /** A prop's sample: its value and, for a stand-in, a note. */
  prop(member: Member): Omit<SampleProp, 'required'> {
    const notes: string[] = [];
    const value = member.type
      ? this.value(member.type, member.scope, member.name, 0, 0, notes)
      : this.byName(member.name, 'any', 0);
    return { name: member.name, value, ...(notes.length > 0 && { note: notes.join('; ') }) };
  }

  /**
   * The value of a type, as source text. `name` is the prop or field it is for (the hint for its
   * content), `index` its position in a list (so list entries differ).
   */
  value(
    node: TS.TypeNode,
    scope: Scope,
    name: string,
    depth: number,
    index: number,
    notes: string[],
  ): string {
    const ts = this.ts;
    const k = ts.SyntaxKind;
    switch (node.kind) {
      case k.StringKeyword:
        return this.byName(name, 'string', index);
      case k.NumberKeyword:
        return this.byName(name, 'number', index);
      case k.BooleanKeyword:
        return this.byName(name, 'boolean', index);
      case k.BigIntKeyword:
        return `${index + 1}n`;
      case k.NullKeyword:
        return 'null';
      case k.UndefinedKeyword:
      case k.VoidKeyword:
        return 'undefined';
      case k.AnyKeyword:
      case k.UnknownKeyword:
        return this.byName(name, 'any', index);
      case k.ObjectKeyword:
        return '{}';
    }
    if (ts.isParenthesizedTypeNode(node))
      return this.value(node.type, scope, name, depth, index, notes);
    if (ts.isLiteralTypeNode(node)) return node.literal.getText();
    if (ts.isTemplateLiteralTypeNode(node)) return this.byName(name, 'string', index);
    if (ts.isTypeOperatorNode(node)) return this.value(node.type, scope, name, depth, index, notes);
    if (ts.isUnionTypeNode(node)) {
      const useful = node.types.filter(
        (t) =>
          t.kind !== k.UndefinedKeyword &&
          !(ts.isLiteralTypeNode(t) && t.literal.kind === k.NullKeyword),
      );
      // A union of literals ('easy' | 'hard') takes a different one for each entry of a list.
      const literals = useful.filter(ts.isLiteralTypeNode);
      const pick =
        literals.length === useful.length && literals.length > 0
          ? literals[index % literals.length]!
          : (useful[0] ?? node.types[0]!);
      return this.value(pick, scope, name, depth, index, notes);
    }
    if (ts.isArrayTypeNode(node)) return this.list(node.elementType, scope, name, depth, notes);
    if (ts.isTupleTypeNode(node)) {
      const items = node.elements.map((e, i) =>
        this.value(
          ts.isNamedTupleMember(e) ? e.type : ts.isOptionalTypeNode(e) ? e.type : e,
          scope,
          name,
          depth + 1,
          i,
          notes,
        ),
      );
      return inline(items) ? `[${items.join(', ')}]` : block('[', items, ']');
    }
    if (ts.isFunctionTypeNode(node)) {
      const result = node.type;
      if (result.kind === k.VoidKeyword || depth >= MAX_DEPTH) return '() => {}';
      return `() => ${parenthesize(this.value(result, scope, name, depth + 1, index, notes))}`;
    }
    if (ts.isTypeLiteralNode(node) || ts.isIntersectionTypeNode(node))
      return this.object(node, scope, depth, index, notes);
    if (ts.isTypeReferenceNode(node)) return this.reference(node, scope, name, depth, index, notes);
    if (ts.isIndexedAccessTypeNode(node) || ts.isTypeQueryNode(node)) {
      notes.push(`${node.getText()}: give a value`);
      return 'undefined';
    }
    return this.byName(name, 'any', index);
  }

  private reference(
    node: TS.TypeReferenceNode,
    scope: Scope,
    name: string,
    depth: number,
    index: number,
    notes: string[],
  ): string {
    const ts = this.ts;
    const type = entityName(ts, node.typeName);
    const args = node.typeArguments ?? [];
    switch (type) {
      case 'Array':
      case 'ReadonlyArray':
        return args[0] ? this.list(args[0], scope, name, depth, notes) : '[]';
      case 'Set':
      case 'ReadonlySet':
        return args[0] ? `new Set(${this.list(args[0], scope, name, depth, notes)})` : 'new Set()';
      case 'Map':
      case 'ReadonlyMap':
        return 'new Map()';
      case 'Date':
        return `new Date('2026-0${(index % 9) + 1}-15T18:30:00')`;
      case 'Promise':
        return `Promise.resolve(${args[0] ? this.value(args[0], scope, name, depth + 1, index, notes) : ''})`;
      case 'Record': {
        const keys = literalStrings(ts, args[0]);
        const value = args[1];
        if (!value) return '{}';
        const entries = (keys.length > 0 ? keys : ['first', 'second']).map(
          (key, i) => `${propertyKey(key)}: ${this.value(value, scope, key, depth + 1, i, notes)}`,
        );
        return depth >= MAX_DEPTH ? '{}' : objectText(entries);
      }
      case 'Partial':
      case 'Readonly':
      case 'Required':
      case 'Pick':
      case 'Omit':
      case 'NonNullable':
        if (type === 'NonNullable' && args[0])
          return this.value(args[0], scope, name, depth, index, notes);
        return this.object(node, scope, depth, index, notes);
    }
    const declared = scope.get(type);
    const d = declared?.node;
    if (d && ts.isTypeAliasDeclaration(d))
      return this.value(d.type, declared.scope, name, depth, index, notes);
    if (d && ts.isEnumDeclaration(d)) {
      // The preview file does not import the enum: its member's value stands in for it.
      const member = d.members[index % Math.max(d.members.length, 1)];
      const init = member?.initializer;
      if (init && (ts.isStringLiteral(init) || ts.isNumericLiteral(init))) return init.getText();
      return String(index % Math.max(d.members.length, 1));
    }
    if (d && ts.isInterfaceDeclaration(d)) return this.object(node, scope, depth, index, notes);
    // A class or a type of a package: no data the preview can build.
    notes.push(`${type}: give the fields the component reads`);
    return '{}';
  }

  private list(
    element: TS.TypeNode,
    scope: Scope,
    name: string,
    depth: number,
    notes: string[],
  ): string {
    if (depth >= MAX_DEPTH) return '[]';
    const item = singular(name);
    const items = Array.from({ length: LIST_LENGTH }, (_, i) =>
      this.value(element, scope, item, depth + 1, i, notes),
    );
    // One note for the list, not one per entry.
    const unique = [...new Set(notes)];
    notes.splice(0, notes.length, ...unique);
    return inline(items) ? `[${items.join(', ')}]` : block('[', items, ']');
  }

  private object(
    node: TS.TypeNode,
    scope: Scope,
    depth: number,
    index: number,
    notes: string[],
  ): string {
    if (depth >= MAX_DEPTH) return '{}';
    const entries = this.members(node, scope)
      .filter((m) => !m.optional || depth === 0)
      .map((m) => {
        const value = m.method
          ? '() => {}'
          : m.type
            ? this.value(m.type, m.scope, m.name, depth + 1, index, notes)
            : this.byName(m.name, 'any', index);
        return `${propertyKey(m.name)}: ${value}`;
      });
    return objectText(entries);
  }

  /** Props of `defineProps({ title: String, count: { type: Number, required: true } })`. */
  runtimeProps(node: TS.ObjectLiteralExpression): SampleProp[] {
    const ts = this.ts;
    const kinds: Record<string, 'string' | 'number' | 'boolean' | 'array' | 'object' | 'function'> =
      {
        String: 'string',
        Number: 'number',
        Boolean: 'boolean',
        Array: 'array',
        Object: 'object',
        Function: 'function',
      };
    const out: SampleProp[] = [];
    for (const p of node.properties) {
      if (!ts.isPropertyAssignment(p)) continue;
      const name = nameText(ts, p.name);
      let type = p.initializer;
      let required = false;
      if (ts.isObjectLiteralExpression(type)) {
        for (const q of type.properties) {
          if (!ts.isPropertyAssignment(q)) continue;
          const key = nameText(ts, q.name);
          if (key === 'required') required = q.initializer.kind === ts.SyntaxKind.TrueKeyword;
          if (key === 'default') required = false;
        }
        const t = type.properties.find(
          (q): q is TS.PropertyAssignment =>
            ts.isPropertyAssignment(q) && nameText(ts, q.name) === 'type',
        );
        type = t?.initializer ?? type;
      }
      const kind = kinds[type.getText().replace(/\s+as\s+[\s\S]*$/, '')] ?? 'any';
      out.push({ name, required, value: this.byKind(name, kind) });
    }
    return out;
  }

  /** The value of a runtime prop type (what the compiled component declares). */
  byKind(
    name: string,
    kind: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'function' | 'any',
  ): string {
    if (kind === 'array') return '[]';
    if (kind === 'object') return '{}';
    if (kind === 'function') return '() => {}';
    return this.byName(name, kind, 0);
  }

  /** A value of a primitive type that fits the name: `score` → 1250, `title` → 'Title'. */
  byName(name: string, kind: 'string' | 'number' | 'boolean' | 'any', index: number): string {
    const words = splitWords(name);
    const has = (...w: string[]) => words.some((x) => w.includes(x));
    const last = words.at(-1) ?? '';
    if (kind === 'any') {
      if (has('on', 'handler', 'callback') || /^on[A-Z]/.test(name)) return '() => {}';
      if (has('is', 'has', 'can', 'should', 'disabled', 'enabled', 'visible', 'open'))
        kind = 'boolean';
      else if (has(...NUMBER_WORDS)) kind = 'number';
      else kind = 'string';
    }
    if (kind === 'boolean') {
      if (words[0] === 'is' || words[0] === 'has' || has('disabled', 'hidden', 'locked', 'muted'))
        return index % 2 === 1 ? 'true' : 'false';
      return index % 2 === 1 ? 'false' : 'true';
    }
    if (kind === 'number') return String(numberFor(words, index));
    return quote(stringFor(name, words, last, index, this.context.image));
  }
}

const NUMBER_WORDS = [
  'count',
  'total',
  'amount',
  'score',
  'points',
  'max',
  'min',
  'level',
  'lives',
  'hp',
  'health',
  'index',
  'skin',
  'size',
  'width',
  'height',
  'x',
  'y',
  'progress',
  'ratio',
  'volume',
  'percent',
  'time',
  'timer',
  'duration',
  'seconds',
  'delay',
  'speed',
  'rank',
  'round',
  'player',
  'number',
  'value',
  'step',
  'steps',
  'opacity',
  'alpha',
  'angle',
  'gold',
  'coins',
  'price',
  'damage',
  'id',
];

function numberFor(words: string[], index: number): number {
  const has = (...w: string[]) => words.some((x) => w.includes(x));
  if (has('progress', 'ratio', 'volume', 'opacity', 'alpha')) return [0.6, 0.35, 0.8][index % 3]!;
  if (has('percent')) return [60, 35, 80][index % 3]!;
  if (has('score', 'points', 'gold', 'coins', 'xp')) return [1250, 980, 640][index % 3]!;
  if (has('price', 'cost')) return [120, 80, 300][index % 3]!;
  if (has('index', 'skin', 'selected', 'current', 'x', 'y', 'angle')) return index;
  if (has('player', 'rank', 'round', 'id', 'number', 'level', 'step')) return index + 1;
  if (has('lives', 'hp', 'health')) return 3 - (index % 3);
  if (has('max', 'total', 'count', 'amount', 'steps')) return [5, 3, 8][index % 3]!;
  if (has('min')) return 1;
  if (has('time', 'timer', 'duration', 'seconds', 'remaining')) return [30, 45, 10][index % 3]!;
  if (has('delay')) return 300;
  if (has('ms')) return 500;
  if (has('size', 'width', 'height')) return 96;
  if (has('speed')) return 120;
  if (has('damage')) return [12, 7, 20][index % 3]!;
  return index + 1;
}

const NAMES = ['Alex', 'Sam', 'Robin', 'Charlie', 'Jules', 'Morgan', 'Noa', 'Kai'];
const SENTENCES = [
  'A short line of sample text to see how the component wraps it.',
  'Another line of sample text, a little longer, to check the spacing between lines.',
  'A third sample line.',
];

function stringFor(
  name: string,
  words: string[],
  last: string,
  index: number,
  image: string | undefined,
): string {
  const has = (...w: string[]) => words.some((x) => w.includes(x));
  const n = index > 0 ? ` ${index + 1}` : '';
  if (has('color', 'colour', 'tint', 'background', 'fill'))
    return ['#ffcc00', '#4fc3f7', '#ef5350'][index % 3]!;
  if (
    has('image', 'img', 'src', 'icon', 'sprite', 'avatar', 'picture', 'portrait', 'texture', 'art')
  )
    return image ?? `assets/${last}${index + 1}.png`;
  if (has('url', 'href', 'link')) return `https://example.com/${index + 1}`;
  if (has('email', 'mail')) return `player${index + 1}@example.com`;
  if (has('date', 'day')) return `2026-0${(index % 9) + 1}-15`;
  if (has('time') && !has('label', 'text')) return ['12:30', '08:15', '23:05'][index % 3]!;
  if (has('id', 'key', 'slug', 'uuid'))
    return `${words.filter((w) => w !== 'id').join('-') || 'item'}-${index + 1}`;
  if (has('locale', 'lang', 'language')) return ['en', 'fr', 'ja'][index % 3]!;
  if (has('description', 'text', 'body', 'message', 'content', 'summary', 'hint', 'tip', 'line'))
    return SENTENCES[index % SENTENCES.length]!;
  if (
    last === 'name' ||
    has('player', 'user', 'username', 'nickname', 'author', 'speaker', 'character')
  )
    return NAMES[index % NAMES.length]!;
  if (has('scene')) return 'title';
  if (has('action')) return 'confirm';
  if (has('key') || has('shortcut')) return 'Enter';
  const label = words.filter((w) => !['label', 'title', 'caption', 'heading', 'text'].includes(w));
  const base = sentenceCase(label.length > 0 ? label : words.length > 0 ? words : [name]);
  return `${base}${n}`;
}

/** `playerName`, `player-name`, `player_name` → `['player', 'name']`. */
function splitWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_\-$]+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);
}

function sentenceCase(words: string[]): string {
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The entry name of a list prop: `players` → `player`, `entries` → `entry`. */
function singular(name: string): string {
  if (/ies$/.test(name)) return name.replace(/ies$/, 'y');
  if (/(ss|us)$/.test(name)) return name;
  return name.replace(/s$/, '');
}

function literalStrings(ts: typeof TS, node: TS.TypeNode | undefined): string[] {
  if (!node) return [];
  const types = ts.isUnionTypeNode(node) ? node.types : [node];
  return types.flatMap((t) =>
    ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal) ? [t.literal.text] : [],
  );
}

function join(dir: string, specifier: string): string {
  const parts = dir.split(/[\\/]/);
  for (const part of specifier.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function quote(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** A property name as written in an object literal. */
export function propertyKey(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : quote(name);
}

function parenthesize(value: string): string {
  return value.startsWith('{') ? `(${value})` : value;
}

const INLINE_WIDTH = 72;

function inline(items: string[]): boolean {
  return items.every((i) => !i.includes('\n')) && items.join(', ').length <= INLINE_WIDTH;
}

function block(open: string, items: string[], close: string): string {
  if (items.length === 0) return `${open}${close}`;
  const body = items.map((i) => indent(i, '  ') + ',').join('\n');
  return `${open}\n${body}\n${close}`;
}

function objectText(entries: string[]): string {
  if (entries.length === 0) return '{}';
  return inline(entries) ? `{ ${entries.join(', ')} }` : block('{', entries, '}');
}

/** Indents every line of a value but its first's start: values are written after `name: `. */
export function indent(text: string, by: string): string {
  return text
    .split('\n')
    .map((line) => (line ? by + line : line))
    .join('\n');
}
