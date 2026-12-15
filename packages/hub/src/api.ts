// What the window may ask the hub's Rust side, and the shapes it gets back (src-tauri/core/src/types.rs
// serialises the same fields). The window reaches nothing else: capabilities/main.json allows these
// commands and the task events only, and the Rust side checks every argument again.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

/** Which engine a project runs on, read from its `@blacklight/core` dependency. */
export type EngineRef =
  /** A GitHub release of the engine. */
  | { kind: 'release'; version: string }
  /** Tarballs copied into the project (`file:../vendor/blacklight-core-1.4.0.tgz`). */
  | { kind: 'vendored'; version?: string }
  /** A local engine checkout (`link:` or `workspace:`). */
  | { kind: 'local' }
  | { kind: 'unknown' };

export interface InstalledPlugin {
  /** Module name, as `blacklight add <name>` takes it. */
  name: string;
  package?: string;
  /** Listed under `modules` in game.config.ts. */
  enabled: boolean;
  /** Its package is a dependency of the project. */
  installed: boolean;
  /** Its `blacklight.icon` from `node_modules`, as a `data:` URL. */
  icon?: string;
}

/** What a market item is. */
export type ItemKind = 'module' | 'assets' | 'object' | 'template';
/** How far the market vouches for an item. */
export type Tier = 'official' | 'verified' | 'community';

/** An asset pack or objects copied into a game (`blacklight.content` of its package.json). */
export interface CopiedContent {
  name: string;
  kind: 'assets' | 'object';
  /** The npm package or GitHub spec it came from. */
  source?: string;
  version?: string;
  /** The folders it copied, relative to the game folder. */
  files: string[];
}

export type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun';

export interface HubProject {
  id: string;
  /** The game folder: the one holding game.config.ts. */
  path: string;
  name: string;
  engine: EngineRef;
  scenes: number;
  objects: number;
  plugins: InstalledPlugin[];
  content: CopiedContent[];
  packageManager: PackageManager;
  /** node_modules exists. */
  installed: boolean;
  /** The folder or its game.config.ts is gone. */
  missing: boolean;
  addedAt: number;
  openedAt?: number;
}

export interface TemplateInfo {
  name: string;
  label: string;
  hint: string;
}

export interface EngineRelease {
  version: string;
  /** ISO date. */
  date: string;
  url: string;
  /** Markdown. */
  notes: string;
  prerelease: boolean;
}

export interface RegistryModule {
  name: string;
  kind: ItemKind;
  tier: Tier;
  source?: { type: 'npm'; package: string } | { type: 'github'; repo: string; ref: string };
  package: string;
  version: string;
  description: string;
  platforms: string[];
  permissions: string[];
  official: boolean;
  repository?: string;
  license: string;
  /** The plugin's image as a `data:` URL (the window loads no image from the internet). */
  icon?: string;
  /** A screenshot can be read with `hub.registryPreview(name)`. */
  hasPreview: boolean;
  /** npm downloads of the last month. */
  downloads?: number;
}

export type TaskKind = 'install' | 'dev' | 'build' | 'add' | 'remove' | 'upgrade' | 'doctor';

export interface TaskInfo {
  id: string;
  projectId: string;
  kind: TaskKind;
  /** The target of a build, the plugin of add/remove, the version of upgrade. */
  arg?: string;
  /** As typed in a terminal. */
  command: string;
  state: 'running' | 'done' | 'failed' | 'stopped';
  startedAt: number;
  endedAt?: number;
  exitCode?: number;
  /** The last part of its output. */
  output: string;
  /** For `dev`: the running game's page. */
  url?: string;
}

export interface ToolStatus {
  node?: string;
  pnpm?: string;
  git?: string;
  code?: string;
}

export interface HubSettings {
  projectsDir: string;
}

export interface CreateRequest {
  name: string;
  parent: string;
  template: string;
  engineVersion: string;
  /** Yes to a community template nobody reviewed (`create-blacklight --yes`). */
  confirmed?: boolean;
}

/** Build targets, as `blacklight build --target` takes them. */
export const TARGETS = ['web', 'win', 'mac', 'linux', 'android', 'ios', 'steam'] as const;
export type Target = (typeof TARGETS)[number];

/** Every command of the Rust side, one method each. */
export const hub = {
  version: () => invoke<string>('version'),
  listProjects: () => invoke<HubProject[]>('list_projects'),
  getProject: (id: string) => invoke<HubProject>('get_project', { id }),
  /** Asks for a folder when `path` is left out; `null` when the dialog is cancelled. */
  addProject: (path?: string) => invoke<HubProject | null>('add_project', { path: path ?? null }),
  removeProject: (id: string) => invoke<void>('remove_project', { id }),
  templates: () => invoke<TemplateInfo[]>('templates'),
  createProject: (request: CreateRequest) =>
    invoke<{ project: HubProject; task: TaskInfo }>('create_project', { request }),
  openInEditor: (id: string) => invoke<void>('open_in_editor', { id }),
  showFolder: (id: string) => invoke<void>('show_folder', { id }),
  openExternal: (url: string) => invoke<void>('open_external', { url }),
  chooseFolder: (start?: string) =>
    invoke<string | null>('choose_folder', { start: start ?? null }),
  releases: () => invoke<EngineRelease[]>('releases'),
  registry: () => invoke<RegistryModule[]>('registry'),
  tools: () => invoke<ToolStatus>('tools'),
  settings: () => invoke<HubSettings>('settings'),
  setSettings: (settings: Partial<HubSettings>) =>
    invoke<HubSettings>('set_settings', { settings }),
  /** A market item's screenshot as a `data:` URL, `null` when it has none. */
  registryPreview: (name: string) => invoke<string | null>('registry_preview', { name }),
  /** `confirmed`: add a community item (`--yes`) or remove changed copied content (`--force`). */
  runTask: (projectId: string, kind: TaskKind, arg?: string, confirmed = false) =>
    invoke<TaskInfo>('run_task', { projectId, kind, arg: arg ?? null, confirmed }),
  stopTask: (id: string) => invoke<void>('stop_task', { id }),
  tasks: () => invoke<TaskInfo[]>('tasks'),
  /** Every change of a task (new output, end). Resolves to the function that stops listening. */
  onTask: (listener: (task: TaskInfo) => void) =>
    listen<TaskInfo>('hub:task', (e) => listener(e.payload)),
};

export type Hub = typeof hub;
