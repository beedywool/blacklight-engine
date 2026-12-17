// @blacklight-deterministic

/** One projectile of a pattern. */
export interface PatternShot {
  /** Degrees added to the direction of the shot. @defaultValue `0` */
  angle?: number;
  /** Time before it leaves, in ms. @defaultValue `0` */
  delay?: number;
  /** Factor on its speed. @defaultValue `1` */
  speed?: number;
}

/** Projectiles shot together: an array, so a game can write its own. */
export type Pattern = readonly PatternShot[];

const times = (count: number): number[] => Array.from({ length: Math.max(0, count) }, (_, i) => i);

/**
 * Ready-made patterns for `shoot`. Combine them with `patterns.mix`.
 *
 * @example
 * ```ts
 * import { patterns, shoot } from '@blacklight/action';
 *
 * // Three rings of 12 bullets, one every 300 ms, each turned a little.
 * const flower = patterns.repeat(patterns.ring({ count: 12 }), { times: 3, every: 300, turn: 10 });
 * shoot(this.scene, Petal, { from: this, team: 'enemies', pattern: flower });
 * ```
 */
export const patterns = {
  /** `count` projectiles spread evenly over `spread` degrees around the direction of the shot. */
  fan: ({ count, spread }: { count: number; spread: number }): Pattern =>
    times(count).map((i) => ({ angle: count > 1 ? (i / (count - 1) - 0.5) * spread : 0 })),
  /** `count` projectiles all around. */
  ring: ({ count }: { count: number }): Pattern =>
    times(count).map((i) => ({ angle: (i * 360) / count })),
  /** `count` projectiles one after the other, every `every` ms. */
  burst: ({ count, every }: { count: number; every: number }): Pattern =>
    times(count).map((i) => ({ delay: i * every })),
  /** `count` projectiles, one every `every` ms, each turned by `turn` degrees more. */
  spiral: ({ count, every, turn }: { count: number; every: number; turn: number }): Pattern =>
    times(count).map((i) => ({ delay: i * every, angle: i * turn })),
  /** A pattern `times` times, every `every` ms, each turned by `turn` degrees more. */
  repeat: (
    pattern: Pattern,
    { times: count, every, turn = 0 }: { times: number; every: number; turn?: number },
  ): Pattern =>
    times(count).flatMap((i) =>
      pattern.map((shot) => ({
        ...shot,
        delay: (shot.delay ?? 0) + i * every,
        angle: (shot.angle ?? 0) + i * turn,
      })),
    ),
  /** Several patterns at once. */
  mix: (...all: Pattern[]): Pattern => all.flat(),
};
