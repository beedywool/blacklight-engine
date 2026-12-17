// GEN-04: the recipe the preview edits, the rooms it finds, and the same level as the game.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import schema from '../../../procgen/schema/procgen.schema.json';
import vault from '../../../../docs/examples/concepts/procedural-levels/vault.procgen.json';
import { generateLevel, type LevelRecipe } from '../../../procgen/src';
import { parseRecipe, patchRecipe, roomFiles } from '../../src/core/procgen';

describe('recipes', () => {
  it('reads one and names an unknown field', () => {
    expect(parseRecipe(JSON.stringify(vault))).toEqual(vault);
    expect(() => parseRecipe('{"generator":"rooms","lock":1}')).toThrow(/no "lock".*locks/);
    expect(() => parseRecipe('[]')).toThrow(/JSON object/);
    // The schema knows the same fields.
    for (const key of Object.keys(schema.properties))
      expect(() => parseRecipe(JSON.stringify({ [key]: 1 }))).not.toThrow();
  });

  it('changes a field, removes one, refuses anything else', () => {
    const recipe = vault as LevelRecipe;
    expect(patchRecipe(recipe, { locks: 0, rooms: [3, 4] })).toEqual({
      ...recipe,
      locks: 0,
      rooms: [3, 4],
    });
    expect(patchRecipe(recipe, { loops: null })).not.toHaveProperty('loops');
    for (const bad of [
      { tiles: {} },
      { __proto__x: 1 },
      { locks: '1' },
      { locks: [1, 2] },
      { rooms: [1, 2, 3] },
      { generator: 'maze' },
      { columns: NaN },
    ])
      expect(() => patchRecipe(recipe, bad)).toThrow(/^patch\./);
  });

  it('finds the rooms a recipe names, beside it', () => {
    const root = mkdtempSync(join(tmpdir(), 'bl-procgen-'));
    const scene = join(root, 'scenes/keep');
    mkdirSync(join(scene, 'rooms/old'), { recursive: true });
    for (const name of ['rooms/a.tilemap.json', 'rooms/b.tilemap.json', 'rooms/old/c.tilemap.json'])
      writeFileSync(join(scene, name), JSON.stringify({ name }));
    writeFileSync(join(scene, 'rooms/b.json'), 'not a map');
    const find = (...templates: string[]) =>
      Object.keys(
        roomFiles(root, join(scene, 'keep.procgen.json'), { generator: 'joined', templates }),
      ).sort();
    expect(find('./rooms/*.tilemap.json')).toEqual([
      './rooms/a.tilemap.json',
      './rooms/b.tilemap.json',
    ]);
    expect(find('rooms/a.tilemap.json')).toEqual(['./rooms/a.tilemap.json']);
    expect(find('../*.json')).toEqual([]);
  });

  it('makes the level the game makes', () => {
    const level = generateLevel(vault as LevelRecipe, { seed: 'moss' });
    let hash = 0x811c9dc5;
    for (const c of JSON.stringify(level.map)) hash = Math.imul(hash ^ c.charCodeAt(0), 0x01000193);
    expect((hash >>> 0).toString(16)).toBe('1a8f185e');
  });
});
