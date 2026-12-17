import type { MapParams } from '@blacklight/rpg';
import { MapScene } from '../map-scene';
import map from './thistledown.tilemap.json';

export default class Thistledown extends MapScene {
  protected readonly edge = 0x3f6f4a;

  override create(params: MapParams): void {
    this.enter(map, params);
    this.audio.music('valley', { fade: 600 });
  }
}
