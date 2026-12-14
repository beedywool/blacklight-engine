import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  MODULE_NAME,
  validateManifest,
  type ModuleManifest,
  type PackageJson,
} from '@blacklight/registry';
import { generateTypes } from '../vite';

/**
 * Where `blacklight add` takes a module from when it is not a registry name: a folder, a
 * tarball (file or URL), a git repository, or an npm package spec.
 */
export type ModuleSource =
  | {
      /** A module package folder on this machine. */
      kind: 'folder';
      /** The path as given (relative to the game folder, or absolute). */
      path: string;
    }
  | {
      /** A packed module (`.tgz`), as a file path or an `http(s)` URL. */
      kind: 'tarball';
      /** The path or URL as given. */
      spec: string;
    }
  | {
      /** A git repository (`github:me/repo`, `git+ssh://…`), installed by the package manager. */
      kind: 'git';
      /** The source as given, `#ref` and pnpm's `#path:/sub` included. */
      spec: string;
    }
  | {
      /** A package from the npm registry. */
      kind: 'npm';
      /** The spec as given (`blacklight-module-chat@1.2.0`). */
      spec: string;
      /** Its package name, without the version. */
      package: string;
    };

const GIT_PREFIX = /^(git\+[a-z]+:|git:|ssh:|github:|gitlab:|bitbucket:)/i;
const TARBALL = /\.(tgz|tar\.gz)$/i;
const PATH_START = /^(\.{1,2}([\\/]|$)|[\\/]|~[\\/]|[A-Za-z]:[\\/])/;
const NPM_SPEC = /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@(.+))?$/;

/**
 * What kind of source `blacklight add` received. A bare module name (`sqlite`, `chat`) returns
 * `undefined`: it is looked up in the registry, as before. `blacklight-module-<name>` without a
 * version is also left to the registry, which falls back to npm when it does not list it.
 *
 * @example
 * ```ts
 * moduleSource('../my-module'); // { kind: 'folder', path: '../my-module' }
 * moduleSource('github:me/blacklight-module-chat#v1.0.0'); // { kind: 'git', … }
 * moduleSource('@me/blacklight-module-chat@1.2.0'); // { kind: 'npm', package: '@me/blacklight-module-chat', … }
 * moduleSource('sqlite'); // undefined: a registry name
 * ```
 */
export function moduleSource(input: string): ModuleSource | undefined {
  const value = input.trim();
  if (TARBALL.test(value) && !GIT_PREFIX.test(value)) return { kind: 'tarball', spec: value };
  if (/^(file|link):/i.test(value)) return { kind: 'folder', path: value.replace(/^\w+:/, '') };
  if (PATH_START.test(value)) return { kind: 'folder', path: value };
  if (GIT_PREFIX.test(value) || /^https?:\/\//i.test(value)) return { kind: 'git', spec: value };
  const npm = NPM_SPEC.exec(value);
  if (!npm) return undefined;
  const [, name, version] = npm;
  // A scope other than the engine's, or an explicit version, can only mean an npm package.
  if (version !== undefined || (name!.startsWith('@') && !name!.startsWith('@blacklight/'))) {
    return { kind: 'npm', spec: value, package: name! };
  }
  return undefined;
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/** Dependencies and dev dependencies of a game, merged. */
export function gameDependencies(root: string): Record<string, string> {
  const manifest = readJson<PackageJson>(join(root, 'package.json'));
  return {
    ...(manifest?.dependencies as Record<string, string> | undefined),
    ...(manifest?.devDependencies as Record<string, string> | undefined),
  };
}

/** The `package.json` of an installed dependency of the game. */
export function installedPackage(root: string, name: string): PackageJson | undefined {
  return readJson<PackageJson>(join(root, 'node_modules', ...name.split('/'), 'package.json'));
}

/**
 * Installed packages whose manifest declares the module `name` (`"blacklight": { "module": name }`),
 * whatever the package is called.
 */
export function packagesProviding(root: string, name: string): string[] {
  return Object.keys(gameDependencies(root)).filter((dependency) => {
    const manifest = installedPackage(root, dependency)?.blacklight as
      Partial<ModuleManifest> | undefined;
    return manifest?.module === name;
  });
}

/** Commands of a package manager that install and remove packages. */
export interface PackageManagerCommands {
  command: string;
  add: string[];
  remove: string[];
}

/** `realpathSync` that also takes a path not created yet: its nearest existing folder is resolved. */
function realPath(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(realPath(parent), basename(path));
}

/** How a folder is referenced in `package.json`: linked, so a rebuild of the module is picked up at once. */
export function folderSpec(pm: string, root: string, folder: string): string {
  // Both sides resolved the same way, or a path behind a symlink (macOS's /var is
  // /private/var) climbs to the root and back down.
  const path = relative(realPath(root), realPath(folder)).replaceAll('\\', '/') || '.';
  const shown = isAbsolute(path) || path.startsWith('.') ? path : `./${path}`;
  return `${pm === 'npm' || pm === 'bun' ? 'file' : 'link'}:${shown}`;
}

/**
 * The module a source holds, read before installing when the source is a folder: refuses a folder
 * without `package.json` or without a `blacklight` manifest, and an unbuilt one.
 */
export function readModuleFolder(folder: string): {
  package: string;
  manifest: ModuleManifest;
  version?: string;
} {
  const pkg = readJson<PackageJson>(join(folder, 'package.json'));
  if (!pkg?.name) {
    throw new Error(
      `${folder} has no package.json with a "name": point \`blacklight add\` at a module package folder, or create one with \`blacklight create-module <name>\`.`,
    );
  }
  const manifest = moduleManifest(pkg, folder);
  const missing = exportTargets(pkg.exports ?? pkg.module ?? pkg.main ?? './dist/index.js', [])
    .filter((target) => !target.includes('*'))
    .filter((target) => !existsSync(join(folder, target)));
  if (missing.length > 0) {
    throw new Error(
      `${pkg.name} is not built: ${missing.join(', ')} ${missing.length > 1 ? 'do' : 'does'} not exist. Run its build (\`pnpm build\` in ${folder}) and add it again.`,
    );
  }
  return { package: pkg.name, manifest, ...(pkg.version ? { version: pkg.version } : {}) };
}

/** The `blacklight` manifest of a package, or an error saying why it is not a module. */
export function moduleManifest(pkg: PackageJson, where: string): ModuleManifest {
  const raw = pkg.blacklight as Partial<ModuleManifest> | undefined;
  if (!raw || typeof raw !== 'object' || typeof raw.module !== 'string') {
    throw new Error(
      `${pkg.name ?? where} is not a Blacklight module: its package.json has no "blacklight": { "module": "<name>" } field. A module package declares its name, engine range, platforms and permissions there (see Modules > Your own module in the docs).`,
    );
  }
  if (!MODULE_NAME.test(raw.module)) {
    throw new Error(
      `${pkg.name ?? where} declares the module name "${raw.module}": use lowercase letters, digits and dashes, starting with a letter.`,
    );
  }
  const issues = validateManifest(raw);
  if (issues.length > 0) {
    throw new Error(
      `${pkg.name ?? where} has an invalid "blacklight" manifest:\n${issues.map((i) => `  - ${i}`).join('\n')}`,
    );
  }
  return raw as ModuleManifest;
}

function exportTargets(value: unknown, out: string[]): string[] {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object')
    for (const inner of Object.values(value)) exportTargets(inner, out);
  return out;
}

/**
 * Which dependency an install added or changed, from `package.json` before and after: how the
 * package name of a git or tarball source is learnt.
 */
export function changedDependency(
  before: Record<string, string>,
  after: Record<string, string>,
): string | undefined {
  const changed = Object.keys(after).filter((name) => before[name] !== after[name]);
  return changed.length === 1 ? changed[0] : undefined;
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
    } else if (c === '{' || c === '[' || c === '(') depth++;
    else if ((c === '}' || c === ']' || c === ')') && --depth === 0) return i;
  }
  return undefined;
}

/**
 * Removes the `<name>` entry from the `modules` object of a `game.config.ts` source. Returns the new
 * source, the same source when the module is not listed, or `undefined` when the file is too
 * unusual to edit safely.
 *
 * @example
 * ```ts
 * removeFromConfig("modules: { http: {}, sqlite: {} },", 'sqlite'); // "modules: { http: {} },"
 * ```
 */
export function removeFromConfig(source: string, name: string): string | undefined {
  const modules = /(^|[\s,{])modules\s*:\s*\{/.exec(source);
  if (!modules) return source;
  const open = modules.index + modules[0].length - 1;
  const close = closingBrace(source, open);
  if (close === undefined) return undefined;
  // Top-level properties of the modules object: [start, end) ranges between commas.
  const entries: { start: number; end: number }[] = [];
  let start = open + 1;
  for (let i = open + 1; i < close; i++) {
    const c = source[i]!;
    if (c === '"' || c === "'" || c === '`' || c === '{' || c === '[' || c === '(') {
      if (c === '{' || c === '[' || c === '(') {
        const end = closingBrace(source, i);
        if (end === undefined) return undefined;
        i = end;
      } else {
        for (i++; i < close && source[i] !== c; i++) if (source[i] === '\\') i++;
      }
    } else if (c === '/' && (source[i + 1] === '/' || source[i + 1] === '*')) {
      const end = source[i + 1] === '/' ? source.indexOf('\n', i) : source.indexOf('*/', i) + 1;
      if (end <= 0) return undefined;
      i = end;
    } else if (c === ',') {
      entries.push({ start, end: i + 1 });
      start = i + 1;
    }
  }
  if (source.slice(start, close).trim()) entries.push({ start, end: close });
  const escaped = name.replace(/[-]/g, '\\-');
  const key = new RegExp(`^\\s*(['"]?)${escaped}\\1\\s*:`);
  const index = entries.findIndex((e) => key.test(source.slice(e.start, e.end)));
  if (index < 0) return source;
  const entry = entries[index]!;
  if (entries.length === 1) return `${source.slice(0, open + 1)}${source.slice(close)}`;
  const text = source.slice(entry.start, entry.end);
  // An entry followed by a comma goes with its comma and what precedes it on its line.
  if (text.endsWith(',')) return `${source.slice(0, entry.start)}${source.slice(entry.end)}`;
  // The last entry without a trailing comma goes with the comma before it.
  const previous = entries[index - 1]!;
  return `${source.slice(0, previous.end - 1)}${source.slice(entry.start + text.trimEnd().length)}`;
}

/** Writes `source` to `file` and regenerates `.blacklight/types.d.ts`, logging a failure. */
export async function saveConfig(
  root: string,
  file: string,
  source: string,
  log: (line: string) => void,
): Promise<void> {
  writeFileSync(file, source);
  try {
    await generateTypes(root);
  } catch (error) {
    log(
      `Warning: types not regenerated: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Resolves a folder source against the game folder (`~/x` against the home folder). */
export function sourceFolder(root: string, path: string): string {
  const expanded = path.startsWith('~') ? join(process.env.HOME ?? '~', path.slice(1)) : path;
  const folder = resolve(root, expanded);
  return existsSync(folder) ? realpathSync(folder) : folder;
}

const GIT_HOSTS: Record<string, string> = {
  github: 'github.com',
  gitlab: 'gitlab.com',
  bitbucket: 'bitbucket.org',
};

/**
 * The URLs `git clone` can fetch a git source from (SSH first for a host shorthand, so private
 * repositories work with the developer's own keys), with its ref and sub-folder from the fragment
 * (`#v1.0.0`, `#main&path:/packages/chat`).
 *
 * @example
 * ```ts
 * gitCloneTarget('github:me/chat#v1.0.0');
 * // { urls: ['git@github.com:me/chat.git', 'https://github.com/me/chat.git'], ref: 'v1.0.0', path: '' }
 * ```
 */
export function gitCloneTarget(spec: string): { urls: string[]; ref?: string; path: string } {
  const [location = '', fragment = ''] = spec.split('#', 2);
  let ref: string | undefined;
  let path = '';
  for (const part of fragment.split('&').filter(Boolean)) {
    if (part.startsWith('path:')) path = part.slice('path:'.length).replace(/^[\\/]+/, '');
    else if (!part.startsWith('semver:')) ref = part;
  }
  const shorthand = /^(github|gitlab|bitbucket):([^/]+)\/(.+?)(\.git)?$/.exec(location);
  const urls = shorthand
    ? [
        `git@${GIT_HOSTS[shorthand[1]!]}:${shorthand[2]}/${shorthand[3]}.git`,
        `https://${GIT_HOSTS[shorthand[1]!]}/${shorthand[2]}/${shorthand[3]}.git`,
      ]
    : [location.replace(/^git\+/, '')];
  return { urls, ...(ref ? { ref } : {}), path };
}

/**
 * Reads the `package.json` of a git source before installing it, from a shallow clone in a temporary
 * folder, through the developer's own git access. `undefined` when git cannot fetch it (the package
 * manager then tries and reports its own error).
 */
export function peekGitPackage(spec: string): PackageJson | undefined {
  const target = gitCloneTarget(spec);
  // Never wait for a password or a host key question: the package manager asks if it needs to.
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes',
  };
  for (const url of target.urls) {
    for (const ref of target.ref ? [target.ref, undefined] : [undefined]) {
      const dir = mkdtempSync(join(tmpdir(), 'blacklight-git-'));
      try {
        const args = [
          'clone',
          '--quiet',
          '--depth',
          '1',
          ...(ref ? ['--branch', ref] : []),
          url,
          dir,
        ];
        const result = spawnSync('git', args, { env, stdio: 'ignore', timeout: 120_000 });
        if (result.status !== 0) continue;
        const pkg = readJson<PackageJson>(join(dir, target.path, 'package.json'));
        if (pkg) return pkg;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  return undefined;
}

/**
 * Lets pnpm build a module installed from git: pnpm runs the `prepare` script of a git-hosted
 * package only when `allowBuilds` in `pnpm-workspace.yaml` lists it as `<name>@<source>`.
 *
 * @returns `true` when the file changed.
 */
export function allowGitBuild(root: string, packageName: string, spec: string): boolean {
  const file = join(root, 'pnpm-workspace.yaml');
  const source = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const base = spec.split('#', 1)[0]!;
  const keys = [...new Set([`${packageName}@${spec}`, `${packageName}@${base}`])].filter(
    (key) => !source.includes(`'${key.replaceAll("'", "''")}'`),
  );
  if (keys.length === 0) return false;
  const lines = keys.map((key) => `  '${key.replaceAll("'", "''")}': true`).join('\n');
  const block = /^allowBuilds:[ \t]*$/m.exec(source);
  const next = block
    ? `${source.slice(0, block.index + block[0].length)}\n  # ${packageName} from git: its prepare script builds it (blacklight add)\n${lines}${source.slice(block.index + block[0].length)}`
    : `${source}${source && !source.endsWith('\n') ? '\n' : ''}${source ? '\n' : ''}allowBuilds:\n  # ${packageName} from git: its prepare script builds it (blacklight add)\n${lines}\n`;
  writeFileSync(file, next);
  return true;
}
