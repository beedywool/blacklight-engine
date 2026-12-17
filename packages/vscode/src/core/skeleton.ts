// Skeletons (`.skeleton.json`, or a DragonBones export) as the preview shows them.
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
  importDragonBones,
  type DragonBonesSkeleton,
  type DragonBonesTexture,
} from '../../../skeletal/src/dragonbones';
import type { SkeletonFile } from '../../../skeletal/src/format';
import { checkSkeleton } from '../../../skeletal/src/skeleton';

export type { SkeletonFile };

export interface ReadSkeleton {
  skeleton: SkeletonFile;
  /** What an import could not take over. */
  warnings: string[];
  /** Characters of a DragonBones file, and the one read. */
  characters: string[];
  character?: string;
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Reads the text of a skeleton. A DragonBones export needs the `_tex.json` file next to it.
 *
 * @throws Error with what is wrong in the file.
 */
export function readSkeleton(path: string, text: string, character?: string): ReadSkeleton {
  const json = JSON.parse(text) as unknown;
  if (!object(json)) throw new Error('A skeleton is a JSON object with "bones" and "slots".');
  if (!path.endsWith('_ske.json')) {
    const skeleton = json as unknown as SkeletonFile;
    const problems = checkSkeleton(skeleton);
    if (problems.length > 0) throw new Error(problems.slice(0, 8).join('\n'));
    return { skeleton, warnings: [], characters: [] };
  }
  const tex = path.replace(/_ske\.json$/, '_tex.json');
  if (!existsSync(tex))
    throw new Error(
      `${basename(tex)} is missing: DragonBones exports it with ${basename(path)}. Put both in the same folder.`,
    );
  const warnings: string[] = [];
  const ske = json as unknown as DragonBonesSkeleton;
  const characters = (Array.isArray(ske.armature) ? ske.armature : []).map((a) =>
    String((a as { name?: unknown }).name),
  );
  const chosen =
    character !== undefined && characters.includes(character) ? character : characters[0];
  const skeleton = importDragonBones(
    ske,
    JSON.parse(readFileSync(tex, 'utf8')) as DragonBonesTexture,
    { armature: chosen, warn: (message) => warnings.push(message) },
  );
  return { skeleton, warnings, characters, character: chosen };
}
