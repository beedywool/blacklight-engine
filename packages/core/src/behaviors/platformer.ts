import type { GameObject } from '../objects/game-object';
import { waterOf } from '../objects/zones';
import { approach } from '../math';
import type { ActionName } from '../register';
import { Behavior } from './behavior';

/** Options of {@link Platformer} (`behaviors.platformer`); every field has a default. */
export interface PlatformerOptions {
  /** Top running speed in px/s. @defaultValue `320` */
  speed?: number;
  /** px/s² on the ground. @defaultValue `2400` */
  acceleration?: number;
  /** px/s² to stop on the ground. @defaultValue `2800` */
  deceleration?: number;
  /** Share of acceleration available in the air, 0–1. @defaultValue `0.8` */
  airControl?: number;
  /** px/s². @defaultValue `2200` */
  gravity?: number;
  /** Initial jump speed in px/s. @defaultValue `820` */
  jumpStrength?: number;
  /** Maximum falling speed in px/s. @defaultValue `1400` */
  maxFall?: number;
  /** Jumping is still allowed this long after walking off a ledge (ms). @defaultValue `100` */
  coyoteTime?: number;
  /** A jump pressed this long before landing still happens (ms). @defaultValue `120` */
  jumpBuffer?: number;
  /** Upward speed is multiplied by this when jump is released early (variable jump height). @defaultValue `0.45` */
  jumpCut?: number;
  /** Extra jumps in the air. @defaultValue `0` */
  airJumps?: number;
  /** Steepest walkable slope, in px up per px sideways. @defaultValue `1` (45°) */
  climb?: number;
  /** Moving in a {@link WaterZone}; `false` only lets it sink and drift. */
  swim?:
    | false
    | {
        /** Top swimming speed in px/s, sideways and up or down. @defaultValue `200` */
        speed?: number;
        /** px/s² to reach it. @defaultValue `1200` */
        acceleration?: number;
        /** Upward speed of a stroke (jump pressed under water) in px/s. @defaultValue `320` */
        stroke?: number;
        /** Speed of a jump out of the water, at the surface, in px/s. @defaultValue `jumpStrength` */
        jump?: number;
      };
  /** Actions read from the object's player. */
  actions?: {
    /** Runs left. @defaultValue `'left'` */
    left?: ActionName;
    /** Runs right. @defaultValue `'right'` */
    right?: ActionName;
    /** Jumps; holding it longer jumps higher. @defaultValue `'jump'` */
    jump?: ActionName;
    /** Swims up. @defaultValue `'up'` */
    up?: ActionName;
    /** Swims down. @defaultValue `'down'` */
    down?: ActionName;
  };
}

/** What a {@link Platformer} is doing, named like the animations games usually draw for it. */
export type PlatformerState = 'idle' | 'run' | 'jump' | 'fall';

/**
 * Side-view movement with gravity: running, variable jumps, coyote time, jump buffering, slopes,
 * one-way platforms (`collision: { jumpThru: true }`) and moving platforms (solid objects that
 * move carry what stands on them). In a {@link WaterZone} it swims. `state` and `facing` drive
 * animations.
 *
 * @example
 * ```ts
 * static behaviors = [behaviors.platformer({ speed: 300, jumpStrength: 760 })];
 * update() {
 *   const move = this.behavior<Platformer>('platformer')!;
 *   this.play(move.state);
 *   this.flipX = move.facing === 'left';
 * }
 * ```
 */
export class Platformer extends Behavior<PlatformerOptions> {
  readonly name = 'platformer';
  override readonly ownsMovement = true;
  /** `true` while standing on a solid, a one-way platform or a slope. */
  onGround = false;
  /** `true` while at least half under water, where it swims (`this.play(move.swimming ? 'swim' : move.state)`). */
  swimming = false;
  /** Current movement state, for animations (`this.play(move.state)`). */
  state: PlatformerState = 'idle';
  /** Direction of the last horizontal input. */
  facing: 'left' | 'right' = 'right';
  /** Solid object stood on, if any. */
  platform: GameObject | undefined;
  private platformAt: { x: number; y: number } | undefined;
  private coyote = 0;
  private buffer = 0;
  private airJumpsLeft = 0;
  private jumping = false;

  /** Makes the object jump now (springs, enemies bounced on). */
  jump(strength = this.options.jumpStrength ?? 820): void {
    this.object.velocity.y = -strength;
    this.onGround = false;
    this.coyote = 0;
    this.jumping = true;
  }

  override update(object: GameObject, dt: number): void {
    const o = this.options;
    const a = o.actions ?? {};
    const input = object.input;
    const v = object.velocity;
    const ms = dt * 1000;

    // Ride moving platforms by their displacement since last step.
    if (this.platform?.alive && this.platformAt) {
      const dx = this.platform.x - this.platformAt.x;
      const dy = this.platform.y - this.platformAt.y;
      if (dx !== 0 || dy !== 0) object.move(dx, dy);
    }

    const water = waterOf(object);
    const swim = o.swim === false ? undefined : (o.swim ?? {});
    this.swimming = !!water && !!swim && water.depth >= 0.5;

    const direction = input.axis(a.left ?? 'left', a.right ?? 'right');
    if (direction !== 0) this.facing = direction < 0 ? 'left' : 'right';
    if (this.swimming) {
      // A jump ends where the water begins: the next one is a jump out of it.
      if (v.y >= 0) this.jumping = false;
      const { speed = 200, acceleration = 1200 } = swim!;
      v.x = approach(v.x, direction * speed, acceleration * dt);
    } else {
      const control = this.onGround ? 1 : (o.airControl ?? 0.8);
      const rate =
        (direction !== 0 ? (o.acceleration ?? 2400) : (o.deceleration ?? 2800)) * control;
      v.x = approach(v.x, direction * (o.speed ?? 320), rate * dt);
    }

    const vertical = this.swimming && swim ? input.axis(a.up ?? 'up', a.down ?? 'down') : 0;
    if (vertical !== 0) {
      const { speed = 200, acceleration = 1200 } = swim!;
      v.y = approach(v.y, vertical * speed, acceleration * dt);
    } else {
      const gravity = (o.gravity ?? 2200) * (water ? 1 - water.zone.buoyancy * water.depth : 1);
      v.y = Math.min(v.y + gravity * dt, o.maxFall ?? 1400);
      if (water) v.y /= 1 + water.zone.drag * water.depth * dt;
    }

    const jump = a.jump ?? 'jump';
    this.buffer = input.pressed(jump) ? (o.jumpBuffer ?? 120) : Math.max(0, this.buffer - ms);
    this.coyote = this.onGround ? (o.coyoteTime ?? 100) : Math.max(0, this.coyote - ms);
    if (this.onGround) this.airJumpsLeft = o.airJumps ?? 0;
    if (this.buffer > 0 && water && swim && (this.swimming || !this.onGround)) {
      // With the head out of the water, a jump; below, a stroke.
      this.buffer = 0;
      if (water.depth >= 1) v.y = -(swim.stroke ?? 320);
      else if (!this.jumping || v.y >= 0) this.jump(swim.jump);
    } else if (this.buffer > 0) {
      if (this.coyote > 0) {
        this.buffer = 0;
        this.jump();
      } else if (this.airJumpsLeft > 0) {
        this.buffer = 0;
        this.airJumpsLeft--;
        this.jump();
      }
    }
    if (this.jumping && v.y < 0 && input.released(jump)) {
      v.y *= o.jumpCut ?? 0.45;
      this.jumping = false;
    }

    const wasOnGround = this.onGround;
    const climb = o.climb ?? 1;
    const driftX = water ? water.zone.current.x * water.depth : 0;
    const driftY = water ? water.zone.current.y * water.depth : 0;
    const sideways = object.move((v.x + driftX) * dt, 0, wasOnGround ? climb : 0);
    if (sideways.blockedX) v.x = 0;
    const upDown = object.move(0, (v.y + driftY) * dt);
    if (upDown.blockedY) {
      if (v.y > 0) this.jumping = false;
      v.y = 0;
    }
    // Stay on the ground when walking down a slope instead of hopping off it.
    if (wasOnGround && v.y >= 0 && !object.scene.collisions.blockedAt(object, 0, 1)) {
      const snap = Math.ceil(Math.abs(v.x * dt) * climb) + 1;
      for (let down = 1; down <= snap; down++) {
        if (object.scene.collisions.blockedAt(object, 0, down)) {
          object.move(0, down - 1);
          break;
        }
      }
    }
    this.onGround = v.y >= 0 && object.scene.collisions.blockedAt(object, 0, 1);
    this.platform = this.onGround ? this.findPlatform(object) : undefined;
    this.platformAt = this.platform ? { x: this.platform.x, y: this.platform.y } : undefined;

    this.state = !this.onGround ? (v.y < 0 ? 'jump' : 'fall') : Math.abs(v.x) > 1 ? 'run' : 'idle';
  }

  private findPlatform(object: GameObject): GameObject | undefined {
    const shape = object.worldShape();
    if (!shape) return undefined;
    const below = object.move(0, 1);
    object.y -= below.blockedY ? 0 : 1;
    return below.touched.find((o) => o !== object);
  }
}
