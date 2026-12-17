// Tilemaps in every projection: cells, heights, picking, solid tiles, paths, several tilesets.
import { describe, expect, it } from 'vitest';
import { DepthTile } from '../src/depth';
import { GameObject } from '../src/objects/game-object';
import type { Projection } from '../src/objects/tile-grid';
import { TilemapLayer, readTile, writeTile, type TilemapData } from '../src/objects/tilemap';
import { Scene } from '../src/scene';
import { mapScene } from './map-helpers';

class Walker extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 6 };
}

const map = (data: Partial<TilemapData> = {}): TilemapData => ({
  columns: 5,
  rows: 5,
  tiles: Array.from({ length: 25 }, () => 1),
  tileset: { image: 'iso', tileWidth: 64, tileHeight: 32, solid: [2] },
  projection: 'isometric',
  ...data,
});
/** 25 cells with `value` at the given cells. */
const at = (cells: [number, number][], value: number, rest = 0) =>
  Array.from({ length: 25 }, (_, i) => (cells.some(([c, r]) => r * 5 + c === i) ? value : rest));

describe('isometric TilemapLayer', () => {
  it('converts between cells, the scene and the screen', () => {
    const scene = mapScene();
    const layer = scene.spawn(TilemapLayer, {
      x: 100,
      y: 50,
      map: map({ heights: at([[2, 1]], 48) }),
    });
    expect(layer.cellToScene(0, 0)).toEqual({ x: 260, y: 66, elevation: 0 });
    expect(layer.cellToScene(2, 1)).toEqual({ x: 292, y: 114, elevation: 48 });
    expect(layer.cellAt(292, 114)).toEqual({ column: 2, row: 1 });
    expect(layer.elevationAt(292, 114)).toBe(48);
    expect(layer.elevationAt(0, 0)).toBe(0);
    expect(layer.area).toEqual({ x: 100, y: 2, width: 320, height: 208 });
    scene.camera.zoom = 2;
    scene.camera.centerOn(292, 100);
    expect(layer.cellToScreen(2, 1)).toEqual({ x: 320, y: 112 });
    expect(layer.screenToCell({ x: 320, y: 112 })).toEqual({ column: 2, row: 1 });
  });

  it.each(['orthogonal', 'isometric', 'staggered'] satisfies Projection[])(
    'picks the cell that is seen, heights included: %s',
    (projection) => {
      const scene = mapScene();
      const layer = scene.spawn(TilemapLayer, {
        map: map({ projection, heights: at([[2, 2]], 40) }),
      });
      const raised = layer.cellToScene(2, 2);
      // Its top, its front side, and the ground in front of it.
      expect(layer.pickCell(raised.x, raised.y - 40)).toEqual({ column: 2, row: 2 });
      expect(layer.pickCell(raised.x, raised.y - 4)).toEqual({ column: 2, row: 2 });
      const front = layer.grid.step({ column: 2, row: 2 }, 0, 1);
      const below = layer.cellToScene(front.column, front.row);
      expect(layer.pickCell(below.x, below.y)).toEqual(front);
      // The cell behind is hidden by it: the ground there belongs to the raised cell.
      expect(layer.cellAt(raised.x, raised.y - 32)).not.toEqual({ column: 2, row: 2 });
      expect(layer.pickCell(raised.x, raised.y - 32)).toEqual({ column: 2, row: 2 });
      expect(layer.pickCell(-500, -500)).toBeUndefined();
    },
  );

  it('picks every cell of a flat map at its center', () => {
    const scene = mapScene();
    const layer = scene.spawn(TilemapLayer, { map: map() });
    for (let row = 0; row < 5; row++)
      for (let column = 0; column < 5; column++) {
        const { x, y } = layer.cellToScene(column, row);
        expect(layer.pickCell(x, y)).toEqual({ column, row });
      }
  });

  it('blocks with the diamond of a solid tile, not its rectangle', () => {
    const scene = mapScene();
    const layer = scene.spawn(TilemapLayer, { map: map({ tiles: at([[2, 2]], 2, 1) }) });
    const wall = layer.cellToScene(2, 2);
    // In the corner of the wall's rectangle, outside the diamond.
    const walker = scene.spawn(Walker, { x: wall.x - 27, y: wall.y - 13 });
    expect(scene.collisions.blockedAt(walker, 0, 0)).toBe(false);
    expect(scene.collisions.blockedAt(walker, 27, 13)).toBe(true);
    // From above, straight down into the top corner.
    walker.teleport(wall.x, wall.y - 60);
    expect(walker.move(0, 100).blockedY).toBe(true);
    expect(walker.y).toBeLessThan(wall.y - 16);
    expect(walker.y).toBeGreaterThan(wall.y - 30);
    const hit = scene.raycast(
      { x: wall.x, y: wall.y - 100 },
      { x: wall.x, y: wall.y },
      () => false,
    );
    expect(hit?.point.y).toBeCloseTo(wall.y - 16, 5);
  });

  it('slides along the edge of a wall with `slide`', () => {
    const scene = mapScene();
    const layer = scene.spawn(TilemapLayer, { map: map({ tiles: at([[2, 2]], 2, 1) }) });
    const wall = layer.cellToScene(2, 2);
    const walk = (slide: number) => {
      const walker = scene.spawn(Walker, { x: wall.x - 40, y: wall.y - 8 });
      for (let i = 0; i < 40; i++) walker.move(2, 0, 0, slide);
      const end = { x: walker.x - wall.x, y: walker.y - wall.y };
      walker.destroy();
      return end;
    };
    expect(walk(0).x).toBeLessThan(0);
    expect(walk(1).x).toBe(40);
    expect(walk(1).y).toBeLessThan(-8);
  });

  it('finds paths around walls and cliffs', () => {
    const scene = mapScene();
    const wall: [number, number][] = [
      [2, 0],
      [2, 1],
      [2, 2],
    ];
    const layer = scene.spawn(TilemapLayer, { map: map({ tiles: at(wall, 2, 1) }) });
    const start = { column: 0, row: 0 };
    const goal = { column: 4, row: 0 };
    expect(layer.findPath(start, goal)).toHaveLength(10);
    expect(layer.findPath(start, goal, { blocked: (_, r) => r > 2 })).toBeUndefined();
    // A step of 16 px is half a cell: stairs. 40 px is a cliff.
    for (let row = 0; row < 5; row++) layer.setHeight(3, row, row === 4 ? 16 : 40);
    for (let row = 0; row < 5; row++) layer.setHeight(4, row, 16);
    expect(layer.findPath(start, goal)).toHaveLength(12);
    expect(layer.findPath(start, goal, { maxStep: 8 })).toBeUndefined();
    expect(layer.getHeight(3, 0)).toBe(40);
  });
});

describe('maps with several tilesets', () => {
  const two = (): TilemapData =>
    map({
      projection: 'orthogonal',
      cellWidth: 16,
      cellHeight: 16,
      tiles: at([[1, 0]], 12, 0).map((t, i) => (i === 0 ? writeTile(3, { x: true }) : t)),
      tileset: {
        image: 'a',
        tileWidth: 16,
        tileHeight: 16,
        solid: [3],
        shapes: {
          3: [
            [0, 16],
            [16, 0],
            [16, 16],
          ],
        },
      },
      tilesets: [
        {
          image: 'b',
          firstTile: 11,
          tileWidth: 16,
          tileHeight: 48,
          solid: [2],
          heights: { 2: 8 },
          properties: { 2: { kind: 'crate' } },
        },
      ],
    });

  it('reads tiles, flips, heights and properties in the tileset they come from', () => {
    const scene = mapScene();
    const layer = scene.spawn(TilemapLayer, { map: two() });
    expect([layer.cellWidth, layer.cellHeight, layer.tileHeight]).toEqual([16, 16, 16]);
    expect(layer.getTile(0, 0)).toBe(3);
    expect(layer.getFlip(0, 0)).toEqual({ x: true, y: false, diagonal: false });
    expect(layer.getTileProperties(1, 0)).toEqual({ kind: 'crate' });
    expect(layer.getTileProperties(2, 0)).toEqual({});
    expect(layer.getHeight(1, 0)).toBe(8);
    expect([layer.isSolid(0, 0), layer.isSolid(1, 0), layer.isSolid(2, 0)]).toEqual([
      true,
      true,
      false,
    ]);
    const shapes = layer.solidShapes({ x: 0, y: 0, width: 32, height: 10 });
    expect(shapes).toHaveLength(2);
    // The slope is mirrored with its tile.
    expect(shapes[0]!.shape).toMatchObject({
      points: [
        { x: 16, y: 16 },
        { x: 0, y: 0 },
        { x: 0, y: 16 },
      ],
    });
    expect(shapes[1]!.shape).toEqual({ kind: 'box', rect: { x: 16, y: 0, width: 16, height: 16 } });
    layer.setTile(2, 0, 12, { y: true });
    expect(layer.getTile(2, 0)).toBe(12);
    expect(layer.getFlip(2, 0).y).toBe(true);
  });

  it('writes and reads flips', () => {
    for (const flip of [
      { x: true, y: false, diagonal: false },
      { x: true, y: true, diagonal: true },
      { x: false, y: false, diagonal: false },
    ])
      expect(readTile(writeTile(77, flip))).toEqual({ tile: 77, flip });
    expect(writeTile(0, { x: true })).toBe(0);
  });

  it('explains wrong maps', () => {
    const scene = mapScene();
    const spawn = (data: unknown) => () => scene.spawn(TilemapLayer, { map: data as TilemapData });
    expect(spawn({ ...map(), heights: [1] })).toThrow(/1 heights; it needs one for each of its 25/);
    expect(spawn({ ...map(), heights: at([[0, 0]], -4) })).toThrow(/use 0 or more/);
    expect(spawn({ layers: [] })).toThrow(/loadTilemap/);
  });
});

describe('tiles among the objects of a sorted layer', () => {
  class Iso extends Scene {
    static override layers = ['ground', 'actors'];
    static override layerSort = { actors: 'iso' as const };
  }
  const walls = (data: Partial<TilemapData> = {}) =>
    map({
      tiles: at([[2, 2]], 2, 0),
      cellWidth: 64,
      cellHeight: 32,
      tileset: { image: 'wall', tileWidth: 64, tileHeight: 96 },
      ...data,
    });
  const order = (scene: Scene<never>) =>
    scene
      .layer('actors')
      .children.map((c) => (c instanceof DepthTile ? `tile ${c.order}` : (c as GameObject).label));

  it('draws a character behind a wall, then in front of it', () => {
    const scene = mapScene(Iso as new () => Scene<never>);
    const layer = scene.spawn(TilemapLayer, { map: walls(), layer: 'actors' });
    const hero = scene.spawn(Walker, { ...layer.cellToScene(2, 1), layer: 'actors' });
    scene.draw(1);
    expect(order(scene)).toEqual(['TilemapLayer', 'Walker', 'tile 12']);
    Object.assign(hero, layer.cellToScene(2, 3));
    scene.draw(1);
    expect(order(scene)).toEqual(['TilemapLayer', 'tile 12', 'Walker']);
    // On the same cell: standing on the tile.
    Object.assign(hero, layer.cellToScene(2, 2));
    scene.draw(1);
    expect(order(scene)).toEqual(['TilemapLayer', 'tile 12', 'Walker']);
  });

  it('follows the map, changes with it and goes away with it', () => {
    const scene = mapScene(Iso as new () => Scene<never>);
    const layer = scene.spawn(TilemapLayer, { map: walls(), layer: 'actors' });
    const tile = () =>
      scene.layer('actors').children.find((c): c is DepthTile => c instanceof DepthTile)!;
    scene.draw(1);
    const { x, y, depth } = tile();
    expect(y + 96).toBe(layer.cellToScene(2, 2).y + 16);
    layer.teleport(30, 20);
    scene.draw(1);
    expect([tile().x, tile().y, tile().depth]).toEqual([x + 30, y + 20, depth + 20]);
    layer.setHeight(2, 2, 10);
    scene.draw(1);
    expect(tile().y).toBe(y + 10);
    expect(tile().lift).toBe(10);
    const before = scene.snapshot();
    layer.setTile(2, 2, 0);
    scene.draw(1);
    expect(tile()).toBeUndefined();
    scene.restore(before);
    scene.draw(1);
    expect(tile()).toBeDefined();
    layer.destroy();
    expect(scene.layer('actors').children).toHaveLength(0);
  });

  it('sorts every tile or none with `sort`, and none in other layers', () => {
    const count = (layer: string, sort?: boolean) => {
      const scene = mapScene(Iso as new () => Scene<never>);
      scene.spawn(TilemapLayer, { map: { ...map(), sort }, layer });
      scene.draw(1);
      return scene.layer(layer).children.filter((c) => c instanceof DepthTile).length;
    };
    expect(count('actors')).toBe(0);
    expect(count('actors', true)).toBe(25);
    expect(count('ground', true)).toBe(0);
  });
});
