import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  GITHUB_TOPIC,
  KIND_KEYWORDS,
  KINDS,
  itemNameOf,
  itemOf,
  moduleNameOf,
  suggestNames,
  validatePackage,
  type MarketKind,
  type MarketTier,
  type ModuleDetail,
  type ModuleManifest,
  type ModuleSummary,
  type PackageJson,
  type RegistryIndex,
} from '@blacklight/registry';
import type { CAC } from 'cac';
import {
  fetchPackage,
  releaseAssetName,
  sourceOfItem,
  type FetchOptions,
  type MarketSource,
} from 'create-blacklight';
import semver from 'semver';
import { generateTypes } from '../vite';
import {
  allowGitBuild,
  changedDependency,
  folderSpec,
  gameDependencies,
  installedPackage,
  moduleManifest,
  moduleSource,
  packagesProviding,
  peekGitPackage,
  readModuleFolder,
  removeFromConfig,
  saveConfig,
  sourceFolder,
  type ModuleSource,
} from './sources';
import { installContent, readContent, removeContent } from './content';
import { createModule, type ContentKind } from './create-module';

/**
 * Registry used when neither `--registry` nor `BLACKLIGHT_REGISTRY` is set: the engine's GitHub
 * Pages site, deployed after each release (`.github/workflows/pages.yml`).
 */
export const DEFAULT_REGISTRY = 'https://beedywool.github.io/blacklight-engine/registry';

/**
 * Modules maintained with the engine: `blacklight add` knows them even without the registry.
 * `required` is what `add` prints when the module's configuration has fields without a default.
 */
export const OFFICIAL_MODULES: Record<string, { dependencies: string[]; required?: string }> = {
  http: { dependencies: [] },
  sqlite: { dependencies: [] },
  'cloud-save': { dependencies: ['http'] },
  'accounts-oidc': {
    dependencies: ['http'],
    required:
      "accounts-oidc needs your OpenID Connect provider: add `issuer: 'https://your-provider', clientId: 'your-client-id'` to modules['accounts-oidc'] in game.config.ts (the type check fails until you do). See Publishing > OpenID Connect provider in the docs (docs/publishing/oidc.md).",
  },
  achievements: { dependencies: ['http'] },
  telemetry: { dependencies: [] },
};

const CONFIG_FILES = ['game.config.ts', 'game.config.js'];

/** Options shared by the registry commands; `fetch` and `log` are replaceable for tests. */
export interface RegistryOptions {
  /** Registry base URL. @defaultValue `BLACKLIGHT_REGISTRY`, else {@link DEFAULT_REGISTRY} */
  registry?: string;
  fetch?: typeof fetch;
  log?: (line: string) => void;
}

/** The registry URL from the option, the environment or the default, without a trailing slash. */
export function registryUrl(option?: string): string {
  return (option || process.env.BLACKLIGHT_REGISTRY || DEFAULT_REGISTRY).replace(/\/+$/, '');
}

class RegistryUnreachable extends Error {}
/** The registry answered, and has no module of that name. */
class NotInRegistry extends Error {}

async function getJson<T>(
  url: string,
  get: typeof fetch,
): Promise<{ status: number; data: T | undefined }> {
  let response: Response;
  try {
    response = await get(url, { headers: { accept: 'application/json' } });
  } catch (error) {
    throw new RegistryUnreachable(
      `Cannot reach the module registry (${url}): ${(error as Error).message}. Check your connection, or set --registry / BLACKLIGHT_REGISTRY.`,
    );
  }
  if (response.status === 404) return { status: 404, data: undefined };
  if (!response.ok) {
    throw new RegistryUnreachable(
      `The module registry answered HTTP ${response.status} for ${url}.`,
    );
  }
  return { status: response.status, data: (await response.json()) as T };
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/** A module to install, with what `add` learned about it. */
export interface PlannedModule {
  name: string;
  package: string;
  /** What the package manager receives: `pkg@1.2.0`, `pkg`, or `link:<path>`. */
  spec: string;
  manifest?: Pick<ModuleManifest, 'engine' | 'platforms' | 'permissions' | 'dependencies'>;
  version?: string;
}

/** Options of {@link addModule}. */
export interface AddOptions extends RegistryOptions {
  /** Game folder (holds `game.config.ts`). */
  root: string;
  name: string;
  /** Run the package manager. @defaultValue `true` */
  install?: boolean;
  /** Install even when the module declares another engine version. */
  force?: boolean;
  /** Runs a command; replaceable for tests. */
  run?: (command: string, args: string[], cwd: string) => void;
  /** Accept a Community (not reviewed) item without asking. */
  yes?: boolean;
  /** Asks a yes/no question; without it, a Community item needs `yes`. */
  confirm?: (question: string) => Promise<boolean>;
  /** How asset packs and objects are fetched (`npm pack`, `git clone`); replaceable for tests. */
  market?: FetchOptions;
}

/** The registry lists `name` as an asset pack or object: {@link addAnyModule} copies it instead. */
class ContentItem extends Error {
  constructor(readonly detail: ModuleDetail) {
    super(
      `"${detail.name}" is a${detail.kind === 'assets' || detail.kind === 'object' ? 'n' : ''} ${detail.kind ?? 'item'}, not a module: \`blacklight add ${detail.name}\` copies it into the game.`,
    );
  }
}

/**
 * Prints the Community warning and asks for confirmation (`--yes`, or a yes/no question when the
 * terminal is interactive).
 *
 * @throws Error when the developer did not accept.
 */
async function acceptCommunity(
  item: Pick<ModuleSummary, 'name' | 'package' | 'repository' | 'tier'>,
  options: Pick<AddOptions, 'yes' | 'confirm' | 'log'>,
): Promise<void> {
  if (item.tier !== 'community') return;
  const warning = `Not reviewed: ${item.name} is listed automatically. Read its source before you use it: ${item.repository ?? item.package}`;
  options.log?.(warning);
  const accepted =
    options.yes === true ||
    (options.confirm ? await options.confirm(`Add ${item.name} anyway? [y/N] `) : false);
  if (!accepted)
    throw new Error(`${warning}
Pass --yes to add it anyway.`);
}

/** What {@link addModule} did. */
export interface AddResult {
  /** Installed modules, dependencies first. */
  modules: PlannedModule[];
  /** Modules added to `game.config.ts` (already listed ones are left alone). */
  configured: string[];
  /** Package manager command, when one ran. */
  command?: string[];
  /** The asset pack or object copied instead of a module ({@link addContentFrom}). */
  content?: ContentResult;
}

/** Folder of the engine checkout when the game links `@blacklight/core` from it (`--link`). */
export function linkedCheckout(root: string): string | undefined {
  const manifest = readJson<PackageJson>(join(root, 'package.json'));
  const deps = {
    ...(manifest?.dependencies as Record<string, string> | undefined),
    ...(manifest?.devDependencies as Record<string, string> | undefined),
  };
  const core = deps['@blacklight/core'];
  const match = core && /^link:(.*)[\\/]packages[\\/]core[\\/]?$/.exec(core);
  return match ? resolve(root, match[1]!) : undefined;
}

/**
 * The engine release a game installs from, read from its `@blacklight/core` tarball URL
 * (`<base>/blacklight-core-<version>.tgz`); `undefined` for a linked or npm game.
 */
export function gameRelease(root: string): { base: string; version: string } | undefined {
  const manifest = readJson<PackageJson>(join(root, 'package.json'));
  const core = (manifest?.dependencies as Record<string, string> | undefined)?.['@blacklight/core'];
  const match =
    core &&
    /^(https?:\/\/.+)\/blacklight-core-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.tgz$/.exec(core);
  return match ? { base: match[1]!, version: match[2]! } : undefined;
}

/** Package manager of a game, from its lock file. */
export function packageManager(root: string): { command: string; add: string[]; remove: string[] } {
  if (existsSync(join(root, 'pnpm-lock.yaml')))
    return { command: 'pnpm', add: ['add'], remove: ['remove'] };
  if (existsSync(join(root, 'yarn.lock')))
    return { command: 'yarn', add: ['add'], remove: ['remove'] };
  if (existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb')))
    return { command: 'bun', add: ['add'], remove: ['remove'] };
  return { command: 'npm', add: ['install'], remove: ['uninstall'] };
}

function defaultRun(command: string, args: string[], cwd: string): void {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    throw new Error(
      `\`${command} ${args.join(' ')}\` failed in ${cwd}; fix the error above and run it again.`,
    );
  }
}

async function lookup(name: string, options: AddOptions, root: string): Promise<PlannedModule> {
  const registry = registryUrl(options.registry);
  const get = options.fetch ?? fetch;
  const checkout = linkedCheckout(root);
  let detail: ModuleDetail | undefined;
  try {
    const { data } = await getJson<ModuleDetail>(
      `${registry}/v1/modules/${encodeURIComponent(name)}.json`,
      get,
    );
    detail = data;
    if (!detail) {
      const { status, data: index } = await getJson<RegistryIndex>(
        `${registry}/v1/index.json`,
        get,
      ).catch(() => ({ status: 0, data: undefined }));
      // No index at all (a host without a registry yet): same as unreachable for official modules.
      if (status === 404 && OFFICIAL_MODULES[name]) {
        throw new RegistryUnreachable(`${registry} has no module registry (v1/index.json is 404).`);
      }
      const close = suggestNames(
        name,
        new Set([...(index?.modules.map((m) => m.name) ?? []), ...Object.keys(OFFICIAL_MODULES)]),
      );
      throw new NotInRegistry(
        `There is no module named "${name}" in the registry.${close.length ? ` Did you mean ${close.map((c) => `"${c}"`).join(' or ')}?` : ''} Run \`blacklight search\` to list modules.`,
      );
    }
  } catch (error) {
    if (!(error instanceof RegistryUnreachable) || !OFFICIAL_MODULES[name]) throw error;
    options.log?.(`${error.message}\nUsing the built-in entry of the official "${name}" module.`);
  }
  if (detail?.kind === 'template') {
    throw new Error(
      `"${name}" is a game template, not something to add to a game: use \`pnpm create blacklight my-game --template ${name}\`.`,
    );
  }
  if (detail) await acceptCommunity(detail, options);
  if (detail?.kind === 'assets' || detail?.kind === 'object') throw new ContentItem(detail);

  const packageName = detail?.package ?? `@blacklight/module-${name}`;
  // A game made with `create-blacklight --link` uses the checkout's modules too.
  if (checkout) {
    const folder = join(checkout, 'packages', 'modules', name);
    const local = readJson<PackageJson>(join(folder, 'package.json'));
    if (local?.name === packageName) {
      const manifest = local.blacklight as ModuleManifest | undefined;
      const { command } = packageManager(root);
      return {
        name,
        package: packageName,
        spec: `${command === 'npm' ? 'file' : 'link'}:${folder}`,
        manifest,
        version: local.version,
      };
    }
  }
  // Official modules come from the game's own engine release, so they match its engine version.
  const release = gameRelease(root);
  if (release && OFFICIAL_MODULES[name] && packageName === `@blacklight/module-${name}`) {
    return {
      name,
      package: packageName,
      spec: `${release.base}/${releaseAssetName(packageName, release.version)}`,
      manifest: detail?.versions[release.version] ?? detail,
      version: release.version,
    };
  }
  if (detail) {
    return {
      name,
      package: packageName,
      spec:
        detail.tarball ??
        (detail.source?.type === 'github'
          ? `github:${detail.source.repo}#${detail.source.ref}`
          : `${packageName}@${detail.version}`),
      manifest: detail,
      version: detail.version,
    };
  }
  return {
    name,
    package: packageName,
    spec: packageName,
    manifest: undefined,
  };
}

function checkEngine(module: PlannedModule, root: string, options: AddOptions): void {
  const engine = module.manifest?.engine;
  if (!engine) return;
  const core = readJson<PackageJson>(
    join(root, 'node_modules', '@blacklight', 'core', 'package.json'),
  );
  if (!core?.version) {
    options.log?.(
      `@blacklight/core is not installed yet: engine compatibility of "${module.name}" (${engine}) not checked.`,
    );
    return;
  }
  if (semver.satisfies(core.version, engine, { includePrerelease: true })) return;
  const message = `The "${module.name}" module ${module.version ?? ''} supports @blacklight/core ${engine}, but this game uses ${core.version}.`;
  if (!options.force) {
    throw new Error(
      `${message} Upgrade the engine, pick another module version, or pass --force to install it anyway.`,
    );
  }
  options.log?.(`${message} Installing anyway (--force).`);
}

function configFile(root: string): string {
  const file = CONFIG_FILES.map((f) => join(root, f)).find((f) => existsSync(f));
  if (!file) {
    throw new Error(
      `No game.config.ts in ${root}. Run the command from your game's folder, or create a game with \`pnpm dlx https://github.com/beedywool/blacklight-engine/releases/latest/download/create-blacklight.tgz my-game\`.`,
    );
  }
  return file;
}

/** Index of the brace closing the one at `open`, skipping strings and comments. */
function closingBrace(source: string, open: number): number | undefined {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i]!;
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < source.length && source[i] !== c; i++) if (source[i] === '\\') i++;
    } else if (c === '/' && source[i + 1] === '/') {
      i = source.indexOf('\n', i);
      if (i < 0) return undefined;
    } else if (c === '/' && source[i + 1] === '*') {
      i = source.indexOf('*/', i);
      if (i < 0) return undefined;
      i++;
    } else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return undefined;
}

/** Inserts `entry` as the last property of the object whose braces are at `open`/`close`. */
function appendProperty(
  source: string,
  open: number,
  close: number,
  entry: string,
  indent: string,
): string {
  const inside = source.slice(open + 1, close);
  if (inside.trim() === '') return `${source.slice(0, open + 1)} ${entry} ${source.slice(close)}`;
  if (!inside.includes('\n')) {
    const body = inside.trimEnd().replace(/,$/, '');
    return `${source.slice(0, open + 1)}${body}, ${entry} ${source.slice(close)}`;
  }
  const before = source.slice(0, close).trimEnd();
  const comma = before.endsWith(',') || before.endsWith('{') ? '' : ',';
  const closingIndent = /\n([ \t]*)$/.exec(source.slice(0, close))?.[1] ?? '';
  return `${before}${comma}\n${indent}${entry},\n${closingIndent}${source.slice(close)}`;
}

/** The key as written in an object literal. */
function propertyKey(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`;
}

/**
 * Adds `<name>: {}` to the `modules` object of a `game.config.ts` source. Returns the new source,
 * the same source when the module is already listed, or `undefined` when the file is too unusual to
 * edit safely.
 *
 * @example
 * ```ts
 * addToConfig("export default defineConfig({\n  name: 'G',\n});\n", 'sqlite');
 * // "export default defineConfig({\n  name: 'G',\n  modules: { sqlite: {} },\n});\n"
 * ```
 */
export function addToConfig(source: string, name: string): string | undefined {
  const entry = `${propertyKey(name)}: {}`;
  const modules = /(^|[\s,{])modules\s*:\s*\{/.exec(source);
  if (modules) {
    const open = modules.index + modules[0].length - 1;
    const close = closingBrace(source, open);
    if (close === undefined) return undefined;
    const inside = source.slice(open + 1, close);
    const escaped = name.replace(/[-]/g, '\\-');
    if (new RegExp(`(^|[\\s,{])(['"]?)${escaped}\\2\\s*:`).test(inside)) return source;
    const lineIndent = /(^|\n)([ \t]*)[^\n]*$/.exec(source.slice(0, modules.index + 1))?.[2] ?? '';
    return appendProperty(source, open, close, entry, `${lineIndent}  `);
  }
  const call = /defineConfig\s*\(\s*\{/.exec(source) ?? /export\s+default\s*\{/.exec(source);
  if (!call) return undefined;
  const open = call.index + call[0].length - 1;
  const close = closingBrace(source, open);
  if (close === undefined) return undefined;
  const indent = /\n([ \t]+)\S/.exec(source.slice(open, close))?.[1] ?? '  ';
  return appendProperty(source, open, close, `modules: { ${entry} }`, indent);
}

function hasDependency(root: string, packageName: string): boolean {
  const manifest = readJson<PackageJson>(join(root, 'package.json'));
  return !!(
    (manifest?.dependencies as Record<string, string> | undefined)?.[packageName] ??
    (manifest?.devDependencies as Record<string, string> | undefined)?.[packageName]
  );
}

/**
 * `blacklight add <name>`: finds the module in the registry, checks engine compatibility, installs
 * it and its module dependencies with the game's package manager, lists them in `game.config.ts`
 * and regenerates the types.
 *
 * @throws Error when the module is unknown, incompatible (without `force`) or the install fails.
 *
 * @example
 * ```ts
 * await addModule({ root: process.cwd(), name: 'sqlite' });
 * ```
 */
export async function addModule(options: AddOptions): Promise<AddResult> {
  const root = resolve(options.root);
  const log = options.log ?? (() => {});
  const file = configFile(root);
  const planned: PlannedModule[] = [];
  const visit = async (name: string, chain: string[]) => {
    if (planned.some((m) => m.name === name) || chain.includes(name)) return;
    const module = await lookup(name, { ...options, log }, root);
    checkEngine(module, root, { ...options, log });
    const dependencies =
      module.manifest?.dependencies ?? OFFICIAL_MODULES[name]?.dependencies ?? [];
    for (const dependency of dependencies) await visit(dependency, [...chain, name]);
    planned.push(module);
  };
  await visit(options.name, []);

  for (const module of planned) {
    const what = module.manifest
      ? `platforms: ${module.manifest.platforms.join(', ')}; permissions: ${module.manifest.permissions.length ? module.manifest.permissions.join(', ') : 'none'}`
      : 'manifest not available offline';
    log(
      `${module.name} (${module.package}${module.version ? ` ${module.version}` : ''}) - ${what}`,
    );
  }

  const result: AddResult = { modules: planned, configured: [] };
  const toInstall = planned.filter(
    (m) => m.name === options.name || !hasDependency(root, m.package),
  );
  if (options.install !== false && toInstall.length > 0) {
    const pm = packageManager(root);
    // A module listed from GitHub builds itself on install (its prepare script), which pnpm allows
    // only for packages listed in allowBuilds.
    for (const module of toInstall) {
      if (pm.command === 'pnpm' && module.spec.startsWith('github:')) {
        allowGitBuild(root, module.package, module.spec);
      }
    }
    const args = [
      ...pm.add,
      ...toInstall.map((m) => (m.spec.includes(':') ? `${m.package}@${m.spec}` : m.spec)),
    ];
    result.command = [pm.command, ...args];
    (options.run ?? defaultRun)(pm.command, args, root);
  }

  let source = readFileSync(file, 'utf8');
  for (const module of planned) {
    const next = addToConfig(source, module.name);
    if (next === undefined) {
      log(
        `Could not edit ${file} safely. Add this to defineConfig({ ... }):\n  modules: { ${planned.map((m) => `${propertyKey(m.name)}: {}`).join(', ')} },`,
      );
      return result;
    }
    if (next !== source) result.configured.push(module.name);
    source = next;
  }
  writeFileSync(file, source);
  if (result.configured.length > 0) log(`Added ${result.configured.join(', ')} to ${file}.`);

  try {
    await generateTypes(root);
  } catch (error) {
    log(
      `Warning: types not regenerated: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  // Last, so it is what the developer reads: the config does not type-check without these fields.
  for (const name of result.configured) {
    const required = OFFICIAL_MODULES[name]?.required;
    if (required) log(required);
  }
  return result;
}

/** Options of {@link addModuleFrom}. */
export interface AddSourceOptions extends Omit<AddOptions, 'name'> {
  /** Where the module comes from: a folder, a `.tgz` file or URL, a git source or an npm spec. */
  source: string;
  /** Reads a git source's `package.json` before installing it; replaceable for tests. */
  readGit?: (spec: string) => PackageJson | undefined;
}

/**
 * `blacklight add <source>` for a module that is not taken from the registry: a folder on this
 * machine (`../my-module`, linked so a rebuild is picked up), a packed `.tgz` (file or URL), a git
 * repository (`github:me/repo#v1.0.0`, `git+ssh://…`; private ones through your own git access), or
 * an npm package spec. The package manager installs it; then its `blacklight` manifest gives the
 * module name, the engine range is checked, the modules it depends on are added from the registry,
 * and the module is listed in `game.config.ts` with the types regenerated. A package that turns out
 * not to be a module, to clash with a module the game already has, or to need another engine is
 * removed again.
 *
 * @throws Error when the source is not a module, its name is taken, its engine range excludes the
 * game's engine (without `force`) or the install fails.
 *
 * @example
 * ```ts
 * await addModuleFrom({ root: process.cwd(), source: '../blacklight-module-mii' });
 * await addModuleFrom({ root: process.cwd(), source: 'github:me/blacklight-module-chat#v1.0.0' });
 * ```
 */
export async function addModuleFrom(options: AddSourceOptions): Promise<AddResult> {
  const root = resolve(options.root);
  const log = options.log ?? (() => {});
  const run = options.run ?? defaultRun;
  const file = configFile(root);
  const source = moduleSource(options.source) ?? {
    kind: 'npm' as const,
    spec: options.source,
    package: options.source,
  };
  const pm = packageManager(root);
  const before = gameDependencies(root);

  // A folder is read first: a folder that is no module is refused before anything is installed.
  let known: { package: string; spec: string } | undefined;
  if (source.kind === 'folder') {
    const folder = sourceFolder(root, source.path);
    const read = readModuleFolder(folder);
    known = { package: read.package, spec: folderSpec(pm.command, root, folder) };
    clash(root, read.manifest.module, read.package);
  } else if (source.kind === 'npm') {
    known = { package: source.package, spec: source.spec };
  } else if (source.kind === 'git') {
    // Read before installing: refuses a repository that is no module, and gives pnpm the name it
    // needs to let the package build itself.
    const peeked = (options.readGit ?? peekGitPackage)(source.spec);
    if (peeked?.name) {
      const manifest = moduleManifest(peeked, source.spec);
      clash(root, manifest.module, peeked.name);
      known = { package: peeked.name, spec: source.spec };
      const scripts = peeked.scripts as Record<string, string> | undefined;
      if (pm.command === 'pnpm' && scripts?.prepare && options.install !== false) {
        if (allowGitBuild(root, peeked.name, source.spec)) {
          log(`Allowed ${peeked.name} to build on install (allowBuilds in pnpm-workspace.yaml).`);
        }
      }
    } else {
      log(`Could not read ${source.spec} with git before installing it; ${pm.command} will try.`);
    }
  }

  const args = [...pm.add, installArgument(source, known)];
  const result: AddResult = { modules: [], configured: [] };
  if (options.install === false && !known) {
    throw new Error(
      `--no-install needs a folder or an npm package: the name of a module from ${describe(source)} is only known once it is installed.`,
    );
  }
  if (options.install !== false) {
    result.command = [pm.command, ...args];
    run(pm.command, args, root);
  }

  const after = gameDependencies(root);
  const packageName =
    known?.package ??
    changedDependency(before, after) ??
    Object.keys(after).find((dependency) => after[dependency] === options.source);
  if (!packageName) {
    throw new Error(
      `${pm.command} installed ${options.source}, but package.json shows no new or changed dependency, so the module behind it is unknown. If the game already has this package, run \`blacklight add <its package name>\`; otherwise check the output of ${pm.command} above.`,
    );
  }
  const remove = (why: string): never => {
    if (options.install !== false && !(packageName in before)) {
      run(pm.command, [...pm.remove, packageName], root);
    }
    throw new Error(why);
  };
  const installed =
    installedPackage(root, packageName) ??
    (options.install === false && source.kind === 'folder'
      ? JSON.parse(readFileSync(join(sourceFolder(root, source.path), 'package.json'), 'utf8'))
      : undefined);
  if (!installed) {
    return remove(
      `${packageName} is not in node_modules after the install: run \`${pm.command} install\` and add it again.`,
    );
  }
  let manifest;
  try {
    manifest = moduleManifest(installed, packageName);
  } catch (error) {
    return remove(`${(error as Error).message} It was removed again.`);
  }
  try {
    clash(root, manifest.module, packageName);
  } catch (error) {
    return remove((error as Error).message);
  }
  const module: PlannedModule = {
    name: manifest.module,
    package: packageName,
    spec: known?.spec ?? options.source,
    manifest,
    ...(installed.version ? { version: installed.version } : {}),
  };
  try {
    checkEngine(module, root, { ...options, name: module.name, log });
  } catch (error) {
    return remove((error as Error).message);
  }
  log(
    `${module.name} (${packageName}${module.version ? ` ${module.version}` : ''}, from ${describe(source)}) - platforms: ${manifest.platforms.join(', ')}; permissions: ${manifest.permissions.length ? manifest.permissions.join(', ') : 'none'}`,
  );

  // The modules it needs come from the registry, as with `blacklight add <name>`.
  for (const dependency of manifest.dependencies ?? []) {
    const configured = readFileSync(file, 'utf8');
    if (addToConfig(configured, dependency) === configured) continue;
    const added = await addModule({ ...options, name: dependency, root, log });
    result.modules.push(...added.modules);
    result.configured.push(...added.configured);
  }

  result.modules.push(module);
  const current = readFileSync(file, 'utf8');
  const next = addToConfig(current, module.name);
  if (next === undefined) {
    log(
      `Could not edit ${file} safely. Add this to defineConfig({ ... }):\n  modules: { ${propertyKey(module.name)}: {} },`,
    );
    return result;
  }
  if (next !== current) result.configured.push(module.name);
  await saveConfig(root, file, next, log);
  if (next !== current) log(`Added ${module.name} to ${file}.`);
  return result;
}

/** What the package manager receives for a source. */
function installArgument(
  source: ModuleSource,
  known: { package: string; spec: string } | undefined,
): string {
  return source.kind === 'folder' ? `${known!.package}@${known!.spec}` : source.spec;
}

function describe(source: ModuleSource): string {
  switch (source.kind) {
    case 'folder':
      return source.path;
    case 'npm':
      return `npm ${source.spec}`;
    default:
      return source.spec;
  }
}

/**
 * Refuses a module whose name the game already uses: a game-local `modules/<name>/`, another
 * installed package declaring the same module, or an official module of that name.
 */
function clash(root: string, name: string, packageName: string): void {
  const local = ['ts', 'js'].find((ext) =>
    existsSync(join(root, 'modules', name, `${name}.module.${ext}`)),
  );
  if (local) {
    throw new Error(
      `The game already has a module named "${name}" (modules/${name}/${name}.module.${local}), so ${packageName} cannot be added: rename one of them.`,
    );
  }
  const others = packagesProviding(root, name).filter((p) => p !== packageName);
  if (others.length > 0) {
    throw new Error(
      `${others.join(', ')} already provides the module "${name}", so ${packageName} cannot be added too: remove it first (\`blacklight remove ${name}\`).`,
    );
  }
  if (OFFICIAL_MODULES[name] && packageName !== `@blacklight/module-${name}`) {
    throw new Error(
      `"${name}" is an official module name, so ${packageName} cannot use it: rename the module (its "blacklight.module" field and defineModule's name).`,
    );
  }
}

/** Takes the `allowBuilds` entries `blacklight add` wrote for a git module out of pnpm-workspace.yaml. */
function forgetGitBuild(root: string, packageName: string): void {
  const file = join(root, 'pnpm-workspace.yaml');
  if (!existsSync(file)) return;
  const source = readFileSync(file, 'utf8');
  const quoted = packageName.replaceAll("'", "''");
  const next = source
    .split('\n')
    .filter(
      (line) =>
        !line.startsWith(`  '${quoted}@`) &&
        line !== `  # ${packageName} from git: its prepare script builds it (blacklight add)`,
    )
    .join('\n');
  if (next !== source) writeFileSync(file, next);
}

/** Options of {@link removeModule}. */
export interface RemoveOptions {
  /** Game folder (holds `game.config.ts`). */
  root: string;
  /** Module name (`sqlite`) or package name, or the name of a copied asset pack or object. */
  name: string;
  /** Run the package manager. @defaultValue `true` */
  install?: boolean;
  /** Runs a command; replaceable for tests. */
  run?: (command: string, args: string[], cwd: string) => void;
  /** Delete copied content even when its files changed since it was added. */
  force?: boolean;
  log?: (line: string) => void;
}

/**
 * `blacklight remove <module>`: removes a module's entry from `game.config.ts`, uninstalls its
 * package and regenerates the types. A game-local module (`modules/<name>/`) is only taken out of
 * the configuration; its folder stays. A copied asset pack or object (`blacklight.content` in
 * package.json) has its folders deleted, unless files in them changed (see `force`).
 *
 * @throws Error when the game neither lists nor installs the module.
 *
 * @example
 * ```ts
 * await removeModule({ root: process.cwd(), name: 'sqlite' });
 * ```
 */
export async function removeModule(
  options: RemoveOptions,
): Promise<{ package?: string; command?: string[] }> {
  const root = resolve(options.root);
  const log = options.log ?? (() => {});
  const file = configFile(root);
  const contentName = itemNameOf(options.name)?.name ?? options.name;
  if (readContent(root)[contentName]) {
    removeContent({ root, name: contentName, force: options.force, log });
    return {};
  }
  const deps = gameDependencies(root);
  const name = moduleNameOf(options.name) ?? options.name;
  const packageName =
    (options.name in deps ? options.name : undefined) ??
    [`@blacklight/module-${name}`, `blacklight-module-${name}`].find((p) => p in deps) ??
    packagesProviding(root, name)[0] ??
    Object.keys(deps).find((p) => p.endsWith(`/blacklight-module-${name}`));
  const source = readFileSync(file, 'utf8');
  const next = removeFromConfig(source, name);
  if (next === source && !packageName) {
    throw new Error(
      `This game has no module "${name}": neither game.config.ts nor package.json lists it.`,
    );
  }
  const result: { package?: string; command?: string[] } = {};
  if (packageName && options.install !== false) {
    const pm = packageManager(root);
    result.package = packageName;
    result.command = [pm.command, ...pm.remove, packageName];
    (options.run ?? defaultRun)(pm.command, [...pm.remove, packageName], root);
  }
  if (packageName) forgetGitBuild(root, packageName);
  if (next === undefined) {
    log(`Could not edit ${file} safely: remove \`${name}\` from its modules yourself.`);
  } else {
    await saveConfig(root, file, next, log);
    if (next !== source) log(`Removed ${name} from ${file}.`);
  }
  if (!packageName && existsSync(join(root, 'modules', name))) {
    log(`modules/${name}/ is a module of the game itself: its folder was left in place.`);
  }
  return result;
}

/** What {@link addContentFrom} did. */
export interface ContentResult {
  /** Item name. */
  name: string;
  /** `assets` or `object`. */
  kind: 'assets' | 'object';
  /** Folders created in the game. */
  files: string[];
}

/**
 * Copies an asset pack or object into the game from a fetched package, a folder or a registry
 * item: fetches it (`npm pack`, `git clone`), copies `content/`, records it, and deletes the
 * temporary copy.
 */
export async function addContentFrom(
  options: Omit<AddOptions, 'name'> & {
    /** The package to fetch, or a folder already on disk. */
    from: MarketSource | { type: 'folder'; path: string };
    /** What to record as the source. */
    source: string;
  },
): Promise<ContentResult> {
  const root = resolve(options.root);
  configFile(root);
  const log = options.log ?? (() => {});
  if (options.from.type === 'folder') {
    const { name, record } = installContent({
      root,
      packageDir: options.from.path,
      source: options.source,
      force: options.force,
      log,
    });
    return { name, kind: record.kind, files: record.files };
  }
  log(`Fetching ${options.source}...`);
  const fetched = fetchPackage(options.from, options.market);
  try {
    const { name, record } = installContent({
      root,
      packageDir: fetched.dir,
      source: options.source,
      force: options.force,
      log,
    });
    return { name, kind: record.kind, files: record.files };
  } finally {
    fetched.remove();
  }
}

function sourceLabel(source: MarketSource): string {
  return source.type === 'npm'
    ? source.spec.replace(/@[^@/]+$/, '')
    : `github:${source.repo}${source.ref ? `#${source.ref}` : ''}`;
}

const CONTENT_KINDS: readonly MarketKind[] = ['assets', 'object'];

function copied(content: ContentResult): AddResult {
  return { modules: [], configured: [], content };
}

/**
 * What `blacklight add <name>` runs: a folder, tarball, git source or versioned npm spec goes to
 * {@link addModuleFrom}; a name goes to the registry ({@link addModule}). A full package name the
 * registry does not list (`blacklight-module-chat`, `@me/blacklight-module-chat`) is then installed
 * from npm. Asset packs and objects (from the registry, a folder, `github:owner/name#tag` or a
 * `blacklight-assets-*` / `blacklight-object-*` package) are copied into the game instead
 * ({@link addContentFrom}); Community items need `yes` or a confirmation.
 *
 * @example
 * ```ts
 * await addAnyModule({ root: process.cwd(), source: 'sqlite' });
 * await addAnyModule({ root: process.cwd(), source: '../blacklight-module-mii' });
 * ```
 */
export async function addAnyModule(input: AddSourceOptions): Promise<AddResult> {
  // A git source is read once, whether it turns out to be content or a module.
  const peek = input.readGit ?? peekGitPackage;
  const peeked = new Map<string, PackageJson | undefined>();
  const options: AddSourceOptions = {
    ...input,
    readGit: (spec) => {
      if (!peeked.has(spec)) peeked.set(spec, peek(spec));
      return peeked.get(spec);
    },
  };
  const direct = moduleSource(options.source);
  if (direct) {
    const content = directContent(direct, options);
    if (content) return copied(await addContentFrom({ ...options, ...content }));
    return addModuleFrom(options);
  }
  const named = itemNameOf(options.source);
  try {
    return await addModule({ ...options, name: named?.name ?? options.source });
  } catch (error) {
    if (error instanceof ContentItem) {
      return copied(
        await addContentFrom({
          ...options,
          from: sourceOfItem(error.detail),
          source: sourceLabel(sourceOfItem(error.detail)),
        }),
      );
    }
    const fullName = named !== undefined && !options.source.startsWith('@blacklight/');
    if (fullName && (error instanceof NotInRegistry || error instanceof RegistryUnreachable)) {
      options.log?.(`${error.message}\nInstalling ${options.source} from npm.`);
      if (CONTENT_KINDS.includes(named.kind)) {
        return copied(
          await addContentFrom({
            ...options,
            from: { type: 'npm', spec: options.source },
            source: options.source,
          }),
        );
      }
      if (named.kind === 'template') {
        throw new Error(
          `${options.source} is a game template: use \`pnpm create blacklight my-game --template ${options.source}\`.`,
          { cause: error },
        );
      }
      return addModuleFrom(options);
    }
    throw error;
  }
}

/** An asset pack or object behind a direct source (folder, GitHub, npm name); `undefined` otherwise. */
function directContent(
  source: ModuleSource,
  options: AddSourceOptions,
): { from: MarketSource | { type: 'folder'; path: string }; source: string } | undefined {
  if (source.kind === 'folder') {
    const folder = sourceFolder(resolve(options.root), source.path);
    const pkg = readJson<PackageJson>(join(folder, 'package.json'));
    const kind = itemOf(pkg?.blacklight)?.kind;
    if (kind === 'template') {
      throw new Error(
        `${source.path} is a game template: use \`pnpm create blacklight my-game --template <name>\` with a published template.`,
      );
    }
    return kind && CONTENT_KINDS.includes(kind)
      ? { from: { type: 'folder', path: folder }, source: source.path }
      : undefined;
  }
  if (source.kind === 'npm') {
    const kind = itemNameOf(source.package)?.kind;
    return kind && CONTENT_KINDS.includes(kind)
      ? { from: { type: 'npm', spec: source.spec }, source: source.spec }
      : undefined;
  }
  if (source.kind === 'git') {
    const github = /^github:([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?(?:#([^&]+))?$/.exec(
      source.spec,
    );
    if (!github) return undefined;
    const pkg = (options.readGit ?? peekGitPackage)(source.spec);
    const kind = itemOf(pkg?.blacklight)?.kind;
    if (kind === 'template') {
      throw new Error(
        `${source.spec} is a game template: use \`pnpm create blacklight my-game --template ${source.spec}\`.`,
      );
    }
    if (!kind || !CONTENT_KINDS.includes(kind)) return undefined;
    return {
      from: { type: 'github', repo: github[1]!, ...(github[2] ? { ref: github[2] } : {}) },
      source: source.spec,
    };
  }
  return undefined;
}

/** The kind of an index item; items of indexes built before 1.7 are modules. */
export function kindOfItem(item: Pick<ModuleSummary, 'kind'>): MarketKind {
  return item.kind ?? 'module';
}

/** The tier of an index item; before 1.7, `official` decided. */
export function tierOfItem(item: Pick<ModuleSummary, 'tier' | 'official'>): MarketTier {
  return item.tier ?? (item.official ? 'official' : 'verified');
}

/**
 * `blacklight search [query]`: items of the registry whose name, description or keywords contain
 * `query` (case-insensitive), every item without a query; `kind` and `tier` filter.
 *
 * @example
 * ```ts
 * const found = await searchModules({ query: 'save' });
 * const templates = await searchModules({ kind: 'template' });
 * ```
 */
export async function searchModules(
  options: RegistryOptions & { query?: string; kind?: string; tier?: string },
): Promise<ModuleSummary[]> {
  if (options.kind && !(KINDS as readonly string[]).includes(options.kind)) {
    throw new Error(`--kind ${options.kind} is not a kind: use one of ${KINDS.join(', ')}.`);
  }
  const tiers = ['official', 'verified', 'community'];
  if (options.tier && !tiers.includes(options.tier)) {
    throw new Error(`--tier ${options.tier} is not a tier: use one of ${tiers.join(', ')}.`);
  }
  const registry = registryUrl(options.registry);
  const { data } = await getJson<RegistryIndex>(
    `${registry}/v1/index.json`,
    options.fetch ?? fetch,
  );
  if (!data)
    throw new Error(`${registry} has no v1/index.json: is it a Blacklight module registry?`);
  const query = options.query?.toLowerCase().trim() ?? '';
  return data.modules.filter(
    (m) =>
      (!options.kind || kindOfItem(m) === options.kind) &&
      (!options.tier || tierOfItem(m) === options.tier) &&
      (!query ||
        [m.name, m.description, ...(m.keywords ?? [])].some((text) =>
          text.toLowerCase().includes(query),
        )),
  );
}

/** Aligned text table of items: name, version, kind, tier, platforms, description. */
export function formatModules(modules: ModuleSummary[]): string {
  if (modules.length === 0) return 'Nothing found.';
  const rows = [
    ['NAME', 'VERSION', 'KIND', 'TIER', 'PLATFORMS', 'DESCRIPTION'],
    ...modules.map((m) => [
      m.name,
      m.version,
      kindOfItem(m),
      tierOfItem(m),
      m.platforms.length > 0 ? m.platforms.join(',') : '-',
      m.description,
    ]),
  ];
  const last = rows[0]!.length - 1;
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  return rows
    .map((r) =>
      r
        .map((cell, i) => (i < last ? cell.padEnd(widths[i]!) : cell))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

function exportTargets(value: unknown, out: string[]): string[] {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object')
    for (const inner of Object.values(value)) exportTargets(inner, out);
  return out;
}

/** Options of {@link publishModule}. */
export interface PublishOptions extends RegistryOptions {
  /** Market package folder. */
  dir: string;
  /** Print the command instead of publishing. */
  dryRun?: boolean;
  /** Hosted on GitHub: check, print the tag commands and the `github` entry, skip npm. */
  github?: boolean;
  run?: (command: string, args: string[], cwd: string) => void;
}

/** The entry `blacklight publish` prints for the Verified tier. */
export interface PublishEntry {
  /** Item name. */
  name: string;
  /** npm package (npm hosting). */
  package?: string;
  /** `owner/name` (GitHub hosting). */
  github?: string;
  /** Source repository URL. */
  repository?: string;
}

/** `owner/name` of a GitHub repository URL, `undefined` for other hosts. */
export function githubRepoOf(url: string | undefined): string | undefined {
  const match =
    url &&
    /^(?:git\+)?(?:https?:\/\/|git:\/\/|ssh:\/\/git@|git@)github\.com[/:]([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(
      url,
    );
  if (match) return match[1];
  const short = url && /^github:([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)$/.exec(url);
  return short ? short[1] : undefined;
}

function hasFile(dir: string, path: string): boolean {
  return existsSync(join(dir, path.replace(/^\.\//, '')));
}

/** Problems of the files of a market package, beyond its package.json. */
function packageFileIssues(dir: string, pkg: PackageJson, kind: MarketKind): string[] {
  const issues: string[] = [];
  const manifest = pkg.blacklight as { icon?: string; preview?: string };
  for (const field of ['icon', 'preview'] as const) {
    const path = manifest[field];
    if (path && !hasFile(dir, path))
      issues.push(`\`blacklight.${field}\` names ${path}, which does not exist`);
  }
  const files = Array.isArray(pkg.files) ? (pkg.files as string[]) : undefined;
  const listed = (path: string) =>
    !files ||
    files.some((entry) => {
      const clean = entry.replace(/^\.\//, '').replace(/\/+$/, '');
      return path === clean || path.startsWith(`${clean}/`);
    });
  for (const path of [manifest.icon, manifest.preview]) {
    if (path && !listed(path.replace(/^\.\//, ''))) {
      issues.push(`${path} is not in \`files\`: add it so npm publishes it`);
    }
  }
  if (kind === 'module') return issues;
  const content = join(dir, 'content');
  if (!existsSync(content) || readdirSync(content).length === 0) {
    issues.push(
      `content/ is missing or empty: a${kind === 'template' ? '' : 'n'} ${kind} package copies its content/ folder`,
    );
    return issues;
  }
  if (!listed('content'))
    issues.push('content/ is not in `files`: add "content" so npm publishes it');
  if (
    kind === 'assets' &&
    /CC-BY-4\.0/.test(String(pkg.license)) &&
    !hasFile(dir, 'content/CREDITS.md')
  ) {
    issues.push(
      'a CC-BY-4.0 pack credits its authors in content/CREDITS.md, which games keep: add it',
    );
  }
  if (kind === 'object') {
    const folders = readdirSync(content).filter((entry) =>
      statSync(join(content, entry)).isDirectory(),
    );
    if (folders.length === 0) {
      issues.push(
        'content/ has no folder: keep each object in content/<object>/ (behaviors in content/behaviors/<behavior>/)',
      );
    }
  }
  if (kind === 'template') {
    for (const file of ['package.json', 'game.config.ts']) {
      if (!hasFile(content, file))
        issues.push(`content/${file} is missing: content/ is the whole new game`);
    }
  }
  return issues;
}

/**
 * `blacklight publish`: checks a market package of any kind (name, manifest, license, built files for
 * a module, `content/` for asset packs, objects and templates), publishes it to npm (or, with
 * `github`, prints the tag to push), and prints the entry for the Verified tier. Community listing
 * needs no entry: the npm keyword or the GitHub topic is enough.
 *
 * @throws Error listing every problem of the package.
 *
 * @example
 * ```ts
 * const { entry } = await publishModule({ dir: '.', dryRun: true });
 * ```
 */
export async function publishModule(
  options: PublishOptions,
): Promise<{ entry: PublishEntry; command: string[] }> {
  const dir = resolve(options.dir);
  const log = options.log ?? (() => {});
  const pkg = readJson<PackageJson>(join(dir, 'package.json'));
  if (!pkg)
    throw new Error(
      `No readable package.json in ${dir}. Run the command from your package's folder.`,
    );
  const issues = validatePackage(pkg);
  const kind = itemOf(pkg.blacklight)?.kind ?? 'module';
  const what = kind === 'module' ? 'module' : kind === 'assets' ? 'asset pack' : kind;
  if (issues.length === 0) issues.push(...packageFileIssues(dir, pkg, kind));
  const repository = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const repo = githubRepoOf(repository);
  if (options.github && !repo) {
    issues.push(
      '`repository` must be the GitHub repository (e.g. "https://github.com/me/blacklight-assets-forest") to publish with --github',
    );
  }
  if (issues.length > 0) {
    throw new Error(
      `${pkg.name ?? dir} cannot be published as a Blacklight ${what}:\n${issues.map((i) => `  - ${i}`).join('\n')}`,
    );
  }
  if (kind === 'module') {
    const targets = exportTargets(pkg.exports ?? pkg.module ?? pkg.main ?? './dist/index.js', []);
    const missing = targets.filter(
      (target) => !target.includes('*') && !existsSync(join(dir, target)),
    );
    if (missing.length > 0) {
      throw new Error(
        `${missing.join(', ')} ${missing.length > 1 ? 'do' : 'does'} not exist: build the module first (for example \`npm run build\`).`,
      );
    }
  }
  const keyword = KIND_KEYWORDS[kind];
  const keywords = Array.isArray(pkg.keywords) ? pkg.keywords : [];
  if (!options.github && !keywords.includes(keyword)) {
    log(`Warning: \`keywords\` has no "${keyword}": the Community tier finds npm packages by it.`);
  }
  const name = itemOf(pkg.blacklight)!.name;
  const tag = `v${pkg.version}`;
  const command = options.github
    ? ['git', 'push', 'origin', tag]
    : ['npm', 'publish', '--access', 'public'];
  if (options.github) {
    log(
      `GitHub hosting: commit, then tag the version and push the tag (nothing is sent to npm):\n  git tag ${tag}\n  git push origin ${tag}`,
    );
  } else if (options.dryRun) {
    log(`Dry run: would run \`${command.join(' ')}\` in ${dir}.`);
  } else {
    (options.run ?? defaultRun)(command[0]!, command.slice(1), dir);
  }
  const entry: PublishEntry = options.github
    ? { name, github: repo! }
    : {
        name,
        package: pkg.name!,
        ...(repository
          ? { repository: repository.replace(/^git\+/, '').replace(/\.git$/, '') }
          : {}),
      };
  log(
    `To list ${pkg.name} in the Verified tier of the registry (${registryUrl(options.registry)}), open a pull request on the index repository adding entries/${name}.json:\n${JSON.stringify(entry, null, 2)}`,
  );
  log(
    options.github
      ? `For the Community tier, the "${GITHUB_TOPIC}" topic on the repository and a semver tag are enough: the market lists it within a day, marked "Not reviewed".`
      : `For the Community tier, the "${keyword}" keyword is enough: the market lists it within a day, marked "Not reviewed".`,
  );
  return { entry, command };
}

/** Engine packages a game adds when it needs them, by `blacklight add @blacklight/<name>`. */
export const ENGINE_PACKAGES = [
  'ui',
  'three',
  'physics',
  'lights',
  'rpg',
  'net',
  'native',
  'mobile',
  'relay',
];

/**
 * `blacklight add @blacklight/ui`: installs an engine package from the same place as the game's
 * `@blacklight/core`: the same release's tarball, or the same checkout with `--link`.
 *
 * @throws Error for an unknown package, or when core comes from neither a release nor a checkout.
 *
 * @example
 * ```ts
 * addEnginePackage({ root: process.cwd(), name: '@blacklight/ui' });
 * ```
 */
export function addEnginePackage(
  options: Pick<AddOptions, 'root' | 'install' | 'run' | 'log'> & { name: string },
): { spec: string; command?: string[] } {
  const root = resolve(options.root);
  const short = options.name.replace(/^@blacklight\//, '');
  if (!ENGINE_PACKAGES.includes(short)) {
    throw new Error(
      `${options.name} is not an engine package. Engine packages: ${ENGINE_PACKAGES.map((p) => `@blacklight/${p}`).join(', ')}; modules are added by name (\`blacklight add sqlite\`).`,
    );
  }
  const name = `@blacklight/${short}`;
  const checkout = linkedCheckout(root);
  const release = gameRelease(root);
  let spec: string;
  if (checkout) {
    const folder = join(checkout, short === 'relay' ? 'servers' : 'packages', short);
    spec = `link:${folder.replaceAll('\\', '/')}`;
  } else if (release) {
    spec = `${release.base}/${releaseAssetName(name, release.version)}`;
  } else {
    throw new Error(
      `@blacklight/core in ${join(root, 'package.json')} comes neither from an engine release nor from a checkout: add ${name} with your package manager at the same version.`,
    );
  }
  const result: { spec: string; command?: string[] } = { spec };
  if (options.install !== false) {
    const pm = packageManager(root);
    const args = [...pm.add, `${name}@${spec}`];
    result.command = [pm.command, ...args];
    (options.run ?? defaultRun)(pm.command, args, root);
  }
  options.log?.(`Added ${name} from ${spec}.`);
  return result;
}

async function ask(question: string): Promise<boolean> {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

/** add, remove, create-module, search, publish (MOD-05, market). */
export function registerRegistryCommands(cli: CAC): void {
  const print = (line: string) => console.log(line);

  cli
    .command(
      'add <name>',
      'Install a module (a registry name, a folder, a .tgz, a git repository or an npm package) and list it in game.config.ts; copy an asset pack or object into the game; or add an engine package (@blacklight/ui) from the release of the game',
    )
    .option(
      '--registry <url>',
      `Module registry (default: BLACKLIGHT_REGISTRY or ${DEFAULT_REGISTRY})`,
    )
    .option('--no-install', 'Edit game.config.ts without running the package manager')
    .option(
      '--force',
      'Install even when the item declares another engine version; copy over existing folders',
    )
    .option('-y, --yes', 'Add a Community (not reviewed) item without asking')
    .action(
      async (
        name: string,
        options: { registry?: string; install?: boolean; force?: boolean; yes?: boolean },
      ) => {
        if (name.startsWith('@blacklight/') && !name.startsWith('@blacklight/module-')) {
          addEnginePackage({ root: process.cwd(), name, install: options.install, log: print });
          return;
        }
        await addAnyModule({
          root: process.cwd(),
          source: name,
          registry: options.registry,
          install: options.install,
          force: options.force,
          yes: options.yes,
          ...(process.stdin.isTTY ? { confirm: ask } : {}),
          log: print,
        });
      },
    );

  cli
    .command(
      'remove <name>',
      'Take a module out of game.config.ts and uninstall its package, or delete a copied asset pack or object',
    )
    .option('--no-install', 'Edit game.config.ts without running the package manager')
    .option('--force', 'Delete copied files even when they changed since they were added')
    .action(async (name: string, options: { install?: boolean; force?: boolean }) => {
      await removeModule({
        root: process.cwd(),
        name,
        install: options.install,
        force: options.force,
        log: print,
      });
    });

  cli
    .command(
      'create-module <name> [dir]',
      'Create a market package ready to build and add to a game: a module, or with --kind an asset pack, object or game template',
    )
    .option('--kind <kind>', 'module (default), assets, object or template')
    .option('--link <checkout>', 'Build against an engine checkout instead of a release')
    .option('--engine-version <version>', "Engine release to build against (default: this CLI's)")
    .option('--force', 'Write into a folder that is not empty')
    .action(
      (
        name: string,
        dir: string | undefined,
        options: { kind?: string; link?: string; engineVersion?: string; force?: boolean },
      ) => {
        const kind = options.kind ?? 'module';
        if (!(KINDS as readonly string[]).includes(kind)) {
          throw new Error(`--kind ${kind} is not a kind: use one of ${KINDS.join(', ')}.`);
        }
        const target = createModule({
          name,
          ...(kind !== 'module' ? { kind: kind as ContentKind } : {}),
          ...(dir ? { dir } : {}),
          ...(options.link ? { link: options.link } : {}),
          ...(options.engineVersion ? { engineVersion: String(options.engineVersion) } : {}),
          ...(options.force ? { force: true } : {}),
        });
        print(
          kind === 'module'
            ? `Created ${target}.\n\n  cd ${target}\n  pnpm install      # also builds dist/\n  pnpm test\n\nThen, from a game: pnpm blacklight add ${target}`
            : kind === 'template'
              ? `Created ${target}.\n\nThe new game's files are in content/: run it with\n  cd ${target}/content\n  pnpm install\n  pnpm dev\n\nThen check the package with: pnpm blacklight publish --dry-run`
              : `Created ${target}.\n\nPut the files in content/, then try it from a game: pnpm blacklight add ${target}`,
        );
      },
    );

  cli
    .command('search [query]', 'Search the market: modules, asset packs, objects and templates')
    .option('--registry <url>', 'Module registry')
    .option('--kind <kind>', 'Only module, assets, object or template')
    .option('--tier <tier>', 'Only official, verified or community')
    .option('--json', 'Print JSON')
    .action(
      async (
        query: string | undefined,
        options: { registry?: string; json?: boolean; kind?: string; tier?: string },
      ) => {
        const found = await searchModules({
          query,
          registry: options.registry,
          kind: options.kind,
          tier: options.tier,
        });
        print(options.json ? JSON.stringify(found, null, 2) : formatModules(found));
      },
    );

  cli
    .command(
      'publish [dir]',
      'Check a market package, publish it to npm (or print the GitHub tag to push) and print its index entry',
    )
    .option('--dry-run', 'Check and print the commands without publishing')
    .option('--github', 'The package is hosted on GitHub: no npm publish')
    .option('--registry <url>', 'Module registry')
    .action(
      async (
        dir: string | undefined,
        options: { dryRun?: boolean; registry?: string; github?: boolean },
      ) => {
        await publishModule({
          dir: dir ?? '.',
          dryRun: options.dryRun,
          github: options.github,
          registry: options.registry,
          log: print,
        });
      },
    );
}
