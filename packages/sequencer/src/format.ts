import { easeAt } from './ease';

/** Easing from one key to the next: a name, a cubic bezier as in CSS, or `'hold'` (a jump at the next key). */
export type SequenceEase =
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'backIn'
  | 'backOut'
  | 'backInOut'
  | 'circIn'
  | 'circOut'
  | 'circInOut'
  | 'anticipate'
  | 'hold'
  | [number, number, number, number];

/** What a key can hold. Numbers and `#rrggbb` colors blend; other values change at their key. */
export type SequenceValue = number | string | boolean;

/** A value at a time. */
export interface SequenceKey {
  /** Time in seconds from the start of the sequence. */
  at: number;
  /** Omitted: the value the property had when its first key was reached ("from where it is"). */
  value?: SequenceValue;
  /** Curve from this key to the next one. @defaultValue `'easeInOut'` */
  ease?: SequenceEase;
}

/** What every track has. */
export interface SequenceTrackBase {
  /** Name shown in the editor. */
  name?: string;
  /** The track does not play. */
  off?: boolean;
}

/** Keys by property. */
export type SequenceProperties = Record<string, SequenceKey[]>;

/** Time span of a clip. */
export interface SequenceSpan {
  /** Start in seconds. */
  at: number;
  /** Length in seconds. */
  duration?: number;
}

/** A moment where the camera follows an object, or shakes. */
export interface SequenceCameraClip extends SequenceSpan {
  /** Length in seconds. */
  duration: number;
  /** Object followed during the clip. */
  follow?: string;
  /** Share of the distance covered each step while following (1: locked). @defaultValue `0.15` */
  lerp?: number;
  /** Shake of up to that many world pixels, fading over the clip. */
  shake?: number;
}

/** Moves the main camera. */
export interface SequenceCameraTrack extends SequenceTrackBase {
  /** Kind of track. */
  type: 'camera';
  /** `x`, `y` (world point at the center), `zoom` and `angle` (degrees). */
  properties?: SequenceProperties;
  /** Follows and shakes. */
  clips?: SequenceCameraClip[];
  /**
   * At the end: `'return'` follows again what the camera followed before the sequence, `'stay'`
   * leaves it where it is.
   * @defaultValue `'return'`
   */
  after?: 'return' | 'stay';
}

/** Moves an object and changes its properties. */
export interface SequenceObjectTrack extends SequenceTrackBase {
  /** Kind of track. `light` is an object track for the lights of `@blacklight/lights`. */
  type: 'object' | 'light';
  /** Name in the `objects` option, else a tag or a class of the scene. */
  target: string;
  /** Keys by property: `x`, `y`, `alpha`, `angle`, `scale.x`, `visible`, `tint`, or any other field. */
  properties: SequenceProperties;
  /** The object's own code (`update()`, behaviors, timers) stops for the whole sequence, so only the sequence moves it. */
  takeControl?: boolean;
}

/** An animation played by an object. */
export interface SequenceAnimationClip extends SequenceSpan {
  /** Name of the animation. */
  play: string;
  /** Playback speed. @defaultValue `1` */
  speed?: number;
  /** Animation played when the clip ends. Without it the animation goes on. */
  then?: string;
}

/** Plays the animations of an object. */
export interface SequenceAnimationTrack extends SequenceTrackBase {
  /** Kind of track. */
  type: 'animation';
  /** Name in the `objects` option, else a tag or a class of the scene. */
  target: string;
  /** Animations, one after the other. */
  clips: SequenceAnimationClip[];
}

/** A sound effect. With a `duration` it stops at the end of the clip. */
export interface SequenceSoundClip extends SequenceSpan {
  /** Asset key or path. */
  sound: string;
  /** 0 to 1. @defaultValue `1` */
  volume?: number;
  /** Playback rate. @defaultValue `1` */
  rate?: number;
  /** Repeats until the clip, or the sequence, ends. */
  loop?: boolean;
  /** Fade-in and fade-out in seconds. */
  fade?: number;
  /** Volume bus. @defaultValue `'sfx'` */
  bus?: 'sfx' | 'voice' | 'ui';
}

/** Plays sounds. */
export interface SequenceSoundTrack extends SequenceTrackBase {
  /** Kind of track. */
  type: 'sound';
  /** The sounds. */
  clips: SequenceSoundClip[];
}

/** A change of music. It stays after the sequence. */
export interface SequenceMusicClip {
  /** Start in seconds. */
  at: number;
  /** Asset key or path; `null` stops the music. */
  music: string | null;
  /** Cross-fade in seconds. */
  fade?: number;
  /** 0 to 1. @defaultValue `1` */
  volume?: number;
}

/** Changes the music. */
export interface SequenceMusicTrack extends SequenceTrackBase {
  /** Kind of track. */
  type: 'music';
  /** The changes. */
  clips: SequenceMusicClip[];
}

/** A line of dialogue. */
export interface SequenceDialogueClip extends SequenceSpan {
  /** Length in seconds. */
  duration: number;
  /** The text, or a translation key. */
  text: string;
  /** Speaker id or name. */
  speaker?: string;
  /** Character and expression: `mira happy`. */
  portrait?: string;
  /** Asset key of the voice. */
  voice?: string;
  /**
   * The sequence waits at the end of the clip until the player has moved on. `false` closes the
   * line at the end of the clip.
   * @defaultValue `true`
   */
  wait?: boolean;
}

/** Shows dialogue. */
export interface SequenceDialogueTrack extends SequenceTrackBase {
  /** Kind of track. */
  type: 'dialogue';
  /** The lines. */
  clips: SequenceDialogueClip[];
}

/** Covers the scene with a color. The cover stays after the sequence when its last key is not 0. */
export interface SequenceFadeTrack extends SequenceTrackBase {
  /** Kind of track. */
  type: 'fade';
  /** `#rrggbb`. @defaultValue `'#000000'` */
  color?: string;
  /** Opacity of the cover, 0 to 1. */
  keys: SequenceKey[];
}

/** A call to a function of the game. */
export interface SequenceMarkerKey {
  /** Time in seconds. */
  at: number;
  /** Name of the function in the `markers` option. */
  call: string;
  /** Plain values given to the function. */
  data?: Record<string, SequenceValue>;
}

/** Calls functions of the game. */
export interface SequenceMarkerTrack extends SequenceTrackBase {
  /** Kind of track. */
  type: 'marker';
  /** The calls. */
  markers: SequenceMarkerKey[];
}

/** One track of a {@link SequenceFile}. */
export type SequenceTrack =
  | SequenceCameraTrack
  | SequenceObjectTrack
  | SequenceAnimationTrack
  | SequenceSoundTrack
  | SequenceMusicTrack
  | SequenceDialogueTrack
  | SequenceFadeTrack
  | SequenceMarkerTrack;

/**
 * Content of a `.sequence.json` file, written by the sequence editor of the VS Code extension
 * (JSON Schema: `@blacklight/core/schema/sequence.schema.json`).
 *
 * @example
 * ```json
 * {
 *   "tracks": [
 *     { "type": "object", "target": "hero", "properties": { "x": [{ "at": 0 }, { "at": 2, "value": 640 }] } },
 *     { "type": "marker", "markers": [{ "at": 2, "call": "openGate" }] }
 *   ]
 * }
 * ```
 */
export interface SequenceFile {
  /** Path of the JSON Schema, for editors. */
  $schema?: string;
  /** Scene the editor previews the sequence in. @defaultValue the scene whose folder holds the file */
  scene?: string;
  /** Length in seconds. @defaultValue the end of the last key or clip */
  duration?: number;
  /** Tracks, in order: a later one wins when two change the same thing. */
  tracks: SequenceTrack[];
}

/** Keys of a track, by channel name. */
export function channelsOf(track: SequenceTrack): [string, SequenceKey[]][] {
  if (track.type === 'fade') return [['opacity', track.keys]];
  if (track.type === 'camera' || track.type === 'object' || track.type === 'light')
    return Object.entries(track.properties ?? {});
  return [];
}

/**
 * Length of a sequence in seconds: its `duration`, else the end of its last key or clip.
 *
 * @example
 * ```ts
 * import { sequenceDuration } from '@blacklight/sequencer';
 * import intro from './intro.sequence.json';
 *
 * const seconds = sequenceDuration(intro);
 * ```
 */
export function sequenceDuration(file: SequenceFile | SequenceInput): number {
  if (typeof file.duration === 'number') return Math.max(0, file.duration);
  let end = 0;
  for (const track of file.tracks as SequenceTrack[]) {
    for (const [, keys] of channelsOf(track)) for (const key of keys) end = Math.max(end, key.at);
    if ('clips' in track)
      for (const clip of track.clips ?? [])
        end = Math.max(end, clip.at + (('duration' in clip && clip.duration) || 0));
    if (track.type === 'marker') for (const marker of track.markers) end = Math.max(end, marker.at);
  }
  return end;
}

/**
 * A sequence as TypeScript reads it from an imported `.json` file, where `"camera"` is any string.
 * Accepted wherever a {@link SequenceFile} is; its content is checked when it plays.
 */
export interface SequenceInput {
  /** Length in seconds. */
  duration?: number;
  /** Tracks of the file. */
  tracks: readonly object[];
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Blends two values; only numbers and colors have something in between. */
function blend(from: SequenceValue, to: SequenceValue, t: number): SequenceValue {
  if (typeof from === 'number' && typeof to === 'number') return from + (to - from) * t;
  if (typeof from === 'string' && typeof to === 'string' && HEX.test(from) && HEX.test(to)) {
    const a = parseInt(from.slice(1), 16);
    const b = parseInt(to.slice(1), 16);
    let out = 0;
    for (const shift of [16, 8, 0]) {
      const x = (a >> shift) & 255;
      const mixed = Math.round(x + (((b >> shift) & 255) - x) * t);
      out = out * 256 + Math.min(255, Math.max(0, mixed));
    }
    return `#${out.toString(16).padStart(6, '0')}`;
  }
  return t >= 1 ? to : from;
}

/**
 * Value of a list of keys at a time; `undefined` before the first key. `start` stands for the keys
 * without a value.
 *
 * @example
 * ```ts
 * import { keysAt } from '@blacklight/sequencer';
 *
 * keysAt([{ at: 0, value: 0, ease: 'linear' }, { at: 2, value: 100 }], 1); // 50
 * ```
 */
export function keysAt(
  keys: readonly SequenceKey[],
  time: number,
  start: SequenceValue = 0,
): SequenceValue | undefined {
  let index = -1;
  while (index + 1 < keys.length && keys[index + 1]!.at <= time + TIME_EPSILON) index++;
  const key = keys[index];
  if (!key) return undefined;
  const value = key.value ?? start;
  const next = keys[index + 1];
  if (!next) return value;
  return blend(value, next.value ?? start, easeAt(key.ease, (time - key.at) / (next.at - key.at)));
}

/** Seconds that absorb float drift: 60 steps of 1/60 s make a whole second. */
export const TIME_EPSILON = 1e-6;

/** Types of track, in the order menus show them. */
export const TRACK_TYPES = [
  'camera',
  'object',
  'animation',
  'dialogue',
  'sound',
  'music',
  'fade',
  'light',
  'marker',
] as const;

const sorted = <T extends { at: number }>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => a.at - b.at);

/**
 * Checks the content of a `.sequence.json` file and returns it with every list in time order.
 *
 * @throws Error naming the track and what is wrong with it.
 *
 * @example
 * ```ts
 * import { parseSequence } from '@blacklight/sequencer';
 *
 * const file = parseSequence(await (await fetch('/levels/intro.sequence.json')).json());
 * ```
 */
export function parseSequence(json: unknown): SequenceFile {
  const file = json as Partial<SequenceFile> | null;
  if (!file || typeof file !== 'object' || !Array.isArray(file.tracks))
    throw new Error(
      'A sequence is the content of a .sequence.json file ({ "tracks": [...] }). Import it with `import intro from \'./intro.sequence.json\'`.',
    );
  const tracks = file.tracks.map((track: SequenceTrack, index): SequenceTrack => {
    const fail = (message: string): never => {
      throw new Error(`Track ${index} (${track?.name ?? track?.type ?? 'unknown'}): ${message}`);
    };
    if (!track || !(TRACK_TYPES as readonly string[]).includes(track.type))
      fail(`"type" must be one of ${TRACK_TYPES.join(', ')}.`);
    const list = <T extends { at: number }>(items: readonly T[] | undefined, what: string): T[] => {
      if (!Array.isArray(items)) return fail(`"${what}" must be a list.`);
      for (const item of items)
        if (!item || typeof item.at !== 'number' || !(item.at >= 0))
          fail(`every item of "${what}" needs "at", a time in seconds from 0.`);
      return sorted(items as T[]);
    };
    const properties = (given: SequenceProperties | undefined): SequenceProperties => {
      if (!given || typeof given !== 'object') return fail('"properties" must be an object.');
      return Object.fromEntries(
        Object.entries(given).map(([name, keys]) => [name, list(keys, name)]),
      );
    };
    if ('target' in track || ['object', 'light', 'animation'].includes(track.type))
      if (typeof (track as SequenceObjectTrack).target !== 'string')
        fail('"target" must be the name of an object.');
    switch (track.type) {
      case 'camera':
        return {
          ...track,
          ...(track.properties && { properties: properties(track.properties) }),
          ...(track.clips && { clips: list(track.clips, 'clips') }),
        };
      case 'object':
      case 'light':
        return { ...track, properties: properties(track.properties) };
      case 'fade':
        return { ...track, keys: list(track.keys, 'keys') };
      case 'marker':
        return { ...track, markers: list(track.markers, 'markers') };
      default:
        return { ...track, clips: list<never>(track.clips as never, 'clips') };
    }
  });
  return { ...file, tracks };
}
