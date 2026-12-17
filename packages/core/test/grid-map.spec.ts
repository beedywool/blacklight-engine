// gridMovement on rectangular cells and on tilemaps of every projection.
import { describe, expect, it } from 'vitest';
import { GridMovement, behaviors, type GridOptions } from '../src/behaviors/index';
import { GameObject } from '../src/objects/game-object';
import { TilemapLayer, type TilemapData } from '../src/objects/tilemap';
import type { Scene } from '../src/scene';
import { hold, mapScene, release } from './map-helpers';

function walker(options: GridOptions) {
  class Walker extends GameObject {
    static override behaviors = [behaviors.gridMovement(options)];
    // Taller than a cell, like a character: it must not be stopped by the cells behind it.
    static override hitbox = { type: 'box' as const, x: -20, y: -60, width: 40, height: 60 };
  }
  return Walker;
}
const map = (data: Partial<TilemapData> = {}): TilemapData => ({
  columns: 5,
  rows: 5,
  tiles: Array.from({ length: 25 }, () => 1),
  tileset: { image: 'iso', tileWidth: 64, tileHeight: 32, solid: [2] },
  projection: 'isometric',
  ...data,
});
const on = (scene: Scene<never>, data?: Partial<TilemapData>, options: GridOptions = {}) => {
  const layer = scene.spawn(TilemapLayer, { map: map(data) });
  const hero = scene.spawn(walker({ map: true, speed: 6, ...options }), layer.cellToScene(1, 1));
  return { layer, hero, grid: hero.behavior(GridMovement)! };
};

describe('gridMovement', () => {
  it('walks on rectangular cells', () => {
    const scene = mapScene();
    const size = { width: 48, height: 24 };
    const hero = scene.spawn(walker({ cellSize: size, speed: 6 }), { x: 24, y: 12 });
    const grid = hero.behavior(GridMovement)!;
    expect(grid.moveTo(2, 3)).toBe(true);
    scene.tick(60);
    expect([hero.x, hero.y]).toEqual([120, 84]);
    expect(grid.cell).toEqual({ column: 2, row: 3 });
    grid.place(0, 0);
    expect([hero.x, hero.y, grid.moving]).toEqual([24, 12, false]);
  });

  it('walks along the axes of an isometric map, one cell in 1/speed seconds', () => {
    const scene = mapScene();
    const { layer, hero, grid } = on(scene);
    const directions = [
      ['ArrowRight', 2, 1, 'downright'],
      ['ArrowDown', 2, 2, 'downleft'],
      ['ArrowLeft', 1, 2, 'upleft'],
      ['ArrowUp', 1, 1, 'upright'],
    ] as const;
    for (const [key, column, row, facing] of directions) {
      hold(scene, key);
      scene.tick(1);
      release(scene, key);
      expect(grid.facing).toBe(facing);
      scene.tick(8);
      expect(grid.moving).toBe(true);
      scene.tick(1);
      expect(grid.moving).toBe(false);
      const { x, y } = layer.cellToScene(column, row);
      expect([hero.x, hero.y]).toEqual([x, y]);
    }
  });

  it('stops at the edges, solid tiles of any layer and cliffs, still turning to them', () => {
    const scene = mapScene();
    const heights = Array.from({ length: 25 }, (_, i) => (i === 11 ? 40 : 0)); // cell 1, 2
    const { layer, hero, grid } = on(scene, { heights });
    const walls = map().tiles.map((_, i) => (i === 7 ? 2 : 0)); // cell 2, 1
    scene.spawn(TilemapLayer, { map: map({ tiles: walls }) });
    const before = [hero.x, hero.y];
    hold(scene, 'ArrowRight');
    scene.tick(5);
    expect(grid.facing).toBe('downright');
    release(scene, 'ArrowRight');
    hold(scene, 'ArrowDown');
    scene.tick(5);
    release(scene, 'ArrowDown');
    expect([hero.x, hero.y]).toEqual(before);
    expect(grid.isBlocked(2, 1)).toBe(true);
    expect(grid.isBlocked(-1, 0)).toBe(true);
    expect(grid.moveTo(3, 1)).toBe(true);
    expect(grid.path.some((c) => c.column === 2 && c.row === 1)).toBe(false);
    expect(grid.path.some((c) => c.column === 1 && c.row === 2)).toBe(false);
    scene.tick(90);
    expect(grid.cell).toEqual({ column: 3, row: 1 });
    expect(hero).toMatchObject(layer.cellToScene(3, 1));
  });

  it('climbs steps, raising the object on the way', () => {
    const scene = mapScene();
    const heights = Array.from({ length: 25 }, (_, i) => (i === 7 ? 16 : 0));
    const { hero, grid } = on(scene, { heights });
    grid.moveTo(2, 1);
    scene.tick(5);
    expect(hero.elevation).toBeCloseTo(8, 5);
    scene.tick(6);
    expect(hero.elevation).toBe(16);
    grid.place(1, 1);
    expect(hero.elevation).toBe(0);
  });

  it('does not enter a cell taken by a solid object, or the one it walks to', () => {
    const scene = mapScene();
    const { layer, grid } = on(scene);
    class Guard extends GameObject {
      static override behaviors = [behaviors.gridMovement({ map: true, controlled: false, speed: 1 })]; // prettier-ignore
      static override hitbox = { type: 'box' as const, x: -8, y: -4, width: 16, height: 8 };
      static override collision = { solid: true };
    }
    const guard = scene.spawn(Guard, layer.cellToScene(3, 1));
    expect(grid.isBlocked(3, 1)).toBe(true);
    expect(grid.isBlocked(2, 1)).toBe(false);
    guard.behavior(GridMovement)!.moveTo(2, 1);
    scene.tick(2);
    expect(grid.isBlocked(2, 1)).toBe(true);
  });

  it('follows staggered maps', () => {
    const scene = mapScene();
    const { hero, grid, layer } = on(scene, { projection: 'staggered' });
    expect(grid.moveTo(4, 4)).toBe(true);
    const cells = [{ column: 1, row: 1 }, ...grid.path];
    cells.reduce((a, b) => {
      expect(layer.grid.distance(a, b)).toBe(1);
      return b;
    });
    scene.tick(120);
    expect(hero).toMatchObject(layer.cellToScene(4, 4));
  });

  it('replays the same walk after a rollback', () => {
    const scene = mapScene();
    const heights = Array.from({ length: 25 }, (_, i) => (i % 5) * 8);
    const { hero, grid } = on(scene, { heights });
    grid.moveTo(4, 3);
    scene.tick(4);
    const before = scene.snapshot();
    scene.tick(17);
    const reference = JSON.stringify({ ...scene.snapshot(), memory: undefined });
    scene.restore(JSON.parse(JSON.stringify({ ...before, memory: undefined })));
    scene.tick(17);
    expect(JSON.stringify({ ...scene.snapshot(), memory: undefined })).toBe(reference);
    expect(hero.elevation).toBeGreaterThan(8);
  });

  it('says what is missing', () => {
    const scene = mapScene();
    const bad = scene.spawn(walker({}));
    expect(() => bad.behavior(GridMovement)!.cell).toThrow(/cellSize: 32.*map: true/);
    const lost = scene.spawn(walker({ map: 'cave' }));
    expect(() => lost.behavior(GridMovement)!.cell).toThrow(/'cave'/);
  });
});
