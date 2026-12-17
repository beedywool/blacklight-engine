import type {
  BoneTracks,
  PointKey,
  RotateKey,
  SkeletonAnimation,
  SkeletonAttachment,
  SkeletonBone,
  SkeletonFile,
  SkeletonKey,
  SkeletonPart,
  SkeletonSkin,
  SkeletonSlot,
  SkeletonTransform,
  SlotTracks,
} from './format';
import { shortest } from './matrix';

/** The `_ske.json` file DragonBones exports. Only what tells it apart is typed. */
export interface DragonBonesSkeleton {
  /** Version of the format. */
  version?: string;
  /** Oldest version that reads it. */
  compatibleVersion?: string;
  /** Frames per second. */
  frameRate?: number;
  /** The characters. */
  armature: unknown[];
}

/** The `_tex.json` file DragonBones exports next to it. */
export interface DragonBonesTexture {
  /** File of the image. */
  imagePath?: string;
  /** Parts of the image. */
  SubTexture: unknown[];
}

/** Options of {@link importDragonBones}. */
export interface DragonBonesOptions {
  /** Character to take, when the file has several. @defaultValue the first */
  armature?: string;
  /** Image, relative to the object's folder. @defaultValue the one the files name */
  image?: string;
  /** Told what could not be taken over. @defaultValue `console.warn` */
  warn?: (message: string) => void;
}

interface Raw {
  [key: string]: unknown;
}
interface RawFrame extends Raw {
  duration?: number;
  tweenEasing?: number | null;
  curve?: number[];
}

const array = <T = Raw>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
const num = (value: unknown, fallback = 0): number =>
  typeof value === 'number' ? value : fallback;
/** Enough for a pixel, and files stay readable. */
const round = (value: number) => Math.round(value * 1e4) / 1e4 || 0;

/**
 * Reads a character exported by DragonBones (format 5.5, JSON data): bones, skins, meshes and their
 * weights, inverse kinematics, animations, events and characters inside characters. DragonBones is
 * a free editor and its format is open (MIT).
 *
 * @throws Error when the file is of another format or version.
 * @example
 * ```ts
 * import { Skeletal, importDragonBones } from '@blacklight/skeletal';
 * import ske from './dragon_ske.json';
 * import tex from './dragon_tex.json';
 *
 * export default class Dragon extends Skeletal {
 *   static skeleton = importDragonBones(ske, tex);
 * }
 * ```
 */
export function importDragonBones(
  skeleton: DragonBonesSkeleton,
  texture: DragonBonesTexture,
  options: DragonBonesOptions = {},
): SkeletonFile {
  const armatures = array(skeleton?.armature);
  if (armatures.length === 0)
    throw new Error(
      'This is not a DragonBones skeleton: it has no "armature". Give the _ske.json file first, then the _tex.json file.',
    );
  if (!Array.isArray(texture?.SubTexture))
    throw new Error(
      'This is not a DragonBones texture: it has no "SubTexture". Export the texture as an atlas and give its _tex.json file.',
    );
  const version = skeleton.compatibleVersion ?? skeleton.version ?? '0';
  if (Number.parseFloat(version) < 5.5)
    throw new Error(
      `This DragonBones file is in format ${version}. Export it again with data version 5.5.`,
    );
  const names = armatures.map((a) => String(a.name));
  const name = options.armature ?? names[0]!;
  const armature = armatures.find((a) => a.name === name);
  if (!armature)
    throw new Error(
      `The DragonBones file has no character "${name}". It has: ${names.map((n) => `"${n}"`).join(', ')}.`,
    );
  const image = options.image ?? `./${(texture.imagePath ?? '').split('/').pop()}`;
  if (image === './')
    throw new Error(
      'The _tex.json file names no image: give one, importDragonBones(ske, tex, { image }).',
    );
  const said = new Set<string>();
  const warn = (message: string) => {
    if (said.has(message)) return;
    said.add(message);
    (options.warn ?? console.warn)(`${name}: ${message}`);
  };
  return new Importer(armatures, num(skeleton.frameRate, 24), warn).read(
    armature,
    image,
    readParts(texture),
  );
}

function readParts(texture: DragonBonesTexture): Record<string, SkeletonPart> {
  const parts: Record<string, SkeletonPart> = {};
  for (const part of array(texture.SubTexture)) {
    const { x, y, width, height } = part as Record<string, number>;
    const ready: SkeletonPart = { x: num(x), y: num(y), width: num(width), height: num(height) };
    if (part.rotated) ready.rotated = true;
    if (typeof part.frameWidth === 'number')
      ready.trim = {
        x: -num(part.frameX) || 0,
        y: -num(part.frameY) || 0,
        width: part.frameWidth,
        height: num(part.frameHeight, ready.height),
      };
    parts[String(part.name)] = ready;
  }
  return parts;
}

function readTransform(raw: unknown): SkeletonTransform {
  const t = (raw ?? {}) as Record<string, number>;
  const out: SkeletonTransform = {};
  const rotation = num(t.skY, num(t.rotate));
  const skew = t.skX === undefined ? num(t.skew) : num(t.skX) - rotation;
  if (t.x) out.x = t.x;
  if (t.y) out.y = t.y;
  if (rotation) out.rotation = rotation;
  if (Math.abs(shortest(skew)) > 1e-4) out.skew = round(shortest(skew));
  if (num(t.scX, 1) !== 1) out.scaleX = t.scX;
  if (num(t.scY, 1) !== 1) out.scaleY = t.scY;
  return out;
}

const BLENDS: Record<string, string> = {
  normal: 'normal',
  add: 'add',
  multiply: 'multiply',
  screen: 'screen',
};

class Importer {
  constructor(
    private readonly armatures: Raw[],
    private readonly fileRate: number,
    private readonly warn: (message: string) => void,
  ) {}

  read(armature: Raw, image: string, parts: Record<string, SkeletonPart>): SkeletonFile {
    const file: SkeletonFile = { image, parts, bones: [], slots: [], skins: { default: {} } };
    this.readBody(armature, file);
    this.readAims(armature, file);
    const rate = num(armature.frameRate, this.fileRate) || 24;
    const animations: Record<string, SkeletonAnimation> = {};
    for (const raw of array(armature.animation))
      animations[String(raw.name)] = this.readAnimation(armature, raw, 1000 / rate, file);
    if (Object.keys(animations).length > 0) file.animations = animations;
    // Parts of the other characters of the same image stay out.
    const used = new Set(
      Object.values(file.skins).flatMap((skin) =>
        Object.values(skin).flatMap((shown) =>
          Object.entries(shown).map(([name, def]) => def.part ?? name),
        ),
      ),
    );
    file.parts = Object.fromEntries(Object.entries(parts).filter(([name]) => used.has(name)));
    return file;
  }

  /**
   * Bones, slots and skins. A character inside another becomes bones and slots of the one that
   * holds it, shown while the slot that held it shows it.
   */
  private readBody(
    armature: Raw,
    file: SkeletonFile,
    inside?: { prefix: string; bone: string; slot: string; attachment: string; depth: number },
  ): void {
    const prefix = inside?.prefix ?? '';
    const bones = array(armature.bone);
    const placed = new Set<string>();
    const add = (raw: Raw) => {
      const name = String(raw.name);
      if (placed.has(name)) return;
      placed.add(name);
      const parent = bones.find((b) => b.name === raw.parent);
      if (parent) add(parent);
      const bone: SkeletonBone = { name: prefix + name };
      if (parent) bone.parent = prefix + String(parent.name);
      else if (inside) bone.parent = inside.bone;
      Object.assign(bone, readTransform(raw.transform));
      if (num(raw.length)) bone.length = num(raw.length);
      if (raw.inheritRotation === false) bone.inheritRotation = false;
      if (raw.inheritScale === false) bone.inheritScale = false;
      if (raw.inheritTranslation === false)
        this.warn(`bone "${name}" does not follow the position of its parent: it will here.`);
      file.bones.push(bone);
    };
    bones.forEach(add);

    const skins = array(armature.skin);
    // The slots a nested character adds go right over the one that holds it.
    for (const raw of array(armature.slot)) {
      const name = String(raw.name);
      const slot: SkeletonSlot = { name: prefix + name, bone: prefix + String(raw.parent) };
      if (inside) slot.with = { slot: inside.slot, attachment: inside.attachment };
      const blend = raw.blendMode == null ? 'normal' : String(raw.blendMode);
      if (!BLENDS[blend]) this.warn(`blend mode "${blend}" of slot "${name}" is drawn as normal.`);
      else if (blend !== 'normal') slot.blend = blend;
      Object.assign(slot, this.readColor(raw.color as Raw | undefined));
      file.slots.push(slot);
      const displays = this.displaysOf(skins[0], name);
      const first = displays[num(raw.displayIndex)];
      slot.attachment = first ? displayName(displays, first) : null;
      for (const [i, skin] of skins.entries()) {
        const target = i === 0 ? 'default' : String(skin.name);
        this.readDisplays(armature, file, inside, skin, target, raw, slot);
      }
      if (slot.attachment !== null && !file.skins.default![slot.name]?.[slot.attachment])
        slot.attachment = null;
    }
  }

  private displaysOf(skin: Raw | undefined, slot: string): Raw[] {
    return array(array(skin?.slot).find((s) => s.name === slot)?.display);
  }

  private readDisplays(
    armature: Raw,
    file: SkeletonFile,
    inside: Parameters<Importer['readBody']>[2],
    skin: Raw,
    target: string,
    rawSlot: Raw,
    slot: SkeletonSlot,
  ): void {
    const displays = this.displaysOf(skin, String(rawSlot.name));
    if (displays.length === 0) return;
    const shown = (((file.skins[target] ??= {}) as SkeletonSkin)[slot.name] ??= {});
    for (const display of displays) {
      const name = displayName(displays, display);
      const type = String(display.type ?? 'image');
      if (type === 'armature') {
        this.readNested(file, inside, display, slot, name, shown);
        continue;
      }
      const attachment: SkeletonAttachment = readTransform(display.transform);
      const part = String(display.path ?? display.name);
      if (type === 'image') {
        if (part !== name) attachment.part = part;
        const pivot = display.pivot as Record<string, number> | undefined;
        if (pivot) attachment.pivot = [num(pivot.x, 0.5), num(pivot.y, 0.5)];
      } else if (type === 'mesh') {
        const shared = display.share
          ? displays.find((d) => d.name === display.share && d !== display)
          : undefined;
        if (display.share && !shared)
          this.warn(`mesh "${name}" shares "${String(display.share)}", which is not in its slot.`);
        this.readMesh(armature, inside?.prefix ?? '', shared ?? display, attachment);
        if (part !== name) attachment.part = part;
      } else if (type === 'boundingBox') {
        attachment.type = 'box';
        attachment.vertices = outline(display);
      } else {
        this.warn(`"${name}" is of type "${type}", which is not drawn.`);
        continue;
      }
      if (attachment.type !== 'box' && !file.parts[part]) {
        this.warn(`the image has no part "${part}": "${name}" is left out.`);
        continue;
      }
      shown[name] = attachment;
    }
  }

  private readNested(
    file: SkeletonFile,
    inside: Parameters<Importer['readBody']>[2],
    display: Raw,
    slot: SkeletonSlot,
    name: string,
    shown: Record<string, SkeletonAttachment>,
  ): void {
    const armature = this.armatures.find((a) => a.name === (display.path ?? display.name));
    const depth = (inside?.depth ?? 0) + 1;
    if (!armature || depth > 4) {
      this.warn(`the character "${name}" inside slot "${slot.name}" was not found.`);
      return;
    }
    const bone = `${slot.name}/${name}`;
    // A box nobody reads: the slot has something to "show" while the inner slots are drawn.
    shown[name] = { type: 'box', vertices: [0, 0, 0, 0, 0, 0] };
    if (file.bones.some((b) => b.name === bone)) return;
    file.bones.push({ name: bone, parent: slot.bone, ...readTransform(display.transform) });
    if (array(armature.animation).some((a) => num(a.duration, 1) > 1))
      this.warn(`"${name}" inside slot "${slot.name}" has its own animations: it stays still.`);
    this.readBody(armature, file, {
      prefix: `${bone}/`,
      bone,
      slot: slot.name,
      attachment: name,
      depth,
    });
  }

  private readMesh(armature: Raw, prefix: string, raw: Raw, out: SkeletonAttachment): void {
    out.type = 'mesh';
    out.vertices = array<number>(raw.vertices);
    out.uvs = array<number>(raw.uvs);
    out.triangles = array<number>(raw.triangles);
    if (!raw.weights) return;
    const bones = array(armature.bone).map((b) => prefix + String(b.name));
    const pose = array<number>(raw.slotPose);
    out.vertices = movedBy(pose, out.vertices, true);
    const weights = array<number>(raw.weights);
    out.weights = [];
    for (let i = 0; i < weights.length;) {
      const corner: (string | number)[] = [];
      for (let left = weights[i++]!; left > 0; left--)
        corner.push(bones[weights[i++]!]!, weights[i++]!);
      out.weights.push(corner);
    }
    out.bind = {};
    const bind = array<number>(raw.bonePose);
    for (let i = 0; i + 6 < bind.length; i += 7)
      out.bind[bones[bind[i]!]!] = bind.slice(i + 1, i + 7);
  }

  private readAims(armature: Raw, file: SkeletonFile): void {
    const aims = array(armature.ik).map((raw) => ({
      bone: String(raw.bone),
      target: String(raw.target),
      ...(num(raw.chain) > 0 && {
        reach: true,
        bend: raw.bendPositive === false ? 'right' : 'left',
      }),
      ...(raw.weight !== undefined && { weight: num(raw.weight, 1) }),
    }));
    const usable = aims.filter((aim) => {
      const bone = file.bones.find((b) => b.name === aim.bone);
      const ok = !!bone && (!('reach' in aim) || (!!bone.length && !!bone.parent));
      if (!ok) this.warn(`the inverse kinematics of bone "${aim.bone}" are left out.`);
      return ok;
    });
    if (usable.length > 0) file.aims = usable;
  }

  private readColor(raw: Raw | undefined): { color?: string; alpha?: number } {
    if (!raw) return {};
    if (['aO', 'rO', 'gO', 'bO'].some((key) => num(raw[key]) !== 0))
      this.warn('colors that are added (offsets) are left out: only tints are kept.');
    const channel = (key: string) =>
      Math.round((Math.max(0, Math.min(100, num(raw[key], 100))) / 100) * 255)
        .toString(16)
        .padStart(2, '0');
    const color = `#${channel('rM')}${channel('gM')}${channel('bM')}`;
    return {
      ...(color !== '#ffffff' && { color }),
      ...(num(raw.aM, 100) !== 100 && { alpha: num(raw.aM) / 100 }),
    };
  }

  private readAnimation(
    armature: Raw,
    raw: Raw,
    frame: number,
    file: SkeletonFile,
  ): SkeletonAnimation {
    const out: SkeletonAnimation = { duration: round(num(raw.duration, 1) * frame) };
    if (num(raw.playTimes, 1) !== 0) out.loop = false;
    if (num(raw.playTimes, 1) > 1)
      this.warn(
        `animation "${String(raw.name)}" plays ${num(raw.playTimes)} times: it plays once here.`,
      );
    for (const track of array(raw.bone)) {
      const tracks = this.readBone(track, frame);
      if (Object.keys(tracks).length > 0) (out.bones ??= {})[String(track.name)] = tracks;
    }
    for (const track of array(raw.slot)) {
      const name = String(track.name);
      const tracks: SlotTracks = {};
      const displays = this.displaysOf(array(armature.skin)[0], name);
      const known = file.skins.default![name] ?? {};
      const pictures = timed(array<RawFrame>(track.displayFrame), frame).map(({ at, raw }) => {
        const display = displays[num(raw.value)];
        const shown = display && displayName(displays, display);
        return { at, name: shown !== undefined && known[shown] ? shown : null };
      });
      if (pictures.length > 0) tracks.attachment = pictures;
      const colors = keys(
        array<RawFrame>(track.colorFrame),
        frame,
        (f) => ({ color: '#ffffff', alpha: 1, ...this.readColor(f.value as Raw) }),
        (a, b, t) => ({
          color: mixHex(a.color, b.color, t),
          alpha: round(a.alpha + (b.alpha - a.alpha) * t),
        }),
      );
      if (colors.length > 0) tracks.color = colors;
      if (Object.keys(tracks).length > 0) (out.slots ??= {})[name] = tracks;
    }
    for (const track of array(raw.ffd)) this.readDeform(armature, track, frame, file, out);
    const order = timed(array<RawFrame>((raw.zOrder as Raw | undefined)?.frame), frame);
    if (order.length > 0)
      out.order = order.map(({ at, raw }) => ({
        at,
        slots: this.readOrder(armature, file, array<number>(raw.zOrder)),
      }));
    const events = timed(array<RawFrame>(raw.frame), frame).flatMap(({ at, raw: f }) => [
      ...array(f.events).map((e) => ({ at, name: String(e.name) })),
      ...(typeof f.sound === 'string' ? [{ at, name: f.sound }] : []),
      ...array(f.actions)
        .filter((a) => num(a.type) >= 10)
        .map((a) => ({ at, name: String(a.name) })),
    ]);
    if (events.length > 0) out.events = events;
    return out;
  }

  private readBone(track: Raw, frame: number): BoneTracks {
    const out: BoneTracks = {};
    const point = (rest: number) => (f: Raw) => ({ x: num(f.x, rest), y: num(f.y, rest) });
    const between = (a: { x: number; y: number }, b: { x: number; y: number }, t: number) => ({
      x: round(a.x + (b.x - a.x) * t),
      y: round(a.y + (b.y - a.y) * t),
    });
    const move: PointKey[] = keys(array<RawFrame>(track.translateFrame), frame, point(0), between);
    const scale: PointKey[] = keys(array<RawFrame>(track.scaleFrame), frame, point(1), between);
    // Angles are kept between -180 and 180: each goes on from the one before, by the short way or
    // by the number of turns asked.
    let before: number | undefined;
    let turns = 0;
    const rotate: RotateKey[] = keys(
      array<RawFrame>(track.rotateFrame),
      frame,
      (f) => {
        let value = num(f.rotate);
        if (before !== undefined) {
          if (turns === 0) value = before + shortest(value - before);
          else {
            if (turns > 0 ? value >= before : value <= before) turns += turns > 0 ? -1 : 1;
            value += 360 * turns;
          }
        }
        before = value;
        turns = num(f.clockwise);
        return { value: round(value), ...(num(f.skew) && { skew: num(f.skew) }) };
      },
      (a, b, t) => ({
        value: round(a.value + (b.value - a.value) * t),
        skew: round((a.skew ?? 0) + ((b.skew ?? 0) - (a.skew ?? 0)) * t),
      }),
    );
    if (rotate.some((k) => k.value || k.skew)) out.rotate = rotate;
    if (move.some((k) => k.x || k.y)) out.move = move;
    if (scale.some((k) => k.x !== 1 || k.y !== 1)) out.scale = scale;
    return out;
  }

  private readDeform(
    armature: Raw,
    track: Raw,
    frame: number,
    file: SkeletonFile,
    out: SkeletonAnimation,
  ): void {
    const slot = String(track.slot);
    const mesh = String(track.name);
    const skin = array(armature.skin).find((s) => s.name === track.skin) ?? array(armature.skin)[0];
    const raw = this.displaysOf(skin, slot).find((d) => d.name === mesh);
    if (!raw || !Object.values(file.skins).some((s) => s[slot]?.[mesh])) {
      this.warn(`the animation of mesh "${slot} / ${mesh}" is left out: the mesh was not found.`);
      return;
    }
    const size = array(raw.vertices).length;
    const read = (f: Raw) => {
      const offsets = new Array<number>(size).fill(0);
      array<number>(f.vertices).forEach((value, i) => (offsets[num(f.offset) + i] = value));
      return {
        offsets: raw.weights ? movedBy(array<number>(raw.slotPose), offsets, false) : offsets,
      };
    };
    const deform = keys(array<RawFrame>(track.frame), frame, read, (a, b, t) => ({
      offsets: a.offsets.map((value, i) => round(value + (b.offsets[i]! - value) * t)),
    }));
    if (deform.some((key) => key.offsets.some((value) => value !== 0)))
      ((out.deform ??= {})[slot] ??= {})[mesh] = deform;
  }

  /** The drawing order of a key: pairs of a slot and how far it moves. */
  private readOrder(armature: Raw, file: SkeletonFile, moves: number[]): string[] {
    const slots = array(armature.slot).map((s) => String(s.name));
    const order = new Array<string | undefined>(slots.length);
    const moved = new Set<number>();
    for (let i = 0; i + 1 < moves.length; i += 2) {
      order[moves[i]! + moves[i + 1]!] = slots[moves[i]!];
      moved.add(moves[i]!);
    }
    const others = slots.filter((_, i) => !moved.has(i));
    // What a nested character draws follows the slot that holds it.
    return Array.from(order, (slot) => slot ?? others.shift()!).flatMap((slot) => [
      slot,
      ...file.slots.map((s) => s.name).filter((name) => name.startsWith(`${slot}/`)),
    ]);
  }
}

/** Name of a display in its slot; two may have the same. */
function displayName(displays: Raw[], display: Raw): string {
  const name = String(display.name);
  const same = displays.filter((d) => d.name === display.name);
  const index = same.indexOf(display);
  return index > 0 ? `${name}#${index + 1}` : name;
}

/** Points, or offsets, moved by a matrix of six numbers. */
function movedBy(m: number[], points: number[], whole: boolean): number[] {
  const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = m;
  const out: number[] = [];
  for (let i = 0; i < points.length; i += 2)
    out.push(
      round(a * points[i]! + c * points[i + 1]! + (whole ? x : 0)),
      round(b * points[i]! + d * points[i + 1]! + (whole ? y : 0)),
    );
  return out;
}

/** Corners of a bounding box. */
function outline(display: Raw): number[] {
  const shape = display.subType ?? 'rectangle';
  if (shape === 'polygon') return array<number>(display.vertices);
  const [w, h] = [num(display.width, 100) / 2, num(display.height, 100) / 2];
  if (shape === 'rectangle') return [-w, -h, w, -h, w, h, -w, h];
  return Array.from({ length: 16 }, (_, i) => {
    const angle = (Math.floor(i / 2) / 8) * Math.PI * 2;
    return round(i % 2 === 0 ? Math.cos(angle) * w : Math.sin(angle) * h);
  });
}

/** Frames hold a length: the moment each starts at, in ms. */
function timed(frames: RawFrame[], frame: number): { at: number; raw: RawFrame }[] {
  let at = 0;
  return frames.map((raw) => {
    const key = { at: round(at * frame), raw };
    at += num(raw.duration, 1);
    return key;
  });
}

/** Frames as keys. A curve of several pieces becomes as many keys. */
function keys<V extends object>(
  frames: RawFrame[],
  frame: number,
  read: (raw: RawFrame) => V,
  between: (a: V, b: V, share: number) => V,
): (SkeletonKey & V)[] {
  const all = timed(frames, frame).map(({ at, raw }) => ({ at, raw, value: read(raw) }));
  return all.flatMap(({ at, raw, value }, i): (SkeletonKey & V)[] => {
    const next = all[i + 1];
    if (!next) return [{ at, ...value }];
    const curve = array<number>(raw.curve);
    if (curve.length <= 4) {
      const ease = curve.length === 4 ? curve : easing(raw.tweenEasing);
      return [{ at, ...(ease !== undefined && { ease }), ...value }];
    }
    const out: (SkeletonKey & V)[] = [];
    let [x0, y0] = [0, 0];
    for (let c = 0; c + 3 < curve.length; c += 6) {
      const [x3 = 1, y3 = 1] = curve.slice(c + 4, c + 6);
      const [w, h] = [x3 - x0, y3 - y0];
      const ease =
        w > 0 && h !== 0
          ? [
              (curve[c]! - x0) / w,
              (curve[c + 1]! - y0) / h,
              (curve[c + 2]! - x0) / w,
              (curve[c + 3]! - y0) / h,
            ].map(round)
          : undefined;
      out.push({
        at: round(at + (next.at - at) * x0),
        ...(ease && { ease }),
        ...(c === 0 ? value : between(value, next.value, y0)),
      });
      [x0, y0] = [x3, y3];
    }
    return out;
  });
}

/** A tween number: none is a jump, 0 a line, below 0 starts slowly, up to 1 ends slowly, then both. */
function easing(tween: number | null | undefined): string | number[] | undefined {
  if (tween === undefined || tween === null || tween <= -2) return 'hold';
  if (tween === 0) return undefined;
  const third = 1 / 3;
  if (tween < 0) {
    const e = Math.min(1, -tween) * third;
    return [third, third - e, 2 * third, 2 * third - e].map(round);
  }
  if (tween <= 1) {
    const e = tween * third;
    return [third, third + e, 2 * third, 2 * third + e].map(round);
  }
  return [0.455, 0.03, 0.515, 0.955];
}

function mixHex(a: string, b: string, t: number): string {
  const at = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2]
    .map((i) =>
      Math.round(at(a, i) + (at(b, i) - at(a, i)) * t)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}
