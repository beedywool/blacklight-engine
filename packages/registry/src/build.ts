import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import semver from 'semver';
import {
  GITHUB_TOPIC,
  KINDS,
  KIND_KEYWORDS,
  MODULE_NAME,
  itemNameOf,
  itemOf,
  validatePackage,
  type MarketKind,
  type ModuleManifest,
  type ModulePermission,
  type ModulePlatform,
  type PackageJson,
} from './manifest';

/**
 * How far an item of the market is trusted:
 *
 * - `official`: maintained with the engine.
 * - `verified`: an entry file in the index repository, merged by the maintainer after CI checked it.
 * - `community`: found automatically by its npm keyword or GitHub topic, not reviewed.
 */
export type MarketTier = 'official' | 'verified' | 'community';

/**
 * Where an item is fetched from: an npm package, or a tag of a public GitHub repository.
 *
 * @example
 * ```ts
 * const npm: ItemSource = { type: 'npm', package: 'blacklight-assets-pixel-forest' };
 * const github: ItemSource = { type: 'github', repo: 'me/pixel-forest', ref: 'v1.2.0' };
 * ```
 */
export type ItemSource =
  | {
      /** An npm package. */
      type: 'npm';
      /** Its package name. */
      package: string;
    }
  | {
      /** A public GitHub repository. */
      type: 'github';
      /** `owner/name`. */
      repo: string;
      /** The tag of the listed version (`v1.2.0`). */
      ref: string;
    };

/**
 * One file of the index repository, `entries/<name>.json`: a Verified item on npm (`package`) or in
 * a public GitHub repository (`github`).
 *
 * @example
 * ```json
 * { "name": "chat", "package": "blacklight-module-chat", "repository": "https://github.com/me/chat" }
 * { "name": "pixel-forest", "github": "me/pixel-forest" }
 * ```
 */
export interface IndexEntry {
  /** Item name; equals the file name and the package's `blacklight.<kind>`. */
  name: string;
  /**
   * npm package that holds the item. For a GitHub entry, {@link readEntries} sets it to
   * `github:<owner/name>`; the listed package name is read from the repository.
   */
  package: string;
  /** `owner/name` of the public GitHub repository holding the item, instead of `package`. */
  github?: string;
  /** Source repository URL. */
  repository?: string;
  /** Maintained with the engine. */
  official?: boolean;
}

/** The parts of an npm packument (`GET https://registry.npmjs.org/<package>`) the index reads. */
export interface Packument {
  /** Package name. */
  name: string;
  /** Named versions; the index reads `latest`. */
  'dist-tags'?: {
    /** The version `npm install` picks. */
    latest?: string;
  };
  /** The `package.json` of every published version, by version. */
  versions: Record<string, PackageJson>;
  /**
   * The package's folder, for a packument read from disk ({@link localPackuments}); not part of
   * npm's format. Its icon is copied into the static API instead of linked on a CDN.
   */
  dir?: string;
}

/** Returns the packument of a package, `undefined` when it is not published. */
export type PackumentSource = (packageName: string) => Promise<Packument | undefined>;

/**
 * One item in `v1/index.json` (the list keeps the name `modules` for older clients): a module, an
 * asset pack, an object or a game template, of any tier.
 */
export interface ModuleSummary {
  /** Item name, as in `blacklight add <name>`. */
  name: string;
  /** Package name (npm), or the `name` of the `package.json` of a GitHub repository. */
  package: string;
  /** What the package holds. Absent in indexes built before 1.7: read it as `module`. */
  kind?: MarketKind;
  /** How far it is trusted. Absent in indexes built before 1.7: `official` decides. */
  tier?: MarketTier;
  /** Where it is fetched from. Absent in indexes built before 1.7: npm `package`. */
  source?: ItemSource;
  /**
   * A screenshot (`blacklight.preview`), same rule as `icon`: relative to `v1/index.json`
   * (`previews/<name>.png`, copied there by the build) or absolute (jsDelivr).
   */
  preview?: string;
  /** npm downloads of the last month, for sorting Community items; absent when unknown. */
  downloads?: number;
  /** Latest version with a valid manifest. */
  version: string;
  /** The package's description (empty when it has none). */
  description: string;
  /** The package's keywords. */
  keywords: string[];
  /** Platforms the module runs on (empty for copied kinds, which run as part of the game). */
  platforms: ModulePlatform[];
  /** What the module may do, shown before it is installed (empty for copied kinds). */
  permissions: ModulePermission[];
  /** Semver range of `@blacklight/core` versions the item works with. */
  engine: string;
  /** Other modules it needs. */
  dependencies: string[];
  /** Maintained with the engine (`tier` is `official`); kept for older clients. */
  official: boolean;
  /** Source repository URL, from the package or the index entry. */
  repository?: string;
  /** SPDX license expression of the package. */
  license: string;
  /**
   * The module's icon (`blacklight.icon` of the package): a URL relative to `v1/index.json`
   * (`icons/sqlite.svg`, copied there by the build) or an absolute one (the file inside the npm
   * package on jsDelivr). Resolve it with `new URL(icon, indexUrl)`.
   */
  icon?: string;
  /**
   * URL of the package tarball of `version`, when the module is installed from a release asset
   * instead of npm (the official modules, from the engine's GitHub release).
   */
  tarball?: string;
}

/** What a module declares for one published version. */
export interface VersionManifest {
  /** Semver range of `@blacklight/core` versions this version works with. */
  engine: string;
  /** Platforms it runs on. */
  platforms: ModulePlatform[];
  /** What it may do. */
  permissions: ModulePermission[];
  /** Other modules it needs. */
  dependencies: string[];
  /** URL of this version's package tarball, when it is not installed from npm. */
  tarball?: string;
}

/**
 * Returns the tarball URL of a package version, or `undefined` to install it from npm. See
 * {@link releaseTarballs}.
 */
export type TarballSource = (packageName: string, version: string) => string | undefined;

/**
 * Tarball URLs in a release folder, named as `pnpm pack` names them
 * (`<baseUrl>/blacklight-module-http-1.2.0.tgz`). With `only`, other packages stay on npm.
 *
 * @example
 * ```ts
 * buildIndex('entries', 'public', {
 *   packument: localPackuments(['packages/modules']),
 *   tarball: releaseTarballs('https://github.com/me/engine/releases/download/v1.2.0'),
 * });
 * ```
 */
export function releaseTarballs(
  baseUrl: string,
  only: (packageName: string) => boolean = () => true,
): TarballSource {
  const base = baseUrl.replace(/\/+$/, '');
  return (packageName, version) =>
    only(packageName)
      ? `${base}/${packageName.replace(/^@/, '').replace('/', '-')}-${version}.tgz`
      : undefined;
}

/** `v1/modules/<name>.json`. */
export interface ModuleDetail extends ModuleSummary {
  /** Every published version with a valid manifest. */
  versions: Record<string, VersionManifest>;
}

/** `v1/index.json`. */
export interface RegistryIndex {
  /** ISO date of the build. */
  generatedAt: string;
  /** Every listed item (every kind and tier), sorted by name. */
  modules: ModuleSummary[];
}

/**
 * `blocked.json` at the root of the index repository: packages and repositories never listed, in
 * any tier.
 *
 * @example
 * ```json
 * { "packages": ["blacklight-assets-spam"], "repos": ["someone/spam"] }
 * ```
 */
export interface Blocklist {
  /** npm package names (for a GitHub item, the name in its `package.json`). */
  packages: string[];
  /** GitHub repositories, `owner/name`. */
  repos: string[];
}

/** One package or repository the community build left out, in `v1/rejected.json`. */
export interface RejectedItem {
  /** npm package name, for a package found on npm. */
  package?: string;
  /** `owner/name`, for a repository found on GitHub. */
  repo?: string;
  /** Why it is not listed, as its author can fix it. */
  reason: string;
}

/** `v1/rejected.json`, written by a community build for authors whose package is not listed. */
export interface RejectedReport {
  /** ISO date of the build. */
  generatedAt: string;
  /** Every left-out package or repository. */
  rejected: RejectedItem[];
}

/** One package found by an npm keyword search. */
export interface NpmSearchResult {
  /** Package name. */
  package: string;
  /** npm downloads of the last month, when the search tells. */
  downloads?: number;
}

/** Returns the npm packages carrying `keyword`. See {@link npmSearch}. */
export type NpmSearch = (keyword: string) => Promise<NpmSearchResult[]>;

/** Returns the npm downloads of a package over the last month. See {@link npmDownloads}. */
export type DownloadsSource = (packageName: string) => Promise<number | undefined>;

/** The GitHub calls the index makes. See {@link githubApi}. */
export interface GithubSource {
  /** Public repositories (`owner/name`) carrying the topic. */
  search(topic: string): Promise<string[]>;
  /** Tag names of a repository. */
  tags(repo: string): Promise<string[]>;
  /** `package.json` of a repository at a ref, `undefined` when it has none. */
  packageJson(repo: string, ref: string): Promise<PackageJson | undefined>;
}

/** Options of {@link buildMarket}. */
export interface MarketBuildOptions {
  /** Packuments of npm packages (Verified and Community). @defaultValue {@link npmPackuments}() */
  packument?: PackumentSource;
  /** GitHub access, for GitHub entries and the topic search. @defaultValue {@link githubApi}() */
  github?: GithubSource;
  /** Also list Community items: npm packages by keyword, GitHub repositories by topic. */
  community?: boolean;
  /** npm keyword search, for Community items. @defaultValue {@link npmSearch}() */
  search?: NpmSearch;
  /** npm downloads, for sorting. @defaultValue {@link npmDownloads}() with `community`, else none */
  downloads?: DownloadsSource;
  /** Never-listed items. @defaultValue `blocked.json` next to the entries folder, when it exists */
  blocked?: Blocklist;
  /** Release tarballs of the official modules ({@link releaseTarballs}). */
  tarball?: TarballSource;
  /** Date written as `generatedAt`. @defaultValue now */
  now?: Date;
}

/** What {@link buildMarket} wrote. */
export interface MarketBuild {
  /** `v1/index.json`. */
  index: RegistryIndex;
  /** Community packages and repositories left out (also in `v1/rejected.json`). */
  rejected: RejectedItem[];
}

/**
 * Thrown by {@link buildIndex} when the index repository is invalid. The message lists every
 * problem, one per line, so a pull request to the index shows all of them at once.
 *
 * @example
 * ```ts
 * try {
 *   await buildIndex('entries', 'public');
 * } catch (error) {
 *   if (error instanceof RegistryError) console.error(error.issues.join('\n'));
 *   process.exitCode = 1;
 * }
 * ```
 */
export class RegistryError extends Error {
  constructor(
    /** One readable line per problem, naming the entry file and what is wrong with it. */
    readonly issues: string[],
  ) {
    super(`The registry index is invalid:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'RegistryError';
  }
}

/**
 * Packuments from the npm registry.
 *
 * @example
 * ```ts
 * const packument = npmPackuments();
 * await packument('@blacklight/module-sqlite');
 * ```
 */
export function npmPackuments(
  options: { registry?: string; fetch?: typeof fetch } = {},
): PackumentSource {
  const base = (options.registry ?? 'https://registry.npmjs.org').replace(/\/+$/, '');
  const get = options.fetch ?? fetch;
  return async (packageName) => {
    // Scoped names keep their `@` and encode the slash, as the npm registry expects.
    const response = await get(`${base}/${packageName.replace('/', '%2F')}`, {
      headers: { accept: 'application/json' },
    });
    if (response.status === 404) return undefined;
    if (!response.ok) {
      throw new Error(`npm registry answered HTTP ${response.status} for ${packageName}`);
    }
    return (await response.json()) as Packument;
  };
}

/**
 * Packuments built from local package folders (their `package.json` as the only, latest version).
 * A folder without `package.json` contributes each of its subfolders, so `packages/modules` works.
 * Used to build an index from unpublished packages (tests, previews).
 *
 * @example
 * ```ts
 * buildIndex('index/entries', 'out', { packument: localPackuments(['packages/modules']) });
 * ```
 */
export function localPackuments(dirs: string[]): PackumentSource {
  const byName = new Map<string, Packument>();
  const add = (dir: string) => {
    const file = join(dir, 'package.json');
    if (!existsSync(file)) return false;
    const pkg = JSON.parse(readFileSync(file, 'utf8')) as PackageJson;
    if (typeof pkg.name === 'string' && typeof pkg.version === 'string') {
      byName.set(pkg.name, {
        name: pkg.name,
        'dist-tags': { latest: pkg.version },
        versions: { [pkg.version]: pkg },
        dir,
      });
    }
    return true;
  };
  for (const dir of dirs) {
    if (add(dir) || !existsSync(dir)) continue;
    for (const child of readdirSync(dir)) {
      const path = join(dir, child);
      if (statSync(path).isDirectory()) add(path);
    }
  }
  return async (packageName) => byName.get(packageName);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `owner/name` of a GitHub repository. */
const GITHUB_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/;

const ENTRY_KEYS = ['name', 'package', 'github', 'repository', 'official'];

/**
 * npm keyword search (`/-/v1/search?text=keywords:<kw>`), every page. Results carry the monthly
 * downloads when the registry reports them.
 *
 * @example
 * ```ts
 * const found = await npmSearch()('blacklight-assets');
 * ```
 */
export function npmSearch(
  options: { registry?: string; fetch?: typeof fetch; max?: number } = {},
): NpmSearch {
  const base = (options.registry ?? 'https://registry.npmjs.org').replace(/\/+$/, '');
  const get = options.fetch ?? fetch;
  const max = options.max ?? 5000;
  return async (keyword) => {
    const found: NpmSearchResult[] = [];
    for (let from = 0; from < max; from += 250) {
      const url = `${base}/-/v1/search?text=keywords:${encodeURIComponent(keyword)}&size=250&from=${from}`;
      const response = await get(url, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(`npm search answered HTTP ${response.status} for ${url}`);
      const data = (await response.json()) as {
        objects?: { package?: { name?: string }; downloads?: { monthly?: number } }[];
        total?: number;
      };
      const objects = data.objects ?? [];
      for (const object of objects) {
        const name = object.package?.name;
        if (typeof name !== 'string') continue;
        const monthly = object.downloads?.monthly;
        found.push({
          package: name,
          ...(typeof monthly === 'number' ? { downloads: monthly } : {}),
        });
      }
      if (objects.length < 250 || from + 250 >= (data.total ?? 0)) break;
    }
    return found;
  };
}

/**
 * npm downloads of the last month (`api.npmjs.org/downloads/point/last-month/<pkg>`); `undefined`
 * when npm does not answer.
 *
 * @example
 * ```ts
 * await npmDownloads()('blacklight-assets-pixel-forest'); // 1234
 * ```
 */
export function npmDownloads(
  options: { api?: string; fetch?: typeof fetch } = {},
): DownloadsSource {
  const base = (options.api ?? 'https://api.npmjs.org').replace(/\/+$/, '');
  const get = options.fetch ?? fetch;
  return async (packageName) => {
    try {
      const response = await get(`${base}/downloads/point/last-month/${packageName}`);
      if (!response.ok) return undefined;
      const data = (await response.json()) as { downloads?: unknown };
      return typeof data.downloads === 'number' ? data.downloads : undefined;
    } catch {
      return undefined;
    }
  };
}

/**
 * GitHub access through its REST API (topic search, tags) and raw files (`package.json` at a tag).
 * `token` (default `GITHUB_TOKEN`) raises the rate limit.
 *
 * @example
 * ```ts
 * const github = githubApi({ token: process.env.GITHUB_TOKEN });
 * await github.tags('me/pixel-forest'); // ['v1.2.0', 'v1.1.0']
 * ```
 */
export function githubApi(
  options: { fetch?: typeof fetch; token?: string; api?: string; raw?: string } = {},
): GithubSource {
  const get = options.fetch ?? fetch;
  const api = (options.api ?? 'https://api.github.com').replace(/\/+$/, '');
  const raw = (options.raw ?? 'https://raw.githubusercontent.com').replace(/\/+$/, '');
  const token = options.token ?? process.env.GITHUB_TOKEN;
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'user-agent': 'blacklight-registry',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const json = async <T>(url: string): Promise<T> => {
    const response = await get(url, { headers });
    if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status} for ${url}`);
    return (await response.json()) as T;
  };
  return {
    async search(topic) {
      const repos: string[] = [];
      // The search API returns at most 1000 results: 10 pages of 100.
      for (let page = 1; page <= 10; page++) {
        const data = await json<{
          items?: { full_name?: string; archived?: boolean; private?: boolean }[];
          total_count?: number;
        }>(
          `${api}/search/repositories?q=${encodeURIComponent(`topic:${topic}`)}&per_page=100&page=${page}`,
        );
        const items = data.items ?? [];
        for (const item of items) {
          if (typeof item.full_name === 'string' && !item.archived && !item.private) {
            repos.push(item.full_name);
          }
        }
        if (items.length < 100 || page * 100 >= (data.total_count ?? 0)) break;
      }
      return repos;
    },
    async tags(repo) {
      const data = await json<{ name?: string }[]>(`${api}/repos/${repo}/tags?per_page=100`);
      return data.map((tag) => tag.name).filter((name): name is string => typeof name === 'string');
    },
    async packageJson(repo, ref) {
      const response = await get(`${raw}/${repo}/${encodeURIComponent(ref)}/package.json`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (response.status === 404) return undefined;
      if (!response.ok) {
        throw new Error(`GitHub answered HTTP ${response.status} for ${repo}@${ref}/package.json`);
      }
      return (await response.json()) as PackageJson;
    },
  };
}

/**
 * The latest release tag of a repository: the highest semver tag (`v1.2.0` or `1.2.0`), pre-releases
 * left out; `undefined` when it has none.
 *
 * @example
 * ```ts
 * latestSemverTag(['v1.0.0', 'v1.10.0', 'v2.0.0-beta.1', 'nightly']); // 'v1.10.0'
 * ```
 */
export function latestSemverTag(tags: string[]): string | undefined {
  return tags
    .filter((tag) => semver.valid(tag) !== null && semver.prerelease(tag) === null)
    .sort((a, b) => semver.rcompare(semver.valid(a)!, semver.valid(b)!))[0];
}

/**
 * Reads `blocked.json` (`{ "packages": [...], "repos": [...] }`). A missing file is an empty list.
 *
 * @throws {@link RegistryError} when the file is not in that shape.
 *
 * @example
 * ```ts
 * const blocked = readBlocklist('blocked.json');
 * ```
 */
export function readBlocklist(file: string): Blocklist {
  if (!existsSync(file)) return { packages: [], repos: [] };
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new RegistryError([`blocked.json is not valid JSON: ${(error as Error).message}`]);
  }
  const strings = (value: unknown) =>
    Array.isArray(value) && value.every((item) => typeof item === 'string');
  if (
    !isRecord(data) ||
    (data.packages !== undefined && !strings(data.packages)) ||
    (data.repos !== undefined && !strings(data.repos))
  ) {
    throw new RegistryError([
      'blocked.json must be { "packages": ["<npm name>", ...], "repos": ["<owner/name>", ...] }',
    ]);
  }
  return {
    packages: (data.packages as string[] | undefined) ?? [],
    repos: ((data.repos as string[] | undefined) ?? []).map((repo) => repo.toLowerCase()),
  };
}

/**
 * Reads `entries/*.json` and checks their shape, without contacting npm or GitHub. Entries that
 * cannot be used are left out and reported in `issues`; {@link validateIndex} adds the package
 * checks.
 *
 * @example
 * ```ts
 * const { entries, issues } = readEntries('entries');
 * for (const issue of issues) console.error(issue);
 * ```
 */
export function readEntries(entriesDir: string): {
  /** The usable entries. */
  entries: IndexEntry[];
  /** One readable line per problem. */
  issues: string[];
} {
  const issues: string[] = [];
  const entries: IndexEntry[] = [];
  if (!existsSync(entriesDir)) {
    return {
      entries,
      issues: [
        `${entriesDir} does not exist: the index repository keeps one entries/<name>.json per item`,
      ],
    };
  }
  for (const file of readdirSync(entriesDir).sort()) {
    if (!file.endsWith('.json')) continue;
    const where = `entries/${file}`;
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(join(entriesDir, file), 'utf8'));
    } catch (error) {
      issues.push(`${where} is not valid JSON: ${(error as Error).message}`);
      continue;
    }
    if (!isRecord(data)) {
      issues.push(`${where} must contain an object: { "name": "...", "package": "..." }`);
      continue;
    }
    const before = issues.length;
    const name = basename(file, '.json');
    if (data.name !== name) {
      issues.push(`${where}: \`name\` must equal the file name ("${name}")`);
    }
    if (!MODULE_NAME.test(name)) {
      issues.push(`${where}: item names use lowercase letters, digits and dashes`);
    }
    if (data.github !== undefined) {
      if (data.package !== undefined) {
        issues.push(`${where}: give \`package\` (npm) or \`github\` (a repository), not both`);
      } else if (typeof data.github !== 'string' || !GITHUB_REPO.test(data.github)) {
        issues.push(`${where}: \`github\` must be "owner/name" of a public GitHub repository`);
      }
    } else if (typeof data.package !== 'string' || itemNameOf(data.package)?.name !== name) {
      issues.push(
        `${where}: \`package\` must be "blacklight-<kind>-${name}" or "@scope/blacklight-<kind>-${name}" (kind: ${KINDS.join(', ')}), or give \`github\`: "owner/name" instead`,
      );
    }
    if (
      data.repository !== undefined &&
      (typeof data.repository !== 'string' || !/^https?:\/\//.test(data.repository))
    ) {
      issues.push(`${where}: \`repository\` must be an http(s) URL`);
    }
    if (data.official !== undefined && typeof data.official !== 'boolean') {
      issues.push(`${where}: \`official\` must be true or false`);
    }
    for (const key of Object.keys(data)) {
      if (!ENTRY_KEYS.includes(key)) {
        issues.push(`${where}: unknown field \`${key}\` (known: ${ENTRY_KEYS.join(', ')})`);
      }
    }
    if (issues.length > before) continue;
    const entry = data as unknown as IndexEntry;
    entries.push(entry.github ? { ...entry, package: `github:${entry.github}` } : entry);
  }
  return { entries, issues };
}

/** A package about to be listed, wherever it was found. */
interface Candidate {
  tier: MarketTier;
  source: ItemSource;
  /** npm name, or the `name` of the repository's `package.json`. */
  packageName: string;
  versions: Record<string, PackageJson>;
  latest: string;
  /** Local folder: icon and preview are copied from it. */
  dir?: string;
  /** Repository URL from the index entry, preferred to the package's. */
  repository?: string;
  /** Item name the index entry expects. */
  expectedName?: string;
  downloads?: number;
}

interface Loaded {
  detail: ModuleDetail;
  /** Files to copy next to the index, by their path relative to `v1/`. */
  files: Record<string, string>;
}

function repositoryOf(pkg: PackageJson, candidate: Candidate): string | undefined {
  if (candidate.repository) return candidate.repository;
  if (candidate.source.type === 'github') return `https://github.com/${candidate.source.repo}`;
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  return repo?.replace(/^git\+/, '').replace(/\.git$/, '');
}

/**
 * Where an image of the latest version is: copied from a local folder, or on jsDelivr (npm or
 * GitHub).
 */
function mediaOf(
  candidate: Candidate,
  name: string,
  path: string | undefined,
  folder: 'icons' | 'previews',
  files: Record<string, string>,
): string | undefined {
  if (!path) return undefined;
  const clean = path.replace(/^\.\//, '');
  if (candidate.dir) {
    const file = join(candidate.dir, clean);
    if (!existsSync(file)) return undefined;
    const target = `${folder}/${name}${extname(clean).toLowerCase()}`;
    files[target] = file;
    return target;
  }
  if (candidate.source.type === 'github') {
    return `https://cdn.jsdelivr.net/gh/${candidate.source.repo}@${candidate.source.ref}/${clean}`;
  }
  return `https://cdn.jsdelivr.net/npm/${candidate.packageName}@${candidate.latest}/${clean}`;
}

/** Turns a candidate into an index item, or the problems that keep it out. */
function describeCandidate(
  candidate: Candidate,
  tarball: TarballSource,
): { loaded: Loaded } | { problems: string[] } {
  const where = `${candidate.packageName}@${candidate.latest}`;
  const pkg = candidate.versions[candidate.latest]!;
  const problems = validatePackage(pkg);
  if (problems.length > 0) return { problems: problems.map((problem) => `${where}: ${problem}`) };
  const item = itemOf(pkg.blacklight)!;
  if (candidate.expectedName !== undefined && item.name !== candidate.expectedName) {
    return {
      problems: [
        `${where} declares the ${item.kind} "${item.name}", not "${candidate.expectedName}"`,
      ],
    };
  }
  const official = candidate.tier === 'official';
  const isModule = item.kind === 'module';
  const url = (version: string) =>
    candidate.source.type === 'npm' ? tarball(candidate.packageName, version) : undefined;
  const versions: Record<string, VersionManifest> = {};
  for (const [version, versionPkg] of Object.entries(candidate.versions)) {
    if (validatePackage(versionPkg).length > 0) continue;
    const other = itemOf(versionPkg.blacklight);
    if (other?.kind !== item.kind || other.name !== item.name) continue;
    const manifest = versionPkg.blacklight as Partial<ModuleManifest> & { engine: string };
    const link = url(version);
    versions[version] = {
      engine: manifest.engine,
      platforms: isModule ? manifest.platforms! : [],
      permissions: isModule ? manifest.permissions! : [],
      dependencies: isModule ? (manifest.dependencies ?? []) : [],
      ...(link ? { tarball: link } : {}),
    };
  }
  const manifest = pkg.blacklight as Partial<ModuleManifest> & {
    engine: string;
    icon?: string;
    preview?: string;
  };
  const files: Record<string, string> = {};
  const icon = mediaOf(candidate, item.name, manifest.icon, 'icons', files);
  const preview = mediaOf(candidate, item.name, manifest.preview, 'previews', files);
  const repository = repositoryOf(pkg, candidate);
  const link = url(candidate.latest);
  return {
    loaded: {
      files,
      detail: {
        name: item.name,
        package: candidate.packageName,
        version: candidate.latest,
        description: pkg.description ?? '',
        keywords: Array.isArray(pkg.keywords) ? pkg.keywords : [],
        platforms: isModule ? manifest.platforms! : [],
        permissions: isModule ? manifest.permissions! : [],
        engine: manifest.engine,
        dependencies: isModule ? (manifest.dependencies ?? []) : [],
        kind: item.kind,
        tier: candidate.tier,
        source: candidate.source,
        official,
        ...(repository ? { repository } : {}),
        license: pkg.license ?? '',
        ...(icon ? { icon } : {}),
        ...(preview ? { preview } : {}),
        ...(candidate.downloads !== undefined ? { downloads: candidate.downloads } : {}),
        ...(link ? { tarball: link } : {}),
        versions,
      },
    },
  };
}

/** The candidate of an npm package, from its packument; a string says why there is none. */
function npmCandidate(
  doc: Packument,
  tier: MarketTier,
  extra: Partial<Candidate> = {},
): Candidate | string {
  const tagged = doc['dist-tags']?.latest;
  const latest =
    tagged && doc.versions?.[tagged]
      ? tagged
      : semver.rsort(Object.keys(doc.versions ?? {}).filter((v) => semver.valid(v)))[0];
  if (!latest) return `${doc.name} has no published version`;
  return {
    tier,
    source: { type: 'npm', package: doc.name },
    packageName: doc.name,
    versions: doc.versions,
    latest,
    ...(doc.dir ? { dir: doc.dir } : {}),
    ...extra,
  };
}

/** The candidate of a GitHub repository at its latest semver tag; a string says why there is none. */
async function githubCandidate(
  github: GithubSource,
  repo: string,
  tier: MarketTier,
  extra: Partial<Candidate> = {},
): Promise<Candidate | string> {
  const tag = latestSemverTag(await github.tags(repo));
  if (!tag) return `${repo} has no release tag such as v1.0.0: tag a version and push the tag`;
  const pkg = await github.packageJson(repo, tag);
  if (!pkg) return `${repo} has no package.json at the tag ${tag}`;
  const version = semver.valid(tag)!;
  return {
    tier,
    source: { type: 'github', repo, ref: tag },
    packageName: typeof pkg.name === 'string' ? pkg.name : repo,
    versions: { [version]: { ...pkg, version } },
    latest: version,
    ...extra,
  };
}

interface LoadOptions {
  packument: PackumentSource;
  github: () => GithubSource;
  tarball: TarballSource;
  blocked: Blocklist;
  community: boolean;
  search: () => NpmSearch;
  downloads?: DownloadsSource;
}

function isBlocked(blocked: Blocklist, packageName: string, repo?: string): boolean {
  return (
    blocked.packages.includes(packageName) || (!!repo && blocked.repos.includes(repo.toLowerCase()))
  );
}

async function loadVerified(
  entriesDir: string,
  options: LoadOptions,
): Promise<{ loaded: Loaded[]; issues: string[]; entries: IndexEntry[] }> {
  const { entries, issues } = readEntries(entriesDir);
  const loaded: Loaded[] = [];
  const packages = new Map<string, string>();
  for (const entry of entries) {
    const where = `entries/${entry.name}.json`;
    if (isBlocked(options.blocked, entry.package, entry.github)) continue;
    const other = packages.get(entry.package);
    if (other) {
      issues.push(
        `${where}: the package ${entry.package} is already listed by entries/${other}.json`,
      );
      continue;
    }
    packages.set(entry.package, entry.name);
    const tier: MarketTier = entry.official === true ? 'official' : 'verified';
    const extra: Partial<Candidate> = {
      expectedName: entry.name,
      ...(entry.repository ? { repository: entry.repository } : {}),
    };
    let candidate: Candidate | string;
    try {
      if (entry.github) {
        candidate = await githubCandidate(options.github(), entry.github, tier, extra);
      } else {
        const doc = await options.packument(entry.package);
        if (!doc) {
          issues.push(
            `${where}: ${entry.package} is not published on npm; publish it before adding the entry`,
          );
          continue;
        }
        candidate = npmCandidate(doc, tier, extra);
      }
    } catch (error) {
      issues.push(`${where}: could not read ${entry.package} (${(error as Error).message})`);
      continue;
    }
    if (typeof candidate === 'string') {
      issues.push(`${where}: ${candidate}`);
      continue;
    }
    if (entry.github && isBlocked(options.blocked, candidate.packageName)) continue;
    if (candidate.source.type === 'npm' && options.downloads) {
      const downloads = await options.downloads(candidate.packageName);
      if (downloads !== undefined) candidate.downloads = downloads;
    }
    const described = describeCandidate(candidate, options.tarball);
    if ('problems' in described) {
      issues.push(...described.problems.map((problem) => `${where}: ${problem}`));
      continue;
    }
    loaded.push(described.loaded);
  }
  const names = new Set([...loaded.map((l) => l.detail.name), ...entries.map((e) => e.name)]);
  for (const { detail } of loaded) {
    for (const dependency of detail.dependencies) {
      if (!names.has(dependency)) {
        issues.push(
          `entries/${detail.name}.json: depends on the module "${dependency}", which has no entry in the index; add it first`,
        );
      }
    }
  }
  return { loaded, issues, entries };
}

/** Community items: npm packages by keyword and GitHub repositories by topic, checked like entries. */
async function loadCommunity(
  verified: Loaded[],
  entries: IndexEntry[],
  options: LoadOptions,
): Promise<{ loaded: Loaded[]; rejected: RejectedItem[] }> {
  const rejected: RejectedItem[] = [];
  const found: Loaded[] = [];
  const listedPackages = new Set([
    ...verified.map((l) => l.detail.package),
    ...entries.map((e) => e.package),
  ]);
  const listedRepos = new Set(entries.filter((e) => e.github).map((e) => e.github!.toLowerCase()));

  const search = options.search();
  const npm = new Map<string, number | undefined>();
  for (const kind of KINDS) {
    const keyword = KIND_KEYWORDS[kind];
    try {
      for (const result of await search(keyword)) {
        if (!npm.has(result.package)) npm.set(result.package, result.downloads);
      }
    } catch (error) {
      rejected.push({
        reason: `npm search for keywords:${keyword} failed: ${(error as Error).message}`,
      });
    }
  }
  for (const [name, searchDownloads] of [...npm].sort(([a], [b]) => a.localeCompare(b))) {
    if (listedPackages.has(name) || isBlocked(options.blocked, name)) continue;
    let doc: Packument | undefined;
    try {
      doc = await options.packument(name);
    } catch (error) {
      rejected.push({
        package: name,
        reason: `could not read the packument: ${(error as Error).message}`,
      });
      continue;
    }
    if (!doc) continue;
    const downloads = searchDownloads ?? (await options.downloads?.(name));
    const candidate = npmCandidate(doc, 'community', downloads !== undefined ? { downloads } : {});
    if (typeof candidate === 'string') {
      rejected.push({ package: name, reason: candidate });
      continue;
    }
    const described = describeCandidate(candidate, () => undefined);
    if ('problems' in described)
      rejected.push({ package: name, reason: described.problems.join('; ') });
    else found.push(described.loaded);
  }

  let repos: string[] = [];
  try {
    repos = await options.github().search(GITHUB_TOPIC);
  } catch (error) {
    rejected.push({
      reason: `GitHub search for topic:${GITHUB_TOPIC} failed: ${(error as Error).message}`,
    });
  }
  for (const repo of [...new Set(repos)].sort()) {
    if (listedRepos.has(repo.toLowerCase()) || isBlocked(options.blocked, '', repo)) continue;
    let candidate: Candidate | string;
    try {
      candidate = await githubCandidate(options.github(), repo, 'community');
    } catch (error) {
      rejected.push({ repo, reason: (error as Error).message });
      continue;
    }
    if (typeof candidate === 'string') {
      rejected.push({ repo, reason: candidate });
      continue;
    }
    if (
      listedPackages.has(candidate.packageName) ||
      isBlocked(options.blocked, candidate.packageName)
    ) {
      continue;
    }
    const described = describeCandidate(candidate, () => undefined);
    if ('problems' in described) rejected.push({ repo, reason: described.problems.join('; ') });
    else found.push(described.loaded);
  }

  // Names are unique across tiers: a listed name wins, then the most downloaded community item.
  const names = new Set(verified.map((l) => l.detail.name));
  const kept: Loaded[] = [];
  const order = [...found].sort(
    (a, b) =>
      (b.detail.downloads ?? -1) - (a.detail.downloads ?? -1) ||
      a.detail.package.localeCompare(b.detail.package),
  );
  for (const item of order) {
    if (names.has(item.detail.name)) {
      rejected.push({
        ...where(item.detail),
        reason: `the name "${item.detail.name}" is already listed; rename the ${item.detail.kind} (package name and \`blacklight.${item.detail.kind}\`)`,
      });
      continue;
    }
    names.add(item.detail.name);
    kept.push(item);
  }
  const listed: Loaded[] = [];
  for (const item of kept) {
    const missing = item.detail.dependencies.filter((dependency) => !names.has(dependency));
    if (missing.length > 0) {
      rejected.push({
        ...where(item.detail),
        reason: `depends on ${missing.map((m) => `"${m}"`).join(', ')}, which the index does not list`,
      });
      continue;
    }
    listed.push(item);
  }
  return { loaded: listed, rejected };
}

function where(detail: ModuleDetail): Pick<RejectedItem, 'package' | 'repo'> {
  return detail.source?.type === 'github'
    ? { repo: detail.source.repo }
    : { package: detail.package };
}

function loadOptions(entriesDir: string, options: MarketBuildOptions): LoadOptions {
  let github: GithubSource | undefined = options.github;
  let search: NpmSearch | undefined = options.search;
  return {
    packument: options.packument ?? npmPackuments(),
    github: () => (github ??= githubApi()),
    search: () => (search ??= npmSearch()),
    tarball: options.tarball ?? (() => undefined),
    blocked: options.blocked ?? readBlocklist(join(dirname(entriesDir), 'blocked.json')),
    community: options.community === true,
    downloads: options.downloads ?? (options.community ? npmDownloads() : undefined),
  };
}

/**
 * Checks an index repository: entry files, packages published on npm (or GitHub repositories with a
 * release tag) with a valid manifest, no duplicates, dependencies listed. Returns every problem
 * (empty when valid). CI runs it on each pull request.
 *
 * @example
 * ```ts
 * const issues = await validateIndex('entries', { packument: npmPackuments() });
 * ```
 */
export async function validateIndex(
  entriesDir: string,
  options: { packument?: PackumentSource } = {},
): Promise<string[]> {
  return (await loadVerified(entriesDir, loadOptions(entriesDir, options))).issues;
}

function summary(detail: ModuleDetail): ModuleSummary {
  const rest: Partial<ModuleDetail> = { ...detail };
  delete rest.versions;
  return rest as ModuleSummary;
}

function writeIndex(outDir: string, loaded: Loaded[], now: Date | undefined): RegistryIndex {
  const details = loaded.map((l) => l.detail).sort((a, b) => a.name.localeCompare(b.name));
  const index: RegistryIndex = {
    generatedAt: (now ?? new Date()).toISOString(),
    modules: details.map(summary),
  };
  mkdirSync(join(outDir, 'v1', 'modules'), { recursive: true });
  writeFileSync(join(outDir, 'v1', 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
  for (const detail of details) {
    writeFileSync(
      join(outDir, 'v1', 'modules', `${detail.name}.json`),
      `${JSON.stringify(detail, null, 2)}\n`,
    );
  }
  for (const { files } of loaded) {
    for (const [target, file] of Object.entries(files)) {
      mkdirSync(dirname(join(outDir, 'v1', target)), { recursive: true });
      copyFileSync(file, join(outDir, 'v1', target));
    }
  }
  return index;
}

/**
 * Validates the index repository and writes the static API into `outDir`: `v1/index.json` (every
 * item, sorted by name) and `v1/modules/<name>.json` (one item with all its versions), with icons
 * and previews of local packages in `v1/icons/` and `v1/previews/`. The files can be served by any
 * static host; packages stay on npm or GitHub, or on release assets with `tarball`
 * ({@link releaseTarballs}). Lists the Verified tier only; {@link buildMarket} adds Community items.
 *
 * @throws {@link RegistryError} listing every problem when the index is invalid.
 *
 * @example
 * ```ts
 * await buildIndex('entries', 'public', { packument: npmPackuments() });
 * ```
 */
export async function buildIndex(
  entriesDir: string,
  outDir: string,
  options: { packument?: PackumentSource; now?: Date; tarball?: TarballSource } = {},
): Promise<RegistryIndex> {
  return (await buildMarket(entriesDir, outDir, options)).index;
}

/**
 * {@link buildIndex} with every option of the market: GitHub access, a blocklist and, with
 * `community`, the Community tier (npm packages by keyword, GitHub repositories with the
 * `blacklight-plugin` topic). Invalid Community packages are left out silently and reported in
 * `v1/rejected.json` for their authors; a name already listed keeps its listed item.
 *
 * @throws {@link RegistryError} listing every problem of the Verified entries.
 *
 * @example
 * ```ts
 * const { index, rejected } = await buildMarket('index/entries', 'public', { community: true });
 * ```
 */
export async function buildMarket(
  entriesDir: string,
  outDir: string,
  options: MarketBuildOptions = {},
): Promise<MarketBuild> {
  const load = loadOptions(entriesDir, options);
  const { loaded, issues, entries } = await loadVerified(entriesDir, load);
  if (issues.length > 0) throw new RegistryError(issues);
  let rejected: RejectedItem[] = [];
  let all = loaded;
  if (load.community) {
    const community = await loadCommunity(loaded, entries, load);
    all = [...loaded, ...community.loaded];
    rejected = community.rejected;
  }
  const index = writeIndex(outDir, all, options.now);
  if (load.community) {
    const report: RejectedReport = { generatedAt: index.generatedAt, rejected };
    writeFileSync(join(outDir, 'v1', 'rejected.json'), `${JSON.stringify(report, null, 2)}\n`);
  }
  return { index, rejected };
}
