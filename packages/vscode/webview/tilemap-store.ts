// What the parts of the tile map editor share: the map as edited, what is selected, and the one
// way to change the map. The page applies each edit to its own copy at once and sends it; the
// extension answers with the whole map only when the two no longer agree.
import type { TilemapEditorState } from '../src/editors/tilemap';
import type { MapSnap } from '../src/core/map-geometry';
import {
  applyMapEdit,
  collisionOf,
  isSingle,
  layersOf,
  tilesetsOf,
  type MapEdit,
  type MapFile,
  type MapLayer,
  type MapObject,
  type ObjectShape,
  type Terrain,
  type Tileset,
} from '../src/core/tilemap';
import type { Cell, HeightBrush, Stamp } from '../src/core/tilemap-tools';
import { h, icon, memory, role, send, toast, type IconName } from './common';
import { MapView } from './tilemap-view';
import type { View } from './scene-geometry';

export type Tool =
  'brush' | 'erase' | 'fill' | 'rectangle' | 'line' | 'pick' | 'height' | 'select' | 'place';

export const ui = memory({
  layer: 0,
  tool: 'brush' as Tool,
  stamp: { columns: 1, rows: 1, tiles: [1] } as Stamp,
  /** Name of the terrain the tools paint with, instead of the stamp. */
  terrain: '',
  tileset: 0,
  /** Tiles selected in the tileset, by their number in it. */
  tiles: [1] as number[],
  tab: 'tile' as 'tile' | 'terrain' | 'tileset',
  /** Clicks in the tileset set the terrain's sides instead of choosing tiles. */
  marking: false,
  outline: false,
  /** The ground brush: what it does, its side in cells, and its step in px (0: half a cell). */
  ground: 'raise' as HeightBrush['mode'],
  groundSize: 1,
  groundStep: 0,
  grid: true,
  solid: false,
  dim: false,
  play: false,
  snap: 'cell' as MapSnap,
  view: undefined as View | undefined,
  hidden: [] as string[],
  locked: [] as string[],
  /** Zoom of the tileset; 0 fits the panel. */
  sheetZoom: 0,
  objectType: '',
  objectShape: 'point' as ObjectShape,
});

export const store = {
  state: undefined as TilemapEditorState | undefined,
  map: undefined as MapFile | undefined,
  rev: '',
  selected: [] as number[],
  /** The cell the keyboard acts on. */
  cursor: { column: 0, row: 0 } as Cell,
  /** Objects shown while they are dragged. */
  moving: undefined as Map<number, MapObject> | undefined,
};

/** Draws the canvas again at the next frame; set by the page. */
export const page = {
  redraw: (): void => {},
  /** Builds the panels again. */
  panels: (): void => {},
};

const pictures = new Map<string, HTMLImageElement>();
export function picture(ref: string): HTMLImageElement | undefined {
  const url = store.state?.images[ref];
  if (!url) return undefined;
  let img = pictures.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    pictures.set(url, img);
    void img.decode().then(
      () => {
        if (store.map) map.show(store.map);
        page.redraw();
        page.panels();
      },
      () => undefined,
    );
  }
  return img;
}

export const map = new MapView(picture);

export const layers = (): MapLayer[] => (store.map ? layersOf(store.map) : []);
export const layer = (): MapLayer | undefined => layers()[ui.layer];
export const tilesets = (): Tileset[] => (store.map ? tilesetsOf(store.map) : []);
export const tileset = (): Tileset | undefined => tilesets()[ui.tileset];
export const firstTile = (index = ui.tileset): number => tilesets()[index]?.firstTile ?? 1;
export const single = (): boolean => !!store.map && isSingle(store.map);
export const hidden = (l: MapLayer): boolean => ui.hidden.includes(l.name);
export const locked = (l: MapLayer): boolean => ui.locked.includes(l.name);
export const terrain = (): { terrain: Terrain; first: number } | undefined => {
  if (!ui.terrain) return undefined;
  for (const [i, t] of tilesets().entries()) {
    const found = t.terrains?.find((x) => x.name === ui.terrain);
    if (found) return { terrain: found, first: firstTile(i) };
  }
  return undefined;
};
export const collision = (local: number) => {
  const set = tileset();
  return set
    ? collisionOf(
        set,
        local,
        layers().some((l) => l.type === 'tiles' && !!l.solid),
      )
    : 'none';
};

export const objectsHere = (): MapObject[] => {
  const l = layer();
  return l?.type === 'objects' ? l.objects : [];
};
export const objectById = (id: number): MapObject | undefined =>
  store.moving?.get(id) ?? objectsHere().find((o) => o.id === id);

/** Changes the map: here at once, and in the file. `false` when the map refuses it. */
export function edit(...edits: MapEdit[]): boolean {
  if (!store.map || edits.length === 0) return false;
  let next = store.map;
  try {
    next = edits.reduce(applyMapEdit, next);
  } catch (error) {
    toast((error as Error).message, true);
    page.redraw();
    return false;
  }
  send('edits', { edits, base: store.rev });
  const [epoch, n] = store.rev.split('.');
  store.rev = `${epoch}.${Number(n) + 1}`;
  store.map = next;
  map.show(next);
  settle();
  page.redraw();
  return true;
}

/** Changes the map and the panels that show it. */
export function change(...edits: MapEdit[]): boolean {
  const done = edit(...edits);
  page.panels();
  return done;
}

/** Keeps what is selected within the map. */
export function settle(): void {
  ui.layer = Math.max(0, Math.min(ui.layer, layers().length - 1));
  ui.tileset = Math.max(0, Math.min(ui.tileset, tilesets().length - 1));
  const here = new Set(objectsHere().map((o) => o.id));
  store.selected = store.selected.filter((id) => here.has(id));
  if (store.map) {
    store.cursor = {
      column: Math.min(store.cursor.column, store.map.columns - 1),
      row: Math.min(store.cursor.row, store.map.rows - 1),
    };
  }
  const objects = layer()?.type === 'objects';
  if (objects && ui.tool !== 'select' && ui.tool !== 'place') ui.tool = 'select';
  if (!objects && (ui.tool === 'select' || ui.tool === 'place')) ui.tool = 'brush';
}

export const nodes = (...items: (Node | null | false | undefined)[]): Node[] =>
  items.filter((n): n is Node => !!n);

/** A card's head: icon, title and actions. */
export const head = (name: IconName, text: string, ...actions: (Node | null | false)[]) =>
  h('div', { class: 'card-head' }, icon(name), h('h2', {}, text), ...nodes(...actions));

let paint: Record<'stage' | 'ground' | 'line' | 'text' | 'mark' | 'onMark' | 'dim', string>;
/** Roles of the stylesheet the canvases are painted with, read once. */
export function colors(): typeof paint {
  paint ??= {
    stage: role('scc'),
    ground: role('surface'),
    line: role('outline-v'),
    text: role('on-surface'),
    mark: role('primary'),
    onMark: role('on-primary'),
    dim: role('outline'),
  };
  return paint;
}

export const FONT = "'Google Sans Flex', system-ui, sans-serif";
export const SOLID = 'rgba(242, 184, 181, 0.55)';
export const ONE_WAY = 'rgba(246, 193, 119, 1)';
/** Colors offered for a terrain: data of the map, not of the editor. */
export const TERRAIN_COLORS = [
  '#6abe30',
  '#5b9bd5',
  '#d9a066',
  '#b0b0b0',
  '#d95763',
  '#8f6ad9',
  '#37946e',
  '#e6d94c',
];
export const terrainColor = (t: Terrain): string =>
  /^#[0-9a-f]{3,8}$/i.test(t.color ?? '') ? t.color! : TERRAIN_COLORS[0]!;
