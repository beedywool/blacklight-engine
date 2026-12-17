# Game state

`game.state` holds the facts of a playthrough that outlive a scene: a bridge that is open, the coins of the player, the chapter reached. It is stored in the [save data](./saves), so it is written and loaded with every slot, and it is part of scene [snapshots](./snapshots), so a rollback rewinds it.

```ts
const { state } = this.game;

state.set('bridge-open', true);
state.add('coins', 5);
if (state.is('bridge-open')) this.spawn('Merchant', { x: 640, y: 400 });
```

<LiveExample src="concepts/game-state" hint="Click the lever and the coins. Enter saves, Backspace loads, Space starts a new game." />

## Names and types

Declare the values once, anywhere in the game. A misspelled name or a value of the wrong type is then a type error; `toggle` and `is` accept only the booleans, `add` only the numbers.

```ts
declare module '@blacklight/core' {
  interface StateValues {
    'bridge-open': boolean;
    coins: number;
    chapter: 'forest' | 'castle';
    party: string[];
  }
}
```

Without the declaration every name is accepted and values are typed as JSON. A package must not declare `StateValues` itself: that would turn strict names on in every game that installs it. It takes a [scope](#scopes) instead.

| Member                          | Meaning                                                                                  |
| ------------------------------- | ---------------------------------------------------------------------------------------- |
| `define(values)`                | Values read while nothing is stored. They are not written to the save.                   |
| `get(key, fallback?)`           | The value, else the default given to `define`, else `fallback`.                          |
| `set(key, value)`               | Stores a value: anything JSON can hold.                                                  |
| `is(key)`, `toggle(key)`        | `true` when a switch is on; flips it and returns its new value.                          |
| `add(key, amount = 1)`          | Adds to a counter that starts at 0 and returns it.                                       |
| `has(key)`, `delete(key)`       | Whether a value is stored (defaults do not count); forgets it, back to the default.      |
| `entries()`                     | Every stored value by name.                                                              |
| `watch(key, listener)`          | Calls `listener(value, change)` on each change of one value. Returns a function to stop. |
| `events.on('change', listener)` | The same for every value: `{ key, value, previous, cause }`.                             |
| `scope(prefix)`                 | A part of the store with its own names.                                                  |

Values are replaced, never changed in place: `state.set('party', [...party, 'bob'])`. Writing into the array that `get` returned emits no event and changes the snapshots that hold it.

## Following changes

A change event is sent when a value really changes; setting what is already there sends nothing. `cause` is `'set'` for the game's own writes, `'load'` after `save.load()` or `save.reset()`, and `'restore'` after a snapshot. An interface that listens is right in the three cases, so show the value from the event and keep sounds and rewards for `cause === 'set'`.

```ts
this.listen(this.game.state.events, 'change', ({ key, value, cause }) => {
  if (key === 'coins') this.label.text = String(value);
  if (key === 'coins' && cause === 'set') this.audio.play('coin');
});
```

`watch` returns its own stop function; `listen` ends with the scene or the object that called it.

## Scopes

```ts
const doors = this.game.state.scope<Record<string, boolean>>('door');
doors.set('cellar', true); // stored as "door:cellar"
```

A scope reads and writes the same store with its prefix added to each name, so two systems cannot overwrite each other's values. Its `events` are those of the whole store, with full names; its `watch` uses its own names.

## Saves and snapshots

The values live in `game.save.data` under `$state`. They follow the version and the migrations of the save: a migration that renames a value edits `data.$state`. Saves written before the game used `game.state` load with nothing stored, and the defaults of `define` apply.

`scene.restore(snapshot)` brings the values back as they were. To bring back a room the player left earlier, and keep what happened since, leave them out:

```ts
this.restore(room, { state: false });
```

## Limits

- The store belongs to the running game, not to a scene: two hosted scenes share it.
- Values are JSON. An object of the game, a `Map` or a function throws, with the path of the value in the message.
- Online, only changes made in the simulation are the same for every player. A value set from a click in the interface reaches the other players through an input, like everything else.
