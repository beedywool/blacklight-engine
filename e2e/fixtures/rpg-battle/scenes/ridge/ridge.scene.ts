import { Scene, TilemapLayer, type TilemapData } from '@blacklight/core';
import { boardFromTilemap, createBattle } from '@blacklight/rpg/battle';
import { TacticsView } from '@blacklight/rpg/ui';
import '@blacklight/rpg/style.css';
import { member, rpg } from '../../data';

const COLUMNS = 10;
const ROWS = 8;
const FOREST = new Set([23, 33, 34, 56, 65]);
const ROCK = new Set([25, 35, 45, 12]);
const tiles = Array.from({ length: COLUMNS * ROWS }, (_, i) =>
  ROCK.has(i) ? 3 : FOREST.has(i) ? 2 : 1,
);

/** `?iso` plays on an isometric map; `?order=speed` in turns instead of phases. */
export default class Ridge extends Scene {
  static override assets = ['@assets/ridge.png', '@assets/ridge-iso.png'];
  static override layers = ['ground', 'actors'];
  static override layerSort = { actors: 'iso' as const };
  tactics!: TacticsView;

  override create(): void {
    const params = new URLSearchParams(location.search);
    const iso = params.has('iso');
    const size = iso ? { width: 96, height: 48 } : { width: 64, height: 64 };
    const image = iso ? 'ridge-iso' : 'ridge';
    const data: TilemapData = {
      columns: COLUMNS,
      rows: ROWS,
      tiles,
      tileset: { image, tileWidth: size.width, tileHeight: size.height },
      ...(iso && {
        projection: 'isometric' as const,
        cellWidth: size.width,
        cellHeight: size.height,
      }),
    };
    const map = this.spawn(TilemapLayer, { map: data, layer: 'ground' });
    const at = (column: number, row: number) => ({ cell: { column, row } });
    const battle = createBattle(rpg, {
      seed: params.get('seed') ?? 'ridge',
      order: params.get('order') === 'speed' ? 'speed' : undefined,
      board: boardFromTilemap(data, { 2: 'forest', 3: 'wall' }, 'plain'),
      party: [
        { ...member('noor'), ...at(1, 3) },
        { ...member('tam'), ...at(2, 4) },
        { ...member('ilse'), ...at(1, 5) },
      ],
      enemies: [
        { enemy: 'moth', ...at(6, 3) },
        { enemy: 'moth', ...at(7, 5) },
        { enemy: 'golem', ...at(8, 4) },
      ],
      items: { potion: 2 },
    });
    this.tactics = this.spawn(TacticsView, {
      battle,
      map,
      layer: 'ground',
      unitLayer: 'actors',
      speed: Number(params.get('speed') ?? 1),
    });
    void this.tactics.finished.then((result) => (window.battleResult = result));
  }
}
