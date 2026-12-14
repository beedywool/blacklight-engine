import fs from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { locateScreenLine, readScreenParts, type ScreenRegion } from './screen-parts';

const ANSI = '(?:\\x1b\\[\\d+m)*';
/** `file.vue(12,5)`, `file.vue:12:5` and `file.vue:12`, with the colours of tsc's pretty output. */
const LOCATION = new RegExp(
  `(?<=^|[\\s(]|\\x1b\\[\\d+m)([^\\s'"()\\x1b]+\\.vue)(${ANSI}[:(]${ANSI})(\\d+)(?:(${ANSI}[:,]${ANSI})(\\d+))?`,
  'g',
);
/** A line number in the gutter of a pretty code frame. */
// eslint-disable-next-line no-control-regex -- vue-tsc's pretty output is ANSI-coloured
const GUTTER = /(\x1b\[7m)( *)(\d+)( *)(\x1b\[0m)/g;

/**
 * Type-checks the game with its own vue-tsc, split screens included (see `ScreenPart`): vue-tsc
 * reads each `.vue` already assembled with its parts, so templates are checked against their
 * script, and an error in a part is reported at its line in the part's file. `args` go to vue-tsc
 * (`--noEmit` when empty). Ends the process with vue-tsc's exit code.
 *
 * @throws Error when the game has no vue-tsc.
 *
 * @example
 * ```ts
 * await typecheck('/path/to/game', ['--noEmit']);
 * ```
 */
export function typecheck(root: string, args: string[]): void {
  const fromGame = createRequire(join(root, 'package.json'));
  let vueTsc: { run(): void };
  try {
    vueTsc = fromGame('vue-tsc') as { run(): void };
  } catch {
    throw new Error(
      "blacklight typecheck runs the game's vue-tsc, which is not installed. Add it with `pnpm add -D vue-tsc typescript`.",
    );
  }

  const screens = new Map<string, ScreenRegion[]>();
  const readFileSync = fs.readFileSync;
  // TypeScript reads every file through fs.readFileSync, the .vue files too.
  fs.readFileSync = function (this: unknown, path: unknown, options?: unknown) {
    if (typeof path === 'string' && path.endsWith('.vue')) {
      const vue = (readFileSync as (file: string, encoding: 'utf8') => string)(path, 'utf8');
      const screen = readScreenParts(path, vue);
      if (screen) {
        screens.set(resolve(path), screen.regions);
        const encoding =
          typeof options === 'string' ? options : (options as { encoding?: string })?.encoding;
        return encoding ? screen.text : Buffer.from(screen.text);
      }
    }
    return (readFileSync as (...given: unknown[]) => unknown).call(this, path, options);
  } as typeof fs.readFileSync;

  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: unknown, ...rest: unknown[]) =>
    (write as (...given: unknown[]) => boolean)(
      typeof chunk === 'string' ? remapOutput(chunk, screens) : chunk,
      ...rest,
    )) as typeof process.stdout.write;

  process.chdir(root);
  process.argv = [process.argv[0]!, 'vue-tsc', ...(args.length > 0 ? args : ['--noEmit'])];
  vueTsc.run();
}

/**
 * Moves the locations tsc prints in an assembled screen's parts to the parts' files: the
 * location itself and, in a pretty code frame that follows it, the gutter's line numbers.
 */
export function remapOutput(output: string, screens: ReadonlyMap<string, ScreenRegion[]>): string {
  let frameRegions: ScreenRegion[] | undefined;
  const remapped = output.replace(
    LOCATION,
    (
      whole,
      file: string,
      beforeLine: string,
      line: string,
      beforeColumn?: string,
      column?: string,
    ) => {
      const regions = screens.get(resolve(file));
      const found = regions && locateScreenLine(regions, Number(line));
      if (!found) return whole;
      frameRegions = regions;
      const partFile = isAbsolute(file)
        ? found.region.file
        : relative(process.cwd(), found.region.file);
      return `${partFile}${beforeLine}${found.line}${beforeColumn ?? ''}${column ?? ''}`;
    },
  );
  if (!frameRegions) return remapped;
  const regions = frameRegions;
  return remapped.replace(
    GUTTER,
    (whole, open: string, left: string, line: string, right: string, close: string) => {
      const found = locateScreenLine(regions, Number(line));
      if (!found) return whole;
      const text = String(found.line);
      const width = left.length + line.length;
      return `${open}${text.padStart(width)}${right}${close}`;
    },
  );
}
