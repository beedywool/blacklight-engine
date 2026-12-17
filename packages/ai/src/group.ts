// @blacklight-deterministic
import { DMath, type Point } from '@blacklight/core';

/** A shape a group keeps behind its leader, or places of your own for a leader facing right. */
export type Formation = 'line' | 'column' | 'wedge' | 'circle' | readonly Point[];

/**
 * Place of one member of a formation, for a leader at 0, 0 who faces right.
 *
 * @param index - Rank of the member, from 0.
 * @param count - Members, without the leader.
 * @param spacing - Distance between two of them, in px.
 * @example
 * ```ts
 * import { formationOffset } from '@blacklight/ai';
 *
 * formationOffset('column', 2, 5, 40); // { x: -120, y: 0 }
 * ```
 */
export function formationOffset(
  formation: Formation,
  index: number,
  count: number,
  spacing: number,
): Point {
  switch (formation) {
    case 'column':
      return { x: -(index + 1) * spacing, y: 0 };
    case 'line':
      return { x: -spacing, y: (index - (count - 1) / 2) * spacing };
    case 'wedge': {
      const rank = Math.floor(index / 2) + 1;
      return { x: -rank * spacing, y: (index % 2 === 0 ? -1 : 1) * rank * spacing };
    }
    case 'circle': {
      // Wide enough for everyone to keep the spacing.
      const radius = Math.max(spacing, (count * spacing) / (2 * DMath.PI));
      const angle = DMath.PI + (index * 2 * DMath.PI) / Math.max(1, count);
      return { x: DMath.cos(angle) * radius, y: DMath.sin(angle) * radius };
    }
    default: {
      const place = formation[index % formation.length] ?? { x: 0, y: 0 };
      return { x: place.x, y: place.y };
    }
  }
}

/**
 * Places around a target, one for each member, so a group closes in from every side. Everyone keeps
 * its place in the circle: nobody crosses the others, and the circle turns as little as possible.
 *
 * @param members - Where the members are.
 * @returns One point per member, in the same order.
 * @example
 * ```ts
 * import { surroundPoints } from '@blacklight/ai';
 *
 * const places = surroundPoints(wolves, hero, 90);
 * ```
 */
export function surroundPoints(
  members: readonly Point[],
  target: Point,
  distance: number,
): Point[] {
  const count = members.length;
  const ranked = members
    .map((m, index) => ({
      index,
      // Someone exactly on the target leaves in a direction of its own.
      angle:
        m.x === target.x && m.y === target.y ? index : DMath.atan2(m.y - target.y, m.x - target.x),
    }))
    .sort((a, b) => a.angle - b.angle || a.index - b.index);
  const gap = (2 * DMath.PI) / count;
  // The turn of the whole circle closest to where everyone is.
  let x = 0;
  let y = 0;
  ranked.forEach(({ angle }, rank) => {
    x += DMath.cos(angle - rank * gap);
    y += DMath.sin(angle - rank * gap);
  });
  const turn =
    Math.abs(x) < 1e-9 && Math.abs(y) < 1e-9 ? (ranked[0]?.angle ?? 0) : DMath.atan2(y, x);
  const places: Point[] = [];
  ranked.forEach(({ index }, rank) => {
    const angle = turn + rank * gap;
    places[index] = {
      x: target.x + DMath.cos(angle) * distance,
      y: target.y + DMath.sin(angle) * distance,
    };
  });
  return places;
}
