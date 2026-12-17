import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SPECS } from '../e2e/specs.mjs';
import { shard } from './check.mjs';

const root = resolve(import.meta.dirname, '..');
/** Timings, which have a project of their own in playwright.config.ts. */
const BENCHMARKS = /^(bench|cold-start)/;

describe('pnpm check', () => {
  it('knows every e2e spec, and only folders that exist', () => {
    const specs = readdirSync(join(root, 'e2e')).filter(
      (name) => name.endsWith('.spec.ts') && !BENCHMARKS.test(name),
    );
    expect(Object.keys(SPECS).sort()).toEqual(specs.sort());
    const missing = Object.values(SPECS)
      .flatMap(({ uses, covers }) => [...uses, ...covers])
      .filter((path) => !existsSync(join(root, path)));
    expect(missing).toEqual([]);
  });

  it('gives every spec to one CI runner, and none much more than the others', () => {
    const runners = Array.from({ length: 8 }, (_, i) => shard(i + 1, 8));
    expect(runners.flat().sort()).toEqual(
      Object.keys(SPECS)
        .map((name) => `e2e/${name}`)
        .sort(),
    );
    const longest = Math.max(...Object.values(SPECS).map((s) => s.seconds));
    const time = (names) =>
      names.reduce((sum, name) => sum + SPECS[name.slice('e2e/'.length)].seconds, 0);
    expect(Math.max(...runners.map(time))).toBeLessThanOrEqual(longest * 1.2);
  });
});
