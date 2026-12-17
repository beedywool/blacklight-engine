import { CanvasTextMetrics, Text as PixiText, type Container } from 'pixi.js';
import { assetKey, type Game } from '@blacklight/core';
import { fontFolderOf, localeFontFolder } from './locale-font-set';

/**
 * The font files of one language at a time (`locales/fonts/<lang>/`). Their family is the file
 * name, like fonts in `assets/`, so `title.woff2` in two language folders is one family drawn with
 * a different file per language.
 */
export class LocaleFonts {
  /** Fonts registered on the page now, by project path. */
  private active = new Map<string, FontFace>();

  constructor(private readonly assets: Pick<Game['assets'], 'paths' | 'url'> | undefined) {}

  /** Project paths of the fonts a language uses. */
  paths(lang: string): string[] {
    const fonts = (this.assets?.paths ?? []).filter((p) => localeFontFolder(p) !== undefined);
    const folder = fontFolderOf(lang, new Set(fonts.map((p) => localeFontFolder(p)!)));
    return folder === undefined ? [] : fonts.filter((p) => localeFontFolder(p) === folder);
  }

  /**
   * Downloads a language's fonts and returns the function that puts them in place of the previous
   * language's, so text and fonts switch together. It returns `true` when the fonts changed.
   */
  async prepare(lang: string): Promise<() => boolean> {
    // Headless games and tests have no font API.
    if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts)
      return () => false;
    const next = new Map<string, FontFace>();
    await Promise.all(
      this.paths(lang).map(async (path) => {
        const loaded = this.active.get(path);
        if (loaded) return void next.set(path, loaded);
        const face = new FontFace(assetKey(path), `url(${JSON.stringify(this.assets!.url(path))})`);
        try {
          await face.load();
          next.set(path, face);
        } catch (error) {
          // The text stays readable in a system font: a language switch never fails on a font.
          console.error(
            `[blacklight] Could not load the font ${path}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }),
    );
    return () => {
      const added = [...next].filter(([path]) => !this.active.has(path));
      const removed = [...this.active].filter(([path]) => !next.has(path));
      for (const [, face] of added) document.fonts.add(face);
      for (const [, face] of removed) document.fonts.delete(face);
      this.active = next;
      return added.length + removed.length > 0;
    };
  }
}

/**
 * Draws every Pixi text under `root` again. Pixi caches text by style, so a family whose file
 * changed would keep its old glyphs and measurements.
 */
export function redrawTexts(root: Container | undefined): void {
  if (!root) return;
  CanvasTextMetrics.clearMetrics();
  const visit = (node: Container) => {
    if (node instanceof PixiText) node.style.update();
    for (const child of node.children) visit(child);
  };
  visit(root);
}
