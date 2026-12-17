import { existsSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import {
  checkI18n,
  editTranslation,
  fallbackLanguage,
  keyAt,
  messageText,
  readLocales,
  setMessage,
  translationTable,
  typedKey,
  type I18nIssue,
  type Override,
  type TranslationTable,
} from './core/i18n';
import { findGameRoot, rel } from './core/project';
import { gameRoot, guarded } from './game';
import { Controller, openPanel, registry, replaceDocument, type WebviewMessage } from './panel';

const SOURCES: vscode.DocumentSelector = [
  { language: 'typescript', scheme: 'file' },
  { language: 'javascript', scheme: 'file' },
  { language: 'vue', scheme: 'file' },
];
/** Files whose text changes what the checks find. */
const CHECKED = /\.(?:json|ink|vue|[cm]?[jt]s)$/;
const DELAY = 400;

/** Unsaved editors, read in place of the files on disk. */
function unsaved(): Override {
  const texts = new Map(
    vscode.workspace.textDocuments
      .filter((d) => d.isDirty && d.uri.scheme === 'file')
      .map((d) => [d.uri.fsPath, d.getText()]),
  );
  return (path) => texts.get(path);
}

const hasLocales = (root: string) => existsSync(join(root, 'locales'));

// ---------------------------------------------------------------- diagnostics

function diagnostic(issue: I18nIssue): vscode.Diagnostic {
  const line = issue.line - 1;
  const start = (issue.column ?? 1) - 1;
  const range = new vscode.Range(
    line,
    start,
    line,
    issue.column === undefined ? 1000 : start + Math.max(1, issue.length ?? 1),
  );
  const unused = issue.rule === 'unused-key';
  const result = new vscode.Diagnostic(
    range,
    issue.message,
    unused
      ? vscode.DiagnosticSeverity.Hint
      : issue.severity === 'error'
        ? vscode.DiagnosticSeverity.Error
        : vscode.DiagnosticSeverity.Warning,
  );
  result.source = 'Blacklight';
  result.code = issue.rule;
  if (unused) result.tags = [vscode.DiagnosticTag.Unnecessary];
  return result;
}

/** Keeps the Problems view in step with the checks of `blacklight i18n check`. */
function registerDiagnostics(context: vscode.ExtensionContext): void {
  const collection = vscode.languages.createDiagnosticCollection('blacklight-i18n');
  const reported = new Map<string, vscode.Uri[]>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const check = (root: string) => {
    timers.delete(root);
    for (const uri of reported.get(root) ?? []) collection.delete(uri);
    reported.delete(root);
    if (!hasLocales(root)) return;
    const override = unsaved();
    let issues: I18nIssue[];
    try {
      issues = checkI18n(root, { fallback: fallbackLanguage(root, override), override }).issues;
    } catch {
      // A file went away while it was read: its event starts another check.
      return;
    }
    const byFile = new Map<string, vscode.Diagnostic[]>();
    for (const issue of issues) {
      if (issue.severity === 'info') continue;
      byFile.set(issue.file, [...(byFile.get(issue.file) ?? []), diagnostic(issue)]);
    }
    const uris: vscode.Uri[] = [];
    for (const [file, list] of byFile) {
      const uri = vscode.Uri.file(join(root, file));
      collection.set(uri, list);
      uris.push(uri);
    }
    reported.set(root, uris);
  };
  const later = (uri: vscode.Uri) => {
    if (uri.scheme !== 'file' || !CHECKED.test(uri.fsPath)) return;
    if (/[\\/](?:node_modules|\.blacklight|dist)[\\/]/.test(uri.fsPath)) return;
    const root = findGameRoot(uri.fsPath);
    if (!root) return;
    clearTimeout(timers.get(root));
    timers.set(
      root,
      setTimeout(() => check(root), DELAY),
    );
  };

  const watcher = vscode.workspace.createFileSystemWatcher('**/*.{json,ink,vue,ts,js}');
  context.subscriptions.push(
    collection,
    watcher,
    watcher.onDidCreate(later),
    watcher.onDidChange(later),
    watcher.onDidDelete(later),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges.length > 0) later(event.document.uri);
    }),
    vscode.workspace.onDidOpenTextDocument((document) => {
      const root = findGameRoot(document.uri.fsPath);
      if (root && !reported.has(root)) later(document.uri);
    }),
    { dispose: () => timers.forEach((timer) => clearTimeout(timer)) },
  );
  try {
    later(vscode.Uri.file(join(gameRoot(), 'game.config.ts')));
  } catch {
    // No game in this workspace yet.
  }
}

// ---------------------------------------------------------------- completion and hover

/** A key's text in every language, as Markdown. */
function describe(root: string, key: string): vscode.MarkdownString | undefined {
  const locales = readLocales(root, unsaved());
  if (locales.length === 0) return undefined;
  const text = new vscode.MarkdownString();
  for (const locale of locales) {
    text.appendMarkdown(`**${locale.lang}** `);
    const message = messageText(locale, key);
    if (message === undefined) text.appendMarkdown('*missing*');
    else text.appendText(message);
    text.appendMarkdown('  \n');
  }
  return text;
}

function registerKeys(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      SOURCES,
      {
        provideCompletionItems(document, position) {
          const root = findGameRoot(document.uri.fsPath);
          if (!root || !hasLocales(root)) return undefined;
          const typed = typedKey(
            document.getText(
              new vscode.Range(new vscode.Position(Math.max(0, position.line - 20), 0), position),
            ),
          );
          if (typed === undefined) return undefined;
          const override = unsaved();
          const locales = readLocales(root, override);
          const fallback = fallbackLanguage(root, override);
          locales.sort((a, b) => Number(b.lang === fallback) - Number(a.lang === fallback));
          // The dot is not part of a word: the range covers the whole key typed so far.
          const range = new vscode.Range(position.translate(0, -typed.length), position);
          return [...new Set(locales.flatMap((l) => [...l.messages.keys()]))].map((key) => {
            const item = new vscode.CompletionItem(key, vscode.CompletionItemKind.Text);
            item.detail = locales.map((l) => messageText(l, key)).find((m) => m !== undefined);
            item.range = range;
            return item;
          });
        },
        resolveCompletionItem(item) {
          const document = vscode.window.activeTextEditor?.document;
          const root = document && findGameRoot(document.uri.fsPath);
          if (root && typeof item.label === 'string')
            item.documentation = describe(root, item.label);
          return item;
        },
      },
      "'",
      '"',
      '`',
      '.',
    ),
    vscode.languages.registerHoverProvider(SOURCES, {
      provideHover(document, position) {
        const root = findGameRoot(document.uri.fsPath);
        if (!root || !hasLocales(root)) return undefined;
        const found = keyAt(document.getText(), document.uri.fsPath, document.offsetAt(position));
        const text = found && describe(root, found.key);
        if (!text) return undefined;
        const target = encodeURIComponent(JSON.stringify([document.uri, found.key]));
        text.appendMarkdown(
          `\n[Open in the translation table](command:blacklight.openTranslations?${target})`,
        );
        text.isTrusted = { enabledCommands: ['blacklight.openTranslations'] };
        return new vscode.Hover(
          text,
          new vscode.Range(document.positionAt(found.start), document.positionAt(found.end)),
        );
      },
    }),
  );
}

// ---------------------------------------------------------------- translation table

export interface TranslationsState extends TranslationTable {
  /** Key to look for, from the link that opened the table; `id` changes with each link. */
  filter?: { key: string; id: number };
}

/** Every key next to its text in each language; an edit changes one message of one JSON file. */
export class TranslationsController extends Controller<TranslationsState> {
  readonly kind = 'translations';
  /** Brings the panel to the front. */
  reveal: (() => void) | undefined;
  private filter: TranslationsState['filter'];

  constructor(
    readonly root: string,
    key?: string,
  ) {
    super();
    if (key !== undefined) this.filter = { key, id: 1 };
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(
        root,
        '{locales,scenes,objects,ui,modules,behaviors,src}/**/*.{json,ts,js,vue}',
      ),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void this.push(), DELAY);
    };
    this.disposables.push(
      watcher,
      watcher.onDidCreate(later),
      watcher.onDidChange(later),
      watcher.onDidDelete(later),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (/^locales\/[^/]+\.json$/.test(rel(root, event.document.uri.fsPath))) later();
      }),
      { dispose: () => clearTimeout(timer) },
    );
  }

  state(): TranslationsState {
    return {
      ...translationTable(this.root, unsaved()),
      ...(this.filter && { filter: this.filter }),
    };
  }

  /** Shows the rows of a key, from a link to a table that is already open. */
  async show(key: string): Promise<void> {
    this.filter = { key, id: (this.filter?.id ?? 0) + 1 };
    await this.push();
  }

  private async document(language: string): Promise<vscode.TextDocument> {
    const locale = readLocales(this.root).find((l) => l.lang === language);
    if (!locale) throw new Error(`There is no locales/${language}.json.`);
    return vscode.workspace.openTextDocument(join(this.root, locale.path));
  }

  protected async handle(message: WebviewMessage): Promise<unknown> {
    const key = String(message.key ?? '').trim();
    switch (message.type) {
      case 'set': {
        const document = await this.document(String(message.language));
        const locale = readLocales(this.root, (path) =>
          path === document.uri.fsPath ? document.getText() : undefined,
        ).find((l) => l.lang === message.language)!;
        const text = editTranslation(document.getText(), locale, {
          key,
          value: String(message.value),
          ...(typeof message.form === 'string' && { form: message.form }),
        });
        await replaceDocument(document, text);
        // Saved at once, like the configuration form: the running game reads the file.
        await document.save();
        return key;
      }
      case 'add': {
        const table = this.state();
        if (table.rows.some((row) => row.key === key)) throw new Error(`"${key}" exists already.`);
        const language = table.languages.find((l) => l.tag === table.fallback);
        if (!language) throw new Error('Add a language file first: locales/en.json.');
        const document = await this.document(language.tag);
        await replaceDocument(
          document,
          setMessage(
            document.getText(),
            key,
            message.plural ? Object.fromEntries(language.forms.map((f) => [f, ''])) : '',
          ),
        );
        await document.save();
        return key;
      }
      case 'open': {
        const document = await this.document(String(message.language));
        const locale = readLocales(this.root, unsaved()).find((l) => l.lang === message.language);
        const at = document.positionAt(
          locale?.messages.get(key)?.keyStart ?? locale?.error?.offset ?? 0,
        );
        await vscode.window.showTextDocument(document, {
          viewColumn: vscode.ViewColumn.Beside,
          selection: new vscode.Range(at, at),
        });
        return undefined;
      }
      default:
        throw new Error(`Unknown message ${message.type}`);
    }
  }
}

/** Diagnostics, completion, hovers and the table of the game's translations. */
export function registerLocalization(context: vscode.ExtensionContext): void {
  registerDiagnostics(context);
  registerKeys(context);
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'blacklight.openTranslations',
      guarded(async (uri?: vscode.Uri | { path?: string }, key?: unknown) => {
        // A link in a hover passes the file as plain data.
        const file =
          uri instanceof vscode.Uri ? uri : uri?.path ? vscode.Uri.file(uri.path) : undefined;
        const root = gameRoot(file);
        const filter = typeof key === 'string' ? key : undefined;
        const open = registry.latest<TranslationsController>('translations');
        if (open && filter !== undefined && open.root === root) {
          open.reveal?.();
          await open.show(filter);
          return open;
        }
        const controller = new TranslationsController(root, filter);
        const panel = openPanel(
          context.extensionUri,
          controller,
          'blacklight.translations',
          'Translations',
        );
        controller.reveal = () => panel.reveal();
        return controller;
      }),
    ),
  );
}
