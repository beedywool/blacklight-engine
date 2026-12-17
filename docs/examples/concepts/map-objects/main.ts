// Everything here comes from room.tilemap.json: the walls, the coins and what each is worth, the
// exit area and its message, the route of the guard, the start. Arrows move.
import {
  Graphics,
  Scene,
  Text,
  TriggerZone,
  behaviors,
  loadTilemap,
  type GameObject,
} from '@blacklight/core';
import room from './room.tilemap.json';

class Hero extends Graphics {
  static override objectName = 'Hero';
  static override hitbox = { type: 'circle' as const, radius: 5 };
  static override behaviors = [behaviors.eightDirections({ speed: 90 })];

  override create() {
    this.draw.circle(0, 0, 5).fill(0xffffff);
  }
}

/** Spawned by the map for each object of type `Coin`; `worth` comes from its properties. */
class Coin extends Graphics {
  static override objectName = 'Coin';
  worth = 1;

  override create() {
    this.draw.circle(0, 0, this.worth > 1 ? 6 : 4).fill(0xffd60a);
  }

  override onCollide(other: GameObject) {
    if (!other.is('Hero')) return;
    (this.scene as Example).say(`+${this.worth}`);
    this.destroy();
  }
}

export default class Example extends Scene {
  static override assets = ['@assets/tiles.png'];
  private label!: Text;

  say(text: string) {
    this.label.text = text;
  }

  override create() {
    this.label = this.spawn(Text, {
      layer: 'hud',
      x: 160,
      y: 8,
      text: String(room.properties.title),
      style: { fill: 0xffffff, fontSize: 9 },
    });
    const map = loadTilemap(this, room, {
      on: {
        // The classes of this page are not in an objects/ folder, so the map cannot find them.
        Coin: ({ placement, properties }) => this.spawn(Coin, { ...placement, ...properties }),
        Exit: ({ placement, hitbox, width, height, properties }) => {
          const { x, y } = placement;
          this.spawn(Graphics, { x, y })
            .draw.rect(-width / 2, -height / 2, width, height)
            .fill({ color: 0xe60012, alpha: 0.5 });
          return this.spawn(TriggerZone, {
            x,
            y,
            hitbox,
            detects: 'Hero',
            onEnter: () => this.say(String(properties.message)),
          });
        },
      },
    });
    const guard = this.spawn(Graphics);
    guard.draw.rect(-5, -5, 10, 10).fill(0x8e8e8e);
    guard.addBehavior(
      behaviors.pathFollow({ points: map.find('round')!.points, speed: 50, mode: 'loop' }),
    );
    this.spawn(Hero, { ...map.find('start')!.placement });
  }
}

export const config = {
  resolution: { width: 320, height: 180, mode: 'letterbox' as const, pixelArt: true },
};
