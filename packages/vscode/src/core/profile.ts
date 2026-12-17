// Recordings of the profiler: gathered from a running game, read from a file, summed up, compared.
import type {
  ProfileData,
  ProfileEntry,
  ProfileFrame,
  ProfileInfo,
  ProfileKind,
  ProfileWarning,
} from '../../../core/src/profile';

export type { ProfileData, ProfileEntry, ProfileFrame, ProfileInfo, ProfileKind, ProfileWarning };

/** Content of a `.profile.json` file. */
export interface Recording extends ProfileInfo {
  version: 1;
  /** When it was saved (ISO 8601). */
  date: string;
  entries: ProfileEntry[];
  frames: ProfileFrame[];
  dropped: number;
  warnings: ProfileWarning[];
}

/** Frames kept: five minutes at 60 a second. */
export const MAX_FRAMES = 18_000;
/** Bars of the graph. */
export const BARS = 600;

const KINDS: readonly string[] = ['scene', 'object', 'behavior', 'effect', 'render', 'engine'];
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Reads a saved recording.
 *
 * @throws Error when the text is not one.
 */
export function parseRecording(text: string): Recording {
  let value: Recording;
  try {
    value = JSON.parse(text) as Recording;
  } catch {
    throw new Error('This file is not JSON: choose a .profile.json saved by the profiler.');
  }
  const fine =
    value?.version === 1 &&
    isNumber(value.step) &&
    Array.isArray(value.entries) &&
    value.entries.every(
      (e) => isNumber(e?.id) && typeof e.name === 'string' && KINDS.includes(e.kind),
    ) &&
    Array.isArray(value.frames) &&
    value.frames.every(
      (f) =>
        [f?.index, f?.at, f?.interval, f?.work, f?.drawCalls, f?.objects].every(isNumber) &&
        Array.isArray(f.times) &&
        f.times.every((t) => Array.isArray(t) && t.length === 3 && t.every(isNumber)),
    );
  if (!fine)
    throw new Error(
      'This file is not a recording of the profiler, or it comes from a newer version of the extension.',
    );
  return { ...value, warnings: Array.isArray(value.warnings) ? value.warnings : [] };
}

/** Text of a recording, with times to the microsecond. */
export function recordingText(data: Omit<Recording, 'version' | 'date'>, date: Date): string {
  const recording: Recording = { version: 1, date: date.toISOString(), ...data };
  return `${JSON.stringify(recording, (_, v: unknown) =>
    typeof v === 'number' ? Math.round(v * 1000) / 1000 : v,
  )}\n`;
}

/** One line of the table: what took time. */
export interface ProfileRow {
  /** The same in every recording: ids are not. */
  key: string;
  kind: ProfileKind;
  name: string;
  scene?: string;
  source?: string;
  /** Own milliseconds in a frame, on average. */
  ms: number;
  /** Most it took in one frame. */
  worst: number;
  /** Calls in a frame, on average. */
  calls: number;
  /** Average in the recording it is compared with; absent without one. */
  before?: number;
}

const keyOf = (e: ProfileEntry) => `${e.kind}:${e.name}:${e.scene ?? ''}`;

/** What took time in some frames, slowest first. */
export function rowsOf(
  entries: readonly ProfileEntry[],
  frames: readonly ProfileFrame[],
): ProfileRow[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const rows = new Map<string, ProfileRow>();
  for (const frame of frames)
    for (const [id, ms, calls] of frame.times) {
      const entry = byId.get(id);
      if (!entry) continue;
      const key = keyOf(entry);
      let row = rows.get(key);
      if (!row) {
        const { kind, name, scene, source } = entry;
        row = { key, kind, name, ms: 0, worst: 0, calls: 0 };
        if (scene !== undefined) row.scene = scene;
        if (source !== undefined) row.source = source;
        rows.set(key, row);
      }
      row.ms += ms;
      row.calls += calls;
      row.worst = Math.max(row.worst, ms);
    }
  const count = frames.length || 1;
  return [...rows.values()]
    .map((row) => ({ ...row, ms: row.ms / count, calls: row.calls / count }))
    .sort((a, b) => b.ms - a.ms || (a.key < b.key ? -1 : 1));
}

/** The lines of a recording with what each took before; the largest changes first. */
export function compareRows(
  now: readonly ProfileRow[],
  before: readonly ProfileRow[],
): ProfileRow[] {
  const old = new Map(before.map((row) => [row.key, row]));
  const rows = now.map((row) => ({ ...row, before: old.get(row.key)?.ms ?? 0 }));
  const known = new Set(now.map((row) => row.key));
  for (const row of before)
    if (!known.has(row.key)) rows.push({ ...row, ms: 0, worst: 0, calls: 0, before: row.ms });
  return rows.sort((a, b) => Math.abs(b.ms - b.before) - Math.abs(a.ms - a.before));
}

/** Numbers of some frames. */
export interface Totals {
  /** Work in a frame, on average. */
  work: number;
  /** Work that 99 frames in 100 stay under. */
  p99: number;
  /** Displayed frames per second. */
  fps: number;
  drawCalls: number;
  objects: number;
  /** Frames with more work than one step lasts. */
  late: number;
  frames: number;
}

export function totalsOf(frames: readonly ProfileFrame[], step: number): Totals {
  const count = frames.length || 1;
  const mean = (of: (f: ProfileFrame) => number) => frames.reduce((s, f) => s + of(f), 0) / count;
  const sorted = frames.map((f) => f.work).sort((a, b) => a - b);
  const interval = mean((f) => f.interval);
  return {
    work: mean((f) => f.work),
    p99: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))] ?? 0,
    fps: interval > 0 ? 1000 / interval : 0,
    drawCalls: Math.round(mean((f) => f.drawCalls)),
    objects: Math.round(mean((f) => f.objects)),
    late: frames.filter((f) => f.work > step).length,
    frames: frames.length,
  };
}

/** A bar of the graph: one frame, or the one with the most work of several. */
export type Bar = [index: number, work: number];

/** At most `bars` bars; a long recording keeps its peaks. */
export function graphOf(frames: readonly ProfileFrame[], bars = BARS): Bar[] {
  const size = Math.max(1, frames.length / bars);
  const out: Bar[] = [];
  for (let i = 0; Math.floor(i * size) < frames.length && i < bars; i++) {
    const group = frames.slice(
      Math.floor(i * size),
      Math.max(Math.floor((i + 1) * size), Math.floor(i * size) + 1),
    );
    const top = group.reduce((a, b) => (b.work > a.work ? b : a));
    out.push([top.index, Math.round(top.work * 100) / 100]);
  }
  return out;
}
