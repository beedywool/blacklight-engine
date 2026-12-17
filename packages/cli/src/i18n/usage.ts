// Finds the translation keys a game's code asks for. Reads text with patterns, not a type checker:
// no imports, so the VS Code extension bundles this file too.

/** One place that asks for a translation. */
export interface KeyUsage {
  /** The key, when it is written in full. */
  key?: string;
  /** For a key built at run time, the parts written in the code: `t(`speakers.${id}`)` → `speakers.` and ``. */
  pattern?: { prefix: string; suffix: string };
  /** Range of the key's text (of the whole argument for a key built at run time). */
  start: number;
  end: number;
}

/** What {@link scanSource} finds in one file. */
export interface SourceScan {
  usages: KeyUsage[];
  /** Every string literal: a key listed in data and passed to `t(item.label)` is in use. */
  literals: Set<string>;
}

/** Blanks out comments, keeping every offset. */
function withoutComments(text: string, vue: boolean): string {
  const blank = (part: string) => part.replace(/[^\n]/g, ' ');
  if (vue) {
    // Only scripts have // comments: a template can hold a URL.
    return text
      .replace(/<!--[^]*?-->/g, blank)
      .replace(/(<script\b[^>]*>)([^]*?)(<\/script>)/g, (_, open, code, close) =>
        [open, withoutComments(code as string, false), close].join(''),
      );
  }
  return text.replace(
    /'(?:\\[^]|[^'\\\n])*'|"(?:\\[^]|[^"\\\n])*"|`(?:\\[^]|[^`\\])*`|\/\/[^\n]*|\/\*[^]*?\*\//g,
    (part) => (part.startsWith('/') ? blank(part) : part),
  );
}

const CLOSERS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/** End of the string literal that starts at `at` (after its closing quote). */
function skipString(text: string, at: number): number {
  const quote = text[at]!;
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === quote) return i + 1;
    else if (quote === '`' && text[i] === '$' && text[i + 1] === '{') i = endOf(text, i + 2, '}');
    else if (quote !== '`' && text[i] === '\n') return i;
  }
  return text.length;
}

/** Offset of the first character of `stops` at the same nesting level, from `at`. */
function endOf(text: string, at: number, stops: string): number {
  for (let i = at; i < text.length; i++) {
    const c = text[i]!;
    if (stops.includes(c)) return i;
    if (c === "'" || c === '"' || c === '`') i = skipString(text, i) - 1;
    else if (CLOSERS[c]) i = endOf(text, i + 1, CLOSERS[c]);
    else if (')]}'.includes(c)) return i;
  }
  return text.length;
}

const unescape = (text: string) => text.replace(/\\(.)/g, '$1');

/** The keys an expression can give: literals, parts of a template, both sides of a `?:`. */
function keysOf(text: string, from: number, to: number): KeyUsage[] {
  let start = from;
  let end = to;
  while (start < end && /\s/.test(text[start]!)) start++;
  while (end > start && /\s/.test(text[end - 1]!)) end--;
  const cast = /\s+as\s+[\w.<>[\]'"| ]+$/.exec(text.slice(start, end));
  if (cast) end -= cast[0].length;
  const first = text[start];
  if (first === '(' && endOf(text, start + 1, ')') === end - 1)
    return keysOf(text, start + 1, end - 1);

  // `a ? b : c` at this level (not `?.` or `??`).
  for (let i = start; i < end; i++) {
    const c = text[i]!;
    if (c === "'" || c === '"' || c === '`') i = skipString(text, i) - 1;
    else if (CLOSERS[c]) i = endOf(text, i + 1, CLOSERS[c]);
    else if (c === '?' && (text[i + 1] === '.' || text[i + 1] === '?')) i++;
    else if (c === '?') {
      let depth = 0;
      for (let j = i + 1; j < end; j++) {
        const d = text[j]!;
        if (d === "'" || d === '"' || d === '`') j = skipString(text, j) - 1;
        else if (CLOSERS[d]) j = endOf(text, j + 1, CLOSERS[d]);
        else if (d === '?' && text[j + 1] !== '.' && text[j + 1] !== '?') depth++;
        else if (d === ':' && depth-- === 0)
          return [...keysOf(text, i + 1, j), ...keysOf(text, j + 1, end)];
      }
      break;
    }
  }

  const dynamic = (prefix: string, suffix: string): KeyUsage[] => [
    { pattern: { prefix, suffix }, start, end },
  ];
  if (first === "'" || first === '"' || first === '`') {
    const close = skipString(text, start);
    const content = text.slice(start + 1, close - 1);
    const hole = first === '`' ? content.indexOf('${') : -1;
    if (close === end) {
      if (hole < 0) return [{ key: unescape(content), start: start + 1, end: close - 1 }];
      return dynamic(content.slice(0, hole), content.slice(content.lastIndexOf('}') + 1));
    }
    // 'menu.' + name
    if (/^\s*\+/.test(text.slice(close, end)))
      return dynamic(hole < 0 ? content : content.slice(0, hole), '');
  }
  return dynamic('', '');
}

/**
 * Finds `t('…')`, `$t('…')`, `i18n.t('…')`, `i18n.has('…')` and the `key` of a `LocalizedText` in
 * a source file.
 */
export function scanSource(source: string, path: string): SourceScan {
  const vue = path.endsWith('.vue');
  const text = withoutComments(source, vue);
  const usages: KeyUsage[] = [];
  const literals = new Set<string>();
  for (const pattern of [
    /'((?:\\.|[^'\\\n])*)'/g,
    /"((?:\\.|[^"\\\n])*)"/g,
    /`((?:\\.|[^`\\$])*)`/g,
  ])
    for (const match of text.matchAll(pattern)) literals.add(unescape(match[1]!));
  if (!/\.(?:vue|[cm]?[jt]sx?)$/.test(path)) return { usages, literals };

  // A function called `t` is the translator only when the file imports it (`t`, or `t as tr`).
  const names = ['\\$t'];
  const imported = /import\s*(?:\w+\s*,\s*)?\{([^}]*)\}/g;
  for (const match of text.matchAll(imported)) {
    const name = /(?:^|,)\s*t(?:\s+as\s+(\w+))?\s*(?=,|$)/.exec(match[1]!);
    if (name) names.push(name[1] ?? 't');
  }
  const calls = new RegExp(
    `(?<![\\w$.])(?:${names.join('|')})\\s*\\(|(?:\\bi18n|\\buseI18n\\(\\))\\.(?:t|has)\\s*\\(`,
    'g',
  );
  for (const match of text.matchAll(calls)) {
    const start = match.index + match[0].length;
    usages.push(...keysOf(text, start, endOf(text, start, ',)')));
  }
  for (const match of text.matchAll(/\bspawn(?:Many)?\s*\(\s*LocalizedText\s*,/g)) {
    const from = match.index + match[0].length;
    const call = text.slice(from, endOf(text, from, ')'));
    const key = /(?<![\w$.'"])key\s*:/.exec(call);
    if (!key) continue;
    const start = from + key.index + key[0].length;
    usages.push(...keysOf(text, start, endOf(text, start, ',}')));
  }
  return { usages, literals };
}
