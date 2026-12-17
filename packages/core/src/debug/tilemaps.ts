// Edits of `.tilemap.json` files in a running game: unsaved ones from the tile editor
// (`editor.tilemap`) and saved ones (hot reload). Dev only.
import { IMAGE_EXTENSIONS } from '../assets';
import type { Game } from '../game';
import {
  LOADED_MAPS,
  MAP_REPLAY,
  tilemapLayers,
  type LoadedMap,
  type MapObject,
  type TilemapFile,
} from '../objects/map-file';
import { MAP_SOURCES, TilemapLayer, type TilemapData } from '../objects/tilemap';
import type { Scene } from '../scene';
import { liveScenes } from './hot';

type AnyMap = TilemapFile | TilemapData;

const isFile = (map: AnyMap): map is TilemapFile => 'layers' in map;

/** Same JSON, whatever the order of the keys. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a, b] as Record<string, unknown>[];
  const keys = new Set([...Object.keys(x!), ...Object.keys(y!)]);
  return [...keys].every((key) => same(x![key], y![key]));
}

/** Project path of the file each map was linked to by the tile editor. */
const linked = new WeakMap<object, string>();

/** Map objects spawned again since the scene was created: their ids are not those of `create()`. */
const remade = new WeakMap<LoadedMap, Set<number>>();

/** Shows a new version of the file of a map. `force`: map objects to spawn again in any case. */
function editMap(map: LoadedMap, next: TilemapFile, force: ReadonlySet<number> = new Set()): void {
  const { scene, file: was } = map;
  const data = tilemapLayers(next);
  if (data.size === 0)
    throw new Error('The map has no tile layer: add a layer with `"type": "tiles"`.');
  const before = new Map(was.layers.map((layer) => [layer.name, layer]));
  const tileLayers = next.layers.filter((layer) => layer.type === 'tiles');

  for (const [name, layer] of [...map.layers]) {
    if (data.has(name)) continue;
    layer.destroy();
    map.layerIds.delete(name);
  }
  for (const layer of tileLayers) {
    const shown = map.layers.get(layer.name);
    const old = before.get(layer.name);
    if (!shown || !old) {
      if (!shown) map.addLayer(layer, data.get(layer.name)!);
      continue;
    }
    if ((old.visible ?? true) !== (layer.visible ?? true)) shown.visible = layer.visible ?? true;
    if ((old.opacity ?? 1) !== (layer.opacity ?? 1)) shown.alpha = layer.opacity ?? 1;
    const moved = map.sceneLayer(old) !== map.sceneLayer(layer);
    if (moved) scene.layer(map.sceneLayer(layer)).addChildAt(shown, 0);
    // Which tiles are drawn among the objects depends on the scene layer.
    shown.edit(data.get(layer.name)!, moved);
  }
  // Same order as in the file, where they already are: under the objects that came after them.
  const ids = new Map(map.layerIds);
  map.layerIds.clear();
  const order = tileLayers.map((layer) => {
    map.layerIds.set(layer.name, ids.get(layer.name)!);
    return map.layers.get(layer.name)!;
  });
  for (const parent of new Set(order.map((layer) => layer.parent!))) {
    const group = order.filter((layer) => layer.parent === parent);
    const start = Math.min(...group.map((layer) => parent.getChildIndex(layer)));
    group.forEach((layer, i) => parent.addChildAt(layer, start + i));
  }

  map.file = next;
  const old = new Map(map.objects.map((object) => [object.id, object]));
  const newTilesets = !same(was.tilesets, next.tilesets);
  const placed = map.read(next);
  const kept = new Map<MapObject, MapObject>();
  for (const [object, layer] of placed) {
    const previous = old.get(object.id);
    const from = previous && before.get(previous.layer);
    if (
      previous &&
      same(previous, object) &&
      (from?.visible ?? true) === (layer.visible ?? true) &&
      (from?.opacity ?? 1) === (layer.opacity ?? 1) &&
      !(newTilesets && object.source.tile) &&
      !force.has(object.id)
    )
      kept.set(object, previous);
  }
  const stay = new Set([...kept.values()].map((object) => object.id));
  for (const [id, { ids }] of [...map.made]) {
    if (stay.has(id)) continue;
    for (const made of ids) scene.byId(made)?.destroy();
    map.made.delete(id);
  }
  map.objects.splice(0, Infinity, ...placed.map(([object]) => kept.get(object) ?? object));
  const again = remade.get(map) ?? new Set<number>();
  remade.set(map, again);
  for (const [object, layer] of placed) {
    if (kept.has(object)) continue;
    map.make(object, layer);
    again.add(object.id);
  }
}

/** Tile layers of a scene that were spawned on their own, not by `loadTilemap`. */
function loneLayers(scene: Scene<never>): TilemapLayer[] {
  const owned = new Set((LOADED_MAPS.get(scene) ?? []).flatMap((m) => [...m.layerIds.values()]));
  return scene.objects.filter(
    (o): o is TilemapLayer => o instanceof TilemapLayer && o.alive && !owned.has(o.id),
  );
}

/**
 * Makes the `create()` of the new version of a scene load its maps as the old one did.
 * @internal
 */
export function replayMaps(scene: Scene<never>, old: Scene<never>): void {
  MAP_REPLAY.set(
    scene,
    (LOADED_MAPS.get(old) ?? []).map((map) => map.first),
  );
}

/**
 * Called between the `create()` of the new version of a scene and the restore of the old one's
 * snapshot. The function it returns, called after the restore, applies what changed in the files.
 * @internal
 */
export function adoptMaps(scene: Scene<never>, old: Scene<never>): () => void {
  MAP_REPLAY.delete(scene);
  const given = new Map(loneLayers(scene).map((layer) => [layer.id, MAP_SOURCES.get(layer)]));
  return () => {
    for (const before of loneLayers(old)) {
      const layer = scene.byId(before.id);
      const source = MAP_SOURCES.get(before);
      const next = given.get(before.id);
      if (!(layer instanceof TilemapLayer) || !source) continue;
      MAP_SOURCES.set(layer, source);
      const path = linked.get(before);
      if (path) linked.set(layer, path);
      // A map the game loaded later is not the one create() gives.
      if (next && !source.loaded && !same(source.map, next.map)) layer.edit(next.map);
    }
    const maps = LOADED_MAPS.get(scene) ?? [];
    (LOADED_MAPS.get(old) ?? []).forEach((before, i) => {
      const map = maps[i];
      if (!map) return;
      map.layerIds.clear();
      for (const [name, id] of before.layerIds) map.layerIds.set(name, id);
      map.made.clear();
      for (const [id, made] of before.made) map.made.set(id, made);
      map.objects.splice(0, Infinity, ...before.objects);
      map.file = before.file;
      for (const [name, layer] of map.layers) {
        const source = MAP_SOURCES.get(before.layers.get(name)!);
        if (source) MAP_SOURCES.set(layer, source);
      }
      const path = linked.get(before);
      if (path) linked.set(map, path);
      const again = new Set(remade.get(before));
      remade.set(map, new Set(again));
      // One the game has destroyed since stays so.
      for (const id of again) if (!before.spawned.has(id)) again.delete(id);
      if (again.size > 0 || !same(map.file, map.given)) editMap(map, map.given, again);
    });
  };
}

function checkMap(value: unknown, name: string): AnyMap {
  const map = value as Partial<TilemapFile & TilemapData> | undefined;
  if (
    !map ||
    typeof map !== 'object' ||
    typeof map.columns !== 'number' ||
    typeof map.rows !== 'number' ||
    !(Array.isArray(map.layers) ? Array.isArray(map.tilesets) : Array.isArray(map.tiles) && map.tileset) // prettier-ignore
  )
    throw new Error(
      `editor.tilemap: \`${name}\` is not the content of a .tilemap.json (columns, rows, and layers or tiles).`,
    );
  return map as AnyMap;
}

/**
 * Shows `map`, the unsaved content of a map file, wherever that file is on screen.
 * @internal
 */
export async function editTilemap(
  game: Game,
  file: unknown,
  saved: unknown,
  map: unknown,
): Promise<{ layers: number; maps: number }> {
  if (typeof file !== 'string' || !file)
    throw new Error('editor.tilemap: `file` must be the project path of the .tilemap.json.');
  const disk = checkMap(saved, 'saved');
  const next = checkMap(map, 'map');
  const scenes = liveScenes(game);
  const files = scenes
    .flatMap((scene) => LOADED_MAPS.get(scene) ?? [])
    .filter((m) => isFile(next) && (linked.get(m) === file || same(m.given, disk)));
  // Layers shown on their own: the old format, or one layer taken with `tilemapLayers(file)`.
  const names = isFile(disk) ? [...tilemapLayers(disk)] : undefined;
  const lone = scenes.flatMap(loneLayers).flatMap((layer) => {
    const source = MAP_SOURCES.get(layer)?.map;
    const known = linked.get(layer);
    const name = known?.startsWith(`${file}#`)
      ? known.slice(file.length + 1)
      : names
        ? names.find(([, data]) => same(data, source))?.[0]
        : same(source, disk)
          ? ''
          : undefined;
    if (name === undefined) return [];
    const data = isFile(next) ? tilemapLayers(next).get(name) : name ? undefined : next;
    return data ? [{ layer, name, data }] : [];
  });
  if (files.length === 0 && lone.length === 0) return { layers: 0, maps: 0 };

  const { assets } = game;
  for (const tileset of isFile(next) ? next.tilesets : [next.tileset, ...(next.tilesets ?? [])]) {
    const path = assets.find(tileset.image, {
      preferDirs: scenes.map((scene) => `scenes/${scene.name}`),
      extensions: IMAGE_EXTENSIONS,
    })[0]!;
    if (!assets.isLoaded(path)) await assets.load([path]);
  }
  let layers = lone.length;
  for (const target of files) {
    linked.set(target, file);
    editMap(target, next as TilemapFile);
    layers += target.layers.size;
  }
  for (const { layer, name, data } of lone) {
    linked.set(layer, `${file}#${name}`);
    layer.edit(data);
  }
  return { layers, maps: files.length + lone.length };
}
