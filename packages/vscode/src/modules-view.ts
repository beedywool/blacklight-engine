import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import * as vscode from 'vscode';
import { setConfigValue } from './core/config';
import { cliCommand, gameModules, type ModuleEntry, type ModuleSource } from './core/modules';

export { cliCommand };
import { CONFIG_FILES } from './core/project';
import { gameRoot, guarded } from './game';
import type { LiveGame } from './live';

/** What the running game says about a module (the `modules` debug method of @blacklight/core). */
export interface LiveModule {
  name: string;
  version: string;
  state: 'ready' | 'unavailable' | 'failed';
  reason?: string;
  setupMs?: number;
  api: string[];
}

/** A node of the Plugins view. */
export type PluginNode =
  | { kind: 'message'; text: string; icon?: string; command?: vscode.Command }
  | { kind: 'module'; module: ModuleEntry; live?: LiveModule }
  | { kind: 'detail'; label: string; value: string; icon: string; command?: vscode.Command };

/** Official modules offered by "Add Module…", as in the engine's docs (guide/modules.md). */
export const OFFICIAL_MODULES: { name: string; detail: string }[] = [
  { name: 'http', detail: 'JSON requests, timeouts, offline queue' },
  { name: 'sqlite', detail: 'Local SQLite on every platform' },
  { name: 'cloud-save', detail: 'Save slots on the reference server or Steam Cloud' },
  { name: 'accounts-oidc', detail: 'Player sign-in over OpenID Connect' },
  { name: 'achievements', detail: 'Steam, Game Center, Play Games or the reference server' },
  { name: 'telemetry', detail: 'Opt-in crash reports and usage events' },
  { name: 'discord', detail: 'Discord Rich Presence on desktop' },
];

const SOURCE_LABEL: Record<ModuleSource, string> = {
  official: 'official',
  registry: 'registry',
  folder: 'local folder',
  git: 'git',
  tarball: 'tarball',
  workspace: 'workspace',
  game: 'game module',
  missing: 'not installed',
};

/** Scheme of the URIs that carry a module's status to {@link ModuleDecorations}. */
export const MODULE_SCHEME = 'blacklight-module';

/** A module's status, as its decoration shows it. */
export type ModuleStatus = 'ready' | 'failed' | 'problem' | 'unavailable' | 'disabled' | 'idle';

export function moduleStatus(m: ModuleEntry, live: LiveModule | undefined): ModuleStatus {
  if (live?.state === 'failed' || m.source === 'missing' || m.engineOk === false) return 'failed';
  if (m.problems.length > 0) return 'problem';
  if (!m.enabled) return 'disabled';
  if (live?.state === 'unavailable') return 'unavailable';
  if (live?.state === 'ready') return 'ready';
  return 'idle';
}

const DECORATIONS: Record<ModuleStatus, vscode.FileDecoration | undefined> = {
  ready: new vscode.FileDecoration(
    '✓',
    'Running in the game',
    new vscode.ThemeColor('testing.iconPassed'),
  ),
  failed: new vscode.FileDecoration(
    '!',
    'Failed or not installed',
    new vscode.ThemeColor('list.errorForeground'),
  ),
  problem: new vscode.FileDecoration(
    '!',
    'Needs attention',
    new vscode.ThemeColor('list.warningForeground'),
  ),
  unavailable: new vscode.FileDecoration(
    '–',
    'Not available on this platform',
    new vscode.ThemeColor('disabledForeground'),
  ),
  disabled: new vscode.FileDecoration(
    undefined,
    'Not enabled in game.config.ts',
    new vscode.ThemeColor('disabledForeground'),
  ),
  idle: undefined,
};

/** Badge and colour of each module in the Plugins view, from the status its URI carries. */
export class ModuleDecorations implements vscode.FileDecorationProvider {
  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== MODULE_SCHEME) return undefined;
    return DECORATIONS[uri.query as ModuleStatus];
  }
}

/**
 * The image of a module without its own: the official module's (copied from the module packages
 * into `media/modules/` at build, `media/module-<name>.svg` for those outside this repository),
 * else a puzzle piece.
 */
export function moduleImage(extension: vscode.Uri, name: string): vscode.Uri {
  for (const path of [`media/modules/${name}.svg`, `media/module-${name}.svg`]) {
    const file = vscode.Uri.joinPath(extension, path);
    if (existsSync(file.fsPath)) return file;
  }
  return vscode.Uri.joinPath(extension, 'media', 'module-default.svg');
}

/** Whether the game's installed CLI has `blacklight remove`. */
function cliCanRemove(root: string): boolean {
  const cli = join(root, 'node_modules', '@blacklight', 'cli', 'dist', 'cli.js');
  try {
    return /['"`]remove <module>/.test(readFileSync(cli, 'utf8'));
  } catch {
    return false;
  }
}

/** The Plugins view: the game's modules, where they come from and how they started. */
export class PluginsTree implements vscode.TreeDataProvider<PluginNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<PluginNode | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  /** Why the game did not start, from its `error` event. */
  startError: string | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly live: LiveGame,
    /** The extension's folder: the images of official modules and the default one. */
    private readonly extension: vscode.Uri,
  ) {
    this.disposables.push(this.changed);
    live.onDidChange(() => this.refresh());
  }

  /** Remembers the game's start error (the generated entry sends it) and shows it. */
  watchErrors(): void {
    const client = this.live.client;
    if (!client || (client as { watched?: boolean }).watched) return;
    (client as { watched?: boolean }).watched = true;
    client.onEvent((event) => {
      if (event.type === 'error') {
        this.startError = String((event.data as { message?: string } | undefined)?.message ?? '');
        this.refresh();
      } else if (event.type === 'hello') {
        this.startError = undefined;
        this.refresh();
      }
    });
  }

  refresh(): void {
    this.changed.fire(undefined);
  }

  /** The modules the running game reports, `undefined` when no game answers. */
  private async liveModules(root: string): Promise<LiveModule[] | undefined> {
    try {
      const client = await this.live.connect(vscode.Uri.file(root));
      this.watchErrors();
      const list = await client.request<unknown>('modules', {}, { timeout: 1500 });
      // A game on an older engine has no `modules` method, or answers something else.
      return Array.isArray(list) ? (list as LiveModule[]) : undefined;
    } catch {
      return undefined;
    }
  }

  getTreeItem(node: PluginNode): vscode.TreeItem {
    if (node.kind === 'message') {
      const item = new vscode.TreeItem(node.text);
      item.iconPath = new vscode.ThemeIcon(node.icon ?? 'info');
      item.tooltip = node.text;
      if (node.command) item.command = node.command;
      return item;
    }
    if (node.kind === 'detail') {
      const item = new vscode.TreeItem(node.label);
      item.description = node.value;
      item.tooltip = `${node.label}: ${node.value}`;
      item.iconPath = new vscode.ThemeIcon(node.icon);
      if (node.command) item.command = node.command;
      return item;
    }
    const { module: m, live } = node;
    const item = new vscode.TreeItem(m.name, vscode.TreeItemCollapsibleState.Collapsed);
    item.id = `module:${m.name}`;
    const state = live?.state ?? (m.enabled ? undefined : 'disabled');
    item.description = [
      m.version && `v${m.version}`,
      SOURCE_LABEL[m.source],
      state === 'disabled' ? 'not enabled' : state,
    ]
      .filter(Boolean)
      .join(' · ');
    // The module's own icon; its status is a badge and a colour on the name (ModuleDecorations).
    item.iconPath = m.icon ? vscode.Uri.file(m.icon) : moduleImage(this.extension, m.name);
    item.resourceUri = vscode.Uri.from({
      scheme: MODULE_SCHEME,
      path: `/${m.name}`,
      query: moduleStatus(m, live),
    });
    const tip = new vscode.MarkdownString(undefined, true);
    tip.appendMarkdown(`**${m.name}**${m.package ? ` · \`${m.package}\`` : ''}\n\n`);
    if (m.description) tip.appendMarkdown(`${m.description}\n\n`);
    if (live)
      tip.appendMarkdown(
        `In the game: **${live.state}**${live.reason ? ` (${live.reason})` : ''}\n\n`,
      );
    for (const p of m.problems) tip.appendMarkdown(`$(warning) ${p}\n\n`);
    item.tooltip = tip;
    item.contextValue = [
      'module',
      m.enabled ? 'enabled' : 'disabled',
      m.readme || m.folder ? 'hasFolder' : '',
      m.source === 'game' ? 'local' : 'package',
    ]
      .filter(Boolean)
      .join(' ');
    return item;
  }

  async getChildren(node?: PluginNode): Promise<PluginNode[]> {
    if (!node) {
      let root: string;
      try {
        root = gameRoot();
      } catch (error) {
        return [{ kind: 'message', text: (error as Error).message }];
      }
      const modules = gameModules(ts, root);
      const live = await this.liveModules(root);
      const nodes: PluginNode[] = [];
      if (this.startError)
        nodes.push({
          kind: 'message',
          text: `The game did not start: ${this.startError}`,
          icon: 'error',
        });
      if (modules.length === 0) {
        nodes.push({
          kind: 'message',
          text: 'No module yet. Add one: a database, HTTP, accounts, your own plugin…',
          icon: 'add',
          command: { command: 'blacklight.addModule', title: 'Add Module…' },
        });
        return nodes;
      }
      if (!live)
        nodes.push({
          kind: 'message',
          text: 'Start the game (`blacklight dev`) and open it to see how each module starts.',
          icon: 'debug-start',
        });
      for (const module of modules)
        nodes.push({ kind: 'module', module, live: live?.find((l) => l.name === module.name) });
      return nodes;
    }
    if (node.kind !== 'module') return [];
    const { module: m, live } = node;
    const details: PluginNode[] = [];
    const detail = (label: string, value: string, icon: string, command?: vscode.Command) =>
      details.push({ kind: 'detail', label, value, icon, ...(command && { command }) });
    if (live)
      detail(
        'Status',
        `${live.state}${live.reason ? `: ${live.reason}` : ''}${live.setupMs !== undefined ? ` · set up in ${live.setupMs} ms` : ''}`,
        live.state === 'ready' ? 'pass' : live.state === 'failed' ? 'error' : 'circle-slash',
      );
    for (const p of m.problems) detail('Problem', p, 'warning');
    if (m.package) detail('Package', `${m.package}${m.version ? `@${m.version}` : ''}`, 'package');
    detail('Source', `${SOURCE_LABEL[m.source]}${m.spec ? ` · ${m.spec}` : ''}`, 'repo');
    if (m.engine)
      detail(
        'Engine',
        `${m.engine}${m.engineOk === true ? ' · compatible' : m.engineOk === false ? ' · incompatible' : ''}`,
        m.engineOk === false ? 'error' : 'versions',
      );
    if (m.platforms) detail('Platforms', m.platforms.join(', '), 'device-desktop');
    if (m.permissions?.length) detail('Permissions', m.permissions.join(', '), 'shield');
    detail(
      'Config',
      m.enabled ? (m.configText ?? '{}').replace(/\s+/g, ' ') : 'not in game.config.ts',
      'settings-gear',
      m.enabled
        ? { command: 'blacklight.openModuleConfig', title: 'Open Config', arguments: [node] }
        : { command: 'blacklight.enableModule', title: 'Enable', arguments: [node] },
    );
    if (live?.api.length)
      detail('API', `game.modules.${m.name}: ${live.api.join(', ')}`, 'symbol-method');
    return details;
  }

  dispose(): void {
    for (const d of this.disposables.splice(0)) d.dispose();
  }
}

function moduleOf(node: PluginNode | undefined): ModuleEntry {
  if (node?.kind !== 'module') throw new Error('Pick a module in the Plugins view.');
  return node.module;
}

function configFile(root: string): string {
  const file = CONFIG_FILES.map((f) => join(root, f)).find(existsSync);
  if (!file) throw new Error(`No game.config.ts in ${root}.`);
  return file;
}

/** Sets or removes `modules.<name>` in game.config.ts as one undoable edit. */
async function editModules(
  root: string,
  name: string,
  value: Record<string, never> | undefined,
): Promise<void> {
  const document = await vscode.workspace.openTextDocument(configFile(root));
  const text = setConfigValue(ts, document.getText(), `modules.${name}`, value as never);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), text);
  await vscode.workspace.applyEdit(edit);
  await document.save();
}

/** Runs a CLI command in a terminal of the game folder. */
function runInTerminal(root: string, command: string): vscode.Terminal {
  const terminal =
    vscode.window.terminals.find((t) => t.name === 'Blacklight modules') ??
    vscode.window.createTerminal({ name: 'Blacklight modules', cwd: root });
  terminal.show();
  terminal.sendText(command);
  return terminal;
}

/** What "Add Module…" installs: a registry name, a folder, a .tgz, a git URL or an npm package. */
async function pickModuleSource(extension: vscode.Uri): Promise<string | undefined> {
  type Pick = vscode.QuickPickItem & { value?: string; ask?: 'folder' | 'tgz' | 'text' };
  const items: Pick[] = [
    { label: 'Official modules', kind: vscode.QuickPickItemKind.Separator },
    ...OFFICIAL_MODULES.map((m) => ({
      label: m.name,
      iconPath: moduleImage(extension, m.name),
      description: m.detail,
      value: m.name,
    })),
    { label: 'Other sources', kind: vscode.QuickPickItemKind.Separator },
    {
      label: '$(folder) From a folder…',
      description: 'a module package on this computer',
      ask: 'folder',
    },
    { label: '$(file-zip) From a .tgz file…', description: 'a packed module', ask: 'tgz' },
    {
      label: '$(repo) From Git, npm or the registry…',
      description: 'github:me/repo, git+ssh://…, blacklight-module-x, a registry name',
      ask: 'text',
    },
  ];
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: 'Module to add to the game',
    matchOnDescription: true,
  });
  if (!picked) return undefined;
  if (picked.value) return picked.value;
  if (picked.ask === 'folder' || picked.ask === 'tgz') {
    const chosen = await vscode.window.showOpenDialog({
      canSelectFiles: picked.ask === 'tgz',
      canSelectFolders: picked.ask === 'folder',
      ...(picked.ask === 'tgz' && { filters: { 'Packed module': ['tgz'] } }),
      openLabel: 'Add Module',
    });
    return chosen?.[0]?.fsPath;
  }
  return vscode.window.showInputBox({
    prompt: 'Module to add: a registry name, a package, a folder, a .tgz or a git source',
    placeHolder: 'sqlite · blacklight-module-chat · ../my-module · github:me/my-module',
    validateInput: (text) => (text.trim() ? undefined : 'Type where the module comes from.'),
  });
}

/** The Plugins view and its commands. */
export function registerPlugins(context: vscode.ExtensionContext, live: LiveGame): PluginsTree {
  const tree = new PluginsTree(live, context.extensionUri);
  const view = vscode.window.createTreeView('blacklight.modules', {
    treeDataProvider: tree,
    showCollapseAll: true,
  });
  const watcher = vscode.workspace.createFileSystemWatcher(
    '**/{game.config.ts,game.config.js,package.json}',
  );
  const refresh = () => tree.refresh();
  context.subscriptions.push(
    tree,
    view,
    vscode.window.registerFileDecorationProvider(new ModuleDecorations()),
    watcher,
    watcher.onDidChange(refresh),
    watcher.onDidCreate(refresh),
    watcher.onDidDelete(refresh),
    vscode.window.onDidCloseTerminal((t) => t.name === 'Blacklight modules' && refresh()),
    vscode.commands.registerCommand('blacklight.refreshModules', refresh),
    vscode.commands.registerCommand(
      'blacklight.addModule',
      guarded(async (source?: unknown) => {
        const root = gameRoot();
        // The view title button passes its own argument: only a string names a source.
        const value =
          (typeof source === 'string' ? source : undefined) ??
          (await pickModuleSource(context.extensionUri));
        if (!value) return undefined;
        const command = cliCommand(root, ['add', value.trim()]);
        runInTerminal(root, command);
        return command;
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.removeModule',
      guarded(async (node?: PluginNode, confirmed?: boolean) => {
        const m = moduleOf(node);
        const root = gameRoot();
        if (!confirmed) {
          const answer = await vscode.window.showWarningMessage(
            `Remove the "${m.name}" module from the game?`,
            {
              modal: true,
              detail: m.package
                ? `Its entry in game.config.ts goes, and ${m.package} is uninstalled.`
                : `Its entry in game.config.ts goes; modules/${m.name} stays on disk.`,
            },
            'Remove',
          );
          if (answer !== 'Remove') return undefined;
        }
        if (m.package && cliCanRemove(root)) {
          const command = cliCommand(root, ['remove', m.name]);
          runInTerminal(root, command);
          return command;
        }
        if (m.enabled) await editModules(root, m.name, undefined);
        if (m.package) {
          const pm = existsSync(join(root, 'pnpm-lock.yaml'))
            ? 'pnpm remove'
            : existsSync(join(root, 'yarn.lock'))
              ? 'yarn remove'
              : existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb'))
                ? 'bun remove'
                : 'npm uninstall';
          runInTerminal(root, `${pm} ${m.package}`);
        }
        tree.refresh();
        return m.name;
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.enableModule',
      guarded(async (node?: PluginNode) => {
        const m = moduleOf(node);
        await editModules(gameRoot(), m.name, {});
        tree.refresh();
        return m.name;
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.openModuleConfig',
      guarded(async (node?: PluginNode) => {
        const m = moduleOf(node);
        const document = await vscode.workspace.openTextDocument(configFile(gameRoot()));
        const line = m.configLine ?? 0;
        await vscode.window.showTextDocument(document, {
          selection: new vscode.Range(line, 0, line, 0),
        });
        return line;
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.openModuleReadme',
      guarded(async (node?: PluginNode) => {
        const m = moduleOf(node);
        if (m.readme) {
          await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(m.readme));
          return m.readme;
        }
        const file =
          m.folder && join(m.folder, m.source === 'game' ? `${m.name}.module.ts` : 'package.json');
        if (!file || !existsSync(file))
          throw new Error(`${m.name} has no README or package.json to open.`);
        await vscode.window.showTextDocument(vscode.Uri.file(file));
        return file;
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.revealModule',
      guarded(async (node?: PluginNode) => {
        const m = moduleOf(node);
        if (!m.folder) throw new Error(`${m.name} is not installed.`);
        const uri = vscode.Uri.file(m.folder);
        // node_modules is often hidden from the explorer: the file manager shows it anyway.
        if (vscode.workspace.getWorkspaceFolder(uri) && !m.folder.includes('node_modules'))
          await vscode.commands.executeCommand('revealInExplorer', uri);
        else await vscode.commands.executeCommand('revealFileInOS', uri);
        return m.folder;
      }),
    ),
  );
  return tree;
}
