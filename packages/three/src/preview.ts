import {
  Container as PixiContainer,
  RenderContainer,
  RenderTexture,
  Sprite,
  type Texture,
} from 'pixi.js';
import { Box3, Group, SkinnedMesh, Sphere, type AnimationClip, type Object3D } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Game, Unsubscribe } from '@blacklight/core';
import { ModelAnimator, type ModelAnimationSettings, type ModelPlayOptions } from './animator';
import { drawModel } from './context';
import { MODEL_EXTENSIONS, registerModelLoader, type LoadedModel } from './loader';
import { hasSkin } from './model3d';
import { liveReadback, straightAlphaFilter, type LiveSource } from './preview-readback';
import { View3D, type View3DOptions } from './view';

/** Options of a {@link ModelPreview}. */
export interface ModelPreviewOptions {
  /**
   * Model file: asset key (`hero`) or project path (`@models/hero.glb`). Loaded if needed. Give
   * either `model` or {@link ModelPreviewOptions.object | object}.
   */
  model?: string;
  /**
   * A Three.js object built by code, shown as it is instead of a model file: a character put
   * together from several parts, recolored or posed. The preview does not clone or dispose it;
   * its `animations` are the clips it plays.
   */
  object?: Object3D;
  /** Width of the preview in CSS (or UI virtual) pixels. */
  width: number;
  /** Height of the preview in CSS (or UI virtual) pixels. */
  height: number;
  /** Animation to play. @defaultValue the model's first */
  animation?: string;
  /** Turns the model around its vertical axis, in degrees per second. @defaultValue `0` */
  spin?: number;
  /** Starting turn around the vertical axis, in degrees. @defaultValue `0` */
  yaw?: number;
  /** Camera and lights. @defaultValue perspective camera, fov 30, default lights */
  view?: View3DOptions;
  /** Pixels per model unit. @defaultValue the model fills 90 % of the height */
  pixelsPerUnit?: number;
  /**
   * Point of the model, in model units (x right, y up), at the middle of the canvas: with
   * `pixelsPerUnit`, it frames a part of the model, such as the head and shoulders of a portrait.
   * @defaultValue the center of the model's bounding sphere
   */
  center?: {
    /** Units to the right of the model's origin. */
    x: number;
    /** Units above the model's origin. */
    y: number;
  };
  /** Device pixels per CSS pixel of the texture. @defaultValue `game.textResolution` */
  resolution?: number;
  /** Per-animation settings, as `Model3D.animations`. */
  animations?: Record<string, ModelAnimationSettings>;
  /** Canvas to draw into; one is created otherwise. */
  canvas?: HTMLCanvasElement;
}

/**
 * A canvas that can show a texture of the game's renderer instead of pixels: what a UI drawn in the
 * canvas itself (hosts without a page, such as a console runtime) gives as `<canvas>`. A
 * {@link ModelPreview} drawing into one hands its picture over without reading it back from the
 * GPU. Page canvases do not have it.
 *
 * @example
 * ```ts
 * class GpuCanvas { showTexture(texture: Texture) { this.sprite.texture = texture; } }
 * ```
 */
export interface TextureCanvas {
  /** Shows `texture` (premultiplied alpha, as the renderer draws it) until the next call. */
  showTexture(texture: Texture): void;
}

/**
 * A model rendered to a texture through the game's shared WebGL context and copied into a 2D
 * canvas every frame, so DOM interfaces (Vue screens) can show it: the rotating character of a
 * menu (3D-04). It animates in real time, also while the game is paused. `ModelView` from
 * `@blacklight/three/ui` wraps it for Vue screens.
 *
 * @example
 * ```ts
 * const preview = new ModelPreview(game, { model: 'hero', width: 320, height: 420, spin: 30 });
 * menu.append(preview.canvas);
 * await preview.ready;
 * preview.play('wave');
 * // later
 * preview.destroy();
 * ```
 *
 * For a picture that does not move (a portrait in a list), {@link ModelPreview.still} draws one
 * frame and frees the GPU texture at once.
 */
export class ModelPreview implements LiveSource {
  /** The canvas showing the model: append it to the page, style it like any element. */
  readonly canvas: HTMLCanvasElement;
  /** The model's root in model units (rotate or scale it). */
  readonly object3d = new Group();
  /** Camera and lights of the preview. */
  readonly view: View3D;
  /** Resolves once the model is loaded and shown. */
  readonly ready: Promise<void>;
  /** Plays the model's animations; `undefined` until {@link ready} resolves. */
  animator: ModelAnimator | undefined;
  /** The loaded file; `undefined` until {@link ready} resolves. */
  loaded: LoadedModel | undefined;
  /** Frames copied to the canvas so far. */
  frames = 0;

  private readonly holder = new Group();
  private readonly root = new PixiContainer();
  private readonly display: RenderContainer;
  private texture: RenderTexture | undefined;
  /** The drawn picture in straight alpha, read back by {@link render}. */
  private straight: RenderTexture | undefined;
  private readonly straightSprite = new Sprite();
  /** A view of {@link image}'s pixels, where they are read. */
  private pixels: Uint8Array<ArrayBuffer> | undefined;
  private image: ImageData | undefined;
  private pixelsPerUnit = 100;
  private spin: number;
  private readonly offFrame: Unsubscribe;
  private destroyed = false;
  /** Time not yet given to the animation, in ms: a preview waiting its turn catches up when drawn. */
  private waitedMS = 0;
  /** `performance.now()` of the last live frame drawn. */
  private drawnAt = -Infinity;

  /**
   * Live previews redrawn per game frame at most, those waiting longest first; the others keep
   * their picture and catch up on their animation when their turn comes. @defaultValue `2` on
   * platforms short of memory (consoles: `game.platform.lowMemory`), else unlimited
   */
  static liveBudget: number | undefined = undefined;
  /**
   * Live frames per second of each preview at most. @defaultValue `15` on platforms short of
   * memory, else every game frame
   */
  static liveFps: number | undefined = undefined;

  constructor(
    /** The game whose renderer and asset store the preview uses. */
    readonly game: Game,
    private readonly options: ModelPreviewOptions,
  ) {
    if (!options.model === !options.object) {
      throw new Error(
        'ModelPreview needs a model to show: give either `model` (a file) or `object` (a Three.js object), not both.',
      );
    }
    registerModelLoader();
    this.canvas = options.canvas ?? document.createElement('canvas');
    this.canvas.style.width = `${options.width}px`;
    this.canvas.style.height = `${options.height}px`;
    this.spin = options.spin ?? 0;
    this.object3d.rotation.y = ((options.yaw ?? 0) * Math.PI) / 180;
    this.view = new View3D({ camera: 'perspective', fov: 30, ...options.view });
    this.holder.add(this.object3d);
    this.display = new RenderContainer({
      render: (renderer) =>
        drawModel(renderer, this.display, this.holder, this.view, this.pixelsPerUnit),
    });
    this.root.addChild(this.display);
    this.offFrame = liveScheduler(game).add(this);
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    let instance: Object3D;
    let sphere: Sphere;
    let clips: readonly AnimationClip[];
    if (this.options.object) {
      instance = this.options.object;
      sphere = new Box3().setFromObject(instance, true).getBoundingSphere(new Sphere());
      clips = instance.animations;
    } else {
      const path = this.game.assets.find(this.options.model!, {
        extensions: MODEL_EXTENSIONS,
      })[0]!;
      await this.game.assets.load([path]);
      if (this.destroyed) return;
      const loaded = this.game.assets.get<LoadedModel>(path);
      this.loaded = loaded;
      instance = hasSkin(loaded.scene) ? cloneSkinned(loaded.scene) : loaded.scene.clone();
      sphere = loaded.sphere;
      clips = loaded.animations;
    }
    instance.traverse((node) => {
      if (node instanceof SkinnedMesh) node.frustumCulled = false;
    });
    this.object3d.add(instance);
    const { width, height } = this.options;
    this.pixelsPerUnit = this.options.pixelsPerUnit ?? (height * 0.9) / (sphere.radius * 2);
    // The chosen point (the bounding sphere's center by default) sits at the middle of the canvas.
    const center = this.options.center ?? sphere.center;
    this.display.position.set(
      width / 2 - center.x * this.pixelsPerUnit,
      height / 2 + center.y * this.pixelsPerUnit,
    );
    this.animator = new ModelAnimator(instance, clips, this.options.animations);
    const first = this.options.animation ?? clips[0]?.name;
    if (first) this.animator.play(first, { fade: 0 });
  }

  /**
   * Draws the model once into its canvas and frees everything else: a still picture, for lists
   * of portraits where live previews would each read the GPU back every frame. The canvas keeps
   * the picture; copy it to an image with `canvas.toBlob()` or `canvas.toDataURL()` to keep it.
   * The clip given by `animation` (or the first) is shown at its start.
   *
   * @example
   * ```ts
   * const canvas = await ModelPreview.still(game, {
   *   model: 'hero',
   *   width: 160,
   *   height: 160,
   *   yaw: 25,
   *   pixelsPerUnit: 140,
   *   center: { x: 0, y: 1.5 },
   * });
   * card.append(canvas);
   * ```
   */
  static async still(game: Game, options: ModelPreviewOptions): Promise<HTMLCanvasElement> {
    const preview = new ModelPreview(game, options);
    try {
      await preview.ready;
      preview.animator?.step(0);
      // Copied to the canvas's own pixels even on a canvas that can show a GPU texture: the texture goes
      // with the preview, and a still outlives it (it is kept as a picture).
      preview.draw();
      preview.copyToCanvas();
      return preview.canvas;
    } finally {
      preview.destroy();
    }
  }

  /** Plays an animation, like `Model3D.play`. */
  play(name: string, options?: ModelPlayOptions): void {
    if (!this.animator) throw new Error('The preview is still loading its model: await `ready`.');
    this.animator.play(name, options);
  }

  /** Changes the turning speed, in degrees per second. */
  setSpin(degreesPerSecond: number): void {
    this.spin = degreesPerSecond;
  }

  /** @internal Time passes for the preview; drawn or not by {@link LiveScheduler}. */
  wait(deltaMS: number): void {
    this.waitedMS += deltaMS;
  }

  /** @internal When it was last drawn live, for {@link LiveScheduler}. */
  get lastDrawn(): number {
    return this.drawnAt;
  }

  /** @internal Whether it has a live frame to draw (loaded, not destroyed). */
  get live(): boolean {
    return !!this.animator && !this.destroyed;
  }

  /** @internal Steps the animation by the time waited and draws a live frame. */
  frame(now: number): void {
    if (!this.animator || this.destroyed) return;
    const deltaMS = this.waitedMS;
    this.waitedMS = 0;
    this.drawnAt = now;
    this.animator.step(deltaMS / 1000);
    this.object3d.rotation.y += (this.spin * Math.PI * deltaMS) / 180_000;
    this.renderLive();
  }

  /** @internal The picture drawn last, for the readback shared by the live previews. */
  get liveTexture(): RenderTexture | undefined {
    return this.texture;
  }

  /**
   * A live frame: drawn, then copied to the canvas with the other live previews' pictures, a frame
   * later, without waiting for the GPU (see `LiveReadback`).
   */
  private renderLive(): void {
    if (this.showTexture()) return;
    const readback = liveReadback(this.game);
    if (!readback) {
      this.render();
      return;
    }
    if (!readback.ready()) return;
    this.draw();
    readback.request(this);
    this.frames++;
  }

  /**
   * On a canvas that can show a GPU texture ({@link TextureCanvas}: a UI drawn in the game's own
   * renderer, on hosts without a page), the picture is handed over as it is: no readback at all.
   */
  private showTexture(): boolean {
    const canvas = this.canvas as unknown as Partial<TextureCanvas>;
    if (typeof canvas.showTexture !== 'function') return false;
    this.draw();
    canvas.showTexture(this.texture!);
    this.frames++;
    return true;
  }

  /** Draws the model into the texture and copies it to the canvas. */
  render(): void {
    if (this.showTexture()) return;
    this.draw();
    this.copyToCanvas();
    this.frames++;
  }

  private draw(): void {
    const renderer = this.game.app.renderer;
    const { width, height } = this.options;
    const resolution = this.options.resolution ?? this.game.textResolution;
    if (!this.texture || this.texture.source.resolution !== resolution) {
      this.texture?.destroy(true);
      this.texture = RenderTexture.create({ width, height, resolution, antialias: true });
    }
    renderer.render({
      container: this.root,
      target: this.texture,
      clear: true,
      clearColor: [0, 0, 0, 0],
    });
  }

  /** Makes the drawn picture's colors straight; the framebuffer holding it, and its size. */
  private readTarget(): { framebuffer: WebGLFramebuffer | null; w: number; h: number } {
    const renderer = this.game.app.renderer as unknown as {
      renderTarget: {
        getRenderTarget(surface: RenderTexture): unknown;
        getGpuRenderTarget(target: unknown): { framebuffer: WebGLFramebuffer | null };
      };
    };
    const drawn = this.texture!;
    if (this.straight?.source.resolution !== drawn.source.resolution) {
      this.straight?.destroy(true);
      this.straight = RenderTexture.create({
        width: this.options.width,
        height: this.options.height,
        resolution: drawn.source.resolution,
      });
      this.straightSprite.filters = [straightAlphaFilter()];
    }
    this.straightSprite.texture = drawn;
    this.game.app.renderer.render({
      container: this.straightSprite,
      target: this.straight,
      clear: true,
      clearColor: [0, 0, 0, 0],
    });
    const texture = this.straight;
    const w = texture.source.pixelWidth;
    const h = texture.source.pixelHeight;
    const { framebuffer } = renderer.renderTarget.getGpuRenderTarget(
      renderer.renderTarget.getRenderTarget(texture),
    );
    const resized = this.pixels?.length !== w * h * 4;
    if (resized) {
      this.image = new ImageData(w, h);
      this.pixels = new Uint8Array(this.image.data.buffer);
      this.canvas.width = w;
      this.canvas.height = h;
    }
    return { framebuffer, w, h };
  }

  /** Reads the drawn picture at once (waiting for the GPU) and shows it. */
  private copyToCanvas(): void {
    const gl = (this.game.app.renderer as unknown as { gl: WebGL2RenderingContext }).gl;
    const { framebuffer, w, h } = this.readTarget();
    // Only the read binding changes, so Pixi's cached draw binding stays true.
    const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels!);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
    this.canvas.getContext('2d')!.putImageData(this.image!, 0, 0);
  }

  /** Stops drawing and frees the texture. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.offFrame();
    liveReadback(this.game)?.remove(this);
    this.animator?.stop();
    this.texture?.destroy(true);
    this.straight?.destroy(true);
    this.straightSprite.destroy();
    this.root.destroy({ children: true });
  }
}

/** Whether the machine stores the bytes of a 32-bit word lowest first (nearly all do). */
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/**
 * @internal Pixi keeps premultiplied colors; canvas image data is straight alpha. Copied in one go,
 * then only the pixels neither opaque nor clear are divided: a bust is mostly one or the other.
 */
export function unpremultiply(source: Uint8Array, target: Uint8ClampedArray): void {
  target.set(source);
  if (LITTLE_ENDIAN && source.byteOffset % 4 === 0 && source.length % 4 === 0) {
    const words = new Uint32Array(source.buffer, source.byteOffset, source.length / 4);
    for (let p = 0; p < words.length; p++) {
      const a = words[p]! >>> 24;
      if (a !== 255 && a !== 0) divide(source, target, p * 4, a);
    }
    return;
  }
  for (let i = 0; i < source.length; i += 4) {
    const a = source[i + 3]!;
    if (a !== 255 && a !== 0) divide(source, target, i, a);
  }
}

function divide(source: Uint8Array, target: Uint8ClampedArray, i: number, a: number): void {
  const f = 255 / a;
  target[i] = source[i]! * f;
  target[i + 1] = source[i + 1]! * f;
  target[i + 2] = source[i + 2]! * f;
}

/**
 * Draws a game's live previews, at most {@link ModelPreview.liveBudget} a frame and each at most
 * {@link ModelPreview.liveFps} times a second: eight busts drawn every frame took a console's
 * whole frame.
 */
class LiveScheduler {
  private readonly previews = new Set<ModelPreview>();
  private readonly order: ModelPreview[] = [];
  private readonly off: Unsubscribe;

  constructor(private readonly game: Game) {
    this.off = game.events.on('frame', ({ deltaMS }) => this.frame(deltaMS));
  }

  add(preview: ModelPreview): Unsubscribe {
    this.previews.add(preview);
    return () => {
      this.previews.delete(preview);
      if (this.previews.size === 0) {
        this.off();
        schedulers.delete(this.game);
      }
    };
  }

  private frame(deltaMS: number): void {
    const low = !!this.game.platform?.lowMemory;
    const budget = ModelPreview.liveBudget ?? (low ? 2 : Infinity);
    const fps = ModelPreview.liveFps ?? (low ? 15 : Infinity);
    const now = performance.now();
    // A little early is on time: frames do not come at exact multiples of the period.
    const period = fps === Infinity ? 0 : (1000 / fps) * 0.9;
    const order = this.order;
    order.length = 0;
    for (const preview of this.previews) {
      preview.wait(deltaMS);
      if (preview.live && now - preview.lastDrawn >= period) order.push(preview);
    }
    if (order.length > budget) order.sort((a, b) => a.lastDrawn - b.lastDrawn);
    const count = Math.min(order.length, budget);
    for (let i = 0; i < count; i++) order[i]!.frame(now);
    order.length = 0;
  }
}

const schedulers = new WeakMap<Game, LiveScheduler>();

function liveScheduler(game: Game): LiveScheduler {
  let scheduler = schedulers.get(game);
  if (!scheduler) schedulers.set(game, (scheduler = new LiveScheduler(game)));
  return scheduler;
}
