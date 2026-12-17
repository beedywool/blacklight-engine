// Which font files belong to which language. No imports: the CLI bundles this file too, so a
// release build subsets each font for the languages the runtime will load it for.

const FONT_PATH = /^locales\/fonts\/([^/]+)\/(?:.*\/)?[^/]+\.(?:woff2|woff|ttf|otf)$/i;

/**
 * The folder of a per-language font (`locales/fonts/ja+zh/title.woff2` → `ja+zh`), `undefined`
 * for any other path.
 */
export function localeFontFolder(path: string): string | undefined {
  return FONT_PATH.exec(path)?.[1];
}

/** Languages a font folder is named after: `ja+zh` → `['ja', 'zh']`. */
export function fontFolderLanguages(folder: string): string[] {
  return folder.toLowerCase().split('+').filter(Boolean);
}

/**
 * The font folder of a language among `folders`: the one naming its exact tag, then its base
 * language (`pt-BR` → `pt`), then `default`.
 */
export function fontFolderOf(lang: string, folders: Iterable<string>): string | undefined {
  const list = [...folders];
  const tag = lang.toLowerCase();
  for (const wanted of [tag, tag.split(/[-_]/)[0]!, 'default']) {
    const found = list.find((folder) => fontFolderLanguages(folder).includes(wanted));
    if (found) return found;
  }
  return undefined;
}
