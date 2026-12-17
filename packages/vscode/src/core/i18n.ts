// Translations of a game, for the diagnostics, completion, hovers and the translation table. The
// checks are the CLI's (`blacklight i18n check`), bundled from its sources so both say the same.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkI18n,
  pluralFormsOf,
  readLocales,
  type I18nIssue,
  type I18nReport,
} from '../../../cli/src/i18n/check';
import { setMessage, type LocaleFile } from '../../../cli/src/i18n/locale-file';
import { scanSource } from '../../../cli/src/i18n/usage';
import { CONFIG_FILES } from './project';

export { checkI18n, readLocales, setMessage, type I18nIssue, type I18nReport, type LocaleFile };

/** Text of an unsaved file, by absolute path. */
export type Override = (path: string) => string | undefined;

/** `locales.fallback` written in `game.config.ts`, read without running the file. */
export function fallbackLanguage(root: string, override: Override = () => undefined): string {
  for (const name of CONFIG_FILES) {
    const path = join(root, name);
    const text = override(path) ?? (existsSync(path) ? readFileSync(path, 'utf8') : '');
    const found = /\blocales\s*:\s*\{[^}]*\bfallback\s*:\s*['"`]([^'"`]+)/.exec(text)?.[1];
    if (found) return found;
  }
  return 'en';
}

const CALL =
  /(?:(?<![\w$.])\$?t|\bi18n\.(?:t|has)|\buseI18n\(\)\.(?:t|has))\s*\(\s*(['"`])([^'"`]*)$/;
const LOCALIZED_TEXT = /\bLocalizedText\s*,\s*\{[^}]*?(?<![\w$])key\s*:\s*(['"`])([^'"`]*)$/;

/** What is typed of a translation key before the cursor, or `undefined` elsewhere. */
export function typedKey(before: string): string | undefined {
  const line = before.slice(before.lastIndexOf('\n') + 1);
  return (CALL.exec(line) ?? LOCALIZED_TEXT.exec(before.slice(-1000)))?.[2];
}

/** The key written at an offset of a source file, with its range. */
export function keyAt(
  source: string,
  path: string,
  offset: number,
): { key: string; start: number; end: number } | undefined {
  const usage = scanSource(source, path).usages.find(
    (u) => u.key !== undefined && u.start <= offset && offset <= u.end,
  );
  return usage && { key: usage.key!, start: usage.start, end: usage.end };
}

/** A key's text in one line: plural forms are listed. */
export function messageText(locale: LocaleFile, key: string): string | undefined {
  const message = locale.messages.get(key);
  if (!message) return undefined;
  if (message.forms)
    return Object.entries(message.forms)
      .map(([form, text]) => `${form}: ${text}`)
      .join(' · ');
  return message.text ?? message.invalid;
}

/** One translation in the table. */
export interface TranslationCell {
  text?: string;
  forms?: Record<string, string>;
  /** Problems of this translation, worst first. */
  problems: string[];
}

/** One key in the table. */
export interface TranslationRow {
  key: string;
  /** `maybe`: only keys built at run time could ask for it. */
  used: 'yes' | 'maybe' | 'no';
  /** By language; a language without the key has an entry with its problem. */
  cells: Record<string, TranslationCell>;
}

/** A language of the table. */
export interface TranslationLanguage {
  tag: string;
  /** `Japanese`. */
  name: string;
  /** Project path of its file. */
  file: string;
  /** Plural forms its whole numbers use. */
  forms: string[];
  /** Keys it lacks. */
  missing: number;
  /** Why the file cannot be read or edited. */
  error?: string;
}

/** What the translation table shows. */
export interface TranslationTable {
  languages: TranslationLanguage[];
  fallback: string;
  rows: TranslationRow[];
}

function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/** Every key of the game side by side in its languages, the fallback language first. */
export function translationTable(
  root: string,
  override: Override = () => undefined,
): TranslationTable {
  const wanted = fallbackLanguage(root, override);
  const locales = readLocales(root, override);
  const report = checkI18n(root, { fallback: wanted, override });
  const { fallback } = report;
  locales.sort((a, b) => Number(b.lang === fallback) - Number(a.lang === fallback));
  const issues = new Map<string, I18nIssue[]>();
  for (const issue of report.issues) {
    if (issue.key === undefined) continue;
    issues.set(issue.key, [...(issues.get(issue.key) ?? []), issue]);
  }
  const keys = new Set(locales.flatMap((l) => [...l.messages.keys()]));
  // A key whose only plural forms lack "other" reads as a group: the check says what it is.
  for (const locale of locales)
    for (const [key, message] of locale.withoutOther)
      if (keys.has(key)) {
        for (const form of Object.keys(message.forms!)) keys.delete(`${key}.${form}`);
        locale.messages.set(key, message);
      }
  const rows = [...keys].map<TranslationRow>((key) => {
    const own = issues.get(key) ?? [];
    const cells: TranslationRow['cells'] = {};
    for (const locale of locales) {
      const message = locale.messages.get(key);
      cells[locale.lang] = {
        ...(message?.text !== undefined && { text: message.text }),
        ...(message?.forms && { forms: message.forms }),
        problems: own.filter((i) => i.language === locale.lang).map((i) => i.message),
      };
    }
    const rules = new Set(own.map((i) => i.rule));
    return {
      key,
      used: rules.has('unused-key') ? 'no' : rules.has('possibly-unused-key') ? 'maybe' : 'yes',
      cells,
    };
  });
  return {
    fallback,
    rows,
    languages: locales.map((locale) => ({
      tag: locale.lang,
      name: languageName(locale.lang),
      file: locale.path,
      forms: [...pluralFormsOf(locale.lang).keys()],
      missing: report.issues.filter((i) => i.rule === 'missing-key' && i.language === locale.lang)
        .length,
      ...(locale.error && { error: `${locale.error.message}.` }),
    })),
  };
}

/**
 * The file's text after one field of the table changed. An emptied field removes the translation
 * (or that plural form), so the key shows as missing instead of drawing nothing.
 */
export function editTranslation(
  source: string,
  locale: LocaleFile,
  change: { key: string; form?: string; value: string },
): string {
  if (change.form === undefined) return setMessage(source, change.key, change.value || undefined);
  const order = ['zero', 'one', 'two', 'few', 'many', 'other'];
  const forms = { ...locale.messages.get(change.key)?.forms };
  const isNew = !(change.form in forms);
  if (change.value) forms[change.form] = change.value;
  else delete forms[change.form];
  const entries = Object.entries(forms);
  // Forms keep the order of the file; a new one goes to its usual place.
  if (isNew) entries.sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  return setMessage(source, change.key, entries.length ? Object.fromEntries(entries) : undefined);
}
