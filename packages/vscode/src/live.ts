import { join } from 'node:path';
import * as vscode from 'vscode';
import { DebugClient, readDevServer, type DevServerInfo } from './core/debug-client';
import { resolveLaunch, type BlacklightLaunch } from './core/launch';
import { listObjects, listScenes } from './core/project';
import { gameRoot, guarded } from './game';

/** Connection to the games of the running dev server (one at a time). */
export class LiveGame implements vscode.Disposable {
  client: DebugClient | undefined;
  info: DevServerInfo | undefined;
  root: string | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  /** Fires when the connection opens or closes. */
  readonly onDidChange = this.changed.event;
  private readonly gameEvents = new vscode.EventEmitter<GameEvent>();
  /**
   * Events of the games (`hello`, `scene`, `error`), whichever connection brought them: listeners
   * stay subscribed when the dev server restarts and the connection is opened again.
   */
  readonly onGameEvent = this.gameEvents.event;

  get connected(): boolean {
    return !!this.client && !this.client.closed;
  }

  /**
   * Connects to the dev server of the game containing `uri` (reuses the connection when it is
   * the same server).
   *
   * @throws Error when no dev server runs.
   */
  async connect(uri?: vscode.Uri): Promise<DebugClient> {
    const root = gameRoot(uri);
    const info = readDevServer(root);
    if (!info)
      throw new Error(
        'The game is not running: start it with `blacklight dev` (or `pnpm dev`) and open it in a browser.',
      );
    if (
      this.client &&
      !this.client.closed &&
      this.info?.port === info.port &&
      this.info.token === info.token
    )
      return this.client;
    this.client?.close();
    const client = await DebugClient.connect(info);
    this.client = client;
    this.info = info;
    this.root = root;
    client.onEvent((event) => {
      this.changed.fire();
      this.gameEvents.fire(event);
    });
    client.onClose(() => {
      if (this.client === client) this.changed.fire();
    });
    this.changed.fire();
    return client;
  }

  disconnect(): void {
    this.client?.close();
    this.client = undefined;
    this.changed.fire();
  }

  dispose(): void {
    this.disconnect();
    this.changed.dispose();
    this.gameEvents.dispose();
  }
}

/** An event a game sent on the debug channel. */
export interface GameEvent {
  client: string;
  type: string;
  data?: unknown;
}

/** A node of the Live Objects view. */
export type LiveNode =
  | { kind: 'message'; text: string; icon?: string; command?: vscode.Command }
  | { kind: 'game'; frame: FrameInfo }
  | { kind: 'scene'; name: string; objects: ObjectSummary[] }
  | { kind: 'type'; scene: string; type: string; objects: ObjectSummary[] }
  | { kind: 'object'; object: ObjectSummary }
  | { kind: 'category'; object: ObjectSummary; category: Category }
  | {
      kind: 'variable';
      object: ObjectSummary;
      path: string;
      label: string;
      value: unknown;
      /** Cannot be set from the view (layer, animation state). */
      readonly?: boolean;
    };

export interface ObjectSummary {
  id: number;
  type: string;
  scene: string;
  x: number;
  y: number;
  layer?: string;
  tags: string[];
}

/** What the `objects` debug method says about the game besides its objects. */
export interface FrameInfo {
  scene?: string;
  paused?: boolean;
  step?: number;
  /** Game time in ms. */
  time?: number;
  fps?: number;
  count: number;
}

export interface Inspected {
  core: Record<string, unknown>;
  data: Record<string, unknown>;
  state: Record<string, unknown>;
  behaviors: { enabled: boolean; data: Record<string, unknown> }[];
  /** Name of each behavior (engines before 1.5 do not send them). */
  behaviorNames?: string[];
  animation?: Record<string, unknown>;
}

/** One group of an object's properties, as the debugger of a game editor shows them. */
export interface Category {
  /** `position`, `movement`, `display`, `values`, `flags`, `behavior`, `animation`, `state`, `tags`. */
  id: string;
  label: string;
  icon: string;
  /** For a behavior: whether it runs, and the path that switches it. */
  enabled?: { path: string; value: boolean };
  rows: { path: string; label: string; value: unknown; readonly?: boolean }[];
}

/** Display text of a snapshot value (`{ $ref: 3 }` is object #3). */
export function showValue(value: unknown): string {
  if (typeof value === 'number') return String(Math.round(value * 100) / 100);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if ('$ref' in record) return `→ #${String(record.$ref)}`;
    if ('$v' in record) return `(${(record.$v as number[]).join(', ')})`;
    if ('$undefined' in record) return 'undefined';
  }
  return JSON.stringify(value);
}

/** Game time as `m:ss.t`. */
export function showTime(ms: number): string {
  const tenths = Math.floor(ms / 100);
  const seconds = Math.floor(tenths / 10);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}.${tenths % 10}`;
}

/**
 * An object's properties in groups: Position, Movement, Display, Values (its own fields), Flags
 * (its own true/false fields, shown as check boxes), one group per behavior, Animation, State and
 * Tags. Empty groups are left out. Each row keeps the path `set` takes (`core.x`, `hp`,
 * `behaviors.0.speed`).
 */
export function categories(inspected: Inspected, layer?: string): Category[] {
  const core = (keys: string[]) =>
    keys
      .filter((k) => k in inspected.core)
      .map((k) => ({ path: `core.${k}`, label: k, value: inspected.core[k] }));
  const own = Object.entries(inspected.data);
  const out: Category[] = [
    {
      id: 'position',
      label: 'Position',
      icon: 'move',
      rows: [
        ...core(['x', 'y', 'zIndex']),
        ...(layer ? [{ path: 'layer', label: 'layer', value: layer, readonly: true }] : []),
      ],
    },
    { id: 'movement', label: 'Movement', icon: 'arrow-right', rows: core(['vx', 'vy']) },
    {
      id: 'display',
      label: 'Display',
      icon: 'eye',
      rows: core(['visible', 'alpha', 'rotation', 'scaleX', 'scaleY', 'player']),
    },
    {
      id: 'values',
      label: 'Values',
      icon: 'symbol-numeric',
      rows: own
        .filter(([, v]) => typeof v !== 'boolean')
        .map(([k, v]) => ({ path: k, label: k, value: v })),
    },
    {
      id: 'flags',
      label: 'Flags',
      icon: 'pass',
      rows: own
        .filter(([, v]) => typeof v === 'boolean')
        .map(([k, v]) => ({ path: k, label: k, value: v })),
    },
    ...inspected.behaviors.map((b, i) => ({
      id: 'behavior',
      label: inspected.behaviorNames?.[i] ?? `Behavior ${i + 1}`,
      icon: 'gear',
      enabled: { path: `behaviors.${i}.enabled`, value: b.enabled },
      rows: Object.entries(b.data).map(([k, v]) => ({
        path: `behaviors.${i}.${k}`,
        label: k,
        value: v,
      })),
    })),
    {
      id: 'animation',
      label: 'Animation',
      icon: 'play-circle',
      rows: Object.entries(inspected.animation ?? {}).map(([k, v]) => ({
        path: `animation.${k}`,
        label: k,
        value: v,
        readonly: true,
      })),
    },
    {
      id: 'state',
      label: 'State',
      icon: 'symbol-property',
      rows: Object.entries(inspected.state).map(([k, v]) => ({
        path: `state.${k}`,
        label: k,
        value: v,
        readonly: true,
      })),
    },
    {
      id: 'tags',
      label: 'Tags',
      icon: 'tag',
      rows: Array.isArray(inspected.core.tags)
        ? [{ path: 'core.tags', label: 'tags', value: inspected.core.tags }]
        : [],
    },
  ];
  return out.filter((c) => c.rows.length > 0 || c.enabled);
}

/** Objects grouped by type, types sorted by name, instances by id. */
export function byType(objects: ObjectSummary[]): [string, ObjectSummary[]][] {
  const groups = new Map<string, ObjectSummary[]>();
  for (const o of [...objects].sort((a, b) => a.id - b.id))
    groups.set(o.type, [...(groups.get(o.type) ?? []), o]);
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/** Whether an object matches the view's filter (type, tag or `#id`, without case). */
export function matches(object: ObjectSummary, filter: string): boolean {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const text = [object.type, `#${object.id}`, ...object.tags, object.layer ?? '']
    .join(' ')
    .toLowerCase();
  return words.every((w) => text.includes(w));
}

/**
 * The Live Objects view, laid out like the debugger of a game editor: the game's state (running
 * or paused, step, time, fps), then each scene with its object types, each type with its
 * instances, and each instance with its properties in groups.
 */
export class ObjectsTree implements vscode.TreeDataProvider<LiveNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<LiveNode | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** Shows only the objects that match (type, tag, `#id`). */
  filter = '';
  /** The last frame the game reported: the toolbar shows Pause or Resume from it. */
  frame: FrameInfo | undefined;
  private readonly frameChanged = new vscode.EventEmitter<FrameInfo | undefined>();
  /** Fires when the game's state (connected, paused) changes. */
  readonly onDidChangeFrame = this.frameChanged.event;

  constructor(private readonly live: LiveGame) {
    live.onDidChange(() => this.refresh());
  }

  refresh(): void {
    this.changed.fire(undefined);
  }

  /** Refreshes every second while `visible` (the view is shown). */
  poll(visible: boolean): void {
    clearInterval(this.timer);
    this.timer = visible ? setInterval(() => this.refresh(), 1000) : undefined;
  }

  private setFrame(frame: FrameInfo | undefined): void {
    const before = this.frame;
    this.frame = frame;
    if (before?.paused !== frame?.paused || !before !== !frame) this.frameChanged.fire(frame);
  }

  getTreeItem(node: LiveNode): vscode.TreeItem {
    const None = vscode.TreeItemCollapsibleState.None;
    switch (node.kind) {
      case 'message': {
        const item = new vscode.TreeItem(node.text, None);
        item.iconPath = new vscode.ThemeIcon(node.icon ?? 'info');
        item.tooltip = node.text;
        if (node.command) item.command = node.command;
        return item;
      }
      case 'game': {
        const f = node.frame;
        const item = new vscode.TreeItem(f.paused ? 'Paused' : 'Running', None);
        item.id = 'game';
        item.description = [
          f.step !== undefined && `step ${f.step}`,
          f.time !== undefined && showTime(f.time),
          f.fps !== undefined && f.fps > 0 && `${f.fps} fps`,
          `${f.count} object${f.count === 1 ? '' : 's'}`,
        ]
          .filter(Boolean)
          .join(' · ');
        item.iconPath = f.paused
          ? new vscode.ThemeIcon('debug-pause', new vscode.ThemeColor('debugIcon.pauseForeground'))
          : new vscode.ThemeIcon('debug-start', new vscode.ThemeColor('debugIcon.startForeground'));
        item.tooltip = f.paused
          ? 'The game is paused: Step runs one fixed step, Resume plays on.'
          : 'The game runs: Pause stops it to inspect and edit objects.';
        item.contextValue = f.paused ? 'game paused' : 'game running';
        return item;
      }
      case 'scene': {
        const types = new Set(node.objects.map((o) => o.type)).size;
        const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
        item.description = `${node.objects.length} object${node.objects.length === 1 ? '' : 's'} · ${types} type${types === 1 ? '' : 's'}`;
        item.iconPath = new vscode.ThemeIcon('window');
        item.tooltip = `Scene ${node.name}`;
        item.id = `scene:${node.name}`;
        item.contextValue = 'scene';
        return item;
      }
      case 'type': {
        const item = new vscode.TreeItem(node.type, vscode.TreeItemCollapsibleState.Collapsed);
        item.description = `×${node.objects.length}`;
        item.iconPath = new vscode.ThemeIcon('symbol-class');
        item.tooltip = `${node.objects.length} ${node.type} in ${node.scene}`;
        item.id = `type:${node.scene}:${node.type}`;
        item.contextValue = 'type';
        return item;
      }
      case 'object': {
        const o = node.object;
        const item = new vscode.TreeItem(
          `${o.type} #${o.id}`,
          vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.description = `(${showValue(o.x)}, ${showValue(o.y)})${o.tags.length ? ` · ${o.tags.join(' ')}` : ''}`;
        item.iconPath = new vscode.ThemeIcon('symbol-object');
        item.tooltip = [
          `${o.type} #${o.id} in ${o.scene}`,
          `Position (${o.x}, ${o.y})`,
          o.layer && `Layer ${o.layer}`,
          o.tags.length > 0 && `Tags ${o.tags.join(', ')}`,
        ]
          .filter(Boolean)
          .join('\n');
        item.contextValue = 'object';
        item.id = `object:${o.scene}:${o.id}`;
        return item;
      }
      case 'category': {
        const c = node.category;
        const item = new vscode.TreeItem(
          c.label,
          c.rows.length > 0
            ? c.id === 'position' || c.id === 'values' || c.id === 'flags'
              ? vscode.TreeItemCollapsibleState.Expanded
              : vscode.TreeItemCollapsibleState.Collapsed
            : None,
        );
        item.id = `category:${node.object.scene}:${node.object.id}:${c.id}:${c.label}`;
        item.iconPath = new vscode.ThemeIcon(c.icon);
        if (c.enabled) {
          item.checkboxState = c.enabled.value
            ? vscode.TreeItemCheckboxState.Checked
            : vscode.TreeItemCheckboxState.Unchecked;
          item.description = c.enabled.value ? 'running' : 'off';
          item.tooltip = `Behavior ${c.label}: check to run it, uncheck to stop it.`;
        } else {
          item.description = `${c.rows.length}`;
        }
        item.contextValue = 'category';
        return item;
      }
      case 'variable': {
        const item = new vscode.TreeItem(node.label, None);
        item.id = `variable:${node.object.scene}:${node.object.id}:${node.path}`;
        item.tooltip = `${node.path} = ${JSON.stringify(node.value)}${node.readonly ? ' (read only)' : ''}`;
        if (typeof node.value === 'boolean' && !node.readonly) {
          // A flag: a check box, as in a game editor's debugger.
          item.checkboxState = node.value
            ? vscode.TreeItemCheckboxState.Checked
            : vscode.TreeItemCheckboxState.Unchecked;
          item.description = node.value ? 'on' : 'off';
          item.contextValue = 'flag';
          return item;
        }
        item.description = showValue(node.value);
        item.iconPath = new vscode.ThemeIcon(
          node.readonly
            ? 'lock-small'
            : typeof node.value === 'number'
              ? 'symbol-numeric'
              : typeof node.value === 'string'
                ? 'symbol-string'
                : 'symbol-field',
        );
        if (!node.readonly) {
          item.contextValue = 'variable';
          item.command = {
            command: 'blacklight.editVariable',
            title: 'Edit Value',
            arguments: [node],
          };
        }
        return item;
      }
    }
  }

  async getChildren(node?: LiveNode): Promise<LiveNode[]> {
    if (!node) {
      let client: DebugClient;
      try {
        client = await this.live.connect();
      } catch (error) {
        this.setFrame(undefined);
        return [
          { kind: 'message', text: (error as Error).message, icon: 'debug-disconnect' },
          {
            kind: 'message',
            text: 'Debug Game in Browser',
            icon: 'debug-alt',
            command: { command: 'blacklight.debugGame', title: 'Debug Game in Browser' },
          },
        ];
      }
      try {
        const { objects, ...frame } = await client.request<
          Omit<FrameInfo, 'count'> & { objects: ObjectSummary[] }
        >('objects');
        const info: FrameInfo = { ...frame, count: objects.length };
        this.setFrame(info);
        const shown = this.filter ? objects.filter((o) => matches(o, this.filter)) : objects;
        const scenes = [...new Set(objects.map((o) => o.scene))];
        if (frame.scene && !scenes.includes(frame.scene)) scenes.unshift(frame.scene);
        const nodes: LiveNode[] = [{ kind: 'game', frame: info }];
        for (const name of scenes)
          nodes.push({ kind: 'scene', name, objects: shown.filter((o) => o.scene === name) });
        if (this.filter && shown.length === 0)
          nodes.push({
            kind: 'message',
            text: `No object matches "${this.filter}"`,
            icon: 'filter',
            command: { command: 'blacklight.clearObjectFilter', title: 'Clear Filter' },
          });
        return nodes;
      } catch (error) {
        this.setFrame(undefined);
        return [{ kind: 'message', text: (error as Error).message, icon: 'error' }];
      }
    }
    if (node.kind === 'scene')
      return byType(node.objects).map(([type, objects]) => ({
        kind: 'type',
        scene: node.name,
        type,
        objects,
      }));
    if (node.kind === 'type') return node.objects.map((object) => ({ kind: 'object', object }));
    if (node.kind === 'object') {
      const client = await this.live.connect();
      const inspected = await client.request<Inspected>('inspect', {
        id: node.object.id,
        scene: node.object.scene,
      });
      return categories(inspected, node.object.layer).map((category) => ({
        kind: 'category',
        object: node.object,
        category,
      }));
    }
    if (node.kind === 'category')
      return node.category.rows.map((row) => ({
        kind: 'variable',
        object: node.object,
        ...row,
      }));
    return [];
  }

  dispose(): void {
    clearInterval(this.timer);
    this.changed.dispose();
    this.frameChanged.dispose();
  }
}

/** Resolves `blacklight` launch configurations to browser debug sessions. */
export class LaunchProvider implements vscode.DebugConfigurationProvider {
  resolveDebugConfigurationWithSubstitutedVariables(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration,
  ): vscode.DebugConfiguration | undefined {
    const launch = { ...config, type: 'blacklight', request: 'launch' } as BlacklightLaunch;
    const root = gameRoot(launch.root ? vscode.Uri.file(launch.root) : folder?.uri);
    try {
      return resolveLaunch(launch, root, readDevServer(root)) as vscode.DebugConfiguration;
    } catch (error) {
      void vscode.window.showErrorMessage((error as Error).message);
      return undefined;
    }
  }
}

/** The view, the debugger and the live commands. */
export function registerLive(
  context: vscode.ExtensionContext,
  live: LiveGame,
): { tree: ObjectsTree; launch: LaunchProvider } {
  const tree = new ObjectsTree(live);
  const launch = new LaunchProvider();
  const view = vscode.window.createTreeView('blacklight.objects', {
    treeDataProvider: tree,
    showCollapseAll: true,
    manageCheckboxStateManually: true,
  });
  tree.poll(view.visible);
  // The toolbar shows Pause while the game runs, Resume and Step while it is paused.
  const syncContext = (frame: FrameInfo | undefined) => {
    void vscode.commands.executeCommand('setContext', 'blacklight.live.connected', !!frame);
    void vscode.commands.executeCommand('setContext', 'blacklight.live.paused', !!frame?.paused);
  };
  syncContext(undefined);
  const set = async (node: { object: ObjectSummary }, path: string, value: unknown) => {
    const client = await live.connect();
    const result = await client.request('set', {
      id: node.object.id,
      scene: node.object.scene,
      path,
      value,
    });
    tree.refresh();
    return result;
  };
  const call = (method: string, params?: Record<string, unknown>) =>
    guarded(async () => {
      const client = await live.connect();
      const result = await client.request<{ paused?: boolean }>(method, params);
      if (tree.frame && typeof result?.paused === 'boolean') {
        tree.frame.paused = result.paused;
        syncContext(tree.frame);
      }
      tree.refresh();
      return result;
    });
  const showFilter = () => {
    view.description = tree.filter ? `filter: ${tree.filter}` : undefined;
    void vscode.commands.executeCommand('setContext', 'blacklight.live.filtered', !!tree.filter);
    tree.refresh();
  };
  context.subscriptions.push(
    live,
    tree,
    view,
    tree.onDidChangeFrame(syncContext),
    view.onDidChangeVisibility((e) => tree.poll(e.visible)),
    view.onDidChangeCheckboxState(
      guarded(async (event: vscode.TreeCheckboxChangeEvent<LiveNode>) => {
        for (const [node, state] of event.items) {
          const on = state === vscode.TreeItemCheckboxState.Checked;
          if (node.kind === 'variable') await set(node, node.path, on);
          else if (node.kind === 'category' && node.category.enabled)
            await set(node, node.category.enabled.path, on);
        }
      }),
    ),
    vscode.debug.registerDebugConfigurationProvider('blacklight', launch),
    vscode.commands.registerCommand('blacklight.refreshObjects', () => tree.refresh()),
    vscode.commands.registerCommand('blacklight.pauseGame', call('pause')),
    vscode.commands.registerCommand('blacklight.resumeGame', call('resume')),
    vscode.commands.registerCommand('blacklight.stepGame', call('step', { count: 1 })),
    vscode.commands.registerCommand('blacklight.restartScene', call('restart')),
    vscode.commands.registerCommand(
      'blacklight.gotoScene',
      guarded(async (target?: unknown) => {
        // A view title button passes its own argument: only a string names the scene.
        let scene = typeof target === 'string' ? target : undefined;
        if (!scene) {
          const root = live.root ?? gameRoot();
          const current = tree.frame?.scene;
          const picked = await vscode.window.showQuickPick(
            listScenes(root).map((name) => ({
              label: name,
              ...(name === current && { description: 'running now: starts it again' }),
            })),
            { placeHolder: 'Scene the running game goes to' },
          );
          if (!picked) return undefined;
          scene = picked.label;
        }
        const client = await live.connect();
        const result = await client.request<{ scene?: string }>(
          'goto',
          { scene },
          { timeout: 15000 },
        );
        tree.refresh();
        return result;
      }),
    ),
    vscode.commands.registerCommand('blacklight.filterObjects', async (text?: unknown) => {
      // A view title button passes its own argument: only a string is a filter.
      const next =
        (typeof text === 'string' ? text : undefined) ??
        (await vscode.window.showInputBox({
          prompt: 'Show the objects whose type, tag or #id contains these words',
          placeHolder: 'Coin · enemy · #12',
          value: tree.filter,
        }));
      if (next === undefined) return tree.filter;
      tree.filter = next.trim();
      showFilter();
      return tree.filter;
    }),
    vscode.commands.registerCommand('blacklight.clearObjectFilter', () => {
      tree.filter = '';
      showFilter();
    }),
    vscode.commands.registerCommand(
      'blacklight.editVariable',
      guarded(async (node: Extract<LiveNode, { kind: 'variable' }>, value?: unknown) => {
        let next = value;
        if (next === undefined) {
          const input = await vscode.window.showInputBox({
            prompt: `New value of ${node.object.type} #${node.object.id} ${node.path} (JSON)`,
            value: JSON.stringify(node.value),
            validateInput: (text) => {
              try {
                JSON.parse(text);
                return undefined;
              } catch {
                return 'Type a JSON value: 12, true, "text", [1, 2]';
              }
            },
          });
          if (input === undefined) return undefined;
          next = JSON.parse(input);
        }
        return set(node, node.path, next);
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.revealObject',
      guarded(async (node: Extract<LiveNode, { kind: 'object' | 'type' }>) => {
        const root = live.root ?? gameRoot();
        const type = node.kind === 'type' ? node.type : node.object.type;
        const scene = node.kind === 'type' ? node.scene : node.object.scene;
        const info = listObjects(root).find(
          (o) => o.name === type && (!o.scene || o.scene === scene),
        );
        if (!info) throw new Error(`${type} is an engine class; it has no file in the game.`);
        await vscode.window.showTextDocument(vscode.Uri.file(join(root, info.file)));
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.debugGame',
      guarded(async (uri?: unknown) => {
        const root = gameRoot(uri instanceof vscode.Uri ? uri : undefined);
        const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(root));
        return vscode.debug.startDebugging(folder, {
          type: 'blacklight',
          request: 'launch',
          name: 'Debug game',
          root,
        });
      }),
    ),
  );
  return { tree, launch };
}
