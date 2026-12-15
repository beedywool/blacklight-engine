import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIND_KEYWORDS, MODULE_NAME } from '@blacklight/registry';
import {
  DEFAULT_PACKAGE_MANAGER,
  releaseAssetName,
  releaseBaseUrl,
  scaffold,
} from 'create-blacklight';
import pkg from '../../package.json' with { type: 'json' };

/**
 * Tool versions a new module package pins, the same as the engine's own packages build with
 * (checked against the engine's `package.json` files by the CLI tests).
 */
export const MODULE_TOOL_VERSIONS = {
  tsup: '9.0.0',
  typescript: '6.0.3',
  vitest: '5.0.5',
  '@types/node': '24.19.2',
} as const;

/** Kinds of copied market packages `create-module --kind` writes. */
export type ContentKind = 'assets' | 'object' | 'template';

/** Options of {@link createModule}. */
export interface CreateModuleOptions {
  /** Module name: lowercase letters, digits and dashes (`chat`, `high-scores`). */
  name: string;
  /** An asset pack, object or game template instead of a module. */
  kind?: ContentKind;
  /** Folder to create. @defaultValue `blacklight-<kind>-<name>` in the current folder */
  dir?: string;
  /** Bundled templates of create-blacklight, for `kind: 'template'`. @defaultValue the installed create-blacklight's */
  templatesDir?: string;
  /** Engine version the module builds against. @defaultValue this CLI's version */
  engineVersion?: string;
  /** Folder URL of the release assets. @defaultValue the GitHub release of `engineVersion` */
  releaseUrl?: string;
  /** Engine checkout: `@blacklight/core` becomes a `link:` to its `packages/core`. */
  link?: string;
  /** Write into a folder that is not empty. */
  force?: boolean;
}

function camel(name: string): string {
  return name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

function pascal(name: string): string {
  const value = camel(name);
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** Image of a new module (the VS Code Plugins view shows it): a puzzle piece to replace. */
const MODULE_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#262626"/><g fill="#bdbdbd"><rect x="6.5" y="11" width="15" height="15" rx="2.5"/><circle cx="14" cy="10" r="3.4"/><circle cx="22.5" cy="18.5" r="3.4"/></g></svg>\n';

/** The files of a new module package, by relative path. */
export function moduleFiles(options: CreateModuleOptions): Record<string, string> {
  const { name } = options;
  const version = (options.engineVersion ?? pkg.version).replace(/^v/, '');
  const major = Number(version.split('.')[0]);
  const core = options.link
    ? `link:${join(resolve(options.link), 'packages', 'core').replaceAll('\\', '/')}`
    : `${(options.releaseUrl ?? releaseBaseUrl(version)).replace(/\/+$/, '')}/${releaseAssetName('@blacklight/core', version)}`;
  const api = `${pascal(name)}Api`;
  const config = `${pascal(name)}Config`;
  const id = camel(name);
  const packageJson = {
    name: `blacklight-module-${name}`,
    version: '0.1.0',
    description: `The ${name} module for Blacklight Engine games.`,
    license: 'MIT',
    type: 'module',
    sideEffects: false,
    keywords: ['blacklight', 'blacklight-module', name],
    exports: {
      '.': {
        types: './dist/index.d.ts',
        import: './dist/index.js',
        default: './dist/index.js',
      },
    },
    files: ['dist', 'icon.svg'],
    scripts: {
      build: 'tsup',
      dev: 'tsup --watch',
      typecheck: 'tsc --noEmit',
      test: 'vitest run',
      prepare: 'tsup',
    },
    blacklight: {
      module: name,
      icon: 'icon.svg',
      engine: `>=${version} <${major + 1}.0.0`,
      platforms: ['web', 'desktop', 'android', 'ios'],
      permissions: [],
    },
    peerDependencies: { '@blacklight/core': `>=${version} <${major + 1}.0.0` },
    devDependencies: {
      '@blacklight/core': core,
      '@types/node': MODULE_TOOL_VERSIONS['@types/node'],
      tsup: MODULE_TOOL_VERSIONS.tsup,
      typescript: MODULE_TOOL_VERSIONS.typescript,
      vitest: MODULE_TOOL_VERSIONS.vitest,
    },
    packageManager: DEFAULT_PACKAGE_MANAGER,
  };
  return {
    'package.json': `${JSON.stringify(packageJson, null, 2)}\n`,
    'src/index.ts': `import { defineModule, t } from '@blacklight/core';

/** Options of the \`${name}\` module in \`game.config.ts\`, with their defaults applied. */
export interface ${config} {
  /** Word put before the name by \`greet\`. @defaultValue \`'Hello'\` */
  greeting: string;
}

/** What the game reaches as \`game.modules${propertyAccess(name)}\`. */
export interface ${api} {
  /**
   * A greeting for \`who\`.
   *
   * @example
   * \`\`\`ts
   * this.game.modules${propertyAccess(name)}.greet('Ada'); // 'Hello, Ada!'
   * \`\`\`
   */
  greet(who: string): string;
}

/**
 * The \`${name}\` module. List it in \`game.config.ts\` (\`blacklight add\` does it) and reach it as
 * \`game.modules${propertyAccess(name)}\`.
 *
 * @example
 * \`\`\`ts
 * // game.config.ts
 * modules: { ${propertyKey(name)}: { greeting: 'Hi' } },
 * \`\`\`
 */
export const ${id} = defineModule({
  name: '${name}',
  version: '0.1.0',
  config: t.object({
    greeting: t.string({ min: 1 }).default('Hello'),
  }),
  setup({ config }): ${api} {
    return {
      greet: (who) => \`\${config.greeting}, \${who}!\`,
    };
  },
});
`,
    'test/index.spec.ts': `import type { ModuleContext } from '@blacklight/core';
import { describe, expect, it } from 'vitest';
import { ${id}, type ${config} } from '../src/index';

/** The module's options as the game would check them, defaults filled in. */
function options(input: Partial<${config}> = {}): ${config} {
  const issues: string[] = [];
  const config = ${id}.config!.check(input, 'modules.${name}', issues);
  expect(issues).toEqual([]);
  return config;
}

describe('${name}', () => {
  it('greets with the configured word', async () => {
    const api = await ${id}.setup({ config: options({ greeting: 'Hi' }) } as ModuleContext<${config}>);
    expect(api.greet('Ada')).toBe('Hi, Ada!');
  });

  it('says Hello by default', async () => {
    const api = await ${id}.setup({ config: options() } as ModuleContext<${config}>);
    expect(api.greet('Ada')).toBe('Hello, Ada!');
  });
});
`,
    'tsup.config.ts': `import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2023',
  external: ['@blacklight/core'],
});
`,
    'tsconfig.json': `${JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2023',
          lib: ['ES2023', 'DOM', 'DOM.Iterable'],
          module: 'ESNext',
          moduleResolution: 'Bundler',
          strict: true,
          noUncheckedIndexedAccess: true,
          verbatimModuleSyntax: true,
          isolatedModules: true,
          skipLibCheck: true,
          declaration: true,
          types: ['node'],
        },
        include: ['src', 'test', 'tsup.config.ts'],
      },
      null,
      2,
    )}\n`,
    'pnpm-workspace.yaml': `# pnpm settings of the module (written by blacklight create-module).
# Dependencies allowed to run install scripts; pnpm blocks the others.
allowBuilds:
  esbuild: true
`,
    '.gitignore': 'node_modules/\ndist/\n*.tgz\n',
    // A placeholder image for the VS Code Plugins view: replace it with the module's own.
    'icon.svg': MODULE_ICON,
    'README.md': `# blacklight-module-${name}

The \`${name}\` module for [Blacklight Engine](https://github.com/beedywool/blacklight-engine) games: \`game.modules${propertyAccess(name)}\`.

## Develop

\`\`\`sh
pnpm install
pnpm build        # dist/, what games import
pnpm dev          # rebuild on every change
pnpm test
pnpm typecheck
\`\`\`

Try it in a game while you write it: from the game's folder, \`pnpm blacklight add <path to this folder>\` links it, lists it in \`game.config.ts\` and types \`game.modules${propertyAccess(name)}\`. Keep \`pnpm dev\` running here and the game picks up each rebuild.

## Add it to a game

\`\`\`sh
pnpm blacklight add ../blacklight-module-${name}                 # a folder on this machine
pnpm blacklight add ./blacklight-module-${name}-0.1.0.tgz        # a packed copy (pnpm pack)
pnpm blacklight add github:<you>/blacklight-module-${name}#v0.1.0   # a git repository, private ones too
pnpm blacklight add blacklight-module-${name}@0.1.0              # npm, once published
\`\`\`

A git repository is built on install by its \`prepare\` script. \`pnpm blacklight remove ${name}\` takes the module out of the game again.

## Configuration

\`\`\`ts
// game.config.ts
modules: { ${propertyKey(name)}: { greeting: 'Hi' } },
\`\`\`

| Option     | Default   | Meaning                         |
| ---------- | --------- | ------------------------------- |
| \`greeting\` | \`'Hello'\` | Word put before the name by \`greet\`. |

## Publish

\`pnpm blacklight publish\` checks the package and publishes it on npm; the command prints the entry to submit to the module registry so \`blacklight add ${name}\` finds it. A private module needs none of this: keep it in a private git repository or as a \`.tgz\`.
`,
  };
}

function propertyKey(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`;
}

/** How a game reaches the module: `.chat` or `['high-scores']`. */
function propertyAccess(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? `.${name}` : `['${name}']`;
}

/**
 * `blacklight create-module <name> [dir]`: writes a market package. With `kind`, an asset pack, an
 * object or a game template: `package.json` with its `blacklight` manifest and `content/` (sample
 * files, or the bundled `empty` template for a template). Without, a module package ready to build,
 * test and add to a game: `package.json` with its `blacklight` manifest and the engine as a peer, `src/index.ts` with
 * `defineModule` and a typed option schema, a test, the TypeScript and tsup configurations and a
 * README. `@blacklight/core` comes from this CLI's engine release, or from a checkout with `link`.
 *
 * @returns The absolute path of the new package.
 * @throws Error for an invalid name or a folder that is not empty (without `force`).
 *
 * @example
 * ```ts
 * const dir = createModule({ name: 'chat' }); // ./blacklight-module-chat
 * ```
 */
export function createModule(options: CreateModuleOptions): string {
  if (!MODULE_NAME.test(options.name)) {
    throw new Error(
      `"${options.name}" is not a module name: use lowercase letters, digits and dashes, starting with a letter (e.g. "high-scores").`,
    );
  }
  const kind = options.kind ?? 'module';
  const target = resolve(options.dir ?? `blacklight-${kind}-${options.name}`);
  if (existsSync(target) && readdirSync(target).length > 0 && !options.force) {
    throw new Error(
      `${target} is not empty. Choose another folder or pass --force to write into it.`,
    );
  }
  if (options.kind === 'template') templateContent(target, options);
  const files = options.kind
    ? contentFiles({ ...options, kind: options.kind })
    : moduleFiles(options);
  for (const [file, content] of Object.entries(files)) {
    const path = join(target, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return target;
}

/** Folder of create-blacklight's bundled templates. */
function bundledTemplates(): string {
  return fileURLToPath(new URL('../templates/', import.meta.resolve('create-blacklight')));
}

/** Writes the bundled `empty` template into `content/`, ready to run there. */
function templateContent(target: string, options: CreateModuleOptions): void {
  const version = (options.engineVersion ?? pkg.version).replace(/^v/, '');
  const content = join(target, 'content');
  scaffold({
    dir: content,
    template: 'empty',
    templatesDir: options.templatesDir ?? bundledTemplates(),
    engineVersion: version,
    ...(options.releaseUrl ? { releaseUrl: options.releaseUrl } : {}),
    ...(options.link ? { link: options.link } : {}),
    force: true,
  });
  // npm drops `.gitignore` from packages; create-blacklight renames `_gitignore` back.
  if (existsSync(join(content, '.gitignore'))) {
    renameSync(join(content, '.gitignore'), join(content, '_gitignore'));
  }
  const manifestPath = join(content, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  manifest.name = options.name;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

const WHAT: Record<ContentKind, string> = {
  assets: 'asset pack',
  object: 'object',
  template: 'game template',
};

/** The files of a new asset pack, object or template package (besides a template's `content/`). */
export function contentFiles(
  options: CreateModuleOptions & { kind: ContentKind },
): Record<string, string> {
  const { name, kind } = options;
  const version = (options.engineVersion ?? pkg.version).replace(/^v/, '');
  const major = Number(version.split('.')[0]);
  const packageName = `blacklight-${kind}-${name}`;
  const packageJson = {
    name: packageName,
    version: '0.1.0',
    description: `The ${name} ${WHAT[kind]} for Blacklight Engine games.`,
    license: kind === 'assets' ? 'CC0-1.0' : 'MIT',
    keywords: ['blacklight', KIND_KEYWORDS[kind], name],
    files: ['content', 'icon.svg'],
    blacklight: {
      [kind]: name,
      engine: `>=${version} <${major + 1}.0.0`,
      icon: 'icon.svg',
    },
  };
  const how =
    kind === 'assets'
      ? `\`blacklight add ${name}\` copies \`content/\` into the game's \`assets/${name}/\`.`
      : kind === 'object'
        ? `\`blacklight add ${name}\` copies each folder of \`content/\` into the game's \`objects/\` (and \`content/behaviors/<behavior>/\` into \`behaviors/\`); the game then owns the code.`
        : `\`pnpm create blacklight my-game --template ${name}\` copies \`content/\` as the new game, with the engine pinned to the release the developer picks.`;
  const files: Record<string, string> = {
    'package.json': `${JSON.stringify(packageJson, null, 2)}\n`,
    '.gitignore': 'node_modules/\n*.tgz\n',
    'icon.svg': MODULE_ICON,
    'README.md': `# ${packageName}

The \`${name}\` ${WHAT[kind]} for [Blacklight Engine](https://github.com/beedywool/blacklight-engine) games. ${how}

## Try it

${
  kind === 'template'
    ? `\`\`\`sh
cd content
pnpm install
pnpm dev
\`\`\`

From another folder, \`pnpm create blacklight my-game --template <path to a packed .tgz or github:you/${packageName}#v0.1.0>\` builds a game from it.`
    : `\`\`\`sh
pnpm blacklight add <path to this folder>   # from a game's folder
pnpm blacklight remove ${name}               # deletes the copied folders again
\`\`\``
}

## Publish

\`\`\`sh
pnpm blacklight publish --dry-run   # checks the package
pnpm blacklight publish             # npm
pnpm blacklight publish --github    # or: a public GitHub repository with a v0.1.0 tag
\`\`\`

The \`${KIND_KEYWORDS[kind]}\` keyword (npm) or the \`blacklight-plugin\` topic (GitHub) lists the package in the Community tier of the market within a day. \`blacklight publish\` prints the entry for the Verified tier. Add \`"preview": "preview.png"\` to the \`blacklight\` field (and to \`files\`) for a screenshot in the hub.
`,
  };
  if (kind === 'assets') {
    files['content/CREDITS.md'] = `# Credits

${name}: made for Blacklight Engine games, released under CC0-1.0 (public domain). List every author and license here; a CC-BY-4.0 pack must credit its authors in this file, which games keep.
`;
    files['content/tile.svg'] =
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" fill="#3a3a3a"/><rect x="2" y="2" width="12" height="12" fill="#bdbdbd"/></svg>\n';
  }
  if (kind === 'object') {
    const className = pascal(name);
    files[`content/${name}/${name}.object.ts`] = `import { Graphics } from '@blacklight/core';

/** A white square: replace it with the object's own drawing, sprite and behaviors. */
export default class ${className} extends Graphics {
  static override hitbox = { type: 'box' as const, x: -8, y: -8, width: 16, height: 16 };

  override create() {
    this.draw.rect(-8, -8, 16, 16).fill(0xffffff);
  }

  override update() {}
}
`;
  }
  return files;
}
