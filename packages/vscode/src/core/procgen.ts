// Recipes of generated levels (`.procgen.json`): reading one, changing its fields, and finding the
// hand-made rooms it names.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { LevelRecipe } from '../../../procgen/src/recipe';
import { rel, walk } from './project';

export type { LevelRecipe };

const FIELDS = [
  '$schema',
  'generator',
  'columns',
  'rows',
  'rooms',
  'roomWidth',
  'roomHeight',
  'corridor',
  'rock',
  'locks',
  'loops',
  'tiles',
  'templates',
  'objects',
  'properties',
];

/** Reads a recipe; the generator says later what is wrong with its values. */
export function parseRecipe(text: string): LevelRecipe {
  const json = JSON.parse(text) as unknown;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    throw new Error('A recipe is a JSON object with a "generator".');
  const odd = Object.keys(json).find((key) => !FIELDS.includes(key));
  if (odd) throw new Error(`A recipe has no "${odd}". Its fields: ${FIELDS.slice(1).join(', ')}.`);
  return json as LevelRecipe;
}

/** Fields the page can change. */
const EDITABLE = new Set([
  'generator',
  'columns',
  'rows',
  'rooms',
  'roomWidth',
  'roomHeight',
  'corridor',
  'rock',
  'locks',
  'loops',
]);

/**
 * The recipe with fields changed (`null` removes one).
 *
 * @throws Error for what the page may not send.
 */
export function patchRecipe(recipe: LevelRecipe, patch: unknown): LevelRecipe {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch))
    throw new Error('patch: expected an object.');
  const next: Record<string, unknown> = { ...recipe };
  for (const [key, value] of Object.entries(patch)) {
    if (!EDITABLE.has(key)) throw new Error(`patch.${key}: not a field this editor changes.`);
    const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
    const fits =
      value === null ||
      (key === 'generator'
        ? ['rooms', 'cave', 'joined'].includes(value as string)
        : number(value) ||
          (['rooms', 'roomWidth', 'roomHeight'].includes(key) &&
            Array.isArray(value) &&
            value.length === 2 &&
            value.every(number)));
    if (!fits) throw new Error(`patch.${key}: not a value it can have.`);
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next as unknown as LevelRecipe;
}

/**
 * The maps a recipe names in `templates`, by the path `import.meta.glob` gives them: relative to
 * the recipe. `*` stands for any part of a file name.
 */
export function roomFiles(
  root: string,
  file: string,
  recipe: LevelRecipe,
): Record<string, unknown> {
  const patterns = recipe.templates;
  if (!Array.isArray(patterns)) return {};
  const folder = dirname(file);
  const inGame = rel(root, folder);
  const tests = patterns
    .filter((pattern): pattern is string => typeof pattern === 'string')
    .map(
      (pattern) =>
        new RegExp(
          `^${pattern
            .replace(/^\.\//, '')
            .split('*')
            .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
            .join('[^/]*')}$`,
        ),
    );
  const out: Record<string, unknown> = {};
  for (const path of walk(folder)) {
    const name = rel(root, path).slice(inGame ? inGame.length + 1 : 0);
    if (!name.endsWith('.tilemap.json') || !tests.some((test) => test.test(name))) continue;
    try {
      out[`./${name}`] = JSON.parse(readFileSync(join(folder, name), 'utf8')) as unknown;
    } catch {
      throw new Error(`${name} cannot be read: it is not valid JSON.`);
    }
  }
  return out;
}
