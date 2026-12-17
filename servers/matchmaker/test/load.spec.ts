// The configuration file: JSON, or a module that can hold functions, read again when it changes.
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { resolveConfig } from '../src/config';
import { loadConfig } from '../src/load';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'blacklight-matchmaker-'));
});
afterAll(() => rm(dir, { recursive: true }));

it('reads JSON, and limits set outside win', async () => {
  const file = join(dir, 'a.json');
  await writeFile(file, '{ "interval": 700, "limits": { "burst": 9, "perAddress": 3 } }');
  const config = await loadConfig(file, { perAddress: 50, connections: undefined });
  expect(config).toEqual({ interval: 700, limits: { burst: 9, perAddress: 50 } });
  await writeFile(file, '{ interval');
  await expect(loadConfig(file)).rejects.toThrow(/a\.json is not valid JSON/);
  await expect(loadConfig(join(dir, 'none.json'))).rejects.toThrow(/Cannot read.*none\.json/);
  // Nobody named a file: the defaults.
  expect(await loadConfig(undefined)).toEqual({});
});

it('reads a module with functions, again after a change', async () => {
  const file = join(dir, 'b.mjs');
  const write = (players: number, at: number) =>
    writeFile(
      file,
      `export default { games: { g: { m: { players: ${players}, rule: (c) => c.score > 0 } } } };`,
    ).then(() => utimes(file, at, at));
  const mode = async () =>
    resolveConfig(await loadConfig(file))
      .games!.get('g')!
      .get('m')!;
  await write(4, 1000);
  expect(await mode()).toMatchObject({ players: 4 });
  expect((await mode()).rule).toBeTypeOf('function');
  await write(6, 2000);
  expect((await mode()).players).toBe(6);
  await writeFile(file, 'export const x = 1;');
  await expect(loadConfig(file)).rejects.toThrow(/default export/);
});
