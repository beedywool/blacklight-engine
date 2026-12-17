import { BufferImageSource, Mesh, MeshGeometry, Texture } from 'pixi.js';
import {
  DMath,
  Random,
  WaterZone,
  shapeBounds,
  type GameObject,
  type Rect,
} from '@blacklight/core';
import { addLatePipes } from './pipes';
import { SpringRow } from './springs';

/** Small waves a {@link WaterSurface} makes on its own. */
export interface IdleWaves {
  /** Height of the waves above and below the calm line, in px. @defaultValue `2` */
  amplitude?: number;
  /** Distance between two crests, in px. @defaultValue `180` */
  length?: number;
  /** Speed of the waves in px/s; negative goes left. @defaultValue `40` */
  speed?: number;
}

/** Settings of a {@link WaterSurface}, given as `options` at spawn or to `configure()`. */
export interface WaterSurfaceOptions {
  /** Width of the water in px. @defaultValue the width of the scene */
  width?: number;
  /** Depth of the water under its calm line, in px. @defaultValue `200` */
  depth?: number;
  /** Distance between two springs, in px: smaller is finer and costs more. @defaultValue `8` */
  spacing?: number;
  /** Pull back to the calm line, in 1/s²: higher is stiffer, lower is slower and larger. @defaultValue `12` */
  stiffness?: number;
  /** How fast the waves die out, per second. @defaultValue `1.2` */
  damping?: number;
  /** Speed at which a wave travels along the surface, in px/s. @defaultValue `260` */
  spread?: number;
  /** Waves without any object, or `false` for a still surface. */
  waves?: IdleWaves | false;
  /** Color of the water under the surface. @defaultValue `0x3d8bd4` */
  color?: number;
  /** Color at the bottom. @defaultValue `0x12345c` */
  deepColor?: number;
  /** Color of the line along the surface. @defaultValue `0xd6efff` */
  lineColor?: number;
  /** Thickness of that line in px, `0` for none. @defaultValue `3` */
  lineWidth?: number;
  /** Color of the splash drops. @defaultValue `lineColor` */
  splashColor?: number;
  /** Opacity of the water, 0 to 1. @defaultValue `0.8` */
  opacity?: number;
  /** Bands of flat color from top to bottom instead of a smooth gradient, for pixel art. */
  bands?: number;
  /** Height of the waves and number of drops when an object enters or leaves; `0` turns both off. @defaultValue `1` */
  splash?: number;
  /** Most drops alive at once. @defaultValue `160` */
  maxDrops?: number;
}

/** An object going through the surface, passed to {@link WaterSurface.onSplash}. */
export interface Splash {
  /** The object, or `undefined` for a splash made with `splash()`. */
  object: GameObject | undefined;
  /** Where, in scene coordinates. */
  x: number;
  /** Where, in scene coordinates. */
  y: number;
  /** Vertical speed in px/s: positive enters the water, negative leaves it. */
  speed: number;
}

/** What the surface remembers of an object between two steps. */
interface Seen {
  x: number;
  y: number;
  wet: boolean;
}

/** Slowest crossing that makes a splash, in px/s. */
const SPLASH_SPEED = 40;
/** Fastest crossing taken into account, in px/s. */
const MAX_SPEED = 1200;
/** Objects slower than this along the surface make no bow wave. */
const WAKE_SPEED = 24;
const DROP_GRAVITY = 900;
const DROP_LIFE = 1.6;
const DROP_SIDES = 6;
// Corners of a drop, computed once: the mesh is rewritten every frame.
const DROP_SHAPE = Array.from({ length: DROP_SIDES }, (_, i) => {
  const angle = (2 * DMath.PI * i) / DROP_SIDES;
  return { x: DMath.cos(angle), y: DMath.sin(angle) };
});

/** One drop: `[x, y, vx, vy, age, radius]`, relative to the surface object. */
type Drop = [number, number, number, number, number, number];

/** A value a snapshot can hold. */
type Saved = ReturnType<GameObject['snapshotState']>[string];

/** What a snapshot holds besides the zone's own state. */
interface SavedSurface {
  angularDrag: number | null;
  options: WaterSurfaceOptions;
  offsets: number[];
  speeds: number[];
  seconds: number;
  drops: number[][];
  seen: [id: number, x: number, y: number, wet: boolean][];
  dice: number[];
}

/**
 * Water with an animated surface: a core `WaterZone` whose top edge is a row of springs drawn as a
 * mesh. One object does everything: the `platformer` and `eightDirections` behaviors swim in it,
 * bodies of `@blacklight/physics` float on its waves, objects that enter or leave it make waves
 * and drops, and idle waves keep it alive in between. `buoyancy`, `drag`, `current` and `detects`
 * are those of `WaterZone`.
 *
 * Place it at the left end of the calm water line and give its size in `options`, or give it a box
 * `hitbox` (an area drawn in a map) and place it like any zone. It imports no physics engine:
 * `@blacklight/physics/water` is enough for a game without rigid bodies. The waves run on the
 * fixed step with deterministic math and are part of snapshots, so they are the same for every
 * player of an online game.
 *
 * @example
 * ```ts
 * import { WaterSurface } from '@blacklight/physics/water';
 *
 * create() {
 *   this.spawn(WaterSurface, {
 *     y: 420,
 *     zIndex: 10, // in front of the swimmers
 *     current: { x: 30, y: 0 },
 *     options: { depth: 300, color: 0x2a9d8f, deepColor: 0x0b3b3c, spread: 320 },
 *   });
 * }
 * ```
 */
export class WaterSurface extends WaterZone {
  /** Current settings; change them with `configure()`. */
  options: WaterSurfaceOptions = {};
  /** How fast the water slows the rotation of a physics body down, per second. @defaultValue `drag` */
  angularDrag: number | undefined;
  private area: Rect = { x: 0, y: 0, width: 8, height: 1 };
  private row = new SpringRow(2, 8);
  private before = new Float64Array(2);
  private seconds = 0;
  private drops: Drop[] = [];
  private seen = new Map<number, Seen>();
  // A generator of its own: turning splashes off does not change the rest of the game.
  private readonly dice = new Random('water');
  private body: Mesh<MeshGeometry> | undefined;
  private line: Mesh<MeshGeometry> | undefined;
  private spray: Mesh<MeshGeometry> | undefined;

  constructor() {
    super();
    this.markEngineKeys();
  }

  /** Called when an object goes through the surface fast enough to splash: play a sound here. */
  onSplash?(splash: Splash): void;

  override create(): void {
    this.configure(this.options);
  }

  /** Changes settings, keeping the others. A new `width` or `spacing` calms the water. */
  configure(options: WaterSurfaceOptions): this {
    this.options = { ...this.options, ...options };
    const spacing = this.options.spacing ?? 8;
    if (!(spacing > 0)) {
      throw new Error(
        `WaterSurface: \`spacing\` is ${spacing}. Give the distance between two springs in pixels, for example 8.`,
      );
    }
    const given =
      typeof this.hitbox === 'object' && this.hitbox.type === 'box' ? this.hitbox : undefined;
    this.area = {
      x: given?.x ?? 0,
      y: given?.y ?? 0,
      width: this.options.width ?? given?.width ?? this.scene.bounds.width,
      height: this.options.depth ?? given?.height ?? 200,
    };
    // What swimmers and core's zones use; the waves go over and under its top edge.
    this.hitbox = { type: 'box', ...this.area };
    // Whole intervals: the last spring stands exactly on the right edge.
    const intervals = Math.max(1, Math.round(this.area.width / spacing));
    const exact = this.area.width / intervals;
    if (this.row.count !== intervals + 1 || this.row.spacing !== exact) {
      this.row = new SpringRow(intervals + 1, exact);
      this.before = new Float64Array(intervals + 1);
    }
    this.build();
    return this;
  }

  /** Left end of the calm water line, in scene coordinates. */
  private get lineStart(): number {
    return this.x + this.area.x;
  }

  /** Height (`y`) of the surface above the scene position `x`, waves included. */
  surfaceAt(x: number): number {
    const along = x - this.lineStart;
    return this.surface + this.row.offsetAt(along) + this.idleAt(along, this.seconds);
  }

  /** Height of the calm surface in scene coordinates. */
  override get surface(): number {
    return this.y + this.area.y;
  }

  /** How much of an object is under the waves, from 0 (out of the water) to 1. */
  override depthOf(object: GameObject): number {
    const shape = super.depthOf(object) > 0 ? object.worldShape() : undefined;
    if (!shape) return 0;
    const b = shapeBounds(shape);
    const under = b.y + b.height - this.surfaceAt(b.x + b.width / 2);
    return DMath.min(1, DMath.max(0, under / b.height));
  }

  /** Number of drops in the air. */
  get dropCount(): number {
    return this.drops.length;
  }

  /** Two waves of different lengths in opposite directions: they never repeat in view. */
  private idleAt(x: number, seconds: number): number {
    const waves = this.options.waves;
    if (waves === false) return 0;
    const amplitude = waves?.amplitude ?? 2;
    if (amplitude === 0) return 0;
    const turn = (2 * DMath.PI) / (waves?.length ?? 180);
    const travelled = seconds * (waves?.speed ?? 40);
    return (
      amplitude *
      (0.65 * DMath.sin(turn * (x - travelled)) +
        0.35 * DMath.sin(1.7 * turn * (x + 0.6 * travelled)))
    );
  }

  /**
   * Pushes the surface at the scene position `x` with a vertical speed in px/s: positive pushes
   * down, negative pulls up. `reach` is how far the push is felt, in px.
   */
  disturb(x: number, speed: number, reach = 24): void {
    this.row.push(x - this.lineStart, reach, speed);
  }

  /** A splash at the scene position `x`, as an object of `width` px crossing at `speed` px/s makes. */
  splash(x: number, speed: number, width = 32): void {
    this.splashFor(undefined, x, speed, width);
  }

  private splashFor(object: GameObject | undefined, x: number, speed: number, width: number): void {
    const amount = this.options.splash ?? 1;
    const strength = DMath.min(MAX_SPEED, DMath.abs(speed));
    const y = this.surfaceAt(x);
    if (amount > 0) {
      const direction = speed < 0 ? -1 : 1;
      this.disturb(x, direction * strength * 0.55 * amount, DMath.max(16, width * 0.75));
      const drops = DMath.round(amount * (strength / 45) * DMath.min(2.5, 0.6 + width / 64));
      const free = (this.options.maxDrops ?? 160) - this.drops.length;
      for (let i = 0; i < DMath.min(drops, free); i++) {
        // Drops leave from both sides of the object, outwards.
        const side = i % 2 === 0 ? -1 : 1;
        const dice = this.dice;
        this.drops.push([
          x - this.lineStart + side * width * dice.float(0.25, 0.6),
          y - this.surface,
          side * strength * dice.float(0.04, 0.32),
          -DMath.sqrt(strength) * dice.float(7, 17),
          0,
          dice.float(1.5, 4.5),
        ]);
      }
    }
    this.onSplash?.({ object, x, y, speed });
  }

  protected override stepInternal(dt: number): void {
    this.before.set(this.row.offsets);
    this.seconds += dt;
    this.watchObjects(dt);
    this.row.step(dt, {
      stiffness: this.options.stiffness ?? 12,
      damping: this.options.damping ?? 1.2,
      spread: this.options.spread ?? 260,
    });
    this.stepDrops(dt);
  }

  /** Finds the objects crossing the surface, from how far each moved since the last step. */
  private watchObjects(dt: number): void {
    const { x: left, width, height } = { ...this.area, x: this.lineStart };
    const right = left + width;
    const floor = this.surface + height;
    const seen = new Map<number, Seen>();
    for (const object of this.scene.objects) {
      if (object === this || !object.alive || object.hitbox === 'none' || !this.accepts(object))
        continue;
      const shape = object.worldShape();
      if (!shape) continue;
      const b = shapeBounds(shape);
      const x = b.x + b.width / 2;
      const y = b.y + b.height / 2;
      const last = this.seen.get(object.id);
      const over = b.x < right && b.x + b.width > left;
      const surface = over ? this.surfaceAt(DMath.max(left, DMath.min(x, right))) : 0;
      const wet = over && b.y + b.height > surface && b.y < floor;
      seen.set(object.id, { x, y, wet });
      if (!last) continue;
      const vx = (x - last.x) / dt;
      const vy = (y - last.y) / dt;
      if (wet !== last.wet) {
        // Through the surface, not in or out by the side or the bottom of the water.
        const crossing = wet ? vy : -vy;
        const near = b.y <= surface + DMath.abs(vy) * dt + 1;
        if (crossing > SPLASH_SPEED && near) this.splashFor(object, x, vy, b.width);
      } else if (wet && b.y < surface) this.wake(b, vx, dt);
    }
    this.seen = seen;
  }

  /**
   * An object moving along the line pushes it: a bow wave in front, a trough behind. Moving up and
   * down makes no wave of its own besides the splash: a floating body would feed the waves that
   * lift it and never come to rest.
   */
  private wake(b: Rect, vx: number, dt: number): void {
    if (DMath.abs(vx) <= WAKE_SPEED) return;
    const amount = this.options.splash ?? 1;
    const speed = DMath.max(-MAX_SPEED, DMath.min(MAX_SPEED, vx)) * 3 * dt * amount;
    this.disturb(b.x + b.width, -speed, b.width / 2);
    this.disturb(b.x, speed, b.width / 2);
  }

  private stepDrops(dt: number): void {
    if (this.drops.length === 0) return;
    const { width } = this.area;
    this.drops = this.drops.filter((drop) => {
      drop[3] += DROP_GRAVITY * dt;
      drop[0] += drop[2] * dt;
      drop[1] += drop[3] * dt;
      drop[4] += dt;
      if (drop[4] > DROP_LIFE) return false;
      if (drop[3] < 0 || drop[0] < 0 || drop[0] > width) return true;
      const surface = this.surfaceAt(this.lineStart + drop[0]) - this.surface;
      if (drop[1] < surface) return true;
      this.row.push(drop[0], 10, drop[3] * 0.02 * drop[5]);
      return false;
    });
  }

  // Drawing. The meshes are rewritten once per displayed frame, between two steps.

  private build(): void {
    addLatePipes(this.game.app?.renderer);
    for (const mesh of [this.body, this.line, this.spray]) mesh?.destroy();
    const o = this.options;
    const { count } = this.row;
    this.body = this.addChild(strip(count, gradient(o)));
    this.body.alpha = o.opacity ?? 0.8;
    this.line = this.addChild(strip(count, Texture.WHITE));
    this.line.tint = o.lineColor ?? 0xd6efff;
    this.line.visible = (o.lineWidth ?? 3) > 0;
    this.spray = this.addChild(fans(o.maxDrops ?? 160));
    this.spray.tint = o.splashColor ?? o.lineColor ?? 0xd6efff;
    for (const mesh of [this.body, this.line, this.spray])
      mesh.position.set(this.area.x, this.area.y);
    this.redraw(1, false);
  }

  override interpolate(alpha: number, round: boolean): void {
    super.interpolate(alpha, round);
    this.redraw(alpha, round);
  }

  private redraw(alpha: number, round: boolean): void {
    if (!this.body || !this.line || !this.spray) return;
    const { count, spacing, offsets } = this.row;
    const body = this.body.geometry.positions;
    const line = this.line.geometry.positions;
    const shades = this.body.geometry.uvs;
    const depth = this.area.height;
    const lineWidth = this.options.lineWidth ?? 3;
    // Between two steps, like the position of every object.
    const lag = (1 - alpha) * (this.scene?.game.time.dt ?? 0);
    const seconds = this.seconds - lag;
    for (let i = 0; i < count; i++) {
      const x = i * spacing;
      const before = this.before[i]!;
      let y = before + (offsets[i]! - before) * alpha + this.idleAt(x, seconds);
      if (round) y = Math.round(y);
      y = Math.min(y, depth);
      const at = i * 4;
      body[at] = body[at + 2] = line[at] = line[at + 2] = x;
      body[at + 1] = line[at + 1] = y;
      body[at + 3] = depth;
      line[at + 3] = y + lineWidth;
      // The gradient belongs to the water, not to the column: a wave does not stretch the colors.
      shades[at + 1] = Math.max(0, y / depth);
    }
    this.body.geometry.getBuffer('aPosition').update();
    this.body.geometry.getBuffer('aUV').update();
    this.line.geometry.getBuffer('aPosition').update();
    this.redrawDrops(lag);
  }

  private redrawDrops(lag: number): void {
    const spray = this.spray!;
    spray.visible = this.drops.length > 0;
    if (!spray.visible) return;
    const positions = spray.geometry.positions;
    positions.fill(0);
    let at = 0;
    for (const [x, y, vx, vy, age, radius] of this.drops) {
      const size = radius * (1 - (age / DROP_LIFE) * 0.6);
      for (const corner of DROP_SHAPE) {
        positions[at++] = x - vx * lag + corner.x * size;
        positions[at++] = y - vy * lag + corner.y * size;
      }
    }
    spray.geometry.getBuffer('aPosition').update();
  }

  override snapshotState(): ReturnType<GameObject['snapshotState']> {
    return {
      ...super.snapshotState(),
      angularDrag: this.angularDrag ?? null,
      options: JSON.parse(JSON.stringify(this.options)) as Saved,
      offsets: Array.from(this.row.offsets),
      speeds: Array.from(this.row.speeds),
      seconds: this.seconds,
      drops: this.drops.map((drop) => [...drop]),
      seen: [...this.seen].map(([id, { x, y, wet }]) => [id, x, y, wet]),
      dice: [...this.dice.state],
    };
  }

  override restoreState(state: Record<string, unknown>): void {
    super.restoreState(state);
    const saved = state as unknown as SavedSurface;
    this.angularDrag = saved.angularDrag ?? undefined;
    // Rebuilding the meshes is only needed when the settings changed or the object is new.
    if (
      !this.body ||
      saved.offsets.length !== this.row.count ||
      JSON.stringify(saved.options) !== JSON.stringify(this.options)
    ) {
      this.options = {};
      this.configure(saved.options);
    }
    this.row.offsets.set(saved.offsets);
    this.row.speeds.set(saved.speeds);
    this.before.set(saved.offsets);
    this.seconds = saved.seconds;
    this.drops = saved.drops.map((drop) => [...drop] as Drop);
    this.seen = new Map(saved.seen.map(([id, x, y, wet]) => [id, { x, y, wet }]));
    this.dice.state = [...saved.dice] as Random['state'];
  }
}

/** A ribbon of `count` columns, two points each: the top edge moves, the bottom edge follows. */
function strip(count: number, texture: Texture): Mesh<MeshGeometry> {
  const uvs = new Float32Array(count * 4);
  const indices = new Uint32Array((count - 1) * 6);
  for (let i = 0; i < count; i++) {
    uvs.set([i / (count - 1), 0, i / (count - 1), 1], i * 4);
    if (i < count - 1) {
      const a = i * 2;
      indices.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], i * 6);
    }
  }
  return dynamicMesh(new Float32Array(count * 4), uvs, indices, texture);
}

/** Room for `count` drops; unused ones are flat and draw nothing. */
function fans(count: number): Mesh<MeshGeometry> {
  const room = Math.max(1, count);
  const points = room * DROP_SIDES;
  const indices = new Uint32Array(room * (DROP_SIDES - 2) * 3);
  let at = 0;
  for (let drop = 0; drop < room; drop++) {
    const first = drop * DROP_SIDES;
    for (let i = 1; i < DROP_SIDES - 1; i++) {
      indices[at++] = first;
      indices[at++] = first + i;
      indices[at++] = first + i + 1;
    }
  }
  return dynamicMesh(
    new Float32Array(points * 2),
    new Float32Array(points * 2).fill(0.5),
    indices,
    Texture.WHITE,
  );
}

function dynamicMesh(
  positions: Float32Array,
  uvs: Float32Array,
  indices: Uint32Array,
  texture: Texture,
): Mesh<MeshGeometry> {
  const geometry = new MeshGeometry({ positions, uvs, indices });
  // A batch copies the points when it is built; these change every frame.
  geometry.batchMode = 'no-batch';
  return new Mesh({ geometry, texture });
}

const gradients = new Map<string, Texture>();

/** A 1-pixel-wide texture from `color` to `deepColor`, shared by waters of the same colors. */
function gradient(options: WaterSurfaceOptions): Texture {
  const from = options.color ?? 0x3d8bd4;
  const to = options.deepColor ?? 0x12345c;
  const bands = options.bands ? Math.max(2, Math.round(options.bands)) : 0;
  const key = `${from},${to},${bands}`;
  let texture = gradients.get(key);
  if (!texture) {
    const height = bands || 64;
    const resource = new Uint8Array(height * 4);
    for (let row = 0; row < height; row++) {
      const t = row / (height - 1);
      for (let channel = 0; channel < 3; channel++) {
        const shift = 16 - channel * 8;
        const a = (from >> shift) & 255;
        const b = (to >> shift) & 255;
        resource[row * 4 + channel] = Math.round(a + (b - a) * t);
      }
      resource[row * 4 + 3] = 255;
    }
    texture = new Texture({
      source: new BufferImageSource({
        resource,
        width: 1,
        height,
        scaleMode: bands ? 'nearest' : 'linear',
      }),
    });
    gradients.set(key, texture);
  }
  return texture;
}
