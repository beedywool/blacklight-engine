// A pretend Rust side for the window in a plain browser: `pnpm dev:web` outside Tauri, the UI tests
// and the screenshots. Never in a build (main.ts imports it in development only). The state is in
// memory; `?empty` starts with no projects, `?offline` makes the network lists fail.
import { mockIPC } from '@tauri-apps/api/mocks';
import { emit } from '@tauri-apps/api/event';
import type {
  EngineRelease,
  HubProject,
  HubSettings,
  RegistryModule,
  TaskInfo,
  TaskKind,
  TemplateInfo,
} from '../api';

const params = new URLSearchParams(location.search);
const now = Date.now();
const HOUR = 3_600_000;

// The official modules' own icons, as the Rust side hands them over (data: URLs).
const svg = (text: string) => `data:image/svg+xml;base64,${btoa(text)}`;
const officialIcons = import.meta.glob('../../../modules/*/icon.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const iconOf = (name: string) => {
  const text = officialIcons[`../../../modules/${name}/icon.svg`];
  return text ? svg(text) : undefined;
};

const projects: HubProject[] = params.has('empty')
  ? []
  : [
      {
        id: 'numx',
        path: '/home/you/Documents/numx-blacklight/game',
        name: 'NumX',
        engine: { kind: 'vendored', version: '1.4.0' },
        scenes: 14,
        objects: 37,
        plugins: [
          {
            name: 'http',
            package: '@blacklight/module-http',
            enabled: true,
            installed: true,
            icon: iconOf('http'),
          },
          {
            name: 'accounts-oidc',
            package: '@blacklight/module-accounts-oidc',
            enabled: true,
            installed: true,
            icon: iconOf('accounts-oidc'),
          },
        ],
        content: [],
        packageManager: 'pnpm',
        installed: true,
        missing: false,
        addedAt: now - 30 * 24 * HOUR,
        openedAt: now - HOUR,
      },
      {
        id: 'party',
        path: '/home/you/Blacklight Projects/party-night',
        name: 'Party Night',
        engine: { kind: 'release', version: '1.6.0' },
        scenes: 11,
        objects: 24,
        plugins: [
          {
            name: 'http',
            package: '@blacklight/module-http',
            enabled: true,
            installed: true,
            icon: iconOf('http'),
          },
        ],
        content: [
          {
            name: 'kenney-ui',
            kind: 'assets',
            source: 'blacklight-assets-kenney-ui',
            version: '2.1.0',
            files: ['assets/kenney-ui'],
          },
          {
            name: 'mii-pack',
            kind: 'assets',
            source: 'github:someone/mii-pack#v1.2.0',
            version: '1.2.0',
            files: ['assets/mii-pack'],
          },
        ],
        packageManager: 'pnpm',
        installed: true,
        missing: false,
        addedAt: now - 5 * 24 * HOUR,
      },
      {
        id: 'novel',
        path: '/home/you/Blacklight Projects/rain-letters',
        name: 'Rain Letters',
        engine: { kind: 'release', version: '1.5.0' },
        scenes: 4,
        objects: 6,
        plugins: [],
        content: [],
        packageManager: 'pnpm',
        installed: false,
        missing: false,
        addedAt: now - 2 * 24 * HOUR,
      },
    ];

const releases: EngineRelease[] = ['1.6.0', '1.5.0', '1.4.0', '1.3.0'].map((version, i) => ({
  version,
  date: new Date(now - i * 9 * 24 * HOUR).toISOString(),
  url: `https://github.com/beedywool/blacklight-engine/releases/tag/v${version}`,
  notes:
    i === 0
      ? 'Scene preview in VS Code, Go to Scene in Live Objects, previews never leave their scene.\n\nUpgrade a game: `pnpm blacklight upgrade 1.6.0`.'
      : `Fixes and improvements of ${version}.`,
  prerelease: false,
}));

const registry: RegistryModule[] = [
  [
    'accounts-oidc',
    'Player accounts over OpenID Connect (authorization code + PKCE), BlackLight SSO preset.',
    ['web', 'desktop', 'mobile'],
    ['network', 'accounts'],
  ],
  [
    'achievements',
    'Achievements and leaderboards: Steam, Game Center, Google Play Games.',
    ['web', 'desktop', 'mobile'],
    ['network'],
  ],
  [
    'cloud-save',
    'Cloud saves on the reference server or Steam Cloud, with conflict resolution.',
    ['web', 'desktop', 'mobile'],
    ['network', 'storage'],
  ],
  ['http', 'HTTP requests with an offline queue.', ['web', 'desktop', 'mobile'], ['network']],
  [
    'sqlite',
    'Local SQLite databases: sql.js, better-sqlite3, Capacitor SQLite.',
    ['web', 'desktop', 'mobile'],
    ['storage', 'native'],
  ],
  [
    'telemetry',
    'Opt-in telemetry and crash reports, sent with the Sentry protocol.',
    ['web', 'desktop', 'mobile'],
    ['telemetry'],
  ],
  ['steam-overlay', 'Steam overlay and rich presence.', ['desktop'], ['native']],
].map(([name, description, platforms, permissions]) => {
  const official = name !== 'steam-overlay';
  return {
    name: name as string,
    package: official
      ? `@blacklight/module-${name as string}`
      : `blacklight-module-${name as string}`,
    version: '1.6.0',
    description: description as string,
    platforms: platforms as string[],
    permissions: permissions as string[],
    official,
    kind: 'module' as const,
    tier: official ? ('official' as const) : ('verified' as const),
    hasPreview: false,
    repository: 'https://github.com/beedywool/blacklight-engine',
    license: 'MIT',
    icon: iconOf(name as string),
  };
});

// Market items beyond the modules: asset packs, objects and templates, verified and community.
// Their screenshots are drawn here (the Rust side reads real ones from the registry).
const scene = (sky: string, ground: string, extra: string) =>
  svg(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="${sky}"/><rect y="128" width="320" height="52" fill="${ground}"/>${extra}</svg>`,
  );
const previews: Record<string, string> = {
  'kenney-ui': scene(
    '#2b2d42',
    '#1d1e2c',
    '<rect x="40" y="40" width="110" height="34" rx="10" fill="#8d99ae"/><rect x="40" y="84" width="110" height="34" rx="10" fill="#edf2f4"/><circle cx="220" cy="80" r="34" fill="#ef233c"/>',
  ),
  'mii-pack': scene(
    '#3a3a3a',
    '#262626',
    '<circle cx="90" cy="86" r="30" fill="#f2d0a4"/><circle cx="160" cy="86" r="30" fill="#c99b72"/><circle cx="230" cy="86" r="30" fill="#8a5a3b"/>',
  ),
  'dungeon-crawler': scene(
    '#1b1b2f',
    '#3c2a21',
    '<rect x="60" y="60" width="40" height="68" fill="#6b4f3a"/><rect x="220" y="70" width="40" height="58" fill="#6b4f3a"/><circle cx="160" cy="108" r="14" fill="#e8c547"/>',
  ),
  'rhythm-starter': scene(
    '#240046',
    '#10002b',
    '<rect x="70" y="30" width="30" height="98" rx="6" fill="#c77dff"/><rect x="130" y="60" width="30" height="68" rx="6" fill="#e0aaff"/><rect x="190" y="45" width="30" height="83" rx="6" fill="#9d4edd"/>',
  ),
};
const marketItem = (
  item: Pick<RegistryModule, 'name' | 'kind' | 'tier' | 'description'> & Partial<RegistryModule>,
): RegistryModule => ({
  package: `blacklight-${item.kind}-${item.name}`,
  version: '1.0.0',
  platforms: [],
  permissions: [],
  official: false,
  license: 'MIT',
  hasPreview: item.name in previews,
  source: { type: 'npm', package: `blacklight-${item.kind}-${item.name}` },
  ...item,
});
registry.push(
  marketItem({
    name: 'kenney-ui',
    kind: 'assets',
    tier: 'verified',
    description: 'Buttons, panels and input prompts in four colours, CC0.',
    version: '2.1.0',
    repository: 'https://github.com/example/blacklight-assets-kenney-ui',
  }),
  marketItem({
    name: 'door-switch',
    kind: 'object',
    tier: 'verified',
    description: 'A door and a floor switch that opens it, with their behaviors.',
    version: '1.3.0',
    repository: 'https://github.com/example/blacklight-object-door-switch',
  }),
  marketItem({
    name: 'dungeon-crawler',
    kind: 'template',
    tier: 'verified',
    description: 'Rooms, keys and a turn-based fight: a top-down dungeon to start from.',
    version: '1.1.0',
    repository: 'https://github.com/example/blacklight-template-dungeon-crawler',
  }),
  marketItem({
    name: 'mii-pack',
    kind: 'assets',
    tier: 'community',
    description: 'Round avatar faces in three skin tones, CC-BY-4.0.',
    version: '1.2.0',
    license: 'CC-BY-4.0',
    source: { type: 'github', repo: 'someone/mii-pack', ref: 'v1.2.0' },
    package: 'blacklight-assets-mii-pack',
    downloads: 310,
  }),
  marketItem({
    name: 'discord-presence',
    kind: 'module',
    tier: 'community',
    description: 'Shows the current scene as Discord rich presence on desktop.',
    version: '0.4.2',
    platforms: ['desktop'],
    permissions: ['native', 'network'],
    downloads: 820,
    repository: 'https://github.com/someone/blacklight-module-discord-presence',
  }),
  marketItem({
    name: 'wobbly-camera',
    kind: 'object',
    tier: 'community',
    description: 'A camera behavior that shakes and lags behind its target.',
    version: '0.2.0',
    downloads: 95,
  }),
  marketItem({
    name: 'rhythm-starter',
    kind: 'template',
    tier: 'community',
    description: 'A four-lane rhythm game with a chart format and a song select.',
    version: '0.9.0',
    downloads: 1240,
    repository: 'https://github.com/someone/blacklight-template-rhythm-starter',
  }),
);

const templates: TemplateInfo[] = [
  { name: 'empty', label: 'Empty', hint: 'One scene and nothing else.' },
  { name: 'platformer', label: 'Platformer', hint: 'A character that runs, jumps and collects.' },
  { name: 'persona-menu', label: 'Menus', hint: 'A title screen and a stylised pause menu.' },
  { name: 'visual-novel', label: 'Visual novel', hint: 'Ink dialogue with choices and portraits.' },
  {
    name: 'rpg',
    label: 'Role-playing game',
    hint: 'Towns, a quest, a party and turn-based battles.',
  },
  { name: '2d-with-3d', label: '2D with 3D', hint: 'glTF models between 2D layers.' },
  { name: 'party-game', label: 'Party game', hint: 'Up to 8 players, mini-games, online play.' },
];

let settings: HubSettings = { projectsDir: '/home/you/Blacklight Projects' };
const tasks = new Map<string, TaskInfo>();

const SCRIPTS: Record<TaskKind, (arg?: string) => string[]> = {
  install: () => [
    'Lockfile is up to date, resolution step is skipped',
    'Packages: +412',
    'Progress: resolved 412, reused 412, downloaded 0, added 412, done',
    'Done in 3.1s',
  ],
  dev: () => [
    '',
    '  VITE v8.3.5  ready in 412 ms',
    '',
    '  ➜  Local:   http://localhost:5173/',
    '  ➜  Network: use --host to expose',
    '[blacklight] types written to .blacklight/types.d.ts',
  ],
  build: (t) => [
    `[blacklight] build --target ${t}`,
    'vite v8.3.5 building for production...',
    '✓ 214 modules transformed.',
    `dist/${t}/index.html          1.12 kB`,
    `dist/${t}/assets/index.js   812.40 kB │ gzip: 214.10 kB`,
    `✓ built in 6.42s`,
  ],
  add: (m) => [
    `[blacklight] Installing @blacklight/module-${m}`,
    'Packages: +1',
    `[blacklight] ${m} added to game.config.ts`,
  ],
  remove: (m) => [`[blacklight] ${m} removed from game.config.ts`, 'Packages: -1'],
  upgrade: (v) => [
    `[blacklight] Upgrading to ${v}`,
    'Packages: +0 -0 ~9',
    `[blacklight] Engine ${v}: every @blacklight package now points at its release.`,
  ],
  doctor: () => [
    '✓ Node 24.22.3',
    '✓ pnpm 12.16.1',
    '✓ game.config.ts',
    '✓ 14 scenes, 37 objects',
    '! assets/music/theme.ogg is 9.4 MB: consider a lower bitrate',
    'No problem found.',
  ],
};
const COMMAND: Record<TaskKind, (arg?: string) => string> = {
  install: () => 'pnpm install',
  dev: () => 'pnpm exec blacklight dev',
  build: (t) => `pnpm exec blacklight build --target ${t}`,
  add: (m) => `pnpm exec blacklight add ${m}`,
  remove: (m) => `pnpm exec blacklight remove ${m}`,
  upgrade: (v) => `pnpm exec blacklight upgrade ${v}`,
  doctor: () => 'pnpm exec blacklight doctor',
};

const itemOf = (name?: string) => registry.find((m) => m.name === name);
const copied = (name?: string) => ['assets', 'object'].includes(itemOf(name)?.kind ?? '');
/** What the CLI prints for an add or remove of copied content, and when it refuses. */
function contentScript(
  p: HubProject | undefined,
  kind: TaskKind,
  name: string,
  confirmed: boolean,
): { lines: string[]; fails: boolean } {
  const item = itemOf(name);
  const folder = item?.kind === 'object' ? `objects/${name}` : `assets/${name}`;
  if (kind === 'add') {
    if (item?.tier === 'community' && !confirmed)
      return {
        lines: [
          `Not reviewed: ${name} is listed automatically. Read its source before you use it.`,
          'Run again with --yes to add it anyway.',
        ],
        fails: true,
      };
    return {
      lines: [`[blacklight] Fetching ${item?.package ?? name}`, `[blacklight] Copied ${folder}/`],
      fails: false,
    };
  }
  // The pretend mii-pack was edited after it was copied: removing it asks for --force.
  if (name === 'mii-pack' && !confirmed)
    return {
      lines: [
        `blacklight: assets/mii-pack/faces.png changed since ${name} was added. Run blacklight remove ${name} --force to delete it anyway.`,
      ],
      fails: true,
    };
  const files = p?.content.find((c) => c.name === name)?.files ?? [folder];
  return { lines: files.map((f) => `[blacklight] Removed ${f}/`), fails: false };
}

function startTask(projectId: string, kind: TaskKind, arg?: string, confirmed = false): TaskInfo {
  for (const t of tasks.values())
    if (t.projectId === projectId && t.kind === kind && t.arg === arg && t.state === 'running')
      return t;
  const task: TaskInfo = {
    id: crypto.randomUUID(),
    projectId,
    kind,
    ...(arg && { arg }),
    command:
      COMMAND[kind](arg) +
      (confirmed && kind === 'add' ? ' --yes' : confirmed && kind === 'remove' ? ' --force' : ''),
    state: 'running',
    startedAt: Date.now(),
    output: '',
  };
  tasks.set(task.id, task);
  const p0 = projects.find((x) => x.id === projectId);
  const content =
    (kind === 'add' || kind === 'remove') &&
    (copied(arg) || p0?.content.some((c) => c.name === arg))
      ? contentScript(p0, kind, arg ?? '', confirmed)
      : undefined;
  const lines = content?.lines ?? SCRIPTS[kind](arg);
  let i = 0;
  const step = () => {
    if (task.state !== 'running') return;
    if (i < lines.length) {
      task.output += `${lines[i++]}\n`;
      if (kind === 'dev' && task.output.includes('Local:')) task.url = 'http://localhost:5173/';
      void emit('hub:task', { ...task });
      setTimeout(step, 180);
      return;
    }
    if (kind === 'dev') return;
    task.endedAt = Date.now();
    if (content?.fails) {
      task.state = 'failed';
      task.exitCode = 1;
      void emit('hub:task', { ...task });
      return;
    }
    task.state = 'done';
    task.exitCode = 0;
    const p = projects.find((x) => x.id === projectId);
    if (p && content && kind === 'add' && arg) {
      const item = itemOf(arg);
      const kindOf = item?.kind === 'object' ? 'object' : 'assets';
      p.content.push({
        name: arg,
        kind: kindOf,
        source: item?.package,
        version: item?.version,
        files: [kindOf === 'object' ? `objects/${arg}` : `assets/${arg}`],
      });
      void emit('hub:task', { ...task });
      return;
    }
    if (p && kind === 'remove') p.content = p.content.filter((x) => x.name !== arg);
    if (p && kind === 'install') p.installed = true;
    if (p && kind === 'upgrade' && arg) p.engine = { kind: 'release', version: arg };
    if (p && kind === 'add' && arg)
      p.plugins.push({
        name: arg,
        package: itemOf(arg)?.package ?? `@blacklight/module-${arg}`,
        enabled: true,
        installed: true,
        icon: itemOf(arg)?.icon,
      });
    if (p && kind === 'remove') p.plugins = p.plugins.filter((x) => x.name !== arg);
    void emit('hub:task', { ...task });
  };
  setTimeout(step, 120);
  return { ...task };
}

function find(id: unknown): HubProject {
  const p = projects.find((x) => x.id === id);
  if (!p) throw 'This project is no longer in the hub. Add it again.';
  return p;
}

mockIPC(
  (cmd, payload) => {
    const a = (payload ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case 'version':
        return '1.6.0';
      case 'list_projects':
        return projects.map((p) => ({ ...p }));
      case 'get_project':
        return { ...find(a.id) };
      case 'add_project':
        return null;
      case 'remove_project': {
        const at = projects.findIndex((p) => p.id === a.id);
        if (at >= 0) projects.splice(at, 1);
        return null;
      }
      case 'templates':
        return templates;
      case 'create_project': {
        const r = a.request as {
          name: string;
          parent: string;
          template: string;
          engineVersion: string;
          confirmed?: boolean;
        };
        const market = registry.find((m) => m.name === r.template && m.kind === 'template');
        if (market?.tier === 'community' && !r.confirmed)
          throw `${r.template} is a community template nobody reviewed: run create-blacklight with --yes to use it.`;
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(r.name))
          throw 'Use letters, digits, dots, dashes or underscores for the folder name.';
        if (
          !templates.some((t) => t.name === r.template) &&
          !registry.some((m) => m.name === r.template && m.kind === 'template')
        )
          throw `Unknown template "${r.template}".`;
        const project: HubProject = {
          id: crypto.randomUUID(),
          path: `${r.parent}/${r.name}`,
          name: 'My Game',
          engine: { kind: 'release', version: r.engineVersion },
          scenes: 1,
          objects: 0,
          plugins: [],
          content: [],
          packageManager: 'pnpm',
          installed: false,
          missing: false,
          addedAt: Date.now(),
        };
        projects.unshift(project);
        return { project, task: startTask(project.id, 'install') };
      }
      case 'open_in_editor':
      case 'show_folder':
      case 'open_external':
        return null;
      case 'choose_folder':
        return settings.projectsDir;
      case 'releases':
        if (params.has('offline')) throw 'Cannot reach api.github.com: check the connection.';
        return releases;
      case 'registry':
        if (params.has('offline')) throw 'Cannot reach beedywool.github.io: check the connection.';
        return registry;
      case 'registry_preview':
        // A screenshot takes a moment to come, as from the network
        return new Promise((done) =>
          setTimeout(() => done(previews[a.name as string] ?? null), 300),
        );
      case 'tools':
        return params.has('missing-tools')
          ? { node: '24.22.3', git: '2.53.0' }
          : { node: '24.22.3', pnpm: '12.16.1', git: '2.53.0', code: '1.108.0' };
      case 'settings':
        return settings;
      case 'set_settings':
        settings = { ...settings, ...(a.settings as Partial<HubSettings>) };
        return settings;
      case 'run_task': {
        const p = find(a.projectId);
        const kind = a.kind as TaskKind;
        if (!['install', 'upgrade'].includes(kind) && !p.installed)
          throw 'Install the project first: its packages are missing.';
        return startTask(p.id, kind, (a.arg as string | null) ?? undefined, a.confirmed === true);
      }
      case 'stop_task': {
        const t = tasks.get(a.id as string);
        if (t && t.state === 'running') {
          t.state = 'stopped';
          t.endedAt = Date.now();
          void emit('hub:task', { ...t });
        }
        return null;
      }
      case 'tasks':
        return [...tasks.values()].map((t) => ({ ...t }));
      default:
        throw `Unknown command ${cmd}.`;
    }
  },
  { shouldMockEvents: true },
);
