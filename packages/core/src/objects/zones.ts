import { convexParts } from '../collision/polygon';
import { collide, shapeBounds, toWorld, type WorldShape } from '../collision/shapes';
import type { Point } from '../math';
import type { ObjectName } from '../register';
import type { Encoded } from '../serialize';
import { GameObject } from './game-object';

/** What a {@link TriggerZone} reacts to: an object name, a tag or a class, or several. */
export type ZoneFilter =
  | ObjectName
  | (string & {})
  | (abstract new (...args: never[]) => GameObject)
  | (ObjectName | (string & {}) | (abstract new (...args: never[]) => GameObject))[];

/**
 * An invisible area that tells when objects enter it, stay in it and leave it: checkpoints,
 * cutscene triggers, doors to another map, pressure plates. Give it a `hitbox`, or `points` for
 * an outline of any shape, and either subclass it or pass the callbacks as spawn props.
 *
 * Callbacks passed as props live as long as the zone: a zone destroyed and brought back by
 * `scene.restore()` has the methods of its class only, so online games use subclasses.
 *
 * @example
 * ```ts
 * this.spawn(TriggerZone, {
 *   x: 800,
 *   y: 300,
 *   hitbox: { type: 'box', width: 120, height: 200 },
 *   detects: 'Player',
 *   onEnter: () => this.game.state.set('cave-found', true),
 * });
 * ```
 */
export class TriggerZone extends GameObject {
  /** Objects the class reacts to: initial {@link TriggerZone.detects | detects}. */
  static detects: ZoneFilter | undefined;
  /** Objects this zone reacts to. @defaultValue every object with a hitbox, except zones */
  detects: ZoneFilter | undefined;
  /** Objects in the zone as of the last step, first in first. */
  readonly inside: GameObject[] = [];
  private outline: [number, number][] | undefined;
  private parts: [number, number][][] = [];

  constructor() {
    super();
    this.detects = (this.constructor as typeof TriggerZone).detects;
    this.markEngineKeys();
  }

  /** An object came in. */
  onEnter?(other: GameObject): void;
  /** Called every step for every object in the zone, the first time one step after `onEnter`. */
  onStay?(other: GameObject): void;
  /** An object went out, was destroyed (`other.alive` is `false`) or lost its hitbox. */
  onExit?(other: GameObject): void;

  /**
   * Outline of the zone as `[x, y]` corners around its position, in order; it may be concave (the
   * shape of a room or a lake). Replaces `hitbox`.
   */
  get points(): [number, number][] | undefined {
    return this.outline;
  }
  set points(value: [number, number][] | undefined) {
    this.outline = value;
    this.parts = value ? convexParts(value) : [];
    if (!value) return;
    const xs = value.map(([x]) => x);
    const ys = value.map(([, y]) => y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    // The hitbox finds candidates; the parts decide.
    this.hitbox = {
      type: 'box',
      x,
      y,
      width: Math.max(...xs) - x,
      height: Math.max(...ys) - y,
    };
  }

  /** The convex shapes that make up the zone, in scene space. */
  private shapes(): WorldShape[] {
    if (this.parts.length > 0) {
      const t = this.sceneTransform();
      return this.parts.map((points) => toWorld({ type: 'polygon', points }, t));
    }
    const shape = this.worldShape();
    return shape ? [shape] : [];
  }

  /** `true` when the zone reacts to this object, wherever it is. */
  accepts(other: GameObject): boolean {
    if (this.detects === undefined) return !(other instanceof TriggerZone);
    const filters = Array.isArray(this.detects) ? this.detects : [this.detects];
    return filters.some((what) => other.is(what as string));
  }

  /** `true` when a shape touches the zone right now. */
  touches(shape: WorldShape): boolean {
    return this.shapes().some((part) => collide(shape, part) !== undefined);
  }

  /** `true` when a point of the scene is in the zone. */
  covers(point: Point): boolean {
    return this.touches({ kind: 'circle', x: point.x, y: point.y, radius: 0.01 });
  }

  /** @internal */
  override afterContacts(): void {
    const now = this.contacts.filter(
      (other) => this.accepts(other) && (this.parts.length === 0 || this.touchesObject(other)),
    );
    const before = [...this.inside];
    this.inside.length = 0;
    this.inside.push(
      ...before.filter((other) => now.includes(other)),
      ...now.filter((other) => !before.includes(other)).sort((a, b) => a.id - b.id),
    );
    for (const other of before) {
      if (!this.alive) return;
      if (this.inside.includes(other)) this.onStay?.(other);
      else this.left(other);
    }
    for (const other of [...this.inside]) {
      if (!this.alive) return;
      if (!before.includes(other)) this.entered(other);
    }
  }

  /** @internal */
  protected entered(other: GameObject): void {
    this.onEnter?.(other);
  }

  /** @internal */
  protected left(other: GameObject): void {
    this.onExit?.(other);
  }

  private touchesObject(other: GameObject): boolean {
    const shape = other.worldShape();
    return !!shape && this.touches(shape);
  }

  override snapshotState(): Record<string, Encoded> {
    const filters = Array.isArray(this.detects) ? this.detects : [this.detects];
    return {
      inside: this.inside.map((o) => o.id),
      ...(this.outline && { points: this.outline.map((p) => [...p]) }),
      // Classes cannot be written; a re-created zone has those of its own class.
      ...(this.detects !== undefined &&
        filters.every((f) => typeof f === 'string') && { detects: this.detects }),
    };
  }

  override restoreState(state: Record<string, Encoded>): void {
    if (state.points) this.points = state.points as [number, number][];
    if (state.detects !== undefined) this.detects = state.detects as ZoneFilter;
    this.inside.length = 0;
    for (const id of (state.inside ?? []) as number[]) {
      const other = this.scene.byId(id);
      if (other) this.inside.push(other);
    }
  }
}

/**
 * Water: the `platformer` and `eightDirections` behaviors swim in it, other moving objects are
 * slowed and carried. It draws nothing; place it over the water of the map. The scene's event bus
 * gets `'water-enter'` and `'water-leave'` with `{ object, water }`.
 *
 * @example
 * ```ts
 * this.spawn(WaterZone, {
 *   x: 400,
 *   y: 500,
 *   hitbox: { type: 'box', width: 600, height: 220 },
 *   current: { x: 40, y: 0 },
 *   onEnter: (object) => this.spawn('Splash', { x: object.x, y: 500 }),
 * });
 * ```
 */
export class WaterZone extends TriggerZone {
  /**
   * Share of gravity the water takes away from an object fully in it: below 1 it sinks slowly,
   * 1 it hangs, above 1 it rises and floats. @defaultValue `0.85`
   */
  buoyancy = 0.85;
  /** How fast the water stops movement: share of speed lost per second. @defaultValue `3` */
  drag = 3;
  /** Speed in px/s at which the water carries what is in it. */
  current: Point = { x: 0, y: 0 };
  /**
   * Gravity in px/s² that the buoyancy works against for objects moved by their own `velocity`
   * (a crate with `this.velocity.y += 1200 * dt`). Leave it at 0 for water seen from above.
   * @defaultValue `0`
   */
  gravity = 0;

  constructor() {
    super();
    this.markEngineKeys();
  }

  /** Height of the surface: the top edge of the zone, in scene coordinates. */
  get surface(): number {
    const shape = this.worldShape();
    return shape ? shapeBounds(shape).y : this.y;
  }

  /** How much of an object is under the surface, from 0 (out of the water) to 1. */
  depthOf(object: GameObject): number {
    const shape = object.worldShape();
    if (!shape || !this.touches(shape)) return 0;
    const bounds = shapeBounds(shape);
    const under = bounds.y + bounds.height - this.surface;
    return Math.min(1, Math.max(0, under / bounds.height));
  }

  /** @internal */
  protected override entered(other: GameObject): void {
    super.entered(other);
    this.scene.events.emit('water-enter', { object: other, water: this });
  }

  /** @internal */
  protected override left(other: GameObject): void {
    super.left(other);
    this.scene.events.emit('water-leave', { object: other, water: this });
  }

  /** @internal */
  override afterContacts(): void {
    super.afterContacts();
    if (!this.alive) return;
    const { dt } = this.game.time;
    for (const other of this.inside) {
      // Behaviors that move their object read the water themselves; physics bodies have their own.
      if (!other.alive || other.collision.solid || other.collision.events === false) continue;
      if (other.behaviors.some((b) => b.enabled && b.ownsMovement)) continue;
      const depth = this.depthOf(other);
      const v = other.velocity;
      v.y -= this.gravity * this.buoyancy * depth * dt;
      const slowed = 1 / (1 + this.drag * depth * dt);
      v.x = this.current.x + (v.x - this.current.x) * slowed;
      v.y = this.current.y + (v.y - this.current.y) * slowed;
    }
  }

  /** Who is inside, and the settings of the water. */
  override snapshotState(): Record<string, Encoded> {
    const { buoyancy, drag, gravity, current } = this;
    return {
      ...super.snapshotState(),
      buoyancy,
      drag,
      gravity,
      current: { x: current.x, y: current.y },
    };
  }

  /** Applies {@link WaterZone.snapshotState}. */
  override restoreState(state: Record<string, Encoded>): void {
    super.restoreState(state);
    const { buoyancy, drag, gravity, current } = state as unknown as WaterZone;
    Object.assign(this, { buoyancy, drag, gravity, current: { ...current } });
  }
}

/** Payload of the scene events `'water-enter'` and `'water-leave'`. */
export interface WaterEvent {
  /** Object that went in or out; not `alive` when it was destroyed in the water. */
  object: GameObject;
  /** The zone. */
  water: WaterZone;
}

/** Water an object is in, from {@link waterOf}. */
export interface WaterContact {
  /** The zone. */
  zone: WaterZone;
  /** How much of the object is under the surface, 0 to 1 (side view). */
  depth: number;
  /** The middle of the object's hitbox is in the water (top-down view). */
  covers: boolean;
}

/**
 * The water an object is in right now, the deepest when several zones overlap; `undefined` on dry
 * land. Custom movement reads it, and animations: `waterOf(this) ? 'swim' : 'walk'`.
 *
 * @example
 * ```ts
 * import { waterOf } from '@blacklight/core';
 *
 * const water = waterOf(this);
 * if (water?.covers) this.breath -= dt;
 * ```
 */
export function waterOf(object: GameObject): WaterContact | undefined {
  let best: WaterContact | undefined;
  for (const zone of object.scene.objects) {
    if (!(zone instanceof WaterZone) || !zone.alive || !zone.accepts(object)) continue;
    const depth = zone.depthOf(object);
    if (depth <= 0 || (best && depth <= best.depth)) continue;
    const bounds = shapeBounds(object.worldShape()!);
    const middle = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    best = { zone, depth, covers: zone.covers(middle) };
  }
  return best;
}
