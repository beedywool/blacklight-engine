// OPT-02: what no camera sees is not drawn. Only the drawing: the logic never reads any of this.
import {
  Matrix,
  ParticleContainer,
  type Container as PixiContainer,
  type Filter,
  type FilterEffect,
  type ViewContainer,
} from 'pixi.js';
import type { Rect } from './math';
import { GameObject } from './objects/game-object';
import { TilemapLayer } from './objects/tilemap';

/** One picture of a scene: how `root` is placed on a target of that size. */
export interface View {
  root: PixiContainer;
  /** From the inside of `root` to the target's pixels. */
  transform: Matrix;
  width: number;
  height: number;
}

/** Where something must be to show; `undefined` when that cannot be told, so it is drawn. */
export type Areas = readonly Rect[] | undefined;

// The measure below runs for every object of every frame: it works in these instead of objects.
let left = 0;
let top = 0;
let right = 0;
let bottom = 0;
let spread = 0;

function addRect(x: number, y: number, x2: number, y2: number, m: Matrix): void {
  const w = (x2 - x) / 2;
  const h = (y2 - y) / 2;
  const cx = m.a * (x + w) + m.c * (y + h) + m.tx;
  const cy = m.b * (x + w) + m.d * (y + h) + m.ty;
  const rx = Math.abs(m.a) * w + Math.abs(m.c) * h;
  const ry = Math.abs(m.b) * w + Math.abs(m.d) * h;
  if (cx - rx < left) left = cx - rx;
  if (cx + rx > right) right = cx + rx;
  if (cy - ry < top) top = cy - ry;
  if (cy + ry > bottom) bottom = cy + ry;
}

/** How far the filters of a container draw around it, in pixels of the target. */
function paddingOf(node: PixiContainer): number {
  let padding = 0;
  for (const effect of node.effects ?? []) {
    if (effect.pipe !== 'filter') continue;
    for (const filter of ((effect as FilterEffect).filters ?? []) as Filter[])
      if (filter.enabled) padding += filter.padding;
  }
  return padding;
}

/** One matrix per level of nesting. */
const matrices: Matrix[] = [];

/** Adds what `node` draws to the bounds. `false` when nobody can tell how far it draws. */
function measure(node: PixiContainer, matrix: Matrix, depth: number): boolean {
  if (!node.visible || !node.measurable) return true;
  const { effects } = node;
  if (effects && effects.length > 0) spread += paddingOf(node);
  const area = node.boundsArea;
  if (area) {
    addRect(area.x, area.y, area.x + area.width, area.y + area.height, matrix);
    return true;
  }
  const pipe = (node as unknown as Partial<ViewContainer>).renderPipeId;
  if (pipe !== undefined) {
    // Drawn by the graphics card or by the game: nothing here knows where.
    if (node instanceof ParticleContainer || pipe === 'customRender') return false;
    const bounds = (node as ViewContainer).bounds;
    if (!bounds) return false;
    if (bounds.maxX > bounds.minX && bounds.maxY > bounds.minY)
      addRect(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY, matrix);
  }
  const { children } = node;
  if (children.length === 0) return true;
  const inner = (matrices[depth] ??= new Matrix());
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    child.updateLocalTransform();
    if (!measure(child, inner.appendFrom(child.localTransform, matrix), depth + 1)) return false;
  }
  return true;
}

/** Whether a child of a layer is outside every area. */
function hidden(object: PixiContainer, areas: readonly Rect[], pixel: number): boolean {
  left = top = Infinity;
  right = bottom = -Infinity;
  spread = 0;
  object.updateLocalTransform();
  const own = object.cullArea;
  if (own) addRect(own.x, own.y, own.x + own.width, own.y + own.height, object.localTransform);
  else if (!measure(object, object.localTransform, 0)) return false;
  // Nothing to draw yet, or nothing at all.
  if (!(right > left)) return false;
  const margin = spread * pixel;
  for (const area of areas)
    if (
      left - margin <= area.x + area.width &&
      right + margin >= area.x &&
      top - margin <= area.y + area.height &&
      bottom + margin >= area.y
    )
      return false;
  return true;
}

/** Drawn this many pixels outside too: shadows of texts, positions rounded to whole pixels. */
const EDGE = 32;

const toTarget = new Matrix();

/** The part of `node` that shows in the views, in its own coordinates. */
export function visibleAreas(
  node: PixiContainer,
  views: readonly View[],
): { areas: Areas; /** Size of a pixel of the target in `node`. */ pixel: number } | undefined {
  const areas: Rect[] = [];
  let pixel = 0;
  for (const { root, transform, width, height } of views) {
    const m = toTarget.identity();
    let padding = 0;
    let at: PixiContainer | null = node;
    for (; at; at = at.parent) {
      // Kept as a picture, or filtered where the screen does not show it: all of it counts.
      if (at.isCachedAsTexture || whole(at)) return { areas: undefined, pixel: 0 };
      padding += at.effects?.length ? paddingOf(at) : 0;
      if (at === root) break;
      at.updateLocalTransform();
      m.prepend(at.localTransform);
    }
    if (!at) continue;
    m.prepend(transform);
    if (!(Math.abs(m.a * m.d - m.b * m.c) > 1e-12)) return { areas: undefined, pixel: 0 };
    m.invert();
    pixel = Math.max(pixel, Math.hypot(m.a, m.b), Math.hypot(m.c, m.d));
    left = top = Infinity;
    right = bottom = -Infinity;
    const edge = padding + EDGE;
    addRect(-edge, -edge, width + edge, height + edge, m);
    areas.push({ x: left, y: top, width: right - left, height: bottom - top });
  }
  return areas.length > 0 ? { areas, pixel } : undefined;
}

function whole(node: PixiContainer): boolean {
  for (const effect of node.effects ?? [])
    if (effect.pipe === 'filter')
      for (const filter of ((effect as FilterEffect).filters ?? []) as Filter[])
        if (filter.enabled && !filter.clipToViewport) return true;
  return false;
}

/**
 * Hides the objects of a scene's layers that asked for it (`cullable`) and that no view shows.
 * Returns how many are hidden. Only those that ask: for a plain sprite, finding out where it is
 * costs more than drawing it.
 */
export function cullLayers(layers: Iterable<PixiContainer>, views: readonly View[]): number {
  let count = 0;
  for (const layer of layers) {
    let seen: ReturnType<typeof visibleAreas>;
    const { children } = layer;
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      if (!(child.cullable || child.culled) || !(child instanceof GameObject)) continue;
      // Maps hide their chunks, not themselves.
      if (child instanceof TilemapLayer) continue;
      seen ??= layer.visible ? visibleAreas(layer, views) : undefined;
      if (!seen) break;
      const { areas, pixel } = seen;
      child.culled = !!areas && !!child.cullable && child.visible && hidden(child, areas, pixel);
      if (child.culled) count++;
    }
  }
  return count;
}

/** Draws the parts of the maps the views show, every part without views, and marks the others. */
export function cullMaps(
  maps: Iterable<unknown>,
  views: readonly View[] | undefined,
  ahead: boolean,
): void {
  for (const map of maps) {
    if (!(map instanceof TilemapLayer) || !map.visible) continue;
    const seen = views ? visibleAreas(map, views) : { areas: undefined };
    if (seen) map.showChunks(seen.areas, ahead);
  }
}
