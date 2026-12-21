import { GameObject, Scene, TilemapLayer, TriggerZone, type TilemapData } from '@blacklight/core';
import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import {
  AmbientLight,
  DayNight,
  lighting,
  PointLight,
  setCastsShadow,
  SpotLight,
  type LightingOptions,
} from '../src/index';
import { flickerLevel } from '../src/light';
import { TileEdges } from '../src/tiles';
import { testScene } from './helpers';

class Dark extends Scene {
  static lighting: LightingOptions = { ambient: 0 };
}

class Crate extends GameObject {
  static override hitbox = { type: 'box' as const, x: -10, y: -10, width: 20, height: 20 };
  constructor() {
    super();
    this.addChild(new Container());
    this.markEngineKeys();
  }
}

class Ghost extends Crate {
  static castsShadow = false;
}

/** A layer showing `rows` of characters, without its image (no renderer here). */
function tilemap(scene: Scene<never>, rows: string[], more: Partial<TilemapData> = {}) {
  const layer = scene.spawn(TilemapLayer);
  const map: TilemapData = {
    tileset: { image: 'tiles' as never, tileWidth: 16, tileHeight: 16 },
    columns: rows[0]!.length,
    rows: rows.length,
    tiles: [...rows.join('')].map((c) => (c === '#' ? 1 : 0)),
    solid: true,
    ...more,
  };
  Object.assign(scene.game, {
    assets: {
      find: () => ['tiles.png'],
      texture: () => ({ frame: { x: 0, y: 0, width: 0, height: 0 } }),
    },
  });
  layer.load(map);
  return layer;
}

describe('lightAt', () => {
  it('fades with the distance and adds the ambient light', () => {
    const scene = testScene(Dark);
    const light = lighting(scene);
    const lamp = scene.spawn(PointLight, { x: 100, y: 100, radius: 100, falloff: 1 });
    expect(light.lightAt(100, 100)).toBe(1);
    expect(light.lightAt(150, 100)).toBeCloseTo(0.75, 9);
    expect(light.lightAt(201, 100)).toBe(0);
    lamp.visible = false;
    expect(light.lightAt(100, 100)).toBe(0);
    scene.spawn(AmbientLight, { color: 0xff0000, intensity: 0.5 });
    expect(light.lightAt(0, 0)).toBeCloseTo(0.5, 9);
    expect(light.ambient).toBe(0x800000);
  });

  it('uses the option without ambient lights, and the clock', () => {
    const scene = testScene();
    const light = lighting(scene);
    expect(light.ambient).toBe(0x404040);
    scene.spawn(DayNight, { hour: 9 });
    expect(light.ambient).toBe(0xffffff);
  });

  it('is dark behind hitboxes, unless the object opts out', () => {
    const scene = testScene(Dark);
    const light = lighting(scene);
    const lamp = scene.spawn(PointLight, { x: 0, y: 0, radius: 400 });
    const crate = scene.spawn(Crate, { x: 100, y: 0 });
    expect(light.lightAt(200, 0)).toBe(0);
    // The crate itself is lit: its shadow starts behind it.
    expect(light.lightAt(105, 0)).toBeGreaterThan(0.5);
    expect(light.lightAt(200, 60)).toBeGreaterThan(0);
    setCastsShadow(crate, false);
    expect(light.lightAt(200, 0)).toBeGreaterThan(0);
    setCastsShadow(crate, true);
    lamp.shadows = false;
    expect(light.lightAt(200, 0)).toBeGreaterThan(0);
    lamp.shadows = true;
    crate.visible = false;
    expect(light.lightAt(200, 0)).toBeGreaterThan(0);
    crate.destroy();
    scene.spawn(Ghost, { x: 100, y: 0 });
    expect(light.lightAt(200, 0)).toBeGreaterThan(0);
  });

  it('ignores zones and hitboxes without an image', () => {
    const scene = testScene(Dark);
    scene.spawn(PointLight, { x: 0, y: 0, radius: 400 });
    const hitbox = { type: 'box' as const, x: -10, y: -10, width: 20, height: 20 };
    scene.spawn(TriggerZone, { x: 100, y: 0, hitbox });
    scene.spawn(GameObject, { x: 100, y: 0, hitbox });
    expect(lighting(scene).lightAt(200, 0)).toBeGreaterThan(0);
  });

  it('does not let what carries a light block it', () => {
    const scene = testScene(Dark);
    const light = lighting(scene);
    const hero = scene.spawn(Crate, { x: 100, y: 100 });
    scene.spawn(PointLight, { parent: hero, x: 14, radius: 200 } as never);
    expect(light.lightAt(60, 100)).toBeGreaterThan(0);
    hero.x = 1000;
    expect(light.lightAt(60, 100)).toBe(0);
  });

  it('starts shadows at the front when asked', () => {
    class Side extends Scene {
      static lighting: LightingOptions = { ambient: 0, shadowStart: 'front' };
    }
    const scene = testScene(Side);
    scene.spawn(PointLight, { x: 0, y: 0, radius: 400 });
    scene.spawn(Crate, { x: 100, y: 0 });
    expect(lighting(scene).lightAt(105, 0)).toBe(0);
    expect(lighting(scene).lightAt(85, 0)).toBeGreaterThan(0);
  });

  it('only counts solids when asked', () => {
    class Solids extends Scene {
      static lighting: LightingOptions = { ambient: 0, casters: 'solids' };
    }
    const scene = testScene(Solids);
    scene.spawn(PointLight, { x: 0, y: 0, radius: 400 });
    const crate = scene.spawn(Crate, { x: 100, y: 0 });
    expect(lighting(scene).lightAt(200, 0)).toBeGreaterThan(0);
    crate.collision.solid = true;
    expect(lighting(scene).lightAt(200, 0)).toBe(0);
  });

  it('keeps a spot in its cone', () => {
    const scene = testScene(Dark);
    const light = lighting(scene);
    const spot = scene.spawn(SpotLight, { x: 0, y: 0, radius: 400, cone: 60, coneFade: 0 });
    expect(light.lightAt(100, 50)).toBeGreaterThan(0); // 26.6°
    expect(light.lightAt(100, 60)).toBe(0); // 31°
    spot.rotation = Math.PI / 2;
    expect(light.lightAt(100, 0)).toBe(0);
    expect(light.lightAt(0, 100)).toBeGreaterThan(0);
  });

  it('flattens lights on isometric ground', () => {
    class Iso extends Scene {
      static lighting: LightingOptions = { ambient: 0, groundRatio: 0.5 };
    }
    const scene = testScene(Iso);
    scene.spawn(PointLight, { x: 0, y: 0, radius: 100 });
    const light = lighting(scene);
    expect(light.lightAt(80, 0)).toBeCloseTo(light.lightAt(0, 40), 9);
    expect(light.lightAt(0, 60)).toBe(0);
  });
});

describe('solid tiles', () => {
  const room = ['########', '#......#', '#..##..#', '#......#', '########'];

  it('hide what is behind them', () => {
    const scene = testScene(Dark);
    const light = lighting(scene);
    tilemap(scene, room);
    scene.spawn(PointLight, { x: 64, y: 24, radius: 400 });
    expect(light.lightAt(24, 24)).toBeGreaterThan(0);
    expect(light.lightAt(64, 40)).toBeGreaterThan(0); // the pillar itself
    expect(light.lightAt(64, 56)).toBe(0); // behind it
    expect(light.lightAt(64, 100)).toBe(0); // outside the room
  });

  it('let a torch on a wall tile light the room', () => {
    const scene = testScene(Dark);
    const light = lighting(scene);
    tilemap(scene, room);
    scene.spawn(PointLight, { x: 64, y: 12, radius: 400 });
    expect(light.lightAt(24, 40)).toBeGreaterThan(0);
    expect(light.lightAt(64, 100)).toBe(0);
  });

  it('change when a tile is dug or filled, rebuilding only its block', () => {
    const scene = testScene(Dark);
    const wide = Array.from({ length: 40 }, () => '#'.repeat(80));
    const layer = tilemap(scene, wide);
    const tiles = new TileEdges(layer);
    const at = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
    const everything = { x: 0, y: 0, width: 1280, height: 640 };
    // 3200 solid tiles: the outline of the map, in pieces of at most 16 tiles.
    expect(tiles.edges(everything, at)).toHaveLength(16);
    expect(tiles.builds).toBe(15);
    tiles.edges(everything, at);
    expect(tiles.builds).toBe(15);
    layer.setTile(20, 20, 0);
    expect(tiles.edges(everything, at)).toHaveLength(20);
    expect(tiles.builds).toBe(16);
    // Only blocks around the area are looked at.
    expect(new TileEdges(layer).edges({ x: 0, y: 0, width: 50, height: 50 }, at)).toHaveLength(2);
  });

  it('are diamonds on isometric maps', () => {
    const scene = testScene(Dark);
    const layer = tilemap(scene, ['....', '.##.', '.##.', '....'], {
      projection: 'isometric',
      tileset: { image: 'tiles' as never, tileWidth: 32, tileHeight: 16 },
    });
    const edges = new TileEdges(layer).edges(layer.area, { x: 0, y: 0, scaleX: 1, scaleY: 1 });
    expect(edges).toHaveLength(4);
    const center = layer.cellToScene(2, 2);
    expect(Math.min(...edges.map((e) => e.ay))).toBe(center.y - 24);
  });
});

describe('setup', () => {
  it('explains a wrong layer', () => {
    class Wrong extends Scene {
      static override layers = ['ground', 'actors'];
      static lighting: LightingOptions = { layers: ['actor'] };
    }
    expect(() => lighting(testScene(Wrong))).toThrow(/"actor".*Did you mean "actors"/s);
    class Hud extends Scene {
      static lighting: LightingOptions = { layers: ['hud'] };
    }
    expect(() => lighting(testScene(Hud))).toThrow(/HUD cannot be lit/);
  });

  it('lets lights brighten past the images own colors only when asked', () => {
    expect(lighting(testScene()).options.overbright).toBe(1);
    class Neon extends Scene {
      static lighting: LightingOptions = { overbright: 2 };
    }
    expect(lighting(testScene(Neon)).options.overbright).toBe(2);
    class Dimmer extends Scene {
      static lighting: LightingOptions = { overbright: 0.5 };
    }
    // Below 1 would only darken every light: the ambient light does that.
    expect(lighting(testScene(Dimmer)).options.overbright).toBe(1);
    class Wrong extends Scene {
      static lighting: LightingOptions = { overbright: 0 };
    }
    expect(() => lighting(testScene(Wrong))).toThrow(/`overbright`.*above 0/);
  });

  it('gives one lighting per scene, gone with it', () => {
    const scene = testScene();
    const first = lighting(scene);
    expect(lighting(scene)).toBe(first);
    scene.disposables.dispose();
    expect(lighting(scene)).not.toBe(first);
  });

  it('saves lights in snapshots', () => {
    const scene = testScene();
    scene.spawn(SpotLight, {
      x: 5,
      y: 6,
      color: 0xff8800,
      radius: 77,
      cone: 33,
      flicker: { amount: 0.5 },
    });
    const saved = JSON.parse(JSON.stringify({ ...scene.snapshot(), memory: undefined }));
    scene.objects[0]!.destroy();
    scene.restore(saved);
    const back = scene.find(SpotLight)!;
    expect(back).toMatchObject({ x: 5, y: 6, color: 0xff8800, radius: 77, cone: 33 });
    expect(back.flicker).toEqual({ amount: 0.5 });
  });
});

describe('flicker', () => {
  it('is the same for the same time, different for another light, within its amount', () => {
    const levels = (seed: number) =>
      Array.from({ length: 200 }, (_, i) => flickerLevel(0.4, seed, i / 60));
    expect(levels(3)).toEqual(levels(3));
    expect(levels(3)).not.toEqual(levels(4));
    expect(Math.min(...levels(3))).toBeGreaterThanOrEqual(0.6);
    expect(Math.max(...levels(3))).toBeLessThanOrEqual(1);
    expect(Math.max(...levels(3)) - Math.min(...levels(3))).toBeGreaterThan(0.2);
    expect(flickerLevel(0, 3, 1)).toBe(1);
  });
});
