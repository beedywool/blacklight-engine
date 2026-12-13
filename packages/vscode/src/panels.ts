import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import * as ts from 'typescript';
import * as vscode from 'vscode';
import { assetReport, type AssetReport } from './core/assets';
import {
  CONFIG_FIELDS,
  readConfig,
  setConfigValue,
  type ConfigField,
  type ConfigState,
  type ConfigValue,
} from './core/config';
import { readDevServer } from './core/debug-client';
import { CONFIG_FILES, IMAGE_EXTENSIONS, extension, listScenes } from './core/project';
import { gameRoot } from './game';
import type { LiveGame } from './live';
import { Controller, replaceDocument, type WebviewMessage } from './panel';

// ---------------------------------------------------------------- UI component preview

export interface UiPreviewState {
  file: string;
  screen: string;
  /** Page the preview frame shows: the dev server with this preview's client id. */
  url?: string;
  clientId: string;
  /** The game in the frame said hello and shows the component. */
  ready: boolean;
  focusables: { index: number; label: string; focused: boolean }[];
  /** Prop sets exported by the component's `.preview.ts` file (`default` without one). */
  variants: string[];
  variant?: string;
  /** Project path of the `.preview.ts` file, and whether it exists. */
  previewFile?: string;
  hasPreviewFile: boolean;
  error?: string;
}

/** What the game's `preview.show` debug method answers (`installPreview` of `@blacklight/ui`). */
interface PreviewShown {
  previewFile: string;
  hasPreviewFile: boolean;
  variant: string;
  variants: string[];
}

/**
 * Live preview of one Vue component: the dev server in a frame, started without a scene and showing
 * only that component (`?blacklight-preview=`), with props from its `.preview.ts` file and its focus
 * states listed so each can be shown. Saving the `.vue` file updates the frame (Vue hot reload).
 */
export class UiPreviewController extends Controller<UiPreviewState> {
  readonly kind = 'ui-preview';
  readonly clientId = `preview-${randomBytes(4).toString('hex')}`;
  readonly screen: string;
  url: string | undefined;
  ready = false;
  focusables: UiPreviewState['focusables'] = [];
  shown: PreviewShown | undefined;
  error: string | undefined;

  constructor(
    readonly file: vscode.Uri,
    private readonly live: LiveGame,
  ) {
    super();
    this.screen = basename(file.fsPath, '.vue');
  }

  /** Connects to the dev server and waits for the frame's game. */
  async start(): Promise<void> {
    const root = gameRoot(this.file);
    const info = readDevServer(root);
    if (!info) {
      this.error =
        'Start the dev server (`blacklight dev`) to preview screens: the preview runs the real game.';
      await this.push();
      return;
    }
    const external = await vscode.env.asExternalUri(vscode.Uri.parse(info.url));
    const page = new URL(external.toString(true));
    page.searchParams.set('blacklight-client', this.clientId);
    page.searchParams.set(
      'blacklight-preview',
      relative(root, this.file.fsPath).split(sep).join('/'),
    );
    this.url = page.toString();
    const client = await this.live.connect(this.file);
    this.disposables.push({
      dispose: client.onEvent((event) => {
        if (event.client === this.clientId && event.type === 'hello') void this.open();
      }),
    });
    await this.push();
  }

  /** Shows the component (a variant of its props) in the frame and lists its focusable elements. */
  async open(variant?: string): Promise<void> {
    try {
      const client = await this.live.connect(this.file);
      this.shown = await client.request<PreviewShown>('preview.show', variant ? { variant } : {}, {
        target: this.clientId,
      });
      // Let the component mount before reading the focus targets.
      await new Promise((resolve) => setTimeout(resolve, 300));
      await this.refreshFocus();
      this.ready = true;
      this.error = undefined;
    } catch (error) {
      const message = (error as Error).message;
      this.error = /Unknown debug method "preview\.show"/.test(message)
        ? 'The running dev server predates the component preview: restart `blacklight dev` (update @blacklight/cli and @blacklight/ui first).'
        : message;
    }
    await this.push();
  }

  /** Writes `<Component>.preview.ts` next to the component (if missing) and opens it. */
  private async createPreviewFile(): Promise<string> {
    const target = vscode.Uri.file(this.file.fsPath.replace(/\.vue$/, '.preview.ts'));
    if (!existsSync(target.fsPath)) {
      const text = [
        `// Props of ${this.screen} in the component preview. Each export is a variant: an object of`,
        '// props, picked in the preview panel. Only the dev preview reads this file.',
        'export default {};',
        '',
      ].join('\n');
      await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(text));
    }
    await vscode.window.showTextDocument(target, { viewColumn: vscode.ViewColumn.One });
    return vscode.workspace.asRelativePath(target);
  }

  private async refreshFocus(): Promise<void> {
    const client = await this.live.connect(this.file);
    this.focusables = await client.request('ui.focusables', {}, { target: this.clientId });
  }

  state(): UiPreviewState {
    return {
      file: vscode.workspace.asRelativePath(this.file),
      screen: this.screen,
      ...(this.url && { url: this.url }),
      clientId: this.clientId,
      ready: this.ready,
      focusables: this.focusables,
      variants: this.shown?.variants ?? [],
      ...(this.shown && { variant: this.shown.variant, previewFile: this.shown.previewFile }),
      hasPreviewFile: this.shown?.hasPreviewFile ?? false,
      ...(this.error && { error: this.error }),
    };
  }

  protected async handle(message: WebviewMessage): Promise<unknown> {
    const client = await this.live.connect(this.file);
    switch (message.type) {
      case 'focus': {
        const result = await client.request(
          'ui.focus',
          { index: Number(message.index) },
          { target: this.clientId },
        );
        await this.refreshFocus();
        return result;
      }
      case 'refresh':
        await this.refreshFocus();
        return this.focusables.length;
      case 'reopen':
        await this.open();
        return this.ready;
      case 'variant':
        await this.open(String(message.variant));
        return this.shown?.variant;
      case 'createPreviewFile':
        return this.createPreviewFile();
      default:
        throw new Error(`Unknown message ${message.type}`);
    }
  }
}

// ---------------------------------------------------------------- game.config.ts form

export interface ConfigFormState extends ConfigState {
  file: string;
  fields: ConfigField[];
  scenes: string[];
}

/** Form over `game.config.ts`; every change is a minimal edit of the TypeScript source. */
export class ConfigController extends Controller<ConfigFormState> {
  readonly kind = 'config';

  constructor(
    readonly document: vscode.TextDocument,
    private readonly root: string,
  ) {
    super();
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document === document) void this.push();
      }),
    );
  }

  state(): ConfigFormState {
    return {
      file: vscode.workspace.asRelativePath(this.document.uri),
      fields: CONFIG_FIELDS,
      scenes: listScenes(this.root),
      ...readConfig(ts, this.document.getText()),
    };
  }

  protected async handle(message: WebviewMessage): Promise<unknown> {
    if (message.type !== 'set') throw new Error(`Unknown message ${message.type}`);
    const path = String(message.path);
    const field = CONFIG_FIELDS.find((f) => f.path === path);
    if (!field) throw new Error(`"${path}" is not a field of the form.`);
    const value = message.value as ConfigValue | undefined;
    if (value === undefined && field.required) throw new Error(`${field.label} is required.`);
    await replaceDocument(this.document, setConfigValue(ts, this.document.getText(), path, value));
    // Saved at once: the dev server reloads the game with the new configuration.
    await this.document.save();
    return path;
  }
}

/** Opens `game.config.ts` of the game for the form. */
export async function configDocument(
  uri?: vscode.Uri,
): Promise<{ root: string; document: vscode.TextDocument }> {
  const root = gameRoot(uri);
  const file = CONFIG_FILES.map((f) => join(root, f)).find(existsSync)!;
  return { root, document: await vscode.workspace.openTextDocument(file) };
}

// ---------------------------------------------------------------- asset browser

export interface AssetBrowserState extends AssetReport {
  root: string;
  /** Webview URLs of image thumbnails, by asset path. */
  thumbnails: Record<string, string>;
}

/** Asset browser: thumbnails, unused files, preload weight of each scene. */
export class AssetsController extends Controller<AssetBrowserState> {
  readonly kind = 'assets';

  constructor(readonly root: string) {
    super();
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(
        root,
        '{assets,scenes,objects,ui,models,stories,animations,locales}/**',
      ),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void this.push(), 300);
    };
    this.disposables.push(
      watcher,
      watcher.onDidCreate(later),
      watcher.onDidDelete(later),
      watcher.onDidChange(later),
    );
  }

  state(): AssetBrowserState {
    const report = assetReport(this.root);
    const thumbnails: Record<string, string> = {};
    for (const asset of report.assets)
      if (IMAGE_EXTENSIONS.has(extension(asset.path)))
        thumbnails[asset.path] = this.uri(vscode.Uri.file(join(this.root, asset.path)));
    return { root: this.root, ...report, thumbnails };
  }

  protected async handle(message: WebviewMessage): Promise<unknown> {
    const uri = vscode.Uri.file(join(this.root, String(message.path ?? '')));
    switch (message.type) {
      case 'open':
        await vscode.commands.executeCommand('vscode.open', uri);
        return undefined;
      case 'reveal':
        await vscode.commands.executeCommand('revealInExplorer', uri);
        return undefined;
      case 'refresh':
        return undefined;
      default:
        throw new Error(`Unknown message ${message.type}`);
    }
  }
}
