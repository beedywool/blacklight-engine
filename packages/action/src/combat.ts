// @blacklight-deterministic
import {
  collide,
  shapeBounds,
  type GameObject,
  type Rect,
  type Scene,
  type WorldShape,
} from '@blacklight/core';
import type { HitEffect } from './data';
import type { Fighter } from './fighter';
import type { Projectile } from './projectile';

/** A hit that landed, given to `onHit`, `onHurt` and the scene's `hit` event. */
export interface Hit {
  /** Who it comes from; `undefined` for a trap, or when its shooter is gone. */
  attacker: GameObject | undefined;
  /** What touched the target: the attacker itself, or its projectile. */
  by: GameObject | undefined;
  /** Who took it. */
  target: GameObject;
  /** Name of the attack, `undefined` for a touch, a trap or a projectile shot without one. */
  attack: string | undefined;
  /** Health taken. */
  damage: number;
  /** Direction of the hit, in radians. */
  angle: number;
  /** Where it landed, in scene pixels. */
  x: number;
  /** Where it landed, in scene pixels. */
  y: number;
}

/** A hit found this step, applied once every one of them is known. */
export interface PendingHit {
  target: Fighter;
  effect: HitEffect;
  hit: Hit;
  source: Fighter | undefined;
}

/** Where a fighter can be hit this step. */
export interface Target {
  fighter: Fighter;
  shapes: WorldShape[];
  bounds: Rect[];
}

/**
 * The fights of one scene: it finds the hits after every object has moved, so two fighters who
 * strike on the same step both hit. Get it with {@link combat}, to set how strong impacts feel.
 *
 * @example
 * ```ts
 * import { combat } from '@blacklight/action';
 *
 * // An online match: every machine uses the value the host chose.
 * combat(this).hitStop = match.rules.hitStop;
 * ```
 */
export class Combat {
  /** @internal */
  readonly fighters = new Set<Fighter>();
  /** @internal */
  readonly projectiles = new Set<Projectile>();
  private hitStopScale: number | undefined;
  private shakeScale: number | undefined;
  /** Shakes already shown online: a rollback plays the same hits again. */
  private readonly felt = new Set<string>();

  /** @internal Use {@link combat}. */
  constructor(
    /** The scene of these fights. */
    readonly scene: Scene<never>,
  ) {
    scene.afterObjects.add(() => this.settle());
  }

  /**
   * Factor on every hit stop, 0 to turn it off. Follows the player's `a11y.hitStop` setting (0 to
   * 1) until it is set here. In a scene played online it is 1, as a pause changes who hits first:
   * set the same value on every machine to change it.
   */
  get hitStop(): number {
    return this.hitStopScale ?? (this.scene.synced ? 1 : this.setting('a11y.hitStop'));
  }
  set hitStop(value: number) {
    this.hitStopScale = Math.max(0, value);
  }

  /**
   * Factor on every camera shake, 0 to turn it off. Follows the player's `a11y.screenShake` setting
   * (0 to 1) until it is set here, and is 0 for a player who asks for reduced motion.
   */
  get shake(): number {
    if (this.shakeScale !== undefined) return this.shakeScale;
    const reduced = this.scene.game.settings?.get<string>('a11y.reducedMotion') ?? 'system';
    if (reduced === 'on') return 0;
    if (reduced !== 'off' && systemReducesMotion()) return 0;
    return this.setting('a11y.screenShake');
  }
  set shake(value: number) {
    this.shakeScale = Math.max(0, value);
  }

  private setting(key: string): number {
    const value = this.scene.game.settings?.get<unknown>(key);
    if (typeof value === 'boolean') return value ? 1 : 0;
    return typeof value === 'number' && value >= 0 ? value : 1;
  }

  /** Shakes the cameras of the scene as much as the player accepts. */
  shakeCamera(intensity: number, duration = 200): void {
    const strength = intensity * this.shake;
    if (strength > 0) for (const camera of this.scene.cameras) camera.shake(strength, duration);
  }

  /** Every fighter who can still fight, in spawn order. */
  get active(): GameObject[] {
    return this.sorted(this.fighters)
      .filter((f) => !f.defeated && f.object.alive)
      .map((f) => f.object);
  }

  /** @internal Spawn order: the order of the sets changes when a snapshot brings objects back. */
  sorted<B extends { object: GameObject }>(set: Iterable<B>): B[] {
    return [...set].sort((a, b) => a.object.id - b.object.id);
  }

  /** @internal Shakes for a hit, once. */
  feel(pending: PendingHit): void {
    const { shake } = pending.effect;
    if (!shake) return;
    if (this.scene.synced) {
      const key = `${this.scene.steps}:${pending.hit.by?.id}:${pending.target.object.id}`;
      if (this.felt.has(key)) return;
      this.felt.add(key);
      if (this.felt.size > 64) this.felt.delete(this.felt.values().next().value!);
    }
    if (typeof shake === 'number') this.shakeCamera(shake);
    else this.shakeCamera(shake.intensity, shake.duration);
  }

  /** @internal Those `team` can hit, with their hurtboxes. */
  targets(): Target[] {
    const targets: Target[] = [];
    for (const fighter of this.sorted(this.fighters)) {
      if (!fighter.vulnerable) continue;
      const shapes = fighter.hurtShapes();
      if (shapes.length > 0) targets.push({ fighter, shapes, bounds: shapes.map(shapeBounds) });
    }
    return targets;
  }

  private settle(): void {
    const fighters = this.sorted(this.fighters);
    for (const fighter of fighters) fighter.advance();
    const flying = this.sorted(this.projectiles).filter((p) => p.active && p.object.alive);
    const strikes = fighters.flatMap((f) => f.strikes());
    if (strikes.length === 0 && flying.length === 0) return;
    const targets = this.targets();
    const pending: PendingHit[] = [];
    for (const strike of strikes) {
      const bounds = shapeBounds(strike.shape);
      for (const target of targets) {
        if (!strike.source.canHit(target.fighter) || strike.hasHit(target.fighter)) continue;
        if (!touches(strike.shape, bounds, target)) continue;
        pending.push(strike.land(target.fighter));
      }
    }
    for (const projectile of flying) pending.push(...projectile.hits(targets));
    for (const one of pending) this.apply(one);
    for (const projectile of flying) projectile.finish();
  }

  /** @internal */
  apply(pending: PendingHit): boolean {
    if (!pending.target.take(pending)) return false;
    pending.source?.landed(pending.hit);
    this.feel(pending);
    this.scene.events.emit('hit', pending.hit);
    pending.target.settleDefeat(pending.hit);
    return true;
  }
}

/** Whether a shape touches one of a target's hurtboxes. */
export function touches(shape: WorldShape, bounds: Rect, target: Target): boolean {
  return target.shapes.some((hurt, i) => {
    const b = target.bounds[i]!;
    return (
      bounds.x <= b.x + b.width &&
      b.x <= bounds.x + bounds.width &&
      bounds.y <= b.y + b.height &&
      b.y <= bounds.y + bounds.height &&
      collide(shape, hurt) !== undefined
    );
  });
}

function systemReducesMotion(): boolean {
  return (
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

const SCENES = new WeakMap<Scene<never>, Combat>();

/**
 * The fights of a scene, created on first use.
 *
 * @example
 * ```ts
 * import { combat } from '@blacklight/action';
 *
 * create() {
 *   combat(this).shakeCamera(6, 300); // as much as the player's settings allow
 * }
 * ```
 */
export function combat(scene: Scene<never>): Combat {
  let found = SCENES.get(scene);
  if (!found) SCENES.set(scene, (found = new Combat(scene)));
  return found;
}
