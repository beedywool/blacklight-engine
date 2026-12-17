// @blacklight-deterministic
import { WaterZone, shapeBounds, type GameObject, type Rect, type Scene } from '@blacklight/core';

/** One body of water as Rapier bodies see it. */
export interface Water {
  /** Bounds of the calm water in scene pixels; the top edge is the surface at rest. */
  rect: Rect;
  /** Height (`y`) of the surface above `x`, waves included. */
  surfaceAt(x: number): number;
  /** kg/m², the unit of a body's `density`. */
  density: number;
  /** Slowing down of a submerged body, per second. */
  drag: number;
  /** Slowing down of its rotation, per second. */
  angularDrag: number;
  /** Velocity of the water in px/s. */
  current: { x: number; y: number };
  /** The zone reacts to this object. */
  accepts(object: GameObject): boolean;
  /** The point is in the zone, whatever its outline. */
  covers(x: number, y: number): boolean;
}

/** What `WaterSurface` (or a game's own zone) may add to core's `WaterZone`. */
interface WavyZone {
  surfaceAt?(x: number): number;
  angularDrag?: number;
}

/**
 * The water zones of a scene. The same zone makes a platformer swim and a crate float: its
 * `buoyancy` is the share of the weight of a body of density 1 that the water carries, which is
 * the density of the water in the unit of `physics.body({ density })`.
 */
export function watersOf(scene: Scene<never>): Water[] {
  const waters: Water[] = [];
  for (const zone of scene.objects) {
    if (!(zone instanceof WaterZone) || !zone.alive) continue;
    const shape = zone.worldShape();
    if (!shape) continue;
    const wavy = zone as WaterZone & WavyZone;
    const calm = zone.surface;
    const exact = shape.kind === 'box' && !zone.points;
    waters.push({
      rect: shapeBounds(shape),
      surfaceAt: (x) => wavy.surfaceAt?.(x) ?? calm,
      density: zone.buoyancy,
      drag: zone.drag,
      angularDrag: wavy.angularDrag ?? zone.drag,
      current: zone.current,
      accepts: (object) => zone.accepts(object),
      covers: (x, y) => exact || zone.covers({ x, y }),
    });
  }
  return waters;
}
