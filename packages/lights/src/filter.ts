import {
  defaultFilterVert,
  Filter,
  GlProgram,
  Matrix,
  Texture,
  UniformGroup,
  type FilterSystem,
  type RenderSurface,
  type Sprite,
} from 'pixi.js';
import type { Lighting } from './lighting';

const FRAGMENT = `
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uLightMap;
uniform mat3 uToLight;
uniform float uOverbright;
void main() {
  vec4 color = texture(uTexture, vTextureCoord);
  vec3 light = texture(uLightMap, (uToLight * vec3(vTextureCoord, 1.0)).xy).rgb * uOverbright;
  // Colors are premultiplied: brighter than white would spill out of the alpha.
  finalColor = vec4(min(color.rgb * light, vec3(color.a)), color.a);
}`;

/** One pixel of the world: {@link FilterSystem.calculateSpriteMatrix} then gives scene positions. */
const UNIT = { texture: { orig: { width: 1, height: 1 } }, anchor: { x: 0, y: 0 } };

/** Multiplies a layer by the light map of the view being drawn. */
export class LightFilter extends Filter {
  private readonly toScene = new Matrix();

  constructor(private readonly lighting: Lighting) {
    super({
      glProgram: GlProgram.from({
        vertex: defaultFilterVert,
        fragment: FRAGMENT,
        name: 'blacklight-lights',
      }),
      resources: {
        lightUniforms: new UniformGroup({
          uToLight: { value: new Matrix(), type: 'mat3x3<f32>' },
          uOverbright: { value: lighting.options.overbright, type: 'f32' },
        }),
        uLightMap: Texture.WHITE.source,
        uLightSampler: Texture.WHITE.source.style,
      },
      resolution: 'inherit',
      antialias: 'inherit',
    });
  }

  override apply(
    system: FilterSystem,
    input: Texture,
    output: RenderSurface,
    clear: boolean,
  ): void {
    const { world, game } = this.lighting.scene;
    // The view (camera, shake, split screen, window) comes from what Pixi is drawing, not from the
    // camera: whatever moves the world moves the light with it.
    const { rootRenderTarget } = game.app.renderer.renderTarget;
    const map = this.lighting.drawView({
      toScene: this.toScene.copyFrom(world.worldTransform).invert(),
      width: rootRenderTarget.width,
      height: rootRenderTarget.height,
      resolution: rootRenderTarget.resolution,
    });
    // From this layer's texture to the scene, then to the light map.
    const { resources } = this;
    const uniforms = (
      resources.lightUniforms as UniformGroup<{ uToLight: { value: Matrix; type: 'mat3x3<f32>' } }>
    ).uniforms;
    system
      .calculateSpriteMatrix(uniforms.uToLight, {
        ...UNIT,
        worldTransform: world.worldTransform,
        renderGroup: world.renderGroup,
        parentRenderGroup: world.parentRenderGroup,
      } as unknown as Sprite)
      .translate(-map.x, -map.y)
      .scale(map.scaleX, map.scaleY);
    resources.uLightMap = map.source;
    resources.uLightSampler = map.source.style;
    system.applyFilter(this, input, output, clear);
  }
}
