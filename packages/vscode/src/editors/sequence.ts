import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { PreviewInfo } from '../../../sequencer/src/preview';
import { assetKind } from '../core/assets';
import { configResolution } from '../core/layout';
import { readDevServer } from '../core/debug-client';
import { CONFIG_FILES, listAssets, listScenes, assetKey, sceneOfPath, rel } from '../core/project';
import {
  printSequence,
  readSequence,
  sequenceDuration,
  setKey,
  type Copied,
  type SequenceFile,
  type SequenceValue,
} from '../core/sequence';
import { runDevServer, whenDevServer } from '../dev-server';
import { gameRoot } from '../game';
import type { LiveGame } from '../live';
import {
  Controller,
  LOCAL_FRAMES,
  registry,
  replaceDocument,
  setupWebview,
  type WebviewMessage,
} from '../panel';

export interface SequenceState {
  file: string;
  sequence: SequenceFile | undefined;
  /** Why the file cannot be edited here. */
  error?: string;
  /** Number of the last change of the page this state includes: older states are not shown. */
  version: number;
  duration: number;
  scenes: string[];
  /** Scene the preview shows. */
  scene: string;
  sounds: string[];
  resolution: { width: number; height: number };
  /** `scene`: its own preview of the scene, in the page; `game`: the game that runs. */
  where: 'scene' | 'game';
  devServer: 'running' | 'missing' | 'starting';
  url?: string;
  /** The game answers: the playhead moves it. */
  ready: boolean;
  /** Why it does not. */
  problem?: string;
  /** What the game said last: time, objects, values, problems. */
  info?: PreviewInfo;
  /** Items copied in any sequence editor. */
  copied?: Copied;
}

const RECONNECT_MS = 1000;

let copied: Copied | undefined;

/**
 * Sequence editor: the timeline of a `.sequence.json` over the scene it plays in. The playhead
 * moves a preview of that scene (or the running game), which never leaves it; every change is one
 * undo step of the file and shows at once.
 */
export class SequenceController extends Controller<SequenceState> {
  readonly kind = 'sequence';
  readonly clientId = `sequence-${randomBytes(4).toString('hex')}`;
  private readonly root: string;
  private version = 0;
  private where: SequenceState['where'] = 'scene';
  private devServer: SequenceState['devServer'] = 'missing';
  private url: string | undefined;
  private run = 0;
  private ready = false;
  private problem: string | undefined;
  private info: PreviewInfo | undefined;
  private waiting: vscode.Disposable | undefined;
  private reconnecting = false;
  private time = 0;
  /** What the game was sent last, so an edit is not sent twice. */
  private sent = '';
  /** One request of a kind at a time: while one runs, only the newest waits. */
  private busy = false;
  private next: { run(): Promise<void>; drop(): void } | undefined;
  private poll: ReturnType<typeof setInterval> | undefined;

  constructor(
    readonly document: vscode.TextDocument,
    private readonly live: LiveGame,
  ) {
    super();
    this.root = gameRoot(document.uri);
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document !== document || event.contentChanges.length === 0) return;
        void this.push();
        this.refresh();
      }),
      live.onGameEvent((event) => {
        if (this.where === 'scene' && event.client !== this.clientId) return;
        if (event.type === 'hello') void this.open();
        // The running game got to the scene of the sequence.
        if (event.type === 'scene' && this.where === 'game' && !this.ready) void this.open();
        if (event.type === 'error' && this.where === 'scene') {
          this.fail(
            `The game did not start: ${String((event.data as { message?: string })?.message ?? '')}`,
          );
        }
      }),
      live.onDidChange(() => this.connectionChanged()),
    );
  }

  private parsed(): SequenceFile {
    return readSequence(this.document.getText());
  }

  private get scene(): string {
    const scenes = listScenes(this.root);
    let named: string | undefined;
    try {
      named = this.parsed().scene;
    } catch {
      // Shown by state().
    }
    return named ?? sceneOfPath(this.root, this.document.uri.fsPath) ?? scenes[0] ?? '';
  }

  state(): SequenceState {
    const config = CONFIG_FILES.map((f) => join(this.root, f)).find(existsSync);
    let sequence: SequenceFile | undefined;
    let error: string | undefined;
    try {
      sequence = this.parsed();
    } catch (e) {
      error = (e as Error).message;
    }
    return {
      file: rel(this.root, this.document.uri.fsPath),
      sequence,
      ...(error && { error }),
      version: this.version,
      duration: sequence ? sequenceDuration(sequence) : 0,
      scenes: listScenes(this.root),
      scene: this.scene,
      sounds: listAssets(this.root)
        .filter((path) => assetKind(path) === 'audio')
        .map(assetKey),
      resolution: (config && configResolution(readFileSync(config, 'utf8'))) || {
        width: 1920,
        height: 1080,
      },
      where: this.where,
      devServer: this.devServer,
      ...(this.url && this.where === 'scene' && { url: this.url }),
      ready: this.ready,
      ...(this.problem && { problem: this.problem }),
      ...(this.info && { info: this.info }),
      ...(copied && { copied }),
    };
  }

  // ——— The game ———

  /** Connects to the dev server; the page then loads the preview, whose game says hello. */
  async start(): Promise<void> {
    const server = readDevServer(this.root);
    if (!server) {
      if (this.devServer !== 'starting') this.devServer = 'missing';
      if (!this.waiting) {
        this.waiting = whenDevServer(this.root, () => {
          this.waiting = undefined;
          if (!this.disposed) void this.start();
        });
        this.disposables.push(this.waiting);
      }
      return this.push();
    }
    try {
      const external = await vscode.env.asExternalUri(vscode.Uri.parse(server.url));
      const page = new URL(external.toString(true));
      page.searchParams.set('blacklight-client', this.clientId);
      page.searchParams.set('blacklight-preview-scene', this.scene);
      if (this.run > 0) page.searchParams.set('blacklight-run', String(this.run));
      // Before the frame loads, so its hello is not missed.
      await this.live.connect(this.document.uri);
      this.devServer = 'running';
      this.problem = undefined;
      this.url = page.toString();
      if (this.where === 'game') return this.open();
    } catch (error) {
      this.problem = (error as Error).message;
    }
    return this.push();
  }

  /** The dev server went away: wait for it and load the preview again. */
  private connectionChanged(): void {
    if (this.reconnecting || this.disposed || this.devServer !== 'running') return;
    if (this.live.connected) return;
    this.reconnecting = true;
    this.run++;
    this.stopPolling();
    this.ready = false;
    this.devServer = 'missing';
    void this.push();
    void (async () => {
      while (!this.disposed && this.devServer !== 'running') {
        await new Promise((resolve) => setTimeout(resolve, RECONNECT_MS));
        if (readDevServer(this.root)) await this.start();
        // A stopping server still has its file: the connection fails and the next turn tries again.
        if (!this.live.connected) this.devServer = 'missing';
      }
      this.reconnecting = false;
    })();
  }

  private async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const client = await this.live.connect(this.document.uri);
    return client.request<T>(method, params, {
      ...(this.where === 'scene' && { target: this.clientId }),
      timeout: 10_000,
    });
  }

  /** Opens the sequence in the game, at the playhead. */
  private async open(): Promise<void> {
    try {
      const file = this.parsed();
      this.sent = JSON.stringify(file);
      const path = rel(this.root, this.document.uri.fsPath);
      await this.request('sequence.open', {
        file,
        path,
        // The running game may be in any scene: the sequence opens where its scene is.
        scene: this.scene,
      });
      this.info = await this.request<PreviewInfo>('sequence.seek', { time: this.time });
      this.ready = true;
      this.problem = undefined;
    } catch (error) {
      const message = (error as Error).message;
      this.fail(
        /Unknown debug method/.test(message)
          ? 'This game does not have @blacklight/sequencer: add it to its dependencies and restart `blacklight dev`.'
          : message,
      );
      return;
    }
    await this.push();
  }

  private fail(message: string): void {
    this.stopPolling();
    this.ready = false;
    this.problem = message;
    void this.push();
  }

  /**
   * Asks the game for something, one request at a time. Of those that wait only the newest is kept,
   * and a look at the state never takes the place of something to do. Resolves with whether it ran.
   */
  private ask(
    method: string,
    params: () => Record<string, unknown> = () => ({}),
  ): Promise<boolean> {
    if (!this.ready) return Promise.resolve(false);
    if (method === 'sequence.state' && (this.busy || this.next)) return Promise.resolve(false);
    return new Promise((done) => {
      this.next?.drop();
      this.next = {
        drop: () => done(false),
        run: async () => {
          try {
            this.info = await this.request<PreviewInfo>(method, params());
            this.time = this.info.time;
            this.problem = undefined;
            done(true);
            await this.push();
          } catch (error) {
            this.fail((error as Error).message);
            done(false);
          }
        },
      };
      void this.work();
    });
  }

  private async work(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    while (this.next) {
      const { run } = this.next;
      this.next = undefined;
      await run();
    }
    this.busy = false;
  }

  /** Shows the file (or a change that is still being dragged) at the playhead. */
  private refresh(draft?: SequenceFile): void {
    let file: SequenceFile;
    try {
      file = draft ?? this.parsed();
    } catch {
      return;
    }
    const text = JSON.stringify(file);
    if (text === this.sent) return;
    this.sent = text;
    this.stopPolling();
    void this.ask('sequence.update', () => ({ file }));
  }

  /** While it plays, the playhead follows the game. */
  private follow(): void {
    this.stopPolling();
    this.poll = setInterval(() => {
      if (!this.info?.playing) return this.stopPolling();
      void this.ask('sequence.state');
    }, 50);
  }

  private stopPolling(): void {
    clearInterval(this.poll);
    this.poll = undefined;
  }

  // ——— The page ———

  protected async handle(message: WebviewMessage): Promise<unknown> {
    switch (message.type) {
      case 'edit': {
        this.version = Number(message.version ?? this.version);
        await replaceDocument(this.document, printSequence(message.sequence as SequenceFile));
        return undefined;
      }
      case 'copy':
        copied = message.copied as Copied;
        return undefined;
      case 'draft':
        this.refresh(message.sequence as SequenceFile);
        return undefined;
      case 'place':
        return this.place(message);
      case 'seek':
        this.stopPolling();
        this.time = Math.max(0, Number(message.time));
        await this.ask('sequence.seek', () => ({ time: this.time }));
        return undefined;
      case 'play':
        if (await this.ask('sequence.play', () => ({ from: Number(message.from ?? this.time) })))
          this.follow();
        return undefined;
      case 'stop':
        this.stopPolling();
        await this.ask('sequence.stop');
        return undefined;
      case 'where':
        return this.show(message.where === 'game' ? 'game' : 'scene');
      case 'scene': {
        const { $schema, ...rest } = this.parsed();
        delete rest.scene;
        const own = sceneOfPath(this.root, this.document.uri.fsPath);
        const scene = String(message.scene);
        await replaceDocument(
          this.document,
          printSequence({
            ...($schema && { $schema }),
            ...(scene !== own && { scene }),
            ...rest,
          }),
        );
        this.ready = false;
        return this.start();
      }
      case 'reopen':
        this.run++;
        return this.start();
      case 'startDevServer':
        this.devServer = 'starting';
        runDevServer(this.root);
        return this.start();
      case 'undo':
      case 'redo':
        await vscode.commands.executeCommand(message.type);
        return undefined;
      case 'openText':
        await vscode.commands.executeCommand('vscode.openWith', this.document.uri, 'default');
        return undefined;
      default:
        throw new Error(`Unknown message ${message.type}`);
    }
  }

  private async show(where: SequenceState['where']): Promise<void> {
    if (where === this.where) return;
    if (this.ready) await this.request('sequence.close').catch(() => undefined);
    this.stopPolling();
    this.where = where;
    this.ready = false;
    this.info = undefined;
    this.problem = undefined;
    // The frame is loaded again when it comes back: its hello opens the sequence.
    this.run++;
    await this.start();
  }

  /** A target dragged over the picture: keys at the playhead for where it was put. */
  private async place(message: WebviewMessage): Promise<undefined> {
    const track = Number(message.track);
    const base = (message.sequence as SequenceFile | undefined) ?? this.parsed();
    const target = base.tracks[track];
    if (!target || !('properties' in target)) return undefined;
    const name = 'target' in target ? target.target : 'camera';
    const at = await this.request<{ x: number; y: number }>('sequence.place', {
      target: name,
      x: message.x,
      y: message.y,
    });
    const put = (file: SequenceFile, property: string, value: SequenceValue) =>
      setKey(file, track, property, this.time, Math.round(Number(value) * 10) / 10).file;
    const next = put(put(base, 'x', at.x), 'y', at.y);
    if (message.draft) this.refresh(next);
    else {
      this.version = Number(message.version ?? this.version);
      await replaceDocument(this.document, printSequence(next));
    }
    return undefined;
  }

  override dispose(): void {
    this.stopPolling();
    // A running game goes on from where it was; the preview goes away with the page.
    if (this.ready && this.where === 'game')
      void this.request('sequence.close').catch(() => undefined);
    super.dispose();
  }
}

export class SequenceEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(
    private readonly extension: vscode.Uri,
    private readonly live: LiveGame,
  ) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const controller = registry.add(new SequenceController(document, this.live));
    setupWebview(panel.webview, this.extension, controller, 'sequence', 'Sequence', {
      frames: LOCAL_FRAMES,
    });
    controller.attach(panel.webview, panel.onDidDispose);
    void controller.start();
  }
}
