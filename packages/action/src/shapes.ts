// @blacklight-deterministic
import { DMath, type GameObject, type Point, type WorldShape } from '@blacklight/core';
import type { Shape } from './data';

/** Places a shape drawn for an object facing right: turned to `angle`, or mirrored in a side view. */
export function placeShape(
  shape: Shape,
  object: GameObject,
  angle: number,
  view: 'top' | 'side',
): WorldShape {
  const t = object.sceneTransform();
  const left = view === 'side' && DMath.cos(angle) < 0;
  const turn = t.rotation + (view === 'top' ? angle : 0);
  const sx = Math.abs(t.scaleX) * (left ? -1 : 1);
  const sy = Math.abs(t.scaleY);
  const cos = turn === 0 ? 1 : DMath.cos(turn);
  const sin = turn === 0 ? 0 : DMath.sin(turn);
  const at = (x: number, y: number): Point => ({
    x: t.x + x * sx * cos - y * sy * sin,
    y: t.y + x * sx * sin + y * sy * cos,
  });
  if (shape.type === 'circle') {
    const { x, y } = at(shape.x ?? 0, shape.y ?? 0);
    return { kind: 'circle', x, y, radius: shape.radius * Math.max(Math.abs(sx), sy) };
  }
  if (shape.type === 'polygon')
    return { kind: 'polygon', points: shape.points.map(([x, y]) => at(x, y)) };
  const { x = 0, y = 0, width, height } = shape;
  const a = at(x, y);
  const b = at(x + width, y + height);
  if (turn === 0)
    return {
      kind: 'box',
      rect: { x: Math.min(a.x, b.x), y: a.y, width: Math.abs(b.x - a.x), height: b.y - a.y },
    };
  return { kind: 'polygon', points: [a, at(x + width, y), b, at(x, y + height)] };
}

/** The same shape, moved. */
export function moved(shape: WorldShape, dx: number, dy: number): WorldShape {
  switch (shape.kind) {
    case 'circle':
      return { ...shape, x: shape.x + dx, y: shape.y + dy };
    case 'polygon':
      return { ...shape, points: shape.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
    default:
      return { ...shape, rect: { ...shape.rect, x: shape.rect.x + dx, y: shape.rect.y + dy } };
  }
}

/** Slack in ms when steps are added up: six steps of 1000 / 60 ms make 99.999… */
const EPSILON = 1e-6;

/** What is left of a countdown after `ms`, 0 once it is over. */
export function countdown(left: number, ms: number): number {
  return left - ms <= EPSILON ? 0 : left - ms;
}

/** Whether `elapsed` reached `duration`. */
export function reached(elapsed: number, duration: number): boolean {
  return elapsed >= duration - EPSILON;
}
