# interactable

Lets an object be used by the one with the [`interactor`](./interactor) behavior: a door, a sign, a chest, a character.

```ts
static override behaviors = [
  behaviors.interactable({
    onInteract: (door) => (door as Door).open(),
    onFocus: (door) => (door.tint = 0xffffaa),
    onBlur: (door) => (door.tint = 0xffffff),
  }),
];
```

| Option       | Default                       | Meaning                                                    |
| ------------ | ----------------------------- | ---------------------------------------------------------- |
| `onInteract` | required                      | Called with the object and the one that uses it.           |
| `onFocus`    | none                          | It became what the action would use: show a prompt.        |
| `onBlur`     | none                          | It no longer is.                                           |
| `range`      | the `range` of the interactor | Reach of this object in px: a small lever, a long counter. |

An object without a hitbox is reached from its position. Set the behavior's `enabled` to `false` for something that cannot be used any more, such as an empty chest; `interact(by)` uses the object from code.

## Example

<LiveExample src="behaviors/interactable" hint="Arrows move, X or Shift opens the chest that lights up. The last one is reached from farther away." />
