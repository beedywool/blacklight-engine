import {
  GlParticleContainerPipe,
  GpuParticleContainerPipe,
  HTMLTextPipe,
  HTMLTextSystem,
  MeshPipe,
  NineSliceSpritePipe,
  TilingSpritePipe,
  extensions,
} from 'pixi.js';

/**
 * Registers how Pixi draws meshes, tiling and nine-slice sprites, particles and HTML text. Pixi does
 * it when the file of the class loads, and a renderer only knows what was registered before it was
 * made: release builds load each scene later, so the first mesh of a scene would stop the rendering.
 * Pixi ignores what it already has.
 *
 * @internal
 */
export function registerRenderPipes(): void {
  extensions.add(
    MeshPipe,
    TilingSpritePipe,
    NineSliceSpritePipe,
    GlParticleContainerPipe,
    GpuParticleContainerPipe,
    HTMLTextSystem,
    HTMLTextPipe,
  );
}
