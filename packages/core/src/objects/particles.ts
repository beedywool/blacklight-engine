import { Graphics as PixiGraphics, Particle, ParticleContainer, type Texture } from 'pixi.js';
import { DEG } from '../math';
import { between, birth, lookAt } from './particle-math';
import { IMAGE_EXTENSIONS } from '../assets';
import type { AssetKey, ParticleKey } from '../register';
import { didYouMean } from '../suggest';
import { GameObject } from './game-object';
import { TIME_EPSILON_MS } from '../time-epsilon';

type Range = number | [number, number];

/** A point of {@link EmitterOptions.scaleCurve} or {@link EmitterOptions.alphaCurve}. */
export interface CurvePoint {
  /** Moment of the particle's life, from `0` (birth) to `1` (death). */
  at: number;
  /** Value at that moment; straight lines join the points. */
  value: number;
}

/** A point of {@link EmitterOptions.colors}. */
export interface ColorPoint {
  /** Moment of the particle's life, from `0` (birth) to `1` (death). */
  at: number;
  /** Tint at that moment: `0xff5500` or `'#ff5500'`. */
  color: number | string;
}

/** Images every game has, for particles without a `texture`; each is white and 16 × 16 px. */
export type ParticleShape = 'circle' | 'soft' | 'square' | 'star';

/** Settings of a {@link Particles} emitter, passed as `options` at spawn or to `configure()`. */
export interface EmitterOptions {
  /** Particle image; the built-in `shape` when omitted. */
  texture?: AssetKey;
  /** Built-in image used without `texture`. @defaultValue `'circle'` */
  shape?: ParticleShape;
  /** Particles per second while emitting. @defaultValue `20` */
  rate?: number;
  /** Lifetime in ms. @defaultValue `[600, 1000]` */
  lifetime?: Range;
  /** Initial speed in px/s. @defaultValue `[60, 120]` */
  speed?: Range;
  /** Emission direction in degrees (0 = right, 90 = down). @defaultValue `[0, 360]` */
  angle?: Range;
  /** Acceleration in px/s². */
  gravity?: {
    /** Horizontal acceleration in px/s². */
    x: number;
    /** Vertical acceleration in px/s² (positive pulls down). */
    y: number;
  };
  /** Scale at birth and at death. @defaultValue `[1, 1]` */
  scale?: [number, number];
  /** Alpha at birth and at death. @defaultValue `[1, 0]` */
  alpha?: [number, number];
  /** Tint, or tint at birth and at death. */
  tint?: number | [number, number];
  /** Scale over the particle's life, in order of `at`; used instead of `scale`. */
  scaleCurve?: CurvePoint[];
  /** Alpha over the particle's life, in order of `at`; used instead of `alpha`. */
  alphaCurve?: CurvePoint[];
  /** Tint over the particle's life, in order of `at`; used instead of `tint`. */
  colors?: ColorPoint[];
  /** Spin in degrees per second. */
  spin?: Range;
  /** Angle of the image at birth, in degrees. @defaultValue `0` */
  rotation?: Range;
  /** Turns each particle to face where it moves (rain, sparks); `rotation` and `spin` are ignored. */
  align?: boolean;
  /** Width of the image divided by its height: `6` makes a streak of a dot. @defaultValue `1` */
  stretch?: number;
  /** Spawn area around the emitter: a radius or a rectangle size. */
  area?:
    | number
    | {
        /** Width of the spawn rectangle, centered on the emitter. */
        width: number;
        /** Height of the spawn rectangle, centered on the emitter. */
        height: number;
      };
  /** Most particles alive at once. @defaultValue `500` */
  max?: number;
  /** Additive blending for glows and sparks. */
  additive?: boolean;
  /** Emit as soon as spawned. @defaultValue `true` */
  emitting?: boolean;
  /** Particles emitted at once when the effect starts (at spawn and by `play()`). */
  burst?: number;
}

/**
 * Content of a `<name>.particles.json` file, written by the particle editor of the VS Code
 * extension (JSON Schema: `@blacklight/core/schema/particles.schema.json`): the same settings as
 * {@link EmitterOptions}.
 *
 * @example
 * ```json
 * { "rate": 60, "angle": [260, 280], "shape": "soft", "additive": true,
 *   "colors": [{ "at": 0, "color": "#ffd27a" }, { "at": 1, "color": "#5a1200" }] }
 * ```
 */
export interface ParticlesFile extends EmitterOptions {
  /** Path or URL of the JSON Schema, for editors; ignored by the engine. */
  $schema?: string;
}

/**
 * What `import fire from './fire.particles.json'` gives TypeScript: a {@link ParticlesFile} whose
 * ranges and names are not narrowed yet (JSON arrays are not tuples). `Particles.play()` accepts it;
 * the file is validated against the schema in the editor and by `blacklight lint`.
 */
export type ParticlesFileInput = {
  [K in keyof ParticlesFile]: K extends 'shape'
    ? string
    : NonNullable<ParticlesFile[K]> extends Range
      ? number | number[]
      : NonNullable<ParticlesFile[K]> extends [number, number]
        ? number[]
        : K extends 'tint'
          ? number | number[]
          : ParticlesFile[K];
};

interface Live {
  particle: Particle;
  vx: number;
  vy: number;
  age: number;
  life: number;
  spin: number;
}

/** Effects of the game's `.particles.json` files, by project path. */
const effects = new Map<string, ParticlesFile>();
/**
 * The file each emitter plays, for the hot reload.
 * @internal
 */
export const EFFECT_FILES = new WeakMap<Particles, string>();

const EFFECT_SUFFIX = /\.particles\.json$/;
const effectName = (path: string) =>
  path.slice(path.lastIndexOf('/') + 1).replace(EFFECT_SUFFIX, '');

/**
 * Makes effects playable by name: `play('campfire')` finds `objects/fire/campfire.particles.json`.
 * The generated entry calls it with every `.particles.json` of the game, and again when one is
 * saved while the game runs; call it yourself only in a page the CLI does not build.
 *
 * @param files - Contents by project path.
 * @example
 * ```ts
 * import campfire from './campfire.particles.json';
 *
 * registerParticles({ 'objects/fire/campfire.particles.json': campfire });
 * ```
 */
export function registerParticles(files: Record<string, ParticlesFileInput>): void {
  for (const [path, file] of Object.entries(files)) effects.set(path, file as ParticlesFile);
}

/**
 * The contents registered by {@link registerParticles}.
 * @internal
 */
export function registeredParticles(): ReadonlyMap<string, ParticlesFile> {
  return effects;
}

/** The file a name means: an exact path, then the scene's own file, then the only one so named. */
function findEffect(name: string, scene: string): string {
  if (effects.has(name)) return name;
  const found = [...effects.keys()].filter((path) => effectName(path) === name);
  const file = found.find((path) => path.startsWith(`scenes/${scene}/`)) ?? found[0];
  if (!file)
    throw new Error(
      `No particle effect named "${name}".${didYouMean(name, [...effects.keys()].map(effectName))} Effects are the <name>.particles.json files of the game.`,
    );
  if (found.length > 1 && !file.startsWith(`scenes/${scene}/`))
    throw new Error(
      `${found.length} particle effects are named "${name}": ${found.join(', ')}. Rename one, or play it by its path.`,
    );
  return file;
}

/** Built-in pictures, drawn once by each game: one on the same page cannot use another's. */
const shapes = new WeakMap<object, Map<ParticleShape, Texture>>();

/** A built-in image: white, 16 × 16 px, drawn finer than that for large particles. */
function shapeTexture(game: GameObject['game'], shape: ParticleShape): Texture {
  const { renderer } = game.app;
  let drawn = shapes.get(renderer);
  if (!drawn) shapes.set(renderer, (drawn = new Map()));
  let texture = drawn.get(shape);
  if (texture) return texture;
  const g = new PixiGraphics();
  if (shape === 'square') g.rect(0, 0, 16, 16).fill({ color: 0xffffff });
  else if (shape === 'star') g.star(8, 8, 4, 8, 1.8).fill({ color: 0xffffff });
  else if (shape === 'soft')
    // Discs on top of each other: light at the edge, opaque in the middle.
    for (let r = 16; r > 0; r--) g.circle(8, 8, r / 2).fill({ color: 0xffffff, alpha: 0.16 });
  else g.circle(8, 8, 8).fill({ color: 0xffffff });
  texture = renderer.generateTexture(
    shape === 'circle' ? g : { target: g, resolution: 4, antialias: true },
  );
  g.destroy();
  drawn.set(shape, texture);
  return texture;
}

/**
 * Particle emitter: sparks, smoke, confetti. Randomness comes from the scene's seeded generator,
 * so effects replay the same way. An effect is a `<name>.particles.json` file, edited with a live
 * preview in VS Code, or options given in code.
 *
 * @example
 * ```ts
 * this.spawn(Particles, { x: 320, y: 200, effect: 'campfire' }); // campfire.particles.json
 *
 * const sparks = this.spawn(Particles, { x: 320, y: 200 });
 * sparks.configure({ rate: 0, speed: [120, 260], tint: [0xffd60a, 0xff5500], additive: true });
 * sparks.burst(40);
 * ```
 */
export class Particles extends GameObject {
  /** Current settings; change them with `configure()` so the texture and blending follow. */
  options: EmitterOptions = {};
  /**
   * Name of the effect file to play, as a spawn prop or an object's field: `'campfire'` for
   * `campfire.particles.json`. Later, `play()` changes it.
   */
  effect: ParticleKey | undefined;
  /** Emits `rate` particles per second while `true`; `burst()` works either way. */
  emitting = true;
  /** The Pixi container that holds the particles. */
  readonly container = new ParticleContainer({
    dynamicProperties: { position: true, rotation: true, vertex: true, color: true },
  });
  private live: Live[] = [];
  private debt = 0;

  constructor() {
    super();
    this.addChild(this.container);
    this.markEngineKeys();
  }

  override create(): void {
    if (this.effect !== undefined) this.play(this.effect);
    else this.start(this.options);
  }

  override onRestore(): void {
    this.applyBlend();
  }

  override snapshotState() {
    return {
      options: JSON.parse(JSON.stringify(this.options)),
      emitting: this.emitting,
      ...(this.effect !== undefined && { effect: this.effect }),
    };
  }

  override restoreState(state: Record<string, unknown>): void {
    this.options = state.options as EmitterOptions;
    this.emitting = !!state.emitting;
    this.effect = state.effect as ParticleKey | undefined;
  }

  /** Replaces the emitter options. */
  configure(options: EmitterOptions): this {
    this.options = options;
    this.effect = undefined;
    EFFECT_FILES.delete(this);
    this.emitting = options.emitting ?? this.emitting;
    this.applyBlend();
    return this;
  }

  /**
   * Plays an effect: emits at its `rate`, and its `burst` at once. Takes the name of a
   * `.particles.json` file or its imported content. Particles already in the air finish their life
   * with the settings of the new effect.
   *
   * @throws Error when no effect has this name.
   * @example
   * ```ts
   * this.sparks = this.spawn(Particles, { x: 320, y: 200, effect: 'sparks' });
   * this.sparks.play('sparks'); // one more burst
   * ```
   */
  play(effect: ParticleKey | ParticlesFileInput): this {
    if (typeof effect !== 'string') return this.start({ ...(effect as ParticlesFile) });
    const file = findEffect(effect, this.scene.name);
    this.start({ ...effects.get(file)! });
    this.effect = effect;
    EFFECT_FILES.set(this, file);
    return this;
  }

  private start(options: EmitterOptions): this {
    this.configure(options);
    this.burst(options.burst ?? 0);
    return this;
  }

  private applyBlend(): void {
    this.container.blendMode = this.options.additive ? 'add' : 'normal';
  }

  /** Number of living particles. */
  get count(): number {
    return this.live.length;
  }

  /** Share of a particle still to draw, when the quality leaves some out. */
  private drawn = 0;

  /** Emits `count` particles at once. */
  burst(count: number): void {
    for (let i = 0; i < count; i++) this.spawnParticle();
  }

  private texture(): Texture {
    if (this.options.texture) {
      const path = this.game.assets.find(this.options.texture, {
        baseDir: (this.constructor as typeof Particles).objectPath,
        preferDirs: [...folderOf(EFFECT_FILES.get(this)), `scenes/${this.scene.name}`],
        extensions: IMAGE_EXTENSIONS,
      })[0]!;
      return this.game.assets.texture(path);
    }
    return shapeTexture(this.game, this.options.shape ?? 'circle');
  }

  private spawnParticle(): void {
    if (this.live.length >= (this.options.max ?? 500)) return;
    const o = this.options;
    const { x, y, vx, vy } = birth(o, this.scene.random);
    const particle = new Particle({ texture: this.texture(), x, y, anchorX: 0.5, anchorY: 0.5 });
    // Those left out live all the same: `count` and the random numbers do not depend on what is drawn.
    this.drawn += this.game.quality?.drawn.particles ?? 1;
    if (this.drawn >= 1 - 1e-9) {
      this.drawn--;
      this.container.addParticle(particle);
    }
    this.live.push({
      particle,
      vx,
      vy,
      age: 0,
      life: between(o.lifetime, [600, 1000], this.scene.random),
      spin: between(o.spin, [0, 0], this.scene.random) * DEG,
    });
    // Drawn only when asked: effects without it keep the random sequence they always had.
    if (o.rotation !== undefined)
      particle.rotation = between(o.rotation, [0, 0], this.scene.random) * DEG;
  }

  protected override stepInternal(dt: number): void {
    const o = this.options;
    const rate = o.rate ?? 20;
    if (this.emitting && rate > 0) {
      this.debt += rate * dt;
      // The epsilon (in particles) absorbs float drift: 10 per second must make one every 6 steps.
      while (this.debt >= 1 - (rate * TIME_EPSILON_MS) / 1000) {
        this.spawnParticle();
        this.debt--;
      }
    }
    const stretch = o.stretch ?? 1;
    const survivors: Live[] = [];
    for (const p of this.live) {
      p.age += dt * 1000;
      // The epsilon absorbs float drift: a 500 ms particle lives exactly 30 steps at 60 Hz.
      if (p.age >= p.life - TIME_EPSILON_MS) {
        this.container.removeParticle(p.particle);
        continue;
      }
      const t = p.age / p.life;
      p.vx += (o.gravity?.x ?? 0) * dt;
      p.vy += (o.gravity?.y ?? 0) * dt;
      p.particle.x += p.vx * dt;
      p.particle.y += p.vy * dt;
      if (o.align) p.particle.rotation = Math.atan2(p.vy, p.vx);
      else p.particle.rotation += p.spin * dt;
      const look = lookAt(o, t);
      p.particle.scaleX = look.scale * stretch;
      p.particle.scaleY = look.scale;
      p.particle.alpha = look.alpha;
      if (look.tint !== undefined) p.particle.tint = look.tint;
      survivors.push(p);
    }
    this.live = survivors;
  }
}

/** Folder of a file, as a list to spread: none without a file. */
function folderOf(file: string | undefined): string[] {
  return file ? [file.slice(0, Math.max(0, file.lastIndexOf('/')))] : [];
}
