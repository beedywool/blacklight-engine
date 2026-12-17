import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LimitsConfig, MatchmakerConfig } from './config';

/**
 * Reads a configuration: JSON, or a module with a default export, which can hold functions.
 * A missing file is only an error when somebody named it.
 */
export async function loadConfig(
  path: string | undefined,
  limits: LimitsConfig = {},
): Promise<MatchmakerConfig> {
  const file = path ?? 'matchmaker.json';
  let config: MatchmakerConfig;
  if (/\.[cm]?[jt]s$/.test(file)) {
    const { mtimeMs } = await stat(file).catch(() => missing(file));
    // Node keeps a module for good: the time in the address makes a changed file another module.
    const url = `${pathToFileURL(resolve(file)).href}?t=${mtimeMs}`;
    const module = (await import(url)) as { default?: MatchmakerConfig };
    if (!module.default) throw new Error(`${file} needs a default export: the configuration.`);
    config = module.default;
  } else {
    const text = await readFile(file, 'utf8').catch(() => (path ? missing(file) : '{}'));
    try {
      config = JSON.parse(text) as MatchmakerConfig;
    } catch (error) {
      throw new Error(`${file} is not valid JSON: ${String(error)}`, { cause: error });
    }
  }
  const set = Object.entries(limits).filter(([, value]) => value !== undefined);
  if (set.length === 0) return config;
  return { ...config, limits: { ...config.limits, ...Object.fromEntries(set) } };
}

function missing(file: string): never {
  throw new Error(
    `Cannot read the configuration ${file}: copy matchmaker.example.json there, or unset BLACKLIGHT_MATCHMAKER_CONFIG to run with the defaults.`,
  );
}
