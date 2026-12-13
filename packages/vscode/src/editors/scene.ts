import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import * as ts from 'typescript';
import * as vscode from 'vscode';
import { animPreview } from '../core/anim';
import {
  applyLayoutEdit,
  configResolution,
  parseLayout,
  printLayout,
  sceneStatics,
  type Layout,
  type LayoutEdit,
} from '../core/layout';
import { CONFIG_FILES, findGameRoot, objectsForScene, type ObjectInfo } from '../core/project';
import { addLayoutLoad } from '../core/scene-code';
import { layoutFile } from '../core/templates';
import { readDevServer } from '../core/debug-client';
import { runDevServer, whenDevServer } from '../dev-server';
import type { LiveGame } from '../live';
import {
  Controller,
  LOCAL_FRAMES,
  registry,
  replaceDocument,
  setupWebview,
  type WebviewMessage,
} from '../panel';
import { imageSize } from './animation';

/** An object the editor can place, with what to draw for it. */
export interface PaletteEntry {
  name: string;
  folder: string;
  imageUrl?: string;
  /** Part of the image to draw (first frame of the default animation). */
  frame?: { x: number; y: number; width: number; height: number };
}

/** A layout object as the running game draws it (`editor.snapshot` of @blacklight/core). */
export interface DrawnObject {
  index: number;
  type: string;
  /** Bounds around its origin, before angle and scale. */
  bounds: { x: number; y: number; width: number; height: number };
  image?: string;
}

/** The scene as the game draws it, when a dev server runs. */
export interface SceneLive {
  /** `missing`: no dev server; `starting`: the editor started one; `loading`: the scene loads. */
  status: 'missing' | 'starting' | 'loading' | 'ready' | 'error';
  /** Page of the hidden frame that runs the scene. */
  url?: string;
  error?: string;
  /** The world without the layout's objects, drawn at `scale`. */
  image?: string;
  scale?: number;
  objects: DrawnObject[];
}

export interface SceneEditorState {
  file: string;
  scene: string;
  /** The scene's code, `scenes/<scene>/<scene>.scene.ts`. */
  sceneFile?: string;
  layout: Layout | undefined;
  error?: string;
  live: SceneLive;
  /** Design resolution from game.config.ts. */
  resolution: { width: number; height: number };
  /** World size (`static size`), else the resolution. */
  world: { width: number; height: number };
  layers: string[];
  palette: PaletteEntry[];
}

function paletteEntry(
  root: string,
  object: ObjectInfo,
  toUrl: (file: string) => string,
): PaletteEntry {
  const folder = join(root, object.folder);
  const entry: PaletteEntry = { name: object.name, folder: object.folder };
  if (object.anim) {
    const preview = animPreview(readFileSync(join(root, object.anim), 'utf8'), {
      folder: basename(folder),
      files: readdirSync(folder),
      imageSize: (file) => imageSize(join(folder, file)),
      readJson: (file) => JSON.parse(readFileSync(join(folder, file), 'utf8')),
    });
    const animation =
      preview.animations.find((a) => a.name === preview.default) ?? preview.animations[0];
    if (preview.image) entry.imageUrl = toUrl(join(folder, preview.image));
    if (animation?.frames[0]) entry.frame = animation.frames[0];
  } else if (object.image) {
    entry.imageUrl = toUrl(join(root, object.image));
  }
  return entry;
}

/**
 * Visual scene editor: places objects in `<scene>.layout.json`. With a dev server, a hidden frame
 * runs the scene paused: the editor shows the world as the scene's code draws it and each object
 * as the game draws it, and every edit reaches the running games at once.
 */
export class SceneEditorController extends Controller<SceneEditorState> {
  readonly kind = 'scene';
  readonly root: string;
  readonly scene: string;
  readonly clientId = `scene-editor-${randomBytes(4).toString('hex')}`;
  live: SceneLive = { status: 'missing', objects: [] };
  private waiting: vscode.Disposable | undefined;
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private listening = false;

  constructor(
    readonly document: vscode.TextDocument,
    private readonly game?: LiveGame,
  ) {
    super();
    const root = findGameRoot(document.uri.fsPath);
    if (!root)
      throw new Error('This layout file is not inside a game (no game.config.ts above it).');
    this.root = root;
    this.scene = basename(document.uri.fsPath).replace(/\.layout\.json$/, '');
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document !== document) return;
        void this.push();
        this.scheduleSync();
      }),
      { dispose: () => clearTimeout(this.syncTimer) },
    );
  }

  /** Connects to the dev server, when one runs, and loads the scene in the hidden frame. */
  async start(): Promise<void> {
    if (!this.game) return;
    const info = readDevServer(this.root);
    if (!info) {
      if (this.live.status !== 'starting') this.live = { status: 'missing', objects: [] };
      await this.push();
      if (!this.waiting) {
        this.waiting = whenDevServer(this.root, () => {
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
    page.searchParams.set('blacklight-editor', this.scene);
    this.live = { status: 'loading', url: page.toString(), objects: [] };
    try {
      const client = await this.game.connect(this.document.uri);
      if (!this.listening) {
        this.listening = true;
        this.disposables.push({
          dispose: client.onEvent((event) => {
            if (event.client !== this.clientId) return;
            // The frame (re)started: after a saved scene or object file, or a restarted server.
            if (event.type === 'hello') void this.openScene();
            if (event.type === 'error') {
              const message = (event.data as { message?: string } | undefined)?.message ?? '';
              this.live = {
                ...this.live,
                status: 'error',
                error: `The game did not start: ${message}`,
              };
              void this.push();
            }
          }),
        });
      }
    } catch (error) {
      this.live = { status: 'error', objects: [], error: (error as Error).message };
    }
    await this.push();
  }

  /** Opens the scene in the hidden frame and takes its pictures. */
  private async openScene(): Promise<void> {
    try {
      const client = await this.game!.connect(this.document.uri);
      const options = { target: this.clientId, timeout: 15000 };
      await client.request('editor.open', { scene: this.scene }, options);
      const layout = this.layoutOrUndefined();
      if (layout) await client.request('editor.layout', { scene: this.scene, layout }, options);
      const shot = await client.request<{
        image?: string;
        scale: number;
        objects: DrawnObject[];
      }>('editor.snapshot', { scene: this.scene }, options);
      this.live = { ...this.live, status: 'ready', ...shot, error: undefined } as SceneLive;
      delete this.live.error;
    } catch (error) {
      const message = (error as Error).message;
      this.live = {
        ...this.live,
        status: 'error',
        error: /Unknown (debug )?method|editor\.open/.test(message)
          ? `The game's engine has no scene editor methods: update @blacklight/core (\`blacklight upgrade\`). ${message}`
          : message,
      };
    }
    await this.push();
  }

  private layoutOrUndefined(): Layout | undefined {
    try {
      return parseLayout(this.document.getText());
    } catch {
      return undefined;
    }
  }

  private scheduleSync(): void {
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.syncGames(), 120);
  }

  /** Sends the layout to every running game (live editing), then redraws the objects. */
  async syncGames(): Promise<void> {
    const client = this.game?.client;
    const layout = this.layoutOrUndefined();
    if (!client || !layout) return;
    await Promise.all(
      [...client.games.keys()].map((target) =>
        client
          .request('editor.layout', { scene: this.scene, layout }, { target, timeout: 2000 })
          .catch(() => undefined),
      ),
    );
    if (this.live.status !== 'ready') return;
    try {
      const shot = await client.request<{ objects: DrawnObject[] }>(
        'editor.snapshot',
        { scene: this.scene, world: false },
        { target: this.clientId, timeout: 5000 },
      );
      this.live = { ...this.live, objects: shot.objects };
      await this.push();
    } catch {
      // The frame is reloading: its hello takes new pictures.
    }
  }

  state(): SceneEditorState {
    let layout: Layout | undefined;
    let error: string | undefined;
    try {
      layout = parseLayout(this.document.getText());
    } catch (e) {
      error = (e as Error).message;
    }
    const config = CONFIG_FILES.map((f) => join(this.root, f)).find(existsSync);
    const resolution = (config && configResolution(readFileSync(config, 'utf8'))) || {
      width: 1920,
      height: 1080,
    };
    const sceneFile = ['ts', 'js']
      .map((e) => join(dirname(this.document.uri.fsPath), `${this.scene}.scene.${e}`))
      .find(existsSync);
    const statics = sceneStatics(sceneFile ? readFileSync(sceneFile, 'utf8') : '');
    return {
      file: vscode.workspace.asRelativePath(this.document.uri),
      scene: this.scene,
      ...(sceneFile && { sceneFile: vscode.workspace.asRelativePath(sceneFile) }),
      live: this.live,
      layout,
      ...(error && { error }),
      resolution,
      world: statics.size ?? resolution,
      layers: statics.layers,
      palette: objectsForScene(this.root, this.scene).map((o) =>
        paletteEntry(this.root, o, (file) => this.uri(vscode.Uri.file(file))),
      ),
    };
  }

  protected async handle(message: WebviewMessage): Promise<unknown> {
    switch (message.type) {
      case 'edit':
      case 'edits': {
        // Several edits (a multi-selection moved, deleted) are one undo step.
        const edits = (message.type === 'edit' ? [message.edit] : message.edits) as LayoutEdit[];
        let layout = parseLayout(this.document.getText());
        for (const edit of edits) layout = applyLayoutEdit(layout, edit);
        await replaceDocument(this.document, printLayout(layout));
        return layout.objects.length;
      }
      case 'save':
        return this.document.save();
      case 'undo':
      case 'redo':
        return vscode.commands.executeCommand(message.type);
      case 'startDevServer':
        this.live = { status: 'starting', objects: [] };
        runDevServer(this.root);
        await this.push();
        return this.start();
      case 'refresh':
        if (this.live.status === 'missing' || this.live.status === 'error') return this.start();
        return this.openScene();
      case 'openText':
        return vscode.commands.executeCommand('vscode.openWith', this.document.uri, 'default');
      case 'openSceneCode': {
        const sceneFile = ['ts', 'js']
          .map((e) => join(dirname(this.document.uri.fsPath), `${this.scene}.scene.${e}`))
          .find(existsSync);
        if (!sceneFile) throw new Error(`No ${this.scene}.scene.ts next to the layout.`);
        await vscode.window.showTextDocument(vscode.Uri.file(sceneFile), {
          viewColumn: vscode.ViewColumn.Beside,
        });
        return sceneFile;
      }
      case 'openObject': {
        const entry = objectsForScene(this.root, this.scene).find((o) => o.name === message.type);
        if (!entry)
          throw new Error(`No object "${String(message.type)}" in objects/ or the scene.`);
        await vscode.window.showTextDocument(vscode.Uri.file(join(this.root, entry.file)), {
          viewColumn: vscode.ViewColumn.Beside,
        });
        return entry.file;
      }
      default:
        throw new Error(`Unknown message ${message.type}`);
    }
  }
}

export class SceneEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(
    private readonly extension: vscode.Uri,
    private readonly live?: LiveGame,
  ) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const controller = registry.add(new SceneEditorController(document, this.live));
    setupWebview(panel.webview, this.extension, controller, 'scene', 'Scene', {
      frames: LOCAL_FRAMES,
    });
    controller.attach(panel.webview, panel.onDidDispose);
    void controller.start();
  }
}

/**
 * Opens the scene editor for a scene (its `.scene.ts`, its `.layout.json` or its name). Creates
 * the layout file when missing and adds `this.load(layout)` to the scene's `create()`.
 */
export async function openSceneEditor(
  root: string,
  target: vscode.Uri | string,
): Promise<vscode.Uri> {
  const scene =
    typeof target === 'string'
      ? target
      : (/scenes[\\/]([^\\/]+)[\\/]/.exec(target.fsPath)?.[1] ??
        basename(target.fsPath).replace(/\.(scene\.[jt]s|layout\.json)$/, ''));
  const dir = join(root, 'scenes', scene);
  if (!existsSync(dir))
    throw new Error(`No scene "${scene}": create scenes/${scene}/${scene}.scene.ts first.`);
  const layoutUri = vscode.Uri.file(join(dir, `${scene}.layout.json`));
  if (!existsSync(layoutUri.fsPath)) {
    await vscode.workspace.fs.writeFile(layoutUri, new TextEncoder().encode(layoutFile()));
    const sceneFile = ['ts', 'js'].map((e) => join(dir, `${scene}.scene.${e}`)).find(existsSync);
    if (sceneFile) {
      const document = await vscode.workspace.openTextDocument(sceneFile);
      const updated = addLayoutLoad(ts, document.getText(), `${scene}.layout.json`);
      if (updated) {
        await replaceDocument(document, updated);
        await document.save();
      }
    }
  }
  await vscode.commands.executeCommand('vscode.openWith', layoutUri, 'blacklight.sceneEditor');
  return layoutUri;
}
