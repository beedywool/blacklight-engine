import * as vscode from 'vscode';
import { registerFileCommands } from './commands';
import { completionData, registerCompletion } from './completion-provider';
import { AnimationEditorProvider } from './editors/animation';
import { openSceneEditor, SceneEditorProvider } from './editors/scene';
import { SlicerEditorProvider } from './editors/slicer';
import { registerTilemapCommands, TilemapEditorProvider } from './editors/tilemap';
import { ParticlesEditorProvider, registerParticlesCommands } from './editors/particles';
import { ProcgenEditorProvider } from './editors/procgen';
import { SkeletonEditorProvider } from './editors/skeleton';
import { SequenceEditorProvider } from './editors/sequence';
import { TimelineEditorProvider } from './editors/timeline';
import { listScenes, sceneFile, sceneOfPath } from './core/project';
import { gameRoot, guarded } from './game';
import { LiveGame, registerLive, type LaunchProvider, type ObjectsTree } from './live';
import { registerLocalization } from './localization';
import { registerPlugins, type PluginsTree } from './modules-view';
import { LOCAL_FRAMES, openPanel, registry, type ControllerRegistry } from './panel';
import { registerProfiler } from './profiler';
import {
  AssetsController,
  ConfigController,
  configDocument,
  previewUri,
  UiPreviewController,
  writePreviewFile,
} from './panels';

/** What `activate` returns: used by the integration tests and by other extensions. */
export interface BlacklightApi {
  controllers: ControllerRegistry;
  live: LiveGame;
  objects: ObjectsTree;
  plugins: PluginsTree;
  launch: LaunchProvider;
  completionData: typeof completionData;
}

export function activate(context: vscode.ExtensionContext): BlacklightApi {
  const extension = context.extensionUri;
  const live = new LiveGame();
  registerFileCommands(context);
  registerTilemapCommands(context);
  registerParticlesCommands(context);
  registerCompletion(context);
  registerLocalization(context);
  const { tree: objects, launch } = registerLive(context, live);
  registerProfiler(context, live);
  const plugins = registerPlugins(context, live);
  const editor = { webviewOptions: { retainContextWhenHidden: true } };

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      'blacklight.animationEditor',
      new AnimationEditorProvider(extension),
      editor,
    ),
    vscode.window.registerCustomEditorProvider(
      'blacklight.sceneEditor',
      new SceneEditorProvider(extension, live),
      editor,
    ),
    vscode.window.registerCustomEditorProvider(
      'blacklight.timelineEditor',
      new TimelineEditorProvider(extension, live),
      editor,
    ),
    vscode.window.registerCustomEditorProvider(
      'blacklight.sequenceEditor',
      new SequenceEditorProvider(extension, live),
      editor,
    ),
    vscode.window.registerCustomEditorProvider(
      'blacklight.tilemapEditor',
      new TilemapEditorProvider(extension, live),
      editor,
    ),
    vscode.window.registerCustomEditorProvider(
      'blacklight.procgenEditor',
      new ProcgenEditorProvider(extension),
      editor,
    ),
    vscode.window.registerCustomEditorProvider(
      'blacklight.particlesEditor',
      new ParticlesEditorProvider(extension, live),
      editor,
    ),
    vscode.window.registerCustomEditorProvider(
      'blacklight.skeletonPreview',
      new SkeletonEditorProvider(extension),
      editor,
    ),
    vscode.window.registerCustomEditorProvider(
      'blacklight.sheetSlicer',
      new SlicerEditorProvider(extension),
      editor,
    ),

    vscode.commands.registerCommand(
      'blacklight.openAnimationEditor',
      guarded(async (uri?: vscode.Uri) => {
        const target = uri ?? vscode.window.activeTextEditor?.document.uri;
        if (!target?.fsPath.endsWith('.anim.json'))
          throw new Error('Open an .anim.json file first.');
        await vscode.commands.executeCommand(
          'vscode.openWith',
          target,
          'blacklight.animationEditor',
          vscode.ViewColumn.Beside,
        );
        return registry.latest('animation');
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.sliceSheet',
      guarded(async (uri?: vscode.Uri) => {
        if (!uri?.fsPath.endsWith('.png'))
          throw new Error('Choose a .png sprite sheet in the explorer.');
        await vscode.commands.executeCommand('vscode.openWith', uri, 'blacklight.sheetSlicer');
        return registry.latest('slicer');
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.openSceneEditor',
      guarded(async (target?: vscode.Uri | string) => {
        const root = gameRoot(target instanceof vscode.Uri ? target : undefined);
        // The scene of the active file (its .scene.ts, its layout, one of its objects) needs no question.
        const active = vscode.window.activeTextEditor?.document.uri.fsPath;
        let scene =
          target ?? (active && /[\\/]scenes[\\/]([^\\/]+)[\\/]/.exec(active)?.[1]) ?? undefined;
        if (!scene) {
          scene = await vscode.window.showQuickPick(listScenes(root), {
            placeHolder: 'Scene to edit',
          });
          if (!scene) return undefined;
        }
        await openSceneEditor(root, scene);
        return registry.latest('scene');
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.previewScene',
      guarded(async (target?: unknown) => {
        // From the explorer or an editor (a file or folder of the scene), the Live Objects view (a
        // scene node), a script (the scene's name), or the palette (the active file, else a list).
        const uri = target instanceof vscode.Uri ? target : undefined;
        const root = gameRoot(uri);
        const active = vscode.window.activeTextEditor?.document.uri.fsPath;
        let scene =
          typeof target === 'string'
            ? target
            : isSceneNode(target)
              ? target.name
              : uri
                ? sceneOfPath(root, uri.fsPath)
                : active && sceneOfPath(root, active);
        if (uri && !scene)
          throw new Error(
            `${vscode.workspace.asRelativePath(uri)} is not in a scene folder: preview a scenes/<scene>/ file or folder.`,
          );
        if (!scene) {
          scene = await vscode.window.showQuickPick(listScenes(root), {
            placeHolder: 'Scene to preview',
          });
          if (!scene) return undefined;
        }
        if (!listScenes(root).includes(scene))
          throw new Error(
            `No scene "${scene}" in this game: scenes are the folders with scenes/<name>/<name>.scene.ts.`,
          );
        const controller = new UiPreviewController(
          vscode.Uri.file(sceneFile(root, scene)),
          live,
          scene,
        );
        openPanel(extension, controller, 'blacklight.uiPreview', `Preview scene ${scene}`, {
          frames: LOCAL_FRAMES,
          column: vscode.ViewColumn.Beside,
        });
        await controller.start();
        return controller;
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.previewUi',
      guarded(async (uri?: vscode.Uri) => {
        const file = uri ?? vscode.window.activeTextEditor?.document.uri;
        if (!file?.fsPath.endsWith('.vue'))
          throw new Error('Open a .vue screen or component first.');
        const controller = new UiPreviewController(file, live);
        openPanel(extension, controller, 'blacklight.uiPreview', `Preview ${controller.screen}`, {
          frames: LOCAL_FRAMES,
          column: vscode.ViewColumn.Beside,
        });
        await controller.start();
        return controller;
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.createPreviewFile',
      guarded(async (uri?: vscode.Uri) => {
        const file = uri ?? vscode.window.activeTextEditor?.document.uri;
        if (!file?.fsPath.endsWith('.vue'))
          throw new Error('Open a .vue screen or component first.');
        // Read from the component's source: works without a running dev server.
        const path = await writePreviewFile(file, []);
        await vscode.window.showTextDocument(previewUri(file));
        return path;
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.openConfig',
      guarded(async (uri?: vscode.Uri) => {
        const { root, document } = await configDocument(uri);
        const controller = new ConfigController(document, root);
        openPanel(extension, controller, 'blacklight.config', 'Game configuration');
        return controller;
      }),
    ),
    vscode.commands.registerCommand(
      'blacklight.openAssets',
      guarded(async (uri?: vscode.Uri) => {
        const controller = new AssetsController(gameRoot(uri));
        openPanel(extension, controller, 'blacklight.assets', 'Assets');
        return controller;
      }),
    ),
  );

  return { controllers: registry, live, objects, plugins, launch, completionData };
}

export function deactivate(): void {}

/** A scene node of the Live Objects view. */
function isSceneNode(value: unknown): value is { kind: 'scene'; name: string } {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as { kind?: unknown }).kind === 'scene' &&
    typeof (value as { name?: unknown }).name === 'string'
  );
}
