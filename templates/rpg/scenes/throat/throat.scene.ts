import { Scene, tilemapLayers, type Cell } from '@blacklight/core';
import { PointLight, lighting, type LightingOptions } from '@blacklight/lights';
import { startMap, type EnemyName } from '@blacklight/rpg';
import { boardFromTilemap, type BattleUnit } from '@blacklight/rpg/battle';
import { TacticsView } from '@blacklight/rpg/ui';
import { rpgFor } from '../../data/rpg';
import { throat as scripts } from '../../data/scripts';
import Dustling from '@objects/dustling/dustling.object';
import Hush from '@objects/hush/hush.object';
import Ilka from '@objects/ilka/ilka.object';
import Nim from '@objects/nim/nim.object';
import Osk from '@objects/osk/osk.object';
import Pebbleback from '@objects/pebbleback/pebbleback.object';
import file from './throat.tilemap.json';

const FIGURES = {
  ilka: Ilka,
  osk: Osk,
  nim: Nim,
  dustling: Dustling,
  pebbleback: Pebbleback,
  hush: Hush,
};
/** What stands on each tile of the `pillars` layer, and each tile of the floor: see the tilesets. */
const TERRAINS = { 3: 'moss', 4: 'rubble', 5: 'draft', 6: 'pillar' } as const;

/**
 * The last battle, on an isometric map. Nobody walks here: the map only gives the board, the places
 * of the fighters and the windows of the scripts.
 */
export default class Throat extends Scene {
  static override assets = ['@assets/sfx/', '@assets/music/'];
  static override layers = ['ground', 'actors'];
  static override layerSort = { actors: 'iso' as const };
  static lighting: LightingOptions = { ambient: 0x8a84b0, groundRatio: 0.5, pixelSize: 2 };

  override create(): void {
    lighting(this);
    this.audio.music('hollow', { fade: 600 });
    void this.play();
  }

  private async play(): Promise<void> {
    const rpg = rpgFor(this.game);
    const map = startMap(this, { map: file, camera: false, menu: false });
    const { ground, objects, area } = map.tilemap;
    this.camera.centerOn(area.x + area.width / 2, area.y + area.height / 2);
    for (const [column, row] of [
      [1, 1],
      [6, 6],
      [7, 1],
    ] as const)
      this.spawn(PointLight, {
        ...ground.cellToScene(column, row),
        radius: 190,
        color: 0x9fe8e4,
        shadows: false,
      });

    await map.run(scripts.before);

    const of = (type: string) => objects.filter((o) => o.type === type);
    const cells: Cell[] = of('Ally').map((o) => o.cell);
    const enemies = of('Foe').map((o) => ({
      enemy: o.properties.enemy as EnemyName,
      cell: o.cell,
    }));
    const battle = rpg.createBattle(enemies, {
      board: boardFromTilemap(tilemapLayers(file).get('ground')!, TERRAINS, 'floor'),
      cells,
    });
    const view = this.spawn(TacticsView, {
      battle,
      map: ground,
      layer: 'ground',
      unitLayer: 'actors',
      figures: (unit: BattleUnit) => {
        const figure = this.spawn(FIGURES[unit.actor as keyof typeof FIGURES], { layer: 'actors' });
        figure.play(unit.side === 'party' ? 'idle-side' : 'idle');
        return figure;
      },
      onEvent: (event) => {
        if (event.type === 'damage') this.audio.play('hit');
      },
    });

    const result = await view.finished;
    const { levelUps } = rpg.applyBattle(result);
    await map.run(async ({ notice }) => {
      for (const levelUp of levelUps) await notice({ type: 'level-up', levelUp });
    });
    await map.run(result.outcome === 'won' ? scripts.won : scripts.lost);
  }
}
