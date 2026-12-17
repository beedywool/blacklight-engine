import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { readDevServer } from '../core/debug-client';
import { formatJson } from '../core/json';
import {
  PRESETS,
  checkEffect,
  newEffectText,
  parseEffect,
  type ParticlesFile,
} from '../core/particles';
import {
  IMAGE_EXTENSIONS,
  extension as extensionOf,
  findGameRoot,
  listAssets,
  rel,
  sceneOfPath,
} from '../core/project';
import { toFolderName, validateName } from '../core/templates';
import { findImage, imageRef } from '../core/tilemap-project';
import { gameRoot, guarded } from '../game';
import type { LiveGame } from '../live';
import { Controller, registry, setupWebview, type WebviewMessage } from '../panel';

export interface ParticlesState {
  file: string;
  effect?: ParticlesFile;
  /** Images of the game a particle can be. */
  images: { ref: string; url: string }[];
  /** URL of the effect's own image. */
  texture?: string;
  /** Emitters of the running game that show the effect; `undefined` when no game runs. */
  emitters?: number;
  error?: string;
}

/**
 * Particle editor: the page plays the effect with the code of the engine and sends its whole
 * content back, checked against the schema. Running games follow every move of a slider; the file
 * is written once it is let go, as one undo step.
 */
export class ParticlesEditorController extends Controller<ParticlesState> {
  readonly kind = 'particles';
  private readonly root: string;
  private saved: ParticlesFile | undefined;
  private emitters: number | undefined;
  private draft: ParticlesFile | undefined;
  private sending = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly document: vscode.TextDocument,
    private readonly game?: LiveGame,
  ) {
    super();
    const root = findGameRoot(document.uri.fsPath);
    if (!root) throw new Error('This effect is not inside a game (no game.config.ts above it).');
    this.root = root;
    this.remember();
    this.disposables.push(
      vscode.workspace.onDidSaveTextDocument((saved) => {
        if (saved === document) this.remember();
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document !== document || event.contentChanges.length === 0) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          void this.push();
          void this.show(this.read());
        }, 60);
      }),
      { dispose: () => clearTimeout(this.timer) },
    );
    void this.show(this.read());
  }

  private read(): ParticlesFile | undefined {
    try {
      return parseEffect(this.document.getText());
    } catch {
      return undefined;
    }
  }

  /** What is on disk: the running game imported it. */
  private remember(): void {
    this.saved = this.read() ?? this.saved;
  }

  state(): ParticlesState {
    const path = this.document.uri.fsPath;
    const assets = listAssets(this.root);
    const scene = sceneOfPath(this.root, path);
    const url = (file: string) => {
      const full = join(this.root, file);
      return `${this.uri(vscode.Uri.file(full))}?v=${Math.round(statSync(full).mtimeMs)}`;
    };
    const state: ParticlesState = {
      file: rel(this.root, path),
      images: assets
        .filter((a) => IMAGE_EXTENSIONS.has(extensionOf(a)))
        .map((a) => ({ ref: imageRef(assets, a, scene), url: url(a) })),
      ...(this.emitters !== undefined && { emitters: this.emitters }),
    };
    try {
      state.effect = parseEffect(this.document.getText());
      const { texture } = state.effect;
      if (texture) {
        const near = rel(this.root, join(dirname(path), texture));
        const found = texture.startsWith('.')
          ? assets.find((a) => a === near || a.startsWith(`${near}.`))
          : findImage(assets, texture.replace(/^@/, ''), scene);
        if (found) state.texture = url(found);
        else state.error = `The image "${texture}" was not found; the circle is shown instead.`;
      }
    } catch (error) {
      state.error = (error as Error).message;
    }
    return state;
  }

  protected async handle(message: WebviewMessage): Promise<unknown> {
    switch (message.type) {
      case 'draft':
        // While a slider moves: shown, not written.
        void this.show(checkEffect(message.effect));
        return undefined;
      case 'change':
        return this.write(checkEffect(message.effect));
      case 'preset': {
        const preset = PRESETS[String(message.name)];
        if (!preset) throw new Error(`No effect "${String(message.name)}".`);
        const { $schema } = this.read() ?? {};
        return this.write({ ...($schema && { $schema }), ...preset.effect });
      }
      case 'undo':
      case 'redo':
        await vscode.commands.executeCommand(message.type);
        return undefined;
      case 'openText':
        await vscode.commands.executeCommand(
          'vscode.openWith',
          this.document.uri,
          'default',
          vscode.ViewColumn.Beside,
        );
        return undefined;
      default:
        throw new Error(`Unknown message ${String(message.type)}`);
    }
  }

  private async write(effect: ParticlesFile): Promise<void> {
    const text = formatJson(effect);
    if (text === this.document.getText()) return;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(this.document.uri, new vscode.Range(0, 0, this.document.lineCount, 0), text);
    if (!(await vscode.workspace.applyEdit(edit)))
      throw new Error(
        `VS Code refused to edit ${rel(this.root, this.document.uri.fsPath)}; it may be read-only.`,
      );
  }

  /** Gives the effect to the running games. Only the last one asked for matters. */
  async show(effect: ParticlesFile | undefined): Promise<void> {
    if (!effect || !this.game) return;
    this.draft = effect;
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.draft && !this.disposed) {
        const next: ParticlesFile = this.draft;
        this.draft = undefined;
        await this.send(next);
      }
    } finally {
      this.sending = false;
    }
  }

  private async send(effect: ParticlesFile): Promise<void> {
    const before = this.emitters;
    this.emitters = undefined;
    if (readDevServer(this.root)) {
      const params = {
        file: rel(this.root, this.document.uri.fsPath),
        saved: this.saved ?? effect,
        effect,
      };
      try {
        const client = await this.game!.connect(this.document.uri);
        if (client.games.size === 0)
          await client.request('hello', {}, { timeout: 1000 }).catch(() => undefined);
        const counts = await Promise.all(
          [...client.games.keys()].map((target) =>
            client
              .request<{ emitters: number }>('editor.particles', params, { target, timeout: 3000 })
              .then(
                (answer) => answer.emitters,
                () => {
                  client.games.delete(target);
                  return 0;
                },
              ),
          ),
        );
        if (counts.length > 0) this.emitters = counts.reduce((a, b) => a + b, 0);
      } catch {
        // The server has just stopped: the editor works without it.
      }
    }
    if (this.emitters !== before) await this.push();
  }
}

export class ParticlesEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(
    private readonly extension: vscode.Uri,
    private readonly live?: LiveGame,
  ) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const controller = registry.add(new ParticlesEditorController(document, this.live));
    setupWebview(panel.webview, this.extension, controller, 'particles', 'Particles');
    controller.attach(panel.webview, panel.onDidDispose);
  }
}

/** Options of `blacklight.newParticles` when called from code or tests. */
export type NewParticlesOptions = { folder?: string; name?: string; preset?: string };

/** Registers **New Particle Effect**: asks what to start from and a name, writes and opens the file. */
export function registerParticlesCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'blacklight.newParticles',
      guarded(async (arg?: vscode.Uri | NewParticlesOptions) => {
        const uri = arg instanceof vscode.Uri ? arg : undefined;
        const given: NewParticlesOptions = arg && !uri ? (arg as NewParticlesOptions) : {};
        const root = gameRoot(uri);
        const picked = uri?.fsPath;
        const folder =
          given.folder ??
          (picked
            ? rel(
                root,
                existsSync(picked) && statSync(picked).isDirectory() ? picked : dirname(picked),
              )
            : 'assets');
        if (folder.startsWith('..')) throw new Error('Choose a folder of the game.');
        const preset =
          given.preset ??
          (
            await vscode.window.showQuickPick(
              Object.entries(PRESETS).map(([id, { label }]) => ({ id, label })),
              { placeHolder: 'Effect to start from' },
            )
          )?.id;
        if (!preset) return undefined;
        const name =
          given.name ??
          (await vscode.window.showInputBox({
            prompt: `Name of the effect, in ${folder}/`,
            value: preset,
            validateInput: (v) => validateName(v),
          }));
        if (!name) return undefined;
        const problem = validateName(name);
        if (problem) throw new Error(problem);
        const path = `${folder}/${toFolderName(name)}.particles.json`;
        const file = vscode.Uri.file(join(root, path));
        if (existsSync(file.fsPath)) throw new Error(`${path} already exists.`);
        await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(newEffectText(preset)));
        await vscode.commands.executeCommand('vscode.openWith', file, 'blacklight.particlesEditor');
        return path;
      }),
    ),
  );
}
