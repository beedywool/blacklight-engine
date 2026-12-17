// @blacklight-deterministic
import {
  Behavior,
  DMath,
  angleDelta,
  shapeBounds,
  type GameObject,
  type Point,
} from '@blacklight/core';
import { combat, touches, type Hit, type PendingHit, type Target } from './combat';
import type { HitEffect } from './data';
import type { Fighter } from './fighter';
import { countdown, moved, reached } from './shapes';

/** How a projectile flies. */
export type Motion =
  | {
      /** Straight ahead. */
      type: 'straight';
      /** Speed gained per second, in px/s². @defaultValue `0` */
      acceleration?: number;
    }
  | {
      /** Turns towards its target. */
      type: 'homing';
      /** Degrees it turns per second. @defaultValue `180` */
      turn?: number;
      /** Distance it finds a target in, in px. @defaultValue `600` */
      range?: number;
      /** Time it follows, in ms, before it goes straight. @defaultValue its whole life */
      time?: number;
    }
  | {
      /** Falls like an arrow or a thrown stone, in a side view. */
      type: 'arc';
      /** Downward acceleration in px/s². @defaultValue `900` */
      gravity?: number;
    }
  | {
      /** Thrown over everything and lands on a point, in a top view: a bomb. Needs a target. */
      type: 'lob';
      /** Height of the flight, in px. @defaultValue `80` */
      height?: number;
    };

/** Why a projectile ended. */
export type ProjectileEnd = 'hit' | 'wall' | 'land' | 'time' | 'outside';

/** Options of {@link projectile}. */
export interface ProjectileOptions extends HitEffect {
  /** px/s. */
  speed: number;
  /** How it flies. @defaultValue straight ahead */
  motion?: Motion;
  /** Longest flight in ms. @defaultValue `4000` */
  life?: number;
  /** Targets it goes through before it ends. @defaultValue `0` */
  pierce?: number;
  /** Times it bounces off walls before one ends it. @defaultValue `0` */
  bounces?: number;
  /** Solid objects and tiles stop it. @defaultValue `true` */
  walls?: boolean;
  /** Hurts everyone this close when it ends, in px, instead of what it touched. */
  blast?: number;
  /** Turns the object along its flight. @defaultValue `true` */
  rotate?: boolean;
  /** Most projectiles of this class in the air. @defaultValue `128` */
  max?: number;
  /** It leaves: set a color, a size, start particles. */
  onLaunch?: (object: GameObject) => void;
  /** It hit someone. */
  onHit?: (hit: Hit) => void;
  /** It ended and goes back to rest: spawn an explosion where it is. */
  onEnd?: (object: GameObject, reason: ProjectileEnd) => void;
}

/** @internal What `shoot` gives a projectile. */
export interface Launch {
  x: number;
  y: number;
  angle: number;
  delay: number;
  speed: number;
  owner?: GameObject;
  target?: GameObject;
  team?: string;
  offset?: Point;
  attack?: string;
}

/** Distance out of the scene where a projectile ends. */
const OUTSIDE = 100;

/**
 * Flight of a projectile. Objects with it are shot with `shoot` or `fighter.shoot`, rest invisible
 * in the scene when they end, and are used again.
 *
 * @example
 * ```ts
 * import { Projectile } from '@blacklight/action';
 *
 * // A parry: send the arrow back.
 * const arrow = other.behavior(Projectile);
 * if (arrow?.active) arrow.deflect(this, arrow.angle + Math.PI);
 * ```
 */
export class Projectile extends Behavior<ProjectileOptions> {
  readonly name = 'projectile';
  override readonly ownsMovement = true;
  /** In the air, or about to leave; at rest otherwise. */
  active = false;
  /** Direction of flight in radians. */
  angle = 0;
  /** Speed now, in px/s. */
  speed = 0;
  /** Team it fights for, `null` for none. */
  team: string | null = null;
  /** Id of the object that shot it. */
  owner: number | null = null;
  private wait = 0;
  private age = 0;
  private fall = 0;
  private target: number | null = null;
  private attack: string | null = null;
  private offset: Point = { x: 0, y: 0 };
  private from: Point = { x: 0, y: 0 };
  private to: Point | null = null;
  private struck: number[] = [];
  private bounced = 0;
  private ending: ProjectileEnd | null = null;

  override attach(object: GameObject): void {
    super.attach(object);
    combat(object.scene).projectiles.add(this);
    this.rest();
  }

  override detach(object: GameObject): void {
    combat(object.scene).projectiles.delete(this);
  }

  private rest(): void {
    this.active = false;
    this.ending = null;
    this.object.visible = false;
    this.object.hitbox = 'none';
    this.object.elevation = 0;
    this.object.velocity.set(0, 0);
  }

  /** @internal */
  launch(launch: Launch): void {
    const { object } = this;
    this.rest();
    this.active = true;
    this.angle = launch.angle;
    this.speed = this.options.speed * launch.speed;
    this.team = launch.team ?? null;
    this.owner = launch.owner?.id ?? null;
    this.target = launch.target?.id ?? null;
    this.attack = launch.attack ?? null;
    this.offset = { x: launch.offset?.x ?? 0, y: launch.offset?.y ?? 0 };
    this.age = this.fall = this.bounced = 0;
    this.struck = [];
    this.wait = launch.delay;
    object.teleport(launch.x, launch.y);
    if (this.wait <= 0) this.leave();
  }

  private leave(): void {
    const { object } = this;
    if (this.owner !== null) {
      const owner = object.scene.byId(this.owner);
      // Who should have shot is gone.
      if (!owner) return this.rest();
      object.teleport(owner.x, owner.y);
    }
    const cos = DMath.cos(this.angle);
    const sin = DMath.sin(this.angle);
    const { x, y } = this.offset;
    object.teleport(object.x + x * cos - y * sin, object.y + x * sin + y * cos);
    object.visible = true;
    object.hitbox = (object.constructor as typeof GameObject).hitbox;
    if (this.options.rotate !== false) object.rotation = this.angle;
    if (this.options.motion?.type === 'lob') {
      const target = this.target === null ? undefined : object.scene.byId(this.target);
      const reach = this.speed * 0.6;
      this.from = { x: object.x, y: object.y };
      this.to = target
        ? { x: target.x, y: target.y }
        : { x: object.x + cos * reach, y: object.y + sin * reach };
    }
    if (this.options.motion?.type === 'arc') {
      this.fall = sin * this.speed;
      this.speed = cos * this.speed;
    }
    this.options.onLaunch?.(object);
  }

  /** Sends it another way, for someone else: a parry, a mirror. */
  deflect(by: GameObject, angle: number, team?: string): void {
    this.owner = by.id;
    this.angle = angle;
    if (team !== undefined) this.team = team;
    this.target = null;
    this.struck = [];
    if (this.options.motion?.type === 'arc') {
      const speed = DMath.hypot(this.speed, this.fall);
      this.speed = DMath.cos(angle) * speed;
      this.fall = DMath.sin(angle) * speed;
    }
  }

  override update(object: GameObject, dt: number): void {
    if (!this.active) return;
    const ms = dt * 1000;
    if (this.wait > 0) {
      this.wait = countdown(this.wait, ms);
      if (this.wait === 0) this.leave();
      return;
    }
    this.age += ms;
    const { motion = { type: 'straight' as const }, life = 4000, rotate } = this.options;
    if (motion.type === 'lob') return this.lob(object, motion.height ?? 80);
    let vx: number;
    let vy: number;
    if (motion.type === 'arc') {
      this.fall += (motion.gravity ?? 900) * dt;
      vx = this.speed;
      vy = this.fall;
      this.angle = DMath.atan2(vy, vx);
    } else {
      if (motion.type === 'straight') this.speed += (motion.acceleration ?? 0) * dt;
      else if (motion.time === undefined || this.age <= motion.time)
        this.follow(object, motion.turn ?? 180, motion.range ?? 600, dt);
      vx = DMath.cos(this.angle) * this.speed;
      vy = DMath.sin(this.angle) * this.speed;
    }
    if (rotate !== false) object.rotation = this.angle;
    object.velocity.set(vx, vy);
    this.fly(object, vx * dt, vy * dt);
    const b = object.scene.bounds;
    if (
      object.x < b.x - OUTSIDE ||
      object.x > b.x + b.width + OUTSIDE ||
      object.y < b.y - OUTSIDE ||
      object.y > b.y + b.height + OUTSIDE
    )
      this.ending ??= 'outside';
    else if (reached(this.age, life)) this.ending ??= 'time';
  }

  private lob(object: GameObject, height: number): void {
    const { from } = this;
    const to = this.to!;
    const time = (DMath.hypot(to.x - from.x, to.y - from.y) / this.speed) * 1000;
    const t = time > 0 && !reached(this.age, time) ? this.age / time : 1;
    object.x = from.x + (to.x - from.x) * t;
    object.y = from.y + (to.y - from.y) * t;
    object.elevation = 4 * height * t * (1 - t);
    if (t === 1) this.ending = 'land';
  }

  private follow(object: GameObject, turn: number, range: number, dt: number): void {
    let target = this.target === null ? undefined : object.scene.byId(this.target);
    if (!target) {
      target = this.nearest(object, range);
      this.target = target?.id ?? null;
    }
    if (!target) return;
    const wanted = DMath.atan2(target.y - object.y, target.x - object.x);
    const most = ((turn * DMath.PI) / 180) * dt;
    const delta = angleDelta(this.angle, wanted);
    this.angle += Math.max(-most, Math.min(most, delta));
  }

  private nearest(object: GameObject, range: number): GameObject | undefined {
    let best: GameObject | undefined;
    let least = range;
    const { fighters } = combat(object.scene);
    for (const fighter of combat(object.scene).sorted(fighters)) {
      if (!fighter.vulnerable || !this.canHit(fighter)) continue;
      const far = DMath.hypot(fighter.object.x - object.x, fighter.object.y - object.y);
      if (far >= least) continue;
      least = far;
      best = fighter.object;
    }
    return best;
  }

  /** Moves, and stops or bounces at the first wall on the way. */
  private fly(object: GameObject, dx: number, dy: number): void {
    const { scene } = object;
    const wall = (to: Point) =>
      this.options.walls === false
        ? undefined
        : scene.raycast({ x: object.x, y: object.y }, to, (o) => this.isWall(o));
    const hit = wall({ x: object.x + dx, y: object.y + dy });
    if (!hit) {
      object.x += dx;
      object.y += dy;
      return;
    }
    if (this.bounced >= (this.options.bounces ?? 0)) {
      object.x = hit.point.x;
      object.y = hit.point.y;
      this.ending ??= 'wall';
      return;
    }
    this.bounced++;
    const sideways = !!wall({ x: object.x + dx, y: object.y });
    const upright = !!wall({ x: object.x, y: object.y + dy });
    const flipX = sideways || !upright;
    const flipY = upright || !sideways;
    if (this.options.motion?.type === 'arc') {
      if (flipX) this.speed = -this.speed;
      if (flipY) this.fall = -this.fall;
    } else
      this.angle = DMath.atan2(
        DMath.sin(this.angle) * (flipY ? -1 : 1),
        DMath.cos(this.angle) * (flipX ? -1 : 1),
      );
  }

  private isWall(other: GameObject): boolean {
    const { collision } = other;
    if (!collision.solid || other.id === this.owner || other === this.object) return false;
    const { mask } = this.object.collision;
    if (mask && !mask.includes(collision.layer ?? 'default')) return false;
    // A solid fighter is a target.
    return !other.behaviors.some((b) => b.name === 'fighter');
  }

  private canHit(fighter: Fighter): boolean {
    if (fighter.object.id === this.owner) return false;
    return this.team === null || this.team !== fighter.team;
  }

  /** @internal Who it hits this step, along the way it went. */
  hits(targets: readonly Target[]): PendingHit[] {
    const { object, options } = this;
    if (this.wait > 0) return [];
    if (options.motion?.type === 'lob') return this.ending ? this.explode(targets) : [];
    const shape = object.worldShape();
    const out: PendingHit[] = [];
    if (shape) {
      const dx = object.prevX - object.x;
      const dy = object.prevY - object.y;
      const size = shapeBounds(shape);
      const samples = Math.ceil(DMath.hypot(dx, dy) / Math.max(4, size.width, size.height));
      // From where it was to where it is: a fast one does not jump over someone.
      for (let i = samples; i >= 0 && this.ending !== 'hit'; i--) {
        const part = samples === 0 ? 0 : i / samples;
        const there = moved(shape, dx * part, dy * part);
        const bounds = shapeBounds(there);
        for (const target of targets) {
          const { fighter } = target;
          if (!this.canHit(fighter) || this.struck.includes(fighter.object.id)) continue;
          if (!touches(there, bounds, target)) continue;
          this.struck.push(fighter.object.id);
          if (!options.blast) out.push(this.pending(fighter, this.angle));
          if (this.struck.length > (options.pierce ?? 0)) {
            object.x += dx * part;
            object.y += dy * part;
            this.ending = 'hit';
            break;
          }
        }
      }
    }
    return this.ending && options.blast ? this.explode(targets) : out;
  }

  private explode(targets: readonly Target[]): PendingHit[] {
    const { x, y } = this.object;
    const shape = { kind: 'circle' as const, x, y, radius: this.options.blast ?? 40 };
    const bounds = shapeBounds(shape);
    return targets
      .filter(({ fighter }) => this.canHit(fighter))
      .filter((target) => touches(shape, bounds, target))
      .map(({ fighter }) =>
        this.pending(fighter, DMath.atan2(fighter.object.y - y, fighter.object.x - x)),
      );
  }

  private pending(fighter: Fighter, angle: number): PendingHit {
    const { object, options } = this;
    const attacker = this.owner === null ? undefined : object.scene.byId(this.owner);
    const source = attacker?.behaviors.find((b) => b.name === 'fighter') as Fighter | undefined;
    return {
      target: fighter,
      source,
      effect: options,
      hit: {
        attacker,
        by: object,
        target: fighter.object,
        attack: this.attack ?? undefined,
        damage: options.damage ?? 1,
        angle,
        x: object.x,
        y: object.y,
      },
    };
  }

  /** @internal Goes back to rest once its hits are applied. */
  finish(): void {
    const { object, ending } = this;
    if (!ending || !this.active || !object.alive) return;
    this.options.onEnd?.(object, ending);
    if (object.alive) this.rest();
  }
}

/**
 * Makes a class something to shoot: speed, flight, what it does on a hit.
 *
 * @example
 * ```ts
 * import { Sprite } from '@blacklight/core';
 * import { projectile } from '@blacklight/action';
 *
 * export class Wisp extends Sprite {
 *   static hitbox = { type: 'circle' as const, radius: 8 };
 *   static behaviors = [
 *     projectile({ speed: 260, damage: 6, knockback: 30, motion: { type: 'homing', turn: 120 } }),
 *   ];
 * }
 * ```
 */
export function projectile(options: ProjectileOptions): () => Projectile {
  return () => new Projectile(options);
}
