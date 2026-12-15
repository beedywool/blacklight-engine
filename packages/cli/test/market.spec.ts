import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validatePackage, type ModuleDetail } from '@blacklight/registry';
import type { RunCommand } from 'create-blacklight';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changedFiles, readContent } from '../src/commands/content';
import { createModule } from '../src/commands/create-module';
import {
  addAnyModule,
  addModule,
  githubRepoOf,
  publishModule,
  removeModule,
} from '../src/commands/registry';

let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'blacklight-market-cli-'));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

function sh(command: string, args: string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
}

function writeJson(file: string, data: unknown): void {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function game(): string {
  const root = join(work, 'game');
  mkdirSync(join(root, 'objects'), { recursive: true });
  writeFileSync(
    join(root, 'game.config.ts'),
    "import { defineConfig } from '@blacklight/core';\n\nexport default defineConfig({\n  name: 'G',\n});\n",
  );
  writeJson(join(root, 'package.json'), { name: 'g', dependencies: {} });
  writeFileSync(join(root, 'pnpm-lock.yaml'), '');
  return root;
}

/** An asset pack package in `dir`. */
function assetsPackage(dir: string, name = 'forest'): string {
  writeJson(join(dir, 'package.json'), {
    name: `blacklight-assets-${name}`,
    version: '1.2.0',
    description: 'Trees.',
    license: 'CC-BY-4.0',
    keywords: ['blacklight-assets'],
    files: ['content'],
    blacklight: { assets: name, engine: '^1.0.0' },
  });
  mkdirSync(join(dir, 'content', 'tiles'), { recursive: true });
  writeFileSync(join(dir, 'content', 'tiles', 'oak.png'), 'oak');
  writeFileSync(join(dir, 'content', 'CREDITS.md'), 'Ada, CC-BY-4.0\n');
  return dir;
}

/** An object package (an object and a behavior) in `dir`. */
function objectPackage(dir: string): string {
  writeJson(join(dir, 'package.json'), {
    name: 'blacklight-object-door',
    version: '0.3.0',
    description: 'A door.',
    license: 'MIT',
    keywords: ['blacklight-object'],
    blacklight: { object: 'door', engine: '^1.0.0' },
  });
  mkdirSync(join(dir, 'content', 'door'), { recursive: true });
  mkdirSync(join(dir, 'content', 'behaviors', 'swing'), { recursive: true });
  writeFileSync(join(dir, 'content', 'door', 'door.object.ts'), 'export default class Door {}\n');
  writeFileSync(join(dir, 'content', 'behaviors', 'swing', 'swing.ts'), 'export {};\n');
  writeFileSync(join(dir, 'content', 'README.md'), 'not copied\n');
  return dir;
}

/** A GitHub stand-in with `owner/name.git` repositories, tagged v1.2.0. */
function githubRepo(repo: string, fill: (dir: string) => void): string {
  const base = join(work, 'github');
  const dir = join(base, `${repo}.git`);
  mkdirSync(dir, { recursive: true });
  fill(dir);
  const git = (...args: string[]) =>
    sh('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], dir);
  git('init', '--quiet');
  git('add', '.');
  git('commit', '--quiet', '-m', 'v1.2.0');
  git('tag', 'v1.2.0');
  return `file://${base.replaceAll('\\', '/')}`;
}

/** `npm pack` stand-in packing `dir`; other commands run for real. */
function fakeNpm(dir: string, calls: string[][]): RunCommand {
  return (command, args, cwd) => {
    calls.push([command, ...args]);
    if (command !== 'npm') return sh(command, args, cwd);
    const stage = mkdtempSync(join(work, 'stage-'));
    cpSync(dir, join(stage, 'package'), { recursive: true });
    sh('tar', ['-czf', 'pack.tgz', 'package'], stage);
    copyFileSync(join(stage, 'pack.tgz'), join(cwd, 'pack.tgz'));
    return JSON.stringify([{ filename: 'pack.tgz' }]);
  };
}

function detail(name: string, extra: Partial<ModuleDetail>): ModuleDetail {
  return {
    name,
    package: `blacklight-assets-${name}`,
    version: '1.2.0',
    description: '',
    keywords: [],
    platforms: [],
    permissions: [],
    engine: '^1.0.0',
    dependencies: [],
    official: false,
    license: 'MIT',
    versions: {},
    ...extra,
  };
}

function market(items: ModuleDetail[]): typeof fetch {
  return (async (url: string) => {
    if (url.endsWith('/v1/index.json')) return Response.json({ generatedAt: '', modules: items });
    const name = /\/v1\/modules\/(.+)\.json$/.exec(url)?.[1];
    const item = items.find((i) => i.name === name);
    return item ? Response.json(item) : new Response('', { status: 404 });
  }) as typeof fetch;
}

const ITEMS = [
  detail('forest', {
    kind: 'assets',
    tier: 'community',
    repository: 'https://github.com/me/forest',
    source: { type: 'github', repo: 'me/forest', ref: 'v1.2.0' },
  }),
  detail('door', {
    package: 'blacklight-object-door',
    version: '0.3.0',
    kind: 'object',
    tier: 'verified',
    source: { type: 'npm', package: 'blacklight-object-door' },
  }),
  detail('shmup', { package: 'blacklight-template-shmup', kind: 'template', tier: 'verified' }),
  detail('chat', {
    package: 'blacklight-module-chat',
    kind: 'module',
    tier: 'community',
    platforms: ['web'],
    repository: 'https://github.com/me/chat',
    source: { type: 'github', repo: 'me/chat', ref: 'v1.2.0' },
  }),
];

describe('blacklight add (copied content)', () => {
  it('copies a Community asset pack from GitHub once accepted, and removes it', async () => {
    const root = game();
    const githubUrl = githubRepo('me/forest', (dir) => assetsPackage(dir));
    const base = {
      root,
      source: 'forest',
      registry: 'http://m',
      fetch: market(ITEMS),
      market: { githubUrl },
    };
    await expect(addAnyModule(base)).rejects.toThrow(
      'Not reviewed: forest is listed automatically. Read its source before you use it: https://github.com/me/forest\nPass --yes to add it anyway.',
    );
    expect(existsSync(join(root, 'assets'))).toBe(false);
    const lines: string[] = [];
    const questions: string[] = [];
    const result = await addAnyModule({
      ...base,
      confirm: async (q) => (questions.push(q), true),
      log: (l) => lines.push(l),
    });
    expect(questions).toEqual(['Add forest anyway? [y/N] ']);
    expect(result.content).toEqual({ name: 'forest', kind: 'assets', files: ['assets/forest'] });
    expect(readFileSync(join(root, 'assets/forest/tiles/oak.png'), 'utf8')).toBe('oak');
    expect(lines).toContain('Copied forest 1.2.0 (assets) into assets/forest.');
    const record = readContent(root).forest!;
    expect(record).toMatchObject({
      kind: 'assets',
      source: 'github:me/forest#v1.2.0',
      version: '1.2.0',
      files: ['assets/forest'],
    });
    expect(Object.keys(record.hashes)).toEqual([
      'assets/forest/CREDITS.md',
      'assets/forest/tiles/oak.png',
    ]);
    // The game's config is not touched: content is no module.
    expect(readFileSync(join(root, 'game.config.ts'), 'utf8')).not.toContain('modules');

    await expect(addAnyModule({ ...base, yes: true })).rejects.toThrow(
      /already has "forest" \(assets\/forest\): remove it first/,
    );

    writeFileSync(join(root, 'assets/forest/tiles/oak.png'), 'my oak');
    writeFileSync(join(root, 'assets/forest/mine.png'), 'mine');
    expect(changedFiles(root, record)).toEqual([
      'assets/forest/mine.png',
      'assets/forest/tiles/oak.png',
    ]);
    await expect(removeModule({ root, name: 'forest' })).rejects.toThrow(
      /These files of "forest" changed since it was added:\n {2}- assets\/forest\/mine.png\n {2}- assets\/forest\/tiles\/oak.png\nMove what you want to keep, or pass --force/,
    );
    await removeModule({ root, name: 'forest', force: true, log: () => {} });
    expect(existsSync(join(root, 'assets/forest'))).toBe(false);
    expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))).toEqual({
      name: 'g',
      dependencies: {},
    });
  });

  it('copies a Verified object from npm into objects/ and behaviors/', async () => {
    const root = game();
    const source = objectPackage(join(work, 'door'));
    const calls: string[][] = [];
    const lines: string[] = [];
    await addAnyModule({
      root,
      source: 'door',
      registry: 'http://m',
      fetch: market(ITEMS),
      market: { run: fakeNpm(source, calls) },
      log: (l) => lines.push(l),
    });
    expect(calls[0]).toEqual(['npm', 'pack', 'blacklight-object-door@0.3.0', '--json', '--silent']);
    expect(lines[0]).toBe('Fetching blacklight-object-door...');
    expect(existsSync(join(root, 'objects/door/door.object.ts'))).toBe(true);
    expect(existsSync(join(root, 'behaviors/swing/swing.ts'))).toBe(true);
    expect(existsSync(join(root, 'objects/README.md'))).toBe(false);
    expect(readContent(root).door!.files).toEqual(['behaviors/swing', 'objects/door']);
    await removeModule({ root, name: 'blacklight-object-door' });
    expect(existsSync(join(root, 'objects/door'))).toBe(false);
    expect(existsSync(join(root, 'behaviors/swing'))).toBe(false);
    expect(existsSync(join(root, 'objects'))).toBe(true);
  });

  it('copies from a folder, a GitHub source or an npm package name, and refuses overwrites', async () => {
    const root = game();
    const folder = assetsPackage(join(work, 'pack'), 'pack');
    const result = await addAnyModule({ root, source: folder });
    expect(result.content?.files).toEqual(['assets/pack']);
    expect(readContent(root).pack!.source).toBe(folder);

    mkdirSync(join(root, 'objects', 'door'));
    const githubUrl = githubRepo('me/door', (dir) => objectPackage(dir));
    const readGit = () =>
      JSON.parse(readFileSync(join(work, 'github/me/door.git/package.json'), 'utf8'));
    const github = { root, source: 'github:me/door#v1.2.0', readGit, market: { githubUrl } };
    await expect(addAnyModule(github)).rejects.toThrow(
      'objects/door already exists in the game: rename it, or pass --force to copy over.',
    );
    await addAnyModule({ ...github, force: true });
    expect(readContent(root).door!.source).toBe('github:me/door#v1.2.0');

    const calls: string[][] = [];
    await addAnyModule({
      root,
      source: 'blacklight-assets-trees@2.0.0',
      market: { run: fakeNpm(assetsPackage(join(work, 'trees'), 'trees'), calls) },
    });
    expect(calls[0]![2]).toBe('blacklight-assets-trees@2.0.0');
    expect(existsSync(join(root, 'assets/trees/tiles/oak.png'))).toBe(true);
  });

  it('checks the engine range of copied content', async () => {
    const root = game();
    writeJson(join(root, 'node_modules/@blacklight/core/package.json'), { version: '2.0.0' });
    const folder = assetsPackage(join(work, 'pack'), 'pack');
    await expect(addAnyModule({ root, source: folder })).rejects.toThrow(
      '"pack" 1.2.0 supports @blacklight/core ^1.0.0, but this game uses 2.0.0. Upgrade the engine, or pass --force to add it anyway.',
    );
    await addAnyModule({ root, source: folder, force: true });
    expect(existsSync(join(root, 'assets/pack'))).toBe(true);
  });

  it('refuses templates and points at create-blacklight', async () => {
    const root = game();
    await expect(
      addAnyModule({ root, source: 'shmup', registry: 'http://m', fetch: market(ITEMS) }),
    ).rejects.toThrow(
      '"shmup" is a game template, not something to add to a game: use `pnpm create blacklight my-game --template shmup`.',
    );
  });

  it('asks before a Community module, and installs a GitHub-listed one from its tag', async () => {
    const root = game();
    const base = { root, name: 'chat', registry: 'http://m', fetch: market(ITEMS) };
    await expect(addModule({ ...base, install: false })).rejects.toThrow(/Pass --yes/);
    const runs: string[][] = [];
    const result = await addModule({
      ...base,
      yes: true,
      run: (c, a) => void runs.push([c, ...a]),
    });
    expect(result.modules[0]!.spec).toBe('github:me/chat#v1.2.0');
    expect(runs).toEqual([['pnpm', 'add', 'blacklight-module-chat@github:me/chat#v1.2.0']]);
    expect(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')).toContain(
      "'blacklight-module-chat@github:me/chat#v1.2.0': true",
    );
    expect(readFileSync(join(root, 'game.config.ts'), 'utf8')).toContain('modules: { chat: {} }');
  });

  it('refuses a record that points outside the folders it creates', async () => {
    const root = game();
    writeJson(join(root, 'package.json'), {
      name: 'g',
      blacklight: {
        content: { evil: { kind: 'assets', source: 'x', files: ['../outside'], hashes: {} } },
      },
    });
    await expect(removeModule({ root, name: 'evil' })).rejects.toThrow(
      /lists \.\.\/outside, which is not a folder blacklight add creates/,
    );
  });
});

describe('blacklight create-module --kind and publish', () => {
  function templates(): string {
    const dir = join(work, 'templates');
    writeJson(join(dir, 'empty/package.json'), {
      name: 'blacklight-template-empty',
      private: true,
      dependencies: { '@blacklight/core': 'workspace:*' },
    });
    writeFileSync(join(dir, 'empty/game.config.ts'), 'export default {};\n');
    writeFileSync(join(dir, 'empty/_gitignore'), 'node_modules/\n');
    return dir;
  }

  for (const kind of ['assets', 'object', 'template'] as const) {
    it(`scaffolds a valid ${kind} package that publish accepts`, async () => {
      const dir = createModule({
        name: 'forest',
        kind,
        dir: join(work, kind),
        engineVersion: '1.7.0',
        templatesDir: templates(),
      });
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      expect(pkg.name).toBe(`blacklight-${kind}-forest`);
      expect(pkg.blacklight).toEqual({
        [kind]: 'forest',
        engine: '>=1.7.0 <2.0.0',
        icon: 'icon.svg',
      });
      expect(validatePackage(pkg)).toEqual([]);
      const lines: string[] = [];
      const { entry, command } = await publishModule({
        dir,
        dryRun: true,
        log: (l) => lines.push(l),
      });
      expect(entry).toEqual({ name: 'forest', package: `blacklight-${kind}-forest` });
      expect(command).toEqual(['npm', 'publish', '--access', 'public']);
      expect(lines.at(-1)).toBe(
        `For the Community tier, the "blacklight-${kind}" keyword is enough: the market lists it within a day, marked "Not reviewed".`,
      );
      if (kind === 'template') {
        const content = JSON.parse(readFileSync(join(dir, 'content/package.json'), 'utf8'));
        expect(content.name).toBe('forest');
        expect(content.dependencies['@blacklight/core']).toBe(
          'https://github.com/beedywool/blacklight-engine/releases/download/v1.7.0/blacklight-core-1.7.0.tgz',
        );
        expect(existsSync(join(dir, 'content/_gitignore'))).toBe(true);
      }
      if (kind === 'object')
        expect(existsSync(join(dir, 'content/forest/forest.object.ts'))).toBe(true);
      if (kind === 'assets') expect(existsSync(join(dir, 'content/CREDITS.md'))).toBe(true);
    });
  }

  it('lists every problem of a content package', async () => {
    const dir = assetsPackage(join(work, 'pack'));
    rmSync(join(dir, 'content', 'CREDITS.md'));
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    writeJson(join(dir, 'package.json'), {
      ...pkg,
      keywords: [],
      files: ['icon.svg'],
      blacklight: { ...pkg.blacklight, preview: 'shot.png' },
    });
    await expect(publishModule({ dir, dryRun: true })).rejects.toThrow(
      [
        'blacklight-assets-forest cannot be published as a Blacklight asset pack:',
        '  - `blacklight.preview` names shot.png, which does not exist',
        '  - shot.png is not in `files`: add it so npm publishes it',
        '  - content/ is not in `files`: add "content" so npm publishes it',
        '  - a CC-BY-4.0 pack credits its authors in content/CREDITS.md, which games keep: add it',
      ].join('\n'),
    );
    const template = join(work, 'tpl');
    writeJson(join(template, 'package.json'), {
      name: 'blacklight-template-x',
      version: '1.0.0',
      description: 'X.',
      license: 'MIT',
      blacklight: { template: 'x', engine: '^1.0.0' },
    });
    await expect(publishModule({ dir: template, dryRun: true })).rejects.toThrow(
      /content\/ is missing or empty: a template package copies its content\/ folder/,
    );
    writeJson(join(template, 'content/package.json'), {});
    await expect(publishModule({ dir: template, dryRun: true })).rejects.toThrow(
      /content\/game.config.ts is missing/,
    );
  });

  it('prints the GitHub tag and entry with --github, and warns about a missing keyword', async () => {
    const dir = assetsPackage(join(work, 'pack'));
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    await expect(publishModule({ dir, github: true })).rejects.toThrow(
      /`repository` must be the GitHub repository/,
    );
    writeJson(join(dir, 'package.json'), {
      ...pkg,
      keywords: [],
      repository: { type: 'git', url: 'git+https://github.com/me/forest.git' },
    });
    const lines: string[] = [];
    const runs: string[][] = [];
    const { entry, command } = await publishModule({
      dir,
      github: true,
      log: (l) => lines.push(l),
      run: (c, a) => void runs.push([c, ...a]),
    });
    expect(runs).toEqual([]);
    expect(entry).toEqual({ name: 'forest', github: 'me/forest' });
    expect(command).toEqual(['git', 'push', 'origin', 'v1.2.0']);
    expect(lines[0]).toContain('git tag v1.2.0\n  git push origin v1.2.0');
    expect(lines.at(-1)).toContain('the "blacklight-plugin" topic');
    lines.length = 0;
    await publishModule({ dir, dryRun: true, log: (l) => lines.push(l) });
    expect(lines[0]).toBe(
      'Warning: `keywords` has no "blacklight-assets": the Community tier finds npm packages by it.',
    );
  });

  it('reads GitHub repository URLs', () => {
    expect(githubRepoOf('git+https://github.com/me/forest.git')).toBe('me/forest');
    expect(githubRepoOf('git@github.com:me/forest.git')).toBe('me/forest');
    expect(githubRepoOf('github:me/forest')).toBe('me/forest');
    expect(githubRepoOf('https://gitlab.com/me/forest')).toBeUndefined();
  });
});
