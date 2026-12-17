import RAPIER from '@dimforge/rapier2d-compat';
import {
  Behavior,
  type GameObject,
  type HitboxSpec,
  type Point,
  type Scene,
} from '@blacklight/core';
import { floatBody, type FloatingBody } from './buoyancy';
import { circlePolygon } from './submerged';
import { watersOf } from './waters';

// Rapier ships as WebAssembly; it is ready before any scene that imports this package starts.
await RAPIER.init();

/** Settings of a scene's physics world, given to {@link configurePhysics}. */
export interface PhysicsWorldOptions {
  /** Acceleration applied to dynamic bodies, in px/s². @defaultValue `{ x: 0, y: 980 }` */
  gravity?: {
    /** Horizontal gravity in px/s² (positive: to the right). */
    x: number;
    /** Vertical gravity in px/s² (positive: down). */
    y: number;
  };
  /** Pixels per physics meter: Rapier is tuned for objects of 0.1–10 m. @defaultValue `50` */
  pixelsPerMeter?: number;
}

/** Options of a rigid body, given to `physics.body(options)`. */
export interface BodyOptions {
  /** `dynamic` moves under forces, `fixed` never moves, `kinematic` follows `x` / `y` set by code. @defaultValue `'dynamic'` */
  type?: 'dynamic' | 'fixed' | 'kinematic';
  /** Collider; defaults to the object's hitbox (box, circle or polygon). */
  shape?: Exclude<HitboxSpec, 'auto' | 'none' | 'pixel'>;
  /** kg/m². @defaultValue `1` */
  density?: number;
  /** @defaultValue `0.5` */
  friction?: number;
  /** Bounciness 0–1. @defaultValue `0` */
  restitution?: number;
  /** Never rotates (characters). */
  fixedRotation?: boolean;
  /** Slows the body's movement over time, like air drag (0 = none). @defaultValue `0` */
  linearDamping?: number;
  /** Slows the body's rotation over time (0 = none). @defaultValue `0` */
  angularDamping?: number;
  /** Reports collisions without pushing. */
  sensor?: boolean;
  /** Continuous collision detection for fast objects. */
  ccd?: boolean;
  /**
   * How strongly water (`WaterZone`, `WaterSurface`) pushes the body up: `1` follows the
   * densities, `0` ignores water, `1.5` floats higher than its
   * density says. Only dynamic bodies that are not sensors float.
   * @defaultValue `1`
   */
  buoyancy?: number;
  /**
   * Weight hung this many pixels under the center while the body is in water: it turns back
   * upright, like a boat with a keel. Without it a shape floats the way its proportions decide:
   * a wide plank lies flat, a square crate half as dense as the water rests on a corner.
   * @defaultValue `0`
   */
  ballast?: number;
}

interface WorldState {
  world: RAPIER.World;
  events: RAPIER.EventQueue;
  ppm: number;
  colliders: Map<number, GameObject>;
  /** Every body, with what buoyancy needs for those that can float. */
  bodies: Map<RigidBody, FloatingBody | undefined>;
}

const worlds = new WeakMap<Scene<never>, WorldState>();
const settings = new WeakMap<Scene<never>, PhysicsWorldOptions>();

/**
 * Sets the physics world of a scene: gravity and scale. Call it in `create()` before spawning
 * bodies; without it the world uses the defaults of {@link PhysicsWorldOptions}.
 *
 * @throws Error when a body already exists in the scene (the world is created with the first one).
 *
 * @example
 * ```ts
 * import { configurePhysics } from '@blacklight/physics';
 *
 * create() {
 *   configurePhysics(this, { gravity: { x: 0, y: 0 } }); // top-down: no gravity
 *   this.spawn(Puck, { x: 640, y: 360 });
 * }
 * ```
 */
export function configurePhysics(scene: Scene<never>, options: PhysicsWorldOptions): void {
  if (worlds.has(scene))
    throw new Error('configurePhysics must run before the first body is created in the scene.');
  settings.set(scene, options);
}

function worldOf(scene: Scene<never>): WorldState {
  let state = worlds.get(scene);
  if (!state) {
    const options = settings.get(scene) ?? {};
    const ppm = options.pixelsPerMeter ?? 50;
    const gravity = options.gravity ?? { x: 0, y: 980 };
    state = {
      world: new RAPIER.World({ x: gravity.x / ppm, y: gravity.y / ppm }),
      events: new RAPIER.EventQueue(true),
      ppm,
      colliders: new Map(),
      bodies: new Map(),
    };
    state.world.timestep = scene.game.time.dt;
    worlds.set(scene, state);
    // One world step per scene step, after every object (and kinematic body) has moved.
    const step = () => {
      const sunk = float(scene, state!);
      stepWorld(state!);
      for (const restore of sunk) restore();
    };
    scene.afterObjects.add(step);
    scene.disposables.add(() => {
      scene.afterObjects.delete(step);
      state!.world.free();
      state!.events.free();
      worlds.delete(scene);
    });
  }
  return state;
}

/**
 * Buoyancy, drag and current of the scene's water on every dynamic body, before the world step.
 * Returns what puts back the forces the game itself had set with `body.addForce`.
 */
function float(scene: Scene<never>, state: WorldState): (() => void)[] {
  const waters = watersOf(scene);
  const restore: (() => void)[] = [];
  for (const floating of state.bodies.values()) {
    // `line` is set on a body that was floating: it has to notice that the water is gone.
    if (!floating || (waters.length === 0 && floating.line === undefined)) continue;
    const { body } = floating;
    const force = body.userForce();
    const torque = body.userTorque();
    floatBody(floating, waters, state.world.gravity, state.ppm, state.world.timestep);
    if (floating.line === undefined) continue;
    restore.push(() => {
      body.resetForces(false);
      body.resetTorques(false);
      if (force.x !== 0 || force.y !== 0) body.addForce(force, false);
      if (torque !== 0) body.addTorque(torque, false);
    });
  }
  return restore;
}

/** Advances a world one step, moves the objects of dynamic bodies and dispatches contacts. */
function stepWorld(state: WorldState): void {
  state.world.step(state.events);
  for (const body of state.bodies.keys()) body.sync();
  state.events.drainCollisionEvents((a, b, started) => {
    const first = state.colliders.get(a);
    const second = state.colliders.get(b);
    if (!first?.alive || !second?.alive) return;
    if (started) {
      first.onCollide?.(second, { other: second, penetration: { nx: 0, ny: 0, depth: 0 } });
      second.onCollide?.(first, { other: first, penetration: { nx: 0, ny: 0, depth: 0 } });
    } else {
      first.onCollideEnd?.(second);
      second.onCollideEnd?.(first);
    }
  });
}

/**
 * A Rapier rigid body driving the object: forces, impulses, stacking, joints-free physics.
 *
 * @example
 * ```ts
 * import { physics } from '@blacklight/physics';
 *
 * export default class Crate extends Sprite {
 *   static behaviors = [physics.body({ density: 2, friction: 0.8 })];
 * }
 * ```
 */
export class RigidBody extends Behavior<BodyOptions> {
  readonly name = 'rigidBody';
  override readonly ownsMovement = true;
  /**
   * The Rapier body, for what the behavior does not wrap (velocities, torques). Rapier works in
   * meters: divide pixels by `pixelsPerMeter`.
   */
  body!: RAPIER.RigidBody;
  /** The Rapier collider attached to the body. */
  collider!: RAPIER.Collider;
  // Private fields are invisible to snapshots, which would copy the world's maps otherwise.
  #state!: WorldState;
  #scale = { x: 1, y: 1 };

  constructor(options: BodyOptions) {
    super(options);
    // An own accessor is saved and restored by scene snapshots like a field: the Rapier body goes
    // back with its object.
    Object.defineProperty(this, 'motion', {
      enumerable: true,
      get: () => this.#readMotion(),
      set: (motion: number[] | undefined) => this.#writeMotion(motion),
    });
  }

  #readMotion(): number[] | undefined {
    if (!this.body) return undefined;
    const p = this.body.translation();
    const v = this.body.linvel();
    const asleep = this.body.isSleeping() ? 1 : 0;
    return [p.x, p.y, this.body.rotation(), v.x, v.y, this.body.angvel(), asleep];
  }

  #writeMotion(motion: number[] | undefined): void {
    if (!this.body || !motion) return;
    const [x, y, rotation, vx, vy, spin, asleep] = motion as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    // An object re-created by the restore got its scale after its collider was built.
    const { scale } = this.object;
    if (scale.x !== this.#scale.x || scale.y !== this.#scale.y) this.#buildCollider(this.object);
    this.body.setTranslation({ x, y }, true);
    this.body.setRotation(rotation, true);
    this.body.setLinvel({ x: vx, y: vy }, true);
    this.body.setAngvel(spin, true);
    if (asleep) this.body.sleep();
  }

  override attach(object: GameObject): void {
    super.attach(object);
    const state = (this.#state = worldOf(object.scene));
    const o = this.options;
    const ppm = state.ppm;
    const desc =
      o.type === 'fixed'
        ? RAPIER.RigidBodyDesc.fixed()
        : o.type === 'kinematic'
          ? RAPIER.RigidBodyDesc.kinematicPositionBased()
          : RAPIER.RigidBodyDesc.dynamic();
    desc.setTranslation(object.x / ppm, object.y / ppm).setRotation(object.rotation);
    if (o.fixedRotation) desc.lockRotations();
    if (o.ccd) desc.setCcdEnabled(true);
    if (o.linearDamping !== undefined) desc.setLinearDamping(o.linearDamping);
    if (o.angularDamping !== undefined) desc.setAngularDamping(o.angularDamping);
    desc.setLinvel(object.velocity.x / ppm, object.velocity.y / ppm);
    this.body = state.world.createRigidBody(desc);
    this.#buildCollider(object);
    // Rapier reports this object's contacts; hitbox overlap events would repeat them.
    object.collision.events = false;
  }

  /** Builds the collider from the hitbox at the object's scale, replacing the previous one. */
  #buildCollider(object: GameObject): void {
    const state = this.#state;
    const o = this.options;
    const ppm = state.ppm;
    if (this.collider) {
      state.colliders.delete(this.collider.handle);
      state.world.removeCollider(this.collider, false);
    }
    const shape = o.shape ?? (typeof object.hitbox === 'object' ? object.hitbox : undefined);
    this.#scale = { x: object.scale.x, y: object.scale.y };
    const sx = Math.abs(object.scale.x);
    const sy = Math.abs(object.scale.y);
    let collider: RAPIER.ColliderDesc | null;
    let outline: Point[];
    if (shape?.type === 'circle') {
      const radius = shape.radius * Math.max(sx, sy);
      const x = (shape.x ?? 0) * sx;
      const y = (shape.y ?? 0) * sy;
      collider = RAPIER.ColliderDesc.ball(radius / ppm).setTranslation(x / ppm, y / ppm);
      outline = circlePolygon(x, y, radius);
    } else if (shape?.type === 'polygon') {
      outline = shape.points.map(([x, y]) => ({ x: x * sx, y: y * sy }));
      collider = RAPIER.ColliderDesc.convexHull(
        new Float32Array(outline.flatMap(({ x, y }) => [x / ppm, y / ppm])),
      );
    } else {
      const box = shape?.type === 'box' ? shape : boundsBox(object);
      const left = (box.x ?? 0) * sx;
      const top = (box.y ?? 0) * sy;
      const width = box.width * sx;
      const height = box.height * sy;
      collider = RAPIER.ColliderDesc.cuboid(width / 2 / ppm, height / 2 / ppm).setTranslation(
        (left + width / 2) / ppm,
        (top + height / 2) / ppm,
      );
      outline = [
        { x: left, y: top },
        { x: left + width, y: top },
        { x: left + width, y: top + height },
        { x: left, y: top + height },
      ];
    }
    if (!collider)
      throw new Error(`${object.objectName}: could not build a physics collider from its hitbox.`);
    collider
      .setDensity(o.density ?? 1)
      .setFriction(o.friction ?? 0.5)
      .setRestitution(o.restitution ?? 0)
      .setSensor(!!o.sensor)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
    this.collider = state.world.createCollider(collider, this.body);
    state.colliders.set(this.collider.handle, object);
    const floats = (o.type ?? 'dynamic') === 'dynamic' && !o.sensor && o.buoyancy !== 0;
    const floating: FloatingBody | undefined = floats
      ? {
          object,
          body: this.body,
          outline,
          buoyancy: o.buoyancy ?? 1,
          ballast: o.ballast ?? 0,
          line: undefined,
        }
      : undefined;
    state.bodies.set(this, floating);
  }

  override update(object: GameObject): void {
    if (this.options.type !== 'kinematic') return;
    const ppm = this.#state.ppm;
    this.body.setNextKinematicTranslation({ x: object.x / ppm, y: object.y / ppm });
    this.body.setNextKinematicRotation(object.rotation);
  }

  /** @internal Copies the body's position to the object after a world step. */
  sync(): void {
    if (this.options.type === 'kinematic' || !this.object.alive) return;
    const ppm = this.#state.ppm;
    const p = this.body.translation();
    this.object.x = p.x * ppm;
    this.object.y = p.y * ppm;
    this.object.rotation = this.body.rotation();
    const v = this.body.linvel();
    this.object.velocity.set(v.x * ppm, v.y * ppm);
  }

  override detach(): void {
    if (!worlds.has(this.object.scene)) return;
    this.#state.colliders.delete(this.collider.handle);
    this.#state.bodies.delete(this);
    this.#state.world.removeRigidBody(this.body);
  }

  /** Instant push, in px/s × mass. */
  applyImpulse(x: number, y: number): void {
    this.body.applyImpulse({ x: x / this.#state.ppm, y: y / this.#state.ppm }, true);
  }

  /** Sets the velocity in px/s. */
  setVelocity(x: number, y: number): void {
    this.body.setLinvel({ x: x / this.#state.ppm, y: y / this.#state.ppm }, true);
  }

  /** Moves the body (and the object) to a point now. */
  teleport(x: number, y: number): void {
    this.body.setTranslation({ x: x / this.#state.ppm, y: y / this.#state.ppm }, true);
    this.object.teleport(x, y);
  }
}

function boundsBox(object: GameObject): { x: number; y: number; width: number; height: number } {
  const b = object.getLocalBounds();
  return b.width > 0
    ? { x: b.x, y: b.y, width: b.width, height: b.height }
    : { x: -8, y: -8, width: 16, height: 16 };
}

/** Physics behaviors for `static behaviors`. */
export const physics = {
  /** A {@link RigidBody} with `options`: the object moves under forces and hits other bodies. */
  body:
    (options: BodyOptions = {}) =>
    () =>
      new RigidBody(options),
};

export { RAPIER };
