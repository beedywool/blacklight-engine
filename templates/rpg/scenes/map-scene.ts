import { Graphics, Scene, type TilemapFile } from '@blacklight/core';
import { startMap, type MapParams, type RpgMap } from '@blacklight/rpg';
import { rpgFor } from '../data/rpg';
import Ilka from '@objects/ilka/ilka.object';

/** What every map one walks on shares: images, layers, the hero and the sounds. */
export abstract class MapScene extends Scene<MapParams> {
  static override assets = [
    '@assets/tiles.png',
    '@assets/trees.png',
    '@assets/sfx/',
    '@assets/music/',
  ];
  static override layers = ['ground', 'actors'];
  // Whoever stands lower on the map is drawn in front.
  static override layerSort = { actors: 'y' as const };

  /** Color around the map, which a tall phone can show. */
  protected abstract readonly edge: number;

  protected enter(map: TilemapFile, params: MapParams): RpgMap {
    const { events } = rpgFor(this.game);
    // Until the scene ends: the next map listens for itself.
    this.listen(events, 'item', ({ change }) => {
      if (change > 0) this.audio.play('item');
    });
    this.listen(events, 'quest-started', () => this.audio.play('quest'));
    this.listen(events, 'quest-completed', () => this.audio.play('quest'));
    this.listen(events, 'level-up', () => this.audio.play('level-up'));
    const around = this.spawn(Graphics, { layer: 'ground', zIndex: -1 });
    around.draw.rect(-1000, -1000, 4000, 4000).fill(this.edge);
    return startMap(this, { map, hero: Ilka, params });
  }
}
