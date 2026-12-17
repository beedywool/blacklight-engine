// `blacklight i18n check`: compares the languages of a game with each other and with its code. The
// VS Code extension runs the same function on unsaved text, so it only needs Node's file functions.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fontFolderLanguages, localeFontFolder } from '../../../ui/src/locale-font-set';
import { compareInk, inkStructure } from './ink-structure';
import {
  nearestOffset,
  placeholders,
  positionOf,
  readLocale,
  type LocaleFile,
  type LocaleMessage,
} from './locale-file';
import { scanSource, type KeyUsage } from './usage';

/** One problem found by `blacklight i18n check`. */
export interface I18nIssue {
  /** Project path, forward slashes. */
  file: string;
  /** 1-based line. */
  line: number;
  /** 1-based column, when the problem is one word of the line. */
  column?: number;
  /** Length of that word. */
  length?: number;
  rule: string;
  /** `info`: worth a look, nothing is proved. */
  severity: 'error' | 'warning' | 'info';
  message: string;
  key?: string;
  language?: string;
}

/** Where the code asks for a key, with its file. */
export interface LocatedUsage extends KeyUsage {
  file: string;
  line: number;
  column: number;
}

/** Everything {@link checkI18n} learned about a game. */
export interface I18nReport {
  languages: string[];
  /** Language that fills missing keys, and that the others are compared with. */
  fallback: string;
  /** Number of different keys in the language files. */
  keys: number;
  /** Stories compared between languages (`main.ink`). */
  stories: string[];
  issues: I18nIssue[];
  /** Calls whose key is built at run time: the check cannot follow them. */
  dynamic: { file: string; line: number; pattern: string }[];
  notes: string[];
}

/** Options of {@link checkI18n}. */
export interface I18nCheckOptions {
  /** `locales.fallback` of the configuration. @defaultValue `'en'` */
  fallback?: string;
  /** Text of a file, by absolute path, in place of what is on disk (unsaved editors). */
  override?: (path: string) => string | undefined;
  /** Compiles a story to find its syntax errors; throws with the list of errors. */
  compileInk?: (file: string) => unknown;
}

const SOURCE_DIRS = [
  'scenes',
  'objects',
  'ui',
  'data',
  'modules',
  'behaviors',
  'animations',
  'models',
  'assets',
  'src',
];
const SOURCE_FILE = /\.(?:vue|json|[cm]?[jt]sx?)$/;
const LANGUAGE_TAG = /^[a-z]{2,3}(?:[-_][A-Za-z0-9]+)*$/;
/**
 * Keys the engine itself asks for: its screens' texts (English built in), the names of speakers
 * and of input actions, and those of `@blacklight/rpg` (its windows, and the names of definitions).
 */
const ENGINE_KEYS = /^(?:bl|speakers|actions|rpg)\./;
/** Engine texts with English built in: an English file may leave them out. */
const ENGLISH_BUILT_IN = /^(?:bl|rpg\.(?:kit|battle|stats))\./;

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

const rel = (root: string, file: string) => relative(root, file).split(sep).join('/');

const quoted = (names: Iterable<string>) => [...names].map((n) => `{${n}}`).join(', ');

/** Plural forms whole numbers use in a language: `en` → one, other; `ja` → other. */
export function pluralFormsOf(lang: string): Map<string, number[]> {
  const forms = new Map<string, number[]>();
  let rules: Intl.PluralRules;
  try {
    rules = new Intl.PluralRules(lang.replaceAll('_', '-'));
  } catch {
    return new Map([['other', [2]]]);
  }
  // Counts up to 200 reach every form a player meets; French or Spanish "many" starts at a million.
  for (let n = 0; n <= 200; n++) {
    const form = rules.select(n);
    if (!forms.has(form)) forms.set(form, []);
    forms.get(form)!.push(n);
  }
  const order = ['zero', 'one', 'two', 'few', 'many', 'other'];
  return new Map([...forms].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b)));
}

/** Reads every `locales/<lang>.json` of a game. */
export function readLocales(
  root: string,
  override: I18nCheckOptions['override'] = () => undefined,
): LocaleFile[] {
  const dir = join(root, 'locales');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => {
      const path = join(dir, entry.name);
      return readLocale(
        entry.name.slice(0, -5),
        `locales/${entry.name}`,
        override(path) ?? readFileSync(path, 'utf8'),
      );
    })
    .sort((a, b) => a.lang.localeCompare(b.lang));
}

/** Every place of the game's code that asks for a translation, and every string it holds. */
export function readUsages(
  root: string,
  override: I18nCheckOptions['override'] = () => undefined,
): { usages: LocatedUsage[]; literals: Set<string> } {
  const files = SOURCE_DIRS.flatMap((dir) => walk(join(root, dir)));
  for (const entry of readdirSync(root, { withFileTypes: true }))
    if (entry.isFile() && /\.[cm]?[jt]s$/.test(entry.name)) files.push(join(root, entry.name));
  const usages: LocatedUsage[] = [];
  const literals = new Set<string>();
  for (const path of files) {
    if (!SOURCE_FILE.test(path) || path.endsWith('.d.ts')) continue;
    const text = override(path) ?? readFileSync(path, 'utf8');
    const scan = scanSource(text, path);
    for (const literal of scan.literals) literals.add(literal);
    for (const usage of scan.usages)
      usages.push({ ...usage, file: rel(root, path), ...positionOf(text, usage.start) });
  }
  return { usages, literals };
}

/** Compares the languages of the game at `root` with each other and with its code. */
export function checkI18n(root: string, options: I18nCheckOptions = {}): I18nReport {
  const issues: I18nIssue[] = [];
  const notes: string[] = [];
  const locales = readLocales(root, options.override);
  const languages = locales.map((l) => l.lang);
  const wanted = options.fallback ?? 'en';
  const fallback = languages.includes(wanted) ? wanted : (languages[0] ?? wanted);
  if (languages.length > 0 && fallback !== wanted)
    notes.push(
      `There is no locales/${wanted}.json (the fallback language): the others are compared with ${fallback}.`,
    );
  const keys = checkMessages(locales, fallback, issues);
  const dynamic = languages.length > 0 ? checkUsages(root, locales, keys, options, issues) : [];
  checkFonts(root, languages, issues);
  const stories = checkStories(root, languages, fallback, options, issues, notes);
  if (languages.length === 0)
    notes.push('No locales/<language>.json: add one file per language (locales/en.json).');
  const order = { error: 0, warning: 1, info: 2 };
  issues.sort(
    (a, b) =>
      a.file.localeCompare(b.file) || a.line - b.line || order[a.severity] - order[b.severity],
  );
  return { languages, fallback, keys: keys.size, stories, issues, dynamic, notes };
}

/** Compares the language files; returns every key with the first file that has it. */
function checkMessages(
  locales: LocaleFile[],
  fallback: string,
  issues: I18nIssue[],
): Map<string, LocaleFile> {
  const add = (
    file: LocaleFile,
    range: { start: number; end: number },
    rule: string,
    severity: I18nIssue['severity'],
    message: string,
    key?: string,
  ) =>
    issues.push({
      file: file.path,
      ...positionOf(file.source, range.start),
      length: range.end - range.start,
      rule,
      severity,
      message,
      ...(key !== undefined && { key }),
      language: file.lang,
    });
  const keyRange = (m: LocaleMessage) => ({ start: m.keyStart, end: m.keyEnd });

  for (const file of locales) {
    if (file.error)
      add(
        file,
        { start: file.error.offset, end: file.error.offset + 1 },
        'json-syntax',
        'error',
        `${file.error.message}.`,
      );
    for (const { key, start, end } of file.duplicates)
      add(
        file,
        { start, end },
        'duplicate-key',
        'error',
        `"${key}" is written twice; the last one is used.`,
        key,
      );
  }
  // A file that cannot be read would report every key as missing.
  const valid = locales.filter((l) => !l.error);
  const ordered = [...valid].sort(
    (a, b) => Number(b.lang === fallback) - Number(a.lang === fallback),
  );

  // Plural forms that lack "other": another language writes the same key as a message.
  for (const file of valid)
    for (const [key, message] of file.withoutOther) {
      if (!valid.some((l) => l.messages.has(key))) continue;
      for (const form of Object.keys(message.forms!)) file.messages.delete(`${key}.${form}`);
      file.messages.set(key, message);
      add(
        file,
        keyRange(message),
        'plural-forms',
        'error',
        `"${key}" has no "other" form, which every language needs.`,
        key,
      );
    }

  const all = new Map<string, LocaleFile>();
  for (const file of ordered)
    for (const key of file.messages.keys()) if (!all.has(key)) all.set(key, file);

  for (const [key, source] of all) {
    const reference = source.messages.get(key)!;
    for (const file of valid) {
      const message = file.messages.get(key);
      if (!message) {
        // The engine's screens have their English built in.
        if (ENGLISH_BUILT_IN.test(key) && file.lang.toLowerCase().split(/[-_]/)[0] === 'en')
          continue;
        const offset = nearestOffset(file.source, key);
        const { line } = positionOf(file.source, offset);
        const there = positionOf(source.source, reference.keyStart).line;
        issues.push({
          file: file.path,
          line,
          rule: 'missing-key',
          severity: 'error',
          message: `"${key}" is missing (${source.path}:${there}).`,
          key,
          language: file.lang,
        });
        continue;
      }
      if (message.invalid) {
        add(
          file,
          message,
          'invalid-message',
          'error',
          `"${key}" is ${message.invalid}: write a string, or an object of plural forms with "other".`,
          key,
        );
        continue;
      }
      if (message.text === '' || Object.values(message.forms ?? {}).includes(''))
        add(
          file,
          keyRange(message),
          'empty-message',
          'warning',
          `"${key}" has an empty text.`,
          key,
        );
      if (message.forms) checkForms(file, message, add);
      if (file === source || reference.invalid) continue;
      if (message.text !== undefined && reference.forms && pluralFormsOf(file.lang).size > 1)
        add(
          file,
          keyRange(message),
          'plural-forms',
          'error',
          `"${key}" is one text, but ${source.path} has plural forms: write { ${[...pluralFormsOf(file.lang).keys()].map((f) => `"${f}": "…"`).join(', ')} }.`,
          key,
        );
      // A form may leave the number out ("No coins"), so `count` is not compared for plurals.
      const plural = !!(message.forms || reference.forms);
      const mine = placeholders(message);
      const theirs = placeholders(reference);
      const missing = [...theirs].filter((p) => !mine.has(p) && !(plural && p === 'count'));
      const unknown = [...mine].filter((p) => !theirs.has(p) && !(plural && p === 'count'));
      if (missing.length + unknown.length === 0) continue;
      add(
        file,
        message,
        'parameters',
        'error',
        [
          `"${key}"`,
          missing.length > 0 && `does not use ${quoted(missing)}`,
          missing.length > 0 && unknown.length > 0 && 'and',
          unknown.length > 0 && `uses ${quoted(unknown)}, unknown`,
          `in ${source.path}.`,
        ]
          .filter(Boolean)
          .join(' '),
        key,
      );
    }
  }
  return all;
}

/** Plural forms a language needs and lacks, or never uses. */
function checkForms(
  file: LocaleFile,
  message: LocaleMessage,
  add: (
    file: LocaleFile,
    range: { start: number; end: number },
    rule: string,
    severity: I18nIssue['severity'],
    message: string,
    key?: string,
  ) => unknown,
): void {
  const forms = message.forms!;
  const range = { start: message.keyStart, end: message.keyEnd };
  const needed = pluralFormsOf(file.lang);
  const lacking = [...needed]
    .filter(
      ([form, counts]) =>
        form !== 'other' &&
        forms[form] === undefined &&
        counts.some((n) => forms[`=${n}`] === undefined && !(n === 0 && forms.zero !== undefined)),
    )
    .map(
      ([form, counts]) =>
        `"${form}" (${counts.slice(0, 3).join(', ')}${counts.length > 3 ? '…' : ''})`,
    );
  if (lacking.length > 0)
    add(
      file,
      range,
      'plural-forms',
      'error',
      `"${message.key}" lacks the plural form${lacking.length === 1 ? '' : 's'} ${lacking.join(', ')} of "${file.lang}".`,
      message.key,
    );
  let categories: string[] = [...needed.keys()];
  try {
    categories = new Intl.PluralRules(file.lang.replaceAll('_', '-')).resolvedOptions()
      .pluralCategories;
  } catch {
    // Not a language tag: the forms of whole numbers are all there is to compare with.
  }
  // `zero` shows for 0 in every language.
  const useless = Object.keys(forms).filter(
    (form) => !form.startsWith('=') && form !== 'zero' && !categories.includes(form),
  );
  if (useless.length > 0)
    add(
      file,
      range,
      'plural-forms',
      'warning',
      `"${message.key}" has the form${useless.length === 1 ? '' : 's'} ${useless.map((f) => `"${f}"`).join(', ')}, which "${file.lang}" never uses.`,
      message.key,
    );
}

/** Keys the code asks for that no language has, and keys no code asks for. */
function checkUsages(
  root: string,
  locales: LocaleFile[],
  keys: Map<string, LocaleFile>,
  options: I18nCheckOptions,
  issues: I18nIssue[],
): I18nReport['dynamic'] {
  const { usages, literals } = readUsages(root, options.override);
  const broken = locales.some((l) => l.error);
  const used = new Set(literals);
  const patterns: { prefix: string; suffix: string }[] = [];
  const dynamic: I18nReport['dynamic'] = [];
  let open = false;
  for (const usage of usages) {
    if (usage.pattern) {
      const { prefix, suffix } = usage.pattern;
      dynamic.push({ file: usage.file, line: usage.line, pattern: `${prefix}…${suffix}` });
      if (prefix || suffix) patterns.push(usage.pattern);
      else open = true;
      continue;
    }
    const key = usage.key!;
    used.add(key);
    // A key only in a file that does not parse is not known to be missing.
    if (keys.has(key) || key.startsWith('bl.') || broken) continue;
    issues.push({
      file: usage.file,
      line: usage.line,
      column: usage.column,
      length: usage.end - usage.start,
      rule: 'unknown-key',
      severity: 'error',
      message: `No language has "${key}". Add it to ${locales.map((l) => l.path).join(', ')}.`,
      key,
    });
  }
  for (const [key, file] of keys) {
    if (used.has(key) || ENGINE_KEYS.test(key)) continue;
    if (patterns.some((p) => matches(key, p))) continue;
    const message = file.messages.get(key)!;
    issues.push({
      file: file.path,
      ...positionOf(file.source, message.keyStart),
      length: message.keyEnd - message.keyStart,
      rule: open ? 'possibly-unused-key' : 'unused-key',
      severity: open ? 'info' : 'warning',
      message: open
        ? `"${key}" is not written in the code. It may be one of the keys built at run time.`
        : `"${key}" is not used by the code.`,
      key,
    });
  }
  return dynamic;
}

/** Whether a key built from these parts can be `key`. */
export function matches(key: string, pattern: { prefix: string; suffix: string }): boolean {
  return (
    key.length >= pattern.prefix.length + pattern.suffix.length &&
    key.startsWith(pattern.prefix) &&
    key.endsWith(pattern.suffix)
  );
}

/** Fonts of `locales/fonts/<language>/` that no language loads, or that hide a font of `assets/`. */
function checkFonts(root: string, languages: string[], issues: I18nIssue[]): void {
  const family = (path: string) => path.slice(path.lastIndexOf('/') + 1).split('.')[0]!;
  const isFont = (path: string) => /\.(?:woff2|woff|ttf|otf)$/i.test(path);
  const shared = new Map(
    walk(join(root, 'assets'))
      .filter(isFont)
      .map((file) => [family(rel(root, file)), rel(root, file)]),
  );
  const known = new Set(
    languages.flatMap((l) => [l.toLowerCase(), l.toLowerCase().split(/[-_]/)[0]!]),
  );
  for (const file of walk(join(root, 'locales', 'fonts')).filter(isFont)) {
    const path = rel(root, file);
    const folder = localeFontFolder(path);
    const report = (rule: string, severity: I18nIssue['severity'], message: string) =>
      issues.push({ file: path, line: 1, rule, severity, message });
    if (!folder) {
      report(
        'font-folder',
        'error',
        'No language loads this font: move it to locales/fonts/<language>/ or locales/fonts/default/.',
      );
      continue;
    }
    const unknown = fontFolderLanguages(folder).filter((l) => l !== 'default' && !known.has(l));
    if (unknown.length > 0)
      report(
        'font-folder',
        'warning',
        `The folder names ${unknown.map((l) => `"${l}"`).join(', ')}, which has no locales/<language>.json.`,
      );
    const other = shared.get(family(path));
    if (other)
      report(
        'font-family',
        'error',
        `"${family(path)}" is also the family of ${other}, which every language loads: move that file to locales/fonts/default/, or rename one of them.`,
      );
  }
}

/** Compares `stories/<language>/` folders; returns the stories compared. */
function checkStories(
  root: string,
  languages: string[],
  fallback: string,
  options: I18nCheckOptions,
  issues: I18nIssue[],
  notes: string[],
): string[] {
  const dir = join(root, 'stories');
  const folders = existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .filter((name) =>
          languages.length > 0 ? languages.includes(name) : LANGUAGE_TAG.test(name),
        )
        .filter((name) => walk(join(dir, name)).some((f) => f.endsWith('.ink')))
        .sort()
    : [];
  if (folders.length === 0) return [];
  const reference = folders.includes(fallback) ? fallback : folders[0]!;
  const read = (path: string) => {
    const file = join(root, path);
    return options.override?.(file) ?? (existsSync(file) ? readFileSync(file, 'utf8') : undefined);
  };
  /** The main files of a language: the ones no other file includes. */
  const storiesOf = (lang: string) => {
    const base = `stories/${lang}/`;
    const found = new Map(
      walk(join(dir, lang))
        .filter((f) => f.endsWith('.ink'))
        .map((f) => rel(root, f))
        .map((path) => [path.slice(base.length), inkStructure(path, read)]),
    );
    const included = new Set([...found.values()].flatMap((s) => s.files.slice(1)));
    for (const name of [...found.keys()]) if (included.has(base + name)) found.delete(name);
    return found;
  };
  if (options.compileInk)
    for (const lang of folders)
      for (const structure of storiesOf(lang).values()) {
        const path = structure.files[0]!;
        try {
          options.compileInk(join(root, path));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          for (const row of message.split('\n').slice(1))
            issues.push({
              file: path,
              line: Number(/line (\d+)/.exec(row)?.[1] ?? 1),
              rule: 'ink-syntax',
              severity: /^\s*(?:WARNING|TODO)/.test(row) ? 'warning' : 'error',
              message: row.trim(),
              language: lang,
            });
        }
      }

  const original = storiesOf(reference);
  for (const lang of languages)
    if (!folders.includes(lang))
      notes.push(
        `"${lang}" has no stories/${lang}/ folder: its dialogue plays in another language.`,
      );
  for (const lang of folders) {
    if (lang === reference) continue;
    const translated = storiesOf(lang);
    for (const [name, structure] of original) {
      const other = translated.get(name);
      if (!other) {
        issues.push({
          file: structure.files[0]!,
          line: 1,
          rule: 'ink-story',
          severity: 'error',
          message: `This story has no translation at stories/${lang}/${name}.`,
          language: lang,
        });
        continue;
      }
      for (const difference of compareInk(structure, other))
        issues.push({ ...difference, severity: 'error', language: lang });
    }
    for (const [name, structure] of translated)
      if (!original.has(name))
        issues.push({
          file: structure.files[0]!,
          line: 1,
          rule: 'ink-story',
          severity: 'error',
          message: `There is no stories/${reference}/${name} to compare this story with.`,
          language: lang,
        });
  }
  return [...original.keys()];
}
