import { DMath } from '../dmath';
import type { GameObject } from '../objects/game-object';
import type { Point, Rect } from '../math';
import {
  collide,
  rayShape,
  shapeBounds,
  translateShape,
  type Penetration,
  type WorldShape,
} from './shapes';
import { SpatialHash } from './spatial-hash';

/** How an object takes part in collisions (`static collision` on the class). */
export interface CollisionSpec {
  /** Collision layer name. @defaultValue `'default'` */
  layer?: string;
  /** Layers this object reports collisions with. @defaultValue every layer */
  mask?: string[];
  /** Blocks objects moving with `move()` or `velocity` whose mask includes this layer. */
  solid?: boolean;
  /**
   * Report `onCollide` / `onCollideEnd` from hitbox overlaps. @defaultValue `true` (physics bodies
   * turn it off: Rapier reports their contacts).
   */
  events?: boolean;
  /** Solid from above only: one-way platforms. */
  jumpThru?: boolean;
  /** Stops at solids when moving. @defaultValue `true` */
  blockedBySolids?: boolean;
}

/**
 * A static source of solid shapes, such as a tilemap layer. Add one to
 * {@link CollisionWorld.providers} to block moving objects with shapes that are not game objects.
 */
export interface SolidProvider {
  /** Solid shapes overlapping `bounds` (scene coordinates); called for every blocked move. */
  solidShapes(bounds: Rect): {
    /** The solid shape in scene coordinates. */
    shape: WorldShape;
    /** Solid from above only (one-way platform). */
    jumpThru: boolean;
  }[];
}

/** One overlap between two objects, passed to `onCollide`. */
export interface Contact {
  /** The object this one overlaps. */
  other: GameObject;
  /** How to push this object out of the other. */
  penetration: Penetration;
}

/** What `scene.raycast()` hit first. */
export interface RaycastHit {
  /** The object hit, or `undefined` for a tilemap solid. */
  object: GameObject | undefined;
  /** Where the segment enters the shape, in scene coordinates. */
  point: Point;
  /** Distance from the start of the segment to `point`, in virtual pixels. */
  distance: number;
}

/** Result of `GameObject.move()`: which axes were blocked and by what. */
export interface MoveResult {
  /** Horizontal movement was stopped by a solid. */
  blockedX: boolean;
  /** Vertical movement was stopped by a solid (landing, hitting a ceiling). */
  blockedY: boolean;
  /** Solid objects touched (tilemaps are not listed). */
  touched: GameObject[];
}

/** A side of the scene bounds or of a shape, as passed to `onLeave`. */
export type Side = 'left' | 'right' | 'top' | 'bottom';

/** Contacts and outside states by object id, from {@link CollisionWorld.capture}. */
export interface CollisionState {
  /** Ongoing overlaps as `[object id, other id, penetration]`. */
  readonly contacts: readonly (readonly [number, number, Penetration])[];
  /** Objects fully outside the scene bounds, as `[object id, side]`. */
  readonly outside: readonly (readonly [number, Side])[];
}

type Contacts = Map<GameObject, Map<GameObject, Penetration>>;

const NO_CONTACTS: ReadonlyMap<GameObject, Penetration> = new Map();

/** A solid object that can block a mover, where it is during that move. */
interface Solid {
  object: GameObject;
  shape: WorldShape;
  bounds: Rect;
}

/** `true` when two rectangles are more than `gap` apart. */
function apart(a: Rect, b: Rect, gap = 0): boolean {
  return (
    b.x > a.x + a.width + gap ||
    b.x + b.width < a.x - gap ||
    b.y > a.y + a.height + gap ||
    b.y + b.height < a.y - gap
  );
}

/** Closer than this, the exact test decides: the edges of the rectangles are rounded. */
const ROUNDING = 0.01;

/**
 * Collision detection for one scene: overlap events, solid movement, queries and raycasts. Each
 * scene owns one as `scene.collisions`; games mostly use it through `GameObject.move()`,
 * `onCollide`, `scene.query()` and `scene.raycast()`.
 *
 * @example
 * ```ts
 * // Inside a scene: everything an explosion at (x, y) touches.
 * const hit = this.collisions.query({ kind: 'circle', x, y, radius: 64 }, (o) => o.is('enemy'));
 * for (const enemy of hit) enemy.destroy();
 * ```
 */
export class CollisionWorld {
  private readonly layerBits = new Map<string, number>([['default', 1]]);
  private readonly hash = new SpatialHash<GameObject>(128);
  private contacts: Contacts = new Map();
  /** The contacts of the step before last: the next step fills them again, to make no garbage. */
  private spare: Contacts = new Map();
  private readonly freeMaps: Map<GameObject, Penetration>[] = [];
  private readonly bodies: GameObject[] = [];
  private readonly shapes: WorldShape[] = [];
  private readonly areas: Rect[] = [];
  private readonly outside = new Map<GameObject, Side>();
  /** Static solids that are not game objects (tilemap layers add themselves). */
  readonly providers = new Set<SolidProvider>();
  /**
   * Skips detection in steps where no object {@link GameObject.usesContacts | uses contacts} and
   * the scene is not synced (rollback saves contacts). Contacts asked for after skipped steps
   * (`contactsOf`, `object.contacts`) are detected then, at the objects' current places, and
   * detection runs every step from then on; `capture()` keeps none. Set it to `false` to always
   * detect.
   */
  skipUnused = true;
  /** The last steps were skipped: `contacts` is out of date. */
  private stale = false;
  /** Contacts were asked for: detection no longer skips. */
  private queried = false;

  constructor(private readonly objects: () => Iterable<GameObject>) {}

  /** Bit of a named layer, allocated on first use (up to 31 layers). */
  layerBit(name: string): number {
    let bit = this.layerBits.get(name);
    if (bit === undefined) {
      if (this.layerBits.size >= 31)
        throw new Error(`Too many collision layers (31 max); "${name}" is one too many.`);
      bit = 1 << this.layerBits.size;
      this.layerBits.set(name, bit);
    }
    return bit;
  }

  private maskBits(object: GameObject): number {
    const mask = object.collision.mask;
    if (!mask) return ~0;
    let bits = 0;
    for (const name of mask) bits |= this.layerBit(name);
    return bits;
  }

  /** `a` reports collisions with `b`: `b`'s layer is in `a`'s mask. */
  private listens(a: GameObject, b: GameObject): boolean {
    return (this.maskBits(a) & this.layerBit(b.collision.layer ?? 'default')) !== 0;
  }

  private interacts(a: GameObject, b: GameObject): boolean {
    return this.listens(a, b) || this.listens(b, a);
  }

  /**
   * Detects overlaps, then calls `onCollide` for new contacts, `onCollideEnd` for ended ones and
   * `onLeave` for objects that went fully outside `bounds`.
   *
   * @param synced - The scene is simulated by several machines: never skip (see {@link skipUnused}).
   */
  step(bounds: Rect, synced = false): void {
    if (this.skipUnused && !synced && !this.queried && !this.needed()) {
      // An object that reacts later sees the contacts it is in as new ones.
      if (!this.stale) this.swap(this.spare);
      this.stale = true;
      return;
    }
    this.stale = false;
    const current = this.detect();
    const { hash, bodies, shapes, areas } = this;
    const began: [GameObject, GameObject, Penetration][] = [];
    const ended: [GameObject, GameObject][] = [];
    for (const [a, map] of current) {
      const before = this.contacts.get(a);
      for (const [b, p] of map) if (!before?.has(b)) began.push([a, b, p]);
    }
    for (const [a, map] of this.contacts) {
      const now = current.get(a);
      for (const b of map.keys()) if (!now?.has(b)) ended.push([a, b]);
    }
    this.swap(current);

    // Once the game's code has run, an object may be somewhere else than at the start of the step.
    let moved = began.length > 0 || ended.length > 0;
    for (const [a, b, p] of began) {
      if (a.alive && b.alive && a.collision.events !== false && this.listens(a, b)) {
        a.onCollide?.(b, { other: b, penetration: p });
      }
    }
    for (const [a, b] of ended) {
      if (a.alive && a.collision.events !== false && this.listens(a, b)) a.onCollideEnd?.(b);
    }

    for (let i = 0; i < bodies.length; i++) {
      const object = bodies[i]!;
      if (!object.alive) continue;
      const r = moved ? shapeBounds(object.worldShape()!) : areas[i]!;
      const side: Side | undefined =
        r.x + r.width < bounds.x
          ? 'left'
          : r.x > bounds.x + bounds.width
            ? 'right'
            : r.y + r.height < bounds.y
              ? 'top'
              : r.y > bounds.y + bounds.height
                ? 'bottom'
                : undefined;
      const was = this.outside.get(object);
      if (side && !was) {
        this.outside.set(object, side);
        if (object.onLeave) {
          moved = true;
          object.onLeave(side);
        }
      } else if (!side && was) {
        this.outside.delete(object);
      }
    }
    for (const object of bodies) if (object.alive) object.afterContacts();
    // Nothing destroyed is kept alive until the next step.
    hash.clear();
    bodies.length = shapes.length = areas.length = 0;
  }

  /** `true` when an object reacts to this step's detection. */
  private needed(): boolean {
    for (const object of this.objects()) if (object.alive && object.usesContacts) return true;
    return false;
  }

  /**
   * Finds the overlaps at the objects' current places into the spare map, which it returns;
   * `bodies`, `shapes` and `areas` hold the objects with a shape until the caller clears them.
   */
  private detect(): Contacts {
    const { hash, bodies, shapes, areas, freeMaps } = this;
    hash.clear();
    bodies.length = shapes.length = areas.length = 0;
    for (const object of this.objects()) {
      if (!object.alive) continue;
      const shape = object.worldShape();
      if (!shape) continue;
      const area = shapeBounds(shape);
      bodies.push(object);
      shapes.push(shape);
      areas.push(area);
      hash.insert(object, area);
    }

    const current = this.spare;
    const add = (a: GameObject, b: GameObject, p: Penetration) => {
      let map = current.get(a);
      if (!map) current.set(a, (map = freeMaps.pop() ?? new Map()));
      map.set(b, p);
    };
    hash.pairs((a, b, i, j) => {
      if (apart(areas[i]!, areas[j]!, ROUNDING)) return;
      if (!this.interacts(a, b) || a.isAncestorOf(b) || b.isAncestorOf(a)) return;
      const p = collide(shapes[i]!, shapes[j]!);
      if (!p) return;
      add(a, b, p);
      add(b, a, { nx: -p.nx, ny: -p.ny, depth: p.depth });
    });

    return current;
  }

  /** Makes `current` the contacts, recycling the old ones. */
  private swap(current: Contacts): void {
    for (const map of this.contacts.values()) {
      map.clear();
      this.freeMaps.push(map);
    }
    this.contacts.clear();
    this.spare = this.contacts;
    this.contacts = current;
  }

  /** After skipped steps: detects the contacts now, without events, and stops skipping (the game reads them). */
  private refresh(): void {
    if (!this.stale) return;
    this.queried = true;
    this.stale = false;
    this.swap(this.detect());
    this.hash.clear();
    this.bodies.length = this.shapes.length = this.areas.length = 0;
  }

  /** Objects currently overlapping `object`, as of the last step; copy the map to keep it longer. */
  contactsOf(object: GameObject): ReadonlyMap<GameObject, Penetration> {
    this.refresh();
    return this.contacts.get(object) ?? NO_CONTACTS;
  }

  /**
   * Current contacts by object id. Rollback restores them with the objects: otherwise a replayed
   * step would not report `onCollide` for a contact that began in a step that was undone.
   */
  capture(): CollisionState {
    // After skipped steps there are none to keep (nothing reacts to them): detecting here would
    // read the objects' pictures, which a snapshot taken while a scene ends may have freed already.
    const contacts: [number, number, Penetration][] = [];
    for (const [a, map] of this.contacts)
      for (const [b, p] of map) contacts.push([a.id, b.id, { ...p }]);
    return { contacts, outside: [...this.outside].map(([o, side]) => [o.id, side] as const) };
  }

  /** Returns to a state from {@link capture}; `lookup` finds objects by id. */
  restore(state: CollisionState, lookup: (id: number) => GameObject | undefined): void {
    this.stale = false;
    this.contacts.clear();
    this.outside.clear();
    for (const [aId, bId, p] of state.contacts) {
      const a = lookup(aId);
      const b = lookup(bId);
      if (!a || !b) continue;
      let map = this.contacts.get(a);
      if (!map) this.contacts.set(a, (map = new Map()));
      map.set(b, { ...p });
    }
    for (const [id, side] of state.outside) {
      const object = lookup(id);
      if (object) this.outside.set(object, side);
    }
  }

  /** Forgets an object (destroyed). */
  remove(object: GameObject): void {
    // A contact is kept on both sides.
    for (const other of this.contacts.get(object)?.keys() ?? [])
      this.contacts.get(other)?.delete(object);
    this.contacts.delete(object);
    this.outside.delete(object);
  }

  /** Objects whose shape overlaps `shape` right now, optionally filtered. */
  query(shape: WorldShape, filter?: (object: GameObject) => boolean): GameObject[] {
    const out: GameObject[] = [];
    const bounds = shapeBounds(shape);
    for (const object of this.objects()) {
      if (!object.alive || (filter && !filter(object))) continue;
      const other = object.worldShape();
      if (!other) continue;
      if (apart(bounds, shapeBounds(other))) continue;
      if (collide(shape, other)) out.push(object);
    }
    return out;
  }

  /** Objects that can block `mover`. It is the only one that moves during a `move()`. */
  private solidsFor(mover: GameObject): Solid[] {
    const solids: Solid[] = [];
    for (const object of this.objects()) {
      if (
        !(object.collision.solid || object.collision.jumpThru) ||
        object === mover ||
        !object.alive
      )
        continue;
      if (object.isAncestorOf(mover) || mover.isAncestorOf(object) || !this.listens(mover, object))
        continue;
      const shape = object.worldShape();
      if (shape) solids.push({ object, shape, bounds: shapeBounds(shape) });
    }
    return solids;
  }

  /**
   * Solid shapes that block a mover from {@link solidsFor} at its shape translated by (dx, dy).
   * Jump-through solids only block when the mover was above them before moving down.
   */
  private blockers(
    solids: readonly Solid[],
    shape: WorldShape,
    dy: number,
  ): { shape: WorldShape; object?: GameObject }[] {
    const bounds = shapeBounds(shape);
    const result: { shape: WorldShape; object?: GameObject }[] = [];
    const bottomBefore = bounds.y + bounds.height - dy;
    const passes = (solidTop: number, jumpThru: boolean) =>
      !jumpThru || (dy > 0 && bottomBefore <= solidTop + 0.01);
    for (const { object, shape: other, bounds: area } of solids) {
      if (apart(bounds, area, ROUNDING)) continue;
      if (!passes(area.y, !!object.collision.jumpThru && !object.collision.solid)) continue;
      if (collide(shape, other)) result.push({ shape: other, object });
    }
    for (const provider of this.providers) {
      for (const solid of provider.solidShapes(bounds)) {
        if (!passes(shapeBounds(solid.shape).y, solid.jumpThru)) continue;
        if (collide(shape, solid.shape)) result.push({ shape: solid.shape });
      }
    }
    return result;
  }

  /** `true` when `object`'s shape, moved by (dx, dy), would overlap a solid. */
  blockedAt(object: GameObject, dx: number, dy: number): boolean {
    const shape = object.worldShape();
    if (!shape) return false;
    return this.blockers(this.solidsFor(object), translateShape(shape, dx, dy), dy).length > 0;
  }

  /**
   * `true` when a solid that blocks `object` overlaps `shape`, wherever the object is (a cell of a
   * grid, the place a block would be pushed to). One-way platforms do not count.
   */
  occupied(object: GameObject, shape: WorldShape): boolean {
    return this.blockers(this.solidsFor(object), shape, 0).length > 0;
  }

  /**
   * Moves `object` by (dx, dy), stopping at solids. Horizontal movement climbs slopes up to
   * `climb` pixels per pixel moved; `slide` follows slanted walls in both directions, up to that
   * many pixels sideways per pixel moved (the edges of isometric walls). Moves in steps of at most one pixel so fast objects do not
   * tunnel through thin walls.
   */
  move(object: GameObject, dx: number, dy: number, climb = 0, slide = 0): MoveResult {
    const result: MoveResult = { blockedX: false, blockedY: false, touched: [] };
    if (!object.worldShape() || object.collision.blockedBySolids === false) {
      object.x += dx;
      object.y += dy;
      return result;
    }
    const solids = this.solidsFor(object);
    const touch = (hits: { object?: GameObject }[]) => {
      for (const hit of hits)
        if (hit.object && !result.touched.includes(hit.object)) result.touched.push(hit.object);
    };
    const axis = (amount: number, horizontal: boolean) => {
      let remaining = amount;
      while (remaining !== 0) {
        const step = Math.abs(remaining) > 1 ? Math.sign(remaining) : remaining;
        const sx = horizontal ? step : 0;
        const sy = horizontal ? 0 : step;
        const shape = object.worldShape()!;
        const hits = this.blockers(solids, translateShape(shape, sx, sy), sy);
        if (hits.length === 0) {
          object.x += sx;
          object.y += sy;
          remaining -= step;
          continue;
        }
        if (horizontal && climb > 0) {
          let climbed = false;
          for (let up = 1; up <= Math.ceil(climb * Math.abs(step)); up++) {
            if (this.blockers(solids, translateShape(shape, sx, -up), -up).length === 0) {
              object.x += sx;
              object.y -= up;
              remaining -= step;
              climbed = true;
              break;
            }
          }
          if (climbed) continue;
        }
        if (slide > 0) {
          const around = this.slideOffset(solids, shape, sx, sy, slide * Math.abs(step));
          if (around !== undefined) {
            object.x += sx + (horizontal ? 0 : around);
            object.y += sy + (horizontal ? around : 0);
            remaining -= step;
            continue;
          }
        }
        // Close the gap to the solid: exactly for boxes, by bisection for other shapes.
        const contact = this.contactDistance(solids, shape, hits, sx, sy);
        object.x += horizontal ? contact : 0;
        object.y += horizontal ? 0 : contact;
        touch(hits);
        if (horizontal) result.blockedX = true;
        else result.blockedY = true;
        return;
      }
    };
    axis(dx, true);
    axis(dy, false);
    return result;
  }

  /** Smallest sideways offset, in quarters of `most`, that lets one step pass along a wall. */
  private slideOffset(
    solids: readonly Solid[],
    shape: WorldShape,
    sx: number,
    sy: number,
    most: number,
  ): number | undefined {
    for (let part = 1; part <= 4; part++) {
      for (const offset of [(most * part) / 4, (-most * part) / 4]) {
        const ox = sx === 0 ? offset : sx;
        const oy = sx === 0 ? sy : offset;
        if (this.blockers(solids, translateShape(shape, ox, oy), oy).length === 0) return offset;
      }
    }
    return undefined;
  }

  /** Signed distance (along the step) the mover can travel before touching the blockers. */
  private contactDistance(
    solids: readonly Solid[],
    shape: WorldShape,
    hits: { shape: WorldShape }[],
    sx: number,
    sy: number,
  ): number {
    const step = sx !== 0 ? sx : sy;
    if (shape.kind === 'box' && hits.every((h) => h.shape.kind === 'box')) {
      const r = shape.rect;
      let allowed = Math.abs(step);
      for (const hit of hits) {
        const b = (hit.shape as { rect: Rect }).rect;
        const gap =
          sx > 0
            ? b.x - (r.x + r.width)
            : sx < 0
              ? r.x - (b.x + b.width)
              : sy > 0
                ? b.y - (r.y + r.height)
                : r.y - (b.y + b.height);
        allowed = Math.min(allowed, Math.max(0, gap));
      }
      return Math.sign(step) * allowed;
    }
    let low = 0;
    let high = 1;
    for (let i = 0; i < 10; i++) {
      const mid = (low + high) / 2;
      if (this.blockers(solids, translateShape(shape, sx * mid, sy * mid), sy * mid).length === 0)
        low = mid;
      else high = mid;
    }
    return step * low;
  }

  /**
   * First object or solid hit by the segment from `from` to `to`.
   *
   * @param filter - Objects to consider; solids from tilemaps are always considered.
   */
  raycast(
    from: Point,
    to: Point,
    filter?: (object: GameObject) => boolean,
  ): RaycastHit | undefined {
    const length = DMath.hypot(to.x - from.x, to.y - from.y);
    if (length === 0) return undefined;
    const dx = (to.x - from.x) / length;
    const dy = (to.y - from.y) / length;
    let best: RaycastHit | undefined;
    const consider = (shape: WorldShape, object: GameObject | undefined) => {
      const t = rayShape(from.x, from.y, dx, dy, length, shape);
      if (t !== undefined && (!best || t < best.distance)) {
        best = { object, distance: t, point: { x: from.x + dx * t, y: from.y + dy * t } };
      }
    };
    for (const object of this.objects()) {
      if (!object.alive || (filter && !filter(object))) continue;
      const shape = object.worldShape();
      if (shape) consider(shape, object);
    }
    const area = {
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
      width: Math.abs(to.x - from.x),
      height: Math.abs(to.y - from.y),
    };
    for (const provider of this.providers)
      for (const solid of provider.solidShapes(area)) consider(solid.shape, undefined);
    return best;
  }
}
