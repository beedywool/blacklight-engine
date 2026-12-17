// A mesh in a scene that is not the first: its code loads after the renderer was made
// (e2e/runtime.spec.ts, release build). Open with `?mesh`.
import { Scene } from '@blacklight/core';
import { Mesh, MeshGeometry, Texture } from 'pixi.js';

export default class MeshScene extends Scene {
  override create() {
    const geometry = new MeshGeometry({
      positions: new Float32Array([0, 0, 320, 0, 320, 180, 0, 180]),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });
    const mesh = new Mesh({ geometry, texture: Texture.WHITE });
    mesh.tint = 0x00ff00;
    this.world.addChild(mesh);
  }
}
