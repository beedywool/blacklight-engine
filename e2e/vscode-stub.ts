// The parts of the `vscode` module a custom editor uses, for tests that run the editor's own
// controller and page in a browser instead of VS Code: text documents whose edits are undo steps,
// events, and a webview that a test connects to a page.
import { pathToFileURL } from 'node:url';

type Listener<T> = (event: T) => void;

export class EventEmitter<T> {
  private readonly listeners = new Set<Listener<T>>();
  readonly event = (listener: Listener<T>) => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };
  fire(event: T): void {
    for (const listener of [...this.listeners]) listener(event);
  }
}

export class Uri {
  private constructor(
    readonly fsPath: string,
    private readonly text: string,
  ) {}
  static file(path: string): Uri {
    return new Uri(path, pathToFileURL(path).href);
  }
  static parse(text: string): Uri {
    return new Uri(text, text);
  }
  toString(): string {
    return this.text;
  }
}

export class TextDocument {
  readonly past: string[] = [];
  private readonly future: string[] = [];
  constructor(
    readonly uri: Uri,
    private text: string,
  ) {}
  get lineCount(): number {
    return this.text.split('\n').length;
  }
  getText(): string {
    return this.text;
  }
  private set(text: string): void {
    this.text = text;
    changed.fire({ document: this, contentChanges: [{ text }] });
  }
  /** One edit, as the editor makes it: one undo step. */
  write(text: string): void {
    this.past.push(this.text);
    this.future.length = 0;
    this.set(text);
  }
  undo(): void {
    if (this.past.length === 0) return;
    this.future.push(this.text);
    this.set(this.past.pop()!);
  }
  redo(): void {
    if (this.future.length === 0) return;
    this.past.push(this.text);
    this.set(this.future.pop()!);
  }
}

const changed = new EventEmitter<{ document: TextDocument; contentChanges: unknown[] }>();
let document: TextDocument | undefined;

export function openDocument(path: string, text: string): TextDocument {
  return (document = new TextDocument(Uri.file(path), text));
}

export class Range {
  readonly numbers: number[];
  constructor(...numbers: number[]) {
    this.numbers = numbers;
  }
}
export class WorkspaceEdit {
  text = '';
  replace(_uri: Uri, _range: Range, text: string): void {
    this.text = text;
  }
}
export class TreeItem {}
export class ThemeIcon {}
export class ThemeColor {}

export const workspace = {
  workspaceFolders: [],
  onDidChangeTextDocument: changed.event,
  applyEdit: (edit: WorkspaceEdit) => {
    document?.write(edit.text);
    return Promise.resolve(true);
  },
};
export const window = { activeTextEditor: undefined, terminals: [] };
export const commands = {
  executeCommand: (name: string) => {
    if (name === 'undo') document?.undo();
    if (name === 'redo') document?.redo();
    return Promise.resolve();
  },
};
export const env = { asExternalUri: (uri: Uri) => Promise.resolve(uri) };
