/** Where something is, relative to what holds it. Angles are in degrees, clockwise. */
export interface SkeletonTransform {
  /** Horizontal position in pixels. @defaultValue `0` */
  x?: number;
  /** Vertical position in pixels, positive down. @defaultValue `0` */
  y?: number;
  /** Rotation in degrees. @defaultValue `0` */
  rotation?: number;
  /** Degrees the vertical axis leans away from a right angle. @defaultValue `0` */
  skew?: number;
  /** Horizontal scale. @defaultValue `1` */
  scaleX?: number;
  /** Vertical scale. @defaultValue `1` */
  scaleY?: number;
}

/** A bone. Parents come before their children in the list. */
export interface SkeletonBone extends SkeletonTransform {
  /** Name, unique in the skeleton. */
  name: string;
  /** Bone that holds it; none for a root. */
  parent?: string;
  /** Length in pixels along its own x axis: where the next joint is. Used to reach a point. */
  length?: number;
  /** Turns with its parent. @defaultValue `true` */
  inheritRotation?: boolean;
  /** Scales with its parent. @defaultValue `true` */
  inheritScale?: boolean;
}

/** A place a picture is drawn at, in drawing order: the first slot is behind the others. */
export interface SkeletonSlot {
  /** Name, unique in the skeleton. */
  name: string;
  /** Bone that carries it. */
  bone: string;
  /** What it shows at first: a name of the skin. Nothing when omitted. */
  attachment?: string | null;
  /** Tint: `'#ff8800'` or `0xff8800`. */
  color?: string | number;
  /** Opacity from 0 to 1. @defaultValue `1` */
  alpha?: number;
  /** `'normal'`, `'add'`, `'multiply'` or `'screen'`. @defaultValue `'normal'` */
  blend?: string;
  /** Shown only while another slot shows this attachment: the parts of a weapon held there. */
  with?: {
    /** The other slot. */
    slot: string;
    /** What it has to show. */
    attachment: string;
  };
}

/** A part of the image. */
export interface SkeletonPart {
  /** Left edge in the image, in pixels. */
  x: number;
  /** Top edge in the image, in pixels. */
  y: number;
  /** Width in the image. */
  width: number;
  /** Height in the image. */
  height: number;
  /** The part is stored turned by 90° clockwise; `width` and `height` are those of the picture. */
  rotated?: boolean;
  /** Transparent border that was cut off: place and size of the whole picture around the part. */
  trim?: {
    /** Left border. */
    x: number;
    /** Top border. */
    y: number;
    /** Whole width. */
    width: number;
    /** Whole height. */
    height: number;
  };
}

/** What a slot can show. */
export interface SkeletonAttachment extends SkeletonTransform {
  /**
   * - `'image'`: a part of the image, held by the bone.
   * - `'mesh'`: a part of the image cut in triangles, which bones and animations bend.
   * - `'box'`: nothing to see; an outline for hits, read with `Skeletal.box()`.
   *
   * @defaultValue `'image'`
   */
  type?: string;
  /** Part of the image. @defaultValue the name of the attachment */
  part?: string;
  /** Images: the point of the picture that is placed, 0 to 1. @defaultValue `[0.5, 0.5]` */
  pivot?: number[];
  /**
   * Meshes and boxes: corners as `x, y, x, y…`. Held by the slot's bone, or with `weights` in the
   * space of the whole skeleton at rest.
   */
  vertices?: number[];
  /** Meshes: where each corner is in the picture, from 0 to 1, as `u, v, u, v…`. */
  uvs?: number[];
  /** Meshes: corners of each triangle, as numbers of `vertices`. */
  triangles?: number[];
  /** Meshes: for each corner, the bones that move it and how much: `['upper', 0.7, 'lower', 0.3]`. */
  weights?: (string | number)[][];
  /**
   * Meshes with weights: where bones were when they were bound, as the six numbers of a matrix
   * (`a, b, c, d, x, y`). Those left out were at rest.
   */
  bind?: Record<string, number[]>;
}

/** The attachments of each slot: `skins.default.hand.fist`. */
export type SkeletonSkin = Record<string, Record<string, SkeletonAttachment>>;

/** A bone that follows a point by itself. */
export interface SkeletonAim {
  /** Bone that turns. With `reach`, its end is brought to the target. */
  bone: string;
  /** Bone it aims at, until `Skeletal.aim()` gives it a point. */
  target?: string;
  /** Bends the bone and its parent so that the end gets there: a leg on the ground. */
  reach?: boolean;
  /** With `reach`: the side the joint goes to, `'left'` or `'right'` of the line to the target. */
  bend?: string;
  /** How much, from 0 to 1. @defaultValue `1` */
  weight?: number;
}

/** When a key is, and how its value goes to the next one. */
export interface SkeletonKey {
  /** Time in ms from the beginning of the animation. */
  at: number;
  /**
   * From this key to the next: `'linear'`, `'hold'` (a jump at the next key), or the four numbers of
   * a CSS `cubic-bezier`. @defaultValue `'linear'`
   */
  ease?: string | number[];
}

/** Key of a rotation. */
export interface RotateKey extends SkeletonKey {
  /** Degrees added to the rotation at rest. From 0 to 720 is two turns. */
  value: number;
  /** Degrees added to the skew at rest. */
  skew?: number;
}

/** Key of a move or of a scale. */
export interface PointKey extends SkeletonKey {
  /** Pixels added to the position at rest, or factor of the scale at rest. */
  x?: number;
  /** Pixels added to the position at rest, or factor of the scale at rest. */
  y?: number;
}

/** Keys of one bone. */
export interface BoneTracks {
  /** Rotation, added to the one at rest. */
  rotate?: RotateKey[];
  /** Position, added to the one at rest. */
  move?: PointKey[];
  /** Scale, multiplied by the one at rest. */
  scale?: PointKey[];
}

/** Keys of one slot. */
export interface SlotTracks {
  /** What it shows; `null` for nothing. */
  attachment?: {
    /** Time in ms. */
    at: number;
    /** Name of the attachment. */
    name: string | null;
  }[];
  /** Tint and opacity. */
  color?: (SkeletonKey & {
    /** Tint: `'#ff8800'` or `0xff8800`. @defaultValue the slot's own */
    color?: string | number;
    /** Opacity from 0 to 1. @defaultValue the slot's own */
    alpha?: number;
  })[];
}

/** An animation of a skeleton. */
export interface SkeletonAnimation {
  /** Length in ms. */
  duration: number;
  /** Starts over at its end. @defaultValue `true` */
  loop?: boolean;
  /** Animation to play after it, when it does not loop. */
  next?: string;
  /** Keys of the bones, by name. */
  bones?: Record<string, BoneTracks>;
  /** Keys of the slots, by name. */
  slots?: Record<string, SlotTracks>;
  /** Corners of meshes that move: by slot, then by attachment. */
  deform?: Record<
    string,
    Record<
      string,
      (SkeletonKey & {
        /** Pixels added to each corner from `from` on, as `x, y, x, y…`. */
        offsets?: number[];
        /** First corner `offsets` is for. @defaultValue `0` */
        from?: number;
      })[]
    >
  >;
  /** Drawing order from a moment on: every slot, from back to front. Empty for the order at rest. */
  order?: {
    /** Time in ms. */
    at: number;
    /** Names of the slots. */
    slots: string[];
  }[];
  /** Names given to `onFrame()` when the animation gets there: a step, a hit. */
  events?: {
    /** Time in ms. */
    at: number;
    /** Name of the event. */
    name: string;
  }[];
}

/**
 * A character made of bones: the content of a `<name>.skeleton.json` file, or what
 * {@link importDragonBones} makes of an export of DragonBones.
 *
 * @example
 * ```json
 * {
 *   "image": "robot",
 *   "parts": { "body": { "x": 0, "y": 0, "width": 32, "height": 48 },
 *              "arm": { "x": 32, "y": 0, "width": 28, "height": 10 } },
 *   "bones": [{ "name": "root" }, { "name": "arm", "parent": "root", "x": 8, "y": -14 }],
 *   "slots": [{ "name": "body", "bone": "root", "attachment": "body" },
 *             { "name": "arm", "bone": "arm", "attachment": "arm" }],
 *   "skins": { "default": { "body": { "body": {} }, "arm": { "arm": { "x": 12 } } } },
 *   "animations": {
 *     "wave": { "duration": 600, "bones": { "arm": { "rotate": [
 *       { "at": 0, "value": -60 }, { "at": 300, "value": -100 }, { "at": 600, "value": -60 }
 *     ] } } }
 *   }
 * }
 * ```
 */
export interface SkeletonFile {
  /** Path or URL of the JSON Schema, for editors; ignored by the engine. */
  $schema?: string;
  /** Image the parts are cut from, relative to the object's folder, or an asset key. */
  image: string;
  /** Parts of the image, by name. */
  parts: Record<string, SkeletonPart>;
  /** The bones, parents first. */
  bones: SkeletonBone[];
  /** What is drawn, from back to front. */
  slots: SkeletonSlot[];
  /** Attachments of each slot. `default` is always on; others are put over it. */
  skins: Record<string, SkeletonSkin>;
  /** Bones that follow a point, in the order they are placed. */
  aims?: SkeletonAim[];
  /** The animations, by name. */
  animations?: Record<string, SkeletonAnimation>;
}
