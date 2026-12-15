// Copied market content (asset packs and objects): what `blacklight add` copies into a game, how
// it is recorded in package.json, and how `blacklight remove` takes it out again.
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { itemOf, validateManifest, type PackageJson } from '@blacklight/registry';
import semver from 'semver';

/** A copied item, as `package.json` `blacklight.content.<name>` records it. */
export interface ContentRecord {
  /** `assets` or `object`. */
  kind: 'assets' | 'object';
  /** Where it came from: an npm package, `github:owner/name#tag`, or a folder. */
  source: string;
  /** Its version, when known. */
  version?: string;
  /** Folders it created, relative to the game (`assets/forest`, `objects/door`). */
  files: string[];
  /** SHA-256 of every file it copied, by path relative to the game. */
  hashes: Record<string, string>;
}

/** One folder to copy: from the package's `content/` to the game. */
interface CopyPlan {
  from: string;
  /** Relative to the game, forward slashes. */
  to: string;
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/** The copied items of a game, by name (`blacklight.content` of its package.json). */
export function readContent(root: string): Record<string, ContentRecord> {
  const pkg = readJson<PackageJson>(join(root, 'package.json'));
  const blacklight = pkg?.blacklight as { content?: Record<string, ContentRecord> } | undefined;
  return blacklight?.content ?? {};
}

function writeContent(root: string, content: Record<string, ContentRecord>): void {
  const file = join(root, 'package.json');
  const pkg = readJson<PackageJson>(file) ?? {};
  const blacklight = { ...((pkg.blacklight as Record<string, unknown> | undefined) ?? {}) };
  if (Object.keys(content).length > 0) blacklight.content = content;
  else delete blacklight.content;
  if (Object.keys(blacklight).length > 0) pkg.blacklight = blacklight;
  else delete pkg.blacklight;
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
}

/** Every file under the given folders of the game, relative paths with forward slashes. */
function listFiles(root: string, folders: string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    if (statSync(dir).isFile()) {
      out.push(relative(root, dir).replaceAll('\\', '/'));
      return;
    }
    for (const name of readdirSync(dir).sort()) walk(join(dir, name));
  };
  for (const folder of folders) walk(join(root, folder));
  return out;
}

function hashFile(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** Hashes of every file under the folders, for {@link changedFiles}. */
export function hashFiles(root: string, folders: string[]): Record<string, string> {
  return Object.fromEntries(
    listFiles(root, folders).map((file) => [file, hashFile(join(root, file))]),
  );
}

/**
 * Files of a copied item that the developer changed or added since it was installed. A deleted file
 * is not a change: removing the item deletes it anyway.
 */
export function changedFiles(root: string, record: ContentRecord): string[] {
  return listFiles(root, record.files).filter(
    (file) => record.hashes[file] !== hashFile(join(root, file)),
  );
}

/** Where the folders of a package's `content/` go in the game. */
function plan(kind: 'assets' | 'object', name: string, contentDir: string): CopyPlan[] {
  if (kind === 'assets') return [{ from: contentDir, to: `assets/${name}` }];
  const plans: CopyPlan[] = [];
  for (const entry of readdirSync(contentDir).sort()) {
    const from = join(contentDir, entry);
    if (!statSync(from).isDirectory()) continue;
    if (entry === 'behaviors') {
      for (const behavior of readdirSync(from).sort()) {
        if (statSync(join(from, behavior)).isDirectory()) {
          plans.push({ from: join(from, behavior), to: `behaviors/${behavior}` });
        }
      }
    } else {
      plans.push({ from, to: `objects/${entry}` });
    }
  }
  return plans;
}

/** Options of {@link installContent}. */
export interface InstallContentOptions {
  /** Game folder. */
  root: string;
  /** The fetched package's folder (holds `package.json` and `content/`). */
  packageDir: string;
  /** What to record as its source. */
  source: string;
  /** Copy over existing folders, and ignore the engine range. */
  force?: boolean;
  log?: (line: string) => void;
}

/**
 * Copies an asset pack or an object package into a game: `content/` goes to `assets/<name>/` (assets)
 * or its folders to `objects/` and `content/behaviors/*` to `behaviors/` (object), then the copy is
 * recorded in `package.json` `blacklight.content` with the hash of every file.
 *
 * @throws Error for a template or module package, an invalid manifest, a name already added, an
 * existing target folder (without `force`) or an incompatible engine (without `force`).
 */
export function installContent(options: InstallContentOptions): {
  name: string;
  record: ContentRecord;
} {
  const { root } = options;
  const log = options.log ?? (() => {});
  const pkg = readJson<PackageJson>(join(options.packageDir, 'package.json'));
  if (!pkg) throw new Error(`${options.source} has no readable package.json.`);
  const item = itemOf(pkg.blacklight);
  if (!item) {
    throw new Error(
      `${pkg.name ?? options.source} is not a Blacklight market package: its package.json has no "blacklight" manifest.`,
    );
  }
  if (item.kind === 'template') {
    throw new Error(
      `${item.name} is a game template, not something to add to a game: use \`pnpm create blacklight my-game --template ${item.name}\`.`,
    );
  }
  if (item.kind === 'module') {
    throw new Error(`${item.name} is a module: add it with \`blacklight add ${item.name}\`.`);
  }
  const issues = validateManifest(pkg.blacklight);
  if (issues.length > 0) {
    throw new Error(
      `${pkg.name ?? options.source} has an invalid "blacklight" manifest:\n${issues.map((i) => `  - ${i}`).join('\n')}`,
    );
  }
  const { name, kind } = item;
  const content = readContent(root);
  if (content[name]) {
    throw new Error(
      `This game already has "${name}" (${content[name].files.join(', ')}): remove it first with \`blacklight remove ${name}\`.`,
    );
  }
  const engine = (pkg.blacklight as { engine: string }).engine;
  const core = readJson<PackageJson>(
    join(root, 'node_modules', '@blacklight', 'core', 'package.json'),
  );
  if (core?.version && !semver.satisfies(core.version, engine, { includePrerelease: true })) {
    const message = `"${name}" ${pkg.version ?? ''} supports @blacklight/core ${engine}, but this game uses ${core.version}.`;
    if (!options.force) {
      throw new Error(`${message} Upgrade the engine, or pass --force to add it anyway.`);
    }
    log(`${message} Adding it anyway (--force).`);
  }
  const contentDir = join(options.packageDir, 'content');
  if (!existsSync(contentDir) || !statSync(contentDir).isDirectory()) {
    throw new Error(`${pkg.name ?? options.source} has no content/ folder: nothing to copy.`);
  }
  const plans = plan(kind as 'assets' | 'object', name, contentDir);
  if (plans.length === 0) {
    throw new Error(
      `${pkg.name ?? options.source} has no folder in content/: an object package keeps each object in content/<object>/ (and behaviors in content/behaviors/<behavior>/).`,
    );
  }
  const existing = plans.filter((p) => existsSync(join(root, p.to))).map((p) => p.to);
  if (existing.length > 0 && !options.force) {
    throw new Error(
      `${existing.join(', ')} already ${existing.length > 1 ? 'exist' : 'exists'} in the game: rename ${existing.length > 1 ? 'them' : 'it'}, or pass --force to copy over.`,
    );
  }
  for (const { from, to } of plans) cpSync(from, join(root, to), { recursive: true, force: true });
  const files = plans.map((p) => p.to);
  const record: ContentRecord = {
    kind: kind as 'assets' | 'object',
    source: options.source,
    ...(pkg.version ? { version: pkg.version } : {}),
    files,
    hashes: hashFiles(root, files),
  };
  writeContent(root, { ...content, [name]: record });
  log(`Copied ${name}${pkg.version ? ` ${pkg.version}` : ''} (${kind}) into ${files.join(', ')}.`);
  log(
    `Recorded in package.json "blacklight.content"; \`blacklight remove ${name}\` deletes these folders.`,
  );
  return { name, record };
}

/**
 * Deletes the folders of a copied item and its record. Refuses, unless `force`, when the developer
 * changed or added files in them since the install.
 *
 * @returns `false` when the game has no copied item of that name.
 */
export function removeContent(options: {
  root: string;
  name: string;
  force?: boolean;
  log?: (line: string) => void;
}): boolean {
  const content = readContent(options.root);
  const record = content[options.name];
  if (!record) return false;
  const unsafe = record.files.filter(
    (folder) => !/^(assets|objects|behaviors)\/[^\\/]+$/.test(folder) || folder.includes('..'),
  );
  if (unsafe.length > 0) {
    throw new Error(
      `package.json "blacklight.content.${options.name}" lists ${unsafe.join(', ')}, which is not a folder blacklight add creates: delete it yourself and remove the record.`,
    );
  }
  const changed = changedFiles(options.root, record);
  if (changed.length > 0 && !options.force) {
    throw new Error(
      `These files of "${options.name}" changed since it was added:\n${changed.map((f) => `  - ${f}`).join('\n')}\nMove what you want to keep, or pass --force to delete them anyway.`,
    );
  }
  for (const folder of record.files) {
    rmSync(join(options.root, folder), { recursive: true, force: true });
  }
  const rest = { ...content };
  delete rest[options.name];
  writeContent(options.root, rest);
  options.log?.(`Removed ${options.name}: deleted ${record.files.join(', ')}.`);
  return true;
}
