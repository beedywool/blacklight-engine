// The modules of a game as the Plugins view shows them: what game.config.ts lists under `modules`,
// the installed module packages (enabled or not), where each comes from and whether its engine
// range matches the installed @blacklight/core. Pure Node: the unit tests run it on folders.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import type * as TS from 'typescript';
import { configObject, findProperty, propertyName } from './config';
import { CONFIG_FILES } from './project';

type Ts = typeof TS;

/** Where a module comes from. */
export type ModuleSource =
  'official' | 'registry' | 'folder' | 'git' | 'tarball' | 'workspace' | 'game' | 'missing';

/** One module of the game. */
export interface ModuleEntry {
  /** Key under `modules` in game.config.ts (and under `game.modules`). */
  name: string;
  /** Package name; absent for a game-local `modules/<name>/<name>.module.ts`. */
  package?: string;
  /** Installed version. */
  version?: string;
  /** How package.json asks for it (`1.2.0`, `github:me/repo`, `link:../x`…). */
  spec?: string;
  source: ModuleSource;
  /** Supported engine versions (`blacklight.engine` of its package.json). */
  engine?: string;
  /** Whether the installed @blacklight/core is in `engine`; absent when either is unknown. */
  engineOk?: boolean;
  description?: string;
  platforms?: string[];
  permissions?: string[];
  /** Listed under `modules` in game.config.ts. */
  enabled: boolean;
  /** Source text of its entry in game.config.ts (`{ migrations: [] }`). */
  configText?: string;
  /** 0-based line of its entry in game.config.ts. */
  configLine?: number;
  /** Folder of the package or of the local module. */
  folder?: string;
  /** Its README, when it has one. */
  readme?: string;
  /** What is wrong with it, in words that say how to fix it. */
  problems: string[];
  /**
   * Its icon in the Plugins view: an absolute path to an image (`icon.svg` or `icon.png` of the
   * module, or the file `blacklight.icon` names) or a codicon name (`database`).
   */
  icon: { file: string } | { codicon: string };
}

/** Icons of the official modules, for versions that do not declare one. */
export const MODULE_ICONS: Record<string, string> = {
  http: 'globe',
  sqlite: 'database',
  'cloud-save': 'cloud-upload',
  'accounts-oidc': 'account',
  achievements: 'star-full',
  telemetry: 'pulse',
  discord: 'comment-discussion',
};

/**
 * The icon of a module: `blacklight.icon` of its package.json (a codicon name, or a path to an
 * .svg/.png inside the package), else an `icon.svg`/`icon.png` in its folder, else the official
 * module's icon, else a puzzle piece.
 */
export function moduleIcon(
  name: string,
  folder: string | undefined,
  declared: string | undefined,
): ModuleEntry['icon'] {
  if (declared && folder && /\.(svg|png)$/i.test(declared)) {
    const file = join(folder, declared);
    // A path that leaves the package is ignored: the view only shows the module's own files.
    const inside = relative(folder, file);
    if (!inside.startsWith('..') && !isAbsolute(inside) && existsSync(file)) return { file };
  } else if (declared && /^[a-z0-9-]+$/.test(declared)) return { codicon: declared };
  for (const f of ['icon.svg', 'icon.png'])
    if (folder && existsSync(join(folder, f))) return { file: join(folder, f) };
  return { codicon: MODULE_ICONS[name] ?? 'extensions' };
}

interface PackageJson {
  name?: string;
  version?: string;
  description?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  blacklight?: {
    module?: string;
    engine?: string;
    platforms?: string[];
    permissions?: string[];
    icon?: string;
  };
}

function readJson(file: string): PackageJson | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as PackageJson;
  } catch {
    return undefined;
  }
}

/** Kind of source from a package.json dependency spec. */
export function sourceOf(packageName: string, spec: string | undefined): ModuleSource {
  if (!spec) return 'missing';
  // Official modules, from a release tarball or linked from an engine checkout.
  if (packageName.startsWith('@blacklight/')) return 'official';
  if (/^(link|file|portal):/.test(spec) || /^\.{0,2}\//.test(spec)) return 'folder';
  if (spec.startsWith('workspace:')) return 'workspace';
  if (
    /^(github|gitlab|bitbucket):|^git(\+[a-z]+)?:|\.git(#.*)?$|^[\w-]+\/[\w.-]+(#.*)?$/.test(spec)
  )
    return 'git';
  if (/\.tgz(\?.*)?$|\.tar\.gz$/.test(spec) || /^https?:/.test(spec)) return 'tarball';
  return 'registry';
}

/** Package names a module may have, in the CLI's lookup order (cli/src/modules.ts). */
function candidates(name: string, installed: string[]): string[] {
  return [
    `@blacklight/module-${name}`,
    `@blacklight/${name}`,
    `blacklight-module-${name}`,
    ...installed.filter((dep) => dep.endsWith(`/blacklight-module-${name}`)).sort(),
  ];
}

const parse = (text: string) => text.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);

function compare(a: string, b: string): number {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/**
 * Whether `version` is in a semver range: space-separated comparators (`>=1.0.0 <2.0.0`), `^`,
 * `~`, `x` wildcards and `||`. Enough for module manifests; `undefined` for what it cannot read.
 */
export function satisfies(version: string, range: string): boolean | undefined {
  const clean = version.replace(/^v/, '').split('-')[0]!;
  const one = (part: string): boolean | undefined => {
    const comparators = part.trim().split(/\s+/).filter(Boolean);
    if (comparators.length === 0 || comparators.includes('*')) return true;
    for (const c of comparators) {
      const m = /^(>=|<=|>|<|=|\^|~)?v?(\d+|x|\*)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?/.exec(c);
      if (!m) return undefined;
      const [, op = '=', ...parts] = m;
      const nums = parts.map((p) => (p === undefined || p === 'x' || p === '*' ? undefined : +p));
      const base = nums.map((n) => n ?? 0).join('.');
      const [major = 0, minor, patch] = nums;
      let ok: boolean;
      if (op === '^') {
        const upper =
          major > 0
            ? `${major + 1}.0.0`
            : minor !== undefined && minor > 0
              ? `0.${minor + 1}.0`
              : `0.0.${(patch ?? 0) + 1}`;
        ok = compare(clean, base) >= 0 && compare(clean, upper) < 0;
      } else if (op === '~' || (op === '=' && nums.includes(undefined))) {
        const upper = minor === undefined ? `${major + 1}.0.0` : `${major}.${minor + 1}.0`;
        ok = compare(clean, base) >= 0 && compare(clean, upper) < 0;
      } else {
        const d = compare(clean, base);
        ok = { '>=': d >= 0, '<=': d <= 0, '>': d > 0, '<': d < 0, '=': d === 0 }[op]!;
      }
      if (!ok) return false;
    }
    return true;
  };
  const results = range.split('||').map(one);
  if (results.includes(true)) return true;
  return results.includes(undefined) ? undefined : false;
}

/** Entries of `modules` in game.config.ts, with their source text and line. */
export function configModules(
  ts: Ts,
  source: string,
): { name: string; text: string; line: number }[] {
  const file = ts.createSourceFile('game.config.ts', source, ts.ScriptTarget.Latest, true);
  const object = configObject(ts, file);
  const modules = object && findProperty(ts, object, 'modules');
  if (!modules || !ts.isObjectLiteralExpression(modules.initializer)) return [];
  return modules.initializer.properties.flatMap((p) => {
    const name = propertyName(ts, p);
    if (!name) return [];
    const value = ts.isPropertyAssignment(p) ? p.initializer.getText(file) : name;
    return [{ name, text: value, line: file.getLineAndCharacterOfPosition(p.getStart(file)).line }];
  });
}

function readmeOf(folder: string): string | undefined {
  if (!existsSync(folder)) return undefined;
  const found = readdirSync(folder).find((f) => /^readme(\.md)?$/i.test(f));
  return found ? join(folder, found) : undefined;
}

/** Every module of the game: listed in game.config.ts, installed, or both. */
export function gameModules(ts: Ts, root: string): ModuleEntry[] {
  const manifest = readJson(join(root, 'package.json')) ?? {};
  const deps = { ...manifest.devDependencies, ...manifest.dependencies };
  const installed = Object.keys(deps);
  const config = CONFIG_FILES.map((f) => join(root, f)).find(existsSync);
  const listed = config ? configModules(ts, readFileSync(config, 'utf8')) : [];
  const core = readJson(join(root, 'node_modules', '@blacklight', 'core', 'package.json'))?.version;

  // Installed module packages, by module name (their `blacklight.module`).
  const packages = new Map<string, { name: string; json: PackageJson; folder: string }>();
  for (const dep of installed) {
    const folder = join(root, 'node_modules', ...dep.split('/'));
    const json = readJson(join(folder, 'package.json'));
    const module = json?.blacklight?.module;
    if (json && module) packages.set(module, { name: dep, json, folder });
  }

  // The game's own modules: modules/<name>/<name>.module.ts.
  const modulesDir = join(root, 'modules');
  const local = existsSync(modulesDir)
    ? readdirSync(modulesDir).filter((name) =>
        ['ts', 'js'].some((e) => existsSync(join(modulesDir, name, `${name}.module.${e}`))),
      )
    : [];
  const names = [...new Set([...listed.map((l) => l.name), ...packages.keys(), ...local])];
  return names.map((name) => {
    const entry = listed.find((l) => l.name === name);
    const problems: string[] = [];
    const local = join(root, 'modules', name);
    const localFile = ['ts', 'js'].map((e) => join(local, `${name}.module.${e}`)).find(existsSync);
    let found = packages.get(name);
    if (!found) {
      const dep = candidates(name, installed).find((c) => deps[c] !== undefined);
      if (dep) {
        const folder = join(root, 'node_modules', ...dep.split('/'));
        found = { name: dep, json: readJson(join(folder, 'package.json')) ?? {}, folder };
      }
    }
    const result: ModuleEntry = {
      name,
      source: 'missing',
      enabled: !!entry,
      ...(entry && { configText: entry.text, configLine: entry.line }),
      problems,
      icon: moduleIcon(name, undefined, undefined),
    };
    if (localFile) {
      Object.assign(result, {
        source: 'game',
        folder: local,
        readme: readmeOf(local),
        icon: moduleIcon(name, local, undefined),
      });
    } else if (found) {
      const { json } = found;
      result.package = found.name;
      result.spec = deps[found.name];
      result.source = sourceOf(found.name, result.spec);
      if (json.version) result.version = json.version;
      if (json.description) result.description = json.description;
      if (json.blacklight?.engine) result.engine = json.blacklight.engine;
      if (json.blacklight?.platforms) result.platforms = json.blacklight.platforms;
      if (json.blacklight?.permissions) result.permissions = json.blacklight.permissions;
      result.folder = found.folder;
      result.readme = readmeOf(found.folder);
      result.icon = moduleIcon(name, found.folder, json.blacklight?.icon);
      if (!existsSync(found.folder))
        problems.push(
          `${found.name} is in package.json but not installed: run your package manager's install.`,
        );
      if (result.engine && core) {
        const ok = satisfies(core, result.engine);
        if (ok !== undefined) result.engineOk = ok;
        if (ok === false)
          problems.push(
            `Needs engine ${result.engine}, the game has @blacklight/core ${core}: update the module or the engine (\`blacklight upgrade\`).`,
          );
      }
    } else {
      problems.push(
        `No module "${name}" is installed: \`blacklight add ${name}\`, or create modules/${name}/${name}.module.ts.`,
      );
    }
    if (!entry && result.source !== 'missing')
      problems.push(
        `Installed but not listed under \`modules\` in game.config.ts: it does not run.`,
      );
    return result;
  });
}

/** Command that runs the game's CLI with its package manager (`pnpm exec blacklight add sqlite`). */
export function cliCommand(root: string, args: string[]): string {
  const quote = (a: string) => (/^[\w@./:#=+-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
  const exec = existsSync(join(root, 'pnpm-lock.yaml'))
    ? 'pnpm exec blacklight'
    : existsSync(join(root, 'yarn.lock'))
      ? 'yarn blacklight'
      : existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb'))
        ? 'bunx blacklight'
        : 'npx blacklight';
  return [exec, ...args.map(quote)].join(' ');
}
