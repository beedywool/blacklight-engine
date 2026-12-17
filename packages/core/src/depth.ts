import { Container as PixiContainer, Sprite as PixiSprite } from 'pixi.js';
import { GameObject } from './objects/game-object';

/**
 * How a scene layer orders its objects, in `static layerSort`:
 * - `'y'`: by their feet, the lowest edge of their hitbox (else their `y`). Lower on screen is
 *   drawn in front: top-down games.
 * - `'iso'`: by the ground point they stand on, their `y`: isometric and staggered maps.
 * - a function: by the number it returns, smallest at the back.
 *
 * `sortOffset` moves the point of one object, or of a class. `zIndex` comes first: an object with
 * a higher `zIndex` is drawn in front whatever its place.
 */
export type LayerSort = 'y' | 'iso' | ((object: GameObject) => number);

/**
 * A tile drawn on its own in a sorted layer, so objects pass behind and in front of it.
 * @internal
 */
export class DepthTile extends PixiSprite {
  /** Scene y the tile is sorted by. */
  depth = 0;
  /** Height of the ground under it. */
  lift = 0;
  /** Place in its map, row by row: the order of tiles at the same depth. */
  order = 0;
}

interface Key {
  child: PixiContainer;
  z: number;
  depth: number;
  lift: number;
  /** Tiles first, then objects: what stands on a tile is drawn over it. */
  rank: number;
  id: number;
}

/** A total order for everything with an id, so equal depths never depend on the previous frame. */
function compare(a: Key, b: Key): number {
  if (a.z !== b.z) return a.z - b.z;
  if (a.depth !== b.depth) return a.depth < b.depth ? -1 : 1;
  if (a.lift !== b.lift) return a.lift - b.lift;
  return a.rank - b.rank || a.id - b.id;
}

/**
 * A scene layer that orders its children by depth before each frame.
 * @internal
 */
export class DepthLayer extends PixiContainer {
  private keys: Key[] = [];

  constructor(
    label: string,
    readonly sort: LayerSort,
  ) {
    super({ sortableChildren: true, label });
  }

  /** Puts the children in order; costs one pass when nothing changed place. */
  refresh(): void {
    const { children, keys, sort } = this;
    let ordered = true;
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      const key = (keys[i] ??= { child, z: 0, depth: 0, lift: 0, rank: 0, id: 0 });
      key.child = child;
      key.z = child.zIndex;
      if (child instanceof GameObject) {
        key.depth = typeof sort === 'function' ? sort(child) : child.sortDepth(sort);
        key.lift = child.elevation;
        key.rank = 1;
        key.id = child.id;
      } else if (child instanceof DepthTile) {
        key.depth = child.depth;
        key.lift = child.lift;
        key.rank = 0;
        key.id = child.order;
      } else {
        key.depth = child.y;
        key.lift = key.id = 0;
        key.rank = 1;
      }
      if (i > 0 && compare(keys[i - 1]!, key) > 0) ordered = false;
    }
    // Destroyed children must not be kept alive by their keys.
    keys.length = children.length;
    if (ordered) return;
    keys.sort(compare);
    for (let i = 0; i < keys.length; i++) children[i] = keys[i]!.child;
    // What Pixi's own zIndex setter does: the draw list is rebuilt for the next frame.
    if (this.parentRenderGroup) this.parentRenderGroup.structureDidChange = true;
  }
}
