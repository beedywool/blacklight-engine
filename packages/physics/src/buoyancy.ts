// @blacklight-deterministic
import type RAPIER from '@dimforge/rapier2d-compat';
import { DMath, type GameObject, type Point } from '@blacklight/core';
import { submergedPart } from './submerged';
import type { Water } from './waters';

/** What buoyancy needs to know about one body. */
export interface FloatingBody {
  object: GameObject;
  body: RAPIER.RigidBody;
  /** The collider's corners in pixels, relative to the body, unrotated. */
  outline: Point[];
  /** Multiplier of the upward push. */
  buoyancy: number;
  /** Weight hung under the center, in pixels, that turns the body upright. */
  ballast: number;
  /** Height of the water line where the body fell asleep. */
  line: number | undefined;
}

/** A sleeping body wakes up when its water line moved by more than this many pixels. */
const WAKE_DISTANCE = 0.5;

/**
 * Corners of the body in scene pixels, where it will be at the end of the step. A push measured
 * where the body is now arrives one step late, and a light body would bounce higher every time.
 */
function corners(floating: FloatingBody, ppm: number, dt: number): Point[] {
  const { body } = floating;
  const now = body.translation();
  const v = body.linvel();
  const at = { x: now.x + v.x * dt, y: now.y + v.y * dt };
  const angle = body.rotation() + body.angvel() * dt;
  const cos = DMath.cos(angle);
  const sin = DMath.sin(angle);
  return floating.outline.map(({ x, y }) => ({
    x: at.x * ppm + x * cos - y * sin,
    y: at.y * ppm + x * sin + y * cos,
  }));
}

/**
 * Pushes one body up, slows it down and carries it along, for one step of `dt` seconds. The push is
 * a force, which Rapier spreads over its solver's small steps like gravity (an impulse would leave
 * a floating body with a speed that never ends). Forces last until they are reset: the caller
 * removes them after the world step.
 */
export function floatBody(
  floating: FloatingBody,
  waters: Iterable<Water>,
  gravity: { x: number; y: number },
  ppm: number,
  dt: number,
): void {
  const { body } = floating;
  const points = corners(floating, ppm, dt);
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const p of points) {
    left = DMath.min(left, p.x);
    right = DMath.max(right, p.x);
    top = DMath.min(top, p.y);
    bottom = DMath.max(bottom, p.y);
  }
  let line: number | undefined;
  for (const water of waters) {
    const { rect } = water;
    if (
      right <= rect.x ||
      left >= rect.x + rect.width ||
      top >= rect.y + rect.height ||
      right <= left ||
      !water.accepts(floating.object)
    )
      continue;
    // The surface under the body is the line through two points of it: boats tilt with a swell.
    const quarter = (right - left) / 4;
    const x0 = left + quarter;
    const x1 = right - quarter;
    const y0 = water.surfaceAt(x0);
    const y1 = water.surfaceAt(x1);
    if (bottom <= DMath.min(y0, y1) - (right - left)) continue;
    line = (y0 + y1) / 2;
    if (body.isSleeping()) {
      if (floating.line !== undefined && DMath.abs(line - floating.line) < WAKE_DISTANCE) continue;
      body.wakeUp();
    }
    const wet = submergedPart(points, rect, { x0, y0, x1, y1 });
    if (!wet || !water.covers(wet.x, wet.y)) continue;
    pushBody(floating, water, wet, gravity, ppm, dt);
  }
  if (line === undefined && floating.line !== undefined) {
    // The water went away from under a sleeping body.
    if (body.isSleeping()) body.wakeUp();
    floating.line = undefined;
  } else if (line !== undefined && (floating.line === undefined || !body.isSleeping())) {
    floating.line = line;
  }
}

function pushBody(
  floating: FloatingBody,
  water: Water,
  wet: { area: number; x: number; y: number },
  gravity: { x: number; y: number },
  ppm: number,
  dt: number,
): void {
  const { body } = floating;
  const mass = body.mass();
  if (mass <= 0) return;
  const displaced = (water.density * wet.area) / (ppm * ppm);
  const scale = body.gravityScale();
  const lift = -displaced * floating.buoyancy * scale;
  // `false`: waking the body on every step would keep it from ever falling asleep.
  body.addForceAtPoint(
    { x: gravity.x * lift, y: gravity.y * lift },
    { x: wet.x / ppm, y: wet.y / ppm },
    false,
  );
  if (floating.ballast !== 0) {
    const share = DMath.min(1, displaced / mass);
    const pull = mass * gravity.y * scale * (floating.ballast / ppm) * share;
    body.addTorque(-pull * DMath.sin(body.rotation()), false);
  }
  // Implicit drag: r / (1 + r) never overshoots the speed of the water, however strong the drag.
  const ratio = displaced / mass;
  const slow = water.drag * ratio * dt;
  const v = body.linvel();
  const k = slow / (1 + slow);
  body.setLinvel(
    {
      x: v.x + (water.current.x / ppm - v.x) * k,
      y: v.y + (water.current.y / ppm - v.y) * k,
    },
    false,
  );
  const turn = water.angularDrag * ratio * dt;
  body.setAngvel(body.angvel() / (1 + turn), false);
}
