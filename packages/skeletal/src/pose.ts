import { DMath } from '@blacklight/core';
import type { SkeletonAnimation, SkeletonKey } from './format';
import { angleOf, eased, multiply, shortest, type Matrix } from './matrix';
import {
  BONE,
  COLOR,
  SKINNED,
  place,
  rgb,
  type ReadyAim,
  type ReadyAttachment,
  type Skeleton,
} from './skeleton';

/** Everything that moves in a skeleton at one moment. */
export interface Pose {
  /** Values of the bones, {@link BONE} each. */
  bones: Float64Array;
  /** Colors of the slots, {@link COLOR} each. */
  colors: Float64Array;
  /** Attachment of each slot. */
  shown: (string | null)[];
  /** Offsets of bent meshes, by `slot/attachment`. */
  deform: Map<string, Float64Array>;
  /** Drawing order: numbers of slots, from back to front. */
  order: number[];
}

/** The pose a skeleton has without an animation. */
export function restPose(skeleton: Skeleton): Pose {
  return {
    bones: skeleton.rest.slice(),
    colors: skeleton.colors.slice(),
    shown: skeleton.ready.map((slot) => slot.def.attachment ?? null),
    deform: new Map(),
    order: skeleton.ready.map((_, i) => i),
  };
}

/** Puts `pose` back at rest, without new arrays. */
export function resetPose(skeleton: Skeleton, pose: Pose): void {
  pose.bones.set(skeleton.rest);
  pose.colors.set(skeleton.colors);
  skeleton.ready.forEach((slot, i) => {
    pose.shown[i] = slot.def.attachment ?? null;
    pose.order[i] = i;
  });
  pose.deform.clear();
}

/** Copies a pose onto another. */
export function copyPose(from: Pose, to: Pose): void {
  to.bones.set(from.bones);
  to.colors.set(from.colors);
  to.shown = [...from.shown];
  to.order = [...from.order];
  to.deform = new Map(from.deform);
}

/** Last key at or before `time` (with room for steps that do not add up exactly), or -1. */
function keyAt(keys: readonly { at: number }[], time: number): number {
  let low = 0;
  let high = keys.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (keys[middle]!.at <= time + 1e-3) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/**
 * Value of a track at a moment. Before its first key a track has that key's value.
 */
function track<K extends SkeletonKey>(
  keys: readonly K[],
  time: number,
  read: (key: K) => number,
): number {
  const i = keyAt(keys, time);
  if (i < 0) return read(keys[0]!);
  const key = keys[i]!;
  const after = keys[i + 1];
  if (!after || after.at <= key.at) return read(key);
  const share = eased(key.ease, (time - key.at) / (after.at - key.at));
  const from = read(key);
  return from + (read(after) - from) * share;
}

/** Writes what `animation` gives at `time` over `pose`; what it has no keys for is left alone. */
export function samplePose(
  skeleton: Skeleton,
  animation: SkeletonAnimation,
  time: number,
  pose: Pose,
): void {
  const { rest, colors } = skeleton;
  for (const [name, tracks] of Object.entries(animation.bones ?? {})) {
    const o = skeleton.bones.get(name)! * BONE;
    const { rotate, move, scale } = tracks;
    if (move?.length) {
      pose.bones[o] = rest[o]! + track(move, time, (k) => k.x ?? 0);
      pose.bones[o + 1] = rest[o + 1]! + track(move, time, (k) => k.y ?? 0);
    }
    if (rotate?.length) {
      pose.bones[o + 2] = rest[o + 2]! + track(rotate, time, (k) => k.value);
      pose.bones[o + 3] = rest[o + 3]! + track(rotate, time, (k) => k.skew ?? 0);
    }
    if (scale?.length) {
      pose.bones[o + 4] = rest[o + 4]! * track(scale, time, (k) => k.x ?? 1);
      pose.bones[o + 5] = rest[o + 5]! * track(scale, time, (k) => k.y ?? 1);
    }
  }
  for (const [name, tracks] of Object.entries(animation.slots ?? {})) {
    const slot = skeleton.slots.get(name)!;
    if (tracks.attachment?.length) {
      const i = keyAt(tracks.attachment, time);
      if (i >= 0) pose.shown[slot] = tracks.attachment[i]!.name;
    }
    if (tracks.color?.length) {
      const o = slot * COLOR;
      for (let c = 0; c < 3; c++)
        pose.colors[o + c] = track(tracks.color, time, (k) =>
          k.color === undefined ? colors[o + c]! : rgb(k.color)[c]!,
        );
      pose.colors[o + 3] = track(tracks.color, time, (k) => k.alpha ?? colors[o + 3]!);
    }
  }
  for (const [slot, meshes] of Object.entries(animation.deform ?? {}))
    for (const [mesh, keys] of Object.entries(meshes)) {
      if (keys.length === 0) continue;
      let size = 0;
      for (const key of keys)
        size = Math.max(size, (key.from ?? 0) * 2 + (key.offsets?.length ?? 0));
      const offsets = new Float64Array(size);
      for (let n = 0; n < size; n++)
        offsets[n] = track(keys, time, (k) => k.offsets?.[n - (k.from ?? 0) * 2] ?? 0);
      pose.deform.set(`${slot}/${mesh}`, offsets);
    }
  if (animation.order?.length) {
    const i = keyAt(animation.order, time);
    if (i >= 0) pose.order = fullOrder(skeleton, animation.order[i]!.slots);
  }
}

/** The order of a key; slots it leaves out stay behind, as at rest. */
function fullOrder(skeleton: Skeleton, names: string[]): number[] {
  const named = names.map((name) => skeleton.slots.get(name)!);
  const set = new Set(named);
  return [...skeleton.ready.map((_, i) => i).filter((i) => !set.has(i)), ...named];
}

/** Moves `pose` towards `target` by a share from 0 to 1; turns go the short way. */
export function mixPose(pose: Pose, target: Pose, share: number): void {
  if (share >= 1) {
    copyPose(target, pose);
    return;
  }
  const { bones, colors } = pose;
  for (let i = 0; i < bones.length; i++) {
    const turn = i % BONE === 2 || i % BONE === 3;
    const way = target.bones[i]! - bones[i]!;
    bones[i]! += (turn ? shortest(way) : way) * share;
  }
  for (let i = 0; i < colors.length; i++) colors[i]! += (target.colors[i]! - colors[i]!) * share;
  for (const name of new Set([...pose.deform.keys(), ...target.deform.keys()])) {
    const from = pose.deform.get(name);
    const to = target.deform.get(name);
    const mixed = new Float64Array(Math.max(from?.length ?? 0, to?.length ?? 0));
    for (let i = 0; i < mixed.length; i++) {
      const start = from?.[i] ?? 0;
      mixed[i] = start + ((to?.[i] ?? 0) - start) * share;
    }
    pose.deform.set(name, mixed);
  }
  // Pictures and the drawing order cannot be halfway.
  pose.shown = [...target.shown];
  pose.order = [...target.order];
}

/** Point an aim goes to, in the space of the skeleton. */
export interface Goal {
  /** Horizontal position. */
  x: number;
  /** Vertical position. */
  y: number;
}

/** Places the bones, then turns those that aim. `goals` replaces targets, by bone name. */
export function solve(
  skeleton: Skeleton,
  pose: Pose,
  world: Float64Array,
  goals: ReadonlyMap<string, Goal & { weight?: number }> = new Map(),
  root: Matrix = [1, 0, 0, 1, 0, 0],
): void {
  place(skeleton, pose.bones, world, 0, root);
  const free = new Set(goals.keys());
  for (const aim of skeleton.aims) {
    const goal = goals.get(aim.def.bone);
    free.delete(aim.def.bone);
    if (!goal && aim.target < 0) continue;
    const weight = goal?.weight ?? aim.def.weight ?? 1;
    const point = goal ?? { x: world[aim.target * 6 + 4]!, y: world[aim.target * 6 + 5]! };
    turn(skeleton, pose, world, aim, point, weight, root);
  }
  for (const name of free) {
    const goal = goals.get(name)!;
    const aim = { def: { bone: name }, bone: skeleton.bones.get(name)!, target: -1 };
    turn(skeleton, pose, world, aim, goal, goal.weight ?? 1, root);
  }
}

function turn(
  skeleton: Skeleton,
  pose: Pose,
  world: Float64Array,
  aim: ReadyAim,
  goal: Goal,
  weight: number,
  root: Matrix,
): void {
  if (weight <= 0) return;
  const { bone } = aim;
  const rotate = (which: number, from: number, to: number) => {
    const held = skeleton.parents[which]!;
    const [m, o] = held < 0 ? [root, 0] : [world, held * 6];
    // Inside a mirrored parent a positive angle turns the other way.
    const side = m[o]! * m[o + 3]! - m[o + 1]! * m[o + 2]! < 0 ? -1 : 1;
    pose.bones[which * BONE + 2]! += shortest(to - from) * side * weight;
    place(skeleton, pose.bones, world, which, root);
  };
  const towards = (which: number) =>
    DMath.atan2(goal.y - world[which * 6 + 5]!, goal.x - world[which * 6 + 4]!) / RAD;
  if (aim.def.reach) {
    const upper = skeleton.parents[bone]!;
    const dx = world[bone * 6 + 4]! - world[upper * 6 + 4]!;
    const dy = world[bone * 6 + 5]! - world[upper * 6 + 5]!;
    const first = Math.sqrt(dx * dx + dy * dy);
    const [a, b] = [world[bone * 6]!, world[bone * 6 + 1]!];
    const second = skeleton.file.bones[bone]!.length! * Math.sqrt(a * a + b * b);
    const gx = goal.x - world[upper * 6 + 4]!;
    const gy = goal.y - world[upper * 6 + 5]!;
    const far = Math.sqrt(gx * gx + gy * gy);
    if (first > 0 && far > 0) {
      const cos = (first * first + far * far - second * second) / (2 * first * far);
      const open = DMath.acos(Math.max(-1, Math.min(1, cos))) / RAD;
      rotate(
        upper,
        DMath.atan2(dy, dx) / RAD,
        towards(upper) + open * bendSide(aim, dx * gy - dy * gx, root),
      );
    }
  }
  rotate(bone, angleOf(world, bone * 6), towards(bone));
}

const RAD = Math.PI / 180;

/** Side the joint goes to: 1 is right of the line to the goal. Without a choice it stays there. */
function bendSide(aim: ReadyAim, cross: number, root: Matrix): number {
  if (aim.def.bend === undefined) return cross > 0 ? -1 : 1;
  const mirrored = root[0]! * root[3]! - root[1]! * root[2]! < 0;
  return (aim.def.bend === 'right') === mirrored ? -1 : 1;
}

/** Corners of a mesh or a box in the space of the skeleton, as `x, y, x, y…`. */
export function corners(
  skeleton: Skeleton,
  slot: number,
  attachment: ReadyAttachment,
  pose: Pose,
  world: Float64Array,
  out: Float32Array | number[],
): void {
  const vertices = attachment.vertices!;
  const offsets = pose.deform.get(`${skeleton.ready[slot]!.def.name}/${attachment.name}`);
  const { skinned } = attachment;
  if (!skinned) {
    multiply(matrix, 0, world, skeleton.ready[slot]!.bone * 6, attachment.matrix, 0);
    for (let i = 0; i < vertices.length; i += 2) {
      const x = vertices[i]! + (offsets?.[i] ?? 0);
      const y = vertices[i + 1]! + (offsets?.[i + 1] ?? 0);
      out[i] = matrix[0]! * x + matrix[2]! * y + matrix[4]!;
      out[i + 1] = matrix[1]! * x + matrix[3]! * y + matrix[5]!;
    }
    return;
  }
  const { first, bone, data } = skinned;
  for (let i = 0; i < vertices.length; i += 2) {
    const ox = offsets?.[i] ?? 0;
    const oy = offsets?.[i + 1] ?? 0;
    let x = 0;
    let y = 0;
    for (let e = first[i / 2]!; e < first[i / 2 + 1]!; e++) {
      const d = e * SKINNED;
      const w = bone[e]! * 6;
      const lx = data[d + 5]! + data[d + 1]! * ox + data[d + 3]! * oy;
      const ly = data[d + 6]! + data[d + 2]! * ox + data[d + 4]! * oy;
      x += data[d]! * (world[w]! * lx + world[w + 2]! * ly + world[w + 4]!);
      y += data[d]! * (world[w + 1]! * lx + world[w + 3]! * ly + world[w + 5]!);
    }
    out[i] = x;
    out[i + 1] = y;
  }
}

const matrix = new Float64Array(6);

/** What a slot shows with these skins on (the last one wins), or nothing. */
export function attachmentOf(
  skeleton: Skeleton,
  skins: readonly string[],
  slot: number,
  shown: readonly (string | null)[],
): ReadyAttachment | undefined {
  const name = shown[slot];
  if (name == null) return undefined;
  const ready = skeleton.ready[slot]!;
  if (
    ready.with >= 0 &&
    (shown[ready.with] !== ready.def.with!.attachment ||
      !attachmentOf(skeleton, skins, ready.with, shown))
  )
    return undefined;
  for (let i = skins.length - 1; i >= 0; i--) {
    const found = skeleton.skins.get(skins[i]!)?.[slot]!.get(name);
    if (found) return found;
  }
  return skeleton.skins.get('default')![slot]!.get(name);
}

/** Names for an error message. */
export const list = (names: Iterable<string>) =>
  [...names].map((n) => `"${n}"`).join(', ') || 'none';
