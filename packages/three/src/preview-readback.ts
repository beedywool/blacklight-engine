import {
  Container as PixiContainer,
  defaultFilterVert,
  Filter,
  GlProgram,
  RenderTexture,
  Sprite,
} from 'pixi.js';
import type { Game } from '@blacklight/core';

/**
 * Pixi keeps premultiplied colors; canvas image data is straight alpha. Divided on the GPU, on the
 * way from the drawn pictures to the one read back, so the CPU copies the pixels as they are.
 */
const STRAIGHT_ALPHA = `
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
void main(void) {
  vec4 color = texture(uTexture, vTextureCoord);
  finalColor = color.a > 0.0 ? vec4(color.rgb / color.a, color.a) : vec4(0.0);
}`;
let straightAlpha: Filter | undefined;

/** @internal The filter turning premultiplied colors into straight ones (see {@link STRAIGHT_ALPHA}). */
export function straightAlphaFilter(): Filter {
  straightAlpha ??= new Filter({
    glProgram: GlProgram.from({
      vertex: defaultFilterVert,
      fragment: STRAIGHT_ALPHA,
      name: 'model-preview-straight-alpha',
    }),
    resources: {},
  });
  return straightAlpha;
}

/** @internal What a live preview gives the readback: the picture it drew, the canvas to show it in. */
export interface LiveSource {
  readonly canvas: HTMLCanvasElement;
  readonly liveTexture: RenderTexture | undefined;
}

/** A preview's place in the atlas, in pixels. */
interface Slot {
  source: LiveSource;
  texture: RenderTexture;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The atlas read into the pixel buffer, waiting for the GPU. */
interface Read {
  fence: WebGLSync;
  slots: Slot[];
}

type PixiTargets = {
  renderTarget: {
    getRenderTarget(surface: RenderTexture): unknown;
    getGpuRenderTarget(target: unknown): { framebuffer: WebGLFramebuffer | null };
  };
};

const readbacks = new WeakMap<object, LiveReadback>();

/**
 * @internal The readback shared by the live previews of a game, or `undefined` without WebGL 2 (the
 * previews then read their pictures one by one, waiting for the GPU).
 */
export function liveReadback(game: Game): LiveReadback | undefined {
  const renderer = (game as { app?: { renderer?: { gl?: unknown } } }).app?.renderer;
  const gl = renderer?.gl;
  if (typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) {
    return undefined;
  }
  let readback = readbacks.get(renderer!);
  if (!readback) readbacks.set(renderer!, (readback = new LiveReadback(game, gl)));
  return readback;
}

/** Widest read in one `readPixels` call (see {@link readAtlas}). */
export const READ_STRIP = 256;

/**
 * @internal Reads the bound read framebuffer into the bound pixel pack buffer, rows of `width`
 * pixels from the bottom, as one `readPixels` would. Atlases wider than {@link READ_STRIP} are read
 * as strips of that width into the same buffer, `PACK_ROW_LENGTH` keeping the full-width layout:
 * Ryujinx's GPU (NumX's Switch port) returns only the first 256 columns of one wide read of a large
 * framebuffer. The pixels are the same either way, and the strips are queued commands like the
 * single read, so browsers see no difference.
 *
 * @example
 * ```ts
 * gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
 * readAtlas(gl, 1024, 512);
 * ```
 */
export function readAtlas(gl: WebGL2RenderingContext, width: number, height: number): void {
  if (width <= READ_STRIP) {
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    return;
  }
  gl.pixelStorei(gl.PACK_ROW_LENGTH, width);
  for (let x = 0; x < width; x += READ_STRIP) {
    gl.readPixels(x, 0, Math.min(READ_STRIP, width - x), height, gl.RGBA, gl.UNSIGNED_BYTE, x * 4);
  }
  gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
}

/**
 * @internal Copies the pictures of every live preview to their canvases with one GPU readback a
 * frame. Each frame the previews draw, then their pictures are put side by side in one texture (an
 * atlas, its colors made straight on the way) and read into a pixel buffer without waiting; a later
 * frame, once the GPU is done, the pixels are copied to the canvases. A synchronous `readPixels`
 * per preview waited for the GPU each time (eight busts took half of every frame in Chrome), and
 * Firefox pays a round trip to its GPU process for each read, so there is one, for all of them.
 * The canvases show the models a frame late; a GPU that falls behind skips frames of the previews
 * instead of the game's.
 */
export class LiveReadback {
  private readonly sources = new Set<LiveSource>();
  private readonly holder = new PixiContainer();
  private slots: Slot[] = [];
  private atlas: RenderTexture | undefined;
  private image: ImageData | undefined;
  private pixels: Uint8Array<ArrayBuffer> | undefined;
  private buffer: WebGLBuffer | null = null;
  private pending: Read | undefined;
  private dirty = true;
  private queued = false;

  constructor(
    private readonly game: Game,
    private readonly gl: WebGL2RenderingContext,
  ) {}

  /**
   * Whether the previews may draw this frame: the pixels read before have been shown (copied now
   * if the GPU has finished them). While the GPU is still busy with them, the previews wait.
   */
  ready(): boolean {
    if (this.pending) this.harvest();
    return !this.pending;
  }

  /** A preview drew its picture: the atlas is made and read once all the frame's previews drew. */
  request(source: LiveSource): void {
    if (!this.sources.has(source)) {
      this.sources.add(source);
      this.dirty = true;
    }
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => this.flush());
  }

  /** A preview is gone. */
  remove(source: LiveSource): void {
    if (!this.sources.delete(source)) return;
    this.dirty = true;
    if (this.sources.size === 0) this.free();
  }

  private flush(): void {
    this.queued = false;
    if (this.pending || this.sources.size === 0) return;
    if (this.dirty || this.slots.some((slot) => slot.texture !== slot.source.liveTexture)) {
      this.layout();
    }
    const atlas = this.atlas;
    if (!atlas || !this.buffer) return;
    const renderer = this.game.app.renderer;
    renderer.render({
      container: this.holder,
      target: atlas,
      clear: true,
      clearColor: [0, 0, 0, 0],
    });
    const targets = renderer as unknown as PixiTargets;
    const { framebuffer } = targets.renderTarget.getGpuRenderTarget(
      targets.renderTarget.getRenderTarget(atlas),
    );
    const gl = this.gl;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    // Only the read binding changes, so Pixi's cached draw binding stays true.
    const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
    readAtlas(gl, atlas.source.pixelWidth, atlas.source.pixelHeight);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence) this.pending = { fence, slots: this.slots };
  }

  /** Copies the pixels read to the canvases, if the GPU has finished them. */
  private harvest(): void {
    const gl = this.gl;
    const read = this.pending!;
    const status = gl.clientWaitSync(read.fence, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) return;
    gl.deleteSync(read.fence);
    this.pending = undefined;
    if (status === gl.WAIT_FAILED || !this.pixels || !this.image) return;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.pixels);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    for (const slot of read.slots) {
      if (!this.sources.has(slot.source)) continue;
      const canvas = slot.source.canvas;
      if (canvas.width !== slot.w || canvas.height !== slot.h) {
        canvas.width = slot.w;
        canvas.height = slot.h;
      }
      canvas
        .getContext('2d')!
        .putImageData(this.image, -slot.x, -slot.y, slot.x, slot.y, slot.w, slot.h);
    }
  }

  /** Places the previews' pictures in rows, in an atlas as square as it gets. */
  private layout(): void {
    this.dirty = false;
    for (const sprite of this.holder.removeChildren()) sprite.destroy();
    const drawn = [...this.sources].filter((source) => source.liveTexture);
    const columns = Math.max(1, Math.ceil(Math.sqrt(drawn.length)));
    const slots: Slot[] = [];
    let x = 0;
    let y = 0;
    let rowHeight = 0;
    let width = 0;
    drawn.forEach((source, index) => {
      const texture = source.liveTexture!;
      const w = texture.source.pixelWidth;
      const h = texture.source.pixelHeight;
      if (index > 0 && index % columns === 0) {
        y += rowHeight;
        x = 0;
        rowHeight = 0;
      }
      const sprite = new Sprite(texture);
      sprite.position.set(x, y);
      sprite.setSize(w, h);
      this.holder.addChild(sprite);
      slots.push({ source, texture, x, y, w, h });
      x += w;
      rowHeight = Math.max(rowHeight, h);
      width = Math.max(width, x);
    });
    const height = y + rowHeight;
    this.slots = slots;
    this.holder.filters = [straightAlphaFilter()];
    if (width === 0 || height === 0) return;
    if (this.atlas?.source.pixelWidth !== width || this.atlas.source.pixelHeight !== height) {
      this.atlas?.destroy(true);
      this.atlas = RenderTexture.create({ width, height, resolution: 1 });
      this.image = new ImageData(width, height);
      this.pixels = new Uint8Array(this.image.data.buffer);
      const gl = this.gl;
      this.buffer ??= gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, width * height * 4, gl.STREAM_READ);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    }
  }

  private free(): void {
    const gl = this.gl;
    if (this.pending) gl.deleteSync(this.pending.fence);
    this.pending = undefined;
    if (this.buffer) gl.deleteBuffer(this.buffer);
    this.buffer = null;
    for (const sprite of this.holder.removeChildren()) sprite.destroy();
    this.slots = [];
    this.atlas?.destroy(true);
    this.atlas = undefined;
    this.image = undefined;
    this.pixels = undefined;
  }
}
