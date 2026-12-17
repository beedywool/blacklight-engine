import type {
  SkeletonAim,
  SkeletonAnimation,
  SkeletonAttachment,
  SkeletonFile,
  SkeletonSlot,
} from './format';
import { angleOf, apply, compose, invert, multiply, type Matrix } from './matrix';

/** Values of a bone in a pose: x, y, rotation, skew, scaleX, scaleY. */
export const BONE = 6;
/** Values of a slot's color in a pose: red, green, blue, opacity. */
export const COLOR = 4;

/** A corner's bones: for each, its number, its share, and where the corner is from it. */
export interface Skinned {
  /** First entry of each corner, and one more for the end. */
  first: Int32Array;
  /** Bone numbers. */
  bone: Int32Array;
  /** Share, then the linear part that turns an offset into the bone's space, then x and y. */
  data: Float64Array;
}

/** An attachment ready to draw. */
export interface ReadyAttachment {
  /** Name in the skin. */
  name: string;
  /** Skin it comes from. */
  skin: string;
  /** What the file says. */
  def: SkeletonAttachment;
  /** Kind, with the default filled in. */
  type: 'image' | 'mesh' | 'box';
  /** Place relative to the slot's bone. */
  matrix: number[];
  /** Corners of a mesh or a box. */
  vertices?: Float64Array;
  /** Bones that move each corner. */
  skinned?: Skinned;
}

/** A slot whose picture depends on another slot, or not. */
export interface ReadySlot {
  /** What the file says. */
  def: SkeletonSlot;
  /** Number of its bone. */
  bone: number;
  /** Number of the slot it depends on, or -1. */
  with: number;
}

/** An aim with its bones found. */
export interface ReadyAim {
  /** What the file says. */
  def: SkeletonAim;
  /** Number of the bone. */
  bone: number;
  /** Number of the target bone, or -1. */
  target: number;
}

/** A skeleton file, checked and with its names turned into numbers. */
export interface Skeleton {
  /** What it was made from. */
  file: SkeletonFile;
  /** Number of each bone. */
  bones: Map<string, number>;
  /** Number of each slot. */
  slots: Map<string, number>;
  /** Parent of each bone, -1 for a root. */
  parents: Int32Array;
  /** The slots, as in the file. */
  ready: ReadySlot[];
  /** The aims, as in the file. */
  aims: ReadyAim[];
  /** Bones at rest. */
  rest: Float64Array;
  /** Colors at rest. */
  colors: Float64Array;
  /** Attachments by skin, slot number and name. */
  skins: Map<string, Map<string, ReadyAttachment>[]>;
}

/** Red, green and blue from 0 to 1. */
export function rgb(color: string | number | undefined): [number, number, number] {
  if (color === undefined) return [1, 1, 1];
  let value = color as number;
  if (typeof color === 'string') {
    if (!/^#[0-9a-f]{6}$/i.test(color))
      throw new Error(`"${color}" is not a color of a skeleton: write it as "#ff8800".`);
    value = Number.parseInt(color.slice(1), 16);
  }
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/**
 * Lists what is wrong in a skeleton: bones, slots, parts or animations that are named and do not
 * exist, meshes whose numbers do not match. Empty when it can be played.
 *
 * @example
 * ```ts
 * import { checkSkeleton } from '@blacklight/skeletal';
 *
 * const problems = checkSkeleton(JSON.parse(text));
 * if (problems.length > 0) console.error(problems.join('\n'));
 * ```
 */
export function checkSkeleton(file: SkeletonFile): string[] {
  const out: string[] = [];
  for (const key of ['image', 'parts', 'bones', 'slots', 'skins'] as const)
    if (file[key] === undefined) out.push(`The skeleton has no "${key}".`);
  if (out.length > 0) return out;
  const bones = new Set<string>();
  for (const bone of file.bones) {
    if (bones.has(bone.name)) out.push(`Two bones are named "${bone.name}".`);
    if (bone.parent !== undefined && !bones.has(bone.parent))
      out.push(
        file.bones.some((b) => b.name === bone.parent)
          ? `Bone "${bone.name}" comes before its parent "${bone.parent}": put parents first.`
          : `Bone "${bone.name}" has a parent "${bone.parent}" that does not exist.`,
      );
    bones.add(bone.name);
  }
  if (bones.size === 0) out.push('The skeleton has no bones: give it at least a "root".');
  const slots = new Set<string>();
  for (const slot of file.slots) {
    if (slots.has(slot.name)) out.push(`Two slots are named "${slot.name}".`);
    slots.add(slot.name);
    if (!bones.has(slot.bone))
      out.push(`Slot "${slot.name}" is on a bone "${slot.bone}" that does not exist.`);
  }
  const seen = new Set<string>();
  for (const slot of file.slots) {
    if (slot.with && !seen.has(slot.with.slot))
      out.push(
        slots.has(slot.with.slot)
          ? `Slot "${slot.name}" depends on "${slot.with.slot}": put it after that slot.`
          : `Slot "${slot.name}" depends on a slot "${slot.with.slot}" that does not exist.`,
      );
    seen.add(slot.name);
  }
  if (!file.skins.default) out.push('The skeleton has no "default" skin.');
  const known = new Map<string, Set<string>>();
  for (const [skin, places] of Object.entries(file.skins))
    for (const [slot, shown] of Object.entries(places)) {
      if (!slots.has(slot)) out.push(`Skin "${skin}" fills a slot "${slot}" that does not exist.`);
      const names = known.get(slot) ?? new Set();
      known.set(slot, names);
      for (const [name, def] of Object.entries(shown)) {
        names.add(name);
        out.push(...checkAttachment(file, bones, `${skin} / ${slot} / ${name}`, name, def));
      }
    }
  for (const slot of file.slots)
    if (slot.attachment != null && !known.get(slot.name)?.has(slot.attachment))
      out.push(`Slot "${slot.name}" shows "${slot.attachment}", which no skin has for it.`);
  for (const aim of file.aims ?? []) {
    const bone = file.bones.find((b) => b.name === aim.bone);
    if (!bone) out.push(`An aim turns a bone "${aim.bone}" that does not exist.`);
    else if (aim.reach && (bone.parent === undefined || !bone.length))
      out.push(`To reach a point, bone "${aim.bone}" needs a parent and a "length".`);
    if (aim.target !== undefined && !bones.has(aim.target))
      out.push(`Bone "${aim.bone}" aims at a bone "${aim.target}" that does not exist.`);
  }
  for (const [name, animation] of Object.entries(file.animations ?? {}))
    out.push(...checkAnimation(file, bones, slots, known, name, animation));
  return out;
}

function checkAttachment(
  file: SkeletonFile,
  bones: Set<string>,
  where: string,
  name: string,
  def: SkeletonAttachment,
): string[] {
  const type = def.type ?? 'image';
  if (type !== 'image' && type !== 'mesh' && type !== 'box')
    return [`${where}: the type is "image", "mesh" or "box", not "${type}".`];
  const out: string[] = [];
  if (type !== 'box' && !file.parts[def.part ?? name])
    out.push(`${where}: the image has no part "${def.part ?? name}".`);
  if (type === 'image') return out;
  const count = (def.vertices?.length ?? 0) / 2;
  if (count < 3 || !Number.isInteger(count))
    out.push(`${where}: "vertices" needs the x and y of three corners or more.`);
  if (type === 'box') return out;
  if (def.uvs?.length !== count * 2) out.push(`${where}: "uvs" needs two numbers for each corner.`);
  if (!def.triangles?.length || def.triangles.length % 3 !== 0)
    out.push(`${where}: "triangles" needs three corners for each triangle.`);
  else if (def.triangles.some((i) => !Number.isInteger(i) || i < 0 || i >= count))
    out.push(`${where}: "triangles" names a corner that does not exist.`);
  if (def.weights) {
    if (def.weights.length !== count)
      out.push(`${where}: "weights" needs one list for each corner.`);
    for (const weights of def.weights)
      for (let i = 0; i < weights.length; i += 2)
        if (!bones.has(String(weights[i])))
          out.push(`${where}: a corner is moved by a bone "${weights[i]}" that does not exist.`);
  }
  return [...new Set(out)];
}

function checkAnimation(
  file: SkeletonFile,
  bones: Set<string>,
  slots: Set<string>,
  known: Map<string, Set<string>>,
  name: string,
  animation: SkeletonAnimation,
): string[] {
  const out: string[] = [];
  const say = (text: string) => out.push(`Animation "${name}": ${text}`);
  if (!(animation.duration >= 0)) say('"duration" is its length in ms.');
  if (animation.next !== undefined && !file.animations?.[animation.next])
    say(`"next" is "${animation.next}", which does not exist.`);
  const times = (what: string, keys: { at: number }[] | undefined) => {
    if (keys?.some((key, i) => !(key.at >= 0) || (i > 0 && key.at < keys[i - 1]!.at)))
      say(`the keys of ${what} are not in order of "at".`);
  };
  for (const [bone, tracks] of Object.entries(animation.bones ?? {})) {
    if (!bones.has(bone)) say(`it moves a bone "${bone}" that does not exist.`);
    for (const kind of ['rotate', 'move', 'scale'] as const)
      times(`"${bone}" (${kind})`, tracks[kind]);
  }
  for (const [slot, tracks] of Object.entries(animation.slots ?? {})) {
    if (!slots.has(slot)) say(`it changes a slot "${slot}" that does not exist.`);
    times(`slot "${slot}"`, tracks.attachment);
    times(`slot "${slot}" (color)`, tracks.color);
    for (const key of tracks.attachment ?? [])
      if (key.name !== null && !known.get(slot)?.has(key.name))
        say(`slot "${slot}" shows "${key.name}", which no skin has for it.`);
  }
  for (const [slot, meshes] of Object.entries(animation.deform ?? {}))
    for (const [mesh, keys] of Object.entries(meshes)) {
      if (!known.get(slot)?.has(mesh)) say(`it bends "${slot} / ${mesh}", which does not exist.`);
      times(`mesh "${slot} / ${mesh}"`, keys);
    }
  for (const key of animation.order ?? [])
    for (const slot of key.slots)
      if (!slots.has(slot)) say(`the drawing order names a slot "${slot}" that does not exist.`);
  times('the drawing order', animation.order);
  times('the events', animation.events);
  return [...new Set(out)];
}

const cache = new WeakMap<SkeletonFile, Skeleton>();

/** Checks a file and prepares it; the same file is prepared once. */
export function prepare(file: SkeletonFile, name = 'skeleton'): Skeleton {
  const done = cache.get(file);
  if (done) return done;
  const problems = checkSkeleton(file);
  if (problems.length > 0)
    throw new Error(
      `${name}: this skeleton cannot be played.\n${problems
        .slice(0, 12)
        .map((p) => `- ${p}`)
        .join('\n')}${problems.length > 12 ? `\n… and ${problems.length - 12} more.` : ''}`,
    );
  const bones = new Map(file.bones.map((bone, i) => [bone.name, i]));
  const slots = new Map(file.slots.map((slot, i) => [slot.name, i]));
  const rest = new Float64Array(file.bones.length * BONE);
  file.bones.forEach((b, i) =>
    rest.set(
      [b.x ?? 0, b.y ?? 0, b.rotation ?? 0, b.skew ?? 0, b.scaleX ?? 1, b.scaleY ?? 1],
      i * BONE,
    ),
  );
  const colors = new Float64Array(file.slots.length * COLOR);
  file.slots.forEach((s, i) => colors.set([...rgb(s.color), s.alpha ?? 1], i * COLOR));
  const skeleton: Skeleton = {
    file,
    bones,
    slots,
    parents: Int32Array.from(file.bones, (b) =>
      b.parent === undefined ? -1 : bones.get(b.parent)!,
    ),
    ready: file.slots.map((def) => ({
      def,
      bone: bones.get(def.bone)!,
      with: def.with ? slots.get(def.with.slot)! : -1,
    })),
    aims: (file.aims ?? []).map((def) => ({
      def,
      bone: bones.get(def.bone)!,
      target: def.target === undefined ? -1 : bones.get(def.target)!,
    })),
    rest,
    colors,
    skins: new Map(),
  };
  const world = new Float64Array(file.bones.length * 6);
  place(skeleton, rest, world);
  for (const [skin, places] of Object.entries(file.skins)) {
    const filled = file.slots.map(() => new Map<string, ReadyAttachment>());
    for (const [slot, shown] of Object.entries(places))
      for (const [attachment, def] of Object.entries(shown))
        filled[slots.get(slot)!]!.set(
          attachment,
          readyAttachment(skeleton, world, skin, attachment, def),
        );
    skeleton.skins.set(skin, filled);
  }
  cache.set(file, skeleton);
  return skeleton;
}

function readyAttachment(
  skeleton: Skeleton,
  world: Float64Array,
  skin: string,
  name: string,
  def: SkeletonAttachment,
): ReadyAttachment {
  const type = (def.type ?? 'image') as ReadyAttachment['type'];
  const matrix = [1, 0, 0, 1, 0, 0];
  compose(
    matrix,
    0,
    def.x ?? 0,
    def.y ?? 0,
    def.rotation ?? 0,
    def.skew ?? 0,
    def.scaleX ?? 1,
    def.scaleY ?? 1,
  );
  const ready: ReadyAttachment = { name, skin, def, type, matrix };
  if (type === 'image') return ready;
  ready.vertices = Float64Array.from(def.vertices!);
  if (def.weights) ready.skinned = skinned(skeleton, world, def);
  return ready;
}

/** Where each corner is from the bones that move it. */
function skinned(skeleton: Skeleton, world: Float64Array, def: SkeletonAttachment): Skinned {
  const first = new Int32Array(def.weights!.length + 1);
  const bone: number[] = [];
  const data: number[] = [];
  const inverses = new Map<number, number[]>();
  def.weights!.forEach((weights, corner) => {
    let total = 0;
    for (let i = 1; i < weights.length; i += 2) total += Number(weights[i]);
    for (let i = 0; i < weights.length; i += 2) {
      const name = String(weights[i]);
      const index = skeleton.bones.get(name)!;
      let inverse = inverses.get(index);
      if (!inverse) {
        const bound = def.bind?.[name];
        inverses.set(index, (inverse = bound ? invert(bound) : invert(world, index * 6)));
      }
      const at = apply(inverse, 0, def.vertices![corner * 2]!, def.vertices![corner * 2 + 1]!);
      bone.push(index);
      // Shares that do not add up to one would shrink the mesh towards the origin.
      data.push(Number(weights[i + 1]) / (total || 1), ...inverse.slice(0, 4), at.x, at.y);
    }
    first[corner + 1] = bone.length;
  });
  return { first, bone: Int32Array.from(bone), data: Float64Array.from(data) };
}

/** Numbers of a {@link Skinned} entry. */
export const SKINNED = 7;

const local = new Float64Array(6);
const parent = new Float64Array(6);

/** Turns the values of every bone into matrices, from bone `from` on. `root` holds them all. */
export function place(
  skeleton: Skeleton,
  pose: Float64Array,
  world: Float64Array,
  from = 0,
  root: Matrix = [1, 0, 0, 1, 0, 0],
): void {
  const { parents, file } = skeleton;
  for (let i = from; i < parents.length; i++) {
    const o = i * BONE;
    compose(
      local,
      0,
      pose[o]!,
      pose[o + 1]!,
      pose[o + 2]!,
      pose[o + 3]!,
      pose[o + 4]!,
      pose[o + 5]!,
    );
    const p = parents[i]!;
    const bone = file.bones[i]!;
    if (p < 0) multiply(world, i * 6, root, 0, local, 0);
    else if (bone.inheritRotation !== false && bone.inheritScale !== false)
      multiply(world, i * 6, world, p * 6, local, 0);
    else {
      const x = apply(world, p * 6, pose[o]!, pose[o + 1]!);
      loosen(world, p * 6, root, bone.inheritRotation !== false, bone.inheritScale !== false);
      local[4] = 0;
      local[5] = 0;
      multiply(world, i * 6, parent, 0, local, 0);
      world[i * 6 + 4] = x.x;
      world[i * 6 + 5] = x.y;
    }
  }
}

/** The parent's matrix without its rotation or without its scale, in `parent`. */
function loosen(
  world: Float64Array,
  o: number,
  root: Matrix,
  rotation: boolean,
  scale: boolean,
): void {
  const [a, b, c, d] = [world[o]!, world[o + 1]!, world[o + 2]!, world[o + 3]!];
  const sx = Math.sqrt(a * a + b * b) || 1;
  const sy = Math.sqrt(c * c + d * d) || 1;
  if (rotation) parent.set([a / sx, b / sx, c / sy, d / sy, 0, 0]);
  else {
    // The whole character may be mirrored: that stays.
    const [ka, kd] = scale ? [sx, sy] : [1, 1];
    parent.set([root[0]! * ka, root[1]! * ka, root[2]! * kd, root[3]! * kd, 0, 0]);
  }
}

/** Direction a bone points at, in degrees, in the space of the skeleton. */
export const boneAngle = (world: Float64Array, bone: number): number => angleOf(world, bone * 6);
