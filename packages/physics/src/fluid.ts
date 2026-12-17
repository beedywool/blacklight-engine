import {
  BufferImageSource,
  Container,
  Filter,
  GlProgram,
  Particle,
  ParticleContainer,
  Rectangle,
  RendererType,
  Texture,
  UniformGroup,
  defaultFilterVert,
} from 'pixi.js';
import { GameObject, shapeBounds, type Rect, type Scene, type WorldShape } from '@blacklight/core';
import { FluidSimulation, mergeBoxes } from './fluid-simulation';
import { addLatePipes } from './pipes';

/** How a {@link ParticleFluid} is drawn: joined drops with a light edge, or one disc per particle. */
export type FluidQuality = 'smooth' | 'simple';

/** Settings of a {@link ParticleFluid}, given as `options` at spawn. */
export interface ParticleFluidOptions {
  /** Width of the area the fluid lives in, in px; particles that leave it are removed. @defaultValue the width of the scene */
  width?: number;
  /** Height of that area in px. @defaultValue the height of the scene */
  height?: number;
  /** Most particles at once, 1 to 2000. `pour()` and `fill()` stop there. @defaultValue `600` */
  max?: number;
  /** Distance between two particles at rest, in px: larger particles fill more with fewer. @defaultValue `10` */
  spacing?: number;
  /** Acceleration in px/s². @defaultValue `{ x: 0, y: 980 }` */
  gravity?: {
    /** Horizontal acceleration in px/s². */
    x: number;
    /** Vertical acceleration in px/s² (positive: down). */
    y: number;
  };
  /** Thickness: `0` splashes, `10` is close to honey. @defaultValue `1` */
  viscosity?: number;
  /** Color of the fluid. @defaultValue `0x3d8bd4` */
  color?: number;
  /** Color of its edge (smooth drawing). @defaultValue `0xd6efff` */
  edgeColor?: number;
  /**
   * `'auto'` starts smooth and changes to simple for the rest of the scene when frames take longer
   * than `frameBudget`. Only the drawing changes: every player of an online game simulates the same
   * particles. @defaultValue `'auto'`
   */
  quality?: FluidQuality | 'auto';
  /** Mean time between two displayed frames above which `'auto'` draws simply, in ms. @defaultValue `22` */
  frameBudget?: number;
}

/** Particles poured by {@link ParticleFluid.pour}. */
export interface Pour {
  /** Center of the stream, in scene coordinates. */
  x: number;
  /** Center of the stream, in scene coordinates. */
  y: number;
  /** Particles to add. @defaultValue `1` */
  count?: number;
  /** Width of the stream in px. @defaultValue twice the spacing */
  width?: number;
  /** Starting velocity in px/s. */
  velocity?: {
    /** Horizontal speed. */
    x: number;
    /** Vertical speed, positive down. */
    y: number;
  };
}

/**
 * Decides when the drawing becomes simpler: the mean of 60 displayed frames is over budget. It
 * never goes back, so the look does not flicker between the two.
 */
export class FrameGuard {
  private sum = 0;
  private frames = 0;
  private warmup = 30;
  /** The budget was exceeded. */
  exceeded = false;

  /** Records the time since the previous displayed frame; returns `exceeded`. */
  note(elapsed: number, budget: number): boolean {
    // Loading, a hidden tab or a breakpoint: not how fast the device draws.
    if (this.exceeded || elapsed > 250) return this.exceeded;
    if (this.warmup > 0) {
      this.warmup--;
      return false;
    }
    this.sum += elapsed;
    if (++this.frames < 60) return false;
    this.exceeded = this.sum / this.frames > budget;
    this.sum = this.frames = 0;
    return this.exceeded;
  }
}

/** A value a snapshot can hold. */
type Saved = ReturnType<GameObject['snapshotState']>[string];

/** What a snapshot holds: the settings and the particles. */
interface SavedFluid {
  options: ParticleFluidOptions;
  x: number[];
  y: number[];
  vx: number[];
  vy: number[];
}

/**
 * A fluid of particles for puzzles: it flows, fills shapes and collides with solid objects, solid
 * tiles and physics bodies. Nothing creates one by default. `x` / `y` is the top left corner of its area. The particles run on the
 * fixed step with deterministic math and are part of snapshots.
 *
 * Solids push the fluid; the fluid does not push back. Walls have to be thicker than `spacing`.
 *
 * @example
 * ```ts
 * import { ParticleFluid } from '@blacklight/physics/water';
 *
 * create() {
 *   this.fluid = this.spawn(ParticleFluid, { options: { max: 400, spacing: 12 } });
 * }
 * update() {
 *   if (this.input.held('confirm')) this.fluid.pour({ x: 320, y: 40, count: 2 });
 *   // The cup is full: 120 particles inside it.
 *   if (this.fluid.countIn({ x: 500, y: 260, width: 90, height: 80 }) >= 120) this.win();
 * }
 * ```
 */
export class ParticleFluid extends GameObject {
  static override hitbox = 'none' as const;

  /** Settings given at spawn. */
  options: ParticleFluidOptions = {};
  private simulation: FluidSimulation | undefined;
  private readonly guard = new FrameGuard();
  private view: FluidView | undefined;

  constructor() {
    super();
    this.markEngineKeys();
  }

  override create(): void {
    this.sim();
  }

  private sim(): FluidSimulation {
    const o = this.options;
    const bounds = (this.scene as Scene<never>).bounds;
    return (this.simulation ??= new FluidSimulation({
      width: o.width ?? bounds.width,
      height: o.height ?? bounds.height,
      max: o.max ?? 600,
      spacing: o.spacing ?? 10,
    }));
  }

  /** Living particles. */
  get count(): number {
    return this.simulation?.count ?? 0;
  }

  /** How the fluid is drawn now; `'auto'` may have changed it. */
  get drawing(): FluidQuality {
    const quality = this.options.quality ?? 'auto';
    if (quality !== 'auto') return quality;
    return this.guard.exceeded ? 'simple' : 'smooth';
  }

  /**
   * Adds a stream of particles at random points around `x` / `y`. Returns how many were added:
   * fewer when the cap is reached, or where the previous ones have not moved away yet (particles
   * put on top of each other would burst apart). More `velocity` or `width` gives a larger flow.
   */
  pour(stream: Pour): number {
    const sim = this.sim();
    const { spacing } = sim.settings;
    const { velocity = { x: 0, y: 0 }, count = 1 } = stream;
    const width = stream.width ?? spacing * 2;
    let added = 0;
    for (let i = 0; i < count; i++) {
      // The scene's generator: a replay pours the same particles.
      const dx = this.scene.random.float(-width / 2, width / 2);
      const dy = this.scene.random.float(-spacing / 2, spacing / 2);
      const x = stream.x - this.x + dx;
      const y = stream.y - this.y + dy;
      if (sim.isFree(x, y, spacing * 0.75) && sim.add(x, y, velocity.x, velocity.y)) added++;
    }
    return added;
  }

  /** Fills a rectangle (scene coordinates) with particles at rest. Returns how many were added. */
  fill(rect: Rect): number {
    const sim = this.sim();
    const { spacing } = sim.settings;
    const height = spacing * 0.87;
    let added = 0;
    const rows = Math.floor(rect.height / height);
    const columns = Math.floor(rect.width / spacing);
    for (let row = rows - 1; row >= 0; row--) {
      const shift = row % 2 === 0 ? 0.25 : 0.75;
      for (let column = 0; column < columns; column++) {
        const x = rect.x - this.x + (column + shift) * spacing;
        const y = rect.y - this.y + (row + 0.5) * height;
        if (sim.add(x, y)) added++;
      }
    }
    return added;
  }

  /** Particles inside a rectangle (scene coordinates): is the cup full? */
  countIn(rect: Rect): number {
    const sim = this.sim();
    let inside = 0;
    for (let i = 0; i < sim.count; i++)
      if (within(rect, sim.x[i]! + this.x, sim.y[i]! + this.y)) inside++;
    return inside;
  }

  /** Removes the particles inside a rectangle (scene coordinates): a drain. Returns how many. */
  drain(rect: Rect): number {
    return this.sim().remove((x, y) => within(rect, x + this.x, y + this.y));
  }

  /** Removes every particle. */
  clear(): void {
    this.sim().count = 0;
  }

  /** Positions of the particles in scene coordinates, for a drawing of your own. */
  get particles(): {
    /** Horizontal position. */
    x: number;
    /** Vertical position. */
    y: number;
  }[] {
    const sim = this.sim();
    return Array.from({ length: sim.count }, (_, i) => ({
      x: sim.x[i]! + this.x,
      y: sim.y[i]! + this.y,
    }));
  }

  protected override stepInternal(dt: number): void {
    const sim = this.sim();
    if (sim.count === 0) return;
    const o = this.options;
    sim.step(dt, o.gravity ?? { x: 0, y: 980 }, o.viscosity ?? 1, this.solids(sim));
  }

  /** Solid objects, solid tiles and physics bodies around the particles, in local coordinates. */
  private solids(sim: FluidSimulation): WorldShape[] {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (let i = 0; i < sim.count; i++) {
      left = Math.min(left, sim.x[i]!);
      right = Math.max(right, sim.x[i]!);
      top = Math.min(top, sim.y[i]!);
      bottom = Math.max(bottom, sim.y[i]!);
    }
    const margin = sim.settings.spacing * 2;
    const area = {
      x: this.x + left - margin,
      y: this.y + top - margin,
      width: right - left + margin * 2,
      height: bottom - top + margin * 2,
    };
    const shapes: WorldShape[] = [];
    const add = (shape: WorldShape) => {
      const b = shapeBounds(shape);
      if (
        b.x < area.x + area.width &&
        b.x + b.width > area.x &&
        b.y < area.y + area.height &&
        b.y + b.height > area.y
      )
        shapes.push(moved(shape, -this.x, -this.y));
    };
    const { mask } = this.collision;
    for (const object of this.scene.objects) {
      if (object === this || !object.alive || !blocks(object)) continue;
      if (mask && !mask.includes(object.collision.layer ?? 'default')) continue;
      const shape = object.worldShape();
      if (shape) add(shape);
    }
    for (const provider of this.scene.collisions.providers)
      for (const solid of provider.solidShapes(area)) if (!solid.jumpThru) add(solid.shape);
    return mergeBoxes(shapes);
  }

  override interpolate(alpha: number, round: boolean): void {
    super.interpolate(alpha, round);
    const sim = this.sim();
    const before = this.drawing;
    const elapsed = this.game.app?.ticker.elapsedMS ?? 0;
    if (sim.count > 0) this.guard.note(elapsed, this.options.frameBudget ?? 22);
    if (!this.view || before !== this.drawing) {
      this.view?.destroy({ children: true });
      addLatePipes(this.game.app?.renderer);
      const webgl = this.game.app?.renderer?.type === RendererType.WEBGL;
      // The smooth look is a WebGL filter; other renderers draw discs.
      this.view = this.addChild(
        new FluidView(sim, this.options, this.drawing === 'smooth' && webgl),
      );
    }
    this.view.redraw(sim, (1 - alpha) * this.game.time.dt);
  }

  override snapshotState(): ReturnType<GameObject['snapshotState']> {
    const sim = this.sim();
    const list = (from: Float64Array) => Array.from(from.subarray(0, sim.count));
    return {
      options: JSON.parse(JSON.stringify(this.options)) as Saved,
      x: list(sim.x),
      y: list(sim.y),
      vx: list(sim.vx),
      vy: list(sim.vy),
    };
  }

  override restoreState(state: Record<string, unknown>): void {
    const saved = state as unknown as SavedFluid;
    if (JSON.stringify(saved.options) !== JSON.stringify(this.options)) {
      this.options = saved.options;
      this.simulation = undefined;
      this.view?.destroy({ children: true });
      this.view = undefined;
    }
    const sim = this.sim();
    sim.count = saved.x.length;
    sim.x.set(saved.x);
    sim.y.set(saved.y);
    sim.vx.set(saved.vx);
    sim.vy.set(saved.vy);
  }
}

function within(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

/** Solid objects and bodies of `@blacklight/physics`, found by name so Rapier is not imported. */
function blocks(object: GameObject): boolean {
  if (object.collision.solid) return true;
  const body = object.behavior('rigidBody') as { options?: { sensor?: boolean } } | undefined;
  return !!body && !body.options?.sensor;
}

function moved(shape: WorldShape, dx: number, dy: number): WorldShape {
  if (dx === 0 && dy === 0) return shape;
  switch (shape.kind) {
    case 'circle':
      return { ...shape, x: shape.x + dx, y: shape.y + dy };
    case 'polygon':
      return { ...shape, points: shape.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
    default:
      return { ...shape, rect: { ...shape.rect, x: shape.rect.x + dx, y: shape.rect.y + dy } };
  }
}

// Particles are soft blobs that add up where they are close; what is dense enough is fluid, what
// barely is gets the edge color.
const FLUID_SHADER = `
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec3 uColor;
uniform vec3 uEdge;
void main() {
  float dense = texture(uTexture, vTextureCoord).a;
  float inside = smoothstep(0.42, 0.5, dense);
  float edge = 1.0 - smoothstep(0.55, 0.8, dense);
  finalColor = vec4(mix(uColor, uEdge, edge * 0.85) * inside, inside);
}`;

/** The particles on screen. */
class FluidView extends Container {
  private readonly sprites: ParticleContainer;
  private readonly texture: Texture;
  private readonly size: number;

  constructor(sim: FluidSimulation, options: ParticleFluidOptions, smooth: boolean) {
    super();
    const { width, height, spacing } = sim.settings;
    const color = options.color ?? 0x3d8bd4;
    this.texture = smooth ? blob() : disc();
    this.size = (smooth ? spacing * 3.4 : spacing * 1.5) / this.texture.width;
    this.sprites = new ParticleContainer({
      texture: this.texture,
      dynamicProperties: { position: true, rotation: false, vertex: false, color: false },
      // Pixi does not measure particles; this is what the filter draws.
      boundsArea: new Rectangle(0, 0, width, height),
    });
    this.addChild(this.sprites);
    if (smooth) this.filters = [fluidFilter(color, options.edgeColor ?? 0xd6efff)];
    else this.sprites.tint = color;
  }

  redraw(sim: FluidSimulation, lag: number): void {
    const list = this.sprites.particleChildren;
    while (list.length > sim.count) this.sprites.removeParticle(list[list.length - 1]!);
    while (list.length < sim.count)
      this.sprites.addParticle(
        new Particle({
          texture: this.texture,
          anchorX: 0.5,
          anchorY: 0.5,
          scaleX: this.size,
          scaleY: this.size,
        }),
      );
    for (let i = 0; i < sim.count; i++) {
      const particle = list[i]!;
      particle.x = sim.x[i]! - sim.vx[i]! * lag;
      particle.y = sim.y[i]! - sim.vy[i]! * lag;
    }
  }
}

function fluidFilter(color: number, edge: number): Filter {
  const rgb = (value: number) =>
    new Float32Array([(value >> 16) & 255, (value >> 8) & 255, value & 255].map((c) => c / 255));
  return new Filter({
    glProgram: GlProgram.from({
      vertex: defaultFilterVert,
      fragment: FLUID_SHADER,
      name: 'bl-fluid',
    }),
    resources: {
      fluidUniforms: new UniformGroup({
        uColor: { value: rgb(color), type: 'vec3<f32>' },
        uEdge: { value: rgb(edge), type: 'vec3<f32>' },
      }),
    },
  });
}

let blobTexture: Texture | undefined;
let discTexture: Texture | undefined;

/** Opacity falling smoothly from the center to the edge. */
function blob(): Texture {
  return (blobTexture ??= dot(32, (r) => (r < 1 ? 0.75 * (1 - r * r) * (1 - r * r) : 0)));
}

/** A disc with a one-pixel soft edge. */
function disc(): Texture {
  return (discTexture ??= dot(32, (r) => Math.min(1, Math.max(0, (1 - r) * 16))));
}

/** A round white texture; `opacity` takes the distance to the center, 1 on the edge. */
function dot(size: number, opacity: (r: number) => number): Texture {
  const resource = new Uint8Array(size * size * 4);
  const center = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = (y * size + x) * 4;
      resource.fill(255, at, at + 3);
      const r = Math.sqrt((x - center) ** 2 + (y - center) ** 2) / (size / 2);
      resource[at + 3] = Math.round(opacity(r) * 255);
    }
  }
  return new Texture({
    source: new BufferImageSource({
      resource,
      width: size,
      height: size,
      scaleMode: 'linear',
      alphaMode: 'premultiply-alpha-on-upload',
    }),
  });
}
