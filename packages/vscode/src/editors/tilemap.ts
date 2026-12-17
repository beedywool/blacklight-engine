import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as ts from 'typescript';
import * as vscode from 'vscode';
import type { Projection } from '../core/engine';
import type { ObjectType } from '../core/map-objects';
import { sceneStatics } from '../core/layout';
import {
  extension as extensionOf,
  findGameRoot,
  IMAGE_EXTENSIONS,
  listAssets,
  rel,
  sceneFile,
  sceneOfPath,
} from '../core/project';
import { pngSize } from '../core/sheet';
import { toFolderName, validateName } from '../core/templates';
import { applyMapEdit, parseMap, tilesetsOf, type MapFile } from '../core/tilemap';
import { checkMapEdits } from '../core/tilemap-check';
import {
  findImage,
  guessTileSize,
  imageRef,
  knownNames,
  mapObjectTypes,
  newMapFile,
  type KnownNames,
  type NewMap,
} from '../core/tilemap-project';
import { changedRange, patchMapText } from '../core/tilemap-text';
import { readDevServer, type DebugClient } from '../core/debug-client';
import { runDevServer, whenDevServer } from '../dev-server';
import { gameRoot, guarded } from '../game';
import type { LiveGame } from '../live';
import { Controller, registry, setupWebview, type WebviewMessage } from '../panel';

/** An image of the game a tileset can use. */
export interface MapImage {
  /** How a map names it. */
  ref: string;
  path: string;
  url: string;
}

/** The running games that follow the map. */
export interface MapLive {
  /** `missing`: no dev server; `starting`: the editor started one. */
  status: 'missing' | 'starting' | 'connected' | 'error';
  /** Maps of this file on screen, over every running game. */
  maps: number;
  error?: string;
}

/** What surrounds the map: it changes when files of the game do, not with each edit. */
interface Surroundings {
  /** URL of each image the tilesets name; missing when no file answers to the name. */
  images: Record<string, string>;
  /** Images to choose from for a tileset. */
  choices: MapImage[];
  types: ObjectType[];
  names: KnownNames;
  scene?: string;
  /** `static layers` of the scene. */
  sceneLayers: string[];
}

export interface TilemapEditorState extends Surroundings {
  file: string;
  /**
   * Version of the map: `<epoch>.<edit>`. The page applies its own edits itself, so it already has
   * the map of the version it asked for; `map` is sent when the file changed in another way.
   */
  rev: string;
  map?: MapFile;
  error?: string;
  live: MapLive;
}

/**
 * Tile map editor: paints `.tilemap.json` files. The page sends edits, not maps: each is checked,
 * applied to the map and written as the smallest change of the text, which makes it one undo step
 * of VS Code. Running games get the map as it is edited.
 */
export class TilemapEditorController extends Controller<TilemapEditorState> {
  readonly kind = 'tilemap';
  readonly root: string;
  live: MapLive = { status: 'missing', maps: 0 };
  private text = '';
  private map: MapFile | undefined;
  private error: string | undefined;
  private epoch = 0;
  private edit = 0;
  /** Version the page has. */
  private pageRev: string | undefined;
  private light = false;
  private around: Surroundings | undefined;
  /** The map as the game imported it: what is on disk. */
  private saved: MapFile | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private waiting = false;

  constructor(
    readonly document: vscode.TextDocument,
    private readonly game?: LiveGame,
  ) {
    super();
    const root = findGameRoot(document.uri.fsPath);
    if (!root) throw new Error('This map is not inside a game (no game.config.ts above it).');
    this.root = root;
    this.read();
    this.readSaved();
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(
        root,
        '{assets,scenes,objects}/**/*.{ts,js,json,png,jpg,webp,ogg,wav,mp3}',
      ),
    );
    const changed = (uri: vscode.Uri) => {
      if (uri.fsPath === document.uri.fsPath) return;
      this.around = undefined;
      this.later('around', 200, () => void this.push());
    };
    this.disposables.push(
      watcher,
      watcher.onDidChange(changed),
      watcher.onDidCreate(changed),
      watcher.onDidDelete(changed),
      vscode.workspace.onDidChangeTextDocument((event) => {
        // Our own edits come back here with the text we wrote.
        if (event.document !== document || document.getText() === this.text) return;
        this.later('text', 60, () => {
          if (document.getText() === this.text) return;
          this.read();
          void this.push();
          this.sync();
        });
      }),
      vscode.workspace.onDidSaveTextDocument((saved) => {
        if (saved === document) this.readSaved();
      }),
      { dispose: () => [...this.timers.values()].forEach(clearTimeout) },
    );
    if (game)
      this.disposables.push(
        // A page that (re)loads has the saved map: it gets the edits made since.
        game.onGameEvent((event) => {
          if (event.type === 'hello' || event.type === 'scene') this.sync(300);
        }),
        game.onDidChange(() => {
          if (!game.connected && this.live.status === 'connected') void this.start();
        }),
      );
  }

  private later(key: string, ms: number, run: () => void): void {
    clearTimeout(this.timers.get(key));
    this.timers.set(key, setTimeout(run, ms));
  }

  /** Takes the document's text as the map: a new epoch, which the page does not have. */
  private read(): void {
    this.text = this.document.getText();
    this.epoch++;
    this.edit = 0;
    try {
      const map = parseMap(this.text);
      const images = (m: MapFile | undefined) =>
        m &&
        tilesetsOf(m)
          .map((t) => t.image)
          .join('\n');
      if (images(map) !== images(this.map)) this.around = undefined;
      this.map = map;
      this.error = undefined;
    } catch (error) {
      this.map = undefined;
      this.error = (error as Error).message;
    }
  }

  private readSaved(): void {
    try {
      this.saved = parseMap(readFileSync(this.document.uri.fsPath, 'utf8'));
    } catch {
      this.saved = undefined;
    }
  }

  private get rev(): string {
    return `${this.epoch}.${this.edit}`;
  }

  override receive(message: WebviewMessage): Promise<unknown> {
    if (message?.type === 'ready') this.pageRev = undefined;
    return super.receive(message);
  }

  override push(): Promise<void> {
    this.light = this.pageRev === this.rev;
    this.pageRev = this.rev;
    const sent = super.push();
    this.light = false;
    return sent;
  }

  state(): TilemapEditorState {
    return {
      file: vscode.workspace.asRelativePath(this.document.uri),
      rev: this.rev,
      ...(!this.light && this.map && { map: this.map }),
      ...(this.error !== undefined && { error: this.error }),
      live: this.live,
      ...(this.around ??= this.look()),
    };
  }

  private look(): Surroundings {
    const assets = listAssets(this.root);
    const scene = sceneOfPath(this.root, this.document.uri.fsPath);
    const url = (path: string) => {
      const file = join(this.root, path);
      return `${this.uri(vscode.Uri.file(file))}?v=${Math.round(statSync(file).mtimeMs)}`;
    };
    const images: Record<string, string> = {};
    for (const { image } of this.map ? tilesetsOf(this.map) : []) {
      const path = findImage(assets, image, scene);
      if (path) images[image] = url(path);
    }
    const code = scene && sceneFile(this.root, scene);
    return {
      images,
      choices: assets
        .filter((a) => IMAGE_EXTENSIONS.has(extensionOf(a)))
        .map((path) => ({ ref: imageRef(assets, path, scene), path, url: url(path) })),
      types: mapObjectTypes(ts, this.root, scene),
      names: knownNames(this.root, assets),
      ...(scene && { scene }),
      sceneLayers: code && existsSync(code) ? sceneStatics(readFileSync(code, 'utf8')).layers : [],
    };
  }

  protected handle(message: WebviewMessage): Promise<unknown> | unknown {
    switch (message.type) {
      case 'edits': {
        // One after the other: each is written before the next is read.
        const run = this.queue.then(() => this.apply(message.base, message.edits));
        this.queue = run.catch(() => undefined);
        return run;
      }
      case 'save':
        return this.document.save();
      case 'undo':
      case 'redo':
        return vscode.commands.executeCommand(message.type);
      case 'openText':
        return vscode.commands.executeCommand('vscode.openWith', this.document.uri, 'default');
      case 'startDevServer':
        this.live = { status: 'starting', maps: 0 };
        runDevServer(this.root);
        return this.start();
      case 'openObject': {
        const type = String(message.name);
        const file = [`scenes/${this.state().scene}/objects`, 'objects']
          .flatMap((dir) => {
            const name = toFolderName(type);
            return ['ts', 'js'].map((e) => join(this.root, dir, name, `${name}.object.${e}`));
          })
          .find(existsSync);
        if (!file) throw new Error(`No object "${type}" in objects/ or the scene.`);
        return vscode.window
          .showTextDocument(vscode.Uri.file(file), { viewColumn: vscode.ViewColumn.Beside })
          .then(() => rel(this.root, file));
      }
      default:
        throw new Error(`Unknown message ${String(message.type)}`);
    }
  }

  private async apply(base: unknown, given: unknown): Promise<string> {
    try {
      if (!this.map) throw new Error('The map has an error: fix it as text first.');
      if (this.document.getText() !== this.text) this.read();
      if (base !== undefined && base !== this.rev)
        throw new Error('The map changed outside the editor: the last change was not applied.');
      const edits = checkMapEdits(given);
      const map = edits.reduce(applyMapEdit, this.map!);
      const text = patchMapText(this.text, this.map!, map);
      const range = changedRange(this.text, text);
      if (range) {
        const change = new vscode.WorkspaceEdit();
        change.replace(
          this.document.uri,
          new vscode.Range(
            this.document.positionAt(range.start),
            this.document.positionAt(range.end),
          ),
          range.text,
        );
        const before = this.text;
        this.text = text;
        if (!(await vscode.workspace.applyEdit(change))) {
          this.text = before;
          throw new Error(
            `VS Code refused to edit ${vscode.workspace.asRelativePath(this.document.uri)}; it may be read-only.`,
          );
        }
      }
      if (edits.some((e) => e.op.startsWith('tileset'))) this.around = undefined;
      this.map = map;
      this.edit++;
      this.pageRev = base === undefined ? undefined : this.rev;
      this.sync();
      return this.rev;
    } catch (error) {
      // The page has applied the edit already: it gets the real map back.
      this.epoch++;
      this.edit = 0;
      await this.push();
      throw error;
    }
  }

  // ——— The running games ———

  /** Connects to the dev server, or waits for one. */
  async start(): Promise<void> {
    if (!this.game || this.disposed) return;
    if (!readDevServer(this.root)) {
      if (this.live.status !== 'starting') this.live = { status: 'missing', maps: 0 };
      await this.push();
      if (this.waiting) return;
      this.waiting = true;
      this.disposables.push(
        whenDevServer(this.root, () => {
          this.waiting = false;
          void this.start();
        }),
      );
      return;
    }
    try {
      const client = await this.game.connect(this.document.uri);
      this.live = { status: 'connected', maps: 0 };
      // Games that run already answer, which makes them known.
      await client.request('hello', {}, { timeout: 1000 }).catch(() => undefined);
      await this.syncGames();
    } catch (error) {
      this.live = { status: 'error', maps: 0, error: (error as Error).message };
      await this.push();
    }
  }

  private sync(ms = 120): void {
    if (this.live.status === 'connected' || this.live.status === 'error')
      this.later('sync', ms, () => void this.syncGames());
  }

  /** Sends the map, saved or not, to every running game. */
  async syncGames(): Promise<void> {
    const client = this.game?.client;
    if (!client || client.closed || !this.map) return;
    const before = JSON.stringify(this.live);
    const answers = await this.ask(client);
    const failed = answers.find((a): a is Error => a instanceof Error);
    this.live = failed
      ? { status: 'error', maps: 0, error: failed.message }
      : { status: 'connected', maps: (answers as number[]).reduce((sum, n) => sum + n, 0) };
    if (JSON.stringify(this.live) !== before) await this.push();
  }

  private ask(client: DebugClient): Promise<(number | Error)[]> {
    const params = {
      file: rel(this.root, this.document.uri.fsPath),
      saved: this.saved ?? this.map,
      map: this.map,
    };
    return Promise.all(
      [...client.games.keys()].map((target) =>
        client.request<{ maps: number }>('editor.tilemap', params, { target, timeout: 5000 }).then(
          ({ maps }) => maps,
          (error: Error) => {
            if (/No game answered|closed the connection/.test(error.message)) {
              // A closed tab: not waited for again. It is back with its next `hello`.
              client.games.delete(target);
              return 0;
            }
            return /Unknown debug method/.test(error.message)
              ? new Error(
                  'The engine of the game cannot follow a map: update @blacklight/core (`blacklight upgrade`).',
                )
              : error;
          },
        ),
      ),
    );
  }
}

export class TilemapEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(
    private readonly extension: vscode.Uri,
    private readonly live?: LiveGame,
  ) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const controller = registry.add(new TilemapEditorController(document, this.live));
    setupWebview(panel.webview, this.extension, controller, 'tilemap', 'Tile map');
    controller.attach(panel.webview, panel.onDidDispose);
    void controller.start();
  }
}

/** Options of `blacklight.newTilemap` when called from code or tests. */
export type NewTilemapOptions = Partial<NewMap>;

/** Registers **New Tile Map**: asks for what it was not given, writes the file and opens it. */
export function registerTilemapCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'blacklight.newTilemap',
      guarded(async (arg?: vscode.Uri | NewTilemapOptions) => {
        const uri = arg instanceof vscode.Uri ? arg : undefined;
        const options: NewTilemapOptions = arg && !uri ? (arg as NewTilemapOptions) : {};
        const root = gameRoot(uri);
        const answers = await askNewMap(root, uri, options);
        if (!answers) return undefined;
        const { path, text } = newMapFile(root, answers);
        const file = vscode.Uri.file(join(root, path));
        if (existsSync(file.fsPath)) throw new Error(`${path} already exists.`);
        await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(text));
        await vscode.commands.executeCommand('vscode.openWith', file, 'blacklight.tilemapEditor');
        return path;
      }),
    ),
  );
}

async function askNewMap(
  root: string,
  uri: vscode.Uri | undefined,
  given: NewTilemapOptions,
): Promise<NewMap | undefined> {
  const { window } = vscode;
  const folderOf = (path: string) =>
    rel(root, existsSync(path) && statSync(path).isDirectory() ? path : dirname(path));
  const active = window.activeTextEditor?.document.uri.fsPath;
  let folder = given.folder ?? (uri && folderOf(uri.fsPath));
  if (folder === undefined) {
    const scene = active && findGameRoot(active) === root ? sceneOfPath(root, active) : undefined;
    folder = scene ? `scenes/${scene}` : 'assets';
  }
  if (folder.startsWith('..')) throw new Error('Choose a folder of the game.');
  // The images of a scene are in its assets/ folder; the map goes next to its code.
  folder = folder.replace(/^(scenes\/[^/]+)\/assets$/, '$1');
  let name = given.name;
  if (name === undefined) {
    name = await window.showInputBox({
      prompt: `Name of the new map, in ${folder}/`,
      placeHolder: 'town',
      value: /^scenes\/([^/]+)/.exec(folder)?.[1] ?? '',
      validateInput: (v) =>
        validateName(v) ??
        (existsSync(join(root, folder, `${toFolderName(v)}.tilemap.json`))
          ? `"${toFolderName(v)}" already exists; choose another name.`
          : undefined),
    });
    if (!name) return undefined;
  }
  const problem = validateName(name);
  if (problem) throw new Error(problem);
  const images = listAssets(root).filter((a) => IMAGE_EXTENSIONS.has(extensionOf(a)));
  if (images.length === 0)
    throw new Error("A map needs a tileset image: put one in assets/ or in the scene's assets/.");
  const image =
    given.image ?? (await window.showQuickPick(images, { placeHolder: 'Image of the tileset' }));
  if (!image) return undefined;
  const numbers = async (
    prompt: string,
    value: string,
    most: number,
  ): Promise<[number, number] | undefined> => {
    const read = (text: string) =>
      /^\s*(\d+)\s*[x×, ]\s*(\d+)\s*$/i.exec(text)?.slice(1).map(Number);
    const answer = await window.showInputBox({
      prompt,
      value,
      validateInput: (text) => {
        const size = read(text);
        return size?.every((n) => n >= 1 && n <= most)
          ? undefined
          : `Type two whole numbers from 1 to ${most}, for example ${value}.`;
      },
    });
    return answer === undefined ? undefined : (read(answer) as [number, number]);
  };
  let { tileWidth, tileHeight, projection, columns, rows } = given;
  if (tileWidth === undefined || tileHeight === undefined) {
    const guess = guessTileSize(image);
    const known = /@\d+x\d+/.test(image);
    const png = pngSize(readFileSync(join(root, image)));
    const size =
      known || (given.name && given.image)
        ? ([guess.tileWidth, guess.tileHeight] as [number, number])
        : await numbers(
            `Size of a tile in pixels${png ? ` (the image is ${png.width} × ${png.height})` : ''}`,
            `${guess.tileWidth} x ${guess.tileHeight}`,
            4096,
          );
    if (!size) return undefined;
    [tileWidth, tileHeight] = size;
  }
  if (projection === undefined && !(given.name && given.image)) {
    const pick = await window.showQuickPick(
      [
        { label: 'Orthogonal', description: 'Rows and columns', value: 'orthogonal' as Projection },
        { label: 'Isometric', description: 'Diamonds', value: 'isometric' as Projection },
        {
          label: 'Staggered',
          description: 'Diamonds in a rectangular map',
          value: 'staggered' as Projection,
        },
      ],
      { placeHolder: 'How the cells are laid out' },
    );
    if (!pick) return undefined;
    projection = pick.value;
  }
  if (columns === undefined || rows === undefined) {
    const size =
      given.name && given.image ? [40, 24] : await numbers('Size in cells', '40 x 24', 2000);
    if (!size) return undefined;
    [columns, rows] = size as [number, number];
  }
  return {
    folder,
    name: toFolderName(name),
    image,
    tileWidth,
    tileHeight,
    columns,
    rows,
    projection,
  };
}
