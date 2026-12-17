// @blacklight-deterministic
import { DMath, shapeBounds, type Point, type WorldShape } from '@blacklight/core';

/** Most particles a fluid can ever hold, whatever its settings ask for. */
export const FLUID_PARTICLE_LIMIT = 2000;

/** Settings of a {@link FluidSimulation}. */
export interface FluidSettings {
  /** Width of the area in px; particles outside are removed. */
  width: number;
  /** Height of the area in px. */
  height: number;
  /** Most particles at once, at most {@link FLUID_PARTICLE_LIMIT}. */
  max: number;
  /** Distance between two particles at rest, in px. */
  spacing: number;
}

/** A convex solid as its edges: a point is inside when every `nx·x + ny·y - d` is negative. */
interface Solid {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  circle: { x: number; y: number; radius: number } | undefined;
  edges: { nx: number; ny: number; d: number }[];
}

// Longest substep: positions stay stable with it, whatever the game's tick rate.
const SUBSTEP = 1 / 120;
// Shares of the interaction radius moved per 1/120 s² by a unit of pressure; tuned so that a
// column of 40 particles keeps its height (test: "fills a box and keeps its volume").
const PRESSURE = 0.055;
const NEAR_PRESSURE = 0.12;
const REST_DENSITY = 1.5;
/** Pull between particles spread too thin: gives drops instead of a gas, without clumps. */
const COHESION = 0.12;
/** Share of the sliding speed kept per substep along a solid. */
const SLIDE = 0.99;

/**
 * Particle fluid (double density relaxation, Clavet et al. 2005) in a rectangle whose top left
 * corner is (0, 0). Only exact arithmetic and a fixed order: the same calls give the same bits on
 * every machine.
 */
export class FluidSimulation {
  /** Living particles; only the first `count` entries of the arrays are used. */
  count = 0;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  private readonly fromX: Float64Array;
  private readonly fromY: Float64Array;
  private readonly moveX: Float64Array;
  private readonly moveY: Float64Array;
  private readonly density: Float64Array;
  private readonly nearDensity: Float64Array;
  private readonly cellOf: Int32Array;
  private readonly sorted: Int32Array;
  private readonly cellStart: Int32Array;
  private readonly columns: number;
  private readonly rows: number;
  /** Interaction radius. */
  private readonly reach: number;
  // Neighbor pairs of the current substep: two indexes, closeness (1 - distance / reach), direction.
  private pairs = 0;
  private pairA = new Int32Array(1024);
  private pairB = new Int32Array(1024);
  private pairQ = new Float64Array(1024);
  private pairX = new Float64Array(1024);
  private pairY = new Float64Array(1024);

  constructor(readonly settings: FluidSettings) {
    const { max, width, height, spacing } = settings;
    if (!(max >= 1 && max <= FLUID_PARTICLE_LIMIT)) {
      throw new Error(
        `ParticleFluid: \`max\` is ${max}. Give a number of particles from 1 to ${FLUID_PARTICLE_LIMIT}; every particle costs time on each step, 600 is enough for most puzzles.`,
      );
    }
    if (!(spacing >= 2) || !(width > 0) || !(height > 0)) {
      throw new Error(
        `ParticleFluid: \`spacing\` (${spacing}) must be 2 px or more, \`width\` (${width}) and \`height\` (${height}) above 0.`,
      );
    }
    this.reach = spacing * 2;
    this.columns = DMath.ceil(width / this.reach) + 1;
    this.rows = DMath.ceil(height / this.reach) + 1;
    const real = () => new Float64Array(max);
    this.x = real();
    this.y = real();
    this.vx = real();
    this.vy = real();
    this.fromX = real();
    this.fromY = real();
    this.moveX = real();
    this.moveY = real();
    this.density = real();
    this.nearDensity = real();
    this.cellOf = new Int32Array(max);
    this.sorted = new Int32Array(max);
    this.cellStart = new Int32Array(this.columns * this.rows + 1);
  }

  /** Adds a particle; `false` when the fluid is full or the point outside its area. */
  add(x: number, y: number, vx = 0, vy = 0): boolean {
    if (this.count >= this.settings.max || !this.inside(x, y)) return false;
    const i = this.count++;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
    return true;
  }

  /** `true` when no particle is closer to the point than `distance`. */
  isFree(x: number, y: number, distance: number): boolean {
    for (let i = 0; i < this.count; i++) {
      const dx = this.x[i]! - x;
      const dy = this.y[i]! - y;
      if (dx * dx + dy * dy < distance * distance) return false;
    }
    return true;
  }

  private inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x <= this.settings.width && y <= this.settings.height;
  }

  /** Removes the particles `test` accepts, keeping the order of the others. Returns how many. */
  remove(test: (x: number, y: number) => boolean): number {
    const { x, y, vx, vy } = this;
    let kept = 0;
    for (let i = 0; i < this.count; i++) {
      if (test(x[i]!, y[i]!)) continue;
      x[kept] = x[i]!;
      y[kept] = y[i]!;
      vx[kept] = vx[i]!;
      vy[kept] = vy[i]!;
      kept++;
    }
    const removed = this.count - kept;
    this.count = kept;
    return removed;
  }

  /** Kinetic energy plus height above the bottom, per unit of mass. */
  energy(gravity: number): number {
    let sum = 0;
    for (let i = 0; i < this.count; i++) {
      const vx = this.vx[i]!;
      const vy = this.vy[i]!;
      sum += (vx * vx + vy * vy) / 2 + gravity * (this.settings.height - this.y[i]!);
    }
    return sum;
  }

  /** Advances the fluid. `shapes` are the solids, in the fluid's coordinates. */
  step(
    dt: number,
    gravity: { x: number; y: number },
    viscosity: number,
    shapes: readonly WorldShape[],
  ): void {
    if (this.count === 0) return;
    const margin = this.settings.spacing / 2;
    const solids = shapes.map((shape) => solidOf(shape, margin));
    // The epsilon keeps 1/60 s at two substeps: 1/60 ÷ 1/120 is not exactly 2 for every rate.
    const substeps = DMath.max(1, DMath.ceil(dt / SUBSTEP - 1e-6));
    const h = dt / substeps;
    for (let pass = 0; pass < substeps; pass++) this.substep(h, gravity, viscosity, solids);
    this.remove((x, y) => !this.inside(x, y));
  }

  private substep(
    h: number,
    gravity: { x: number; y: number },
    viscosity: number,
    solids: readonly Solid[],
  ): void {
    const { x, y, vx, vy, fromX, fromY, count } = this;
    // No particle crosses more than half its spacing per substep, so walls at least that thick hold.
    const limit = this.settings.spacing / 2 / h;
    for (let i = 0; i < count; i++) {
      let sx = vx[i]! + gravity.x * h;
      let sy = vy[i]! + gravity.y * h;
      const speed = DMath.sqrt(sx * sx + sy * sy);
      if (speed > limit) {
        sx *= limit / speed;
        sy *= limit / speed;
      }
      fromX[i] = x[i]!;
      fromY[i] = y[i]!;
      x[i] = x[i]! + sx * h;
      y[i] = y[i]! + sy * h;
      vx[i] = sx;
      vy[i] = sy;
    }
    this.findPairs();
    this.relax(h);
    if (viscosity > 0) this.smooth(h, viscosity);
    for (const solid of solids) this.pushOut(solid);
    for (let i = 0; i < count; i++) {
      let dx = x[i]! - fromX[i]!;
      let dy = y[i]! - fromY[i]!;
      const moved = DMath.sqrt(dx * dx + dy * dy);
      const most = this.settings.spacing / 2;
      if (moved > most) {
        dx *= most / moved;
        dy *= most / moved;
        x[i] = fromX[i]! + dx;
        y[i] = fromY[i]! + dy;
      }
      vx[i] = dx / h;
      vy[i] = dy / h;
    }
  }

  private cell(value: number, cells: number): number {
    return DMath.min(cells - 1, DMath.max(0, DMath.floor(value / this.reach)));
  }

  /** Sorts the particles by grid cell and lists the pairs closer than `reach`. */
  private findPairs(): void {
    const { x, y, count, cellOf, cellStart, sorted, columns, rows } = this;
    cellStart.fill(0);
    for (let i = 0; i < count; i++) {
      const cell = this.cell(y[i]!, rows) * columns + this.cell(x[i]!, columns);
      cellOf[i] = cell;
      cellStart[cell + 1]!++;
    }
    for (let c = 0; c < columns * rows; c++) cellStart[c + 1]! += cellStart[c]!;
    // Filled from the end, which moves every start back to its place.
    for (let i = count - 1; i >= 0; i--) {
      const cell = cellOf[i]!;
      sorted[--cellStart[cell + 1]!] = i;
    }
    // cellStart[c + 1] now holds the start of cell c.
    this.pairs = 0;
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const c = row * columns + column;
        const first = cellStart[c + 1]!;
        const end = this.cellEnd(c);
        for (let s = first; s < end; s++) {
          const i = sorted[s]!;
          for (let t = s + 1; t < end; t++) this.tryPair(i, sorted[t]!);
          if (column + 1 < columns) this.tryCell(i, c + 1);
          if (row + 1 < rows) {
            if (column > 0) this.tryCell(i, c + columns - 1);
            this.tryCell(i, c + columns);
            if (column + 1 < columns) this.tryCell(i, c + columns + 1);
          }
        }
      }
    }
  }

  private cellEnd(c: number): number {
    return c + 2 <= this.columns * this.rows ? this.cellStart[c + 2]! : this.count;
  }

  private tryCell(i: number, c: number): void {
    const end = this.cellEnd(c);
    for (let t = this.cellStart[c + 1]!; t < end; t++) this.tryPair(i, this.sorted[t]!);
  }

  private tryPair(i: number, j: number): void {
    let dx = this.x[j]! - this.x[i]!;
    let dy = this.y[j]! - this.y[i]!;
    const squared = dx * dx + dy * dy;
    if (squared >= this.reach * this.reach) return;
    const distance = DMath.sqrt(squared);
    if (distance < 1e-9) {
      // Two particles on one point: any fixed direction separates them.
      dx = 0;
      dy = 1;
    } else {
      dx /= distance;
      dy /= distance;
    }
    if (this.pairs === this.pairA.length) this.growPairs();
    const p = this.pairs++;
    this.pairA[p] = i;
    this.pairB[p] = j;
    this.pairQ[p] = 1 - distance / this.reach;
    this.pairX[p] = dx;
    this.pairY[p] = dy;
  }

  private growPairs(): void {
    const size = this.pairA.length * 2;
    const ints = (from: Int32Array) => {
      const to = new Int32Array(size);
      to.set(from);
      return to;
    };
    const reals = (from: Float64Array) => {
      const to = new Float64Array(size);
      to.set(from);
      return to;
    };
    this.pairA = ints(this.pairA) as typeof this.pairA;
    this.pairB = ints(this.pairB) as typeof this.pairB;
    this.pairQ = reals(this.pairQ) as typeof this.pairQ;
    this.pairX = reals(this.pairX) as typeof this.pairX;
    this.pairY = reals(this.pairY) as typeof this.pairY;
  }

  /** Moves the particles apart where they are too dense, together where they thin out. */
  private relax(h: number): void {
    const { count, density, nearDensity, moveX, moveY, pairA, pairB, pairQ, pairX, pairY } = this;
    density.fill(0, 0, count);
    nearDensity.fill(0, 0, count);
    moveX.fill(0, 0, count);
    moveY.fill(0, 0, count);
    for (let p = 0; p < this.pairs; p++) {
      const q = pairQ[p]!;
      const a = pairA[p]!;
      const b = pairB[p]!;
      density[a]! += q * q;
      density[b]! += q * q;
      nearDensity[a]! += q * q * q;
      nearDensity[b]! += q * q * q;
    }
    const unit = (this.reach * (h * h)) / (SUBSTEP * SUBSTEP) / 2;
    for (let p = 0; p < this.pairs; p++) {
      const q = pairQ[p]!;
      const a = pairA[p]!;
      const b = pairB[p]!;
      let pressure = density[a]! + density[b]! - 2 * REST_DENSITY;
      if (pressure < 0) pressure *= COHESION;
      const near = nearDensity[a]! + nearDensity[b]!;
      const move = unit * (PRESSURE * pressure * q + NEAR_PRESSURE * near * q * q);
      const mx = pairX[p]! * move;
      const my = pairY[p]! * move;
      moveX[a]! -= mx;
      moveY[a]! -= my;
      moveX[b]! += mx;
      moveY[b]! += my;
    }
    for (let i = 0; i < count; i++) {
      this.x[i]! += moveX[i]!;
      this.y[i]! += moveY[i]!;
    }
  }

  /** Viscosity: neighbors take over part of each other's speed. */
  private smooth(h: number, viscosity: number): void {
    const { vx, vy, moveX, moveY, pairA, pairB, pairQ, count } = this;
    moveX.fill(0, 0, count);
    moveY.fill(0, 0, count);
    // A particle has about a dozen neighbors: their shares together stay under half the difference.
    const share = DMath.min(0.04, viscosity * h * 0.04);
    for (let p = 0; p < this.pairs; p++) {
      const a = pairA[p]!;
      const b = pairB[p]!;
      const k = share * pairQ[p]!;
      const dx = (vx[b]! - vx[a]!) * k;
      const dy = (vy[b]! - vy[a]!) * k;
      moveX[a]! += dx;
      moveY[a]! += dy;
      moveX[b]! -= dx;
      moveY[b]! -= dy;
    }
    for (let i = 0; i < count; i++) {
      this.x[i]! += moveX[i]! * h;
      this.y[i]! += moveY[i]! * h;
    }
  }

  private pushOut(solid: Solid): void {
    const { x, y, fromX, fromY, count } = this;
    for (let i = 0; i < count; i++) {
      const px = x[i]!;
      const py = y[i]!;
      if (px <= solid.minX || px >= solid.maxX || py <= solid.minY || py >= solid.maxY) continue;
      let nx = 0;
      let ny = 0;
      let depth = -Infinity;
      if (solid.circle) {
        const dx = px - solid.circle.x;
        const dy = py - solid.circle.y;
        const distance = DMath.sqrt(dx * dx + dy * dy);
        depth = distance - solid.circle.radius;
        nx = distance > 0 ? dx / distance : 0;
        ny = distance > 0 ? dy / distance : -1;
      } else {
        for (const edge of solid.edges) {
          const d = edge.nx * px + edge.ny * py - edge.d;
          if (d > depth) {
            depth = d;
            nx = edge.nx;
            ny = edge.ny;
          }
        }
      }
      if (depth >= 0) continue;
      const outX = px - nx * depth;
      const outY = py - ny * depth;
      // Friction: the part of the movement along the wall loses a little speed.
      const along = (outX - fromX[i]!) * -ny + (outY - fromY[i]!) * nx;
      x[i] = outX + along * (1 - SLIDE) * ny;
      y[i] = outY - along * (1 - SLIDE) * nx;
    }
  }
}

/** A collision shape grown by `margin`, as edges. */
function solidOf(shape: WorldShape, margin: number): Solid {
  const b = shapeBounds(shape);
  const solid: Solid = {
    minX: b.x - margin,
    minY: b.y - margin,
    maxX: b.x + b.width + margin,
    maxY: b.y + b.height + margin,
    circle: undefined,
    edges: [],
  };
  if (shape.kind === 'circle') {
    solid.circle = { x: shape.x, y: shape.y, radius: shape.radius + margin };
  } else if (shape.kind === 'polygon') {
    solid.edges = polygonEdges(shape.points, margin);
  } else {
    // Pixel masks count as their rectangle.
    solid.edges = [
      { nx: 0, ny: -1, d: -solid.minY },
      { nx: 1, ny: 0, d: solid.maxX },
      { nx: 0, ny: 1, d: solid.maxY },
      { nx: -1, ny: 0, d: -solid.minX },
    ];
  }
  return solid;
}

function polygonEdges(points: readonly Point[], margin: number): Solid['edges'] {
  let twice = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    twice += p.x * q.y - q.x * p.y;
  }
  const turn = twice < 0 ? -1 : 1;
  const edges: Solid['edges'] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    const length = DMath.hypot(q.x - p.x, q.y - p.y);
    if (length === 0) continue;
    const nx = (turn * (q.y - p.y)) / length;
    const ny = (-turn * (q.x - p.x)) / length;
    edges.push({ nx, ny, d: nx * p.x + ny * p.y + margin });
  }
  return edges;
}

/** Joins boxes that touch into larger ones, so a floor of tiles has no inner edges. */
export function mergeBoxes(shapes: readonly WorldShape[]): WorldShape[] {
  const others: WorldShape[] = [];
  let boxes: { x: number; y: number; width: number; height: number }[] = [];
  for (const shape of shapes) {
    if (shape.kind === 'box') boxes.push({ ...shape.rect });
    else others.push(shape);
  }
  boxes.sort((a, b) => a.y - b.y || a.x - b.x);
  boxes = join(boxes, (a, b) => {
    if (a.y !== b.y || a.height !== b.height || a.x + a.width !== b.x) return false;
    a.width += b.width;
    return true;
  });
  boxes.sort((a, b) => a.x - b.x || a.y - b.y);
  boxes = join(boxes, (a, b) => {
    if (a.x !== b.x || a.width !== b.width || a.y + a.height !== b.y) return false;
    a.height += b.height;
    return true;
  });
  return [...boxes.map((rect) => ({ kind: 'box' as const, rect })), ...others];
}

function join<T>(sorted: T[], merge: (a: T, b: T) => boolean): T[] {
  const out: T[] = [];
  for (const box of sorted) {
    const last = out.at(-1);
    if (!last || !merge(last, box)) out.push(box);
  }
  return out;
}
