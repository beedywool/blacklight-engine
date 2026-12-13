// Starting the game's dev server from a panel, and noticing when one starts.
import * as vscode from 'vscode';
import { readDevServer, type DevServerInfo } from './core/debug-client';
import { cliCommand } from './modules-view';

/** Runs `blacklight dev` in the "Blacklight dev" terminal of the game folder. */
export function runDevServer(root: string): void {
  const terminal =
    vscode.window.terminals.find((t) => t.name === 'Blacklight dev') ??
    vscode.window.createTerminal({ name: 'Blacklight dev', cwd: root });
  terminal.show(true);
  terminal.sendText(cliCommand(root, ['dev']));
}

/**
 * Calls `found` once a dev server of the game runs (started from a panel, a terminal or a task),
 * checking every `ms`. Dispose to stop waiting.
 */
export function whenDevServer(
  root: string,
  found: (info: DevServerInfo) => void,
  ms = 1500,
): vscode.Disposable {
  const timer = setInterval(() => {
    const info = readDevServer(root);
    if (!info) return;
    clearInterval(timer);
    found(info);
  }, ms);
  return { dispose: () => clearInterval(timer) };
}
