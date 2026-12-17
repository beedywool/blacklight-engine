// Reads locales/<lang>.json with the position of every key, and changes one message without
// touching the rest of the file. No imports: the VS Code extension bundles this file too.

/** A JSON value and where it is in the text. */
export interface JsonNode {
  start: number;
  end: number;
  /** Set for strings, numbers, booleans and null. */
  value?: string | number | boolean | null;
  /** Set for objects. */
  entries?: JsonEntry[];
  /** Set for arrays. */
  items?: JsonNode[];
}

/** One property of a JSON object. */
export interface JsonEntry {
  key: string;
  keyStart: number;
  keyEnd: number;
  node: JsonNode;
}

/** A syntax error and its place. */
export class JsonSyntaxError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
  }
}

/** Parses JSON, keeping positions. @throws JsonSyntaxError */
export function parseJson(text: string): JsonNode {
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const fail = (what: string): never => {
    throw new JsonSyntaxError(
      at >= text.length ? `${what}, but the file ends` : `${what} at "${text.slice(at, at + 12)}"`,
      Math.min(at, text.length),
    );
  };
  const space = () => {
    while (/[ \t\r\n]/.test(text[at] ?? '')) at++;
  };
  const string = (): string => {
    const start = at++;
    while (at < text.length && text[at] !== '"' && text[at] !== '\n')
      at += text[at] === '\\' ? 2 : 1;
    if (text[at] !== '"') {
      at = start;
      return fail('A string is not closed');
    }
    at++;
    try {
      return JSON.parse(text.slice(start, at)) as string;
    } catch {
      at = start;
      return fail('Invalid string');
    }
  };
  const value = (): JsonNode => {
    space();
    const start = at;
    const c = text[at];
    if (c === '"') {
      const content = string();
      return { start, end: at, value: content };
    }
    if (c === '{') {
      at++;
      const entries: JsonEntry[] = [];
      space();
      if (text[at] === '}') return { start, end: ++at, entries };
      for (;;) {
        space();
        if (text[at] !== '"') fail('Expected a key in double quotes');
        const keyStart = at;
        const key = string();
        const keyEnd = at;
        space();
        if (text[at] !== ':') fail('Expected ":"');
        at++;
        entries.push({ key, keyStart, keyEnd, node: value() });
        space();
        if (text[at] === '}') return { start, end: ++at, entries };
        if (text[at] !== ',') fail('Expected "," or "}"');
        at++;
      }
    }
    if (c === '[') {
      at++;
      const items: JsonNode[] = [];
      space();
      if (text[at] === ']') return { start, end: ++at, items };
      for (;;) {
        items.push(value());
        space();
        if (text[at] === ']') return { start, end: ++at, items };
        if (text[at] !== ',') fail('Expected "," or "]"');
        at++;
      }
    }
    const word = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(
      text.slice(at, at + 64),
    )?.[0];
    if (!word) return fail('Expected a value');
    at += word.length;
    return { start, end: at, value: JSON.parse(word) as number | boolean | null };
  };
  const root = value();
  space();
  if (at < text.length) fail('Unexpected text after the end of the JSON');
  return root;
}

/** 1-based line and column of an offset. */
export function positionOf(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const lineStart = before.lastIndexOf('\n') + 1;
  return { line: before.split('\n').length, column: offset - lineStart + 1 };
}

const PLURAL_FORM = /^(?:zero|one|two|few|many|other|=\d+)$/;

/** One message of a language file: a string, or plural forms. */
export interface LocaleMessage {
  /** Dotted key (`menu.start`). */
  key: string;
  text?: string;
  forms?: Record<string, string>;
  /** Set when the value is neither: what it is (`a number`). */
  invalid?: string;
  /** Range of the key in the file. */
  keyStart: number;
  keyEnd: number;
  /** Range of the value in the file. */
  start: number;
  end: number;
}

/** A language file, read. */
export interface LocaleFile {
  lang: string;
  /** Project path (`locales/ja.json`). */
  path: string;
  source: string;
  messages: Map<string, LocaleMessage>;
  /**
   * Objects holding only plural form names but no `other`: plural forms that lack it, or a group
   * that happens to use those names. Only the other languages can tell.
   */
  withoutOther: Map<string, LocaleMessage>;
  /** Keys written twice in the same object. */
  duplicates: { key: string; start: number; end: number }[];
  error?: { message: string; offset: number };
}

function describe(node: JsonNode): string {
  if (node.items) return 'a list';
  return node.value === null ? 'null' : `a ${typeof node.value}`;
}

/** Reads a language file; a syntax error is returned in `error`, not thrown. */
export function readLocale(lang: string, path: string, source: string): LocaleFile {
  const file: LocaleFile = {
    lang,
    path,
    source,
    messages: new Map(),
    withoutOther: new Map(),
    duplicates: [],
  };
  let root: JsonNode;
  try {
    root = parseJson(source);
  } catch (error) {
    if (!(error instanceof JsonSyntaxError)) throw error;
    file.error = { message: error.message, offset: error.offset };
    return file;
  }
  if (!root.entries) {
    file.error = { message: 'The file must hold one object of translations', offset: root.start };
    return file;
  }
  const visit = (entries: JsonEntry[], prefix: string) => {
    const seen = new Set<string>();
    for (const { key: name, keyStart, keyEnd, node } of entries) {
      const key = prefix + name;
      if (seen.has(name)) file.duplicates.push({ key, start: keyStart, end: keyEnd });
      seen.add(name);
      const message: LocaleMessage = { key, keyStart, keyEnd, start: node.start, end: node.end };
      if (typeof node.value === 'string') {
        file.messages.set(key, { ...message, text: node.value });
      } else if (node.entries) {
        const allForms =
          node.entries.length > 0 &&
          node.entries.every((e) => PLURAL_FORM.test(e.key) && typeof e.node.value === 'string');
        const plural = {
          ...message,
          forms: Object.fromEntries(node.entries.map((e) => [e.key, String(e.node.value)])),
        };
        if (allForms && node.entries.some((e) => e.key === 'other')) file.messages.set(key, plural);
        else {
          if (allForms) file.withoutOther.set(key, plural);
          visit(node.entries, `${key}.`);
        }
      } else file.messages.set(key, { ...message, invalid: describe(node) });
    }
  };
  visit(root.entries, '');
  return file;
}

/** Names between braces in a message: `'Hello {name}'` → `['name']`. */
export function placeholders(message: LocaleMessage): Set<string> {
  const texts = message.forms ? Object.values(message.forms) : [message.text ?? ''];
  return new Set(texts.flatMap((t) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!)));
}

/** Finds a key like the runtime does: the whole key in the object first, then its parts. */
function locate(
  root: JsonNode,
  key: string,
): { found?: JsonEntry; parent: JsonNode; rest: string[] } {
  const whole = root.entries?.find((e) => e.key === key);
  if (whole) return { found: whole, parent: root, rest: [] };
  const parts = key.split('.');
  let parent = root;
  for (let i = 0; i < parts.length; i++) {
    const entry = parent.entries?.findLast((e) => e.key === parts[i]);
    if (!entry) return { parent, rest: parts.slice(i) };
    if (i === parts.length - 1) return { found: entry, parent, rest: [] };
    if (!entry.node.entries)
      throw new Error(
        `Cannot add "${key}": "${parts.slice(0, i + 1).join('.')}" is a message, not a group. Choose another key.`,
      );
    parent = entry.node;
  }
  return { parent, rest: [] };
}

/** Where the closest existing part of a key is, to point at when the key itself is missing. */
export function nearestOffset(source: string, key: string): number {
  try {
    const root = parseJson(source);
    const parts = key.split('.');
    let node = root;
    let offset = root.start;
    for (const part of parts) {
      const entry = node.entries?.find((e) => e.key === part);
      if (!entry) break;
      offset = entry.keyStart;
      node = entry.node;
    }
    return offset;
  } catch {
    return 0;
  }
}

const indentAt = (text: string, offset: number) =>
  /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', offset - 1) + 1))![0];

/**
 * Returns the file's text with one message changed, added (groups are created as needed) or, with
 * `undefined`, removed. Everything else keeps its formatting and order.
 *
 * @throws Error when the file is not valid JSON or the key goes through an existing message.
 */
export function setMessage(
  source: string,
  key: string,
  value: string | Record<string, string> | undefined,
): string {
  const text = source.trim() === '' ? '{}\n' : source;
  if (!key || key.split('.').some((part) => part.trim() === ''))
    throw new Error(`"${key}" is not a key: write names separated by dots, like "menu.start".`);
  const root = parseJson(text);
  if (!root.entries) throw new Error('The file must hold one object of translations.');
  const unit = /\n([ \t]+)"/.exec(text)?.[1] ?? '  ';
  const { found, parent, rest } = locate(root, key);

  if (value === undefined) {
    if (!found) return text;
    const entries = parent.entries!;
    const index = entries.indexOf(found);
    // With its comma: the one before it, or the one after when it is the first.
    if (entries.length === 1) return `${text.slice(0, parent.start)}{}${text.slice(parent.end)}`;
    return index > 0
      ? text.slice(0, entries[index - 1]!.node.end) + text.slice(found.node.end)
      : text.slice(0, found.keyStart) + text.slice(entries[1]!.keyStart);
  }

  const print = (item: unknown, indent: string): string => {
    if (typeof item === 'string') return JSON.stringify(item);
    const entries = Object.entries(item as Record<string, unknown>);
    const inline = `{ ${entries.map(([k, v]) => `${JSON.stringify(k)}: ${print(v, indent)}`).join(', ')} }`;
    if (
      !inline.includes('\n') &&
      entries.every(([, v]) => typeof v === 'string') &&
      inline.length + indent.length < 90 &&
      entries.length > 1
    )
      return inline;
    const inner = indent + unit;
    return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${print(v, inner)}`).join(',\n')}\n${indent}}`;
  };

  if (found) {
    const indent = indentAt(text, found.keyStart);
    return text.slice(0, found.node.start) + print(value, indent) + text.slice(found.node.end);
  }
  const nested = rest.slice(1).reduceRight<unknown>((inner, part) => ({ [part]: inner }), value);
  const entries = parent.entries!;
  const last = entries.at(-1);
  if (!last) {
    const indent = indentAt(text, parent.start);
    const body = `{\n${indent}${unit}${JSON.stringify(rest[0])}: ${print(nested, indent + unit)}\n${indent}}`;
    return text.slice(0, parent.start) + body + text.slice(parent.end);
  }
  // On its own line like its neighbours, unless the object is written on one line.
  const oneLine = !text.slice(parent.start, last.keyStart).includes('\n');
  const indent = indentAt(text, last.keyStart);
  const added = `${JSON.stringify(rest[0])}: ${print(nested, indent)}`;
  return (
    text.slice(0, last.node.end) +
    (oneLine ? `, ${added}` : `,\n${indent}${added}`) +
    text.slice(last.node.end)
  );
}
