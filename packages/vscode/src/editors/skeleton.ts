import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { findGameRoot, listAssets, rel, sceneOfPath } from '../core/project';
import { readSkeleton, type ReadSkeleton } from '../core/skeleton';
import { findImage } from '../core/tilemap-project';
import { Controller, registry, setupWebview, type WebviewMessage } from '../panel';

export interface SkeletonState extends Partial<ReadSkeleton> {
  file: string;
  /** URL of the image. */
  image?: string;
  error?: string;
}

/**
 * Preview of a skeleton: the page poses it with the code of `@blacklight/skeletal`, so it moves as
 * in the game. It changes nothing in the file.
 */
export class SkeletonController extends Controller<SkeletonState> {
  readonly kind = 'skeleton';
  private readonly root: string | undefined;
  private character: string | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly document: vscode.TextDocument) {
    super();
    this.root = findGameRoot(document.uri.fsPath);
    const later = () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.push(), 120);
    };
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(this.root ?? dirname(document.uri.fsPath), '**/*.{json,png,webp}'),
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

  state(): SkeletonState {
    const path = this.document.uri.fsPath;
    const state: SkeletonState = { file: this.root ? rel(this.root, path) : path };
    try {
      Object.assign(state, readSkeleton(path, this.document.getText(), this.character));
      const image = this.image(path, state.skeleton!.image);
      if (!image)
        throw new Error(
          `The image "${state.skeleton!.image}" was not found. Put it next to the file, or in assets/.`,
        );
      state.image = `${this.uri(vscode.Uri.file(image))}?v=${Math.round(statSync(image).mtimeMs)}`;
    } catch (error) {
      state.error = (error as Error).message;
    }
    return state;
  }

  private image(path: string, ref: string): string | undefined {
    const near = join(dirname(path), ref);
    for (const extension of ['', '.png', '.webp', '.jpg'])
      if (existsSync(near + extension) && statSync(near + extension).isFile())
        return near + extension;
    if (!this.root) return undefined;
    const found = findImage(listAssets(this.root), ref, sceneOfPath(this.root, path));
    return found && join(this.root, found);
  }

  protected async handle(message: WebviewMessage): Promise<unknown> {
    switch (message.type) {
      case 'character':
        if (typeof message.name !== 'string') throw new Error('name: expected a text.');
        this.character = message.name;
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
}

export class SkeletonEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(private readonly extension: vscode.Uri) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const controller = registry.add(new SkeletonController(document));
    setupWebview(panel.webview, this.extension, controller, 'skeleton', 'Skeleton');
    controller.attach(panel.webview, panel.onDidDispose);
  }
}
