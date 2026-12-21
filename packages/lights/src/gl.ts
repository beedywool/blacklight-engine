// Draws the light map: one texture that covers the visible part of the scene and holds how much
// red, green and blue light falls on each of its pixels. It is drawn with WebGL 2 directly, inside
// Pixi's context: shadows need the alpha channel as a mask between two draws, with blending and
// color masks Pixi's state does not offer.
import { TextureSource, type Matrix, type WebGLRenderer } from 'pixi.js';
import type { Rgb } from './color';
import { edgeDistance, visibilityPolygon, type Edge } from './geometry';
import { SpotLight } from './light';
import type { ActiveLight, Lighting } from './lighting';
import { lightsInView, pickLights, type LightBudget } from './quality';

/** The view being drawn: a camera's part of the screen, or a texture. */
export interface LightDraw {
  /** From the view (in the target's own units) to scene positions. */
  toScene: Matrix;
  /** Size of the view. */
  width: number;
  height: number;
  /** Screen pixels per unit of the view. */
  resolution: number;
}

interface FullDraw extends LightDraw {
  owner: Lighting;
  frame: number;
  ambient: Rgb;
  lights: ActiveLight[];
  edgesOf(light: ActiveLight): Edge[];
  options: Lighting['options'];
  budget: LightBudget;
}

/** Where the light map is, and what was drawn unless the map of this view existed already. */
export interface LightMap {
  source: TextureSource;
  /** Scene position of its corner, and its texture coordinates per scene pixel. */
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  drawn?: { lights: number; shadowed: number; edges: number; skipped: number };
}

/** Largest side of the light map. */
const MAX_SIDE = 2048;

const LIGHT_VERTEX = `#version 300 es
precision highp float;
// Corner relative to the light, on the ground.
in vec2 aPoint;
uniform vec2 uScale;
uniform vec2 uOffset;
void main() {
  gl_Position = vec4(aPoint * uScale + uOffset, 0.0, 1.0);
}`;

/** Position of the pixel relative to the light, on the ground. */
const HERE = `
uniform vec4 uPixel;
vec2 here() { return (gl_FragCoord.xy + uPixel.xy) * uPixel.zw; }`;

const LIGHT_FRAGMENT = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec3 uColor;
// Radius, falloff, steps (0: smooth).
uniform vec3 uShape;
// Direction, cosines of the outer and inner half angle.
uniform vec4 uCone;
${HERE}
float noise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  vec2 p = here();
  float d = length(p) / uShape.x;
  if (d >= 1.0) discard;
  float level = pow(1.0 - d * d, uShape.y);
  if (uCone.z > -1.0) level *= smoothstep(uCone.z, max(uCone.w, uCone.z + 1e-4), dot(p / max(length(p), 1e-4), uCone.xy));
  if (uShape.z > 0.0) {
    level = floor(level * uShape.z + 0.5) / uShape.z;
    outColor = vec4(uColor * level, 0.0);
  } else {
    // Less than one step of an 8-bit color, so wide gradients show no bands.
    outColor = vec4(uColor * level + (noise(gl_FragCoord.xy) - 0.5) / 255.0, 0.0);
  }
}`;

const SHADOW_VERTEX = `#version 300 es
precision highp float;
// Edge from a to b, relative to the light, on the ground.
in vec4 aEdge;
uniform vec2 uScale;
uniform vec2 uOffset;
uniform float uSource;
uniform float uRadius;
flat out vec4 vEdge;
vec2 turned(vec2 p, float side) {
  float s = side * min(uSource / max(length(p), 1e-4), 0.999);
  float c = sqrt(1.0 - s * s);
  return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}
void main() {
  vec2 a = aEdge.xy;
  vec2 b = aEdge.zw;
  float side = sign(a.x * b.y - a.y * b.x);
  vEdge = aEdge;
  vec2 fromA = normalize(turned(a, -side));
  vec2 fromB = normalize(turned(b, side));
  // Far enough for the line between the two far corners to stay outside the light, however wide
  // the shadow. (Corners at infinity, w = 0, are not drawn right by every driver.)
  float far = 2.0 * uRadius / max(sqrt(max(0.0, 0.5 + 0.5 * dot(fromA, fromB))), 0.01);
  vec2 p = gl_VertexID == 0 ? a
    : gl_VertexID == 1 ? b
    : gl_VertexID == 2 ? a + fromA * far
    : b + fromB * far;
  gl_Position = vec4(p * uScale + uOffset, 0.0, 1.0);
}`;

const SHADOW_FRAGMENT = `#version 300 es
precision highp float;
out vec4 outColor;
flat in vec4 vEdge;
uniform float uSource;
${HERE}
void main() {
  vec2 p = here();
  float distance = max(length(p), 1e-4);
  vec2 u = -p / distance;
  vec2 v = vec2(-u.y, u.x);
  // The edge seen from this pixel: x towards the light, y across.
  vec2 a = vec2(dot(vEdge.xy - p, u), dot(vEdge.xy - p, v));
  vec2 b = vec2(dot(vEdge.zw - p, u), dot(vEdge.zw - p, v));
  const float NEAR = 1e-3;
  if (a.x < NEAR && b.x < NEAR) discard;
  if (a.x < NEAR) a = mix(a, b, (NEAR - a.x) / (b.x - a.x));
  if (b.x < NEAR) b = mix(b, a, (NEAR - b.x) / (a.x - b.x));
  // The part of the light's disc it hides. Edges that touch hide parts that add up exactly.
  float s = max(uSource, 1e-3);
  float from = smoothstep(-s, s, a.y * distance / a.x);
  float to = smoothstep(-s, s, b.y * distance / b.x);
  outColor = vec4(0.0, 0.0, 0.0, abs(to - from));
}`;

interface Program {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

interface Resources {
  light: Program;
  shadow: Program;
  lightArray: WebGLVertexArrayObject;
  shadowArray: WebGLVertexArrayObject;
  lightBuffer: WebGLBuffer;
  shadowBuffer: WebGLBuffer;
  framebuffer: WebGLFramebuffer;
}

/** Draws light maps with one Pixi renderer; scenes and cameras take turns on its texture. */
export class LightRenderer {
  private resources: Resources | undefined;
  private source: TextureSource | undefined;
  private attached: WebGLTexture | undefined;
  private last: { owner: Lighting; frame: number; view: string; map: LightMap } | undefined;
  private points = new Float32Array(256);
  private segments = new Float32Array(1024);

  constructor(private readonly pixi: WebGLRenderer) {
    pixi.runners.contextChange.add({
      // A restored context starts empty: programs and buffers are made again.
      contextChange: () => {
        this.resources = undefined;
        this.attached = undefined;
        this.last = undefined;
      },
    });
  }

  draw(view: FullDraw): LightMap {
    const { toScene: m, width, height, options, budget } = view;
    const id = [m.a, m.b, m.c, m.d, m.tx, m.ty, width, height].join(' ');
    const { last } = this;
    if (last && last.owner === view.owner && last.frame === view.frame && last.view === id)
      return last.map;

    // Visible area of the scene, whatever the camera's rotation.
    const xs = [m.tx, m.tx + m.a * width, m.tx + m.c * height, m.tx + m.a * width + m.c * height];
    const ys = [m.ty, m.ty + m.b * width, m.ty + m.d * height, m.ty + m.b * width + m.d * height];
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    const right = Math.max(...xs);
    const bottom = Math.max(...ys);
    const pixel = options.look === 'pixel';
    // Scene pixels per light map pixel.
    const across = Math.hypot(m.a, m.b) / view.resolution;
    let size = pixel ? options.pixelSize : across / budget.scale;
    const side = Math.max(right - left, bottom - top);
    if (pixel) while (side / size > MAX_SIDE - 2) size *= 2;
    else size = Math.max(size, side / (MAX_SIDE - 2));
    // On whole pixels of the map, so light does not shimmer when the camera moves.
    const x = Math.floor(left / size) * size;
    const y = Math.floor(top / size) * size;
    const columns = Math.ceil((right - x) / size) + 1;
    const rows = Math.ceil((bottom - y) / size) + 1;
    const source = this.texture(columns, rows, pixel);
    const area = { x, y, width: columns * size, height: rows * size };
    const seen = lightsInView(view.lights, area);
    const lights = pickLights(seen, area, budget.maxLights);
    const drawn = {
      ...this.paint(view, lights, source, { x, y, size, columns, rows }),
      skipped: seen.length - lights.length,
    };
    const map: LightMap = {
      source,
      x,
      y,
      scaleX: 1 / (size * source.pixelWidth),
      scaleY: 1 / (size * source.pixelHeight),
    };
    this.last = { owner: view.owner, frame: view.frame, view: id, map };
    return { ...map, drawn };
  }

  /** The light map's texture, large enough; it only grows, so a zoom does not reallocate it. */
  private texture(columns: number, rows: number, pixel: boolean): TextureSource {
    const size = (wanted: number) => Math.min(MAX_SIDE, Math.ceil(wanted / 64) * 64);
    const source = (this.source ??= new TextureSource({
      width: size(columns),
      height: size(rows),
      resolution: 1,
      antialias: false,
      autoGarbageCollect: false,
      label: 'blacklight-light-map',
    }));
    // Resized in place: filters of other scenes keep pointing at it.
    if (source.pixelWidth < columns || source.pixelHeight < rows)
      source.resize(Math.max(source.width, size(columns)), Math.max(source.height, size(rows)));
    const scaleMode = pixel ? 'nearest' : 'linear';
    if (source.scaleMode !== scaleMode) {
      source.scaleMode = scaleMode;
      source.style.update();
    }
    return source;
  }

  private paint(
    view: FullDraw,
    lights: ActiveLight[],
    source: TextureSource,
    map: { x: number; y: number; size: number; columns: number; rows: number },
  ): { lights: number; shadowed: number; edges: number } {
    const { pixi } = this;
    const { gl } = pixi;
    const { options } = view;
    const ratio = options.groundRatio;
    const pixel = options.look === 'pixel';
    const texture = pixi.texture.getGlSource(source).texture;
    const r = (this.resources ??= this.create(gl));
    gl.bindFramebuffer(gl.FRAMEBUFFER, r.framebuffer);
    if (this.attached !== texture) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      this.attached = texture;
    }
    gl.viewport(0, 0, map.columns, map.rows);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, map.columns, map.rows);
    gl.colorMask(true, true, true, true);
    // The map holds light divided by `overbright`; the layers' filter multiplies it back.
    const over = options.overbright;
    gl.clearColor(view.ambient[0] / over, view.ambient[1] / over, view.ambient[2] / over, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);

    let shadowed = 0;
    let count = 0;
    for (const active of lights) {
      const { light, radius } = active;
      let { x } = active;
      // Where the light's ground is on screen.
      let y = active.y - active.elevation;
      if (pixel) {
        // Centered on a pixel: the steps stay round while the light moves.
        x = (Math.floor(x / map.size) + 0.5) * map.size;
        y = (Math.floor(y / map.size) + 0.5) * map.size;
      }
      const cx = (x - map.x) / map.size;
      const cy = (y - map.y) / map.size;
      const reachX = radius / map.size;
      const reachY = (radius * ratio) / map.size;
      const x0 = Math.max(0, Math.floor(cx - reachX));
      const y0 = Math.max(0, Math.floor(cy - reachY));
      const x1 = Math.min(map.columns, Math.ceil(cx + reachX));
      const y1 = Math.min(map.rows, Math.ceil(cy + reachY));
      if (x1 <= x0 || y1 <= y0) continue;
      gl.scissor(x0, y0, x1 - x0, y1 - y0);
      // Edges relative to the light, on the ground.
      const groundX = x;
      const groundY = y + active.elevation;
      const edges = view.edgesOf(active).map((e) => ({
        ax: e.ax - groundX,
        ay: (e.ay - groundY) / ratio,
        bx: e.bx - groundX,
        by: (e.by - groundY) / ratio,
      }));
      if (edges.length > 0) {
        shadowed++;
        count += edges.length;
      }
      const scale = [2 / map.columns / map.size, (2 * ratio) / map.rows / map.size] as const;
      const offset = [(cx / map.columns) * 2 - 1, (cy / map.rows) * 2 - 1] as const;
      const here = [-cx, -cy, map.size, map.size / ratio] as const;

      const soft = !pixel && edges.length > 0;
      if (soft) {
        // Alpha becomes the share of this light hidden from each pixel.
        gl.colorMask(false, false, false, true);
        gl.clear(gl.COLOR_BUFFER_BIT);
        this.shadows(gl, r, edges, radius, light.softness * radius, scale, offset, here);
        gl.colorMask(true, true, true, false);
        gl.blendFunc(gl.ONE_MINUS_DST_ALPHA, gl.ONE);
      } else {
        gl.colorMask(true, true, true, false);
        gl.blendFunc(gl.ONE, gl.ONE);
      }
      const { uniforms } = r.light;
      gl.useProgram(r.light.program);
      gl.uniform2f(uniforms.uScale!, ...scale);
      gl.uniform2f(uniforms.uOffset!, ...offset);
      gl.uniform4f(uniforms.uPixel!, ...here);
      const [red, green, blue] = active.color;
      const strength = active.strength / over;
      gl.uniform3f(uniforms.uColor!, red * strength, green * strength, blue * strength);
      gl.uniform3f(
        uniforms.uShape!,
        radius,
        Math.max(0.01, light.falloff),
        pixel ? options.steps : 0,
      );
      if (light instanceof SpotLight && light.cone < 360) {
        const dx = Math.cos(active.rotation);
        const dy = Math.sin(active.rotation) / ratio;
        const length = Math.hypot(dx, dy);
        const { outer, inner } = light.cosines;
        gl.uniform4f(uniforms.uCone!, dx / length, dy / length, outer, inner);
      } else gl.uniform4f(uniforms.uCone!, 1, 0, -2, -2);
      this.fan(gl, r, pixel ? edges : [], radius);
    }

    gl.bindVertexArray(null);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // Pixi forgets what it believes is bound and sets it again for its next draw.
    pixi.resetState();
    return { lights: lights.length, shadowed, edges: count };
  }

  /** The area the light reaches: with hard shadows cut out, or a square. */
  private fan(gl: WebGL2RenderingContext, r: Resources, edges: Edge[], radius: number): void {
    const corners =
      edges.length > 0
        ? visibilityPolygon(edges, 0, 0, radius)
        : [
            { x: -radius, y: -radius },
            { x: radius, y: -radius },
            { x: radius, y: radius },
            { x: -radius, y: radius },
          ];
    const needed = (corners.length + 2) * 2;
    if (this.points.length < needed) this.points = new Float32Array(needed * 2);
    let at = 2;
    this.points[0] = this.points[1] = 0;
    for (const p of [...corners, corners[0]!]) {
      this.points[at++] = p.x;
      this.points[at++] = p.y;
    }
    gl.bindVertexArray(r.lightArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, r.lightBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.points.subarray(0, at), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, at / 2);
  }

  private shadows(
    gl: WebGL2RenderingContext,
    r: Resources,
    edges: Edge[],
    radius: number,
    softness: number,
    scale: readonly [number, number],
    offset: readonly [number, number],
    here: readonly [number, number, number, number],
  ): void {
    if (this.segments.length < edges.length * 4) this.segments = new Float32Array(edges.length * 8);
    // The source cannot be larger than its distance to the nearest edge: it would stick through.
    let source = Math.max(0, softness);
    edges.forEach((e, i) => {
      source = Math.min(source, edgeDistance(e, 0, 0) * 0.9);
      this.segments.set([e.ax, e.ay, e.bx, e.by], i * 4);
    });
    const { uniforms } = r.shadow;
    gl.useProgram(r.shadow.program);
    gl.uniform2f(uniforms.uScale!, ...scale);
    gl.uniform2f(uniforms.uOffset!, ...offset);
    gl.uniform4f(uniforms.uPixel!, ...here);
    gl.uniform1f(uniforms.uSource!, source);
    gl.uniform1f(uniforms.uRadius!, radius);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(r.shadowArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, r.shadowBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.segments.subarray(0, edges.length * 4), gl.STREAM_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, edges.length);
  }

  private create(gl: WebGL2RenderingContext): Resources {
    const light = compile(gl, LIGHT_VERTEX, LIGHT_FRAGMENT, 'aPoint', [
      'uScale',
      'uOffset',
      'uPixel',
      'uColor',
      'uShape',
      'uCone',
    ]);
    const shadow = compile(gl, SHADOW_VERTEX, SHADOW_FRAGMENT, 'aEdge', [
      'uScale',
      'uOffset',
      'uPixel',
      'uSource',
      'uRadius',
    ]);
    const array = (size: number, divisor: number) => {
      const vertexArray = gl.createVertexArray();
      const buffer = gl.createBuffer();
      gl.bindVertexArray(vertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, size, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(0, divisor);
      gl.bindVertexArray(null);
      return [vertexArray, buffer] as const;
    };
    const [lightArray, lightBuffer] = array(2, 0);
    const [shadowArray, shadowBuffer] = array(4, 1);
    return {
      light,
      shadow,
      lightArray,
      lightBuffer,
      shadowArray,
      shadowBuffer,
      framebuffer: gl.createFramebuffer(),
    };
  }
}

function compile(
  gl: WebGL2RenderingContext,
  vertex: string,
  fragment: string,
  attribute: string,
  names: string[],
): Program {
  const program = gl.createProgram();
  for (const [type, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.bindAttribLocation(program, 0, attribute);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    const details = (gl.getAttachedShaders(program) ?? [])
      .map((shader) => gl.getShaderInfoLog(shader))
      .filter(Boolean)
      .join('\n');
    throw new Error(
      `The light shaders do not compile on this GPU (${gl.getProgramInfoLog(program) ?? ''} ${details}). Set \`quality: 'tint'\` in \`static lighting\` for it.`,
    );
  }
  return {
    program,
    uniforms: Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)])),
  };
}

const renderers = new WeakMap<object, LightRenderer>();

/** The light renderer of a Pixi renderer, created on first use. */
export function lightRenderer(pixi: WebGLRenderer): LightRenderer {
  let renderer = renderers.get(pixi);
  if (!renderer) renderers.set(pixi, (renderer = new LightRenderer(pixi)));
  return renderer;
}
