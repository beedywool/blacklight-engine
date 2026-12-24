import {
  Container as PixiContainer,
  ObservablePoint,
  type DestroyOptions,
  type PointData,
} from 'pixi.js';
import type { AnyBehavior, Behavior, BehaviorSpec } from '../behaviors/behavior';
import type { CollisionSpec, Contact, MoveResult, Side } from '../collision/world';
import {
  collide,
  shapeBounds,
  toWorld,
  type HitboxSpec,
  type Transform,
  type WorldShape,
} from '../collision/shapes';
import { DMath } from '../dmath';
import { Disposables, type EventBus, type Unsubscribe } from '../events';
import type { Game } from '../game';
import type { PlayerInput } from '../input/input';
import { Vector2 } from '../math';
import type { ObjectName } from '../register';
import { nameOf, stamps } from '../registry';
import type { Encoded } from '../serialize';
import type { Scene } from '../scene';
import { matching, TagSet } from '../tags';
import { TIME_EPSILON_MS } from '../time-epsilon';
import { Timers, type TimerOptions } from '../timers';
import type { Tween, TweenOptions } from '../tween';

/**
 * Part of an object that {@link GameObject.displayOnly} may name: `'state'` is what `snapshotState()`
 * returns (the words of a `Text`).
 */
export type DisplayOnly = 'animation' | 'state' | 'alpha' | 'visible';

/** Properties accepted by `spawn(Class, props)`: any public field of the object. */
export type SpawnProps<T> = {
  [
    K in keyof T as T[K] extends (...args: never[]) => unknown
      ? never
      : K extends 'scale' | 'position'
        ? never
        : K
  ]?: T[K] extends Vector2
    ? {
        /** Horizontal component. */
        x: number;
        /** Vertical component. */
        y: number;
      }
    : T[K];
} & {
  /** Scene layer to add the object to. */
  layer?: string;
  /** Position, the same as `x` and `y`. */
  position?: {
    /** Horizontal position. */
    x: number;
    /** Vertical position. */
    y: number;
  };
  /** Uniform scale or per-axis scale. */
  scale?:
    | number
    | {
        /** Horizontal scale. */
        x: number;
        /** Vertical scale. */
        y: number;
      };
};

/** Class of a game object, as passed to `spawn`. */
export type GameObjectClass<T extends GameObject = GameObject> = (new () => T) & typeof GameObject;

const ENGINE_KEYS = Symbol('blacklight.engineKeys');
const POSITION_KEYS = ['_lx', '_ly', 'prevX', 'prevY', 'prevElevation'];
// Symbol key: not a field of the game's data, so snapshots and Object.keys never see it.
const LOGICAL_POSITION = Symbol('blacklight.position');

/** Registry names of a class and its parents, per class, until a class gets a new name. */
const namesByClass = new WeakMap<object, { version: number; names: ReadonlySet<string> }>();

/**
 * The registry names of `type` and of every parent class below `GameObject`. `is('name')` runs in
 * collision filters and searches many times a step: walking the class chain each time showed as the
 * top function of an 8-player mini-game's profile.
 */
function classNames(type: typeof GameObject): ReadonlySet<string> {
  const cached = namesByClass.get(type);
  if (cached && cached.version === stamps.version) return cached.names;
  const names = new Set<string>();
  for (let t = type; t && t !== GameObject; t = Object.getPrototypeOf(t) as typeof GameObject) {
    names.add(nameOf(t));
  }
  namesByClass.set(type, { version: stamps.version, names });
  return names;
}

/**
 * Base class of everything placed in a scene. Positions are in virtual pixels; speeds in virtual
 * pixels per second. Subclass it (or `Sprite`, `Text`…) and override `update()`.
 *
 * Logic runs on `x` / `y`; the display is drawn between the previous and the current step's
 * position (interpolation). `position` is the same logical position as `x` / `y`, as in Pixi:
 * `position.set(x, y)` moves the object like `x = …; y = …` would.
 *
 * @example
 * ```ts
 * export default class Coin extends Sprite {
 *   static behaviors = [behaviors.sineWave({ property: 'y', amplitude: 6, period: 1 })];
 *   static collision = { layer: 'pickup' };
 *   value = 10;
 * }
 * ```
 */
export class GameObject extends PixiContainer {
  /** Behaviors attached to every instance. */
  static behaviors: BehaviorSpec[] | undefined;
  /** Collision shape. @defaultValue `'none'` (`'auto'` for sprites) */
  static hitbox: HitboxSpec = 'none';
  /** Collision layer, mask and solidity. */
  static collision: CollisionSpec | undefined;
  /** Feet of the class for depth sorting: initial {@link GameObject.sortOffset | sortOffset}. */
  static sortOffset: number | undefined;
  /** Tags tested by `is()`. */
  static tags: string[] | undefined;
  /**
   * A number that changes whenever `is()` may answer differently for an object of any scene: a tag
   * added or removed, a class given a registry name or replaced by hot reload. Code that keeps what
   * it derives from `is()` (collision masks, filtered lists) keeps it while this number stays the
   * same. Objects that override `is()` decide by themselves: their answers cannot be kept this way
   * (see {@link GameObject.matchCacheable}).
   *
   * @example
   * ```ts
   * if (cache.version !== GameObject.matchVersion) cache = { version: GameObject.matchVersion, isEnemy: object.is('Enemy') };
   * ```
   */
  static get matchVersion(): number {
    return matching.version;
  }
  /** Extra files to preload with the object, relative to its folder. */
  static assets: string[] | undefined;
  /**
   * Files an engine class needs besides `static assets` (the model of a `Model3D`), relative to
   * the object's folder. Preloaded with the scene like `static assets`.
   */
  static requiredAssets(): string[] {
    return [];
  }
  /** Fields saved in snapshots; by default every data field the class declares. */
  static serialize: string[] | undefined;
  /**
   * What only shows and each machine may set its own way (the background a player chose, a text in
   * their language). Machines playing together do not compare it, so no rule may read it.
   *
   * @example
   * ```ts
   * static override displayOnly = ['animation', 'alpha'] as const;
   * ```
   */
  static displayOnly: readonly DisplayOnly[] | undefined;
  /** Registry name (PascalCase folder name), set when the object is discovered. */
  static objectName: string | undefined;
  /** Project folder of the object (`objects/player`), set when the object is discovered. */
  static objectPath: string | undefined;

  declare private _lx: number;
  declare private _ly: number;
  declare private [LOGICAL_POSITION]: ObservablePoint | undefined;
  /** Position at the start of the current step, for display interpolation. */
  declare prevX: number;
  /** Position at the start of the current step, for display interpolation. */
  declare prevY: number;
  /** Elevation at the start of the current step, for display interpolation. */
  declare prevElevation: number;

  /** Unique id within the scene, stable across snapshots. */
  id = 0;
  /** `false` once destroyed. */
  alive = true;
  /** Speed in virtual pixels per second, applied each step unless a behavior moves the object. */
  readonly velocity = new Vector2();
  /** Local player number (1–8) whose input `this.input` reads. */
  player = 1;
  /**
   * Height above the ground in pixels: the object is drawn this much higher, while `x` / `y` stay
   * the point of the ground under it (collisions, depth sorting and shadows use that point). Jumps
   * in top-down games and raised cells of isometric maps use it.
   */
  elevation = 0;
  /** Game time the object still stands still for, in ms; see {@link GameObject.hold}. */
  holding = 0;
  /**
   * Where the object's feet are for depth sorting (`static layerSort` of the scene), in pixels
   * below its position, before scale. `undefined` uses the lowest edge of the hitbox in a `'y'`
   * layer and the position itself in an `'iso'` layer. Starts from `static sortOffset`.
   */
  sortOffset: number | undefined;
  /** Tags tested by `is()`, starting from `static tags`; add or remove them at run time. */
  readonly tags: Set<string> = new TagSet();
  /** Attached behaviors, in update order. Use `addBehavior` / `removeBehavior` to change them. */
  readonly behaviors: AnyBehavior[] = [];
  /** Collision shape of this instance, from `static hitbox`; change it at run time (a crouch). */
  hitbox: HitboxSpec;
  /** Collision layer, mask and solidity of this instance, a copy of `static collision`. */
  collision: CollisionSpec;
  /** Timers bound to the object: they stop when it is destroyed. */
  readonly timers = new Timers();
  /** Cleanups run when the object is destroyed (listeners added with `listen()` land here). */
  readonly disposables = new Disposables();
  /** Scene the object lives in, set before `create()`. */
  scene!: Scene<never>;
  /** The running game, set before `create()`. */
  game!: Game;

  constructor() {
    super();
    const type = this.constructor as typeof GameObject;
    this.hitbox = type.hitbox;
    this.collision = { ...type.collision };
    this.sortOffset = type.sortOffset;
    if (type.tags) (this.tags as TagSet).start(type.tags);
    this.label = nameOf(type);
    this.markEngineKeys();
  }

  /**
   * Records the fields that exist so far as engine fields, so snapshots only save the fields the
   * game's subclass adds. Engine subclasses call it at the end of their constructor.
   */
  protected markEngineKeys(): void {
    // Position fields are declared, not initialized: they appear later and are not game data.
    (this as unknown as Record<symbol, Set<string>>)[ENGINE_KEYS] = new Set([
      ...Object.keys(this),
      ...POSITION_KEYS,
    ]);
  }

  /** @internal */
  get engineKeys(): ReadonlySet<string> {
    return (this as unknown as Record<symbol, Set<string>>)[ENGINE_KEYS] ?? new Set();
  }

  override get x(): number {
    return this._lx ?? 0;
  }
  override set x(value: number) {
    this._lx = value;
    super.x = value;
    const point = this[LOGICAL_POSITION];
    if (point) point._x = value;
  }
  override get y(): number {
    return this._ly ?? 0;
  }
  override set y(value: number) {
    this._ly = value;
    super.y = value;
    const point = this[LOGICAL_POSITION];
    if (point) point._y = value;
  }

  /**
   * Position in the parent, the same as `x` / `y`: writing `position.x`, `position.set()` or
   * `position = point` moves the object, with display interpolation from where it was (use
   * `teleport()` to jump). Pixi's drawn position, between two steps, is not exposed.
   *
   * @example
   * ```ts
   * this.position.set(160, 90); // same as this.x = 160; this.y = 90;
   * this.position.copyFrom(checkpoint); // any { x, y }
   * ```
   */
  override get position(): ObservablePoint {
    return (this[LOGICAL_POSITION] ??= new ObservablePoint(
      {
        _onUpdate: (point) => {
          this.x = point!._x;
          this.y = point!._y;
        },
      },
      this.x,
      this.y,
    ));
  }
  override set position(value: PointData) {
    this.x = value.x;
    this.y = value.y;
  }

  /** Moves without display interpolation (no sliding from the previous position). */
  teleport(x: number, y: number): void {
    this.x = this.prevX = x;
    this.y = this.prevY = y;
    this.prevElevation = this.elevation;
  }

  /** Registry name of the object's class. */
  get objectName(): string {
    return nameOf(this.constructor as typeof GameObject);
  }

  /** @internal Engine subclasses read their loaded files here: `game` is set, `create()` is next. */
  onAttach(): void {}

  /** Called once after spawning, with the spawn properties already applied. */
  create(): void {}

  /** Called at every fixed step, after the behaviors. */
  update(): void {}

  /** Called when the object is destroyed. */
  onDestroy?(): void;
  /**
   * Called instead of `create()` when `scene.restore()` re-creates the object, after its fields
   * are restored: rebuild what `create()` set up from those fields.
   */
  onRestore?(): void;

  /**
   * @internal Engine state of the class that is not a plain field (text, flips…). `previous` is the
   * state in an earlier snapshot: a class with much data returns it when nothing changed.
   */
  snapshotState(_previous?: Record<string, Encoded>): Record<string, Encoded> {
    return {};
  }

  /** @internal */
  restoreState(_state: Record<string, Encoded>): void {}
  /** Called when this object starts overlapping another one. */
  onCollide?(other: GameObject, contact: Contact): void;
  /** Called when this object stops overlapping `other`. */
  onCollideEnd?(other: GameObject): void;
  /** Called when the object goes fully outside the scene bounds. */
  onLeave?(side: Side): void;

  /**
   * `true` when the object's class (or a parent class) has that registry name, the object has that
   * tag, or it is an instance of that class.
   */
  is(what: ObjectName | (string & {}) | (abstract new (...args: never[]) => GameObject)): boolean {
    if (typeof what === 'function') return this instanceof what;
    if (this.tags.has(what)) return true;
    return classNames(this.constructor as typeof GameObject).has(what);
  }

  /**
   * `true` when what `is()` answers for this object can be kept while
   * {@link GameObject.matchVersion} stays the same: its class does not override `is()` and its tags
   * are the engine's own set.
   *
   * @example
   * ```ts
   * const keep = object.matchCacheable; // false: ask `is()` every time
   * ```
   */
  get matchCacheable(): boolean {
    return this.is === GameObject.prototype.is && this.tags instanceof TagSet;
  }

  /** `true` when `other` is inside this object (child, grandchild…). */
  isAncestorOf(other: PixiContainer): boolean {
    for (let parent = other.parent; parent; parent = parent.parent)
      if (parent === this) return true;
    return false;
  }

  /** Input of `this.player`. */
  get input(): PlayerInput {
    return this.game.input.player(this.player);
  }

  /** Attaches a behavior. */
  addBehavior<B extends AnyBehavior>(behavior: B | (() => B)): B {
    const instance = typeof behavior === 'function' ? behavior() : behavior;
    this.behaviors.push(instance);
    if (this.scene) (instance as unknown as Behavior).attach(this);
    return instance;
  }

  /** Detaches a behavior. */
  removeBehavior(behavior: AnyBehavior): void {
    const index = this.behaviors.indexOf(behavior);
    if (index < 0) return;
    this.behaviors.splice(index, 1);
    (behavior as unknown as Behavior).detach(this);
  }

  /** First attached behavior with that name or class. */
  behavior<B extends AnyBehavior>(
    which: string | (abstract new (...args: never[]) => B),
  ): B | undefined {
    return this.behaviors.find((b) =>
      typeof which === 'string' ? b.name === which : b instanceof which,
    ) as B | undefined;
  }

  /**
   * Freezes the object for `ms` of game time: behaviors, `update()`, velocity, animation and timers
   * stop, then go on where they were. Collisions still see it. A shorter hold never cuts a longer one.
   *
   * @example
   * ```ts
   * boss.hold(80); // the boss stops for an instant when it is hit
   * ```
   */
  hold(ms: number): void {
    this.holding = Math.max(this.holding, ms);
  }

  /** Runs `callback` after `ms` of game time, unless the object is destroyed first. */
  after(ms: number, callback: () => void, options?: TimerOptions): Unsubscribe {
    return this.timers.after(ms, callback, options);
  }

  /** Runs `callback` every `ms` of game time while the object exists. */
  every(ms: number, callback: () => void): Unsubscribe {
    return this.timers.every(ms, callback);
  }

  /** Animates numeric properties of this object (`x`, `alpha`, `scale.x`…). */
  tween(to: Record<string, number>, options?: TweenOptions): Tween {
    return this.scene.tweens.add(this, to, options);
  }

  /** Listens to a bus until the object is destroyed. */
  listen<E extends object, K extends keyof E>(
    bus: EventBus<E>,
    name: K,
    listener: (payload: E[K]) => void,
  ): Unsubscribe {
    return this.disposables.add(bus.on(name, listener));
  }

  /**
   * Moves by (dx, dy) and stops at solid objects and tiles. `climb` lets the object walk up slopes
   * (pixels up per pixel sideways); `slide` lets it follow slanted walls both ways (pixels
   * sideways per pixel moved), for top-down and isometric movement.
   */
  move(dx: number, dy: number, climb = 0, slide = 0): MoveResult {
    return this.scene.collisions.move(this, dx, dy, climb, slide);
  }

  /** Objects this object currently overlaps. */
  get contacts(): GameObject[] {
    return [...this.scene.collisions.contactsOf(this).keys()];
  }

  /** `true` when the two objects overlap right now. */
  overlaps(other: GameObject): boolean {
    const a = this.worldShape();
    const b = other.worldShape();
    return !!a && !!b && collide(a, b) !== undefined;
  }

  /** Transform from this object's space to scene space, from logical positions. */
  sceneTransform(): Transform {
    let chain: GameObject[] | undefined;
    for (let node = this.parent; node; node = node.parent) {
      if (node instanceof GameObject) (chain ??= [this]).push(node);
    }
    // Most objects sit on a layer. Adding 0 turns -0 into 0, as the sums below do.
    if (!chain)
      return {
        x: 0 + this.x,
        y: 0 + this.y,
        rotation: 0 + this.rotation,
        scaleX: this.scale.x,
        scaleY: this.scale.y,
      };
    let t: Transform = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    for (let i = chain.length - 1; i >= 0; i--) {
      const node = chain[i]!;
      const cos = DMath.cos(t.rotation);
      const sin = DMath.sin(t.rotation);
      const px = node.x * t.scaleX;
      const py = node.y * t.scaleY;
      t = {
        x: t.x + px * cos - py * sin,
        y: t.y + px * sin + py * cos,
        rotation: t.rotation + node.rotation,
        scaleX: t.scaleX * node.scale.x,
        scaleY: t.scaleY * node.scale.y,
      };
    }
    return t;
  }

  /** Hitbox in local space for `'auto'`. Sprites return their frame; others their bounds. */
  protected autoHitbox(): Exclude<HitboxSpec, 'auto' | 'none' | 'pixel'> | undefined {
    const b = this.getLocalBounds();
    if (b.width <= 0 || b.height <= 0) return undefined;
    return { type: 'box', x: b.x, y: b.y, width: b.width, height: b.height };
  }

  /** Pixel hitbox data; only sprites provide it. */
  protected pixelHitbox(): Parameters<typeof toWorld>[0] | undefined {
    return undefined;
  }

  /** The object's collision shape in scene space, or `undefined` without hitbox. */
  worldShape(): WorldShape | undefined {
    const spec = this.currentHitbox();
    if (spec === 'none') return undefined;
    const local =
      spec === 'auto' ? this.autoHitbox() : spec === 'pixel' ? this.pixelHitbox() : spec;
    return local && toWorld(local, this.sceneTransform());
  }

  /** @internal Scene y this object is ordered by in a sorted layer. */
  sortDepth(sort: 'y' | 'iso'): number {
    if (this.sortOffset !== undefined) return this.y + this.sortOffset * Math.abs(this.scale.y);
    if (sort === 'iso') return this.y;
    const shape = this.worldShape();
    if (!shape) return this.y;
    const bounds = shapeBounds(shape);
    return bounds.y + bounds.height;
  }

  /** Hitbox in effect now; sprites override it with per-frame hitboxes. */
  protected currentHitbox(): HitboxSpec {
    return this.hitbox;
  }

  /** @internal Runs one fixed step: behaviors, update, velocity, timers. */
  step(dt: number): void {
    if (this.holding > 0) {
      const left = this.holding - dt * 1000;
      this.holding = left <= TIME_EPSILON_MS ? 0 : left;
      return;
    }
    let moved = false;
    for (const behavior of this.behaviors) {
      if (!behavior.enabled || !this.alive) continue;
      (behavior as unknown as Behavior).update(this, dt);
      moved ||= behavior.ownsMovement;
    }
    if (!this.alive) return;
    this.update();
    if (!this.alive) return;
    if (!moved && (this.velocity.x !== 0 || this.velocity.y !== 0)) {
      this.move(this.velocity.x * dt, this.velocity.y * dt);
    }
    this.stepInternal(dt);
    this.timers.advance(dt * 1000);
  }

  /** @internal Called after collision detection, with this step's contacts. */
  afterContacts(): void {}

  /**
   * `true` when the object reacts to collision detection: it has `onCollide`, `onCollideEnd` or
   * `onLeave`, or its class overrides `afterContacts`. While no object of a scene does, the scene
   * skips detection (see {@link CollisionWorld.skipUnused}).
   */
  get usesContacts(): boolean {
    return (
      this.onCollide !== undefined ||
      this.onCollideEnd !== undefined ||
      this.onLeave !== undefined ||
      this.afterContacts !== GameObject.prototype.afterContacts
    );
  }

  /** @internal Engine subclasses advance their own state here (animations). */
  protected stepInternal(_dt: number): void {}

  /** @internal Display interpolation between the previous and current step. */
  interpolate(alpha: number, round: boolean): void {
    const px = this.prevX ?? this.x;
    const py = this.prevY ?? this.y;
    let x = px + (this.x - px) * alpha;
    let y = py + (this.y - py) * alpha;
    const from = this.prevElevation ?? this.elevation;
    if (from !== 0 || this.elevation !== 0) y -= from + (this.elevation - from) * alpha;
    if (round) {
      x = Math.round(x);
      y = Math.round(y);
    }
    // Pixi's own point: what is drawn, leaving the logical position alone.
    super.position.set(x, y);
  }

  /** Removes the object from its scene and frees it. Safe to call more than once. */
  override destroy(options?: DestroyOptions): void {
    if (!this.alive) return;
    this.alive = false;
    this.onDestroy?.();
    for (const behavior of [...this.behaviors]) (behavior as unknown as Behavior).detach(this);
    this.timers.clear();
    this.disposables.dispose();
    this.scene?.forget(this);
    super.destroy(
      typeof options === 'object' ? { children: true, ...options } : { children: true },
    );
  }
}

// Pixi has it on for every container. Here an object asks for it.
GameObject.prototype.cullable = false;
