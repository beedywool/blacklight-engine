// @blacklight-deterministic
import {
  DMath,
  TilemapLayer,
  collide,
  findPath,
  shapeBounds,
  type Cell,
  type GameObject,
  type Point,
  type Rect,
  type Scene,
  type WorldShape,
} from '@blacklight/core';

/** How an enemy finds its way around walls. */
export interface PathOptions {
  /**
   * Name or tag of the tilemap whose cells it plans on; `false` ignores tilemaps.
   * @defaultValue the first tilemap of the scene, if there is one
   */
  map?: string | false;
  /** Without a tilemap: size of the cells it plans on, in px. @defaultValue half of its body, 24 to 64 */
  cellSize?: number;
  /** Least time between two searches, in ms. @defaultValue `400` */
  every?: number;
}

const AROUND: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

/** A solid object, where it is in this step. */
export interface Solid {
  object: GameObject;
  shape: WorldShape;
  bounds: Rect;
}

/**
 * The solid objects of a scene, measured once a step for all its brains. Nothing is kept from one
 * step to the next: a restored scene must give what the first run gave.
 */
export class Surroundings {
  private known: Solid[] | undefined;
  private stepping = false;

  constructor(private readonly scene: Scene<never>) {}

  /** A brain thinks: until {@link end}, solids are measured once. */
  begin(): void {
    this.stepping = true;
  }

  end(): void {
    this.stepping = false;
    this.known = undefined;
  }

  get solids(): readonly Solid[] {
    if (this.known) return this.known;
    const solids: Solid[] = [];
    for (const object of this.scene.objects) {
      if (!object.collision.solid || !object.alive) continue;
      const shape = object.worldShape();
      if (shape) solids.push({ object, shape, bounds: shapeBounds(shape) });
    }
    if (this.stepping) this.known = solids;
    return solids;
  }

  /** Distance to the first solid between two points, `undefined` without one. */
  wall(from: Point, to: Point, ignore: (object: GameObject) => boolean): number | undefined {
    const area = {
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
      width: Math.abs(to.x - from.x),
      height: Math.abs(to.y - from.y),
    };
    const near = new Set<GameObject>();
    for (const { object, bounds: b } of this.solids)
      if (
        b.x <= area.x + area.width &&
        b.x + b.width >= area.x &&
        b.y <= area.y + area.height &&
        b.y + b.height >= area.y &&
        !ignore(object)
      )
        near.add(object);
    if (near.size === 0 && this.scene.collisions.providers.size === 0) return undefined;
    return this.scene.raycast(from, to, (o) => near.has(o))?.distance;
  }
}

/** What stands in the way of one object, looked at once for a search. */
export class Ground {
  private readonly solids: Solid[] = [];
  /** The object's body around its position; `undefined` when nothing stops it. */
  private readonly body: Rect | undefined;

  /** @param ignore - Solid objects that do not count: allies who move, the target. */
  constructor(
    private readonly object: GameObject,
    around: Surroundings,
    ignore: (other: GameObject) => boolean,
  ) {
    const shape = object.worldShape();
    if (!shape || object.collision.blockedBySolids === false) return;
    const b = shapeBounds(shape);
    // A pixel less on each side: touching a wall is not being in it.
    this.body = {
      x: b.x - object.x + 1,
      y: b.y - object.y + 1,
      width: b.width - 2,
      height: b.height - 2,
    };
    const { mask } = object.collision;
    for (const solid of around.solids) {
      const other = solid.object;
      if (!other.alive || other === object || ignore(other)) continue;
      if (mask && !mask.includes(other.collision.layer ?? 'default')) continue;
      this.solids.push(solid);
    }
  }

  /** Size of the body, the larger side. */
  get size(): number {
    return this.body ? Math.max(this.body.width, this.body.height) + 2 : 0;
  }

  /** Whether the object fits at a point. */
  free(x: number, y: number): boolean {
    const { body, object } = this;
    if (!body) return true;
    const rect = { x: x + body.x, y: y + body.y, width: body.width, height: body.height };
    const shape: WorldShape = { kind: 'box', rect };
    const hits = (b: Rect) =>
      rect.x < b.x + b.width &&
      rect.x + rect.width > b.x &&
      rect.y < b.y + b.height &&
      rect.y + rect.height > b.y;
    for (const solid of this.solids)
      if (hits(solid.bounds) && collide(shape, solid.shape)) return false;
    for (const provider of object.scene.collisions.providers)
      for (const solid of provider.solidShapes(rect))
        if (!solid.jumpThru && collide(shape, solid.shape)) return false;
    return true;
  }

  /** Whether the object can go straight from one point to another. */
  clear(from: Point, to: Point): boolean {
    const { body } = this;
    if (!body) return true;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const step = Math.max(4, Math.min(body.width, body.height) / 2);
    const count = Math.max(1, Math.ceil(DMath.hypot(dx, dy) / step));
    for (let i = 1; i <= count; i++)
      if (!this.free(from.x + (dx * i) / count, from.y + (dy * i) / count)) return false;
    return true;
  }

  /**
   * Points to walk through to get to `goal`, or as near as its body fits; `undefined` when there
   * is no way.
   */
  route(goal: Point, options: PathOptions): Point[] | undefined {
    const { object } = this;
    const from = { x: object.x, y: object.y };
    if (this.clear(from, goal)) return [{ x: goal.x, y: goal.y }];
    const map = this.map(options);
    const size = options.cellSize ?? Math.min(64, Math.max(24, this.size / 2));
    const center = (c: Cell): Point =>
      map
        ? map.cellToScene(c.column, c.row)
        : { x: (c.column + 0.5) * size, y: (c.row + 0.5) * size };
    const cellAt = (p: Point): Cell =>
      map ? map.cellAt(p.x, p.y) : { column: Math.floor(p.x / size), row: Math.floor(p.y / size) };
    const b = object.scene.bounds;
    const known = new Map<string, boolean>();
    const blocked = (column: number, row: number): boolean => {
      const key = `${column},${row}`;
      let no = known.get(key);
      if (no === undefined) {
        const { x, y } = center({ column, row });
        const inside = map
          ? map.grid.contains(column, row) && !map.isSolid(column, row)
          : x >= b.x && y >= b.y && x <= b.x + b.width && y <= b.y + b.height;
        no = !inside || !this.free(x, y);
        known.set(key, no);
      }
      return no;
    };
    const wanted = cellAt(goal);
    // Someone against a wall stands where a larger body does not fit: go next to them.
    const end = AROUND.map(([dx, dy]) => ({ column: wanted.column + dx, row: wanted.row + dy }))
      .filter((c) => !blocked(c.column, c.row))
      .map((cell) => ({ cell, far: far(center(cell), goal) }))
      .sort((p, q) => p.far - q.far)[0]?.cell;
    if (!end) return undefined;
    const search = { diagonal: true, maxNodes: 4000 };
    const cells = map
      ? map.findPath(cellAt(from), end, { ...search, blocked })
      : findPath(cellAt(from), end, blocked, search);
    if (!cells) return undefined;
    const points = cells.map((cell) => {
      const { x, y } = center(cell);
      return { x, y };
    });
    if (this.free(goal.x, goal.y)) points.push({ x: goal.x, y: goal.y });
    return this.straighten(from, points);
  }

  /** Cuts the corners of a path made of cells. */
  private straighten(from: Point, points: Point[]): Point[] {
    const out: Point[] = [];
    let at = from;
    for (let i = 0; i < points.length; i++) {
      const next = points[i + 1];
      if (next && this.clear(at, next)) continue;
      at = points[i]!;
      out.push(at);
    }
    return out;
  }

  private map({ map }: PathOptions): TilemapLayer | undefined {
    if (map === false) return undefined;
    for (const object of this.object.scene.objects)
      if (object instanceof TilemapLayer && (map === undefined || object.is(map))) return object;
    if (map === undefined) return undefined;
    throw new Error(
      `The \`path.map\` of ${this.object.objectName}'s brain is "${map}", but the scene has no TilemapLayer with that name or tag.`,
    );
  }
}

/** Distance between two points. */
export function far(a: Point, b: Point): number {
  return DMath.hypot(b.x - a.x, b.y - a.y);
}
