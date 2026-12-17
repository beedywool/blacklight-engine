import { PointLight, lighting, type LightingOptions } from '@blacklight/lights';
import type { MapParams } from '@blacklight/rpg';
import { MapScene } from '../map-scene';
import map from './hollow.tilemap.json';

/** The cave: dark, except around the hero, the lamp and the crystals. */
export default class Hollow extends MapScene {
  static lighting: LightingOptions = { ambient: 0x3a3658, pixelSize: 2, steps: 6 };

  protected readonly edge = 0x3b3549;

  override create(params: MapParams): void {
    const { hero } = this.enter(map, params);
    lighting(this);
    this.spawn(PointLight, { parent: hero, y: -12, radius: 150, color: 0xffd9a0, flicker: 0.08 });
    this.audio.music('hollow', { fade: 600 });
  }
}
