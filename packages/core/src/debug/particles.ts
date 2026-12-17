// Edits of `.particles.json` files in a running game: unsaved ones from the particle editor
// (`editor.particles`) and saved ones (hot reload). Dev only.
import { IMAGE_EXTENSIONS } from '../assets';
import type { Game } from '../game';
import {
  EFFECT_FILES,
  Particles,
  registerParticles,
  registeredParticles,
  type EmitterOptions,
  type ParticlesFile,
} from '../objects/particles';
import type { Scene } from '../scene';
import { liveScenes } from './hot';

/** Every content each file had in this session: an emitter that plays one of them is a user of it. */
const versions = new Map<string, Set<string>>();

/** Same text for the same settings, whatever the order of the keys. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (key, v: unknown) =>
    key === '$schema'
      ? undefined
      : v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
        : v,
  );
}

function remember(file: string, content: ParticlesFile | undefined): void {
  if (!content) return;
  const known = versions.get(file) ?? new Set();
  versions.set(file, known.add(canonical(content)));
}

/** The effect file an emitter plays: by name, or options equal to a version of the file. */
function fileOf(emitter: Particles): string | undefined {
  const file = EFFECT_FILES.get(emitter);
  if (file) return file;
  if (versions.size === 0) return undefined;
  const options = canonical(emitter.options);
  return [...versions].find(([, known]) => known.has(options))?.[0];
}

/**
 * Gives the emitters of a scene the current content of the files they play. Hot reload calls it
 * after it put back the snapshot of a scene, whose emitters hold the options of before.
 * @internal
 */
export function refreshParticles(scene: Scene<never>, only?: string): number {
  let count = 0;
  for (const object of scene.objects) {
    if (!(object instanceof Particles) || !object.alive) continue;
    const file = fileOf(object);
    const next = file !== undefined && registeredParticles().get(file);
    if (!file || !next || (only !== undefined && file !== only)) continue;
    // `configure` forgets the file and the name: an edit changes neither, nor what is in the air.
    const { effect, emitting } = object;
    object.configure({ ...(next as EmitterOptions) });
    object.effect = effect;
    object.emitting = emitting;
    EFFECT_FILES.set(object, file);
    count++;
  }
  return count;
}

/**
 * Takes new contents of effect files and shows them in every emitter that plays them.
 * @internal
 */
export async function updateParticles(
  game: Game,
  files: Record<string, ParticlesFile>,
  saved: Record<string, ParticlesFile> = {},
): Promise<number> {
  const { assets } = game;
  for (const [file, content] of Object.entries(files)) {
    remember(file, registeredParticles().get(file));
    remember(file, saved[file]);
    remember(file, content);
    if (!content.texture) continue;
    const path = assets.find(content.texture, {
      baseDir: file.slice(0, file.lastIndexOf('/')),
      preferDirs: [file.slice(0, file.lastIndexOf('/'))],
      extensions: IMAGE_EXTENSIONS,
    })[0]!;
    // An image chosen in the editor: no scene preloaded it.
    if (!assets.isLoaded(path)) await assets.load([path]);
  }
  registerParticles(files);
  const changed = Object.keys(files);
  return liveScenes(game)
    .flatMap((scene) => changed.map((file) => refreshParticles(scene, file)))
    .reduce((a, b) => a + b, 0);
}

/**
 * Shows the unsaved content of an effect file in the running game.
 * @internal
 */
export async function editParticles(
  game: Game,
  { file, saved, effect }: Record<string, unknown>,
): Promise<{ emitters: number }> {
  if (typeof file !== 'string' || !file)
    throw new Error('editor.particles: `file` must be the project path of the .particles.json.');
  if (!effect || typeof effect !== 'object')
    throw new Error('editor.particles: `effect` must be the content of the .particles.json.');
  return {
    emitters: await updateParticles(
      game,
      { [file]: effect as ParticlesFile },
      saved && typeof saved === 'object' ? { [file]: saved as ParticlesFile } : {},
    ),
  };
}
