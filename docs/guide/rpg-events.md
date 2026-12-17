# Maps, events and people

Signs, chests, doors and people are objects in the object layers of a `.tilemap.json`. Their `type` and `properties` say what they do: placing a chest takes no code. When data is not enough, an object names a script, an async TypeScript function.

<LiveExample src="rpg/village" hint="Arrows walk, Enter talks and opens, Escape is the menu. The sign, the chests, the doors and Pip are data; Orla has a script." />

## Map objects

```json
{
  "id": 7,
  "type": "Chest",
  "name": "chest-by-the-mill",
  "shape": "tile",
  "tile": 7,
  "x": 480,
  "y": 224,
  "width": 32,
  "height": 32,
  "properties": { "item": "potion", "count": 2, "openTile": 8 }
}
```

`name` identifies the object in the save. Give one to every chest and to every event that happens once: without it the save uses the numeric `id`, and renumbering the objects would close chests again.

| Type        | What it does                                                  | Main properties                                                       |
| ----------- | ------------------------------------------------------------- | --------------------------------------------------------------------- |
| `Spawn`     | Where the hero arrives. The one named `start` is the default. | `facing`                                                              |
| `Sign`      | Shows a text.                                                 | `text`, `speaker`                                                     |
| `Chest`     | Gives what it holds once, and stays open.                     | `item`, `count`, `money`, `openTile`, `openAnimation`                 |
| `Door`      | Goes to another map, or elsewhere in this one.                | `to` (a scene), `spawn`, `trigger`, `key`, `takeKey`, `text`, `sound` |
| `Npc`       | Someone to talk to, who can walk.                             | `text`, `script`, `shop`, `speaker`, `portrait`, `movement`           |
| `SavePoint` | Opens the save screen.                                        | `heal`                                                                |
| `Event`     | Runs a script.                                                | `script`, `trigger`, `once`, `solid`                                  |
| `Area`      | A place an `Npc` wanders in.                                  |                                                                       |
| `Route`     | The way an `Npc` walks, as a polyline or a polygon.           |                                                                       |

Everything the hero can use also takes these:

- `object`: the game object drawn there, by name. An object of shape `tile` shows its tile instead; other shapes are invisible without `object`.
- `solid`: whether it blocks the way. Signs, chests, people and save points do.
- `if` and `unless`: a value of [`game.state`](./game-state). The object is there only while `if` is set, and only while `unless` is not. It comes and goes as soon as the value changes.
- `range`: the longest gap in px from which the action reaches it, 24 by default.

`RPG_MAP_OBJECTS` holds every type and property with its default, for tools. A property that names an item, a script or a place that does not exist stops the map at start, with the object in the message.

A locked door blocks the way until the party has its `key`. Pressing the action in front of it says `text`, or opens it when the key is in the bag. A chest whose content does not fit in the bag stays closed.

## Scripts

A script takes what it needs from its context and awaits what takes time.

```ts
import { defineScripts } from '@blacklight/rpg';

export const scripts = defineScripts({
  miller: async ({ say, choose, give, flag, setFlag, move }) => {
    if (flag('met-miller')) return say('Mind the wheel.');
    await say('New here? Are you hungry?');
    const answer = await choose({ yes: 'Starving', no: 'Not at all' }, { cancel: 'no' });
    if (answer === 'yes') await give('bread');
    setFlag('met-miller');
    await move('self', 'left', 2);
  },
});
```

Write them in `scripts` of the config, for every map, or in `startMap(this, { scripts })` for one. `map.run(script)` runs one from code.

| Helper                                               | What it does                                                                                                    |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `say(text, { speaker, portrait, values })`           | Shows a text or a translation key until the player moves on.                                                    |
| `choose({ yes: 'Yes', no: 'No' }, { cancel })`       | Offers answers, resolves with the name of one. With a list, with its index.                                     |
| `story(ink, { path, vars })`                         | Plays an [Ink](./ui-dialogue) story to its end.                                                                 |
| `give`, `take`, `giveMoney`, `recruit`, `heal`       | Changes the party and says so; `{ quiet: true }` does not. `take` resolves with `false` when there are too few. |
| `flag`, `setFlag`, `count`                           | Switches and counters of `game.state`.                                                                          |
| `startQuest`, `advance`, `complete`, `fail`          | [Quests](./rpg-quests).                                                                                         |
| `goto(map, spawn)`                                   | Goes to another map. The script ends there.                                                                     |
| `move(who, cell)`, `move(who, 'left', 3)`            | Walks someone, around what is in the way. Resolves with `false` when the way is blocked.                        |
| `face(who, 'up')`, `face('self', 'hero')`            | Turns someone.                                                                                                  |
| `wait(ms)`, `fade('out')`, `fade('in')`, `playSound` | Staging.                                                                                                        |
| `startBattle(['moth', 'moth'], { canLose })`         | A battle, its result written to the party. Resolves with the result.                                            |
| `openShop`, `openMenu`, `openSave`                   | Opens a window and waits until it closes.                                                                       |

`who` is `'hero'`, `'self'` for the object of the event, the name of a map object, or any object of the scene. `scene`, `game`, `rpg`, `state`, `event` and `hero` are in the context too, for the rest.

A story calls the same things through `EXTERNAL` functions: `flag`, `set_flag`, `count`, `give`, `take`, `money`, `quest`, `start_quest`, `advance_quest` and `complete_quest`.

## Triggers

| `trigger`  | When it runs                                                               |
| ---------- | -------------------------------------------------------------------------- |
| `interact` | The action, in front of it.                                                |
| `touch`    | The hero walks in. Arriving on it, from a door or a save, does not count.  |
| `auto`     | As soon as the object is there. The hero waits, as in a scripted scene.    |
| `parallel` | The same, while the hero stays free: a lamp that blinks, a voice far away. |

`interact`, `touch` and `auto` scripts hold the hero, one at a time; the next waits for its turn. A `parallel` script that shows a window holds the hero as long as the window is open. An `auto` event runs once per visit: combine it with `once`, or with `unless` and a flag the script sets, to run it once in the game.

## What stops a script

| What happens            | The script                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| The game is paused      | Waits. `wait`, `move` and `fade` count game time.                                                            |
| The scene ends          | Stops where it waits. Its promise never settles and nothing after it runs, so it cannot act on the next map. |
| A snapshot is restored  | Stops, and its window closes. `auto` and `parallel` events that had not ended start over.                    |
| The map is hot reloaded | The same: the new code runs from the start of the event.                                                     |
| It throws               | The hero is released, and the error reaches the console with the name of the event.                          |

What a script changed before it stopped stays changed. So give before you flag, and do both without an `await` that shows something in between, when a reload in the middle must not count twice.

## People who walk

An `Npc` with `movement: "wander"` walks around its place, at most `radius` cells away, or inside the `Area` it names. With `"route"` it follows the corners of a `Route`, finding its way around walls. Both stand still while a script holds the hero, and turn to the hero when spoken to.

The same movements are behaviors, for objects you spawn yourself. They need core's [`gridMovement`](../behaviors/grid-movement), and draw their steps from `scene.random`: the same seed walks the same way.

```ts
static override behaviors = [
  behaviors.gridMovement({ map: true, speed: 2, controlled: false }),
  rpgBehaviors.wander({ radius: 3, pause: 900 }),
];
```

<LiveExample src="rpg/npcs" hint="Three hens wander in the pen, the guard walks his round." />

## Limits

- Everything on the map walks on the grid, one cell at a time, and blocks whole cells.
- A script that was interrupted by a save or a snapshot does not resume in its middle.
- Behaviors that `startMap` gave to an object are part of the map. An object destroyed and created again by a snapshot starts its walk over from its place.
