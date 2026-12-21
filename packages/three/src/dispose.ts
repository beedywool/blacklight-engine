import type { BufferGeometry, Material, Object3D, Skeleton, Texture } from 'three';

/** GPU resources found on a tree of objects: geometries, materials, the textures they use and skeletons. */
export interface ModelResources {
  /** The meshes' geometries. */
  geometries: Set<BufferGeometry>;
  /** The meshes' materials. */
  materials: Set<Material>;
  /** Textures of those materials: their maps and the textures in shader uniforms. */
  textures: Set<Texture>;
  /** The skinned meshes' skeletons: three.js gives each one a texture of its bones when it draws it. */
  skeletons: Set<Skeleton>;
}

function isTexture(value: unknown): value is Texture {
  return (
    !!value && typeof value === 'object' && (value as { isTexture?: boolean }).isTexture === true
  );
}

/** Textures a material uses: its maps, and those a shader material holds in its uniforms. */
function texturesOf(material: Material): Texture[] {
  const found: Texture[] = [];
  for (const value of Object.values(material)) if (isTexture(value)) found.push(value);
  const uniforms = (material as { uniforms?: Record<string, { value?: unknown } | undefined> })
    .uniforms;
  for (const uniform of Object.values(uniforms ?? {})) {
    const value = uniform?.value;
    if (isTexture(value)) found.push(value);
    else if (Array.isArray(value)) for (const item of value) if (isTexture(item)) found.push(item);
  }
  return found;
}

/**
 * Lists the geometries, materials and textures used by the meshes (and lines, points, sprites)
 * under `root`.
 *
 * @example
 * ```ts
 * const shared = modelResources(loaded.scene);
 * shared.textures.size; // textures of the loaded file
 * ```
 */
export function modelResources(root: Object3D): ModelResources {
  const resources: ModelResources = {
    geometries: new Set(),
    materials: new Set(),
    textures: new Set(),
    skeletons: new Set(),
  };
  root.traverse((node) => {
    const drawn = node as Object3D & {
      geometry?: BufferGeometry;
      material?: Material | Material[];
      skeleton?: Skeleton;
    };
    if (drawn.geometry?.isBufferGeometry) resources.geometries.add(drawn.geometry);
    if (drawn.skeleton) resources.skeletons.add(drawn.skeleton);
    for (const material of [drawn.material ?? []].flat()) {
      if (!material?.isMaterial) continue;
      resources.materials.add(material);
      for (const texture of texturesOf(material)) resources.textures.add(texture);
    }
  });
  return resources;
}

/**
 * Frees the GPU side of the geometries, materials, textures and skeletons under `root`, except those
 * `keep` holds (a loaded file's, shared by every copy of it). Three.js uploads a freed resource
 * again if it is drawn later, so freeing one still in use elsewhere costs an upload, not a bug.
 * Call it when a tree you built or changed (new materials, a model's copy with its own parts)
 * leaves for good: three.js never frees these by itself, and each one held stays in the
 * graphics memory until the page closes.
 *
 * @param root - The tree to free.
 * @param keep - Resources not to free, as {@link modelResources} lists them.
 *
 * @example
 * ```ts
 * const copy = loaded.scene.clone();
 * copy.traverse((node) => { if (node instanceof Mesh) node.material = node.material.clone(); });
 * // …later, when the copy is gone:
 * disposeModel(copy, modelResources(loaded.scene)); // the copy's materials go, the file's stay
 * ```
 */
export function disposeModel(root: Object3D, keep?: ModelResources): void {
  const own = modelResources(root);
  for (const geometry of own.geometries) if (!keep?.geometries.has(geometry)) geometry.dispose();
  for (const material of own.materials) if (!keep?.materials.has(material)) material.dispose();
  for (const texture of own.textures) if (!keep?.textures.has(texture)) texture.dispose();
  // A copy of a skinned model has skeletons of its own (SkeletonUtils.clone), each with its bones' texture.
  for (const skeleton of own.skeletons) if (!keep?.skeletons.has(skeleton)) skeleton.dispose();
}
