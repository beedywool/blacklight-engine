// Writes an edited map back into the text of its file, changing only what the edit changed: the
// rest keeps its formatting, its key order and the fields the editor does not know, and the diff
// of a brush stroke is the lines of the cells it painted.
import type { MapFile } from './tilemap';

const WIDTH = 100;

/** One-line JSON with spaces, like Prettier prints short values. */
function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    return `{ ${entries.map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`).join(', ')} }`;
  }
  return JSON.stringify(value) ?? 'null';
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

class Printer {
  constructor(
    /** Cells in a row: `tiles` and `heights` get one line for each row of the map. */
    private readonly columns: number,
    private readonly step: string,
  ) {}

  print(value: unknown, indent: string, key = '', top = false): string {
    const inner = indent + this.step;
    const rows =
      Array.isArray(value) &&
      (key === 'tiles' || key === 'heights') &&
      value.length >= this.columns &&
      typeof value[0] === 'number';
    if (rows) {
      const lines: string[] = [];
      for (let i = 0; i < value.length; i += this.columns)
        lines.push(inner + value.slice(i, i + this.columns).join(', '));
      return `[\n${lines.join(',\n')}\n${indent}]`;
    }
    if (!top && !holdsMap(value)) {
      const one = inline(value);
      if (indent.length + (key ? key.length + 4 : 0) + one.length < WIDTH) return one;
    }
    if (Array.isArray(value)) {
      if (value.length === 0) return '[]';
      if (value.every((v) => typeof v === 'number')) return this.wrap(value as number[], indent);
      return `[\n${value.map((v) => inner + this.print(v, inner)).join(',\n')}\n${indent}]`;
    }
    if (isRecord(value)) {
      const entries = Object.entries(value).filter(([, v]) => v !== undefined);
      if (entries.length === 0) return '{}';
      return `{\n${entries
        .map(([k, v]) => `${inner}${JSON.stringify(k)}: ${this.print(v, inner, k)}`)
        .join(',\n')}\n${indent}}`;
    }
    return inline(value);
  }

  /** A long list of numbers (solid tiles), as many on a line as fit. */
  private wrap(values: number[], indent: string): string {
    const inner = indent + this.step;
    const lines: string[] = [];
    let line = '';
    values.forEach((value, i) => {
      const item = `${value}${i < values.length - 1 ? ',' : ''}`;
      if (line && inner.length + line.length + 1 + item.length > WIDTH) {
        lines.push(inner + line);
        line = item;
      } else line += `${line ? ' ' : ''}${item}`;
    });
    lines.push(inner + line);
    return `[\n${lines.join('\n')}\n${indent}]`;
  }
}

/** Layers are always opened out, even a tiny one: their lines stay where they are as they grow. */
const holdsMap = (value: unknown): boolean =>
  (isRecord(value) && ('tiles' in value || 'objects' in value) && 'type' in value) ||
  (Array.isArray(value) && value.some(holdsMap));

/** The text of a new map file. */
export function printMap(file: MapFile): string {
  return `${new Printer(file.columns, '  ').print(file, '', '', true)}\n`;
}

// ——— Finding values in the text ———

/** End of the JSON value starting at `i` (the text is known to be valid). */
function skip(text: string, i: number): number {
  const c = text.charCodeAt(i);
  if (c === 34) return skipString(text, i);
  if (c !== 91 && c !== 123) {
    while (i < text.length && !' \t\r\n,]}'.includes(text[i]!)) i++;
    return i;
  }
  let depth = 0;
  for (; ; i++) {
    const d = text.charCodeAt(i);
    if (d === 34) i = skipString(text, i) - 1;
    else if (d === 91 || d === 123) depth++;
    else if ((d === 93 || d === 125) && --depth === 0) return i + 1;
    else if (Number.isNaN(d)) throw new Error('Unexpected end of the map file.');
  }
}

function skipString(text: string, i: number): number {
  for (i++; text.charCodeAt(i) !== 34; i++) if (text.charCodeAt(i) === 92) i++;
  return i + 1;
}

function skipSpace(text: string, i: number): number {
  for (let c = text.charCodeAt(i); c === 32 || (c >= 9 && c <= 13); c = text.charCodeAt(i)) i++;
  return i;
}

interface Slot {
  key: string;
  /** Start of the key (of the value, in a list). */
  from: number;
  /** Start and end of the value. */
  start: number;
  end: number;
}

/** The members of the object or the items of the list starting at `i`. */
function slots(text: string, i: number): Slot[] {
  const keyed = text[i] === '{';
  const out: Slot[] = [];
  i = skipSpace(text, i + 1);
  while (text[i] !== ']' && text[i] !== '}') {
    const from = i;
    let key = '';
    if (keyed) {
      const end = skipString(text, i);
      key = JSON.parse(text.slice(i, end)) as string;
      i = skipSpace(text, skipSpace(text, end) + 1);
    }
    const start = i;
    const end = skip(text, i);
    out.push({ key, from, start, end });
    i = skipSpace(text, end);
    if (text[i] === ',') i = skipSpace(text, i + 1);
  }
  return out;
}

const same = (a: unknown, b: unknown): boolean =>
  a === b ||
  (typeof a === 'object' &&
    typeof b === 'object' &&
    a !== null &&
    b !== null &&
    JSON.stringify(a) === JSON.stringify(b));

const isNumbers = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length > 0 && typeof value[0] === 'number';

class Patcher {
  /** Text between two kept places, in order. */
  private readonly out: string[] = [];
  private at = 0;

  constructor(
    private readonly text: string,
    private readonly printer: Printer,
    private readonly step: string,
  ) {}

  finish(): string {
    this.out.push(this.text.slice(this.at));
    return this.out.join('');
  }

  private write(from: number, to: number, value: string): void {
    this.out.push(this.text.slice(this.at, from), value);
    this.at = to;
  }

  /** Spaces at the start of the line `i` is on. */
  private indentAt(i: number): string {
    const line = this.text.lastIndexOf('\n', i) + 1;
    return /^[ \t]*/.exec(this.text.slice(line, line + 200))![0];
  }

  value(start: number, end: number, before: unknown, after: unknown, key = ''): void {
    if (before === after) return;
    if (isRecord(before) && isRecord(after)) return this.record(start, end, before, after, key);
    if (isNumbers(before) && isNumbers(after) && before.length === after.length)
      return this.numbers(start, before, after);
    if (
      Array.isArray(before) &&
      Array.isArray(after) &&
      after.length > 0 &&
      before.length > 0 &&
      !isNumbers(after)
    )
      return this.list(start, end, before, after, key);
    if (same(before, after)) return;
    this.write(start, end, this.printer.print(after, this.indentAt(start), key));
  }

  /** Only the numbers that changed. */
  private numbers(start: number, before: number[], after: number[]): void {
    let i = start + 1;
    for (let k = 0; k < before.length; k++) {
      i = skipSpace(this.text, i);
      let end = i;
      for (let c = this.text.charCodeAt(end); c !== 44 && c !== 93 && c > 32;)
        c = this.text.charCodeAt(++end);
      if (before[k] !== after[k]) this.write(i, end, String(after[k]));
      i = skipSpace(this.text, end) + 1;
    }
  }

  private record(
    start: number,
    end: number,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    key: string,
  ): void {
    const members = slots(this.text, start);
    const keys = Object.keys(after).filter((k) => after[k] !== undefined);
    const gone = members.some((m) => after[m.key] === undefined);
    const added = keys.filter((k) => !members.some((m) => m.key === k));
    const oneLine = !this.text.slice(start, end).includes('\n');
    if (members.length === 0 || (oneLine && (added.length > 0 || gone))) {
      // A short object stays on its line while it fits.
      this.write(start, end, this.printer.print(after, this.indentAt(start), key));
      return;
    }
    const indent = this.indentAt(members[0]!.from);
    if (!gone) {
      for (const m of members) this.value(m.start, m.end, before[m.key], after[m.key], m.key);
      const last = members.at(-1)!.end;
      if (added.length)
        this.write(last, last, added.map((k) => this.member(k, after, indent)).join(''));
      return;
    }
    // A member went away: its line goes with it, and the comma before the last one.
    const kept = members.filter((m) => after[m.key] !== undefined);
    if (kept.length === 0) {
      this.write(start, end, this.printer.print(after, this.indentAt(start), key));
      return;
    }
    let from = members[0]!.from;
    kept.forEach((m, i) => {
      this.write(from, m.from, i ? `,\n${indent}` : '');
      this.value(m.start, m.end, before[m.key], after[m.key], m.key);
      from = m.end;
    });
    const last = members.at(-1)!.end;
    this.write(from, last, added.map((k) => this.member(k, after, indent)).join(''));
  }

  private member(key: string, from: Record<string, unknown>, indent: string): string {
    return `,\n${indent}${JSON.stringify(key)}: ${this.printer.print(from[key], indent, key)}`;
  }

  /** Items that are the same object keep their text, wherever they moved. */
  private list(start: number, end: number, before: unknown[], after: unknown[], key: string): void {
    const items = slots(this.text, start);
    const indexOf = new Map(before.map((item, i) => [item, i]));
    const remaining = new Set(after);
    if (before.length === after.length) {
      // Moved items are rewritten below; otherwise each is edited where it is.
      const moved = after.some((item, i) => item !== before[i] && indexOf.has(item));
      if (!moved) {
        items.forEach((slot, i) => this.value(slot.start, slot.end, before[i], after[i]));
        return;
      }
    }
    const oneLine = !this.text.slice(start, end).includes('\n');
    const outer = this.indentAt(start);
    if (oneLine) {
      this.write(start, end, this.printer.print(after, outer, key));
      return;
    }
    const indent = this.indentAt(items[0]!.start);
    const nested = indent === outer ? outer + this.step : indent;
    const texts = after.map((item, i) => {
      const index = indexOf.get(item);
      if (index !== undefined) return this.text.slice(items[index]!.start, items[index]!.end);
      // An edited item of a list that also grew or shrank.
      if (isRecord(item) && sameId(before[i], item) && !remaining.has(before[i])) {
        const slot = items[i]!;
        const part = new Patcher(this.text.slice(0, slot.end), this.printer, this.step);
        part.at = slot.start;
        part.value(slot.start, slot.end, before[i], item);
        return part.finish();
      }
      return this.printer.print(item, nested);
    });
    this.write(items[0]!.start, items.at(-1)!.end, texts.join(`,\n${nested}`));
  }
}

const sameId = (a: unknown, b: unknown): boolean =>
  isRecord(a) &&
  isRecord(b) &&
  (a.id ?? a.name) !== undefined &&
  (a.id ?? a.name) === (b.id ?? b.name);

/**
 * The text of a map file after an edit. `before` is the map parsed from `text`, `after` what
 * {@link applyMapEdit} made of it: what both share by reference is left as it is written.
 *
 * @example
 * ```ts
 * const map = parseMap(text);
 * patchMapText(text, map, applyMapEdit(map, { op: 'cells', layer: 0, cells: [12, 3] }));
 * // the text with one number changed
 * ```
 */
export function patchMapText(text: string, before: MapFile, after: MapFile): string {
  if (before === after) return text;
  const eol = text.includes('\r\n');
  const source = eol ? text.replaceAll('\r\n', '\n') : text;
  const step = /^\{\s*\n([ \t]+)/.exec(source)?.[1] ?? '  ';
  const start = skipSpace(source, source.charCodeAt(0) === 0xfeff ? 1 : 0);
  const patcher = new Patcher(source, new Printer(after.columns, step), step);
  patcher.value(start, skip(source, start), before, after);
  const out = patcher.finish();
  return eol ? out.replaceAll('\n', '\r\n') : out;
}

/** The smallest range that turns one text into another, for a document edit. */
export function changedRange(
  before: string,
  after: string,
): { start: number; end: number; text: string } | undefined {
  if (before === after) return undefined;
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let tail = 0;
  while (
    tail < most - start &&
    before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)
  )
    tail++;
  // Never between the two characters of a Windows line break.
  if (before[start - 1] === '\r') start--;
  if (tail && before[before.length - tail] === '\n' && before[before.length - tail - 1] === '\r')
    tail--;
  return { start, end: before.length - tail, text: after.slice(start, after.length - tail) };
}
