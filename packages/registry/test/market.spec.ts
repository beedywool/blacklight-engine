import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { RegistryError } from '../src/index';
import {
  buildIndex,
  buildMarket,
  githubApi,
  latestSemverTag,
  localPackuments,
  npmDownloads,
  npmSearch,
  readBlocklist,
  readEntries,
  type GithubSource,
  type ModuleDetail,
  type NpmSearch,
  type PackageJson,
  type Packument,
  type RejectedReport,
} from '../src/index';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'blacklight-market-'));
  dirs.push(dir);
  return dir;
}

function moduleJson(name: string, extra: Partial<PackageJson> = {}): PackageJson {
  return {
    name: `blacklight-module-${name}`,
    version: '1.0.0',
    description: `The ${name} module.`,
    license: 'MIT',
    blacklight: { module: name, engine: '^1.0.0', platforms: ['web'], permissions: [] },
    ...extra,
  };
}

function contentJson(
  kind: 'assets' | 'object' | 'template',
  name: string,
  extra: Partial<PackageJson> = {},
): PackageJson {
  return {
    name: `blacklight-${kind}-${name}`,
    version: '1.0.0',
    description: `The ${name} ${kind}.`,
    license: 'MIT',
    blacklight: { [kind]: name, engine: '^1.0.0' },
    ...extra,
  };
}

function packuments(list: PackageJson[]): (name: string) => Promise<Packument | undefined> {
  return async (name) => {
    const pkg = list.find((p) => p.name === name);
    return pkg
      ? { name, 'dist-tags': { latest: pkg.version! }, versions: { [pkg.version!]: pkg } }
      : undefined;
  };
}

/** An index repository: entries/ and, when given, blocked.json. */
function indexRepo(entries: Record<string, unknown>[], blocked?: unknown): string {
  const root = temp();
  mkdirSync(join(root, 'entries'));
  for (const entry of entries) {
    writeFileSync(join(root, 'entries', `${String(entry.name)}.json`), JSON.stringify(entry));
  }
  if (blocked !== undefined) writeFileSync(join(root, 'blocked.json'), JSON.stringify(blocked));
  return join(root, 'entries');
}

function fakeGithub(
  repos: Record<string, { tags: string[]; pkg?: PackageJson }>,
  topic: string[] = [],
): GithubSource & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async search(t) {
      calls.push(`search ${t}`);
      return topic;
    },
    async tags(repo) {
      calls.push(`tags ${repo}`);
      const found = repos[repo];
      if (!found) throw new Error(`GitHub answered HTTP 404 for ${repo}`);
      return found.tags;
    },
    async packageJson(repo, ref) {
      calls.push(`package ${repo}@${ref}`);
      return repos[repo]?.pkg;
    },
  };
}

describe('verified entries', () => {
  it('lists a GitHub repository at its latest semver tag, preview on jsDelivr', async () => {
    const entries = indexRepo([{ name: 'pixel-forest', github: 'me/pixel-forest' }]);
    const github = fakeGithub({
      'me/pixel-forest': {
        tags: ['v1.0.0', 'v1.10.0', 'v2.0.0-beta.1', 'nightly'],
        pkg: contentJson('assets', 'pixel-forest', {
          license: 'CC-BY-4.0',
          blacklight: {
            assets: 'pixel-forest',
            engine: '^1.0.0',
            icon: 'icon.svg',
            preview: './media/preview.png',
          },
        }),
      },
    });
    const out = temp();
    const { index } = await buildMarket(entries, out, { github, packument: packuments([]) });
    expect(github.calls).toEqual(['tags me/pixel-forest', 'package me/pixel-forest@v1.10.0']);
    expect(index.modules[0]).toMatchObject({
      name: 'pixel-forest',
      package: 'blacklight-assets-pixel-forest',
      version: '1.10.0',
      kind: 'assets',
      tier: 'verified',
      official: false,
      source: { type: 'github', repo: 'me/pixel-forest', ref: 'v1.10.0' },
      repository: 'https://github.com/me/pixel-forest',
      platforms: [],
      permissions: [],
      icon: 'https://cdn.jsdelivr.net/gh/me/pixel-forest@v1.10.0/icon.svg',
      preview: 'https://cdn.jsdelivr.net/gh/me/pixel-forest@v1.10.0/media/preview.png',
    });
    expect(index.modules[0]!.tarball).toBeUndefined();
    const detail = JSON.parse(
      readFileSync(join(out, 'v1/modules/pixel-forest.json'), 'utf8'),
    ) as ModuleDetail;
    expect(Object.keys(detail.versions)).toEqual(['1.10.0']);
  });

  it('reports a repository without a release tag or with another name', async () => {
    const entries = indexRepo([
      { name: 'untagged', github: 'me/untagged' },
      { name: 'door', github: 'me/door' },
      { name: 'gone', github: 'me/gone' },
    ]);
    const github = fakeGithub({
      'me/untagged': { tags: ['main'] },
      'me/door': { tags: ['v1.0.0'], pkg: contentJson('object', 'gate') },
    });
    const issues = await buildMarket(entries, temp(), { github }).catch(
      (error: unknown) => (error as RegistryError).issues,
    );
    expect(issues).toEqual([
      'entries/door.json: blacklight-object-gate@1.0.0 declares the object "gate", not "door"',
      'entries/gone.json: could not read github:me/gone (GitHub answered HTTP 404 for me/gone)',
      'entries/untagged.json: me/untagged has no release tag such as v1.0.0: tag a version and push the tag',
    ]);
  });

  it('checks the shape of GitHub entries', () => {
    const entries = indexRepo([
      { name: 'both', package: 'blacklight-object-both', github: 'me/both' },
      { name: 'bad', github: 'not a repo' },
      { name: 'good', github: 'me/good' },
    ]);
    const { entries: read, issues } = readEntries(entries);
    expect(issues).toEqual([
      'entries/bad.json: `github` must be "owner/name" of a public GitHub repository',
      'entries/both.json: give `package` (npm) or `github` (a repository), not both',
    ]);
    expect(read).toEqual([{ name: 'good', github: 'me/good', package: 'github:me/good' }]);
  });

  it('copies the icon and preview of local packages of every kind', async () => {
    const packages = temp();
    for (const [kind, name] of [
      ['assets', 'forest'],
      ['object', 'door'],
      ['template', 'shmup'],
    ] as const) {
      const dir = join(packages, name);
      mkdirSync(dir);
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify(
          contentJson(kind, name, {
            blacklight: { [kind]: name, engine: '^1.0.0', icon: 'icon.svg', preview: 'shot.PNG' },
          }),
        ),
      );
      writeFileSync(join(dir, 'icon.svg'), `<svg id="${name}"/>`);
      writeFileSync(join(dir, 'shot.PNG'), `png ${name}`);
    }
    const entries = indexRepo([
      { name: 'forest', package: 'blacklight-assets-forest' },
      { name: 'door', package: 'blacklight-object-door' },
      { name: 'shmup', package: 'blacklight-template-shmup' },
    ]);
    const out = temp();
    const index = await buildIndex(entries, out, { packument: localPackuments([packages]) });
    expect(index.modules.map((m) => [m.name, m.kind, m.preview])).toEqual([
      ['door', 'object', 'previews/door.png'],
      ['forest', 'assets', 'previews/forest.png'],
      ['shmup', 'template', 'previews/shmup.png'],
    ]);
    expect(readFileSync(join(out, 'v1/previews/shmup.png'), 'utf8')).toBe('png shmup');
    expect(readFileSync(join(out, 'v1/icons/door.svg'), 'utf8')).toBe('<svg id="door"/>');
  });

  it('never lists a blocked package or repository', async () => {
    const entries = indexRepo(
      [
        { name: 'chat', package: 'blacklight-module-chat' },
        { name: 'spam', package: 'blacklight-module-spam' },
        { name: 'junk', github: 'Someone/Junk' },
      ],
      { packages: ['blacklight-module-spam'], repos: ['someone/junk'] },
    );
    const github = fakeGithub({});
    const index = await buildIndex(entries, temp(), {
      packument: packuments([moduleJson('chat'), moduleJson('spam')]),
    });
    expect(index.modules.map((m) => m.name)).toEqual(['chat']);
    expect(github.calls).toEqual([]);
  });

  it('reads blocked.json and refuses a malformed one', () => {
    const root = temp();
    expect(readBlocklist(join(root, 'blocked.json'))).toEqual({ packages: [], repos: [] });
    writeFileSync(join(root, 'blocked.json'), '{"packages": "x"}');
    expect(() => readBlocklist(join(root, 'blocked.json'))).toThrow(/blocked.json must be/);
    writeFileSync(join(root, 'blocked.json'), '{"repos": ["A/B"]}');
    expect(readBlocklist(join(root, 'blocked.json'))).toEqual({ packages: [], repos: ['a/b'] });
  });

  it('keeps the official blocklist valid', () => {
    const file = join(import.meta.dirname, '../index/blocked.json');
    expect(readBlocklist(file)).toEqual({ packages: [], repos: [] });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ packages: [], repos: [] });
  });
});

describe('community', () => {
  const npm: PackageJson[] = [
    moduleJson('chat'),
    moduleJson('chat-copy', { name: 'blacklight-module-chat-copy' }),
    contentJson('assets', 'forest', {
      blacklight: { assets: 'forest', engine: '^1.0.0', preview: 'preview.webp' },
    }),
    contentJson('assets', 'forest', { name: '@other/blacklight-assets-forest' }),
    contentJson('object', 'door', { license: 'GPL-3.0' }),
    moduleJson('needs', {
      blacklight: {
        module: 'needs',
        engine: '^1.0.0',
        platforms: ['web'],
        permissions: [],
        dependencies: ['ghost'],
      },
    }),
    moduleJson('spam'),
  ];
  const keywords: Record<string, { package: string; downloads?: number }[]> = {
    'blacklight-module': [
      { package: 'blacklight-module-chat', downloads: 900 },
      { package: 'blacklight-module-chat-copy' },
      { package: 'blacklight-module-needs' },
      { package: 'blacklight-module-spam' },
    ],
    'blacklight-assets': [
      { package: 'blacklight-assets-forest', downloads: 10 },
      { package: '@other/blacklight-assets-forest', downloads: 50 },
    ],
    'blacklight-object': [{ package: 'blacklight-object-door' }],
  };
  const search: NpmSearch = async (keyword) => {
    if (keyword === 'blacklight-template') throw new Error('HTTP 503');
    return keywords[keyword] ?? [];
  };

  it('lists valid packages and repositories, reports the others', async () => {
    const entries = indexRepo(
      [
        { name: 'chat', package: 'blacklight-module-chat' },
        // The npm copy of a verified repository is not listed twice.
      ],
      { packages: ['blacklight-module-spam'], repos: ['bad/actor'] },
    );
    const github = fakeGithub(
      {
        'me/shmup': {
          tags: ['v0.2.0', 'v0.1.0'],
          pkg: contentJson('template', 'shmup', { version: '0.1.0' }),
        },
        'me/nothing': { tags: [] },
        'me/chat-fork': {
          tags: ['v1.0.0'],
          pkg: moduleJson('chat', { name: 'blacklight-module-chat' }),
        },
        'bad/actor': { tags: ['v1.0.0'], pkg: moduleJson('actor') },
      },
      ['me/shmup', 'me/nothing', 'me/chat-fork', 'bad/actor', 'me/shmup'],
    );
    const out = temp();
    const { index, rejected } = await buildMarket(entries, out, {
      packument: packuments(npm),
      github,
      search,
      downloads: async (name) => (name === 'blacklight-module-chat-copy' ? 3 : undefined),
      community: true,
      now: new Date('2026-12-15T00:00:00Z'),
    });
    expect(index.modules.map((m) => [m.name, m.package, m.tier, m.downloads])).toEqual([
      ['chat', 'blacklight-module-chat', 'verified', undefined],
      ['chat-copy', 'blacklight-module-chat-copy', 'community', 3],
      ['forest', '@other/blacklight-assets-forest', 'community', 50],
      ['shmup', 'blacklight-template-shmup', 'community', undefined],
    ]);
    const shmup = index.modules.find((m) => m.name === 'shmup')!;
    expect(shmup.version).toBe('0.2.0');
    expect(shmup.source).toEqual({ type: 'github', repo: 'me/shmup', ref: 'v0.2.0' });
    expect(index.modules.find((m) => m.name === 'forest')!.preview).toBeUndefined();
    expect(rejected).toEqual([
      { reason: 'npm search for keywords:blacklight-template failed: HTTP 503' },
      {
        package: 'blacklight-object-door',
        reason: expect.stringMatching(/^blacklight-object-door@1.0.0: `license` must be MIT/),
      },
      {
        repo: 'me/nothing',
        reason: 'me/nothing has no release tag such as v1.0.0: tag a version and push the tag',
      },
      {
        package: 'blacklight-assets-forest',
        reason:
          'the name "forest" is already listed; rename the assets (package name and `blacklight.assets`)',
      },
      {
        package: 'blacklight-module-needs',
        reason: 'depends on "ghost", which the index does not list',
      },
    ]);
    const report = JSON.parse(
      readFileSync(join(out, 'v1/rejected.json'), 'utf8'),
    ) as RejectedReport;
    expect(report).toEqual({ generatedAt: '2026-12-15T00:00:00.000Z', rejected });
    expect(github.calls).not.toContain('tags bad/actor');
  });

  it('leaves the Community tier out without --community', async () => {
    const entries = indexRepo([{ name: 'chat', package: 'blacklight-module-chat' }]);
    const out = temp();
    const { index, rejected } = await buildMarket(entries, out, {
      packument: packuments(npm),
      search: () => Promise.reject(new Error('not called')),
    });
    expect(index.modules.map((m) => m.name)).toEqual(['chat']);
    expect(rejected).toEqual([]);
    expect(() => readFileSync(join(out, 'v1/rejected.json'))).toThrow();
  });
});

describe('remote sources', () => {
  it('pages through the npm search', async () => {
    const urls: string[] = [];
    const search = npmSearch({
      fetch: (async (url: string) => {
        urls.push(url);
        const from = Number(new URL(url).searchParams.get('from'));
        const objects = Array.from({ length: from === 0 ? 250 : 3 }, (_, i) => ({
          package: { name: `blacklight-assets-p${from + i}` },
          ...(i === 0 ? { downloads: { monthly: 7, weekly: 2 } } : {}),
        }));
        return Response.json({ objects, total: 253 });
      }) as typeof fetch,
    });
    const found = await search('blacklight-assets');
    expect(found).toHaveLength(253);
    expect(found[0]).toEqual({ package: 'blacklight-assets-p0', downloads: 7 });
    expect(found[1]).toEqual({ package: 'blacklight-assets-p1' });
    expect(urls).toEqual([
      'https://registry.npmjs.org/-/v1/search?text=keywords:blacklight-assets&size=250&from=0',
      'https://registry.npmjs.org/-/v1/search?text=keywords:blacklight-assets&size=250&from=250',
    ]);
  });

  it('reads npm downloads, undefined when npm fails', async () => {
    const downloads = npmDownloads({
      fetch: (async (url: string) =>
        url.endsWith('/ok')
          ? Response.json({ downloads: 42 })
          : new Response('', { status: 404 })) as typeof fetch,
    });
    expect(await downloads('ok')).toBe(42);
    expect(await downloads('missing')).toBeUndefined();
  });

  it('calls GitHub with the token and reads raw package.json files', async () => {
    const calls: { url: string; auth?: string }[] = [];
    const github = githubApi({
      token: 'secret',
      fetch: (async (url: string, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        calls.push({ url, ...(headers.authorization ? { auth: headers.authorization } : {}) });
        if (url.includes('/search/')) {
          return Response.json({
            total_count: 3,
            items: [
              { full_name: 'me/a' },
              { full_name: 'me/old', archived: true },
              { full_name: 'me/b' },
            ],
          });
        }
        if (url.endsWith('/tags?per_page=100')) return Response.json([{ name: 'v1.0.0' }]);
        if (url.includes('missing')) return new Response('', { status: 404 });
        return Response.json({ name: 'blacklight-object-a' });
      }) as typeof fetch,
    });
    expect(await github.search('blacklight-plugin')).toEqual(['me/a', 'me/b']);
    expect(await github.tags('me/a')).toEqual(['v1.0.0']);
    expect(await github.packageJson('me/a', 'v1.0.0')).toEqual({ name: 'blacklight-object-a' });
    expect(await github.packageJson('me/missing', 'v1.0.0')).toBeUndefined();
    expect(calls).toEqual([
      {
        url: 'https://api.github.com/search/repositories?q=topic%3Ablacklight-plugin&per_page=100&page=1',
        auth: 'Bearer secret',
      },
      { url: 'https://api.github.com/repos/me/a/tags?per_page=100', auth: 'Bearer secret' },
      {
        url: 'https://raw.githubusercontent.com/me/a/v1.0.0/package.json',
        auth: 'Bearer secret',
      },
      {
        url: 'https://raw.githubusercontent.com/me/missing/v1.0.0/package.json',
        auth: 'Bearer secret',
      },
    ]);
  });

  it('picks the latest release tag', () => {
    expect(latestSemverTag(['v1.0.0', 'v1.10.0', 'v2.0.0-beta.1', 'nightly', '1.9.0'])).toBe(
      'v1.10.0',
    );
    expect(latestSemverTag(['main'])).toBeUndefined();
  });
});

describe('official deployment', () => {
  it('rebuilds the index daily with the Community tier', () => {
    const workflow = readFileSync(
      join(import.meta.dirname, '../../../.github/workflows/pages.yml'),
      'utf8',
    );
    expect(workflow).toMatch(/schedule:\n\s+- cron: '[^']+'/);
    expect(workflow).toContain("github.event_name == 'schedule'");
    expect(workflow).toContain('$community');
    expect(workflow).toContain('GITHUB_TOKEN: ${{ github.token }}');
  });
});
