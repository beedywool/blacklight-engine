import type { StateValue } from './state';

/** A moment noted during a recording with {@link ReplayRecorder.mark}. */
export interface ReplayMark {
  /** Step of the recording it belongs to. */
  step: number;
  /** What happened (`'goal'`, `'round 2'`). */
  name: string;
  /** Details, JSON data. */
  data?: unknown;
}

/**
 * Input of one step: pressed or moving actions of every player, the pointer, the fingers. Only
 * what is not at rest is written.
 */
export interface ReplayFrame {
  /** `[player, index in actions, value, flags]`; flags: 1 held, 2 pressed, 4 released. */
  a?: [player: number, action: number, value: number, flags: number][];
  /** `[x, y, flags, type]`; flags: 1 down, 2 pressed, 4 released; type: 0 mouse, 1 touch, 2 pen. */
  p?: [x: number, y: number, flags: number, type: number];
  /** `[id, x, y]` of each finger on the screen. */
  t?: [id: number, x: number, y: number][];
}

/**
 * A recorded run of a scene, plain JSON: where its random generator started and what the players
 * did at each step. It holds no picture and no sound, so minutes of play take a few kilobytes.
 *
 * @example
 * ```ts
 * const replay: Replay = this.replay.finish();
 * await game.platform.files.write('replays/last.json', new TextEncoder().encode(JSON.stringify(replay)));
 * ```
 */
export interface Replay {
  /** Says what the file is. */
  kind: 'blacklight-replay';
  /** Version of this format. */
  format: 1;
  /** `id` of the game that recorded it. */
  game: string;
  /** `version` of the game that recorded it. */
  version: string;
  /** Scene it was recorded in. */
  scene: string;
  /** Parameters the scene was started with, as JSON. */
  params?: unknown;
  /** Steps per second. */
  tickRate: number;
  /** Steps recorded. */
  steps: number;
  /** State of `scene.random` when the recording began. */
  random: [number, number, number, number];
  /** State of `game.random` when the recording began. */
  gameRandom: [number, number, number, number];
  /** Values of `game.state` when the recording began. */
  state: Record<string, StateValue>;
  /** Player settings the rules depend on (`a11y.hitStop`), when set. */
  settings?: Record<string, number>;
  /** Action names {@link ReplayFrame.a} refers to. */
  actions: string[];
  /** The different inputs of the run. */
  frames: ReplayFrame[];
  /** `index in frames, number of steps` pairs, in order. */
  runs: number[];
  /** `[step, checksum]`: what the scene looked like, to tell whether a playback follows it. */
  checks: [step: number, checksum: number][];
  /** Moments noted by the game. */
  marks: ReplayMark[];
}

/** Why a replay was refused. */
export type ReplayErrorCode =
  'invalid' | 'format' | 'game' | 'version' | 'tick-rate' | 'scene' | 'not-recorded' | 'incomplete';

/**
 * A replay that cannot be recorded or played. `message` can be shown to a developer; branch on
 * `code` to show the player a text of your own.
 *
 * @example
 * ```ts
 * try {
 *   await playReplay(game, replay);
 * } catch (error) {
 *   if (error instanceof ReplayError && error.code === 'version') toast('This replay is from another version.');
 *   else throw error;
 * }
 * ```
 */
export class ReplayError extends Error {
  constructor(
    /** What went wrong. */
    readonly code: ReplayErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ReplayError';
  }
}

/** Longest replay accepted: 12 hours at 60 steps per second. */
const MAX_STEPS = 12 * 3600 * 60;
const MAX_ACTIONS = 1024;

type Json = Record<string, unknown>;

const isRecord = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown, max: number): v is number =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
const isTuple = (v: unknown, length: number): v is number[] =>
  Array.isArray(v) && v.length === length && v.every(isNumber);

function isFrame(v: unknown, actions: number): v is ReplayFrame {
  if (!isRecord(v)) return false;
  const { a, p, t } = v;
  return (
    (a === undefined ||
      (Array.isArray(a) &&
        a.every(
          (s) =>
            isTuple(s, 4) &&
            isCount(s[0]! - 1, 7) &&
            isCount(s[1], actions - 1) &&
            isCount(s[3], 7),
        ))) &&
    (p === undefined || (isTuple(p, 4) && isCount(p[2], 7) && isCount(p[3], 2))) &&
    (t === undefined || (Array.isArray(t) && t.every((s) => isTuple(s, 3))))
  );
}

/**
 * Reads a replay from a file or a download and checks every field: the content may come from
 * anybody. Give the result to {@link playReplay}.
 *
 * @example
 * ```ts
 * const replay = parseReplay(await file.text());
 * const player = await playReplay(this.game, replay);
 * ```
 * @throws {@link ReplayError} `invalid` when it is not a replay, `format` when a newer engine wrote it.
 */
export function parseReplay(source: string | object): Replay {
  const invalid = (what: string) =>
    new ReplayError('invalid', `This is not a valid replay: ${what}.`);
  let value: unknown = source;
  if (typeof source === 'string') {
    try {
      value = JSON.parse(source);
    } catch {
      throw invalid('the file is not JSON');
    }
  }
  if (!isRecord(value) || value.kind !== 'blacklight-replay')
    throw invalid('`kind` is not "blacklight-replay"');
  if (value.format !== 1)
    throw new ReplayError(
      'format',
      `This replay uses format ${String(value.format)}; this game reads format 1. Update the game to play it.`,
    );
  for (const key of ['game', 'version', 'scene'])
    if (typeof value[key] !== 'string') throw invalid(`\`${key}\` must be a string`);
  if (!isNumber(value.tickRate) || value.tickRate <= 0)
    throw invalid('`tickRate` must be a positive number');
  if (!isCount(value.steps, MAX_STEPS)) throw invalid(`\`steps\` must be 0 to ${MAX_STEPS}`);
  for (const key of ['random', 'gameRandom'])
    if (!isTuple(value[key], 4)) throw invalid(`\`${key}\` must be four numbers`);
  if (!isRecord(value.state)) throw invalid('`state` must be an object');
  if (
    value.settings !== undefined &&
    !(isRecord(value.settings) && Object.values(value.settings).every(isNumber))
  )
    throw invalid('`settings` must hold numbers');
  const { actions, frames, runs, checks, marks } = value;
  if (
    !Array.isArray(actions) ||
    actions.length > MAX_ACTIONS ||
    !actions.every((a) => typeof a === 'string')
  )
    throw invalid('`actions` must be a list of names');
  if (!Array.isArray(frames) || !frames.every((f) => isFrame(f, actions.length)))
    throw invalid('`frames` holds a malformed input');
  if (!Array.isArray(runs) || runs.length % 2 !== 0) throw invalid('`runs` must be pairs');
  let total = 0;
  for (let i = 0; i < runs.length; i += 2) {
    if (!isCount(runs[i], frames.length - 1) || !isCount(runs[i + 1], MAX_STEPS))
      throw invalid('`runs` refers to an input that does not exist');
    total += runs[i + 1] as number;
  }
  if (total !== value.steps) throw invalid(`\`runs\` covers ${total} steps of ${value.steps}`);
  if (!Array.isArray(checks) || !checks.every((c) => isTuple(c, 2)))
    throw invalid('`checks` must be pairs of numbers');
  if (
    !Array.isArray(marks) ||
    !marks.every((m) => isRecord(m) && isNumber(m.step) && typeof m.name === 'string')
  )
    throw invalid('`marks` holds a malformed entry');
  return value as unknown as Replay;
}

const FLOAT = new Float64Array(1);
const WORDS = new Uint32Array(FLOAT.buffer);
const mix = (hash: number, word: number) => Math.imul(hash ^ word, 16777619) ^ (hash >>> 15);

/** @internal 32-bit checksum of JSON data that does not depend on the order of object keys. */
export function hashData(value: unknown, seed = 0x811c9dc5): number {
  if (typeof value === 'number') {
    FLOAT[0] = value;
    return mix(mix(seed, WORDS[0]!), WORDS[1]!);
  }
  if (typeof value === 'string') {
    let hash = mix(seed, 3);
    for (let i = 0; i < value.length; i++) hash = mix(hash, value.charCodeAt(i));
    return hash;
  }
  if (Array.isArray(value)) {
    let hash = mix(seed, 5);
    for (const item of value) hash = hashData(item, hash);
    return hash;
  }
  if (typeof value === 'object' && value !== null) {
    let sum = 0;
    for (const key of Object.keys(value)) {
      const item = (value as Json)[key];
      if (item !== undefined) sum = (sum + hashData(item, hashData(key))) | 0;
    }
    return mix(mix(seed, 7), sum);
  }
  return mix(seed, value === true ? 11 : value === false ? 13 : 17);
}
