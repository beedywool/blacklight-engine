# Interactions and zones

Two questions come up in every game with a world to walk in: what is the player about to use, and where is the player. The `interactor` and `interactable` behaviors answer the first, `TriggerZone` the second. Both use the hitboxes of the [collision world](./collisions).

## Using what is in front

```ts
import { Sprite, behaviors } from '@blacklight/core';

export class Hero extends Sprite {
  static override behaviors = [behaviors.fourDirections({ speed: 160 }), behaviors.interactor()];
}

export class Chest extends Sprite {
  static override collision = { solid: true };
  static override behaviors = [
    behaviors.interactable({ onInteract: (chest) => (chest as Chest).play('open') }),
  ];
}
```

<LiveExample src="behaviors/interactor" hint="Walk up to something and face it: X or Shift uses it. A click works too." />

Each step the interactor picks one target: the nearest usable object whose hitbox is within `range` and inside its field of view. Between two at the same distance it takes the one straight ahead, then the one spawned first, so the choice never flickers. The target receives `onFocus`, and `onBlur` when it stops being the target, which is where a prompt is shown and hidden. Pressing the action calls `onInteract(object, by)`.

The action is `interact` when the game declares one in its [input config](./input), else the default `action` (X, Shift, the pad's X button). A click or a tap on an object within range uses it too, in front or not.

The options are on the pages of [`interactor`](../behaviors/interactor) and [`interactable`](../behaviors/interactable).

## Zones

A `TriggerZone` is an object without a drawing that reports who goes in and out.

```ts
import { TriggerZone } from '@blacklight/core';

this.spawn(TriggerZone, {
  x: 400,
  y: 200,
  hitbox: { type: 'box', width: 120, height: 80 },
  detects: 'Hero',
  onEnter: () => void this.goto('cave'),
});
```

<LiveExample src="concepts/zones" hint="Arrows move. The room lights up while the ball is in it; the red pad counts every step spent on it." />

| Member           | Meaning                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------- |
| `hitbox`         | Shape of the zone, as for any object.                                                                    |
| `points`         | Corners `[x, y]` of an outline around its position, instead of `hitbox`. It may be concave.              |
| `detects`        | Object name, tag or class, or a list of them. Without it, every object with a hitbox except other zones. |
| `onEnter(other)` | Called once when an object comes in.                                                                     |
| `onStay(other)`  | Called every step the object is in the zone, starting one step after `onEnter`.                          |
| `onExit(other)`  | Called once when it goes out, is destroyed (`other.alive` is then `false`) or loses its hitbox.          |
| `inside`         | Objects in the zone, the first to come in first.                                                         |
| `covers(point)`  | `true` when a point of the scene is in the zone.                                                         |
| `touches(shape)` | `true` when a shape in scene coordinates touches it.                                                     |

The callbacks can be given at spawn, or written as methods of a subclass placed in `objects/`, which is also what a [map](./tilemaps#objects) can spawn:

```ts
export default class Spikes extends TriggerZone {
  static override detects = 'Hero';

  override onStay(other: GameObject) {
    (other as Hero).hurt(1);
  }
}
```

Zones are checked at the end of the step, after every object has moved, in spawn order. `inside` is part of [snapshots](./snapshots): after a restore, an object that was in the zone does not enter it again.

`onExit` is not `onLeave`, which every object already has for leaving the [scene bounds](./collisions#collision-callbacks).

## Limits

- Callbacks given at spawn are functions and are not written to snapshots. A zone destroyed and then re-created by a restore has only those of its class: write a subclass for zones that can be destroyed in a game with rollback.
- The field of view is measured from the middle of the hitbox to the nearest point of the other one; walls in between do not hide a target.
- Clicks are local to one player. Online, give `pointer: false` and use the action, which is sent to the others.
