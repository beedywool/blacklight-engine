# Water

Water comes in three parts, each usable without the others. Core's [`WaterZone`](./water-zones) is an invisible area that makes characters swim and slows objects down. `WaterSurface`, in `@blacklight/physics/water`, is a `WaterZone` that draws itself: a surface of springs with waves and drops, on which the rigid bodies of `@blacklight/physics` float. `ParticleFluid`, in the same package, is a fluid made of particles for puzzles; nothing creates one unless the game does.

```sh
pnpm blacklight add @blacklight/physics
```

The package has two entries. `@blacklight/physics/water` holds the surface and the fluid and does not import Rapier, so a game that wants only those does not load its 1.3 MB (gzip) of WebAssembly. `@blacklight/physics` holds rigid bodies and loads it.

## The surface

```ts
import { WaterSurface } from '@blacklight/physics/water';

override create() {
  this.water = this.spawn(WaterSurface, {
    y: 420, // the calm water line
    zIndex: 10, // in front of the swimmers
    options: { depth: 300, color: 0x2a9d8f, deepColor: 0x0b3b3c },
  });
}
```

<LiveExample src="water/surface" hint="Click to drop a stone. Change stiffness, spread, the idle waves or the colors in the code." />

`x` / `y` is the left end of the calm line. The water is as wide as the scene and 200 px deep unless `options` says otherwise. An area drawn in a map works too: given a box `hitbox` at spawn, the surface takes its place and size.

Every object with a hitbox that goes through the line faster than 40 px/s makes a wave and throws drops, going in or coming out, in proportion to its speed and width. An object that moves along the line pushes a bow wave. The surface watches how far objects moved, so it does not matter whether a behavior, a tween or Rapier moved them. `detects` limits it to some objects, by name, tag or class, as on any zone.

| Option                   | Default            | Meaning                                                                    |
| ------------------------ | ------------------ | -------------------------------------------------------------------------- |
| `width`, `depth`         | scene width, `200` | Size in px.                                                                |
| `stiffness`              | `12`               | Pull back to the calm line, in 1/s². Lower is slower and larger.           |
| `damping`                | `1.2`              | How fast waves die out, per second.                                        |
| `spread`                 | `260`              | Speed of a wave along the surface, in px/s.                                |
| `spacing`                | `8`                | Distance between two springs, in px.                                       |
| `waves`                  | 2 px, 180 px long  | Idle waves `{ amplitude, length, speed }`, or `false` for a still surface. |
| `splash`                 | `1`                | Height of the waves objects make and number of drops. `0` turns both off.  |
| `maxDrops`               | `160`              | Most drops in the air at once.                                             |
| `color`, `deepColor`     | blues              | Colors at the surface and at the bottom.                                   |
| `bands`                  | smooth             | Number of flat color bands instead of a gradient, for pixel art.           |
| `lineColor`, `lineWidth` | `0xd6efff`, `3`    | The line along the surface; a width of `0` removes it.                     |
| `splashColor`            | `lineColor`        | Color of the drops.                                                        |
| `opacity`                | `0.8`              | Opacity of the water.                                                      |

| Member                              | Meaning                                                                                |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| `configure(options)`                | Changes some options and keeps the others. A new width or spacing calms the water.     |
| `splash(x, speed, width)`           | A splash without an object: an explosion, rain.                                        |
| `disturb(x, speed, reach)`          | Pushes the surface without drops; positive speeds push down.                           |
| `surfaceAt(x)`                      | Height of the surface above `x`, waves included: put a duck on it.                     |
| `onSplash({ object, x, y, speed })` | Called for each splash. Override it in a subclass or assign it, to play a sound.       |
| `onEnter`, `onExit`, `inside`       | Those of `TriggerZone`. The scene's bus also gets `'water-enter'` and `'water-leave'`. |

## Swimming

The `platformer` and `eightDirections` behaviors swim in a `WaterSurface` as in any [`WaterZone`](./water-zones), and follow its waves. `buoyancy`, `drag` and `current` are properties of the zone, next to `options`, because they also apply to water that draws nothing.

```ts
this.spawn(WaterSurface, { y: 420, buoyancy: 0.9, drag: 4, current: { x: 40, y: 0 } });
```

## Floating bodies

A dynamic body of `@blacklight/physics` floats in every water zone of its scene; there is nothing to turn on. Each step the engine cuts the body's collider (box, circle or convex polygon, rotated) along the surface, waves included, and pushes it up by the weight of the water it displaces, at the center of the part under water. That is what makes a plank level out, a boat tilt on a swell and a ball roll.

```ts
import { Sprite } from '@blacklight/core';
import { physics } from '@blacklight/physics';

export default class Raft extends Sprite {
  static override behaviors = [physics.body({ density: 0.4 })];
}
```

<LiveExample src="water/floating" hint="Click to drop a crate. The red boat has ballast, the dark block is denser than the water." />

A body floats when its `density` is below the zone's `buoyancy`, and sinks above it: the share of its area under water is `density / buoyancy`. With the zone's default of `0.85`, a body of the default density `1` sinks slowly, as a character does; a body of `0.4` floats a little less than half under.

| Where            | Property      | Default | Meaning                                                                             |
| ---------------- | ------------- | ------- | ----------------------------------------------------------------------------------- |
| zone             | `buoyancy`    | `0.85`  | Density of the water, in the unit of a body's `density`.                            |
| zone             | `drag`        | `3`     | How fast the water slows bodies down, per second. Light bodies are slowed more.     |
| zone             | `current`     | none    | Velocity of the water in px/s. Floating bodies reach it.                            |
| `WaterSurface`   | `angularDrag` | `drag`  | The same for rotation.                                                              |
| `physics.body()` | `buoyancy`    | `1`     | Multiplier of the push for one body. `0` ignores water.                             |
| `physics.body()` | `ballast`     | `0`     | A weight this many px under the center while in water: the body turns back upright. |

Shape decides how a body floats, as in real water: a plank lies flat, but a square crate with a density between about a fifth and four fifths of the water's turns until it rests on a corner. `ballast: 10` keeps it upright; a boat needs some too.

## Particle fluid

```ts
import { ParticleFluid } from '@blacklight/physics/water';

override create() {
  this.fluid = this.spawn(ParticleFluid, { options: { max: 400, spacing: 12 } });
}

override update() {
  if (this.input.held('confirm')) this.fluid.pour({ x: 320, y: 40, count: 2 });
  if (this.fluid.countIn({ x: 900, y: 480, width: 200, height: 170 }) >= 120) this.win();
}
```

<LiveExample src="water/fluid" hint="Hold the pointer and draw a wall to stop or lead the stream. The cup counts the particles inside it." />

Particles flow down, spread level and fill the shapes they are poured in. They collide with objects whose `collision.solid` is set, with solid tiles and with physics bodies, at the place those have at each step: a moving paddle pushes them. `collision.mask` on the fluid limits it to some collision layers. The fluid lives in a rectangle, `options.width` × `options.height` from its `x` / `y` (the scene by default), and forgets the particles that leave it.

| Option               | Default            | Meaning                                                                                                          |
| -------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `max`                | `600`              | Most particles at once. More than 2000 throws.                                                                   |
| `spacing`            | `10`               | Distance between two particles at rest. 600 particles at 10 px cover about 250 × 250 px; larger ones cover more. |
| `gravity`            | `{ x: 0, y: 980 }` | px/s².                                                                                                           |
| `viscosity`          | `1`                | `0` splashes, `10` is close to honey.                                                                            |
| `color`, `edgeColor` | blue, light blue   | Colors of the fluid and of its edge.                                                                             |
| `quality`            | `'auto'`           | `'smooth'` joins the particles with a filter, `'simple'` draws a disc for each, `'auto'` picks (see below).      |
| `frameBudget`        | `22`               | Mean time between displayed frames, in ms, above which `'auto'` draws simply.                                    |

`pour()` returns how many particles it added: it stops at the cap, and it does not put a particle on top of one that has not moved away yet. `fill(rect)` fills an area at once, `drain(rect)` removes what is inside and `clear()` everything.

### When the device is slow

With `quality: 'auto'`, the fluid measures displayed frames. When 60 of them take longer than `frameBudget` on average, it changes from the smooth drawing to discs for the rest of the scene. **Only the drawing changes.** The number of particles, their movement and the step stay the same on every device, so the fallback cannot desynchronize an online game or make a puzzle behave differently on a phone. `fluid.drawing` tells which one is in use.

The fallback saves GPU time, not the CPU time of the particles. That one depends on `max`: choose it for the slowest device the game supports, from the [benchmark](../benchmarks#water-and-fluid) and a test on that device.

## Online games and snapshots

The surface and the fluid run on the fixed step with the engine's deterministic math. Their whole state (springs, drops, particles) is in [snapshots](./snapshots), so they work in rollback scenes. A snapshot of 600 particles holds 2400 numbers per step; keep `max` low in a rollback game.

Rapier bodies are put back by a snapshot with their position, rotation and speeds, but Rapier's own contact memory is not saved. The replay of a restored scene is close, not bit for bit the same, so bodies still do not belong in rollback scenes.

## Limits

- Water zones are not rotated or scaled: the surface is horizontal. A zone with `points` (a lake of any outline) is cut by its bounding rectangle for buoyancy, and pushes a body when the center of its wet part is inside the outline.
- The surface under a body is a straight line through two points of it. Waves much shorter than the body are averaged.
- A floating body that bobs makes no waves of its own; entering, leaving and moving along the line do. Otherwise it would feed the waves that lift it and never come to rest.
- The fluid does not push objects, float bodies or mix with a `WaterSurface`. Use the surface for things that float.
- Walls have to be thicker than `spacing`, and a fast solid (more than `spacing / 2` per 1/120 s) can pass through particles.
- Pixel hitboxes count as their rectangle for the fluid, one-way platforms do not stop it, and a body with a `shape` of its own but no hitbox is not seen by the fluid or the surface.
- The smooth drawing is a WebGL filter; with Pixi's WebGPU renderer the fluid draws discs.
