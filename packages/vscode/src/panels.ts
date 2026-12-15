import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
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
import { configResolution } from './core/layout';
import { runDevServer, whenDevServer } from './dev-server';
import { CONFIG_FILES, IMAGE_EXTENSIONS, extension, listAssets, listScenes } from './core/project';
import { gameRoot } from './game';
import type { LiveGame } from './live';
import { sampleProps, type SampleProp } from './core/preview-data';
import { addPropsToVariant, mergeProps, previewFileText, type DeclaredProp } from './preview-file';
import { Controller, replaceDocument, type WebviewMessage } from './panel';

// ---------------------------------------------------------------- UI component preview

export interface UiPreviewState {
  /** What the panel previews: one `.vue` component, or a whole scene. */
  kind: 'component' | 'scene';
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
  /** UI theme shown, and the game's own themes (not the engine's `blacklight` and `persona`). */
  theme?: string;
  themes: string[];
  /** How the component is shown: in its scene (a scene's screen) or alone. */
  mode: 'scene' | 'alone';
  /** The scene the component belongs to, when it has one. */
  scene?: string;
  /** The scene opened the component itself, with its own props. */
  fromScene: boolean;
  /** Required props the variant does not give, shown with placeholder values. */
  placeholders: string[];
  /** Preview file this panel wrote by itself (the component needed props and had none). */
  created?: string;
  /** What is behind a component shown alone. */
  background: 'checker' | 'white' | 'black';
  /** Mobile view: the frame's page looks like a touch screen to the game. */
  touch: boolean;
  /** Design resolution of game.config.ts, for the device sizes. */
  resolution: { width: number; height: number };
  /** No dev server runs (`starting`: the panel started one and waits for it). */
  devServer: 'running' | 'missing' | 'starting';
  error?: string;
}

/** What the game's `preview.show` debug method answers (`installPreview` of `@blacklight/ui`). */
interface PreviewShown {
  previewFile: string;
  hasPreviewFile: boolean;
  variant: string;
  variants: string[];
  theme?: string;
  themes?: string[];
  mode?: 'scene' | 'alone';
  scene?: string;
  fromScene?: boolean;
  props?: DeclaredProp[];
  placeholders?: string[];
  background?: 'checker' | 'white' | 'black';
}

/** How often a preview whose dev server went away checks that it is back. */
const RECONNECT_MS = 1000;

/** Messages that only make sense for a component, not for a whole scene. */
const COMPONENT_MESSAGES = new Set([
  'mode',
  'variant',
  'theme',
  'background',
  'createPreviewFile',
  'openPreviewFile',
  'addMissingProps',
]);

/**
 * Live preview of one Vue component: the dev server in a frame (`?blacklight-preview=`), showing a
 * scene's screen in its scene and any other component alone (`blacklight-preview-mode=alone` shows a
 * scene's screen alone too), with props from its `.preview.ts` file and its focus states listed so
 * each can be shown. Saving the component's files updates the frame (Vue hot reload).
 *
 * With a scene name it previews that whole scene instead (`?blacklight-preview-scene=`). Either way
 * the frame's game stays in its scene: `goto` does nothing there. When the dev server stops or
 * restarts, the panel waits for it and loads the frame again by itself.
 */
export class UiPreviewController extends Controller<UiPreviewState> {
  readonly kind = 'ui-preview';
  readonly clientId = `preview-${randomBytes(4).toString('hex')}`;
  readonly screen: string;
  /** Times the frame was loaded again after the dev server came back (a new page URL each time). */
  private run = 0;
  /** Waiting for the dev server to come back after the connection closed. */
  private reconnecting = false;
  url: string | undefined;
  ready = false;
  focusables: UiPreviewState['focusables'] = [];
  shown: PreviewShown | undefined;
  error: string | undefined;
  devServer: UiPreviewState['devServer'] = 'running';
  /** Chosen in the toolbar; a component without a scene is shown alone whatever this says. */
  mode: 'scene' | 'alone' = 'scene';
  /** What is behind a component shown alone, chosen in the toolbar. */
  background: UiPreviewState['background'] = 'checker';
  /** Mobile view: the page emulates a touch screen (`blacklight-preview-touch`). */
  touch = false;
  private waiting: vscode.Disposable | undefined;
  private readonly root: string;
  /** Project path of the preview file this panel wrote after asking. */
  private created: string | undefined;
  /** The panel asked about the missing preview file (once per panel). */
  private asked = false;
  /**
   * Shows the question about a missing preview file and returns the button chosen. Tests replace
   * it to answer without a person.
   */
  ask: (message: string, ...buttons: string[]) => Thenable<string | undefined> = (
    message,
    ...buttons
  ) => vscode.window.showInformationMessage(message, ...buttons);

  /**
   * A component with required props and no preview file shows with placeholder values: offers to
   * write the file with sample data (setting `blacklight.preview.missingFile`: `ask`, `create`
   * or `continue`). Returns what was done.
   */
  async offerPreviewFile(
    missing: readonly string[],
    declared: readonly DeclaredProp[],
  ): Promise<'created' | 'continued' | 'muted'> {
    const config = vscode.workspace.getConfiguration('blacklight.preview');
    let choice = config.get<'ask' | 'create' | 'continue'>('missingFile', 'ask');
    if (choice === 'ask') {
      const answer = await this.ask(
        `${this.screen} needs a preview file to show properly: ${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} no value. Create ${basename(previewUri(this.file).fsPath)} with sample data?`,
        PREVIEW_FILE_BUTTONS.create,
        PREVIEW_FILE_BUTTONS.continue,
        PREVIEW_FILE_BUTTONS.mute,
      );
      if (answer === PREVIEW_FILE_BUTTONS.mute) {
        await config.update('missingFile', 'continue', vscode.ConfigurationTarget.Global);
        return 'muted';
      }
      choice = answer === PREVIEW_FILE_BUTTONS.create ? 'create' : 'continue';
    }
    if (choice !== 'create' || this.disposed) return 'continued';
    // The frame reloads with the new file (it matches the preview glob) and shows its props.
    this.created = await writePreviewFile(this.file, declared);
    await vscode.window.showTextDocument(previewUri(this.file), {
      viewColumn: vscode.ViewColumn.One,
      preview: true,
    });
    await this.push();
    return 'created';
  }

  constructor(
    readonly file: vscode.Uri,
    private readonly live: LiveGame,
    /** The scene to preview, for a scene preview (`file` is then its `.scene.ts`). */
    readonly sceneName?: string,
  ) {
    super();
    this.screen = sceneName ?? basename(file.fsPath, '.vue');
    this.root = gameRoot(file);
    this.disposables.push(
      // Subscribed once, on the connection's owner: a dev server that restarts opens another
      // connection, and the frame's hello still reaches this panel.
      live.onGameEvent((event) => {
        if (event.client !== this.clientId) return;
        // The frame reloaded (a saved .preview.ts, a restarted server): show the same variant again.
        if (event.type === 'hello') void this.open(this.shown?.variant, this.shown?.theme);
        if (event.type === 'error') {
          this.ready = false;
          this.error = `The game did not start: ${String((event.data as { message?: string })?.message ?? '')}`;
          void this.push();
        }
      }),
      live.onDidChange(() => this.connectionChanged()),
    );
  }

  /**
   * The dev server went away (stopped, restarted): wait for it and load the frame again. The
   * connection closes while the stopping server still has its info file, so the panel retries
   * until a connection opens instead of trusting the file.
   */
  private connectionChanged(): void {
    if (this.reconnecting || this.disposed || this.devServer !== 'running' || !this.url) return;
    if (this.live.connected) return;
    this.reconnecting = true;
    this.ready = false;
    this.run++;
    this.devServer = 'missing';
    void this.push();
    void (async () => {
      try {
        while (!this.disposed) {
          await new Promise((resolve) => setTimeout(resolve, RECONNECT_MS));
          if (!readDevServer(this.root)) continue;
          try {
            await this.start();
            return;
          } catch {
            // Still stopping, or not listening yet: try again.
          }
        }
      } finally {
        this.reconnecting = false;
      }
    })();
  }

  /** Connects to the dev server and waits for the frame's game. */
  async start(): Promise<void> {
    const root = this.root;
    const info = readDevServer(root);
    if (!info) {
      if (this.devServer !== 'starting') this.devServer = 'missing';
      await this.push();
      // A server started anywhere (a terminal, a task, the Start button) shows the preview.
      if (!this.waiting) {
        this.waiting = whenDevServer(root, () => {
          this.waiting = undefined;
          if (!this.disposed) void this.start();
        });
        this.disposables.push(this.waiting);
      }
      return;
    }
    const external = await vscode.env.asExternalUri(vscode.Uri.parse(info.url));
    const page = new URL(external.toString(true));
    page.searchParams.set('blacklight-client', this.clientId);
    if (this.sceneName) page.searchParams.set('blacklight-preview-scene', this.sceneName);
    else {
      page.searchParams.set(
        'blacklight-preview',
        relative(root, this.file.fsPath).split(sep).join('/'),
      );
      if (this.mode === 'alone') page.searchParams.set('blacklight-preview-mode', 'alone');
    }
    if (this.touch) page.searchParams.set('blacklight-preview-touch', '1');
    // Another URL makes the panel load the frame again, so its hello comes on the new connection.
    if (this.run > 0) page.searchParams.set('blacklight-run', String(this.run));
    // Connected before the frame loads, so its hello is not missed.
    await this.live.connect(this.file);
    this.devServer = 'running';
    this.error = undefined;
    this.url = page.toString();
    await this.push();
  }

  /** Shows the component (a variant of its props) in the frame and lists its focusable elements. */
  async open(variant?: string, theme?: string): Promise<void> {
    if (this.sceneName) {
      // The frame's game started the scene before saying hello: only its focus targets to read.
      try {
        await new Promise((resolve) => setTimeout(resolve, 300));
        await this.refreshFocus();
        this.ready = true;
        this.error = undefined;
      } catch (error) {
        this.error = (error as Error).message;
      }
      await this.push();
      return;
    }
    try {
      const client = await this.live.connect(this.file);
      this.shown = await client.request<PreviewShown>(
        'preview.show',
        { ...(variant && { variant }), ...(theme && { theme }), background: this.background },
        { target: this.clientId, timeout: 10000 },
      );
      // Let the component mount before reading the focus targets.
      await new Promise((resolve) => setTimeout(resolve, 300));
      await this.refreshFocus();
      this.ready = true;
      this.error = undefined;
      // The component needs props and has no preview file: ask once per panel (not awaited, so
      // the preview shows meanwhile with placeholder values).
      if (
        !this.asked &&
        !this.shown.hasPreviewFile &&
        !this.shown.fromScene &&
        (this.shown.placeholders ?? []).length > 0
      ) {
        this.asked = true;
        void this.offerPreviewFile(this.shown.placeholders ?? [], this.shown.props ?? []);
      }
    } catch (error) {
      const message = (error as Error).message;
      this.error = /Unknown debug method "preview\.show"/.test(message)
        ? 'The running dev server predates the component preview: restart `blacklight dev` (update @blacklight/cli and @blacklight/ui first).'
        : message;
    }
    await this.push();
  }

  /**
   * Writes `<Component>.preview.ts` next to the component (if missing), with sample values for
   * the props the component declares, and opens it.
   */
  private async createPreviewFile(): Promise<string> {
    const path = await writePreviewFile(this.file, this.shown?.props ?? []);
    await vscode.window.showTextDocument(previewUri(this.file), {
      viewColumn: vscode.ViewColumn.One,
    });
    return path;
  }

  /** Adds the required props the shown variant lacks, with sample values, to the preview file. */
  private async addMissingProps(): Promise<string[]> {
    const missing = new Set(this.shown?.placeholders ?? []);
    if (!this.shown || missing.size === 0) return [];
    const props = previewSamples(this.file, this.shown.props ?? []).filter((p) =>
      missing.has(p.name),
    );
    const uri = previewUri(this.file);
    const document = await vscode.workspace.openTextDocument(uri);
    // An open editor without unsaved changes can lag behind the file on disk (changed by
    // another program a moment ago); editing it then fails, so the file itself is rewritten.
    const source = document.isDirty
      ? document.getText()
      : new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    const text = addPropsToVariant(ts, source, this.shown.variant, props);
    if (text === undefined) {
      throw new Error(
        `The variant "${this.shown.variant}" of ${this.shown.previewFile} is not an object literal: add ${[...missing].join(', ')} by hand.`,
      );
    }
    if (document.isDirty) {
      await replaceDocument(document, text);
      await document.save();
    } else {
      await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text));
    }
    return props.map((p) => p.name);
  }

  private async refreshFocus(): Promise<void> {
    const client = await this.live.connect(this.file);
    this.focusables = await client.request('ui.focusables', {}, { target: this.clientId });
  }

  state(): UiPreviewState {
    if (this.sceneName)
      return {
        kind: 'scene',
        file: vscode.workspace.asRelativePath(this.file),
        screen: this.screen,
        ...(this.url && { url: this.url }),
        clientId: this.clientId,
        ready: this.ready,
        focusables: this.focusables,
        variants: [],
        hasPreviewFile: false,
        themes: [],
        mode: 'scene',
        scene: this.sceneName,
        fromScene: true,
        placeholders: [],
        background: this.background,
        touch: this.touch,
        resolution: this.resolution(),
        devServer: this.devServer,
        ...(this.error && { error: this.error }),
      };
    return {
      kind: 'component',
      file: vscode.workspace.asRelativePath(this.file),
      screen: this.screen,
      ...(this.url && { url: this.url }),
      clientId: this.clientId,
      ready: this.ready,
      focusables: this.focusables,
      variants: this.shown?.variants ?? [],
      ...(this.shown && { variant: this.shown.variant, previewFile: this.shown.previewFile }),
      hasPreviewFile: this.shown?.hasPreviewFile ?? false,
      ...(this.shown?.theme && { theme: this.shown.theme }),
      themes: this.shown?.themes ?? [],
      mode: this.shown?.mode ?? this.mode,
      ...(this.shown?.scene && { scene: this.shown.scene }),
      fromScene: this.shown?.fromScene ?? false,
      placeholders: this.shown?.placeholders ?? [],
      ...(this.created && { created: this.created }),
      background: this.background,
      touch: this.touch,
      resolution: this.resolution(),
      devServer: this.devServer,
      ...(this.error && { error: this.error }),
    };
  }

  private resolution(): { width: number; height: number } {
    const config = CONFIG_FILES.map((f) => join(this.root, f)).find(existsSync);
    return (
      (config && configResolution(readFileSync(config, 'utf8'))) || { width: 1920, height: 1080 }
    );
  }

  /** Runs `blacklight dev` in a terminal and connects once its server answers (up to 90 s). */
  private async startDevServer(): Promise<boolean> {
    this.devServer = 'starting';
    this.error = undefined;
    await this.push();
    runDevServer(this.root);
    for (let i = 0; i < 90 && !this.disposed; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if ((this.devServer as string) === 'running') return true;
      if (readDevServer(this.root)) {
        await this.start();
        return true;
      }
    }
    this.devServer = 'missing';
    this.error = 'The dev server did not start in 90 s: see the "Blacklight dev" terminal.';
    await this.push();
    return false;
  }

  protected async handle(message: WebviewMessage): Promise<unknown> {
    if (this.sceneName && COMPONENT_MESSAGES.has(message.type))
      throw new Error(
        `"${message.type}" applies to a component preview; this panel previews the scene ${this.sceneName}.`,
      );
    switch (message.type) {
      case 'startDevServer':
        return this.startDevServer();
      case 'openInBrowser':
        if (!this.url) throw new Error('The preview has no page yet: start the dev server.');
        return vscode.env.openExternal(vscode.Uri.parse(this.url));
      case 'mode':
        // Another page: the frame loads it, and its hello shows the component again.
        this.mode = message.mode === 'alone' ? 'alone' : 'scene';
        this.ready = false;
        this.shown = undefined;
        await this.start();
        return this.mode;
      case 'touch':
        // Touch is emulated before the game starts: another page too.
        this.touch = message.touch === true;
        this.ready = false;
        this.shown = undefined;
        await this.start();
        return this.touch;
    }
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
        await this.open(this.shown?.variant, this.shown?.theme);
        return this.ready;
      case 'variant':
        await this.open(String(message.variant), this.shown?.theme);
        return this.shown?.variant;
      case 'theme':
        await this.open(this.shown?.variant, String(message.theme));
        return this.shown?.theme;
      case 'background':
        this.background =
          message.background === 'white' || message.background === 'black'
            ? message.background
            : 'checker';
        await this.open(this.shown?.variant, this.shown?.theme);
        return this.background;
      case 'createPreviewFile':
        return this.createPreviewFile();
      case 'openPreviewFile':
        await vscode.window.showTextDocument(previewUri(this.file), {
          viewColumn: vscode.ViewColumn.One,
        });
        return undefined;
      case 'addMissingProps':
        return this.addMissingProps();
      default:
        throw new Error(`Unknown message ${message.type}`);
    }
  }
}

/** `<Component>.preview.ts` next to a component. */
export function previewUri(component: vscode.Uri): vscode.Uri {
  return vscode.Uri.file(component.fsPath.replace(/\.vue$/, '.preview.ts'));
}

/** Buttons of the question about a missing preview file. */
export const PREVIEW_FILE_BUTTONS = {
  create: 'Create Preview File',
  continue: 'Continue Anyway',
  mute: "Don't Show Again",
} as const;

/**
 * Sample props of a component: read from its prop types, completed with what the running
 * component declares (`declared`, empty when the game does not run).
 */
export function previewSamples(
  component: vscode.Uri,
  declared: readonly DeclaredProp[],
): SampleProp[] {
  const root = gameRoot(component);
  const read = (path: string) => {
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return undefined;
    }
  };
  const image = listAssets(root).find((a) => IMAGE_EXTENSIONS.has(extension(a)));
  let samples: SampleProp[] | undefined;
  try {
    samples = sampleProps(ts, component.fsPath, read(component.fsPath) ?? '', {
      read,
      ...(image && { image }),
    });
  } catch {
    // A component the parser does not follow still gets the values of its runtime types.
    samples = undefined;
  }
  return mergeProps(samples, declared);
}

/**
 * Writes `<Component>.preview.ts` with sample props when it does not exist; returns its path
 * relative to the workspace.
 */
export async function writePreviewFile(
  component: vscode.Uri,
  declared: readonly DeclaredProp[],
): Promise<string> {
  const target = previewUri(component);
  if (!existsSync(target.fsPath)) {
    const text = previewFileText(
      basename(component.fsPath, '.vue'),
      previewSamples(component, declared),
    );
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(text));
  }
  return vscode.workspace.asRelativePath(target);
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
