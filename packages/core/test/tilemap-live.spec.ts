// Maps while the game is edited: a saved .tilemap.json (hot reload) and unsaved edits of the tile
// editor (editor.tilemap).
import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { editorMethods } from '../src/debug/editor';
import { hotReplaceScene } from '../src/debug/hot';
import type { Game } from '../src/game';
import { GameObject } from '../src/objects/game-object';
import { loadTilemap, type LoadedTilemap, type TilemapFile } from '../src/objects/map-file';
import { TilemapLayer, type TilemapData } from '../src/objects/tilemap';
import { TriggerZone } from '../src/objects/zones';
import { stamp } from '../src/registry';
import { Scene } from '../src/scene';
import { mapScene } from './map-helpers';

class Door extends GameObject {
  to = '';
}
class Bare extends Scene {}
class Hero extends GameObject {
  hp = 3;
}

/** A game that runs scenes by class, without a renderer. */
async function testGame() {
  const classes = new Map<string, typeof GameObject>();
  for (const type of [Door, Hero]) {
    stamp(type, type.name, `objects/${type.name.toLowerCase()}`);
    classes.set(type.name, type);
  }
  const loads: string[][] = [];
  const game = Object.assign(Object.create(mapScene().game) as Game, {
    world: new Container(),
    overlays: [] as { scene: Scene<never> }[],
    replaceScene: () => {},
    rememberClass: (type: typeof GameObject) => classes.set(type.objectName ?? type.name, type),
    objectClass: (name: string) => classes.get(name),
  });
  Object.assign(game.assets, {
    isLoaded: (path: string) => path !== 'later',
    load: (paths: string[]) => Promise.resolve(void loads.push(paths)),
  });
  const create = async (Type: new () => Scene<never>) => {
    const scene = new Type();
    scene.init(game, 'level');
    await scene.start(undefined);
    return scene;
  };
  return {
    game,
    loads,
    create,
    async start<S extends Scene<never>>(Type: new () => S) {
      const scene = (await create(Type)) as S;
      game.world.addChild(scene.stage);
      (game as { scene: unknown }).scene = scene;
      return scene;
    },
  };
}

const single = (tiles: number[]): TilemapData => ({
  columns: 4,
  rows: 1,
  tiles,
  tileset: { image: 'a', tileWidth: 16, tileHeight: 16, solid: [2] },
});
const file = (change: Partial<TilemapFile> = {}, objects: unknown[] = []): TilemapFile => ({
  columns: 4,
  rows: 1,
  cellWidth: 16,
  cellHeight: 16,
  tilesets: [{ image: 'a', tileWidth: 16, tileHeight: 16 }],
  layers: [
    { type: 'tiles', name: 'ground', tiles: [1, 1, 1, 1] },
    { type: 'objects', name: 'things', objects: objects as never },
  ],
  ...change,
});
const row = (layer: TilemapLayer) => [0, 1, 2, 3].map((c) => layer.getTile(c, 0));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe('saving a .tilemap.json', () => {
  it('shows the new tiles, and keeps those the game changed', async () => {
    const { game, start } = await testGame();
    const level = (map: TilemapData) =>
      class Level extends Scene {
        ground!: TilemapLayer;
        override create() {
          this.ground = this.spawn(TilemapLayer, { map });
        }
      };
    const scene = await start(level(single([1, 1, 1, 1])));
    scene.ground.setTile(3, 0, 0);
    await hotReplaceScene(game, 'level', level(single([1, 2, 1, 1])));
    const next = game.scene as unknown as typeof scene;
    expect(next).not.toBe(scene);
    expect(row(next.ground)).toEqual([1, 2, 1, 0]);
    expect(next.ground.isSolid(1, 0)).toBe(true);
  });

  it('keeps a map the game loaded in the layer since', async () => {
    const { game, start } = await testGame();
    const level = (map: TilemapData) =>
      class Level extends Scene {
        ground = undefined as unknown as TilemapLayer;
        override create() {
          this.ground = this.spawn(TilemapLayer, { map });
        }
      };
    const scene = await start(level(single([1, 1, 1, 1])));
    scene.ground.load(single([2, 2, 2, 2]));
    await hotReplaceScene(game, 'level', level(single([1, 2, 1, 1])));
    expect(row((game.scene as unknown as typeof scene).ground)).toEqual([2, 2, 2, 2]);
  });

  it('lets snapshots, saves and rollback keep the tiles the game changed', async () => {
    const { start } = await testGame();
    const scene = await start(Bare);
    const layer = scene.spawn(TilemapLayer, { map: single([1, 1, 1, 1]) });
    layer.setTile(0, 0, 2);
    const snapshot = scene.snapshot();
    layer.setTile(0, 0, 1);
    layer.setTile(1, 0, 0);
    scene.restore(snapshot);
    expect(row(layer)).toEqual([2, 1, 1, 1]);
    layer.destroy();
    scene.restore(copy({ ...snapshot, memory: undefined }));
    expect(row(scene.byId(layer.id) as TilemapLayer)).toEqual([2, 1, 1, 1]);
  });

  it('moves, adds and removes objects of the file; the others and the hero stay', async () => {
    const { game, start } = await testGame();
    const level = (map: TilemapFile) =>
      class Level extends Scene {
        map!: LoadedTilemap;
        hero!: Hero;
        override create() {
          this.map = loadTilemap(this, map, {
            on: {
              Zone: (o) =>
                this.spawn(TriggerZone, { ...o.placement, onEnter: () => this.said(o.name) }),
            },
          });
          this.hero = this.spawn(Hero, { x: 8, y: 8 });
        }
        log: string[] = [];
        said(text: string) {
          this.log.push(text);
        }
      };
    const things = [
      { id: 1, type: 'Door', x: 0, y: 0, properties: { to: 'inn' } },
      { id: 2, type: 'Zone', name: 'a', x: 0, y: 0 },
      { id: 3, type: 'Zone', name: 'b', x: 0, y: 0 },
      { id: 4, type: 'Door', name: 'gone', x: 0, y: 0 },
    ];
    const scene = await start(level(file({}, things)));
    scene.hero.hp = 1;
    const zoneB = scene.map.spawned.get(3)!.id;
    const edited = [
      { id: 9, type: 'Door', name: 'new', x: 30, y: 4, properties: { to: 'well' } },
      { ...things[0]!, x: 20 },
      things[1],
      things[2],
    ];
    const next = file({}, edited);
    next.layers.unshift({ type: 'tiles', name: 'below', tiles: [1, 0, 0, 0] });
    await hotReplaceScene(game, 'level', level(next));
    let now = game.scene as unknown as typeof scene;
    const check = () => {
      expect(now.hero).toBeInstanceOf(Hero);
      expect([now.hero.hp, now.hero.x]).toEqual([1, 8]);
      expect([...now.map.layers.keys()]).toEqual(['below', 'ground']);
      expect(now.findAll('Door').map((d) => [d.x, (d as Door).to])).toEqual(
        expect.arrayContaining([
          [20, 'inn'],
          [30, 'well'],
        ]),
      );
      expect(now.findAll('Door')).toHaveLength(2);
      expect(now.find('gone')).toBeUndefined();
      expect(now.map.find('new')).toMatchObject({ x: 30 });
      // Each zone still has its own callback.
      now.log = [];
      (now.map.spawned.get(3) as TriggerZone).onEnter!(now.hero);
      (now.map.spawned.get(2) as TriggerZone).onEnter!(now.hero);
      expect(now.log).toEqual(['b', 'a']);
    };
    check();
    expect(now.map.spawned.get(3)!.id).toBe(zoneB);
    // Saved again without a change (a code edit): the same.
    await hotReplaceScene(game, 'level', level(copy(next)));
    now = game.scene as unknown as typeof scene;
    check();
  });
});

describe('editor.tilemap', () => {
  const PATH = 'scenes/level/level.tilemap.json';
  const edit = (game: Game, saved: unknown, map: unknown, path: unknown = PATH) =>
    editorMethods(game)['editor.tilemap']!({ file: path, saved: copy(saved), map });

  it('changes the edited cells only, each chunk once, and follows the file between calls', async () => {
    const { game, start } = await testGame();
    const disk = { ...single(Array<number>(40 * 20).fill(1)), columns: 40, rows: 20 };
    const scene = await start(Bare);
    const layer = scene.spawn(TilemapLayer, { map: copy(disk) });
    layer.setTile(5, 5, 2);
    scene.draw(1);
    const built: string[] = [];
    const inner = layer as unknown as { buildChunk(x: number, y: number): void };
    const build = inner.buildChunk.bind(layer);
    inner.buildChunk = (x, y) => {
      built.push(`${x},${y}`);
      build(x, y);
    };
    const map = copy(disk);
    for (const i of [0, 1, 2, 17, 40 * 19]) map.tiles[i] = 0;
    expect(await edit(game, disk, map)).toEqual({ layers: 1, maps: 1 });
    expect(built).toEqual([]);
    scene.draw(1);
    expect(built.sort()).toEqual(['0,0', '0,1', '1,0']);
    expect([layer.getTile(1, 0), layer.getTile(5, 5), layer.getTile(0, 19)]).toEqual([0, 2, 0]);
    // The unsaved content is compared with nothing on disk any more: the path links them.
    built.length = 0;
    const later = copy(map);
    later.tiles[0] = 1;
    expect(await edit(game, map, later)).toEqual({ layers: 1, maps: 1 });
    scene.draw(1);
    expect(built).toEqual(['0,0']);
    // Another size: the layer starts over.
    expect(await edit(game, disk, single([2, 2, 2, 2]))).toEqual({ layers: 1, maps: 1 });
    expect([layer.columns, layer.getTile(3, 0)]).toEqual([4, 2]);
  });

  it('finds maps in overlays and hosted scenes', async () => {
    const { game, start, create } = await testGame();
    const disk = file();
    class Level extends Scene {
      map = undefined as unknown as LoadedTilemap;
      override create() {
        this.map = loadTilemap(this, copy(disk));
      }
    }
    const scene = await start(Level);
    const overlay = (await create(Level)) as Level;
    (game.overlays as unknown[]).push({ scene: overlay });
    const hosted = (await create(Level)) as Level;
    (scene.hosted as unknown[]).push(hosted);
    const map = copy(disk);
    map.layers[0]!.tiles = [1, 1, 1, 2];
    expect(await edit(game, disk, map)).toEqual({ layers: 3, maps: 3 });
    for (const { map } of [scene, overlay, hosted]) expect(row(map.ground)).toEqual([1, 1, 1, 2]);
  });

  it('follows the layers: visibility, opacity, offset, scene layer, new and removed ones', async () => {
    const { game, start } = await testGame();
    const disk = file({
      layers: ['a', 'b', 'c'].map((name) => ({ type: 'tiles', name, tiles: [1, 1, 1, 1] })),
    });
    class Level extends Scene {
      static override layers = ['main', 'top'];
      map = undefined as unknown as LoadedTilemap;
      hero = undefined as unknown as Hero;
      override create() {
        this.map = loadTilemap(this, copy(disk));
        this.hero = this.spawn(Hero);
      }
    }
    const scene = await start(Level);
    const { map, hero } = scene;
    map.layers.get('a')!.setTile(0, 0, 0);
    const [a, b, c] = copy(disk).layers;
    const next = file({
      layers: [
        { ...c!, visible: false, opacity: 0.5 },
        { type: 'tiles', name: 'new', tiles: [2, 0, 0, 0] },
        { ...a!, offsetY: 4, layer: 'top' },
      ],
    });
    const gone = map.layers.get(b!.name)!;
    expect(await edit(game, disk, next)).toEqual({ layers: 3, maps: 1 });
    expect(gone.alive).toBe(false);
    expect([...map.layers.keys()]).toEqual(['c', 'new', 'a']);
    const layer = (name: string) => map.layers.get(name)!;
    expect([layer('c').visible, layer('c').alpha]).toEqual([false, 0.5]);
    expect(row(layer('a'))).toEqual([0, 1, 1, 1]);
    expect(layer('a').parent).toBe(scene.layer('top'));
    // New layers go under the objects that were above the map.
    expect(scene.layer('main').children).toEqual([layer('c'), layer('new'), hero]);
    expect(map.ground).toBe(layer('c'));
  });

  it('spawns changed objects again and leaves the rest', async () => {
    const { game, start } = await testGame();
    const things = [
      { id: 1, type: 'Door', x: 0, y: 0, properties: { to: 'inn' } },
      { id: 2, type: 'Extra', x: 0, y: 0 },
      { id: 3, type: 'Door', x: 4, y: 4 },
    ];
    const disk = file({}, things);
    class Level extends Scene {
      map = undefined as unknown as LoadedTilemap;
      override create() {
        this.map = loadTilemap(this, copy(disk), {
          // Returns nothing: what it made is found all the same.
          on: { Extra: ({ placement }) => void this.spawn(Hero, placement) },
        });
      }
    }
    const scene = await start(Level);
    const door = scene.map.spawned.get(3)!;
    const next = copy(disk);
    next.layers[1]!.objects![0]!.properties = { to: 'cave' };
    next.layers[1]!.objects![1]!.x = 12;
    expect(await edit(game, disk, next)).toEqual({ layers: 1, maps: 1 });
    expect((scene.map.spawned.get(1) as Door).to).toBe('cave');
    expect(scene.map.spawned.get(3)).toBe(door);
    expect(scene.findAll('Hero').map((o) => o.x)).toEqual([12]);
    expect(scene.map.objects.map((o) => o.id)).toEqual([1, 2, 3]);
  });

  it('loads the image of a new tileset first, and keeps edits in order', async () => {
    const { game, start, loads } = await testGame();
    const disk = file();
    const scene = await start(Bare);
    const map = loadTilemap(scene, copy(disk));
    const first = copy(disk);
    first.tilesets.push({ image: 'later', tileWidth: 16, tileHeight: 16, firstTile: 10 });
    const second = copy(first);
    second.layers[0]!.tiles = [10, 1, 1, 1];
    const methods = editorMethods(game);
    const call = (map: TilemapFile) => methods['editor.tilemap']!({ file: PATH, saved: disk, map });
    await Promise.all([call(first), call(second)]);
    expect(loads[0]).toEqual(['later']);
    expect(row(map.ground)).toEqual([10, 1, 1, 1]);
  });

  it('answers zero when no running scene has the map, and refuses what is not one', async () => {
    const { game, start } = await testGame();
    const scene = await start(Bare);
    scene.spawn(TilemapLayer, { map: single([1, 1, 1, 1]) });
    const other = single([2, 1, 1, 1]);
    expect(await edit(game, other, other)).toEqual({ layers: 0, maps: 0 });
    const shown = single([1, 1, 1, 1]);
    await expect(edit(game, shown, single([1, 1]))).rejects.toThrow(/2 tiles/);
    await expect(edit(game, other, other, 3)).rejects.toThrow(/`file`/);
    await expect(edit(game, {}, other)).rejects.toThrow(/`saved` is not the content/);
    await expect(edit(game, other, { columns: 1, rows: 1 })).rejects.toThrow(/`map` is not/);
  });
});
