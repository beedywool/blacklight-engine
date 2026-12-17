# Water zones

A `WaterZone` is an area of water. The `platformer` and `eightDirections` behaviors swim in it; other moving objects are slowed, carried by the current and pushed up. It draws nothing: place it over the water of the map.

```ts
import { WaterZone } from '@blacklight/core';

this.spawn(WaterZone, {
  x: 400,
  y: 500,
  hitbox: { type: 'box', width: 600, height: 220 },
  current: { x: 40, y: 0 },
});
```

<LiveExample src="concepts/water" hint="Run into the pool. Arrows swim, Space strokes, and jumps out when the head is above the water." />

| Property   | Default          | Meaning                                                                                                   |
| ---------- | ---------------- | --------------------------------------------------------------------------------------------------------- |
| `buoyancy` | `0.85`           | Share of gravity taken away from an object fully under water. Below 1 it sinks slowly, above 1 it floats. |
| `drag`     | `3`              | How fast the water stops movement: share of the speed lost per second.                                    |
| `current`  | `{ x: 0, y: 0 }` | Speed in px/s at which it carries what is in it.                                                          |
| `gravity`  | `0`              | Gravity in px/s² that the buoyancy works against, for objects that fall by their own `velocity`.          |

It is a [`TriggerZone`](./interactions#zones): `detects`, `inside`, `points`, `onEnter` and `onExit` work the same, and a [map](./tilemaps#objects) can hold one as an object of type `WaterZone` with these properties.

Between the surface and the moment an object is fully under, the effects are in proportion to its depth, so a floating object settles with a part of it above the water. `surface` is the height of the water, the top edge of the zone, and `depthOf(object)` how much of an object is under it, from 0 to 1.

## Swimming

`platformer` swims once half of the hitbox is under water: left and right move at the swimming speed, up and down swim, and the jump action is a stroke. With the head above the surface it jumps out.

```ts
behaviors.platformer({ swim: { speed: 240, stroke: 320, jump: 900 } });
```

Its `swimming` is `true` meanwhile, and `state` keeps its four values: `this.play(move.swimming ? 'swim' : move.state)`. `swim: false` only lets the object sink and drift. The options are on the [platformer](../behaviors/platformer#water) page.

Seen from above, `eightDirections` and `fourDirections` swim when the middle of the hitbox is in the water, at half their speed unless `swim: { speed }` says otherwise.

## Going in and out

The scene's [event bus](./time-and-events) tells when any object goes in or out, and `waterOf(object)` gives the water an object is in now:

```ts
this.listen(this.events, 'water-enter', ({ object, water }) => {
  this.spawn('Splash', { x: object.x, y: water.surface });
});

const water = waterOf(this); // { zone, depth, covers } or undefined
if (water && water.depth === 1) this.air -= this.game.time.dt;
```

## Limits

- The surface is horizontal: the top edge of the zone's bounds. Inside a zone that is turned or has an uneven top, depth is still measured from there.
- An object moved by another behavior (`gridMovement`, `pathFollow`, `bullet`…) is reported in and out, and is not slowed or carried.
- Rapier bodies are not moved by `WaterZone` itself; `@blacklight/physics` handles them.
- In two overlapping zones, a swimmer follows the one it is deeper in. An object moved by its `velocity` gets the effects of both.
