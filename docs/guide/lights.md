# Lights, shadows and day/night

`@blacklight/lights` darkens the layers of a scene and lights them again with point lights, spots and ambient light. Lights are game objects: spawn them, attach them to a character, tween them, hide them to turn them off. Hitboxes and solid tiles cast shadows without any setup. The HUD is never lit, and neither are the layers you leave out.

```sh
pnpm blacklight add @blacklight/lights
```

<LiveExample src="concepts/lights" hint="Move the pointer, click to switch the orange lamp." />

A scene is lit once its `create()` calls `lighting(this)`. Without that call the lights it spawns do nothing. Options go in a static property, read at that moment:

```ts
import { Scene } from '@blacklight/core';
import { PointLight, lighting, type LightingOptions } from '@blacklight/lights';

export default class Cellar extends Scene {
  static lighting: LightingOptions = { ambient: 0x202030, layers: ['ground', 'main'] };

  create() {
    lighting(this);
    this.spawn(PointLight, { x: 320, y: 90, radius: 220, color: 0xffb060, flicker: 0.25 });
    this.spawn(PointLight, { parent: this.player, radius: 160 });
  }
}
```

| Option        | Default                                      | Effect                                                                                    |
| ------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `look`        | `'pixel'` with `pixelArt`, else `'smooth'`   | Gradients and soft shadows, or hard steps on the pixel grid                               |
| `layers`      | every layer                                  | Layers the lights reach; objects in the others neither receive light nor cast shadows     |
| `ambient`     | `0x404040`                                   | Light everywhere, when the scene has no `AmbientLight` and no day/night clock             |
| `casters`     | `'hitboxes'`                                 | `'solids'` limits shadows to objects with `collision.solid`; solid tiles always cast them |
| `shadowStart` | `'behind'`                                   | `'front'` keeps walls dark inside, for a game seen from the side                          |
| `overbright`  | `1`                                          | `2` lets lights double the colors they reach: colored light on a dark wall, as neon       |
| `steps`       | `4`                                          | Levels of brightness in the pixel look                                                    |
| `pixelSize`   | `1`                                          | Size of the light's pixels in scene pixels, in the pixel look                             |
| `groundRatio` | `1`                                          | `0.5` draws lights as the ellipses they make on a 2:1 isometric ground                    |
| `quality`     | `'auto'`                                     | See [Quality on weak devices](#quality-on-weak-devices)                                   |
| `maxLights`   | 64, 24 and 12 for `high`, `medium` and `low` | Most lights drawn in one view, by quality level                                           |

A light at `intensity: 1` shows an image in its own colors at the center. Lights add up, but an image never gets brighter than it was drawn; a higher intensity widens the bright part instead. With `overbright: 2`, lights can make it up to twice as bright as it was drawn: a red neon then reddens a dark grey wall instead of only keeping it grey.

## Lights

`PointLight` shines in every direction. `radius` is its reach in scene pixels and `falloff` how it fades: 1 stays bright for longer, 4 is a small bright core. `softness` is the size of the source relative to the radius, so larger values blur the shadows more.

`SpotLight` is a point light in a cone of `cone` degrees. It points to the right and turns with its `rotation`, or its parent's. `coneFade` is the share of the cone over which its sides fade.

`AmbientLight` reaches everything, shadows included. Several add up.

`flicker` is the share of brightness lost at most, or `{ amount, speed }`. It is computed from the light and the scene's time, so a replay, a restored snapshot and every player of an online game see the same flame.

Game rules can ask how bright a place is. `lightAt` gives 0 to 1, counts shadows, and gives the same answer on every device whatever its quality level:

```ts
const light = lighting(this);
if (light.lightAt(this.player.x, this.player.y) < 0.3) this.player.hidden = true;
```

## Shadows

Every visible object with a hitbox in a lit layer casts a shadow of that hitbox, and so do solid tiles. Neighbouring solid tiles are merged into long edges, kept in blocks of 16 by 16 cells and rebuilt only where the map changes, so a large map costs what is on screen. The object a light is attached to does not block it.

`static castsShadow = false` in a class turns its shadow off. For one object or one tile layer, use `setCastsShadow(object, false)`. `shadows: false` on a light makes it shine through everything, which also makes it cheaper.

## Pixel look

Games with `pixelArt` get it by default. Light falls in `steps` levels, shadows have hard edges, and both are aligned to the game's pixels, or to blocks of `pixelSize`.

<LiveExample src="concepts/lights-pixel" hint="Arrows move. Click a cell to dig or fill it." />

## Day and night

`DayNight` is a clock that tints the lit layers. `dayLength` is the number of seconds in a day; the clock runs on game time, so it stops in a pause, and scene snapshots save it. Set `hour` to jump, `running` to stop it.

<LiveExample src="concepts/day-night" hint="Hold the pointer to make time fly." />

The default moments are `dawn` (6:00), `day` (9:00), `dusk` (18:00) and `night` (21:00). `onMoment` is called when one starts, and the color moves from one to the next over the hours between them. For moments of your own, extend `DayCycle`; their names are then checked by TypeScript:

```ts
import { DayCycle } from '@blacklight/lights';

class MarketClock extends DayCycle<'open' | 'closed'> {
  moments = [
    { name: 'open' as const, at: 8, color: 0xffffff },
    { name: 'closed' as const, at: 20, color: 0x283060 },
  ];
}
```

Listeners are functions and are not saved: add them in `create()`. Jumping to another hour calls none of them.

## Normal maps

A normal map gives a flat sprite relief: each side brightens when a light is on that side. Add the behavior to the sprites that have one; the others are lit as flat images.

```ts
import { Sprite } from '@blacklight/core';
import { normalMap } from '@blacklight/lights';

class Statue extends Sprite {
  static behaviors = [normalMap({ image: '@assets/statue_n.png' })];
}
```

The image has the layout of the sprite's own image or sheet. Green points up, as most tools export it; `green: 'down'` is for the other convention. `strength` scales the relief, and a light's `heightAbove` sets how low it shines: low lights show more relief.

## Cameras

Light follows zoom, rotation, shake, split screen and window size with nothing to set. Each camera draws its own lights: only those that reach its view count.

## Isometric maps

Set `groundRatio: 0.5` for a 2:1 map. Lights become ellipses, and shadows follow the footprint of blocks and hitboxes on the ground. An object's `elevation` moves its light up with it. Shadows ignore height: a low block shades as far as a tall one, shadows do not climb the side of the block behind, and a light above a wall does not shine over it.

## Quality on weak devices

`quality: 'auto'` picks a level from the GPU when the scene first needs it.

| Level    | Chosen for                         | Lights per view | Shadows | Light map, relative to the screen |
| -------- | ---------------------------------- | --------------- | ------- | --------------------------------- |
| `high`   | desktop GPUs                       | 64              | yes     | 0.5                               |
| `medium` | phones and tablets                 | 24              | yes     | 0.35                              |
| `low`    | old phone GPUs, software rendering | 12              | no      | 0.25                              |
| `tint`   | no WebGL 2                         | 0               | no      | none: ambient color only          |

With more lights in view than the level allows, those with the lowest `priority` go first, then those that matter least to the view. `lighting(scene).quality` can change at any time, for a settings menu, and `lighting(scene).stats` tells what the last frame drew and how many lights it left out (`skipped`). With [automatic quality](./performance#automatic-quality), `quality: 'auto'` also goes down when the frame rate drops. Measured costs are in [Benchmarks](/benchmarks#_2d-lights-and-shadows-lgt).

## Limits

- The level comes from the GPU's name. It does not go down when the frame rate does; offer the choice in your settings.
- WebGL 2 is required for lights. With WebGL 1 or a WebGPU renderer, lit layers only get the ambient color.
- Each lit layer costs one full-screen pass, with or without lights. Lit layers next to each other are cheaper as one layer.
- Shadows have the shape of hitboxes, not of images. A pixel-perfect hitbox counts as its rectangle.
- One-way platforms and trigger zones cast no shadow.
- Normal maps take the 8 strongest lights that reach the sprite.
- A game that must run the same on `tint` devices cannot rely on seeing a light. `lightAt` still answers there.
