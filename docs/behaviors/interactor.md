# interactor

Uses the nearest object in front: open a door, read a sign, talk. Give it to the player, and [`interactable`](./interactable) to what can be used.

```ts
static override behaviors = [behaviors.fourDirections({ speed: 160 }), behaviors.interactor()];
```

| Option    | Default                                | Meaning                                                                                |
| --------- | -------------------------------------- | -------------------------------------------------------------------------------------- |
| `action`  | `interact` if it exists, else `action` | Action that uses the object.                                                           |
| `range`   | `24`                                   | Longest gap between the two hitboxes in px.                                            |
| `arc`     | `120`                                  | Width of the view in degrees.                                                          |
| `facing`  | from the movement behavior             | Function that returns the direction it looks in, as `{ x, y }`.                        |
| `pointer` | `true`                                 | A click or a tap on an object in range uses it, in front or not. `false` turns it off. |

`target` is the object the action would use now, or `undefined`, and `direction` the direction it looks in. Without a `facing` option the direction is the `facing` of `eightDirections`, `fourDirections`, `gridMovement` or `platformer` on the same object, else the last direction it moved in.

List it after the movement behavior: it then looks in the direction of the current step.

## Example

<LiveExample src="behaviors/interactor" hint="Walk up to something and face it: X or Shift uses it. A click works too." />

See [Interactions and zones](../guide/interactions) for how the target is chosen.
