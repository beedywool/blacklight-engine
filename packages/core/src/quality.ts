// OPT-10: draws less when the device cannot keep up. Display only: the simulation never reads it.

/** What one level of {@link Quality} draws, from 0 (everything) to 3. */
export interface QualityLevel {
  /** Pixels drawn per screen pixel along each side; `0.7` draws half the pixels. */
  resolution: number;
  /** How many steps down the lights go (`high` → `medium` → `low`). */
  lights: number;
  /** Part of the particles that are drawn. */
  particles: number;
}

/**
 * What each level of `game.quality` draws. Level 0 is the game as it was made.
 *
 * @example
 * ```ts
 * import { QUALITY_LEVELS } from '@blacklight/core';
 *
 * QUALITY_LEVELS[2].particles; // 0.4
 * ```
 */
export const QUALITY_LEVELS: readonly [
  Readonly<QualityLevel>,
  Readonly<QualityLevel>,
  Readonly<QualityLevel>,
  Readonly<QualityLevel>,
] = [
  { resolution: 1, lights: 0, particles: 1 },
  { resolution: 0.85, lights: 1, particles: 0.7 },
  { resolution: 0.7, lights: 2, particles: 0.4 },
  { resolution: 0.55, lights: 2, particles: 0.2 },
];

/** Frames are averaged over this long. */
const WINDOW_MS = 1000;
/** A frame this much longer than it should be is slow: under 52 fps when 60 are expected. */
const SLOW = 1.15;
/** Longer frames are stalls (a tab in the background, a scene that loads), not a slow device. */
const STALL_MS = 250;
/** Good frames for this long before drawing more again. */
const RAISE_MS = 10_000;
/** The wait doubles each time drawing more turned out to be too much, up to this. */
const RAISE_MAX_MS = 160_000;
/** Drawing less did not help: the logic is what takes long. Time before another try. */
const GIVE_UP_MS = 60_000;
/** Drawing less helped when frames got this much shorter. */
const HELPED = 0.9;

/**
 * How much of the picture is drawn, as `game.quality`. With `auto`, the level goes down when the
 * frame rate drops and up again, one level at a time, after ten good seconds. Only the display
 * changes: the resolution, the lights (`@blacklight/lights`) and how many particles are drawn. The
 * logic, snapshots and online matches never depend on it. The resolution of pixel art games stays.
 *
 * Off by default. Turn it on with `quality: 'auto'` in `game.config.ts`, or from a settings menu.
 *
 * @example
 * ```ts
 * game.quality.auto = game.settings.get('autoQuality', true);
 * // Something of your own that costs a lot to draw:
 * mist.visible = game.quality.level < 2;
 * ```
 */
export class Quality {
  private current = 0;
  private adapting = false;
  private elapsed = 0;
  private frames = 0;
  private good = 0;
  private pause = 0;
  private raiseAfter = RAISE_MS;
  /** Time since the level last went up, to tell that it was too much. */
  private sinceRaise = Infinity;
  /** Average frame at level 0 before drawing less. */
  private before = 0;

  /** @internal `frameMs`: how long a frame should take. */
  constructor(
    private readonly changed: () => void = () => {},
    private readonly frameMs = 1000 / 60,
  ) {}

  /** Follows the frame rate. Turning it off goes back to level 0. */
  get auto(): boolean {
    return this.adapting;
  }
  set auto(value: boolean) {
    if (value === this.adapting) return;
    this.adapting = value;
    this.forget();
    this.pause = 0;
    this.raiseAfter = RAISE_MS;
    this.sinceRaise = Infinity;
    if (!value) this.apply(0);
  }

  /** Level in use, 0 (everything) to 3. Setting it turns `auto` off. */
  get level(): number {
    return this.current;
  }
  set level(value: number) {
    this.adapting = false;
    this.apply(Math.min(QUALITY_LEVELS.length - 1, Math.max(0, Math.round(value) || 0)));
  }

  /** What the level in use draws. */
  get drawn(): Readonly<QualityLevel> {
    return QUALITY_LEVELS[this.current]!;
  }

  private apply(level: number): void {
    if (level === this.current) return;
    this.current = level;
    this.changed();
  }

  private forget(): void {
    this.elapsed = this.frames = this.good = 0;
  }

  /** @internal A frame was displayed `ms` after the one before. */
  frame(ms: number): void {
    if (!this.adapting) return;
    if (ms > STALL_MS) {
      this.elapsed = this.frames = 0;
      return;
    }
    this.elapsed += ms;
    this.frames++;
    if (this.elapsed < WINDOW_MS) return;
    const { elapsed } = this;
    const average = elapsed / this.frames;
    this.elapsed = this.frames = 0;
    this.sinceRaise += elapsed;
    if (this.pause > 0) {
      this.pause -= elapsed;
      return;
    }
    if (average > this.frameMs * SLOW) this.slow(average);
    else this.fast(elapsed);
  }

  private slow(average: number): void {
    this.good = 0;
    if (this.sinceRaise <= RAISE_MS / 2)
      this.raiseAfter = Math.min(RAISE_MAX_MS, this.raiseAfter * 2);
    this.sinceRaise = Infinity;
    if (this.current === 0) this.before = average;
    if (this.current < QUALITY_LEVELS.length - 1) this.apply(this.current + 1);
    else if (average > this.before * HELPED) {
      this.pause = GIVE_UP_MS;
      this.apply(0);
    }
  }

  private fast(elapsed: number): void {
    this.good += elapsed;
    if (this.current === 0 || this.good < this.raiseAfter) return;
    this.good = 0;
    this.sinceRaise = 0;
    this.apply(this.current - 1);
  }
}
