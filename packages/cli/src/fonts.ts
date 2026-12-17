import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import subsetFont from 'subset-font';
import type { Plugin } from 'vite';
import { fontFolderOf, localeFontFolder } from '../../ui/src/locale-font-set';
import { loadGameConfig } from './project';

/** Font files that are subset in release builds. */
const FONT_FILE = /\.(woff2|woff|ttf|otf)$/i;
/** `title.full.woff2` keeps every glyph (fonts used for text typed by players). */
const KEEP_FULL = /\.full\.(woff2|woff|ttf|otf)$/i;
/** Files whose characters a game can display. */
const TEXT_FILE = /\.(json|ink|vue|ts|js|txt|md|csv|vtt|srt|html)$/i;
const TEXT_DIRS = ['locales', 'stories', 'ui', 'scenes', 'objects', 'assets', 'modules', 'data'];

/**
 * Characters always kept: printable ASCII, Latin-1, general punctuation, CJK punctuation and
 * full-width forms, so numbers, prompts and player names in Latin script never miss a glyph.
 */
const ALWAYS = (() => {
  let out = '';
  const ranges: [number, number][] = [
    [0x20, 0x7e],
    [0xa0, 0xff],
    [0x2010, 0x2027],
    [0x2030, 0x205e],
    [0x20ac, 0x20ac],
    [0x3000, 0x303f],
    [0xff01, 0xff5e],
  ];
  for (const [from, to] of ranges) for (let c = from; c <= to; c++) out += String.fromCodePoint(c);
  return out;
})();

function walk(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (TEXT_FILE.test(entry.name)) out.push(path);
  }
}

/** Languages with a `locales/<lang>.json`. */
function gameLanguages(root: string): string[] {
  const dir = join(root, 'locales');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -5))
    .sort();
}

/**
 * The language a text file is written in: its `locales/` file, its `stories/<lang>/` folder, or the
 * end of a subtitle file's name (`intro-ja.vtt`, `intro.ja.vtt`). `undefined`: shown in every
 * language.
 */
function languageOfFile(path: string, languages: readonly string[]): string | undefined {
  const name =
    /^locales\/([^/]+)\.json$/.exec(path)?.[1] ??
    /^stories\/([^/]+)\//.exec(path)?.[1] ??
    languages.find((lang) => new RegExp(`[._-]${lang}\\.(?:vtt|srt|txt)$`, 'i').test(path));
  return name && languages.includes(name) ? name : undefined;
}

/**
 * Characters the runtime writes by itself: the digits and separators of each language's numbers
 * and the language names of the settings screen.
 */
function generatedCharacters(shown: readonly string[], languages: readonly string[]): string {
  let out = '';
  for (const lang of shown) {
    try {
      out += new Intl.NumberFormat(lang).format(-1234567890.5);
      const names = new Intl.DisplayNames([lang], { type: 'language' });
      for (const other of languages) out += names.of(other) ?? '';
    } catch {
      // Not a language tag: the runtime shows the tag itself.
    }
  }
  // Each language is listed in its own language, whatever the current one is.
  for (const lang of languages) {
    try {
      out += new Intl.DisplayNames([lang], { type: 'language' }).of(lang) ?? '';
    } catch {
      // As above.
    }
  }
  return out;
}

/**
 * Every character the game can show: the text of locale files, Ink stories, screens, scenes,
 * objects, `.txt` / subtitle files and `game.config.ts`, plus the {@link ALWAYS} set. With `only`,
 * the files written in another language than those are left out.
 */
export function collectCharacters(root: string, only?: readonly string[]): string {
  const languages = gameLanguages(root);
  const files: string[] = [];
  for (const dir of TEXT_DIRS) walk(join(root, dir), files);
  for (const config of ['game.config.ts', 'game.config.js'])
    if (existsSync(join(root, config))) files.push(join(root, config));
  const chars = new Set(ALWAYS + generatedCharacters(only ?? languages, languages));
  for (const file of files) {
    const lang = languageOfFile(relative(root, file).split(sep).join('/'), languages);
    if (only && lang && !only.includes(lang)) continue;
    for (const char of readFileSync(file, 'utf8')) chars.add(char);
  }
  for (const control of ['\n', '\r', '\t']) chars.delete(control);
  return [...chars].sort().join('');
}

/**
 * Languages whose text a font draws, from the project paths it was emitted for: the languages that
 * load its `locales/fonts/<lang>/` folder, plus the fallback language, whose text stands in for
 * missing translations. `undefined`: every language (a font outside `locales/fonts/`).
 */
export function fontLanguages(
  root: string,
  paths: readonly string[],
  fallback: string,
): string[] | undefined {
  const folders = paths.map((path) =>
    localeFontFolder(/(?:^|\/)(locales\/fonts\/.+)$/.exec(path.split('\\').join('/'))?.[1] ?? ''),
  );
  // Identical files are emitted once: one of them may be a font of every language.
  if (folders.length === 0 || folders.includes(undefined)) return undefined;
  const dir = join(root, 'locales', 'fonts');
  const all = existsSync(dir) ? readdirSync(dir) : [];
  const languages = gameLanguages(root).filter((lang) => folders.includes(fontFolderOf(lang, all)));
  return [...new Set([...languages, fallback])].sort();
}

const FORMAT: Record<string, 'sfnt' | 'woff' | 'woff2'> = {
  ttf: 'sfnt',
  otf: 'sfnt',
  woff: 'woff',
  woff2: 'woff2',
};

/**
 * Keeps only the glyphs of `text` in a font, in the same format. A CJK font of 5–15 MB usually
 * drops to a few hundred KB.
 */
export async function subsetFontData(
  data: Uint8Array,
  extension: string,
  text: string,
): Promise<Buffer> {
  const format = FORMAT[extension.toLowerCase()];
  if (!format) throw new Error(`Cannot subset .${extension} fonts; use woff2, woff, ttf or otf.`);
  return subsetFont(Buffer.from(data), text, { targetFormat: format });
}

/** Result of subsetting one font, for the build log. */
export interface SubsetReport {
  file: string;
  before: number;
  after: number;
  /** Languages whose characters were kept, for a font of `locales/fonts/`. */
  languages?: string[];
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
const logReport = ({ file, before, after, languages }: SubsetReport) =>
  console.log(
    `  font subset ${file}${languages ? ` (${languages.join(', ')})` : ''}: ${kb(before)} → ${kb(after)}`,
  );

async function fallbackLanguage(root: string): Promise<string> {
  try {
    const config = (await loadGameConfig(root)) as { locales?: { fallback?: string } };
    return config.locales?.fallback ?? 'en';
  } catch {
    // An invalid configuration stops the build with its own message.
    return 'en';
  }
}

/**
 * Vite plugin for release builds: every font emitted from the game's folders is reduced to the
 * characters the game contains (CJK font subsetting, UI-15), and every font of
 * `locales/fonts/<lang>/` to the characters of the languages that load it (LOC-04). Fonts named `*.full.<ext>` are kept
 * whole; a font that fails to subset is kept whole with a warning.
 */
export function fontSubsetting(options: {
  root: string;
  onReport?(report: SubsetReport): void;
}): Plugin {
  /** Characters by set of languages (empty key: all of them). */
  const texts = new Map<string, string>();
  let fallback: string | undefined;
  return {
    name: 'blacklight:fonts',
    apply: 'build',
    async generateBundle(_, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== 'asset' || !FONT_FILE.test(output.fileName)) continue;
        const names = (output as { originalFileNames?: string[] }).originalFileNames ?? [];
        if (names.some((name) => KEEP_FULL.test(name))) continue;
        fallback ??= await fallbackLanguage(options.root);
        const languages = fontLanguages(options.root, names, fallback);
        const set = languages?.join() ?? '';
        const text = texts.get(set) ?? collectCharacters(options.root, languages);
        texts.set(set, text);
        const source =
          typeof output.source === 'string'
            ? Buffer.from(output.source)
            : Buffer.from(output.source);
        const extension = output.fileName.slice(output.fileName.lastIndexOf('.') + 1);
        try {
          const subset = await subsetFontData(source, extension, text);
          output.source = new Uint8Array(subset);
          (options.onReport ?? logReport)({
            file: output.fileName,
            before: source.length,
            after: subset.length,
            ...(languages && { languages }),
          });
        } catch (error) {
          this.warn(
            `Font ${output.fileName} kept whole: subsetting failed (${error instanceof Error ? error.message : String(error)}).`,
          );
        }
      }
    },
  };
}
