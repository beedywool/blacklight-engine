import { Graphics, Scene, Sprite, TilemapLayer } from '@blacklight/core';
import * as lights from '@blacklight/lights';
import { lighting, normalMap, PointLight, type LightingOptions } from '@blacklight/lights';

// The specs build their situations from the page with the same classes the scenes use.
Object.assign(window, { blacklightLights: lights });

export class Box extends Graphics {
  static override hitbox = { type: 'box' as const, x: -20, y: -20, width: 40, height: 40 };
  override create() {
    this.draw.rect(-20, -20, 40, 40).fill(0xffffff);
  }
}

export class Dome extends Sprite {
  static castsShadow = false;
  static override behaviors = [normalMap({ image: '@assets/dome_n.png' })];
  override create() {
    this.setTexture('@assets/dome.png');
  }
}

/** Smooth look: a white floor, a lamp at (320, 180), a box to its right, an unlit layer, a HUD. */
export default class Smooth extends Scene<{ walls?: boolean; dome?: boolean } | undefined> {
  static override assets = ['@assets/walls.png', '@assets/dome.png', '@assets/dome_n.png'];
  static override layers = ['floor', 'main', 'glow'];
  static lighting: LightingOptions = {
    look: 'smooth',
    layers: ['floor', 'main'],
    ambient: 0x202020,
    // The test machine draws in software, which would pick 'low'.
    quality: 'high',
  };

  override create(params?: { walls?: boolean; dome?: boolean }) {
    lighting(this);
    this.spawn(Graphics, { layer: 'floor', hitbox: 'none' })
      .draw.rect(-1000, -1000, 3000, 3000)
      .fill(0xffffff);
    this.spawn(PointLight, { x: 320, y: 180, radius: 240, falloff: 1.5 });
    if (!params?.walls) this.spawn(Box, { x: 400, y: 180 });
    if (params?.dome) this.spawn(Dome, { x: 240, y: 180 });
    if (params?.walls) {
      const rows = [
        '........................................',
        '..####..........................####....',
        '..####..........................####....',
        '........................................',
        '........................................',
        '........................................',
        '............####........................',
        '............####........................',
        '............####........................',
        '........................................',
        '..........................########......',
        '..........................########......',
        '........................................',
        '........................................',
        '........................................',
        '.......#...#...#...#...#...#...#........',
        '........................................',
        '........................................',
        '..####################################..',
        '..####################################..',
        '........................................',
        '........................................',
      ];
      this.spawn(TilemapLayer, {
        map: {
          tileset: { image: '@assets/walls.png', tileWidth: 16, tileHeight: 16 },
          columns: 40,
          rows: rows.length,
          tiles: [...rows.join('')].map((c) => (c === '#' ? 1 : 0)),
          solid: true,
        },
      });
      this.spawn(PointLight, { x: 80, y: 250, radius: 200, color: 0xff8030 });
      this.spawn(PointLight, { x: 560, y: 120, radius: 220, color: 0x4080ff });
    }
    // Unlit: same white as the floor.
    this.spawn(Graphics, { layer: 'glow', hitbox: 'none' })
      .draw.rect(20, 20, 40, 40)
      .fill(0xffffff);
    this.spawn(Graphics, { layer: 'hud', hitbox: 'none' })
      .draw.rect(580, 20, 40, 40)
      .fill(0xffffff);
  }
}
