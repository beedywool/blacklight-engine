// Market packages fetched outside a package manager: game templates (create-blacklight) and the
// asset packs and objects `blacklight add` copies into a game.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The market used when neither `--registry` nor `BLACKLIGHT_REGISTRY` is set: the engine's GitHub
 * Pages site.
 */
export const MARKET_REGISTRY = 'https://beedywool.github.io/blacklight-engine/registry';

/**
 * Where a market package is fetched from: an npm spec (`blacklight-assets-forest@1.2.0`), or a
 * GitHub repository at a tag (the default branch without `ref`).
 *
 * @example
 * ```ts
 * const npm: MarketSource = { type: 'npm', spec: 'blacklight-template-shmup@1.0.0' };
 * const github: MarketSource = { type: 'github', repo: 'me/shmup', ref: 'v1.0.0' };
 * ```
 */
export type MarketSource =
  | {
      /** An npm package. */
      type: 'npm';
      /** Package name with an optional `@version`. */
      spec: string;
    }
  | {
      /** A public GitHub repository. */
      type: 'github';
      /** `owner/name`. */
      repo: string;
      /** Tag or branch; the default branch when absent. */
      ref?: string;
    };

/** Runs a command in `cwd` and returns its standard output; throws when it fails. */
export type RunCommand = (command: string, args: string[], cwd: string) => string;

/** Options of {@link fetchPackage}. */
export interface FetchOptions {
  /** Runs `npm`, `tar` and `git`; replaceable for tests. */
  run?: RunCommand;
  /**
   * Base URL of GitHub clones. @defaultValue `BLACKLIGHT_GITHUB_URL`, else `https://github.com`
   * (a clone URL is `<base>/<owner>/<name>.git`)
   */
  githubUrl?: string;
}

/** A market package unpacked in a temporary folder. */
export interface FetchedPackage {
  /** The package's folder (holds `package.json` and `content/`). */
  dir: string;
  /** Its `package.json`. */
  pkg: {
    /** Package name. */
    name?: string;
    /** Package version. */
    version?: string;
    /** Its `blacklight` manifest. */
    blacklight?: unknown;
    [key: string]: unknown;
  };
  /** Deletes the temporary folder. */
  remove(): void;
}

/** One item of the market index (`v1/modules/<name>.json`), the fields read here. */
export interface MarketItem {
  /** Item name. */
  name: string;
  /** Package name. */
  package: string;
  /** Latest version. */
  version: string;
  /** `module`, `assets`, `object` or `template`; absent (a module) in older indexes. */
  kind?: string;
  /** `official`, `verified` or `community`. */
  tier?: string;
  /** Where it is fetched from; absent (npm `package`) in older indexes. */
  source?:
    | {
        /** npm. */
        type: 'npm';
        /** Package name. */
        package: string;
      }
    | {
        /** GitHub. */
        type: 'github';
        /** `owner/name`. */
        repo: string;
        /** Tag of `version`. */
        ref: string;
      };
  /** Source repository URL. */
  repository?: string;
}

function defaultRun(command: string, args: string[], cwd: string): string {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    // npm is npm.cmd on Windows, which only a shell runs.
    shell: process.platform === 'win32' && command === 'npm',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    timeout: 300_000,
  });
  if (result.status !== 0) {
    throw new Error(
      `\`${command} ${args.join(' ')}\` failed${result.stderr ? `: ${result.stderr.trim()}` : ''}`,
    );
  }
  return result.stdout;
}

/**
 * Downloads a market package into a temporary folder: `npm pack` then `tar -xzf` for npm, a shallow
 * `git clone` for GitHub. Call `remove()` when done.
 *
 * @throws Error when the package cannot be fetched or has no `package.json`.
 *
 * @example
 * ```ts
 * import { fetchPackage } from 'create-blacklight';
 *
 * const fetched = fetchPackage({ type: 'github', repo: 'me/shmup', ref: 'v1.0.0' });
 * try {
 *   console.log(fetched.pkg.name);
 * } finally {
 *   fetched.remove();
 * }
 * ```
 */
export function fetchPackage(source: MarketSource, options: FetchOptions = {}): FetchedPackage {
  const run = options.run ?? defaultRun;
  const temp = mkdtempSync(join(tmpdir(), 'blacklight-market-'));
  const remove = () => rmSync(temp, { recursive: true, force: true });
  try {
    let dir: string;
    if (source.type === 'npm') {
      const output = run('npm', ['pack', source.spec, '--json', '--silent'], temp);
      let file: string | undefined;
      try {
        file = (JSON.parse(output) as { filename?: string }[])[0]?.filename;
      } catch {
        file = undefined;
      }
      file ??= readdirSync(temp).find((name) => name.endsWith('.tgz'));
      if (!file) throw new Error(`npm pack ${source.spec} wrote no .tgz`);
      // Relative names: a Windows drive letter reads as a remote host to some tar builds.
      run('tar', ['-xzf', file.replace(/^.*[\\/]/, '')], temp);
      dir = join(temp, 'package');
    } else {
      const base = (
        options.githubUrl ??
        process.env.BLACKLIGHT_GITHUB_URL ??
        'https://github.com'
      ).replace(/\/+$/, '');
      const ref = source.ref ? ['--branch', source.ref] : [];
      run(
        'git',
        ['clone', '--quiet', '--depth', '1', ...ref, `${base}/${source.repo}.git`, 'repo'],
        temp,
      );
      dir = join(temp, 'repo');
    }
    const file = join(dir, 'package.json');
    if (!existsSync(file)) {
      throw new Error(
        `${describeSource(source)} has no package.json: it is not a Blacklight market package.`,
      );
    }
    return { dir, pkg: JSON.parse(readFileSync(file, 'utf8')) as FetchedPackage['pkg'], remove };
  } catch (error) {
    remove();
    throw error;
  }
}

function describeSource(source: MarketSource): string {
  return source.type === 'npm'
    ? source.spec
    : `github:${source.repo}${source.ref ? `#${source.ref}` : ''}`;
}

/**
 * The source a `--template` value names directly: `github:owner/name#tag`, or an npm package
 * (`blacklight-template-<name>`, a scoped name or a name with `@version`). `undefined` for a plain
 * name, looked up in the market.
 *
 * @example
 * ```ts
 * import { marketTemplateSource } from 'create-blacklight';
 *
 * marketTemplateSource('github:me/shmup#v1.0.0'); // { type: 'github', repo: 'me/shmup', ref: 'v1.0.0' }
 * marketTemplateSource('blacklight-template-shmup'); // { type: 'npm', spec: 'blacklight-template-shmup' }
 * marketTemplateSource('shmup'); // undefined
 * ```
 */
export function marketTemplateSource(input: string): MarketSource | undefined {
  const github = /^github:([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?(?:#(.+))?$/.exec(input);
  if (github) return { type: 'github', repo: github[1]!, ...(github[2] ? { ref: github[2] } : {}) };
  const npm = /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@(.+))?$/.exec(input);
  if (!npm) return undefined;
  const [, name, version] = npm;
  if (version !== undefined || name!.startsWith('@') || /^blacklight-template-/.test(name!)) {
    return { type: 'npm', spec: input };
  }
  return undefined;
}

/**
 * Reads one item of the market (`<registry>/v1/modules/<name>.json`); `undefined` when the market
 * does not list it.
 *
 * @throws Error when the market cannot be reached.
 *
 * @example
 * ```ts
 * import { readMarketItem } from 'create-blacklight';
 *
 * const item = await readMarketItem('shmup');
 * ```
 */
export async function readMarketItem(
  name: string,
  options: { registry?: string; fetch?: typeof fetch } = {},
): Promise<MarketItem | undefined> {
  const registry = (options.registry || process.env.BLACKLIGHT_REGISTRY || MARKET_REGISTRY).replace(
    /\/+$/,
    '',
  );
  const url = `${registry}/v1/modules/${encodeURIComponent(name)}.json`;
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, { headers: { accept: 'application/json' } });
  } catch (error) {
    throw new Error(
      `Cannot reach the market (${url}): ${(error as Error).message}. Check your connection, or set --registry / BLACKLIGHT_REGISTRY.`,
      { cause: error },
    );
  }
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`The market answered HTTP ${response.status} for ${url}.`);
  return (await response.json()) as MarketItem;
}

/**
 * Where to fetch a market item from: its GitHub tag, or its npm package at its version.
 *
 * @example
 * ```ts
 * import { sourceOfItem } from 'create-blacklight';
 *
 * sourceOfItem({ name: 'shmup', package: 'blacklight-template-shmup', version: '1.0.0' });
 * // { type: 'npm', spec: 'blacklight-template-shmup@1.0.0' }
 * ```
 */
export function sourceOfItem(item: MarketItem): MarketSource {
  if (item.source?.type === 'github') {
    return { type: 'github', repo: item.source.repo, ref: item.source.ref };
  }
  return { type: 'npm', spec: `${item.source?.package ?? item.package}@${item.version}` };
}

/** Options of {@link prepareTemplate}. */
export interface PrepareTemplateOptions extends FetchOptions {
  /** The `--template` value: a bundled template, a market name, `github:owner/name#tag` or npm. */
  template: string;
  /** Names of the bundled templates. */
  bundled: string[];
  /** Market URL. @defaultValue `BLACKLIGHT_REGISTRY`, else {@link MARKET_REGISTRY} */
  registry?: string;
  /** Replaceable for tests. */
  fetch?: typeof fetch;
  /** Accept a Community (not reviewed) template without asking. */
  yes?: boolean;
  /** Asks a yes/no question; without it, a Community template needs `yes`. */
  confirm?: (question: string) => Promise<boolean>;
  /** Prints a line. */
  log?: (line: string) => void;
}

/** A template ready for {@link scaffold}. */
export interface PreparedTemplate {
  /** Folder of a fetched market template; absent for a bundled one. */
  templateDir?: string;
  /** Package it came from (`blacklight-template-shmup@1.0.0`, `github:me/shmup#v1.0.0`). */
  from?: string;
  /** Deletes the fetched copy. */
  remove(): void;
}

/**
 * Finds what `--template` names: a bundled template (nothing to fetch), else a market template,
 * looked up by name in the market or given as `github:owner/name#tag` / an npm package, fetched into
 * a temporary folder. A Community template prints that it is not reviewed and needs `yes` (or a
 * confirmation).
 *
 * @throws Error for an unknown name, an item that is not a template, a refused Community template,
 * or a package without `blacklight.template` and `content/`.
 *
 * @example
 * ```ts
 * import { prepareTemplate, scaffold } from 'create-blacklight';
 *
 * const prepared = await prepareTemplate({ template: 'shmup', bundled: ['empty'] });
 * try {
 *   scaffold({ dir: 'my-game', template: 'shmup', templatesDir, engineVersion: '1.7.0', templateDir: prepared.templateDir });
 * } finally {
 *   prepared.remove();
 * }
 * ```
 */
export async function prepareTemplate(options: PrepareTemplateOptions): Promise<PreparedTemplate> {
  const { template } = options;
  if (options.bundled.includes(template)) return { remove: () => {} };
  let source = marketTemplateSource(template);
  if (!source) {
    if (!/^[a-z][a-z0-9-]*$/.test(template)) {
      throw new Error(
        `"${template}" is not a template name. Use a bundled template (${options.bundled.join(', ')}), a market template name, github:owner/name#tag or an npm package.`,
      );
    }
    const item = await readMarketItem(template, options);
    if (!item) {
      throw new Error(
        `Unknown template "${template}": it is neither bundled (${options.bundled.join(', ')}) nor in the market. List market templates with \`blacklight search --kind template\`.`,
      );
    }
    const kind = item.kind ?? 'module';
    if (kind !== 'template') {
      throw new Error(
        `"${template}" is a${kind === 'assets' || kind === 'object' ? 'n' : ''} ${kind} in the market, not a game template; add it to a game with \`blacklight add ${template}\`.`,
      );
    }
    if (item.tier === 'community') {
      const warning = `Not reviewed: ${template} is listed automatically. Read its source before you use it: ${item.repository ?? item.package}`;
      options.log?.(warning);
      const accepted =
        options.yes === true ||
        (options.confirm ? await options.confirm(`Use ${template} anyway? [y/N] `) : false);
      if (!accepted) throw new Error(`${warning}\nPass --yes to use it anyway.`);
    }
    source = sourceOfItem(item);
  }
  const from = describeSource(source);
  options.log?.(`Fetching the template ${from}...`);
  const fetched = fetchPackage(source, options);
  const manifest = fetched.pkg.blacklight as { template?: unknown } | undefined;
  const templateDir = join(fetched.dir, 'content');
  if (typeof manifest?.template !== 'string' || !existsSync(join(templateDir, 'package.json'))) {
    fetched.remove();
    throw new Error(
      `${from} is not a game template: its package.json needs "blacklight": { "template": "<name>", "engine": "^1.0.0" } and the game in content/ (content/package.json).`,
    );
  }
  return { templateDir, from, remove: fetched.remove };
}
