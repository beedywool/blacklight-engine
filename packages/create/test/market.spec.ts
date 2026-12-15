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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  fetchPackage,
  marketTemplateSource,
  prepareTemplate,
  readMarketItem,
  scaffold,
  sourceOfItem,
  type MarketItem,
  type RunCommand,
} from '../src/scaffold';

let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'create-market-'));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

function sh(command: string, args: string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
}

const RELEASE = 'https://github.com/beedywool/blacklight-engine/releases/download/v1.5.0';

/** Writes a template package (package.json + content/) into `dir`. */
function templatePackage(dir: string, manifest: Record<string, unknown> = { template: 'shmup' }) {
  mkdirSync(join(dir, 'content', 'scenes'), { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'blacklight-template-shmup',
      version: '1.0.0',
      blacklight: { engine: '^1.0.0', ...manifest },
    }),
  );
  writeFileSync(
    join(dir, 'content', 'package.json'),
    JSON.stringify({
      name: 'shmup',
      dependencies: {
        '@blacklight/core': `${RELEASE}/blacklight-core-1.5.0.tgz`,
        other: '1.0.0',
      },
      devDependencies: { '@blacklight/cli': 'workspace:*' },
    }),
  );
  writeFileSync(join(dir, 'content', '_gitignore'), 'node_modules/\n');
  writeFileSync(join(dir, 'content', 'scenes', 'main.scene.ts'), '// scene\n');
}

/** A GitHub stand-in: `<base>/<owner>/<name>.git` repositories, tagged. */
function githubRepo(repo: string, tag: string, manifest?: Record<string, unknown>): string {
  const base = join(work, 'github');
  const dir = join(base, `${repo}.git`);
  templatePackage(dir, manifest);
  const git = (...args: string[]) =>
    sh('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], dir);
  git('init', '--quiet');
  git('add', '.');
  git('commit', '--quiet', '-m', 'template');
  git('tag', tag);
  return `file://${base.replaceAll('\\', '/')}`;
}

/** `npm pack` stand-in: packs `dir` as package/ into the working folder. */
function fakeNpm(dir: string, calls: string[][]): RunCommand {
  return (command, args, cwd) => {
    calls.push([command, ...args]);
    if (command === 'npm') {
      const stage = mkdtempSync(join(work, 'stage-'));
      cpSync(dir, join(stage, 'package'), { recursive: true });
      // Relative names: Windows tar reads a drive letter as a remote host.
      sh('tar', ['-czf', 'pack.tgz', 'package'], stage);
      copyFileSync(join(stage, 'pack.tgz'), join(cwd, 'blacklight-template-shmup-1.0.0.tgz'));
      return JSON.stringify([{ filename: 'blacklight-template-shmup-1.0.0.tgz' }]);
    }
    return sh(command, args, cwd);
  };
}

function registry(items: Record<string, MarketItem>): typeof fetch {
  return (async (url: string) => {
    const name = /\/v1\/modules\/(.+)\.json$/.exec(url)?.[1];
    const item = name ? items[decodeURIComponent(name)] : undefined;
    return item ? Response.json(item) : new Response('', { status: 404 });
  }) as typeof fetch;
}

describe('market sources', () => {
  it('reads --template values', () => {
    expect(marketTemplateSource('github:me/shmup#v1.0.0')).toEqual({
      type: 'github',
      repo: 'me/shmup',
      ref: 'v1.0.0',
    });
    expect(marketTemplateSource('github:me/shmup')).toEqual({ type: 'github', repo: 'me/shmup' });
    expect(marketTemplateSource('blacklight-template-shmup')).toEqual({
      type: 'npm',
      spec: 'blacklight-template-shmup',
    });
    expect(marketTemplateSource('@me/game@2.0.0')).toEqual({ type: 'npm', spec: '@me/game@2.0.0' });
    expect(marketTemplateSource('shmup')).toBeUndefined();
  });

  it('turns a market item into a source', () => {
    const item = { name: 'shmup', package: 'blacklight-template-shmup', version: '1.0.0' };
    expect(sourceOfItem(item)).toEqual({ type: 'npm', spec: 'blacklight-template-shmup@1.0.0' });
    expect(
      sourceOfItem({ ...item, source: { type: 'github', repo: 'me/shmup', ref: 'v1.0.0' } }),
    ).toEqual({ type: 'github', repo: 'me/shmup', ref: 'v1.0.0' });
  });

  it('reads an item of the market, undefined when it is not listed', async () => {
    const fetch = registry({
      shmup: { name: 'shmup', package: 'blacklight-template-shmup', version: '1.0.0' },
    });
    expect(await readMarketItem('shmup', { registry: 'http://m/', fetch })).toMatchObject({
      name: 'shmup',
    });
    expect(await readMarketItem('nope', { registry: 'http://m', fetch })).toBeUndefined();
    await expect(
      readMarketItem('x', {
        registry: 'http://m',
        fetch: (() => Promise.reject(new Error('offline'))) as typeof fetch,
      }),
    ).rejects.toThrow(/Cannot reach the market \(http:\/\/m\/v1\/modules\/x.json\): offline/);
  });

  it('clones a GitHub tag', () => {
    const githubUrl = githubRepo('me/shmup', 'v1.0.0');
    const fetched = fetchPackage(
      { type: 'github', repo: 'me/shmup', ref: 'v1.0.0' },
      { githubUrl },
    );
    expect(fetched.pkg.name).toBe('blacklight-template-shmup');
    expect(existsSync(join(fetched.dir, 'content', 'scenes', 'main.scene.ts'))).toBe(true);
    fetched.remove();
    expect(existsSync(fetched.dir)).toBe(false);
    expect(() =>
      fetchPackage({ type: 'github', repo: 'me/shmup', ref: 'v9.9.9' }, { githubUrl }),
    ).toThrow(/git clone/);
  });

  it('packs and extracts an npm package', () => {
    const source = join(work, 'source');
    templatePackage(source);
    const calls: string[][] = [];
    const fetched = fetchPackage(
      { type: 'npm', spec: 'blacklight-template-shmup@1.0.0' },
      { run: fakeNpm(source, calls) },
    );
    expect(calls).toEqual([
      ['npm', 'pack', 'blacklight-template-shmup@1.0.0', '--json', '--silent'],
      ['tar', '-xzf', 'blacklight-template-shmup-1.0.0.tgz'],
    ]);
    expect(fetched.pkg.version).toBe('1.0.0');
    expect(existsSync(join(fetched.dir, 'content', 'package.json'))).toBe(true);
    fetched.remove();
  });
});

describe('market templates', () => {
  it('leaves bundled templates alone', async () => {
    const prepared = await prepareTemplate({
      template: 'empty',
      bundled: ['empty'],
      fetch: (() => Promise.reject(new Error('no network'))) as typeof fetch,
    });
    expect(prepared.templateDir).toBeUndefined();
  });

  it('fetches a market template and scaffolds a game from it', async () => {
    const githubUrl = githubRepo('me/shmup', 'v1.0.0');
    const lines: string[] = [];
    const prepared = await prepareTemplate({
      template: 'shmup',
      bundled: ['empty'],
      registry: 'http://m',
      githubUrl,
      log: (line) => lines.push(line),
      fetch: registry({
        shmup: {
          name: 'shmup',
          package: 'blacklight-template-shmup',
          version: '1.0.0',
          kind: 'template',
          tier: 'verified',
          source: { type: 'github', repo: 'me/shmup', ref: 'v1.0.0' },
        },
      }),
    });
    expect(prepared.from).toBe('github:me/shmup#v1.0.0');
    expect(lines).toEqual(['Fetching the template github:me/shmup#v1.0.0...']);
    const dir = scaffold({
      dir: join(work, 'My Shmup'),
      template: 'shmup',
      templatesDir: join(work, 'none'),
      templateDir: prepared.templateDir!,
      engineVersion: '1.7.0',
    });
    prepared.remove();
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const base = 'https://github.com/beedywool/blacklight-engine/releases/download/v1.7.0';
    expect(pkg.name).toBe('my-shmup');
    expect(pkg.dependencies).toEqual({
      '@blacklight/core': `${base}/blacklight-core-1.7.0.tgz`,
      other: '1.0.0',
    });
    expect(pkg.devDependencies).toEqual({ '@blacklight/cli': `${base}/blacklight-cli-1.7.0.tgz` });
    expect(existsSync(join(dir, '.gitignore'))).toBe(true);
    expect(existsSync(join(dir, 'scenes', 'main.scene.ts'))).toBe(true);
  });

  it('links a checkout for a market template too', () => {
    const template = join(work, 'pkg');
    templatePackage(template);
    const dir = scaffold({
      dir: join(work, 'linked'),
      template: 'shmup',
      templatesDir: join(work, 'none'),
      templateDir: join(template, 'content'),
      engineVersion: '1.7.0',
      link: '/engine',
    });
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    expect(pkg.dependencies['@blacklight/core']).toMatch(/^link:.*\/engine\/packages\/core$/);
  });

  it('asks before using a Community template', async () => {
    const githubUrl = githubRepo('me/shmup', 'v1.0.0');
    const fetch = registry({
      shmup: {
        name: 'shmup',
        package: 'blacklight-template-shmup',
        version: '1.0.0',
        kind: 'template',
        tier: 'community',
        repository: 'https://github.com/me/shmup',
        source: { type: 'github', repo: 'me/shmup', ref: 'v1.0.0' },
      },
    });
    const base = { template: 'shmup', bundled: [], registry: 'http://m', githubUrl, fetch };
    await expect(prepareTemplate(base)).rejects.toThrow(
      'Not reviewed: shmup is listed automatically. Read its source before you use it: https://github.com/me/shmup\nPass --yes to use it anyway.',
    );
    await expect(prepareTemplate({ ...base, confirm: async () => false })).rejects.toThrow(/--yes/);
    const questions: string[] = [];
    const asked = await prepareTemplate({
      ...base,
      confirm: async (q) => (questions.push(q), true),
    });
    expect(questions).toEqual(['Use shmup anyway? [y/N] ']);
    asked.remove();
    (await prepareTemplate({ ...base, yes: true })).remove();
  });

  it('refuses names that are not templates', async () => {
    const fetch = registry({
      forest: {
        name: 'forest',
        package: 'blacklight-assets-forest',
        version: '1.0.0',
        kind: 'assets',
      },
      http: { name: 'http', package: '@blacklight/module-http', version: '1.0.0' },
    });
    const base = { bundled: ['empty'], registry: 'http://m', fetch };
    await expect(prepareTemplate({ ...base, template: 'forest' })).rejects.toThrow(
      '"forest" is an assets in the market, not a game template; add it to a game with `blacklight add forest`.',
    );
    await expect(prepareTemplate({ ...base, template: 'http' })).rejects.toThrow(/is a module/);
    await expect(prepareTemplate({ ...base, template: 'nothing' })).rejects.toThrow(
      /Unknown template "nothing": it is neither bundled \(empty\) nor in the market/,
    );
    const githubUrl = githubRepo('me/not-a-template', 'v1.0.0', { assets: 'x' });
    await expect(
      prepareTemplate({ ...base, template: 'github:me/not-a-template#v1.0.0', githubUrl }),
    ).rejects.toThrow(/github:me\/not-a-template#v1.0.0 is not a game template/);
  });
});
