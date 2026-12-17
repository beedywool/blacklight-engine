import { filePosition, untilCue, type MusicCue, type TrackTiming } from './audio-beat';
import type { PlayOptions, SoundHandle } from './audio';
import { clamp } from './math';
import type { AssetKey } from './register';

/**
 * A second recording of a track, played in time with it and heard when the music gets more intense:
 * the drums of a fight, the brass of its last minute. Export every layer with the same length.
 */
export interface MusicLayer {
  /** Key or path of the file. */
  key: AssetKey;
  /** Intensity at which the layer starts to be heard. @defaultValue layers share 0 to 1 evenly */
  from?: number;
  /** Intensity at which it is at full volume. */
  to?: number;
  /** Full volume of the layer, or its volume for an intensity: `(i) => 1 - i` leaves as others come. */
  volume?: number | ((intensity: number) => number);
}

/** Options of `audio.music`. */
export interface MusicOptions extends Omit<PlayOptions, 'bus' | 'at'> {
  /** Tempo of this track in beats per minute: lets the next one start on its beat. */
  bpm?: number;
  /** Beats in a bar. @defaultValue `4` */
  beatsPerBar?: number;
  /** Time of the first beat in the file, in seconds. @defaultValue `0` */
  firstBeat?: number;
  /**
   * When the change happens, by the tempo of the track already playing: on its next `'beat'` or
   * `'bar'`, or at the `'end'` of its loop. @defaultValue `'now'`
   */
  on?: MusicCue;
  /** Start at the place the track before has reached: two versions of one song. */
  sync?: boolean;
  /** Recordings added by intensity; the track itself is always heard. */
  layers?: (AssetKey | MusicLayer)[];
  /** Intensity at the start, 0 to 1. @defaultValue the last one set */
  intensity?: number;
}

/** Music playing, from `audio.music`. */
export interface MusicHandle extends SoundHandle {
  /** Intensity the layers follow, 0 to 1. */
  readonly intensity: number;
  /** Changes the intensity over `fade` ms (1000 by default). */
  setIntensity(intensity: number, fade?: number): void;
}

/** One file of a track with the volume it has for an intensity. */
export interface TrackPart {
  buffer: AudioBuffer;
  level: (intensity: number) => number;
}

/** Volume of each layer for an intensity, the layers sharing 0 to 1 when they do not say. */
export function layerLevel(
  layer: MusicLayer,
  index: number,
  count: number,
): (intensity: number) => number {
  const { volume = 1 } = layer;
  if (typeof volume === 'function') return (i) => Math.max(0, volume(i));
  const from = layer.from ?? index / count;
  const to = Math.max(layer.to ?? (layer.from === undefined ? (index + 1) / count : 1), from);
  return (i) =>
    to === from ? (i >= from ? volume : 0) : clamp((i - from) / (to - from), 0, 1) * volume;
}

// Short enough to be heard as immediate, long enough not to click.
const CLICK = 0.005;

/** A track being played: its files start together and stay in time. */
export class MusicTrack implements MusicHandle {
  readonly ended: Promise<void>;
  readonly timing: TrackTiming;
  private readonly out: GainNode;
  private readonly sources: AudioBufferSourceNode[] = [];
  private readonly gains: GainNode[] = [];
  private readonly rate: number;
  private level: number;

  constructor(
    private readonly ctx: AudioContext,
    readonly key: string,
    private readonly parts: TrackPart[],
    options: MusicOptions,
    output: AudioNode,
    /** Context time at which it starts. */
    readonly startsAt: number,
    private readonly offset: number,
    public intensity: number,
  ) {
    const { duration } = parts[0]!.buffer;
    const loop = options.loop ?? true;
    const loopStart = options.loopStart ?? 0;
    this.timing = {
      bpm: options.bpm,
      beatsPerBar: options.beatsPerBar ?? 4,
      firstBeat: options.firstBeat ?? 0,
      loopStart,
      loopEnd: loop ? (options.loopEnd ?? duration) : undefined,
      duration,
    };
    this.rate = options.rate ?? 1;
    this.level = options.volume ?? 1;
    this.out = ctx.createGain();
    this.out.connect(output);
    for (const part of parts) {
      const source = ctx.createBufferSource();
      source.buffer = part.buffer;
      source.playbackRate.value = this.rate;
      source.loop = loop;
      source.loopStart = loopStart;
      // Set on every layer: a file a little longer than the others would drift at each loop.
      if (loop) source.loopEnd = this.timing.loopEnd!;
      const gain = ctx.createGain();
      gain.gain.value = part.level(intensity);
      source.connect(gain).connect(this.out);
      this.sources.push(source);
      this.gains.push(gain);
    }
    const { gain } = this.out;
    const fade = (options.fade ?? 0) / 1000;
    if (fade > 0) {
      gain.setValueAtTime(0, startsAt);
      gain.linearRampToValueAtTime(this.level, startsAt + fade);
    } else gain.value = this.level;
    for (const source of this.sources) source.start(startsAt, offset);
    this.ended = new Promise((resolve) => {
      this.sources[0]!.onended = () => {
        this.out.disconnect();
        resolve();
      };
    });
  }

  /** Context time of the next cue of this track. */
  cue(on: MusicCue): number {
    const now = this.ctx.currentTime;
    const elapsed = Math.max(0, now - this.startsAt) * this.rate;
    const position = filePosition(elapsed, this.timing, this.offset);
    const waits = Math.max(0, this.startsAt - now);
    return now + waits + untilCue(position, on, this.timing) / this.rate;
  }

  /** Position in the file at a context time. */
  positionAt(time: number): number {
    return filePosition(Math.max(0, time - this.startsAt) * this.rate, this.timing, this.offset);
  }

  setIntensity(intensity: number, fade = 1000): void {
    this.intensity = clamp(intensity, 0, 1);
    this.parts.forEach((part, i) => this.ramp(this.gains[i]!, part.level(this.intensity), fade));
  }

  setVolume(volume: number, fade = 0): void {
    this.level = volume;
    this.ramp(this.out, volume, fade);
  }

  setPosition(): void {
    // Music has no place in the scene.
  }

  stop(fade = 0): void {
    this.stopAt(this.ctx.currentTime, fade);
  }

  /** Fades out over `fade` ms from a context time. */
  stopAt(time: number, fade = 0): void {
    const { gain } = this.out;
    const now = this.ctx.currentTime;
    const start = Math.max(now, time);
    const end = start + Math.max(fade / 1000, CLICK);
    const value = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(value, now);
    gain.setValueAtTime(value, start);
    gain.linearRampToValueAtTime(0, end);
    for (const source of this.sources) source.stop(end + 0.01);
  }

  /** Takes back a {@link stopAt} that has not happened yet. */
  keepPlaying(): void {
    const now = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(now);
    this.ramp(this.out, this.level, 0);
    // A source cannot be told not to stop, only to stop later: a year.
    for (const source of this.sources) source.stop(now + 3.2e7);
  }

  private ramp(node: GainNode, value: number, fade: number): void {
    const now = this.ctx.currentTime;
    const { gain } = node;
    const from = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(from, now);
    gain.linearRampToValueAtTime(value, now + Math.max(fade, 10) / 1000);
  }
}
