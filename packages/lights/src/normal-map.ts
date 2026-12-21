import {
  Behavior,
  Sprite,
  type AssetKey,
  type BehaviorSpec,
  type GameObject,
} from '@blacklight/core';
import { GlProgram, Matrix, Mesh, MeshGeometry, Shader, Texture, UniformGroup } from 'pixi.js';
import { drawnAt } from './casters';
import type { Rgb } from './color';
import { blocksSight } from './geometry';
import { SpotLight } from './light';
import type { ActiveLight, Lighting } from './lighting';

/** Lights that shape one sprite; more make no visible difference. */
const LIGHTS = 8;

/** Options of {@link normalMap}. */
export interface NormalMapOptions {
  /**
   * The normal map: an image laid out like the sprite's own (the same sheet with the same frames).
   * Load it with the object: `static assets = ['./hero_n.png']`.
   */
  image: AssetKey;
  /** How deep the relief looks: 0 is flat. @defaultValue `1` */
  strength?: number;
  /**
   * What green means in the image: `'up'` (OpenGL: Blender, Krita, Laigter's default) or `'down'`
   * (DirectX).
   * @defaultValue `'up'`
   */
  green?: 'up' | 'down';
}

const VERTEX = `
in vec2 aPosition;
in vec2 aUV;
out vec2 vColorUv;
out vec2 vNormalUv;
out vec2 vScene;
out vec4 vTint;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform vec4 uWorldColorAlpha;
uniform vec2 uResolution;
uniform mat3 uTransformMatrix;
uniform vec4 uColor;
uniform float uRound;
uniform mat3 uColorFrame;
uniform vec4 uNormalFrame;
uniform mat3 uToScene;
void main() {
  vec4 position = vec4((uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  if (uRound == 1.0)
    position.xy = (floor((position.xy * 0.5 + 0.5) * uResolution + 0.5) / uResolution) * 2.0 - 1.0;
  gl_Position = position;
  vColorUv = (uColorFrame * vec3(aUV, 1.0)).xy;
  vNormalUv = uNormalFrame.xy + aUV * uNormalFrame.zw;
  vScene = (uToScene * vec3(aPosition, 1.0)).xy;
  vTint = uColor * uWorldColorAlpha;
}`;

const FRAGMENT = `
precision highp float;
in vec2 vColorUv;
in vec2 vNormalUv;
in vec2 vScene;
in vec4 vTint;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uNormals;
// Turns a normal of the image to the scene: the sprite's rotation and mirroring.
uniform vec4 uTurn;
uniform vec4 uAmbient;
// Strength, green direction, steps (0: smooth), ground ratio.
uniform vec4 uRelief;
// Position, height and radius; color and falloff; cone.
uniform vec4 uPlaces[${LIGHTS}];
uniform vec4 uColors[${LIGHTS}];
uniform vec4 uCones[${LIGHTS}];
void main() {
  vec4 color = texture(uTexture, vColorUv) * vTint;
  vec3 n = texture(uNormals, vNormalUv).rgb * 2.0 - 1.0;
  n = normalize(vec3(n.x * uRelief.x, n.y * uRelief.x * uRelief.y, max(n.z, 0.05)));
  n.xy = mat2(uTurn.xy, uTurn.zw) * n.xy;
  vec3 flatLight = uAmbient.rgb;
  vec3 light = uAmbient.rgb;
  for (int i = 0; i < ${LIGHTS}; i++) {
    vec4 place = uPlaces[i];
    if (place.w <= 0.0) continue;
    vec2 to = (place.xy - vScene) / vec2(1.0, uRelief.w);
    float d = length(to);
    float level = pow(max(0.0, 1.0 - (d * d) / (place.w * place.w)), uColors[i].w);
    if (uCones[i].z > -1.0)
      level *= smoothstep(uCones[i].z, max(uCones[i].w, uCones[i].z + 1e-4), dot(-to / max(d, 1e-4), uCones[i].xy));
    vec3 l = normalize(vec3(place.xy - vScene, place.z));
    // Relative to a flat surface, which the light map already lights.
    float relief = min(max(dot(n, l), 0.0) / l.z, 2.0);
    if (uRelief.z > 0.0) relief = floor(relief * uRelief.z + 0.5) / uRelief.z;
    flatLight += uColors[i].rgb * level;
    light += uColors[i].rgb * level * relief;
  }
  finalColor = vec4(min(color.rgb * light / max(flatLight, vec3(1e-3)), vec3(color.a)), color.a);
}`;

type Uniforms = {
  uColorFrame: { value: Matrix; type: 'mat3x3<f32>' };
  uNormalFrame: { value: Float32Array; type: 'vec4<f32>' };
  uToScene: { value: Matrix; type: 'mat3x3<f32>' };
  uTurn: { value: Float32Array; type: 'vec4<f32>' };
  uAmbient: { value: Float32Array; type: 'vec4<f32>' };
  uRelief: { value: Float32Array; type: 'vec4<f32>' };
  uPlaces: { value: Float32Array; type: 'vec4<f32>'; size: number };
  uColors: { value: Float32Array; type: 'vec4<f32>'; size: number };
  uCones: { value: Float32Array; type: 'vec4<f32>'; size: number };
};

interface Drawing {
  mesh: Mesh<MeshGeometry, Shader>;
  shader: Shader;
  uniforms: UniformGroup<Uniforms>;
}

/**
 * Relief for a sprite under lights: the behavior {@link normalMap} adds. It draws the sprite's
 * current frame with the normal map of the same frame; animations, mirroring, tint and rotation
 * work as usual.
 *
 * @example
 * ```ts
 * import { NormalMap } from '@blacklight/lights';
 *
 * statue.behavior(NormalMap)!.enabled = false; // flat again
 * ```
 */
export class NormalMap extends Behavior<NormalMapOptions, Sprite> {
  readonly name = 'normal-map';
  declare private drawing: Drawing | undefined;
  declare private normals: Texture | undefined;

  override attach(object: Sprite): void {
    super.attach(object);
    if (!(object instanceof Sprite)) {
      throw new Error(
        `\`normalMap\` works on sprites; ${(object as GameObject).objectName} is not one. Make it extend Sprite.`,
      );
    }
    // Not saved: rebuilt from the options when a snapshot re-creates the object.
    for (const key of ['drawing', 'normals'])
      Object.defineProperty(this, key, { value: undefined, writable: true, enumerable: false });
    const { assets } = object.game;
    const path = assets.find(this.options.image, {
      baseDir: (object.constructor as typeof Sprite).objectPath,
      preferDirs: [`scenes/${object.scene.name}`],
      extensions: ['png', 'webp', 'avif', 'jpg', 'jpeg', 'svg'],
    })[0]!;
    this.normals = assets.texture(path);
  }

  override detach(object: Sprite): void {
    // Pixi keeps a mesh's geometry, and its buffers on the graphics card, when the mesh goes.
    this.drawing?.mesh.geometry.destroy(true);
    this.drawing?.mesh.destroy();
    this.drawing?.shader.destroy();
    this.drawing = undefined;
    if (!object.view.destroyed) object.view.renderable = true;
  }

  /** @internal Called before each frame with the lights of the scene. */
  light(lighting: Lighting, lights: readonly ActiveLight[], ambient: Rgb): void {
    const { object, normals } = this;
    const { view } = object;
    const place =
      this.enabled && normals && lighting.level !== 'tint' && view.texture.orig.width > 1
        ? drawnAt(object, lighting.scene.world)
        : undefined;
    if (!place) {
      view.renderable = true;
      if (this.drawing) this.drawing.mesh.visible = false;
      return;
    }
    const drawing = (this.drawing ??= this.create());
    view.renderable = false;
    const { mesh, shader } = drawing;
    const { uniforms } = drawing.uniforms;
    mesh.visible = true;
    const { texture } = view;
    const { frame, orig } = texture;
    const trim = texture.trim ?? { x: 0, y: 0, width: orig.width, height: orig.height };
    view.updateLocalTransform();
    mesh.position.copyFrom(view.position);
    mesh.scale.copyFrom(view.scale);
    mesh.rotation = view.rotation;
    mesh.alpha = view.alpha;
    mesh.tint = view.tint;
    mesh.blendMode = view.blendMode;
    mesh.roundPixels = view.roundPixels;
    const left = trim.x - view.anchor.x * orig.width;
    const top = trim.y - view.anchor.y * orig.height;
    const { positions } = mesh.geometry;
    const corners = [
      left,
      top,
      left + trim.width,
      top,
      left + trim.width,
      top + trim.height,
      left,
      top + trim.height,
    ];
    if (corners.some((value, i) => positions[i] !== value)) {
      positions.set(corners);
      mesh.geometry.getBuffer('aPosition').update();
    }
    shader.resources.uTexture = texture.source;
    shader.resources.uSampler = texture.source.style;
    uniforms.uColorFrame = texture.textureMatrix.mapCoord;
    // The same frame in the normal map; a map at another size is stretched over the sheet.
    const sheet = texture.source;
    const base = normals!.frame;
    const image = normals!.source;
    uniforms.uNormalFrame.set([
      (base.x + (frame.x / sheet.width) * base.width) / image.width,
      (base.y + (frame.y / sheet.height) * base.height) / image.height,
      ((frame.width / sheet.width) * base.width) / image.width,
      ((frame.height / sheet.height) * base.height) / image.height,
    ]);

    const toScene = uniforms.uToScene.copyFrom(view.localTransform);
    for (let node = view.parent; node && node !== lighting.scene.world; node = node.parent) {
      node.updateLocalTransform();
      toScene.prepend(node.localTransform);
    }
    const sx = Math.hypot(toScene.a, toScene.b) || 1;
    const sy = Math.hypot(toScene.c, toScene.d) || 1;
    uniforms.uTurn.set([toScene.a / sx, toScene.b / sx, toScene.c / sy, toScene.d / sy]);
    uniforms.uAmbient.set([...ambient, 1]);
    const { strength = 1, green = 'up' } = this.options;
    const { look, steps, groundRatio } = lighting.options;
    uniforms.uRelief.set([
      strength,
      green === 'up' ? -1 : 1,
      look === 'pixel' ? steps : 0,
      groundRatio,
    ]);
    this.setLights(lighting, lights, place.x, place.y + place.elevation, uniforms);
    drawing.uniforms.update();
  }

  private setLights(
    lighting: Lighting,
    lights: readonly ActiveLight[],
    x: number,
    y: number,
    uniforms: Drawing['uniforms']['uniforms'],
  ): void {
    const { groundRatio } = lighting.options;
    const { uPlaces, uColors, uCones } = uniforms;
    uPlaces.fill(0);
    const { width, height } = this.object.view.texture.orig;
    const size = Math.hypot(width, height) / 2;
    const near = lights
      .map((active) => {
        const dx = active.x - x;
        const dy = (active.y - y) / groundRatio;
        return { active, distance: Math.sqrt(dx * dx + dy * dy) };
      })
      .filter(({ active, distance }) => distance < active.radius + size)
      .sort(
        (a, b) =>
          b.active.strength * (1 - b.distance / (b.active.radius + size)) -
          a.active.strength * (1 - a.distance / (a.active.radius + size)),
      );
    let i = 0;
    for (const { active } of near) {
      if (i >= LIGHTS) break;
      // A light hidden from the sprite's position does not shape it.
      if (blocksSight(lighting.edgesOf(active), active.x, active.y, x, y)) continue;
      const { light, color, strength, radius } = active;
      uPlaces.set(
        [active.x, active.y - active.elevation, Math.max(1, light.heightAbove), radius],
        i * 4,
      );
      uColors.set(
        [
          color[0] * strength,
          color[1] * strength,
          color[2] * strength,
          Math.max(0.01, light.falloff),
        ],
        i * 4,
      );
      if (light instanceof SpotLight && light.cone < 360) {
        const dx = Math.cos(active.rotation);
        const dy = Math.sin(active.rotation) / groundRatio;
        const length = Math.hypot(dx, dy);
        const { outer, inner } = light.cosines;
        uCones.set([dx / length, dy / length, outer, inner], i * 4);
      } else uCones.set([1, 0, -2, -2], i * 4);
      i++;
    }
  }

  private create(): Drawing {
    const vec4 = (size: number) => new Float32Array(size * 4);
    const uniforms = new UniformGroup<Uniforms>({
      uColorFrame: { value: new Matrix(), type: 'mat3x3<f32>' },
      uNormalFrame: { value: vec4(1), type: 'vec4<f32>' },
      uToScene: { value: new Matrix(), type: 'mat3x3<f32>' },
      uTurn: { value: vec4(1), type: 'vec4<f32>' },
      uAmbient: { value: vec4(1), type: 'vec4<f32>' },
      uRelief: { value: vec4(1), type: 'vec4<f32>' },
      uPlaces: { value: vec4(LIGHTS), type: 'vec4<f32>', size: LIGHTS },
      uColors: { value: vec4(LIGHTS), type: 'vec4<f32>', size: LIGHTS },
      uCones: { value: vec4(LIGHTS), type: 'vec4<f32>', size: LIGHTS },
    });
    const normals = this.normals!.source;
    const shader = new Shader({
      glProgram: GlProgram.from({
        vertex: VERTEX,
        fragment: FRAGMENT,
        name: 'blacklight-normal-map',
      }),
      resources: {
        normalUniforms: uniforms,
        uTexture: Texture.WHITE.source,
        uSampler: Texture.WHITE.source.style,
        uNormals: normals,
        uNormalSampler: normals.style,
      },
    });
    const mesh = new Mesh({
      geometry: new MeshGeometry({
        positions: new Float32Array(8),
        uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      }),
      shader,
    });
    const { view } = this.object;
    view.parent?.addChildAt(mesh, view.parent.getChildIndex(view) + 1);
    return { mesh, shader, uniforms };
  }
}

/**
 * Gives a sprite relief under the lights of its scene, from a normal map.
 *
 * @example
 * ```ts
 * import { Sprite } from '@blacklight/core';
 * import { normalMap } from '@blacklight/lights';
 *
 * export default class Statue extends Sprite {
 *   static assets = ['./statue_n.png'];
 *   static behaviors = [normalMap({ image: './statue_n.png' })];
 * }
 * ```
 */
export function normalMap(options: NormalMapOptions): BehaviorSpec {
  return () => new NormalMap(options);
}
