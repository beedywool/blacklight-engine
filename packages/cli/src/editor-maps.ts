import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/**
 * Vite plugin: `import world from './world.ldtk'` gives the content of a map saved by LDtk
 * (`.ldtk`, `.ldtkl`) or Tiled (`.tmj`, `.tsj`), which are JSON under another name.
 */
export function editorMaps(): Plugin {
  return {
    name: 'blacklight:editor-maps',
    enforce: 'pre',
    load(id) {
      const [path, query] = id.split('?');
      if (!/\.(ldtkl?|tmj|tsj)$/.test(path!) || query) return undefined;
      const text = readFileSync(path!, 'utf8');
      try {
        JSON.parse(text);
      } catch (error) {
        throw new Error(
          `${path} is not valid JSON: ${(error as Error).message}. Save it again in its editor; after a merge, look for conflict marks.`,
          { cause: error },
        );
      }
      // Parsed at run time: browsers read a large map faster from a string than from code.
      return { code: `export default JSON.parse(${JSON.stringify(text)});`, map: null };
    },
  };
}
