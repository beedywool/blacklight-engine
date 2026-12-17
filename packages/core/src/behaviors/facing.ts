import { DMath } from '../dmath';

/** Facing names used for directional animations (`walk-upleft`). */
export type Facing =
  'right' | 'downright' | 'down' | 'downleft' | 'left' | 'upleft' | 'up' | 'upright';
const FACINGS: Facing[] = [
  'right',
  'downright',
  'down',
  'downleft',
  'left',
  'upleft',
  'up',
  'upright',
];

/**
 * Closest of the 8 facings for a direction, to pick a directional animation.
 *
 * @example
 * ```ts
 * import { facingOf } from '@blacklight/core';
 *
 * // In update(): `walk-upleft`, `walk-down`…
 * if (this.velocity.length > 0) this.play(`walk-${facingOf(this.velocity.x, this.velocity.y)}`);
 * ```
 */
export function facingOf(x: number, y: number): Facing {
  const index = Math.round(DMath.atan2(y, x) / (Math.PI / 4));
  return FACINGS[(index + 8) % 8]!;
}
