import { describe, expect, it } from 'vitest';
import {
  Bone,
  BoxGeometry,
  DataTexture,
  Group,
  Mesh,
  MeshStandardMaterial,
  ShaderMaterial,
  Skeleton,
  SkinnedMesh,
} from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { disposeModel, modelResources } from '../src/index';

function counted<T extends { addEventListener(type: 'dispose', listener: () => void): void }>(
  resource: T,
): T & { disposed: number } {
  const marked = resource as T & { disposed: number };
  marked.disposed = 0;
  resource.addEventListener('dispose', () => marked.disposed++);
  return marked;
}

describe('disposeModel', () => {
  it('frees what a copy owns and keeps what the loaded file shares', () => {
    const sharedGeometry = counted(new BoxGeometry());
    const sharedMap = counted(new DataTexture(new Uint8Array(4), 1, 1));
    const sharedMaterial = counted(new MeshStandardMaterial({ map: sharedMap }));
    const loaded = new Group().add(new Mesh(sharedGeometry, sharedMaterial));

    const copy = loaded.clone();
    const ownTexture = counted(new DataTexture(new Uint8Array(4), 1, 1));
    const ownMaterial = counted(new ShaderMaterial({ uniforms: { s_Tex: { value: ownTexture } } }));
    const ownGeometry = counted(new BoxGeometry());
    (copy.children[0] as Mesh).material = ownMaterial;
    copy.add(new Mesh(ownGeometry, sharedMaterial));

    disposeModel(copy, modelResources(loaded));

    expect([ownMaterial.disposed, ownTexture.disposed, ownGeometry.disposed]).toEqual([1, 1, 1]);
    expect([sharedMaterial.disposed, sharedMap.disposed, sharedGeometry.disposed]).toEqual([
      0, 0, 0,
    ]);
  });

  it('frees everything without a list to keep', () => {
    const texture = counted(new DataTexture(new Uint8Array(4), 1, 1));
    const material = counted(new MeshStandardMaterial({ map: texture }));
    const geometry = counted(new BoxGeometry());
    disposeModel(new Group().add(new Mesh(geometry, [material])));
    expect([geometry.disposed, material.disposed, texture.disposed]).toEqual([1, 1, 1]);
  });

  it("frees a skinned copy's own skeleton (its bones' texture), never the loaded file's", () => {
    const bone = new Bone();
    const mesh = new SkinnedMesh(new BoxGeometry(), new MeshStandardMaterial());
    mesh.add(bone);
    mesh.bind(new Skeleton([bone]));
    const loaded = new Group().add(mesh);
    const copy = cloneSkinned(loaded);
    const own = (copy.children[0] as SkinnedMesh).skeleton;
    let ownFreed = 0;
    let sharedFreed = 0;
    own.computeBoneTexture().boneTexture!.addEventListener('dispose', () => ownFreed++);
    mesh.skeleton
      .computeBoneTexture()
      .boneTexture!.addEventListener('dispose', () => sharedFreed++);

    disposeModel(copy, modelResources(loaded));

    expect([own.boneTexture, ownFreed, sharedFreed]).toEqual([null, 1, 0]);
  });
});
