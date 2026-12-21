import { didYouMean, DMath, type GameObject, type Rect, type Scene } from '@blacklight/core';
import {
  Rectangle,
  RendererType,
  type Container,
  type Renderer,
  type WebGLRenderer,
} from 'pixi.js';
import { Casters, drawnAt, type CasterChoice } from './casters';
import { toNumber, toRgb, type Rgb } from './color';
import { DayCycle } from './day-night';
import { LightFilter } from './filter';
import { blocksSight, visibilityPolygon, type Edge, type LightPoint } from './geometry';
import { lightRenderer, type LightDraw, type LightMap } from './gl';
import { AmbientLight, PointLight, SpotLight } from './light';
import { NormalMap } from './normal-map';
import {
  detectLightQuality,
  lowerQuality,
  LIGHT_BUDGETS,
  type LightBudget,
  type LightCandidate,
  type LightQuality,
} from './quality';

/**
 * Lighting of a scene, written as `static lighting` in it. Every field is optional.
 *
 * @example
 * ```ts
 * import { Scene } from '@blacklight/core';
 * import { lighting, type LightingOptions } from '@blacklight/lights';
 *
 * export default class Cave extends Scene {
 *   static layers = ['ground', 'actors', 'glow'];
 *   static lighting: LightingOptions = { look: 'pixel', ambient: 0x202840, layers: ['ground', 'actors'] };
 *
 *   create() {
 *     lighting(this);
 *   }
 * }
 * ```
 */
export interface LightingOptions {
  /**
   * `'smooth'`: gradients and soft shadows. `'pixel'`: light in hard steps, hard shadows, both on
   * the grid of the game's pixels.
   * @defaultValue `'pixel'` when the game's resolution has `pixelArt`, else `'smooth'`
   */
  look?: 'smooth' | 'pixel';
  /** Layers the lights reach. The HUD is never lit. @defaultValue every layer of the scene */
  layers?: string[];
  /** Light everywhere, for scenes without {@link AmbientLight} or `DayNight`. @defaultValue `0x404040` */
  ambient?: number;
  /**
   * What makes shadows: `'hitboxes'` is every visible object with a hitbox in a lit layer,
   * `'solids'` the ones with `collision.solid`. Solid tiles always do.
   * @defaultValue `'hitboxes'`
   */
  casters?: CasterChoice;
  /**
   * Where a shadow starts: `'behind'` the object, which is itself lit (seen from above), or at its
   * `'front'`, which leaves walls dark inside (seen from the side).
   * @defaultValue `'behind'`
   */
  shadowStart?: 'behind' | 'front';
  /**
   * How far lights can brighten what they reach, as a multiple of its own colors: `1` lights images
   * up to their own colors at most, `2` lets lights double them, so a colored light still shows on a
   * dark wall (neon in a dim room). Above 1, the light map loses as much precision.
   * @defaultValue `1`
   */
  overbright?: number;
  /** Steps of brightness in the pixel look. @defaultValue `4` */
  steps?: number;
  /** Size of the light's pixels in scene pixels, in the pixel look. @defaultValue `1` */
  pixelSize?: number;
  /**
   * Height of the ground's circle for a width of 1: `0.5` draws lights as 2:1 ellipses, as they
   * fall on the ground of an isometric map.
   * @defaultValue `1`
   */
  groundRatio?: number;
  /**
   * `'auto'` picks a level from the GPU ({@link detectLightQuality}). Also a property of
   * {@link Lighting}, for a settings menu.
   * @defaultValue `'auto'`
   */
  quality?: 'auto' | LightQuality;
  /** Most lights drawn in a view, by quality level. @defaultValue {@link LIGHT_BUDGETS} */
  maxLights?: Partial<Record<LightQuality, number>>;
}

/** What the last frame drew, for a debug display and tests. */
export interface LightingStats {
  /** Views drawn: one per camera. */
  views: number;
  /** Lights drawn, all views together. */
  lights: number;
  /** Lights drawn with shadows. */
  shadowed: number;
  /** Edges that made shadows. */
  edges: number;
  /** Lights in view that the quality level left out, all views together. */
  skipped: number;
}

/** A light of this frame. */
export interface ActiveLight extends LightCandidate {
  light: PointLight;
  /** Height its ground is drawn above the flat ground. */
  elevation: number;
  rotation: number;
  color: Rgb;
}

/** Filter area of a lit layer; Pixi cuts it to the screen. */
const WHOLE_LAYER = new Rectangle(-1e6, -1e6, 2e6, 2e6);

/** Area looked at for `lightAt`: everything. */
const EVERYWHERE: Rect = { x: -1e9, y: -1e9, width: 2e9, height: 2e9 };

/**
 * The lighting of one scene: which layers are lit, how, and at what quality. Get it with
 * {@link lighting}; it ends with the scene.
 *
 * @example
 * ```ts
 * const light = lighting(this);
 * light.quality = this.game.settings.get('lights', 'auto');
 * if (light.lightAt(this.player.x, this.player.y) < 0.3) this.player.hidden = true;
 * ```
 */
export class Lighting {
  /** The options in effect, defaults filled in. */
  readonly options: Readonly<Required<Omit<LightingOptions, 'maxLights' | 'quality'>>> &
    Pick<LightingOptions, 'maxLights'>;
  /** What the last frame drew. */
  readonly stats: LightingStats = { views: 0, lights: 0, shadowed: 0, edges: 0, skipped: 0 };
  /** Quality asked for; change it at any time. {@link Lighting.level} is the one in use. */
  quality: 'auto' | LightQuality;

  private detected: LightQuality | undefined;
  private readonly lit: { container: Container; filter?: LightFilter; tint: number }[];
  private readonly casters: Casters;
  private readonly logicCasters: Casters;
  private active: ActiveLight[] = [];
  private ambientNow: Rgb = [1, 1, 1];
  /** Changes with every render of the scene, so each camera gets its own light map. */
  private frame = 0;
  private edgeCache = new Map<PointLight, Edge[]>();
  private readonly hook: { prerender(options: { container: Container }): void };
  private readonly renderer: Renderer | undefined;
  private readonly listeners: (() => void)[] = [];

  /** @internal Use {@link lighting}. */
  constructor(
    /** The scene it lights. */
    readonly scene: Scene<never>,
  ) {
    const type = scene.constructor as typeof Scene & { lighting?: LightingOptions };
    const given = type.lighting ?? {};
    const layers = given.layers ?? type.layers;
    for (const name of layers) {
      if (type.layers.includes(name)) continue;
      throw new Error(
        name === 'hud'
          ? 'The HUD cannot be lit: `layers` of `static lighting` takes layers of the world.'
          : `\`static lighting\` of scene "${scene.name}" lights the layer "${name}", which \`static layers\` does not declare.${didYouMean(name, type.layers)}`,
      );
    }
    this.options = {
      look: given.look ?? (scene.game.config.resolution.pixelArt ? 'pixel' : 'smooth'),
      layers,
      ambient: given.ambient ?? 0x404040,
      casters: given.casters ?? 'hitboxes',
      shadowStart: given.shadowStart ?? 'behind',
      overbright: Math.max(1, positive(given.overbright ?? 1, 'overbright')),
      steps: Math.max(1, Math.round(given.steps ?? 4)),
      pixelSize: positive(given.pixelSize ?? 1, 'pixelSize'),
      groundRatio: positive(given.groundRatio ?? 1, 'groundRatio'),
      maxLights: given.maxLights,
    };
    this.quality = given.quality ?? 'auto';
    this.lit = layers.map((name) => ({
      container: scene.layer(name),
      tint: 0xffffff,
    }));
    const isLit = (container: Container) => this.lit.some((l) => l.container === container);
    this.casters = new Casters(scene, this.options.casters, isLit);
    this.logicCasters = new Casters(scene, this.options.casters, isLit);
    this.hook = { prerender: (options) => this.prerender(options.container) };
    // Headless tests run scenes without a renderer.
    this.renderer = scene.game.app?.renderer;
    if (!this.renderer) return;
    this.renderer.runners.prerender.add(this.hook);
    // Every camera of a frame adds to the same numbers.
    const reset = () =>
      Object.assign(this.stats, { views: 0, lights: 0, shadowed: 0, edges: 0, skipped: 0 });
    this.listeners = [
      scene.game.events.on('frame', reset),
      scene.game.events.on('step', reset),
      () => this.renderer?.runners.prerender.remove(this.hook),
    ];
  }

  /** The quality level in use. */
  get level(): LightQuality {
    if (this.quality !== 'auto') return this.usable ? this.quality : 'tint';
    this.detected ??= detectLightQuality(deviceOf(this.renderer));
    return lowerQuality(this.detected, this.scene.game.quality?.drawn.lights ?? 0);
  }

  /** The level in use with its light count (after `maxLights`). */
  get budget(): LightBudget {
    const { level } = this;
    const budget = LIGHT_BUDGETS[level];
    return { ...budget, maxLights: this.options.maxLights?.[level] ?? budget.maxLights };
  }

  /** The light map needs WebGL 2, whatever the quality asked for. */
  private get usable(): boolean {
    return !this.renderer || deviceOf(this.renderer).webgl >= 2;
  }

  /** Ambient light now, from the scene's ambient lights and clock. */
  get ambient(): number {
    return toNumber(this.ambientLight());
  }

  private ambientLight(): Rgb {
    const sum: Rgb = [0, 0, 0];
    let found = false;
    for (const object of this.scene.objects) {
      if (!object.alive || !object.visible) continue;
      let color: number;
      let level = 1;
      if (object instanceof AmbientLight) {
        color = object.color;
        level = object.level;
      } else if (object instanceof DayCycle) color = object.color;
      else continue;
      found = true;
      const rgb = toRgb(color);
      for (let i = 0; i < 3; i++) sum[i]! += rgb[i]! * level;
    }
    return found ? sum : toRgb(this.options.ambient);
  }

  /**
   * How lit a point of the scene is, 0 (dark) to 1: ambient light, every light that reaches it and
   * the shadows, whatever the device draws. The result is the same on every machine, so games can
   * decide with it (a guard that sees only what is lit).
   *
   * Costs about as much as one raycast per light in reach.
   */
  lightAt(x: number, y: number): number {
    const { groundRatio } = this.options;
    const light = this.ambientLight();
    const reaching: { light: PointLight; x: number; y: number; level: number }[] = [];
    for (const object of this.scene.objects) {
      if (!(object instanceof PointLight) || !object.alive || !this.isOn(object)) continue;
      const t = object.sceneTransform();
      const dx = x - t.x;
      const dy = (y - t.y) / groundRatio;
      const distance = Math.sqrt(dx * dx + dy * dy);
      let level = object.level * object.attenuation(distance);
      if (object instanceof SpotLight && distance > 0) {
        const dirX = DMath.cos(t.rotation);
        const dirY = DMath.sin(t.rotation) / groundRatio;
        const length = Math.sqrt(dirX * dirX + dirY * dirY);
        const { outer, inner } = object.cosines;
        const cos = (dx * dirX + dy * dirY) / (distance * length);
        level *= object.cone >= 360 ? 1 : smoothstep(outer, inner, cos);
      }
      if (level > 0) reaching.push({ light: object, x: t.x, y: t.y, level });
    }
    if (reaching.some((r) => r.light.shadows)) this.logicCasters.refresh(EVERYWHERE, false);
    for (const { light: source, x: fromX, y: fromY, level } of reaching) {
      if (source.shadows) {
        const edges = this.logicCasters.edgesFor(
          source,
          fromX,
          fromY,
          source.radius,
          this.options.shadowStart === 'behind',
        );
        if (blocksSight(edges, fromX, fromY, x, y)) continue;
      }
      const rgb = toRgb(source.color);
      for (let i = 0; i < 3; i++) light[i]! += rgb[i]! * level;
    }
    return Math.min(1, Math.max(light[0], light[1], light[2]));
  }

  /**
   * The area a light reaches around what blocks it, as a polygon in scene coordinates: to draw a
   * guard's field of view or debug shadows. Spots give the area of their full circle.
   */
  visibleArea(light: PointLight): LightPoint[] {
    this.logicCasters.refresh(EVERYWHERE, false);
    const { x, y } = light.sceneTransform();
    const edges = this.logicCasters.edgesFor(
      light,
      x,
      y,
      light.radius,
      this.options.shadowStart === 'behind',
    );
    return visibilityPolygon(edges, x, y, light.radius).map((p) => ({ x: p.x + x, y: p.y + y }));
  }

  private isOn(object: GameObject): boolean {
    for (let node: Container | null = object; node; node = node.parent)
      if (!node.visible) return false;
    return true;
  }

  // Drawing.

  /** Runs before every render of the Pixi renderer: prepares the lights if it draws this scene. */
  private prerender(root: Container): void {
    const { world } = this.scene;
    let node: Container | null = world;
    while (node && node !== root) node = node.parent;
    if (!node) return;
    this.frame++;
    this.ambientNow = this.ambientLight();
    const { level } = this;
    const tint = level === 'tint';
    for (const entry of this.lit) {
      // The fallback colors the layer itself: no light map, no filter.
      const color = tint ? toNumber(this.ambientNow) : 0xffffff;
      if (entry.tint !== color) entry.container.tint = entry.tint = color;
      const filters = (entry.container.filters ?? []) as readonly unknown[];
      // Made on the first frame: headless games have no shaders.
      const filter = tint ? entry.filter : (entry.filter ??= new LightFilter(this));
      if (!filter) continue;
      const { container } = entry;
      const has = filters.includes(filter);
      if (tint && has) container.filters = container.filters.filter((f) => f !== filter);
      // A game that sets its own filters on a layer keeps the light under them.
      if (!tint && !has) container.filters = [filter, ...(container.filters ?? [])];
      // Without an area Pixi measures every object and tile chunk of the layer for each frame. An
      // empty layer is still measured: Pixi then skips its pass.
      if (!container.filterArea || container.filterArea === WHOLE_LAYER)
        container.filterArea = !tint && container.children.length > 0 ? WHOLE_LAYER : undefined;
    }
    this.active = [];
    this.edgeCache.clear();
    if (tint) {
      this.updateNormalMaps();
      return;
    }
    const { groundRatio } = this.options;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const object of this.scene.objects) {
      if (!(object instanceof PointLight) || !object.alive) continue;
      const strength = object.level;
      if (strength <= 0 || !(object.radius > 0)) continue;
      const at = drawnAt(object, world);
      if (!at) continue;
      const y = at.y + at.elevation;
      this.active.push({
        light: object,
        x: at.x,
        y,
        elevation: at.elevation,
        radius: object.radius,
        strength,
        priority: object.priority,
        rotation: at.rotation,
        color: toRgb(object.color),
      });
      if (!object.shadows) continue;
      left = Math.min(left, at.x - object.radius);
      right = Math.max(right, at.x + object.radius);
      top = Math.min(top, y - object.radius * groundRatio);
      bottom = Math.max(bottom, y + object.radius * groundRatio);
    }
    if (this.budget.shadows && left < right)
      this.casters.refresh({ x: left, y: top, width: right - left, height: bottom - top }, true);
    this.updateNormalMaps();
  }

  private updateNormalMaps(): void {
    for (const object of this.scene.objects) {
      for (const behavior of object.behaviors)
        if (behavior instanceof NormalMap) behavior.light(this, this.active, this.ambientNow);
    }
  }

  /** @internal Edges that hide things from a light, in scene coordinates. */
  edgesOf(active: ActiveLight): Edge[] {
    if (!this.budget.shadows || !active.light.shadows) return [];
    let edges = this.edgeCache.get(active.light);
    if (!edges) {
      edges = this.casters.edgesFor(
        active.light,
        active.x,
        active.y,
        active.radius,
        this.options.shadowStart === 'behind',
      );
      this.edgeCache.set(active.light, edges);
    }
    return edges;
  }

  /** @internal Called by the layers' filter: draws the light map of the view once per render. */
  drawView(draw: LightDraw): LightMap {
    const result = lightRenderer(this.renderer as WebGLRenderer).draw({
      ...draw,
      owner: this,
      frame: this.frame,
      ambient: this.ambientNow,
      lights: this.active,
      edgesOf: (light) => this.edgesOf(light),
      options: this.options,
      budget: this.budget,
    });
    if (result.drawn) {
      this.stats.views++;
      this.stats.lights += result.drawn.lights;
      this.stats.shadowed += result.drawn.shadowed;
      this.stats.edges += result.drawn.edges;
      this.stats.skipped += result.drawn.skipped;
    }
    return result;
  }

  /** @internal Takes the lighting off the scene. */
  dispose(): void {
    for (const off of this.listeners) off();
    for (const { container, filter, tint } of this.lit) {
      if (!container.destroyed) {
        container.filters = (container.filters ?? []).filter((f) => f !== filter);
        if (container.filterArea === WHOLE_LAYER) container.filterArea = undefined;
        if (tint !== 0xffffff) container.tint = 0xffffff;
      }
      filter?.destroy();
    }
    all.delete(this.scene);
  }
}

function positive(value: number, name: string): number {
  if (value > 0) return value;
  throw new Error(`\`${name}\` of \`static lighting\` must be above 0; got ${value}.`);
}

function smoothstep(from: number, to: number, value: number): number {
  if (to <= from) return value >= from ? 1 : 0;
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

const devices = new WeakMap<object, Parameters<typeof detectLightQuality>[0]>();

function deviceOf(renderer: Renderer | undefined): Parameters<typeof detectLightQuality>[0] {
  const none = { webgl: 0, gpu: '', maxTextureSize: 0, mobile: false };
  if (!renderer || renderer.type !== RendererType.WEBGL) return none;
  let device = devices.get(renderer);
  if (!device) {
    const { gl, context } = renderer as WebGLRenderer;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const { userAgent, maxTouchPoints } = navigator;
    device = {
      webgl: context.webGLVersion,
      gpu: String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''),
      maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
      // iPads present themselves as Macs, which have no touch screen.
      mobile:
        /android|iphone|ipad|mobile/i.test(userAgent) ||
        (/macintosh/i.test(userAgent) && maxTouchPoints > 1),
    };
    devices.set(renderer, device);
  }
  return device;
}

const all = new WeakMap<Scene<never>, Lighting>();

/**
 * The lighting of a scene, created on the first call from its `static lighting`. Call it once in
 * `create()`: lights do nothing in a scene without lighting.
 *
 * @example
 * ```ts
 * create() {
 *   lighting(this);
 *   this.spawn(PointLight, { x: 320, y: 180, radius: 240, color: 0xffc070 });
 * }
 * ```
 */
export function lighting(scene: Scene<never> | Scene<unknown>): Lighting {
  const key = scene as Scene<never>;
  let found = all.get(key);
  if (!found) {
    all.set(key, (found = new Lighting(key)));
    const created = found;
    key.disposables.add(() => created.dispose());
    // Where the profiler of `@blacklight/core/debug` finds it.
    (key as unknown as Record<symbol, Lighting>)[Symbol.for('blacklight.lighting')] = created;
  }
  return found;
}
