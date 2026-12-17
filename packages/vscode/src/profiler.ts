import { existsSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import * as vscode from 'vscode';
import { readDevServer, type DebugClient } from './core/debug-client';
import {
  BARS,
  MAX_FRAMES,
  compareRows,
  graphOf,
  parseRecording,
  recordingText,
  rowsOf,
  totalsOf,
  type Bar,
  type ProfileData,
  type ProfileRow,
  type ProfileWarning,
  type Recording,
  type Totals,
} from './core/profile';
import { runDevServer, whenDevServer } from './dev-server';
import { gameRoot, guarded } from './game';
import type { LiveGame } from './live';
import { Controller, openPanel, type WebviewMessage } from './panel';

/** How often new frames are asked for. */
const POLL_MS = 250;
/** Frames the table sums up while the game runs: two seconds. */
const RECENT = 120;

export interface ProfilerState {
  /** `file`: a recording is shown, not the game. */
  mode: 'live' | 'file';
  status: 'missing' | 'starting' | 'waiting' | 'running' | 'stopped';
  game?: string;
  /** Name of the recording shown. */
  file?: string;
  /** When it was saved. */
  date?: string;
  step: number;
  bars: Bar[];
  /** What the numbers are of: the last two seconds, everything, or one frame. */
  scope: 'recent' | 'all' | 'frame';
  selected?: number;
  totals: Totals;
  rows: ProfileRow[];
  warnings: ProfileWarning[];
  /** Frames gathered, and whether they can be saved. */
  kept: number;
  seconds: number;
  baseline?: { name: string; totals: Totals };
  error?: string;
}

type Data = Omit<Recording, 'version' | 'date'>;
const nothing = (): Data => ({
  session: '',
  running: false,
  game: '',
  step: 1000 / 60,
  entries: [],
  frames: [],
  dropped: 0,
  warnings: [],
});

/**
 * The profiler: what each frame of the running game takes, the slowest things first. It also saves
 * what it gathered, opens it again, and compares it with another recording.
 */
export class ProfilerController extends Controller<ProfilerState> {
  readonly kind = 'profiler';
  private live = nothing();
  private status: ProfilerState['status'] = 'missing';
  private opened: { name: string; recording: Recording } | undefined;
  private baseline: { name: string; recording: Recording } | undefined;
  private selected: number | undefined;
  private error: string | undefined;
  private target: string | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private waiting = false;
  /** The person stopped it: it does not start again by itself. */
  private stopped = false;
  /** Grows with each start and stop: an answer that comes later is of another run. */
  private run = 0;

  /** Where recordings are written and read. Tests replace them to answer without a person. */
  askSave: (name: string) => Thenable<vscode.Uri | undefined> = (name) =>
    vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(join(this.root, name)),
      filters: { 'Profiler recording': ['profile.json', 'json'] },
    });
  askOpen: (title: string) => Thenable<vscode.Uri | undefined> = async (title) =>
    (
      await vscode.window.showOpenDialog({
        title,
        defaultUri: vscode.Uri.file(this.root),
        filters: { 'Profiler recording': ['json'] },
      })
    )?.[0];

  constructor(
    private readonly root: string,
    private readonly game: LiveGame,
  ) {
    super();
    this.disposables.push(
      game.onGameEvent((event) => {
        // The page was loaded again, or opened: it has a new profiler, and a new session.
        if (event.type !== 'hello' || event.client.startsWith('preview-') || this.stopped) return;
        if (this.target === undefined || this.target === event.client || this.status !== 'running')
          void this.start(event.client);
      }),
      game.onDidChange(() => {
        if (game.connected || this.status !== 'running') return;
        this.status = 'missing';
        void this.begin();
      }),
      {
        dispose: () => {
          clearTimeout(this.timer);
          // The game goes back to its full speed.
          if (this.status === 'running') void this.ask('profile.stop').catch(() => undefined);
        },
      },
    );
  }

  state(): ProfilerState {
    const shown: Data = this.opened?.recording ?? this.live;
    const running = !this.opened && this.status === 'running';
    const chosen =
      this.selected === undefined
        ? undefined
        : shown.frames.find((frame) => frame.index === this.selected);
    const frames = chosen ? [chosen] : running ? shown.frames.slice(-RECENT) : shown.frames;
    let rows = rowsOf(shown.entries, frames);
    const old = this.baseline?.recording;
    if (old) rows = compareRows(rows, rowsOf(old.entries, old.frames));
    const state: ProfilerState = {
      mode: this.opened ? 'file' : 'live',
      status: this.status,
      step: shown.step,
      bars: graphOf(running ? shown.frames.slice(-BARS) : shown.frames),
      scope: chosen ? 'frame' : running ? 'recent' : 'all',
      totals: totalsOf(frames, shown.step),
      rows,
      warnings: shown.warnings,
      kept: shown.frames.length,
      seconds: shown.frames.reduce((sum, frame) => sum + frame.interval, 0) / 1000,
    };
    if (shown.game) state.game = shown.game;
    if (this.opened) {
      state.file = this.opened.name;
      state.date = this.opened.recording.date;
    }
    if (chosen) state.selected = chosen.index;
    if (this.baseline && old)
      state.baseline = { name: this.baseline.name, totals: totalsOf(old.frames, old.step) };
    if (this.error) state.error = this.error;
    return state;
  }

  protected async handle(message: WebviewMessage): Promise<unknown> {
    switch (message.type) {
      case 'start':
        this.opened = undefined;
        this.selected = undefined;
        this.stopped = false;
        await this.begin();
        return undefined;
      case 'stop':
        this.stopped = true;
        return this.stop();
      case 'clear':
        this.live.frames = [];
        this.selected = undefined;
        return undefined;
      case 'select':
        this.selected = typeof message.index === 'number' ? message.index : undefined;
        return undefined;
      case 'save':
        return this.save();
      case 'open': {
        const opened = await this.pick('Open a recording');
        if (opened) {
          this.opened = opened;
          this.selected = undefined;
        }
        return opened?.name;
      }
      case 'close':
        this.opened = undefined;
        this.selected = undefined;
        return undefined;
      case 'compare': {
        const picked = await this.pick('Compare with a recording');
        if (picked) this.baseline = picked;
        return picked?.name;
      }
      case 'stopComparing':
        this.baseline = undefined;
        return undefined;
      case 'source':
        return this.openSource(String(message.path));
      case 'startDevServer':
        this.status = 'starting';
        runDevServer(this.root);
        await this.begin();
        return undefined;
      default:
        throw new Error(`Unknown message ${String(message.type)}`);
    }
  }

  /** Connects to the dev server, or waits for one, and starts measuring the game. */
  async begin(): Promise<void> {
    if (this.disposed) return;
    this.error = undefined;
    if (!readDevServer(this.root)) {
      if (this.status !== 'starting') this.status = 'missing';
      if (!this.waiting) {
        this.waiting = true;
        this.disposables.push(
          whenDevServer(this.root, () => {
            this.waiting = false;
            if (!this.stopped) void this.begin();
          }),
        );
      }
      return this.push();
    }
    let client: DebugClient;
    try {
      client = await this.game.connect(vscode.Uri.file(join(this.root, 'game.config.ts')));
    } catch (error) {
      this.error = (error as Error).message;
      return this.push();
    }
    if (client.games.size === 0)
      await client.request('hello', {}, { timeout: 1000 }).catch(() => undefined);
    const target = [...client.games.keys()].filter((id) => !id.startsWith('preview-')).at(-1);
    if (target === undefined) {
      // The page is not open yet: its `hello` starts the profiler.
      this.status = 'waiting';
      return this.push();
    }
    return this.start(target);
  }

  private ask<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const { client } = this.game;
    if (!client) return Promise.reject(new Error('The game is not running.'));
    return client.request<T>(method, params, {
      timeout: 3000,
      ...(this.target !== undefined && { target: this.target }),
    });
  }

  private async start(target: string): Promise<void> {
    const run = ++this.run;
    clearTimeout(this.timer);
    this.target = target;
    try {
      const info = await this.ask<ProfileData>('profile.start', { capacity: 600 });
      if (run !== this.run || this.disposed) return;
      if (info.session !== this.live.session) {
        this.live = { ...nothing(), ...info, entries: [], frames: [], warnings: [], dropped: 0 };
        if (!this.opened) this.selected = undefined;
      }
      this.status = 'running';
      this.error = undefined;
      await this.poll(run);
    } catch (error) {
      if (run === this.run) this.lost(error as Error);
    }
  }

  /** The game does not answer: closed, or too old. Its next `hello` starts again. */
  private lost(error: Error): void {
    if (this.target !== undefined) this.game.client?.games.delete(this.target);
    this.target = undefined;
    this.status = 'waiting';
    this.error = /Unknown debug method/.test(error.message)
      ? 'The engine of the game has no profiler: update it with `blacklight upgrade`.'
      : undefined;
    // Another tab of the game may be open.
    const others = [...(this.game.client?.games.keys() ?? [])].some(
      (id) => !id.startsWith('preview-'),
    );
    void (others && !this.error ? this.begin() : this.push());
  }

  private async poll(run: number): Promise<void> {
    if (run !== this.run || this.disposed) return;
    try {
      await this.read();
    } catch (error) {
      if (run === this.run && !this.disposed) this.lost(error as Error);
      return;
    }
    if (run !== this.run || this.disposed) return;
    if (!this.opened) await this.push();
    this.timer = setTimeout(() => void this.poll(run), POLL_MS);
  }

  private async read(): Promise<void> {
    const last = this.live.frames.at(-1)?.index;
    const data = await this.ask<ProfileData>(
      'profile.read',
      last === undefined ? {} : { since: last },
    );
    if (data.session !== this.live.session) this.live.frames = [];
    const { frames, dropped, ...rest } = data;
    const all = [
      ...this.live.frames,
      ...frames.filter((f) => last === undefined || f.index > last),
    ];
    this.live = {
      ...rest,
      frames: all.slice(-MAX_FRAMES),
      dropped: this.live.dropped + (last === undefined ? 0 : dropped),
    };
  }

  private async stop(): Promise<void> {
    if (this.status !== 'running') return;
    this.run++;
    clearTimeout(this.timer);
    // The frames since the last reading, then the game is let go.
    await this.read().catch(() => undefined);
    await this.ask('profile.stop').catch(() => undefined);
    this.status = 'stopped';
  }

  private async save(): Promise<string | undefined> {
    if (this.live.frames.length === 0) throw new Error('There is nothing to save yet.');
    const data = { ...this.live, running: false };
    const date = new Date();
    const uri = await this.askSave(
      `${date.toISOString().slice(0, 16).replace('T', '-').replace(':', '')}.profile.json`,
    );
    if (!uri) return undefined;
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(recordingText(data, date)));
    return basename(uri.fsPath);
  }

  private async pick(title: string): Promise<{ name: string; recording: Recording } | undefined> {
    const uri = await this.askOpen(title);
    if (!uri) return undefined;
    const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    return { name: basename(uri.fsPath), recording: parseRecording(text) };
  }

  /** Opens a file of the game. The path comes from the game or from a recording: it is checked. */
  private async openSource(path: string): Promise<string> {
    const file = resolve(this.root, path);
    if (!file.startsWith(this.root + sep)) throw new Error(`${path} is not a file of this game.`);
    if (!existsSync(file)) throw new Error(`${path} is not in this game any more.`);
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file), {
      viewColumn: vscode.ViewColumn.One,
    });
    return path;
  }
}

/** Registers **Open Profiler**. */
export function registerProfiler(context: vscode.ExtensionContext, live: LiveGame): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'blacklight.openProfiler',
      guarded(async (uri?: unknown) => {
        const controller = new ProfilerController(
          gameRoot(uri instanceof vscode.Uri ? uri : undefined),
          live,
        );
        openPanel(context.extensionUri, controller, 'blacklight.profiler', 'Profiler', {
          column: vscode.ViewColumn.Beside,
        });
        await controller.begin();
        return controller;
      }),
    ),
  );
}
