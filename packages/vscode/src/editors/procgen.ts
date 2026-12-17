import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { formatJson } from '../core/json';
import { parseRecipe, patchRecipe, roomFiles, type LevelRecipe } from '../core/procgen';
import { findGameRoot, listAssets, rel, sceneOfPath } from '../core/project';
import { findImage } from '../core/tilemap-project';
import { Controller, registry, setupWebview, type WebviewMessage } from '../panel';

export interface ProcgenState {
  file: string;
  recipe?: LevelRecipe;
  /** Hand-made rooms the recipe names. */
  templates: Record<string, unknown>;
  /** URL of each tileset image. */
  images: Record<string, string>;
  error?: string;
}

/**
 * Preview of a generated level: the page runs the generator of `@blacklight/procgen` itself, so it
 * shows the level the game makes with the same seed. Its fields are written in the recipe, one
 * undo step each.
 */
export class ProcgenController extends Controller<ProcgenState> {
  readonly kind = 'procgen';
  private readonly root: string;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly document: vscode.TextDocument) {
    super();
    const root = findGameRoot(document.uri.fsPath);
    if (!root) throw new Error('This recipe is not inside a game (no game.config.ts above it).');
    this.root = root;
    const later = () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.push(), 120);
    };
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(root, '{assets,scenes,objects}/**/*.{tilemap.json,png,jpg,webp}'),
    );
    this.disposables.push(
      watcher,
      watcher.onDidChange(later),
      watcher.onDidCreate(later),
      watcher.onDidDelete(later),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document === document && event.contentChanges.length > 0) later();
      }),
      { dispose: () => clearTimeout(this.timer) },
    );
  }

  state(): ProcgenState {
    const path = this.document.uri.fsPath;
    const state: ProcgenState = { file: rel(this.root, path), templates: {}, images: {} };
    try {
      state.recipe = parseRecipe(this.document.getText());
      state.templates = roomFiles(this.root, path, state.recipe);
    } catch (error) {
      state.error = (error as Error).message;
      return state;
    }
    const assets = listAssets(this.root);
    const scene = sceneOfPath(this.root, path);
    const tilesets = [
      ...(state.recipe.tiles?.tilesets ?? []),
      ...Object.values(state.templates).flatMap(
        (room) => (room as { tilesets?: { image: string }[] }).tilesets ?? [],
      ),
    ];
    for (const { image } of tilesets) {
      const found = typeof image === 'string' ? findImage(assets, image, scene) : undefined;
      const file = found && join(this.root, found);
      if (file && existsSync(file))
        state.images[image] =
          `${this.uri(vscode.Uri.file(file))}?v=${Math.round(statSync(file).mtimeMs)}`;
    }
    return state;
  }

  protected async handle(message: WebviewMessage): Promise<unknown> {
    switch (message.type) {
      case 'patch': {
        const next = patchRecipe(parseRecipe(this.document.getText()), message.patch);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(
          this.document.uri,
          new vscode.Range(0, 0, this.document.lineCount, 0),
          formatJson(next),
        );
        if (!(await vscode.workspace.applyEdit(edit)))
          throw new Error(
            `VS Code refused to edit ${rel(this.root, this.document.uri.fsPath)}; it may be read-only.`,
          );
        return undefined;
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
      case 'copySeed': {
        const { seed } = message;
        if (typeof seed !== 'string' || seed.length > 200)
          throw new Error('seed: expected a text.');
        await vscode.env.clipboard.writeText(seed);
        return undefined;
      }
      default:
        throw new Error(`Unknown message ${String(message.type)}`);
    }
  }
}

export class ProcgenEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(private readonly extension: vscode.Uri) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const controller = registry.add(new ProcgenController(document));
    setupWebview(panel.webview, this.extension, controller, 'procgen', 'Generated level');
    controller.attach(panel.webview, panel.onDidDispose);
  }
}
