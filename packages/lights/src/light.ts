import { DMath, GameObject } from '@blacklight/core';

/** Uneven brightness of a light: a candle, a broken neon tube. */
export interface FlickerOptions {
  /** How much brightness is lost at most, 0 to 1. */
  amount: number;
  /** Changes per second. @defaultValue `8` */
  speed?: number;
}

/** Repeatable noise: the same inputs give the same number between 0 and 1 everywhere. */
function noise(seed: number, index: number): number {
  let h = Math.imul(seed + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(index + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/**
 * Brightness factor of a flickering light after `seconds` of scene time. It depends only on its
 * arguments, so it needs no saved state: a restored snapshot, a replay and every player of an
 * online game see the same flame.
 */
export function flickerLevel(flicker: number | FlickerOptions, seed: number, seconds: number) {
  const { amount, speed = 8 } = typeof flicker === 'number' ? { amount: flicker } : flicker;
  if (!(amount > 0)) return 1;
  const at = seconds * speed;
  const index = Math.floor(at);
  const t = at - index;
  const smooth = t * t * (3 - 2 * t);
  const from = noise(seed, index);
  return 1 - Math.min(1, amount) * (from + (noise(seed, index + 1) - from) * smooth);
}

/**
 * Base class of the lights. A light is a game object without an image: spawn it in a layer or as a
 * child of another object to make it follow, move it, tween its `intensity`, hide it with `visible`
 * to turn it off. `alpha` dims it like it fades a sprite. It is saved in snapshots with its
 * settings.
 *
 * @example
 * ```ts
 * // Every light of the scene goes out in half a second.
 * for (const light of this.findAll(Light)) light.tween({ intensity: 0 }, { duration: 500 });
 * ```
 */
export abstract class Light extends GameObject {
  /** Color of the light. */
  color = 0xffffff;
  /** Strength: 1 shows images in their own colors at the center, more widens the bright part. */
  intensity = 1;
  /** Uneven brightness: the share of light lost at most (`0.3`), or with a speed. */
  flicker: number | FlickerOptions = 0;

  /** Strength now: intensity, opacity and flicker. */
  get level(): number {
    const seconds = this.scene ? this.scene.steps * this.scene.game.time.dt : 0;
    return Math.max(0, this.intensity) * this.alpha * flickerLevel(this.flicker, this.id, seconds);
  }
}

/**
 * Light that shines in every direction: a torch, a lamp, an explosion.
 *
 * @example
 * ```ts
 * import { PointLight } from '@blacklight/lights';
 *
 * // In a scene: a lamp on the wall, and a lantern that follows the player.
 * this.spawn(PointLight, { x: 320, y: 90, radius: 220, color: 0xffb060, flicker: 0.25 });
 * this.spawn(PointLight, { parent: this.player, radius: 160 });
 * ```
 */
export class PointLight extends Light {
  /** Reach in scene pixels; nothing is lit further away. */
  radius = 200;
  /**
   * How light fades towards the edge: 1 stays bright for longer, 4 is a small bright core. Any
   * number above 0.
   */
  falloff = 2;
  /** Size of the light source, as a share of the radius: larger makes softer shadows. Smooth look only. */
  softness = 0.06;
  /** Height above the surface in pixels, for normal maps: low lights show more relief. */
  heightAbove = 40;
  /** Whether this light makes shadows. Lights without shadows cost less. */
  shadows = true;
  /** Kept before lights of lower priority when the view has more lights than the device draws. */
  priority = 0;

  /** Light at a distance from the center, 0 to 1, without shadows. */
  attenuation(distance: number): number {
    const d = distance / this.radius;
    if (!(d < 1)) return 0;
    return DMath.pow(1 - d * d, Math.max(0.01, this.falloff));
  }
}

/**
 * Light in a cone: a flashlight, a street lamp, a guard's field of view. It points to the right and
 * turns with `rotation`, its own or its parent's.
 *
 * @example
 * ```ts
 * import { SpotLight } from '@blacklight/lights';
 *
 * this.spawn(SpotLight, { x: 400, y: 0, rotation: Math.PI / 2, cone: 50, radius: 360 });
 * ```
 */
export class SpotLight extends PointLight {
  /** Width of the cone in degrees, up to 360. */
  cone = 60;
  /** Share of the cone over which its sides fade, 0 (sharp) to 1. */
  coneFade = 0.3;

  /** @internal Cosines of the half angle where the cone ends and where its sides start to fade. */
  get cosines(): { outer: number; inner: number } {
    const half = (Math.min(360, Math.max(0, this.cone)) * DMath.PI) / 360;
    return {
      outer: DMath.cos(half),
      inner: DMath.cos(half * (1 - Math.min(1, Math.max(0, this.coneFade)))),
    };
  }
}

/**
 * Light that reaches everything, shadows included. Several add up. Without any, the scene uses
 * `ambient` of its {@link LightingOptions}.
 *
 * @example
 * ```ts
 * import { AmbientLight } from '@blacklight/lights';
 *
 * const moon = this.spawn(AmbientLight, { color: 0x405080, intensity: 0.6 });
 * moon.tween({ intensity: 1 }, { duration: 2000 });
 * ```
 */
export class AmbientLight extends Light {}
