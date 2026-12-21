import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Matrix4,
  Mesh,
  type Object3D,
  type Skeleton,
  type SkinnedMesh,
} from 'three';

/** A plain mesh drawn in place of a skinned one, with its vertices skinned on the CPU. */
interface Twin {
  mesh: Mesh;
  /** The skinned mesh's geometry the twin was made from (a new geometry makes a new twin). */
  source: BufferGeometry;
  /** `performance.now()` of the last render that drew it. */
  used: number;
}

/** Twins not drawn for this long are freed (their mesh was removed, hidden or freed). */
const UNUSED_MS = 3000;

const boneMatrix = new Matrix4();
const blended: Matrix4[] = [];

/**
 * Skins meshes on the CPU, for runtimes whose GPU skinning draws nothing (nx.js on the Switch: the
 * bone texture reads as zeros in the vertex shader, so every skinned vertex collapses to a point).
 * For one render, each visible `SkinnedMesh` is hidden and a plain mesh beside it is drawn with the
 * same material and the skinned positions and normals; the scene is as it was after the render.
 * Meant for small models (a Mii's body is a few hundred vertices): the cost grows with vertices.
 * Morph targets are not applied.
 *
 * @example
 * ```ts
 * const skinning = new CpuSkinning();
 * const restore = skinning.begin(scene);
 * try {
 *   renderer.render(scene, camera);
 * } finally {
 *   restore();
 * }
 * ```
 */
export class CpuSkinning {
  private readonly twins = new Map<SkinnedMesh, Twin>();
  private readonly skinned: SkinnedMesh[] = [];
  private readonly skeletons = new Set<Skeleton>();

  /**
   * Swaps the visible skinned meshes of `scene` for their CPU-skinned copies.
   * @returns Puts the scene back; call it after the render.
   */
  begin(scene: Object3D): () => void {
    const skinned = this.skinned;
    skinned.length = 0;
    scene.traverseVisible((node) => {
      if ((node as SkinnedMesh).isSkinnedMesh) skinned.push(node as SkinnedMesh);
    });
    if (skinned.length === 0) {
      this.sweep(performance.now());
      return noop;
    }
    // Bones placed as the renderer would place them, then their matrices.
    scene.updateMatrixWorld();
    this.skeletons.clear();
    for (const mesh of skinned) this.skeletons.add(mesh.skeleton);
    for (const skeleton of this.skeletons) skeleton.update();
    const now = performance.now();
    const shown: SkinnedMesh[] = [];
    for (const mesh of skinned) {
      const twin = this.twin(mesh, now);
      if (!twin) continue;
      skin(mesh, twin.mesh.geometry);
      twin.mesh.position.copy(mesh.position);
      twin.mesh.quaternion.copy(mesh.quaternion);
      twin.mesh.scale.copy(mesh.scale);
      twin.mesh.renderOrder = mesh.renderOrder;
      twin.mesh.layers.mask = mesh.layers.mask;
      twin.mesh.material = mesh.material;
      mesh.visible = false;
      mesh.parent!.add(twin.mesh);
      shown.push(mesh);
    }
    this.sweep(now);
    return () => {
      for (const mesh of shown) {
        mesh.visible = true;
        this.twins.get(mesh)?.mesh.removeFromParent();
      }
    };
  }

  /** Frees every copy. */
  dispose(): void {
    for (const twin of this.twins.values()) twin.mesh.geometry.dispose();
    this.twins.clear();
  }

  private twin(mesh: SkinnedMesh, now: number): Twin | undefined {
    const source = mesh.geometry;
    const position = source.getAttribute('position');
    if (
      !mesh.parent ||
      !position ||
      !source.getAttribute('skinIndex') ||
      !source.getAttribute('skinWeight')
    ) {
      return undefined;
    }
    let twin = this.twins.get(mesh);
    if (twin && twin.source !== source) {
      twin.mesh.geometry.dispose();
      twin = undefined;
    }
    if (!twin) {
      const geometry = new BufferGeometry();
      for (const [name, attribute] of Object.entries(source.attributes)) {
        if (name !== 'skinIndex' && name !== 'skinWeight') geometry.setAttribute(name, attribute);
      }
      geometry.setAttribute('position', dynamic(position.count, 3));
      const normal = source.getAttribute('normal');
      if (normal) geometry.setAttribute('normal', dynamic(normal.count, 3));
      geometry.setIndex(source.index);
      for (const group of source.groups)
        geometry.addGroup(group.start, group.count, group.materialIndex);
      geometry.setDrawRange(source.drawRange.start, source.drawRange.count);
      const plain = new Mesh(geometry, mesh.material);
      plain.name = `${mesh.name} (CPU skinned)`;
      // Its bounds move with the bones: never culled, as the skinned mesh draws anyway.
      plain.frustumCulled = false;
      twin = { mesh: plain, source, used: now };
      this.twins.set(mesh, twin);
    }
    twin.used = now;
    return twin;
  }

  private sweep(now: number): void {
    for (const [mesh, twin] of this.twins) {
      if (now - twin.used < UNUSED_MS) continue;
      // Shared attributes are uploaded again by the meshes still using them.
      twin.mesh.geometry.dispose();
      this.twins.delete(mesh);
    }
  }
}

function noop(): void {}

function dynamic(count: number, size: number): BufferAttribute {
  const attribute = new BufferAttribute(new Float32Array(count * size), size);
  attribute.setUsage(DynamicDrawUsage);
  return attribute;
}

/** Writes the skinned positions and normals of `mesh` into `target`, as three's skinning shader does. */
function skin(mesh: SkinnedMesh, target: BufferGeometry): void {
  const source = mesh.geometry;
  const bones = mesh.skeleton.boneMatrices;
  if (!bones) return;
  const count = bones.length / 16;
  // Per bone: bindMatrixInverse · bone · bindMatrix, so each vertex is a weighted sum of them.
  for (let b = 0; b < count; b++) {
    const matrix = (blended[b] ??= new Matrix4());
    boneMatrix.fromArray(bones, b * 16);
    matrix.multiplyMatrices(mesh.bindMatrixInverse, boneMatrix).multiply(mesh.bindMatrix);
  }
  const indices = source.getAttribute('skinIndex');
  const weights = source.getAttribute('skinWeight');
  const position = source.getAttribute('position');
  const normal = source.getAttribute('normal');
  const outPosition = target.getAttribute('position') as BufferAttribute;
  const outNormal = target.getAttribute('normal') as BufferAttribute | undefined;
  const p = outPosition.array as Float32Array;
  const n = outNormal?.array as Float32Array | undefined;
  for (let i = 0; i < position.count; i++) {
    const px = position.getX(i),
      py = position.getY(i),
      pz = position.getZ(i);
    const nx = normal ? normal.getX(i) : 0,
      ny = normal ? normal.getY(i) : 0,
      nz = normal ? normal.getZ(i) : 0;
    let x = 0,
      y = 0,
      z = 0,
      a = 0,
      b = 0,
      c = 0;
    for (let k = 0; k < 4; k++) {
      const weight = weights.getComponent(i, k);
      if (weight === 0) continue;
      const e = blended[indices.getComponent(i, k)]?.elements;
      if (!e) continue;
      x += weight * (e[0]! * px + e[4]! * py + e[8]! * pz + e[12]!);
      y += weight * (e[1]! * px + e[5]! * py + e[9]! * pz + e[13]!);
      z += weight * (e[2]! * px + e[6]! * py + e[10]! * pz + e[14]!);
      a += weight * (e[0]! * nx + e[4]! * ny + e[8]! * nz);
      b += weight * (e[1]! * nx + e[5]! * ny + e[9]! * nz);
      c += weight * (e[2]! * nx + e[6]! * ny + e[10]! * nz);
    }
    p[i * 3] = x;
    p[i * 3 + 1] = y;
    p[i * 3 + 2] = z;
    if (n) {
      const length = Math.hypot(a, b, c) || 1;
      n[i * 3] = a / length;
      n[i * 3 + 1] = b / length;
      n[i * 3 + 2] = c / length;
    }
  }
  outPosition.needsUpdate = true;
  if (outNormal) outNormal.needsUpdate = true;
}
