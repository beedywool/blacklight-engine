import { Scene } from '@blacklight/core';
import { startMap, type MapParams } from '@blacklight/rpg';
import Hero from '@objects/hero/hero.object';
import { config } from '../../data';
import map from './cellar.tilemap.json';

export default class Cellar extends Scene<MapParams> {
  static override assets = ['@assets/tiles.png'];
  static override layers = ['ground', 'actors'];
  static override layerSort = { actors: 'y' as const };

  override create(params: MapParams): void {
    startMap(this, { map, hero: Hero, params, rpg: config });
  }
}
