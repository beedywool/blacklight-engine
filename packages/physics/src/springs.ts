// @blacklight-deterministic
import { DMath } from '@blacklight/core';

/** How a row of springs moves. */
export interface SpringSettings {
  /** Pull back to the calm height, in 1/s²: higher is a faster, tighter bob. */
  stiffness: number;
  /** Loss of speed per second: higher calms down sooner. */
  damping: number;
  /** Speed of the waves along the row, in px/s. */
  spread: number;
}

const MAX_SUBSTEPS = 8;

/**
 * A row of vertical springs, each pulled by its neighbors: the moving line of a water surface.
 * Offsets are in pixels, positive down like `y`.
 */
export class SpringRow {
  /** Offset of each spring from the calm height. */
  readonly offsets: Float64Array;
  /** Vertical speed of each spring in px/s. */
  readonly speeds: Float64Array;
  private readonly forces: Float64Array;

  constructor(
    readonly count: number,
    readonly spacing: number,
  ) {
    this.offsets = new Float64Array(count);
    this.speeds = new Float64Array(count);
    this.forces = new Float64Array(count);
  }

  /** Advances the row. Waves bounce off both ends. */
  step(dt: number, settings: SpringSettings): void {
    let tension = (settings.spread * settings.spread) / (this.spacing * this.spacing);
    // Explicit integration holds while h²(4·tension + stiffness) < 4; stay under 2.25.
    const rate = DMath.sqrt(4 * tension + settings.stiffness);
    const substeps = DMath.min(MAX_SUBSTEPS, DMath.max(1, DMath.ceil((dt * rate) / 1.5)));
    const h = dt / substeps;
    tension = DMath.min(tension, DMath.max(0, (2.25 / (h * h) - settings.stiffness) / 4));
    const stiffness = DMath.min(settings.stiffness, 2.25 / (h * h));
    const keep = 1 / (1 + settings.damping * h);
    const { offsets, speeds, forces, count } = this;
    for (let pass = 0; pass < substeps; pass++) {
      for (let i = 0; i < count; i++) {
        const here = offsets[i]!;
        const left = i > 0 ? offsets[i - 1]! : here;
        const right = i < count - 1 ? offsets[i + 1]! : here;
        forces[i] = tension * (left + right - 2 * here) - stiffness * here;
      }
      for (let i = 0; i < count; i++) {
        speeds[i] = (speeds[i]! + forces[i]! * h) * keep;
        offsets[i] = offsets[i]! + speeds[i]! * h;
      }
    }
  }

  /** Adds `speed` around `x`, fading to nothing `reach` pixels away. */
  push(x: number, reach: number, speed: number): void {
    const span = DMath.max(reach, this.spacing);
    const first = DMath.max(0, DMath.ceil((x - span) / this.spacing));
    const last = DMath.min(this.count - 1, DMath.floor((x + span) / this.spacing));
    for (let i = first; i <= last; i++) {
      const t = (i * this.spacing - x) / span;
      const weight = 1 - t * t;
      this.speeds[i] = this.speeds[i]! + speed * weight * weight;
    }
  }

  /** Offset at `x`, between the two nearest springs. */
  offsetAt(x: number): number {
    const at = DMath.min(this.count - 1, DMath.max(0, x / this.spacing));
    const i = DMath.min(this.count - 2, DMath.floor(at));
    const a = this.offsets[i]!;
    return a + (this.offsets[i + 1]! - a) * (at - i);
  }

  /** Kinetic plus potential energy, for the same settings as `step`. */
  energy(settings: SpringSettings): number {
    const tension = (settings.spread * settings.spread) / (this.spacing * this.spacing);
    let sum = 0;
    for (let i = 0; i < this.count; i++) {
      const o = this.offsets[i]!;
      const s = this.speeds[i]!;
      const d = i < this.count - 1 ? this.offsets[i + 1]! - o : 0;
      sum += s * s + settings.stiffness * o * o + tension * d * d;
    }
    return sum / 2;
  }
}
