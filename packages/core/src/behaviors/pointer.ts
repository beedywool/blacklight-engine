import { DMath } from '../dmath';
import { Graphics as PixiGraphics } from 'pixi.js';
import { collide } from '../collision/shapes';
import type { GameObject } from '../objects/game-object';
import { clamp, type Point, type Rect } from '../math';
import type { ActionName } from '../register';
import { Behavior } from './behavior';

/** `true` when the object sits in the scene's HUD (screen space). */
function inHud(object: GameObject): boolean {
  for (let node = object.parent; node; node = node.parent)
    if (node === object.scene.hud) return true;
  return false;
}

/**
 * Pointer position in the object's coordinate space (screen for HUD objects, world otherwise),
 * with the button state. Pointer behaviors use it; call it in custom behaviors that must work in
 * both the world and the HUD.
 *
 * @example
 * ```ts
 * import { hitTest, pointerFor } from '@blacklight/core';
 *
 * // In update(): highlight while the pointer is over the button.
 * const p = pointerFor(this);
 * this.alpha = hitTest(this, p) ? 1 : 0.7;
 * ```
 */
export function pointerFor(object: GameObject): Point & {
  /** A button or finger is held. */
  down: boolean;
  /** Went down this step. */
  pressed: boolean;
  /** Went up this step. */
  released: boolean;
} {
  const p = object.scene.pointer;
  return inHud(object)
    ? { ...p.screen, down: p.down, pressed: p.pressed, released: p.released }
    : p;
}

/**
 * `true` when `point` (scene space) is inside the object's hitbox, or its display bounds without
 * one.
 *
 * @example
 * ```ts
 * import { hitTest } from '@blacklight/core';
 *
 * // Inside a scene: the cards under the pointer.
 * const under = this.findAll('card').filter((card) => hitTest(card, this.pointer));
 * ```
 */
export function hitTest(object: GameObject, point: Point): boolean {
  // The hitbox is on the ground; a raised object is drawn above it, and that is what is clicked.
  let raised = object.elevation;
  for (let node = object.parent; node; node = node.parent)
    raised += (node as { elevation?: number }).elevation ?? 0;
  if (raised !== 0) point = { x: point.x, y: point.y + raised };
  const shape = object.worldShape();
  if (shape)
    return (
      collide(
        { kind: 'box', rect: { x: point.x, y: point.y, width: 0.01, height: 0.01 } },
        shape,
      ) !== undefined
    );
  const t = object.sceneTransform();
  const cos = DMath.cos(-t.rotation);
  const sin = DMath.sin(-t.rotation);
  const dx = point.x - t.x;
  const dy = point.y - t.y;
  const local = { x: (dx * cos - dy * sin) / t.scaleX, y: (dx * sin + dy * cos) / t.scaleY };
  return object.getLocalBounds().rectangle.contains(local.x, local.y);
}

/** Options of {@link PointerBehavior} (`behaviors.pointer`). */
export interface PointerOptions {
  /** A button or finger went down on the object. */
  onDown?: (object: GameObject) => void;
  /** The button or finger that went down on the object went up (anywhere). */
  onUp?: (object: GameObject) => void;
  /** Down and up on the object. */
  onClick?: (object: GameObject) => void;
  /** The pointer moved over the object. */
  onEnter?: (object: GameObject) => void;
  /** The pointer left the object. */
  onLeave?: (object: GameObject) => void;
  /** Drag the object with the pointer. */
  draggable?: boolean;
}

/**
 * Click, hover and drag on an object with mouse or touch.
 *
 * @example
 * ```ts
 * import { Sprite, behaviors } from '@blacklight/core';
 *
 * export class PlayButton extends Sprite {
 *   static behaviors = [
 *     behaviors.pointer({
 *       onEnter: (button) => button.scale.set(1.1),
 *       onLeave: (button) => button.scale.set(1),
 *       onClick: (button) => button.game.goto('level-1'),
 *     }),
 *   ];
 * }
 * ```
 */
export class PointerBehavior extends Behavior<PointerOptions> {
  readonly name: string = 'pointer';
  /** The pointer is over the object. */
  hovered = false;
  /** A press started on the object and is not released yet. */
  pressed = false;
  /** The object follows the pointer (`draggable`). */
  dragging = false;
  private grab: Point = { x: 0, y: 0 };

  override update(object: GameObject): void {
    const p = pointerFor(object);
    const over = hitTest(object, p);
    if (over !== this.hovered) {
      this.hovered = over;
      (over ? this.options.onEnter : this.options.onLeave)?.(object);
    }
    if (p.pressed && over) {
      this.pressed = true;
      this.grab = { x: object.x - p.x, y: object.y - p.y };
      this.dragging = !!this.options.draggable;
      this.options.onDown?.(object);
      this.dragStart(object);
    }
    if (this.dragging && p.down) {
      object.x = p.x + this.grab.x;
      object.y = p.y + this.grab.y;
      this.dragMove(object);
    }
    if (p.released && this.pressed) {
      this.pressed = false;
      this.options.onUp?.(object);
      if (over) this.options.onClick?.(object);
      if (this.dragging) {
        this.dragging = false;
        this.dragEnd(object);
      }
    }
  }

  /** Subclass hook: a drag started. */
  protected dragStart(_object: GameObject): void {}
  /** Subclass hook: the dragged object moved with the pointer. */
  protected dragMove(_object: GameObject): void {}
  /** Subclass hook: the drag ended. */
  protected dragEnd(_object: GameObject): void {}
}

/** Options of {@link DragAndDrop} (`behaviors.dragAndDrop`). */
export interface DragDropOptions {
  /** Snap to a grid of this size, or to the nearest of these points. */
  snap?: number | Point[];
  /** Snap points only attract within this distance. @defaultValue `Infinity` */
  snapRadius?: number;
  /** Keep the object inside this area. */
  bounds?: Rect;
  /** Objects with this name or tag accept drops; the object returns to its start otherwise. */
  dropOn?: string;
  /** Called after a drop, with the accepting object (`undefined` without `dropOn` or a target). */
  onDrop?: (object: GameObject, target: GameObject | undefined) => void;
}

/**
 * Drag objects and drop them on a grid, on snap points or on targets (inventories, puzzles).
 *
 * @example
 * ```ts
 * import { Sprite, behaviors } from '@blacklight/core';
 *
 * export class Gem extends Sprite {
 *   static behaviors = [
 *     behaviors.dragAndDrop({ dropOn: 'slot', onDrop: (gem, slot) => slot && gem.destroy() }),
 *   ];
 * }
 * ```
 */
export class DragAndDrop extends PointerBehavior {
  override readonly name = 'dragAndDrop';
  private start: Point = { x: 0, y: 0 };
  private readonly drop: DragDropOptions;

  constructor(options: DragDropOptions) {
    super({ draggable: true });
    this.drop = options;
  }

  protected override dragStart(object: GameObject): void {
    this.start = { x: object.x, y: object.y };
    object.zIndex += 1000;
  }

  protected override dragMove(object: GameObject): void {
    const b = this.drop.bounds;
    if (!b) return;
    object.x = clamp(object.x, b.x, b.x + b.width);
    object.y = clamp(object.y, b.y, b.y + b.height);
  }

  protected override dragEnd(object: GameObject): void {
    object.zIndex -= 1000;
    const { snap, snapRadius = Infinity, dropOn } = this.drop;
    if (typeof snap === 'number') {
      object.x = Math.round(object.x / snap) * snap;
      object.y = Math.round(object.y / snap) * snap;
    } else if (snap && snap.length > 0) {
      let best: Point | undefined;
      let bestDistance = snapRadius;
      for (const point of snap) {
        const d = DMath.hypot(point.x - object.x, point.y - object.y);
        if (d <= bestDistance) [best, bestDistance] = [point, d];
      }
      if (best) {
        object.x = best.x;
        object.y = best.y;
      }
    }
    let target: GameObject | undefined;
    if (dropOn) {
      target = object.scene
        .findAll(dropOn)
        .find((o) => o !== object && hitTest(o, { x: object.x, y: object.y }));
      if (!target) {
        object.x = this.start.x;
        object.y = this.start.y;
      }
    }
    this.drop.onDrop?.(object, target);
  }
}

/** Options of {@link VirtualJoystick} (`behaviors.virtualJoystick`). */
export interface JoystickOptions {
  /** Knob travel radius in virtual px. @defaultValue `90` */
  radius?: number;
  /** Screen area where a touch starts the joystick. @defaultValue the left half */
  zone?: Rect;
  /** Actions set while pushed. @defaultValue left/right/up/down */
  actions?: {
    /** @defaultValue `'left'` */
    left?: ActionName;
    /** @defaultValue `'right'` */
    right?: ActionName;
    /** @defaultValue `'up'` */
    up?: ActionName;
    /** @defaultValue `'down'` */
    down?: ActionName;
  };
  /** Player whose actions it drives. @defaultValue `1` */
  player?: number;
  /** Show the joystick at its rest position when not touched. @defaultValue `false` */
  alwaysVisible?: boolean;
}

/**
 * On-screen joystick for touch screens: put it on an object in the `'hud'` layer. It feeds the
 * same actions as the keyboard and gamepads, so movement behaviors work unchanged.
 *
 * @example
 * ```ts
 * import { Container, behaviors } from '@blacklight/core';
 *
 * export class TouchStick extends Container {
 *   static behaviors = [behaviors.virtualJoystick({ radius: 80 })];
 * }
 * // In the scene: this.spawn(TouchStick, { layer: 'hud', x: 200, y: 900 });
 * ```
 */
export class VirtualJoystick extends Behavior<JoystickOptions> {
  readonly name = 'virtualJoystick';
  /** Current direction, length 0–1. */
  readonly value: Point = { x: 0, y: 0 };
  private touch: number | undefined;
  private origin: Point = { x: 0, y: 0 };
  private rest: Point = { x: 0, y: 0 };
  private readonly base = new PixiGraphics();
  private readonly knob = new PixiGraphics();

  override attach(object: GameObject): void {
    super.attach(object);
    const radius = this.options.radius ?? 90;
    this.base
      .circle(0, 0, radius)
      .fill({ color: 0xffffff, alpha: 0.12 })
      .stroke({ color: 0xffffff, alpha: 0.4, width: 3 });
    this.knob.circle(0, 0, radius * 0.45).fill({ color: 0xffffff, alpha: 0.5 });
    object.addChild(this.base, this.knob);
    object.visible = !!this.options.alwaysVisible;
    this.rest = { x: object.x, y: object.y };
  }

  override detach(object: GameObject): void {
    this.release(object);
    this.base.destroy();
    this.knob.destroy();
  }

  override update(object: GameObject): void {
    const { touches } = object.game.input;
    const zone = this.options.zone ?? {
      x: 0,
      y: 0,
      width: object.scene.width / 2,
      height: object.scene.height,
    };
    if (this.touch === undefined) {
      for (const [id, point] of touches) {
        if (
          point.x >= zone.x &&
          point.x <= zone.x + zone.width &&
          point.y >= zone.y &&
          point.y <= zone.y + zone.height
        ) {
          this.touch = id;
          this.origin = { ...point };
          object.x = point.x;
          object.y = point.y;
          object.visible = true;
          break;
        }
      }
    }
    const point = this.touch !== undefined ? touches.get(this.touch) : undefined;
    if (!point) {
      if (this.touch !== undefined) this.release(object);
      return;
    }
    const radius = this.options.radius ?? 90;
    let dx = (point.x - this.origin.x) / radius;
    let dy = (point.y - this.origin.y) / radius;
    const length = DMath.hypot(dx, dy);
    if (length > 1) {
      dx /= length;
      dy /= length;
    }
    this.value.x = dx;
    this.value.y = dy;
    this.knob.position.set(dx * radius, dy * radius);
    this.setActions(object, dx, dy);
  }

  private release(object: GameObject): void {
    this.touch = undefined;
    this.value.x = this.value.y = 0;
    this.knob.position.set(0, 0);
    this.setActions(object, 0, 0);
    object.visible = !!this.options.alwaysVisible;
    object.teleport(this.rest.x, this.rest.y);
  }

  private setActions(object: GameObject, dx: number, dy: number): void {
    const a = this.options.actions ?? {};
    const virtual = object.game.input.player(this.options.player ?? 1).virtual;
    virtual.set(a.left ?? 'left', Math.max(0, -dx));
    virtual.set(a.right ?? 'right', Math.max(0, dx));
    virtual.set(a.up ?? 'up', Math.max(0, -dy));
    virtual.set(a.down ?? 'down', Math.max(0, dy));
  }
}
