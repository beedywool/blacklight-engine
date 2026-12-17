import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Plugin } from 'vite';
import type { LintIssue } from './lint';
import { PROJECT_DIRS } from './project';

/** Module the entry imports to register every `.sequence.json` of the game. */
export const SEQUENCES_ID = 'virtual:blacklight/sequences';
const RESOLVED_ID = `\0${SEQUENCES_ID}`;
const SUFFIX = '.sequence.json';

function dependencies(root: string): Record<string, string> {
  try {
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return { ...manifest.dependencies, ...manifest.devDependencies };
  } catch {
    return {};
  }
}

/** `true` when the game depends on `@blacklight/sequencer`. */
export function usesSequencer(root: string): boolean {
  return '@blacklight/sequencer' in dependencies(root);
}

/** Modules of the sequencer the generated code imports. */
export function sequencerModules(root: string): string[] {
  return [
    '@blacklight/sequencer',
    '@blacklight/sequencer/preview',
    ...('@blacklight/ui' in dependencies(root) ? ['@blacklight/sequencer/ui'] : []),
  ];
}

/** Project paths of the `.sequence.json` files, sorted. */
export function scanSequences(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(SUFFIX)) out.push(relative(root, path).split(sep).join('/'));
    }
  };
  for (const dir of [...PROJECT_DIRS, 'sequences']) walk(join(root, dir));
  return out.sort();
}

interface TrackLike {
  type?: unknown;
  target?: unknown;
  clips?: Record<string, unknown>[];
  markers?: Record<string, unknown>[];
}

const tracksOf = (json: unknown): TrackLike[] => {
  const tracks = (json as { tracks?: unknown } | null)?.tracks;
  return Array.isArray(tracks) ? tracks.filter((t) => t && typeof t === 'object') : [];
};
const list = (items: unknown): Record<string, unknown>[] => (Array.isArray(items) ? items : []);

/**
 * Types of the game's sequences: their names, the objects they use and the functions their markers
 * call, so `playSequence(this, 'intro', { markers: { … } })` is checked and completed.
 */
export function sequenceTypes(root: string): string {
  if (!usesSequencer(root)) return '';
  const names = new Map<string, { objects: Set<string>; markers: Set<string> }>();
  for (const file of scanSequences(root)) {
    const path = file.slice(0, -SUFFIX.length);
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(join(root, file), 'utf8'));
    } catch {
      // Half-written: `blacklight lint` reports it; its name stays known.
    }
    for (const name of [path, path.slice(path.lastIndexOf('/') + 1)]) {
      // Two scenes may each have an "intro": the short name accepts what either uses.
      const entry = names.get(name) ?? { objects: new Set(), markers: new Set() };
      names.set(name, entry);
      for (const track of tracksOf(json)) {
        if (typeof track.target === 'string') entry.objects.add(track.target);
        for (const clip of list(track.clips))
          if (typeof clip.follow === 'string') entry.objects.add(clip.follow);
        for (const marker of list(track.markers))
          if (typeof marker.call === 'string') entry.markers.add(marker.call);
      }
    }
  }
  if (names.size === 0) return '';
  const union = (values: Set<string>) =>
    values.size > 0
      ? [...values]
          .sort()
          .map((v) => JSON.stringify(v))
          .join(' | ')
      : 'never';
  return `
import '@blacklight/sequencer';

declare module '@blacklight/sequencer' {
  interface SequenceRegister {
${[...names]
  .sort(([a], [b]) => (a < b ? -1 : 1))
  .map(
    ([name, { objects, markers }]) =>
      `    ${JSON.stringify(name)}: { objects: ${union(objects)}; markers: ${union(markers)} };`,
  )
  .join('\n')}
  }
}
`;
}

/** What the JSON Schema cannot see in a sequence: scenes and sounds that do not exist. */
export function sequenceIssues(
  file: string,
  json: unknown,
  game: { scenes: ReadonlySet<string>; assets: readonly string[] },
): LintIssue[] {
  const issues: LintIssue[] = [];
  const add = (rule: string, message: string) =>
    issues.push({ file, rule, severity: 'error', message });
  const scene = (json as { scene?: unknown } | null)?.scene;
  if (typeof scene === 'string' && !game.scenes.has(scene))
    add(
      'sequence-scene',
      `"scene" is "${scene}", which does not exist. Scenes: ${[...game.scenes].join(', ') || 'none'}.`,
    );
  const known = (key: string) =>
    game.assets.some((path) => {
      const name = path.slice(path.lastIndexOf('/') + 1);
      return (
        path === key || path.slice(0, path.lastIndexOf('.')) === key || name.split('.')[0] === key
      );
    });
  tracksOf(json).forEach((track, index) => {
    for (const clip of list(track.clips))
      for (const field of ['sound', 'music', 'voice'] as const) {
        const key = clip[field];
        if (typeof key === 'string' && !known(key))
          add(
            'missing-asset',
            `tracks.${index}: "${field}" is "${key}", and no file of the game has that name.`,
          );
      }
  });
  return issues;
}

/**
 * Registers the game's sequences at start, so `playSequence(this, 'intro')` finds them, and hands
 * a saved one to the running game without reloading it. With `@blacklight/ui`, the dialogue of
 * sequences shows in its dialogue box.
 */
export function sequences(options: { root: string; onChange: () => Promise<void> }): Plugin {
  const { root } = options;
  return {
    name: 'blacklight:sequences',
    resolveId: (id) => (id === SEQUENCES_ID ? RESOLVED_ID : undefined),
    configureServer(server) {
      server.watcher.on('change', (file) => {
        // New marker names reach the types; the page gets the content through hot reload.
        if (file.endsWith(SUFFIX))
          options.onChange().catch((error: unknown) => server.config.logger.error(String(error)));
      });
      const forget = (file: string) => {
        const module = file.endsWith(SUFFIX) && server.moduleGraph.getModuleById(RESOLVED_ID);
        if (module) server.moduleGraph.invalidateModule(module);
      };
      server.watcher.on('add', forget);
      server.watcher.on('unlink', forget);
    },
    load(id) {
      if (id !== RESOLVED_ID) return undefined;
      const files = scanSequences(root);
      const dialogue = '@blacklight/ui' in dependencies(root);
      const entries = files.map((file, i) => `  ${JSON.stringify(file)}: s${i},`);
      const paths = files.map((file) => JSON.stringify(join(root, file).split(sep).join('/')));
      return `import { registerSequences${dialogue ? ', setupSequencer' : ''} } from '@blacklight/sequencer';
${dialogue ? "import { sequenceDialogue } from '@blacklight/sequencer/ui';\nsetupSequencer({ dialogue: sequenceDialogue });\n" : ''}${paths.map((path, i) => `import s${i} from ${path};`).join('\n')}
registerSequences({
${entries.join('\n')}
});
if (import.meta.hot) {
${files
  .map(
    (file, i) =>
      `  import.meta.hot.accept(${paths[i]}, (m) => m && registerSequences({ ${JSON.stringify(file)}: m.default }));`,
  )
  .join('\n')}
}
`;
    },
  };
}
