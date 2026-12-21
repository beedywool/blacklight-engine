import { describe, expect, it } from 'vitest';
import {
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
  type Mesh,
} from 'three';
import { CpuSkinning } from '../src/cpu-skinning';

/** A two-bone strip: the second bone bent, its vertices weighted between the bones. */
function strip(): { scene: Group; mesh: SkinnedMesh } {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 2, 0, 1, 2, 0], 3),
  );
  geometry.setAttribute(
    'normal',
    new Float32BufferAttribute(
      new Array(18).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)),
      3,
    ),
  );
  geometry.setAttribute(
    'skinIndex',
    new Uint16BufferAttribute(
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
      4,
    ),
  );
  geometry.setAttribute(
    'skinWeight',
    new Float32BufferAttribute(
      [1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
      4,
    ),
  );
  const root = new Bone();
  const tip = new Bone();
  tip.position.y = 1;
  root.add(tip);
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
  mesh.add(root);
  mesh.bind(new Skeleton([root, tip]));
  tip.rotation.z = Math.PI / 3;
  mesh.position.set(2, 0, 0);
  const scene = new Group();
  scene.add(mesh);
  return { scene, mesh };
}

describe('CpuSkinning', () => {
  it('draws a plain mesh with the positions three skins on the GPU, for the render only', () => {
    const { scene, mesh } = strip();
    const skinning = new CpuSkinning();
    const restore = skinning.begin(scene);
    const twin = scene.children.find((node) => node !== mesh) as Mesh;
    expect(mesh.visible).toBe(false);
    expect(twin.material).toBe(mesh.material);
    expect(twin.position.toArray()).toEqual([2, 0, 0]);
    const position = twin.geometry.getAttribute('position');
    const expected = new Vector3();
    for (let i = 0; i < position.count; i++) {
      mesh.getVertexPosition(i, expected);
      expect(position.getX(i)).toBeCloseTo(expected.x, 5);
      expect(position.getY(i)).toBeCloseTo(expected.y, 5);
      expect(position.getZ(i)).toBeCloseTo(expected.z, 5);
    }
    // The bent tip moved its vertices; the normals stay unit length.
    expect(position.getY(5)).not.toBeCloseTo(2, 3);
    const normal = twin.geometry.getAttribute('normal');
    expect(Math.hypot(normal.getX(5), normal.getY(5), normal.getZ(5))).toBeCloseTo(1, 5);
    restore();
    expect(mesh.visible).toBe(true);
    expect(scene.children).toEqual([mesh]);
  });

  it('reuses the copy, skips hidden meshes and frees copies no longer drawn', () => {
    const { scene, mesh } = strip();
    const skinning = new CpuSkinning();
    skinning.begin(scene)();
    const first = skinning['twins'].get(mesh)!.mesh;
    skinning.begin(scene)();
    expect(skinning['twins'].get(mesh)!.mesh).toBe(first);
    mesh.visible = false;
    expect(skinning.begin(scene)).toBeTypeOf('function');
    expect(scene.children).toEqual([mesh]);
    skinning['twins'].get(mesh)!.used -= 10_000;
    skinning.begin(scene)();
    expect(skinning['twins'].size).toBe(0);
  });
});
