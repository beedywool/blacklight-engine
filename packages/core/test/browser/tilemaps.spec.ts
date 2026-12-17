// What maps look like: flipped tiles in the three ways a tile is drawn (chunks, tiles sorted among
// objects, tile objects), several tilesets, tiles taller than their cell.
import { Rectangle } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { Scene } from '../../src/scene';
import { MapTile, loadTilemap, type TilemapFile } from '../../src/objects/map-file';
import { TilemapLayer, writeTile } from '../../src/objects/tilemap';
import { png, scenes, startGame } from './helpers';

const RED = [255, 0, 0];
const GREEN = [0, 255, 0];
const BLUE = [0, 0, 255];
const WHITE = [255, 255, 255];

/** A 16 × 16 tile with a color in each corner: red, green / blue, white. */
const corners = () =>
  png(16, 16, (context) => {
    for (const [color, x, y] of [
      ['#f00', 0, 0],
      ['#0f0', 8, 0],
      ['#00f', 0, 8],
      ['#fff', 8, 8],
    ] as const) {
      context.fillStyle = color;
      context.fillRect(x, y, 8, 8);
    }
  });
const tall = () =>
  png(16, 32, (context) => {
    context.fillStyle = '#ff0';
    context.fillRect(0, 0, 16, 32);
  });

/** Corners of the tile at each flip: top left, top right, bottom left, bottom right. */
const FLIPS = [
  [{}, [RED, GREEN, BLUE, WHITE]],
  [{ x: true }, [GREEN, RED, WHITE, BLUE]],
  [{ y: true }, [BLUE, WHITE, RED, GREEN]],
  [{ diagonal: true }, [RED, BLUE, GREEN, WHITE]],
  [{ diagonal: true, x: true }, [BLUE, RED, WHITE, GREEN]], // a quarter turn clockwise
  [{ diagonal: true, y: true }, [GREEN, WHITE, RED, BLUE]],
] as const;

async function show(file: Partial<TilemapFile>) {
  class Main extends Scene {
    static override layers = ['main', 'sorted'];
    static override layerSort = { sorted: 'y' as const };
    static override assets = ['@assets/corners.png', '@assets/tall.png'];
  }
  const game = await startGame({
    scenes: scenes({ main: Main }),
    assets: { files: { 'assets/corners.png': corners(), 'assets/tall.png': tall() } },
  });
  const scene = game.scene as Scene<never>;
  const map = loadTilemap(scene, {
    columns: 6,
    rows: 2,
    cellWidth: 16,
    cellHeight: 16,
    tilesets: [
      { image: '@assets/corners.png', tileWidth: 16, tileHeight: 16 },
      { image: '@assets/tall.png', tileWidth: 16, tileHeight: 32, firstTile: 2 },
    ],
    layers: [],
    ...file,
  });
  scene.draw(1);
  const { pixels, width } = game.app.renderer.extract.pixels({
    target: scene.stage,
    frame: new Rectangle(0, 0, 160, 90),
    resolution: 1,
  });
  const at = (x: number, y: number) => {
    const i = (Math.floor(y) * width + Math.floor(x)) * 4;
    return [...pixels.slice(i, i + 3)];
  };
  return { scene, map, at };
}

const quarters = (at: (x: number, y: number) => number[], x: number, y: number) =>
  [
    [4, 4],
    [12, 4],
    [4, 12],
    [12, 12],
  ].map(([dx, dy]) => at(x + dx!, y + dy!));
const tiles = [...FLIPS.map(([flip]) => writeTile(1, flip)), 0, 0, 0, 0, 0, 0];

describe('maps on screen', () => {
  it.each([
    ['in chunks', { layer: 'main' }],
    ['among the objects of a sorted layer', { layer: 'sorted', sort: true }],
  ])('flips tiles %s', async (_, where) => {
    const { at } = await show({ layers: [{ type: 'tiles', name: 'a', tiles, ...where }] });
    FLIPS.forEach(([flip, expected], column) =>
      expect(quarters(at, column * 16, 0), JSON.stringify(flip)).toEqual(expected),
    );
  });

  it('flips tiles placed as objects', async () => {
    const { scene, at } = await show({
      layers: [
        { type: 'tiles', name: 'a', tiles: Array<number>(12).fill(0) },
        {
          type: 'objects',
          name: 'b',
          objects: FLIPS.map(([flip], i) => ({
            id: i + 1,
            x: i * 16,
            y: 8,
            width: 16,
            height: 16,
            shape: 'tile',
            tile: writeTile(1, flip),
          })),
        },
      ],
    });
    expect(scene.objects.filter((o) => o instanceof MapTile)).toHaveLength(6);
    FLIPS.forEach(([flip, expected], i) =>
      expect(quarters(at, i * 16, 8), JSON.stringify(flip)).toEqual(expected),
    );
  });

  it('stands taller tiles of another tileset on the bottom of their cell', async () => {
    const row = [0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0];
    const { at } = await show({ layers: [{ type: 'tiles', name: 'a', tiles: row }] });
    const yellow = [255, 255, 0];
    expect([at(24, 1), at(24, 30)]).toEqual([yellow, yellow]);
    expect(at(24, 34)).not.toEqual(yellow);
    expect(at(8, 8)).not.toEqual(yellow);
  });
});

describe('chunks of a map', () => {
  class Wide extends Scene {
    static override assets = ['@assets/white.png'];
  }

  // 24 px: a chunk is 384 px wide, which the graphics card does not get as a texture of its own size
  // from Pixi's pool. A chunk with an empty edge is like that whatever the size of the tiles.
  it.each([
    [16, 1],
    [24, 0],
  ])('meet without a line at any zoom and position, %i px tiles', async (size, hole) => {
    const white = png(size, size, (context) => {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, size, size);
    });
    const game = await startGame({
      scenes: scenes({ main: Wide }),
      assets: { files: { 'assets/white.png': white } },
    });
    const scene = game.scene as Scene<never>;
    const cells = 50;
    const map = {
      columns: cells,
      rows: cells,
      tiles: Array.from({ length: cells * cells }, (_, i) =>
        i % cells < hole || i < cells * hole ? 0 : 1,
      ),
      tileset: { image: '@assets/white.png', tileWidth: size, tileHeight: size },
    };
    scene.spawn(TilemapLayer, { map });
    const darkest = (x: number, y: number, zoom: number) => {
      scene.camera.zoom = zoom;
      scene.camera.centerOn(x, y);
      scene.draw(1);
      const { pixels } = game.app.renderer.extract.pixels({
        target: scene.stage,
        frame: new Rectangle(0, 0, 320, 180),
        resolution: 1,
      });
      return pixels.reduce((min, value) => Math.min(min, value), 255);
    };
    const lines: string[] = [];
    for (const meeting of [16 * size, 32 * size])
      for (const zoom of [1, 1.5, 3, 4])
        for (const offset of [0, 0.1, 0.375, 0.5]) {
          const level = darkest(meeting + offset, meeting - offset, zoom);
          if (level < 255) lines.push(`at ${meeting}+${offset}, zoom ${zoom}: ${level}`);
        }
    expect(lines).toEqual([]);
  });

  it('draw a wall that crosses them with one edge, whatever else they hold', async () => {
    const white = png(16, 16, (context) => {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 16, 16);
    });
    const game = await startGame({
      scenes: scenes({ main: Wide }),
      assets: { files: { 'assets/white.png': white } },
    });
    const scene = game.scene as Scene<never>;
    // A wall in row 5 over both chunks; the second one also has a tile above it.
    const tiles = Array.from({ length: 32 * 16 }, (_, i) =>
      Math.floor(i / 32) === 5 || i === 32 + 20 ? 1 : 0,
    );
    scene.spawn(TilemapLayer, {
      map: {
        columns: 32,
        rows: 16,
        tiles,
        tileset: { image: '@assets/white.png', tileWidth: 16, tileHeight: 16 },
      },
    });
    scene.camera.zoom = 4;
    scene.camera.centerOn(256.1, 80.1);
    scene.draw(1);
    const { pixels } = game.app.renderer.extract.pixels({
      target: scene.stage,
      frame: new Rectangle(0, 0, 320, 180),
      resolution: 1,
    });
    const column = (x: number) =>
      Array.from({ length: 20 }, (_, i) => pixels[((80 + i) * 320 + x) * 4 + 3]);
    expect(column(100)).toContain(255);
    // Graphics cards round the blend of an edge their own way, by a unit out of 255.
    column(100).forEach((alpha, i) => {
      expect(Math.abs(alpha! - column(220)[i]!), `row ${i}`).toBeLessThanOrEqual(2);
    });
  });
});
