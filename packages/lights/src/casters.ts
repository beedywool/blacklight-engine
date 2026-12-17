import {
  TilemapLayer,
  TriggerZone,
  type GameObject,
  type Rect,
  type Scene,
} from '@blacklight/core';
import type { Container } from 'pixi.js';
import {
  circleTouchesRect,
  cornerEdges,
  edgeSide,
  insideCorners,
  mergeEdges,
  shapeCorners,
  type Edge,
  type LightPoint,
} from './geometry';
import { Light } from './light';
import { TileEdges } from './tiles';

/** Tag of objects that make no shadow; tags are saved with the object. */
const NO_SHADOW = 'no-shadow';

/**
 * Turns the shadow of one object or tile layer off or on again. For a whole class, write
 * `static castsShadow = false` in it. The choice is saved with the object in snapshots (as the tag
 * `no-shadow`).
 *
 * @example
 * ```ts
 * import { setCastsShadow } from '@blacklight/lights';
 *
 * setCastsShadow(this.spawn(TilemapLayer, { map: fence }), false);
 * ```
 */
export function setCastsShadow(object: GameObject, casts: boolean): void {
  if (casts) object.tags.delete(NO_SHADOW);
  else object.tags.add(NO_SHADOW);
}

/** `true` when the object's class and tags let it make a shadow. */
export function castsShadow(object: GameObject): boolean {
  return (
    !object.tags.has(NO_SHADOW) &&
    (object.constructor as { castsShadow?: boolean }).castsShadow !== false
  );
}

/** Where something is drawn, in scene coordinates. */
export interface Drawn {
  /** Position on screen: between two steps, height included. */
  x: number;
  y: number;
  /** Direction it points to, in radians. */
  rotation: number;
  /** Height above the ground of it and its parents. */
  elevation: number;
  /** Opacity with its parents'. */
  alpha: number;
}

/**
 * Where an object is drawn, through its parents and its layer, or `undefined` when it is hidden or
 * outside the world (the HUD).
 */
export function drawnAt(object: GameObject, world: Container): Drawn | undefined {
  let x = 0;
  let y = 0;
  let dx = 1;
  let dy = 0;
  let elevation = 0;
  let alpha = 1;
  for (let node: Container = object; node !== world; node = node.parent) {
    if (!node.visible || !node.parent) return undefined;
    node.updateLocalTransform();
    const m = node.localTransform;
    [x, y] = [m.a * x + m.c * y + m.tx, m.b * x + m.d * y + m.ty];
    [dx, dy] = [m.a * dx + m.c * dy, m.b * dx + m.d * dy];
    alpha *= node.alpha;
    // How far up this parent chain is drawn; parents are not scaled in practice when raised.
    elevation += (node as { elevation?: number }).elevation ?? 0;
  }
  return { x, y, rotation: Math.atan2(dy, dx), elevation, alpha };
}

/** A hitbox that blocks light. */
interface ObjectCaster {
  object: GameObject | undefined;
  corners: LightPoint[];
  edges: Edge[];
  bounds: Rect;
}

function boundsOf(corners: readonly LightPoint[]): Rect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const p of corners) {
    left = Math.min(left, p.x);
    right = Math.max(right, p.x);
    top = Math.min(top, p.y);
    bottom = Math.max(bottom, p.y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Which hitboxes make shadows; see `casters` in `LightingOptions`. */
export type CasterChoice = 'hitboxes' | 'solids';

/** What blocks light in a scene at one moment, and the edges that matter for one light. */
export class Casters {
  private objects: ObjectCaster[] = [];
  private readonly layers = new Map<TilemapLayer, TileEdges>();
  private placed: {
    tiles: TileEdges;
    at: { x: number; y: number; scaleX: number; scaleY: number };
  }[] = [];
  private loose: Edge[] = [];

  constructor(
    private readonly scene: Scene<never>,
    private readonly choice: CasterChoice,
    private readonly lit: (container: Container) => boolean,
  ) {}

  /**
   * Looks at the scene again. `drawn` places casters where the frame shows them; otherwise they are
   * at their exact position in the game's logic.
   */
  refresh(area: Rect, drawn: boolean): void {
    const { scene } = this;
    this.objects = [];
    this.placed = [];
    for (const object of scene.objects) {
      if (!object.alive || object.hitbox === 'none' || object instanceof Light) continue;
      // Zones and other hitboxes without an image are not things one sees.
      if (object instanceof TriggerZone || object.children.length === 0) continue;
      if (this.choice === 'solids' && !object.collision.solid) continue;
      if (!castsShadow(object) || !this.shown(object)) continue;
      const shape = object.worldShape();
      if (!shape) continue;
      let corners = shapeCorners(shape);
      if (drawn) {
        const from = drawnAt(object, scene.world);
        if (!from) continue;
        const t = object.sceneTransform();
        const dx = from.x - t.x;
        const dy = from.y + from.elevation - t.y;
        if (dx !== 0 || dy !== 0) corners = corners.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      }
      const bounds = boundsOf(corners);
      if (
        bounds.x > area.x + area.width ||
        bounds.y > area.y + area.height ||
        bounds.x + bounds.width < area.x ||
        bounds.y + bounds.height < area.y
      )
        continue;
      this.objects.push({ object, corners, edges: cornerEdges(corners), bounds });
    }
    const loose: LightPoint[][] = [];
    for (const provider of scene.collisions.providers) {
      if (provider instanceof TilemapLayer) {
        if (!castsShadow(provider)) continue;
        const { x, y, scaleX, scaleY } = provider.sceneTransform();
        let at = { x, y, scaleX, scaleY };
        // A hidden collision layer still blocks light, where its logic is.
        const from = drawn ? drawnAt(provider, scene.world) : undefined;
        if (from) at = { ...at, x: from.x, y: from.y + from.elevation };
        this.placed.push({ tiles: this.tiles(provider), at });
      } else {
        for (const solid of provider.solidShapes(area))
          if (!solid.jumpThru) loose.push(shapeCorners(solid.shape));
      }
    }
    this.loose = mergeEdges(loose);
    for (const layer of this.layers.keys()) if (!layer.alive) this.layers.delete(layer);
  }

  private tiles(layer: TilemapLayer): TileEdges {
    let tiles = this.layers.get(layer);
    if (!tiles) this.layers.set(layer, (tiles = new TileEdges(layer)));
    return tiles;
  }

  /** Visible, not see-through, and in a lit layer. */
  private shown(object: GameObject): boolean {
    for (let node: Container | null = object; node; node = node.parent) {
      if (!node.visible || node.alpha === 0) return false;
      if (node.parent === this.scene.world) return this.lit(node);
    }
    return false;
  }

  /**
   * Edges that hide things from a light at (x, y). With `lit`, shadows start behind what blocks the
   * light, so walls and characters are lit; without, they start at its near side.
   *
   * What the light is attached to does not block it, nor any hitbox it is inside of: a lantern
   * carried by the player shines past the player.
   */
  edgesFor(light: GameObject, x: number, y: number, radius: number, lit: boolean): Edge[] {
    const out: Edge[] = [];
    const side = lit ? -1 : 1;
    for (const caster of this.objects) {
      if (!circleTouchesRect(x, y, radius, caster.bounds)) continue;
      if (caster.object?.isAncestorOf(light) || insideCorners(caster.corners, x, y)) continue;
      for (const edge of caster.edges) if (edgeSide(edge, x, y) === side) out.push(edge);
    }
    const area = { x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 };
    for (const { tiles, at } of this.placed) {
      const cell = tiles.layer.grid.cellAt((x - at.x) / at.scaleX, (y - at.y) / at.scaleY);
      // A torch on a wall tile lights the room: its light leaves the wall and stops at the next.
      const inside = tiles.layer.isSolid(cell.column, cell.row);
      for (const edge of tiles.edges(area, at))
        if (edgeSide(edge, x, y) === (inside ? 1 : side)) out.push(edge);
    }
    for (const edge of this.loose) if (edgeSide(edge, x, y) === side) out.push(edge);
    return out.filter((e) => {
      // Edges whose bounds miss the light's square cannot hide anything it reaches.
      return (
        Math.min(e.ax, e.bx) < x + radius &&
        Math.max(e.ax, e.bx) > x - radius &&
        Math.min(e.ay, e.by) < y + radius &&
        Math.max(e.ay, e.by) > y - radius
      );
    });
  }
}
