// What the desktop app registers for the current user so that a URL scheme starts it: files to write
// and commands to run, as data (tests read what would be done), and the code that applies them.

import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, posix, sep } from 'node:path';

/** @internal Files to write, then commands to run. */
export interface RegistrationPlan {
  files: { path: string; content: string }[];
  commands: [string, string[]][];
}

/** @internal A URL scheme and what a Linux desktop starts for it. */
export interface SchemeEntry {
  /** URL scheme, without the colon. */
  scheme: string;
  /** Desktop entry's file name, without `.desktop`. */
  entry: string;
  /** Application name, shown when the desktop asks which one to use. */
  name: string;
  /** `Exec` line (see {@link execWithUrl}). */
  exec: string;
  /** `Categories` line. */
  categories: string;
}

/**
 * @internal A hidden desktop entry handling a URL scheme, made its default. Desktops read them from
 * `$XDG_DATA_HOME/applications`, `~/.local/share/applications` when it is unset.
 */
export function schemeEntryPlan(
  launch: SchemeEntry,
  home = homedir(),
  dataHome = process.env.XDG_DATA_HOME,
): RegistrationPlan {
  const file = `${launch.entry}.desktop`;
  return {
    files: [
      {
        path: posix.join(dataHome || posix.join(home, '.local', 'share'), 'applications', file),
        content: [
          '[Desktop Entry]',
          `Name=${launch.name.replace(/[\r\n]/g, ' ')}`,
          `Exec=${launch.exec}`,
          'Type=Application',
          'NoDisplay=true',
          `Categories=${launch.categories}`,
          `MimeType=x-scheme-handler/${launch.scheme};`,
          '',
        ].join('\n'),
      },
    ],
    commands: [['xdg-mime', ['default', file, `x-scheme-handler/${launch.scheme}`]]],
  };
}

/**
 * @internal An `Exec` value starting `path` with the opened URL. Desktop entries escape twice: the
 * characters reserved inside quotes, then the backslashes of the value itself; `%` starts a field code.
 * Quoted only when it must be: without a desktop environment, `xdg-open` takes the quotes for the name.
 */
export function execWithUrl(path: string): string {
  if (!/[\s"'`\\$%<>~|&;*?#()]/.test(path)) return `${path} %u`;
  const quoted = `"${path.replace(/(["`$\\])/g, '\\$1')}"`;
  return `${quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%')} %u`;
}

/**
 * @internal The AppImage this app runs from, `undefined` for any other package. `APPIMAGE` alone does
 * not tell: programs started by an AppImage inherit it.
 */
export function runningAppImage(
  env: NodeJS.ProcessEnv = process.env,
  execPath = process.execPath,
): string | undefined {
  if (!env.APPIMAGE || !env.APPDIR || !existsSync(env.APPDIR)) return undefined;
  return execPath.startsWith(realpathSync(env.APPDIR) + sep) ? env.APPIMAGE : undefined;
}

/**
 * @internal Whether a desktop entry of this name is installed, for the user or the system (the deb
 * package's is named after the game's id and handles its links).
 */
export function hasDesktopEntry(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): boolean {
  const dirs = [
    env.XDG_DATA_HOME || join(home, '.local', 'share'),
    ...(env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean),
  ];
  return dirs.some((dir) => existsSync(join(dir, 'applications', `${name}.desktop`)));
}

/** @internal Writes the plan's files and runs its commands; rejects at the first failure. */
export async function applyRegistration(plan: RegistrationPlan): Promise<void> {
  for (const file of plan.files) {
    await mkdir(dirname(file.path), { recursive: true });
    await writeFile(file.path, file.content);
  }
  for (const [command, args] of plan.commands) {
    await new Promise<void>((resolve, reject) =>
      execFile(command, args, { windowsHide: true }, (error) =>
        error ? reject(error) : resolve(),
      ),
    );
  }
}

/** What an AppImage registers so that the game's own links open it. */
export interface AppImageLinks {
  /** Game id: the URL scheme of its links. */
  id: string;
  /** Game name. */
  name: string;
  /** Path of the AppImage. */
  appImage: string;
}

/**
 * @internal The desktop entry of an AppImage's links. Not named `<id>.desktop`: it would hide the
 * launcher of a deb package installed later.
 */
export function appImageLinksPlan(
  links: AppImageLinks,
  home?: string,
  dataHome?: string,
): RegistrationPlan {
  return schemeEntryPlan(
    {
      scheme: links.id,
      entry: `${links.id}-links`,
      name: links.name,
      exec: execWithUrl(links.appImage),
      categories: 'Game;',
    },
    home,
    dataHome,
  );
}

/**
 * Makes the game's links (`<id>:/…`: sign-in redirects, invitations) open this AppImage, which no
 * package manager installed. Done at each start, so it follows the file when it moves. A failure is
 * logged and ignored.
 */
export async function registerAppImageLinks(links: AppImageLinks): Promise<void> {
  try {
    await applyRegistration(appImageLinksPlan(links));
  } catch (error) {
    console.warn(
      `[blacklight] links to ${links.id}: may not open the game (${(error as Error).message}).`,
    );
  }
}
