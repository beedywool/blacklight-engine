/** Tempo and loop of a music track, in seconds of its file. */
export interface TrackTiming {
  /** Beats per minute, when known. */
  bpm?: number | undefined;
  /** Beats in a bar. */
  beatsPerBar: number;
  /** Time of the first beat of the first bar. */
  firstBeat: number;
  /** Start of the part that repeats. */
  loopStart: number;
  /** End of the part that repeats, `undefined` when the track plays once. */
  loopEnd: number | undefined;
  /** Length of the file. */
  duration: number;
}

/** Where a track changes: now, on the next beat or bar, or when it reaches its end. */
export type MusicCue = 'now' | 'beat' | 'bar' | 'end';

// Two times closer than this are the same beat: rounding must not skip one, or find it twice.
const CLOSE = 1e-4;

/** Position in the file after `elapsed` seconds of playing from `offset`, loops counted. */
export function filePosition(elapsed: number, timing: TrackTiming, offset = 0): number {
  const at = elapsed + offset;
  const { loopStart, loopEnd } = timing;
  if (loopEnd === undefined) return Math.min(at, timing.duration);
  if (at < loopEnd) return at;
  return loopStart + ((at - loopStart) % (loopEnd - loopStart));
}

/**
 * Seconds of the file left to play from `position` before the next cue; 0 without a tempo, unless
 * the cue is the end. Beats are counted from `firstBeat` again after each loop.
 */
export function untilCue(position: number, cue: MusicCue, timing: TrackTiming): number {
  if (cue === 'now') return 0;
  const end = timing.loopEnd ?? timing.duration;
  const left = Math.max(0, end - position);
  if (cue === 'end') return left;
  if (!timing.bpm) return 0;
  const unit = (60 / timing.bpm) * (cue === 'bar' ? timing.beatsPerBar : 1);
  const next = (from: number) =>
    timing.firstBeat + Math.ceil((from - timing.firstBeat) / unit - CLOSE) * unit;
  const at = next(position);
  if (at <= end - CLOSE) return Math.max(0, at - position);
  // The loop comes first: its start is a cue of its own when it is on a beat.
  return timing.loopEnd === undefined ? left : left + (next(timing.loopStart) - timing.loopStart);
}
