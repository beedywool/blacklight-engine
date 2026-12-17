// What the tile map editor needs to know of the game around a map: where its images are, what its
// objects can be and can name, and the files a new map is made of.
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type * as TS from 'typescript';
import type { Projection } from './engine';
import { ENGINE_TYPES, gameTypes, mergeTypes, packageTypes, type ObjectType } from './map-objects';
import {
  assetKey,
  extension,
  IMAGE_EXTENSIONS,
  listAssets,
  listScenes,
  objectsForScene,
  listObjects,
  walk,
} from './project';
import { assetKind, resolveRef } from './assets';
import rpgTypes from './rpg-map-objects.json';
import { layersOf, parseMap, type MapFile } from './tilemap';
import { printMap } from './tilemap-text';

/**
 * The image file a tileset names, found like the running game does: a path, or a key looked for
 * in the scene's own files first, then in `assets/`.
 */
export function findImage(assets: string[], ref: string, scene?: string): string | undefined {
  const images = assets.filter((a) => IMAGE_EXTENSIONS.has(extension(a)));
  if (ref.includes('/') || ref.includes('.')) {
    const path = resolveRef(ref, '.');
    return (
      images.find((a) => a === path) ?? images.find((a) => a.slice(0, a.lastIndexOf('.')) === path)
    );
  }
  const matches = images.filter((a) => assetKey(a) === ref);
  return (
    (scene && matches.find((a) => a.startsWith(`scenes/${scene}/`))) ||
    matches.find((a) => a.startsWith('assets/')) ||
    matches[0]
  );
}

/** How a map names an image: its key when that finds it, else its path. */
export function imageRef(assets: string[], path: string, scene?: string): string {
  const key = assetKey(path);
  if (findImage(assets, key, scene) === path) return key;
  return path.startsWith('assets/') ? `@${path}` : `/${path}`;
}

/** What objects of a map can be, for a map of `scene` (every object of the game without one). */
export function mapObjectTypes(ts: typeof TS, root: string, scene?: string): ObjectType[] {
  const objects = (scene ? objectsForScene(root, scene) : listObjects(root)).map((o) => ({
    name: o.name,
    source: readFileSync(join(root, o.file), 'utf8'),
  }));
  return mergeTypes(
    gameTypes(ts, objects),
    dependsOn(root, '@blacklight/rpg') ? packageTypes(rpgTypes) : [],
    ENGINE_TYPES,
  );
}

function dependsOn(root: string, name: string): boolean {
  try {
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return !!(manifest.dependencies?.[name] ?? manifest.devDependencies?.[name]);
  } catch {
    return false;
  }
}

/** Names a property of an object can refer to. */
export interface KnownNames {
  scene: string[];
  object: string[];
  sound: string[];
  /** Names of the objects of the maps of each scene, by type: `town` → `Spawn` → `start`. */
  maps: Record<string, Record<string, string[]>>;
}

export function knownNames(root: string, assets: string[]): KnownNames {
  const scenes = listScenes(root);
  const maps: KnownNames['maps'] = {};
  for (const scene of scenes)
    for (const file of walk(join(root, 'scenes', scene)).filter((f) =>
      f.endsWith('.tilemap.json'),
    )) {
      try {
        maps[scene] = namesByType(parseMap(readFileSync(file, 'utf8')), maps[scene]);
      } catch {
        // A map with an error: it says so itself when it is opened.
      }
    }
  return {
    scene: scenes,
    object: [...new Set(listObjects(root).map((o) => o.name))].sort(),
    sound: [...new Set(assets.filter((a) => assetKind(a) === 'audio').map(assetKey))].sort(),
    maps,
  };
}

/** Names of the objects of a map by their type. */
export function namesByType(
  map: MapFile,
  into: Record<string, string[]> = {},
): Record<string, string[]> {
  for (const layer of layersOf(map))
    if (layer.type === 'objects')
      for (const { name, type } of layer.objects)
        if (name && type && !into[type]?.includes(name)) into[type] = [...(into[type] ?? []), name];
  return into;
}

/** Choices for a new map. */
export interface NewMap {
  /** Folder in the game it goes in: `scenes/town`. */
  folder: string;
  name: string;
  /** Project path of the tileset image. */
  image: string;
  tileWidth: number;
  tileHeight: number;
  columns: number;
  rows: number;
  projection?: Projection;
}

/** Path and text of a new map: a ground layer and an object layer. */
export function newMapFile(root: string, options: NewMap): { path: string; text: string } {
  const { folder, name, image, tileWidth, tileHeight, columns, rows } = options;
  const projection = options.projection ?? 'orthogonal';
  const path = `${folder ? `${folder}/` : ''}${name}.tilemap.json`;
  const scene = /^scenes\/([^/]+)/.exec(folder)?.[1];
  const schema = relative(
    join(root, folder),
    join(root, 'node_modules/@blacklight/core/schema/tilemap.schema.json'),
  )
    .split(sep)
    .join('/');
  const map: MapFile = {
    $schema: schema.startsWith('.') ? schema : `./${schema}`,
    ...(projection !== 'orthogonal' && { projection }),
    columns,
    rows,
    cellWidth: tileWidth,
    // A diamond is half as high as it is wide, whatever stands on it.
    cellHeight: projection === 'orthogonal' ? tileHeight : Math.round(tileWidth / 2),
    tilesets: [{ image: imageRef(listAssets(root), image, scene), tileWidth, tileHeight }],
    layers: [
      { type: 'tiles', name: 'ground', tiles: new Array<number>(columns * rows).fill(0) },
      { type: 'objects', name: 'objects', objects: [] },
    ],
  };
  return { path, text: printMap(map) };
}

/** Tile size in an image name (`town@16x16.png`), else 16. */
export function guessTileSize(image: string): { tileWidth: number; tileHeight: number } {
  const size = /@(\d+)x(\d+)/.exec(image);
  return size
    ? { tileWidth: Number(size[1]), tileHeight: Number(size[2]) }
    : { tileWidth: 16, tileHeight: 16 };
}
