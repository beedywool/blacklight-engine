import semver from 'semver';

/** Platforms a module can run on. */
export const PLATFORMS = ['web', 'desktop', 'android', 'ios'] as const;
/** A platform a module can run on. */
export type ModulePlatform = (typeof PLATFORMS)[number];

/**
 * What a module may do, shown to the developer before `blacklight add` installs it:
 *
 * - `network`: talks to servers.
 * - `storage`: writes files on the device.
 * - `native`: has a native part (Node code in the Electron main process, a Capacitor plugin).
 * - `accounts`: handles sign-in tokens.
 * - `telemetry`: sends usage or crash data.
 */
export const PERMISSIONS = ['network', 'storage', 'native', 'accounts', 'telemetry'] as const;
/** A permission a module declares. */
export type ModulePermission = (typeof PERMISSIONS)[number];

/** Licenses accepted in the index (MIT-compatible, SPEC §9). */
export const ALLOWED_LICENSES = [
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'Zlib',
  '0BSD',
  'CC0-1.0',
] as const;

/**
 * Licenses accepted for `assets` packs only, on top of {@link ALLOWED_LICENSES}: the pack credits
 * its authors in `content/CREDITS.md`, which the game keeps.
 */
export const ASSET_LICENSES = ['CC-BY-4.0'] as const;

/** Module names: lowercase letters, digits and dashes, starting with a letter. */
export const MODULE_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * What a market package holds, named by the key of its `blacklight` manifest:
 *
 * - `module`: code installed as a dependency and listed in `game.config.ts`.
 * - `assets`: files copied into the game's `assets/<name>/`.
 * - `object`: object (and behavior) folders copied into the game's `objects/` and `behaviors/`.
 * - `template`: a starting point for a new game (`create-blacklight --template <name>`).
 */
export const KINDS = ['module', 'assets', 'object', 'template'] as const;
/** A kind of market package, see {@link KINDS}. */
export type MarketKind = (typeof KINDS)[number];

/**
 * npm keyword each kind carries; the community index finds packages by it.
 *
 * @example
 * ```ts
 * KIND_KEYWORDS.assets; // 'blacklight-assets'
 * ```
 */
export const KIND_KEYWORDS: Readonly<Record<MarketKind, string>> = {
  module: 'blacklight-module',
  assets: 'blacklight-assets',
  object: 'blacklight-object',
  template: 'blacklight-template',
};

/** Kind and name of a market item, from its package name or its manifest. */
export interface MarketItemName {
  /** What the package holds. */
  kind: MarketKind;
  /** Item name, as in `blacklight add <name>`. */
  name: string;
}

/** GitHub topic of a repository the community index lists. */
export const GITHUB_TOPIC = 'blacklight-plugin';

/**
 * The `blacklight` field of a module's `package.json`.
 *
 * @example
 * ```json
 * "blacklight": {
 *   "module": "sqlite",
 *   "engine": "^1.0.0",
 *   "platforms": ["web", "desktop", "android", "ios"],
 *   "permissions": ["storage", "native"]
 * }
 * ```
 */
export interface ModuleManifest {
  /** Module name: the key in `game.config.ts` `modules` and in `game.modules`. */
  module: string;
  /** Semver range of `@blacklight/core` versions the module works with. */
  engine: string;
  /** Platforms the module runs on; `blacklight add` warns when the game targets others. */
  platforms: ModulePlatform[];
  /** What the module may do (network, storage, native code…), shown before it is installed. */
  permissions: ModulePermission[];
  /** Other modules this one needs; `blacklight add` installs them too. */
  dependencies?: string[];
  /** Path of its icon image inside the package (`icon.svg`), shown by the VS Code extension. */
  icon?: string;
  /** Path of a screenshot inside the package (png, jpg or webp), shown by the hub. */
  preview?: string;
}

/**
 * The `blacklight` field of a package of copied content: an asset pack, an object or a game
 * template. Exactly one of `assets`, `object` or `template` names it.
 *
 * @example
 * ```json
 * "blacklight": { "assets": "mii-pack", "engine": "^1.0.0", "preview": "preview.png" }
 * ```
 */
export interface ContentManifest {
  /** Name of an asset pack: copied from `content/` into the game's `assets/<name>/`. */
  assets?: string;
  /** Name of an object package: the folders of `content/` go to `objects/` (and `behaviors/`). */
  object?: string;
  /** Name of a game template: `content/` is the new game. */
  template?: string;
  /** Semver range of `@blacklight/core` versions the content works with. */
  engine: string;
  /** Path of its icon image inside the package (`icon.svg`). */
  icon?: string;
  /** Path of a screenshot inside the package (png, jpg or webp), shown by the hub. */
  preview?: string;
}

/** The fields of a `package.json` the registry reads. */
export interface PackageJson {
  /** npm package name. */
  name?: string;
  /** Package version (semver). */
  version?: string;
  /** One-line description, shown by `blacklight search`. */
  description?: string;
  /** SPDX license expression; it must be MIT-compatible (see {@link isLicenseAllowed}). */
  license?: string;
  /** Search keywords. */
  keywords?: string[];
  /** Project homepage URL. */
  homepage?: string;
  /** Source repository, as a URL or npm's `{ type, url }` object. */
  repository?:
    | string
    | {
        /** Version control system, usually `git`. */
        type?: string;
        /** Repository URL. */
        url?: string;
      };
  /** A private package cannot be listed in the registry. */
  private?: boolean;
  /** The module manifest ({@link ModuleManifest}), checked by {@link validatePackage}. */
  blacklight?: unknown;
  [key: string]: unknown;
}

const MANIFEST_KEYS = [
  'module',
  'engine',
  'platforms',
  'permissions',
  'dependencies',
  'icon',
  'preview',
];
const CONTENT_KEYS = ['engine', 'icon', 'preview'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Edit distance, for "did you mean" hints. */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length]!;
}

/**
 * Names among `candidates` close to `name` (typos, substrings), best first.
 *
 * @example
 * ```ts
 * suggestNames('sqlit', ['sqlite', 'http']); // ['sqlite']
 * ```
 */
export function suggestNames(name: string, candidates: Iterable<string>, max = 3): string[] {
  const target = name.toLowerCase();
  const limit = Math.max(1, Math.floor(target.length / 3));
  return [...candidates]
    .map((candidate) => ({ candidate, score: distance(target, candidate.toLowerCase()) }))
    .filter(({ candidate, score }) => score <= limit || candidate.includes(target))
    .sort((a, b) => a.score - b.score)
    .slice(0, max)
    .map(({ candidate }) => candidate);
}

function hint(name: string, candidates: readonly string[]): string {
  const close = suggestNames(name, candidates, 1);
  return close.length > 0 ? ` Did you mean "${close[0]}"?` : '';
}

/**
 * Module name a package name carries: `blacklight-module-<name>`, `@scope/blacklight-module-<name>`
 * or the official `@blacklight/module-<name>`; `undefined` for other names.
 *
 * @example
 * ```ts
 * moduleNameOf('@blacklight/module-sqlite'); // 'sqlite'
 * moduleNameOf('blacklight-module-chat'); // 'chat'
 * moduleNameOf('lodash'); // undefined
 * ```
 */
export function moduleNameOf(packageName: string): string | undefined {
  const match =
    /^@blacklight\/module-([a-z][a-z0-9-]*)$/.exec(packageName) ??
    /^(?:@[a-z0-9][a-z0-9._-]*\/)?blacklight-module-([a-z][a-z0-9-]*)$/.exec(packageName);
  return match?.[1];
}

/**
 * Kind and item name a package name carries: `blacklight-<kind>-<name>` (optionally scoped) or the
 * official `@blacklight/module-<name>`; `undefined` for other names.
 *
 * @example
 * ```ts
 * itemNameOf('blacklight-assets-mii-pack'); // { kind: 'assets', name: 'mii-pack' }
 * itemNameOf('@me/blacklight-template-shmup'); // { kind: 'template', name: 'shmup' }
 * itemNameOf('lodash'); // undefined
 * ```
 */
export function itemNameOf(packageName: string): MarketItemName | undefined {
  const module = moduleNameOf(packageName);
  if (module) return { kind: 'module', name: module };
  const match =
    /^(?:@[a-z0-9][a-z0-9._-]*\/)?blacklight-(assets|object|template)-([a-z][a-z0-9-]*)$/.exec(
      packageName,
    );
  return match ? { kind: match[1] as MarketKind, name: match[2]! } : undefined;
}

/**
 * Kind and name a `blacklight` manifest declares (the first kind key it has, in {@link KINDS}
 * order); `undefined` when it declares none.
 *
 * @example
 * ```ts
 * itemOf({ assets: 'mii-pack', engine: '^1.0.0' }); // { kind: 'assets', name: 'mii-pack' }
 * ```
 */
export function itemOf(manifest: unknown): MarketItemName | undefined {
  if (!isRecord(manifest)) return undefined;
  const kind = KINDS.find((k) => manifest[k] !== undefined);
  if (!kind) return undefined;
  const name = manifest[kind];
  return { kind, name: typeof name === 'string' ? name : '' };
}

/**
 * `true` when an SPDX license expression is MIT-compatible: every part of an `AND` and at least
 * one side of an `OR` is in {@link ALLOWED_LICENSES}.
 *
 * @example
 * ```ts
 * isLicenseAllowed('(MIT OR GPL-3.0)'); // true
 * isLicenseAllowed('GPL-3.0'); // false
 * ```
 */
export function isLicenseAllowed(expression: string): boolean {
  return isLicenseAllowedFor(expression, 'module');
}

/**
 * {@link isLicenseAllowed} for a kind of package: an `assets` pack may also use
 * {@link ASSET_LICENSES} (CC-BY-4.0, credited in its `content/CREDITS.md`).
 *
 * @example
 * ```ts
 * isLicenseAllowedFor('CC-BY-4.0', 'assets'); // true
 * isLicenseAllowedFor('CC-BY-4.0', 'object'); // false
 * ```
 */
export function isLicenseAllowedFor(expression: string, kind: MarketKind): boolean {
  const clean = expression.replace(/[()]/g, ' ').trim();
  if (!clean) return false;
  const allowed: readonly string[] =
    kind === 'assets' ? [...ALLOWED_LICENSES, ...ASSET_LICENSES] : ALLOWED_LICENSES;
  return clean
    .split(/\s+OR\s+/)
    .some((alternative) =>
      alternative.split(/\s+AND\s+/).every((id) => allowed.includes(id.trim())),
    );
}

function checkList<T extends string>(
  value: unknown,
  field: string,
  known: readonly T[],
  issues: string[],
  { required }: { required: boolean },
): void {
  if (value === undefined && !required) return;
  if (!Array.isArray(value) || (required && value.length === 0)) {
    issues.push(
      `\`blacklight.${field}\` must be a ${required ? 'non-empty ' : ''}list of: ${known.join(', ')}`,
    );
    return;
  }
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string' || !(known as readonly string[]).includes(item)) {
      issues.push(
        `\`blacklight.${field}\` contains ${JSON.stringify(item)}, which is not one of: ${known.join(', ')}.${typeof item === 'string' ? hint(item, known) : ''}`,
      );
    } else if (seen.has(item)) {
      issues.push(`\`blacklight.${field}\` lists "${item}" twice; remove the duplicate`);
    }
    if (typeof item === 'string') seen.add(item);
  }
}

function checkImage(value: unknown, field: 'icon' | 'preview', issues: string[]): void {
  if (value === undefined) return;
  const pattern = field === 'icon' ? /\.(svg|png|jpe?g|webp)$/i : /\.(png|jpe?g|webp)$/i;
  if (
    typeof value !== 'string' ||
    !pattern.test(value) ||
    value.startsWith('/') ||
    value.split(/[\\/]/).includes('..')
  ) {
    issues.push(
      field === 'icon'
        ? '`blacklight.icon` must be the path of an image inside the package (.svg, .png, .jpg or .webp), e.g. "icon.svg"; list the file in `files` too'
        : '`blacklight.preview` must be the path of a screenshot inside the package (.png, .jpg or .webp), e.g. "preview.png"; list the file in `files` too',
    );
  }
}

function checkEngine(engine: unknown, issues: string[]): void {
  if (typeof engine !== 'string' || semver.validRange(engine) === null) {
    issues.push(
      '`blacklight.engine` must be a semver range of compatible @blacklight/core versions, e.g. "^1.0.0"',
    );
  }
}

/** Checks the manifest of an `assets`, `object` or `template` package. */
function validateContentManifest(
  manifest: Record<string, unknown>,
  kind: Exclude<MarketKind, 'module'>,
): string[] {
  const issues: string[] = [];
  const name = manifest[kind];
  if (typeof name !== 'string' || !MODULE_NAME.test(name)) {
    issues.push(
      `\`blacklight.${kind}\` must be the ${kind === 'assets' ? 'pack' : kind} name: lowercase letters, digits and dashes, starting with a letter (e.g. "pixel-forest")`,
    );
  }
  checkEngine(manifest.engine, issues);
  checkImage(manifest.icon, 'icon', issues);
  checkImage(manifest.preview, 'preview', issues);
  const known = [kind, ...CONTENT_KEYS];
  for (const key of Object.keys(manifest)) {
    if (known.includes(key)) continue;
    issues.push(
      (KINDS as readonly string[]).includes(key)
        ? `\`blacklight\` declares both "${kind}" and "${key}": a package holds exactly one kind (${KINDS.join(', ')})`
        : `\`blacklight.${key}\` is not a field of a${kind === 'assets' ? 'n' : ''} ${kind} manifest.${hint(key, known)} Known fields: ${known.join(', ')}.`,
    );
  }
  return issues;
}

/**
 * Checks the `blacklight` field of a market package's `package.json`: a module (`module`), an asset
 * pack (`assets`), an object (`object`) or a game template (`template`). Returns one readable line
 * per problem; an empty list means the manifest is valid.
 *
 * @example
 * ```ts
 * validateManifest({ module: 'chat', engine: '^1.0.0', platforms: ['web'], permissions: [] }); // []
 * validateManifest({ assets: 'pixel-forest', engine: '^1.0.0' }); // []
 * ```
 */
export function validateManifest(manifest: unknown): string[] {
  const issues: string[] = [];
  if (!isRecord(manifest)) {
    return [
      'package.json has no `blacklight` manifest: add `"blacklight": { "module": "<name>", "engine": "^1.0.0", "platforms": ["web", "desktop", "android", "ios"], "permissions": [] }` (or `"assets"`, `"object"` or `"template"` with `"engine"` for copied content)',
    ];
  }
  const kind = itemOf(manifest)?.kind;
  if (kind && kind !== 'module') return validateContentManifest(manifest, kind);
  const { module, engine, platforms, permissions, dependencies } = manifest;
  if (typeof module !== 'string' || !MODULE_NAME.test(module)) {
    issues.push(
      '`blacklight.module` must be the module name: lowercase letters, digits and dashes, starting with a letter (e.g. "high-scores")',
    );
  }
  checkEngine(engine, issues);
  checkList(platforms, 'platforms', PLATFORMS, issues, { required: true });
  checkList(permissions, 'permissions', PERMISSIONS, issues, { required: false });
  if (permissions === undefined) {
    issues.push(
      `\`blacklight.permissions\` is required (use [] when the module needs none); known permissions: ${PERMISSIONS.join(', ')}`,
    );
  }
  if (dependencies !== undefined) {
    if (!Array.isArray(dependencies)) {
      issues.push('`blacklight.dependencies` must be a list of module names, e.g. ["http"]');
    } else {
      for (const dependency of dependencies) {
        if (typeof dependency !== 'string' || !MODULE_NAME.test(dependency)) {
          issues.push(
            `\`blacklight.dependencies\` contains ${JSON.stringify(dependency)}, which is not a module name`,
          );
        } else if (dependency === module) {
          issues.push('`blacklight.dependencies` must not list the module itself');
        }
      }
    }
  }
  checkImage(manifest.icon, 'icon', issues);
  checkImage(manifest.preview, 'preview', issues);
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_KEYS.includes(key)) {
      if ((KINDS as readonly string[]).includes(key)) {
        issues.push(
          `\`blacklight\` declares both "module" and "${key}": a package holds exactly one kind (${KINDS.join(', ')})`,
        );
        continue;
      }
      issues.push(
        `\`blacklight.${key}\` is not a manifest field.${hint(key, MANIFEST_KEYS)} Known fields: ${MANIFEST_KEYS.join(', ')}.`,
      );
    }
  }
  return issues;
}

/**
 * Checks a market package's `package.json` (module, asset pack, object or template): name pattern
 * for its kind, version, description, license and the `blacklight` manifest. Returns one readable
 * line per problem.
 *
 * @example
 * ```ts
 * const issues = validatePackage(JSON.parse(readFileSync('package.json', 'utf8')));
 * if (issues.length > 0) console.error(issues.join('\n'));
 * ```
 */
export function validatePackage(pkg: unknown): string[] {
  if (!isRecord(pkg)) return ['package.json must contain a JSON object'];
  const issues: string[] = [];
  const name = typeof pkg.name === 'string' ? pkg.name : '';
  const kind = itemOf(pkg.blacklight)?.kind ?? 'module';
  const fromName = itemNameOf(name);
  if (!fromName || fromName.kind !== kind) {
    issues.push(
      `the package name ${JSON.stringify(pkg.name ?? '')} must be \`blacklight-${kind}-<name>\` or \`@scope/blacklight-${kind}-<name>\` (lowercase, e.g. "blacklight-${kind}-${kind === 'module' ? 'chat' : 'pixel-forest'}")`,
    );
  }
  if (typeof pkg.version !== 'string' || semver.valid(pkg.version) === null) {
    issues.push('`version` must be a semver version, e.g. "1.0.0"');
  }
  if (typeof pkg.description !== 'string' || pkg.description.trim() === '') {
    issues.push('`description` is required: one sentence shown by `blacklight search`');
  }
  if (typeof pkg.license !== 'string' || !isLicenseAllowedFor(pkg.license, kind)) {
    issues.push(
      kind === 'assets'
        ? `\`license\` must be MIT-compatible (${ALLOWED_LICENSES.join(', ')}) or ${ASSET_LICENSES.join(', ')} with the authors credited in content/CREDITS.md, got ${JSON.stringify(pkg.license ?? null)}`
        : `\`license\` must be MIT-compatible (${ALLOWED_LICENSES.join(', ')}), got ${JSON.stringify(pkg.license ?? null)}`,
    );
  }
  if (pkg.private === true) {
    issues.push('`private: true` prevents publishing; remove it');
  }
  issues.push(...validateManifest(pkg.blacklight));
  const manifestName = isRecord(pkg.blacklight) ? pkg.blacklight[kind] : undefined;
  if (
    fromName &&
    fromName.kind === kind &&
    typeof manifestName === 'string' &&
    manifestName !== fromName.name
  ) {
    issues.push(
      `\`blacklight.${kind}\` is "${manifestName}" but the package name says "${fromName.name}"; make them equal`,
    );
  }
  return issues;
}
