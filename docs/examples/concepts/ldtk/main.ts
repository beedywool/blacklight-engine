// Two levels of one LDtk project. Walls come from its IntGrid layer, mud is a value of the same
// layer that the hero reads, and each door leads to the one its field points at. Arrows move.
import {
  Graphics,
  Scene,
  Text,
  TriggerZone,
  behaviors,
  importLdtk,
  loadTilemap,
  type LdtkProject,
  type LoadedTilemap,
} from '@blacklight/core';
import world from './world.ldtk.json';

class Hero extends Graphics {
  static override objectName = 'Hero';
  static override hitbox = { type: 'circle' as const, radius: 5 };
  static override behaviors = [behaviors.eightDirections({ speed: 90 })];
  map!: LoadedTilemap;

  override create() {
    this.draw.circle(0, 0, 5).fill(0xffffff);
  }

  override update() {
    const { ground } = this.map;
    const { column, row } = ground.cellAt(this.x, this.y);
    const mud = ground.getTileProperties(column, row).name === 'mud';
    if (mud) this.velocity.set(this.velocity.x * 0.4, this.velocity.y * 0.4);
    this.alpha = mud ? 0.6 : 1;
  }
}

/** Where the hero comes in: the door with this id, or the start. */
interface From {
  level?: string;
  door?: number;
}

export default class Example extends Scene<From> {
  static override assets = ['@assets/tiles.png'];

  override create({ level = 'Cellar', door }: From = {}) {
    const map = loadTilemap(this, importLdtk(world as LdtkProject, { level, solid: ['walls'] }), {
      on: {
        Door: ({ id, placement, hitbox, properties }) => {
          const to = properties.to as { level: string; id: number };
          return this.spawn(TriggerZone, {
            ...placement,
            hitbox,
            detects: 'Hero',
            // Coming in through a door does not open it again.
            onEnter: () => {
              if (id !== door) void this.goto('main', { level: to.level, door: to.id });
            },
            onExit: () => (door = undefined),
          });
        },
      },
    });
    const start = map.objects.find((o) => o.id === door && o.type === 'Door') ?? map.find('Hero')!;
    const { ground } = map;
    for (let row = 0; row < 11; row++)
      for (let column = 0; column < 20; column++)
        if (ground.getTileProperties(column, row).name === 'mud')
          this.spawn(Graphics, { x: column * 16, y: row * 16 })
            .draw.rect(0, 0, 16, 16)
            .fill(0x4a3a2a);
    this.spawn(Hero, { x: start.x, y: start.y, map });
    this.spawn(Text, {
      x: 160,
      y: 8,
      text: String(map.properties.title),
      style: { fill: 0xffffff, fontSize: 9 },
    });
  }
}

export const config = {
  resolution: { width: 320, height: 180, mode: 'letterbox' as const, pixelArt: true },
};
