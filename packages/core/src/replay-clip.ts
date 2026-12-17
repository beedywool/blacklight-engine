import type { Game } from './game';

/** Options of {@link recordClips}. */
export interface ClipOptions {
  /** Seconds a clip holds at least; it may hold up to twice as much. @defaultValue `15` */
  seconds?: number;
  /** Frames per second. @defaultValue `30` */
  fps?: number;
  /** Video bits per second. @defaultValue `5_000_000` */
  bitrate?: number;
  /** Record the sound of the game. @defaultValue `true` */
  audio?: boolean;
}

/** A finished clip. */
export interface Clip {
  /** The video file. */
  blob: Blob;
  /** `'mp4'` or `'webm'`, whichever this platform writes. */
  extension: 'mp4' | 'webm';
  /** Length in seconds. */
  duration: number;
}

/** Keeps the last seconds of the game as video, see {@link recordClips}. */
export interface ClipRecorder {
  /**
   * The last seconds as a video; recording goes on. `undefined` in the first moments, when nothing
   * was filmed yet.
   */
  take(): Promise<Clip | undefined>;
  /** Stops filming and forgets everything. */
  stop(): void;
}

const FORMATS = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4',
];

function format(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement === 'undefined')
    return undefined;
  if (!('captureStream' in HTMLCanvasElement.prototype)) return undefined;
  return FORMATS.find((type) => MediaRecorder.isTypeSupported(type));
}

/**
 * Whether this platform can film the game. Hide the option when it cannot.
 *
 * @example
 * ```ts
 * const showClipButton = clipSupported();
 * ```
 */
export function clipSupported(): boolean {
  return format() !== undefined;
}

interface Take {
  recorder: MediaRecorder;
  parts: Blob[];
  started: number;
}

/**
 * Films the game all the time and keeps only the last seconds, in memory. Nothing is written or
 * sent: call `take()` when the player asks for a clip, then {@link saveFile}. Encoding video costs
 * time on weak devices, so make it an option of the player.
 *
 * The picture is the canvas of the game; UI screens are HTML above it and are not in the video.
 *
 * @example
 * ```ts
 * const clips = recordClips(game, { seconds: 20 });
 * // when the player chooses "Save clip":
 * const clip = await clips.take();
 * if (clip) await saveFile(clip.blob, `clip.${clip.extension}`);
 * ```
 * @throws Error when the platform cannot film: test {@link clipSupported} first.
 */
export function recordClips(game: Game, options: ClipOptions = {}): ClipRecorder {
  const type = format();
  if (!type)
    throw new Error(
      'This platform cannot film the game (no MediaRecorder or canvas.captureStream): test clipSupported() and hide the option.',
    );
  const length = (options.seconds ?? 15) * 1000;
  if (!(length > 0)) throw new RangeError('recordClips: `seconds` must be above 0.');
  const stream = game.app.canvas.captureStream(options.fps ?? 30);
  const sound = options.audio === false ? undefined : game.audio.capture();
  for (const track of sound?.stream.getAudioTracks() ?? []) stream.addTrack(track);

  // A video cannot lose its beginning, so two takes overlap: the older one always holds enough.
  let takes: Take[] = [];
  let stopped = false;
  const begin = () => {
    const recorder = new MediaRecorder(stream, {
      mimeType: type,
      videoBitsPerSecond: options.bitrate ?? 5_000_000,
    });
    const take: Take = { recorder, parts: [], started: performance.now() };
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) take.parts.push(event.data);
    });
    recorder.start();
    takes.push(take);
    return take;
  };
  const end = (take: Take) =>
    new Promise<void>((resolve) => {
      if (take.recorder.state === 'inactive') return resolve();
      take.recorder.addEventListener('stop', () => resolve(), { once: true });
      take.recorder.stop();
    });
  const turn = () => {
    begin();
    while (takes.length > 2) void end(takes.shift()!);
  };
  turn();
  const timer = setInterval(turn, length);

  return {
    async take() {
      const oldest = takes[0];
      if (stopped || !oldest) return undefined;
      const duration = (performance.now() - oldest.started) / 1000;
      takes = takes.filter((take) => take !== oldest);
      if (takes.length === 0) begin();
      await end(oldest);
      if (oldest.parts.length === 0) return undefined;
      const blob = new Blob(oldest.parts, { type: type.split(';')[0]! });
      return { blob, extension: blob.type.endsWith('mp4') ? 'mp4' : 'webm', duration };
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      for (const take of takes) void end(take).then(() => (take.parts.length = 0));
      takes = [];
      sound?.stop();
      for (const track of stream.getTracks()) track.stop();
    },
  };
}

/**
 * Gives a file to the player, who chooses what to do with it: the share sheet on a phone, a download
 * or a save dialog elsewhere. Call it from a button press.
 *
 * @example
 * ```ts
 * await saveFile(new Blob([JSON.stringify(replay)], { type: 'application/json' }), 'match.json');
 * ```
 */
export async function saveFile(blob: Blob, name: string): Promise<void> {
  const file = new File([blob], name, { type: blob.type });
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      // The player closed the share sheet.
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
