import { shapeBounds } from '../collision/shapes';
import { DMath } from '../dmath';
import type { GameObject } from '../objects/game-object';
import { clamp, type Point, type Rect } from '../math';
import type { ActionName } from '../register';
import { Behavior } from './behavior';
import type { Facing } from './facing';
import { hitTest } from './pointer';

/** Options of {@link Interactable} (`behaviors.interactable`). */
export interface InteractableOptions {
  /** Used by `by`: open the door, read the sign. */
  onInteract: (object: GameObject, by: GameObject) => void;
  /** Became what `by` would use now: show a prompt, an outline. */
  onFocus?: (object: GameObject, by: GameObject) => void;
  /** Is no longer what `by` would use. */
  onBlur?: (object: GameObject, by: GameObject) => void;
  /** Reach of this object in px, instead of the interactor's `range`. */
  range?: number;
}

/**
 * Makes an object usable by the one that has {@link Interactor}. Turn it off with
 * `enabled = false` (an opened chest).
 *
 * @example
 * ```ts
 * import { Sprite, behaviors } from '@blacklight/core';
 *
 * export class Chest extends Sprite {
 *   static behaviors = [
 *     behaviors.interactable({ onInteract: (chest) => (chest as Chest).open() }),
 *   ];
 *   open() {
 *     this.behavior('interactable')!.enabled = false;
 *     this.play('open');
 *   }
 * }
 * ```
 */
export class Interactable extends Behavior<InteractableOptions> {
  readonly name = 'interactable';

  /** Uses the object now, as if `by` had pressed the action (a script, a test). */
  interact(by: GameObject): void {
    this.options.onInteract(this.object, by);
  }
}

/** Options of {@link Interactor} (`behaviors.interactor`). */
export interface InteractorOptions {
  /**
   * Action that uses the object in front.
   * @defaultValue `'interact'` when the game has that action, else `'action'`
   */
  action?: ActionName;
  /** Longest gap in px between the two hitboxes. @defaultValue `24` */
  range?: number;
  /** Width of the view in degrees: objects outside it are not in front. @defaultValue `120` */
  arc?: number;
  /**
   * Direction the object looks in. By default the `facing` of its movement behavior, else the
   * direction it last moved in.
   */
  facing?: (object: GameObject) => Point;
  /** A click or a tap on an object in range uses it, in front or not. @defaultValue `true` */
  pointer?: boolean;
}

const DIAGONAL = Math.SQRT1_2;
const DIRECTIONS: Record<Facing, Point> = {
  right: { x: 1, y: 0 },
  downright: { x: DIAGONAL, y: DIAGONAL },
  down: { x: 0, y: 1 },
  downleft: { x: -DIAGONAL, y: DIAGONAL },
  left: { x: -1, y: 0 },
  upleft: { x: -DIAGONAL, y: -DIAGONAL },
  up: { x: 0, y: -1 },
  upright: { x: DIAGONAL, y: -DIAGONAL },
};

function boundsOf(object: GameObject): Rect {
  const shape = object.worldShape();
  if (shape) return shapeBounds(shape);
  const { x, y } = object.sceneTransform();
  return { x, y, width: 0, height: 0 };
}

/**
 * Lets an object (the player) use {@link Interactable} objects: the nearest one in front of it
 * when its player presses the action, or the one clicked or tapped when it is in range. `target`
 * is what the action would use now.
 *
 * Online games turn `pointer` off: the pointer of this machine is not part of the inputs sent to
 * the others.
 *
 * @example
 * ```ts
 * import { Interactor, Sprite, behaviors } from '@blacklight/core';
 *
 * export class Hero extends Sprite {
 *   static behaviors = [
 *     behaviors.eightDirections({ speed: 160 }),
 *     behaviors.interactor({ range: 20 }),
 *   ];
 *   update() {
 *     const target = this.behavior(Interactor)!.target; // show "E: open" over it
 *   }
 * }
 * ```
 */
export class Interactor extends Behavior<InteractorOptions> {
  readonly name = 'interactor';
  /** Object the action would use now. */
  target: GameObject | undefined;
  private look: Point = { x: 0, y: 1 };

  /** Direction the object looks in, length 1. */
  get direction(): Point {
    const { object } = this;
    let look = this.options.facing?.(object);
    if (!look) {
      for (const behavior of object.behaviors) {
        const { facing } = behavior as { facing?: unknown };
        if (typeof facing === 'string' && facing in DIRECTIONS) return DIRECTIONS[facing as Facing];
      }
      if (object.velocity.x !== 0 || object.velocity.y !== 0)
        look = { x: object.velocity.x, y: object.velocity.y };
    }
    const length = look ? DMath.hypot(look.x, look.y) : 0;
    if (look && length > 0) this.look = { x: look.x / length, y: look.y / length };
    return this.look;
  }

  override update(object: GameObject): void {
    const aimed = this.nearest();
    if (aimed !== this.target) {
      const before = this.target;
      this.target = aimed;
      if (before?.alive) before.behavior(Interactable)?.options.onBlur?.(before, object);
      aimed?.behavior(Interactable)!.options.onFocus?.(aimed, object);
    }
    const { input } = object.game;
    const action = this.options.action ?? (input.hasAction('interact') ? 'interact' : 'action');
    if (object.input.pressed(action as ActionName)) {
      this.target?.behavior(Interactable)!.interact(object);
      return;
    }
    if (this.options.pointer === false || input.blocked) return;
    const pointer = object.scene.pointer;
    if (!pointer.pressed) return;
    const { x, y } = boundsCenter(object);
    let clicked: { other: GameObject; gap: number } | undefined;
    for (const { other, reach } of this.candidates()) {
      if (!hitTest(other, pointer)) continue;
      const { gap } = measure(boundsOf(object), boundsOf(other), x, y);
      if (gap <= reach && (!clicked || gap < clicked.gap)) clicked = { other, gap };
    }
    clicked?.other.behavior(Interactable)!.interact(object);
  }

  override detach(object: GameObject): void {
    const { target } = this;
    this.target = undefined;
    if (target?.alive) target.behavior(Interactable)?.options.onBlur?.(target, object);
  }

  /** Objects that can be used, in spawn order. */
  private candidates(): { other: GameObject; reach: number }[] {
    const out: { other: GameObject; reach: number }[] = [];
    for (const other of this.object.scene.objects) {
      if (other === this.object || !other.alive) continue;
      const usable = other.behavior(Interactable);
      if (usable?.enabled)
        out.push({ other, reach: usable.options.range ?? this.options.range ?? 24 });
    }
    return out;
  }

  /** The nearest usable object in front; the first spawned among equals. */
  private nearest(): GameObject | undefined {
    const { object, direction } = this;
    const mine = boundsOf(object);
    const { x, y } = boundsCenter(object);
    const narrowest = DMath.cos((((this.options.arc ?? 120) / 2) * Math.PI) / 180);
    let best: { other: GameObject; gap: number; off: number } | undefined;
    for (const { other, reach } of this.candidates()) {
      const { gap, dx, dy } = measure(mine, boundsOf(other), x, y);
      if (gap > reach) continue;
      const length = DMath.hypot(dx, dy);
      // Standing on it (a lever in the floor) is in front of it.
      const ahead = length === 0 ? 1 : (dx * direction.x + dy * direction.y) / length;
      if (ahead < narrowest - 1e-9) continue;
      const off = 1 - ahead;
      if (!best || gap < best.gap || (gap === best.gap && off < best.off))
        best = { other, gap, off };
    }
    return best?.other;
  }
}

function boundsCenter(object: GameObject): Point {
  const { x, y, width, height } = boundsOf(object);
  return { x: x + width / 2, y: y + height / 2 };
}

/** Gap between two rectangles, and the way from (x, y) to the nearest point of the second. */
function measure(a: Rect, b: Rect, x: number, y: number): { gap: number; dx: number; dy: number } {
  const gapX = Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width));
  const gapY = Math.max(0, b.y - (a.y + a.height), a.y - (b.y + b.height));
  return {
    gap: DMath.hypot(gapX, gapY),
    dx: clamp(x, b.x, b.x + b.width) - x,
    dy: clamp(y, b.y, b.y + b.height) - y,
  };
}
