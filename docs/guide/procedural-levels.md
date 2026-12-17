# Procedural levels

`@blacklight/procgen` makes levels from a recipe and a seed: rooms and corridors, caves, or rooms you drew joined in a new order. The result is a map like any other, shown by [`loadTilemap`](./tilemaps). Every level is walked through before you get it: each room can be reached, and the key of a locked door is never behind it.

```sh
pnpm blacklight add @blacklight/procgen
```

<LiveExample src="concepts/procedural-levels" hint="Arrows move, Enter makes the next level." />

```ts
import { Scene, loadTilemap } from '@blacklight/core';
import { generateLevel } from '@blacklight/procgen';
import vault from './vault.procgen.json';

export default class Vault extends Scene<{ seed: string }> {
  create({ seed }: { seed: string }) {
    const level = generateLevel(vault, { seed });
    const map = loadTilemap(this, level.map);
    this.camera.bounds = map.area;
  }
}
```

The same seed gives the same level on every machine and in every browser, so a seed is all there is to save, to share, or to send to the other players of an online game. It can be a number or any text: today's date makes a daily level. `1` and `'1'` are the same seed.

## The recipe

A recipe is a `.procgen.json` file, checked by a JSON Schema in editors, or an object written in code.

```json
{
  "generator": "rooms",
  "columns": 60,
  "rows": 40,
  "rooms": [8, 12],
  "locks": 1,
  "tiles": {
    "tilesets": [{ "image": "dungeon", "tileWidth": 16, "tileHeight": 16 }],
    "floor": [1, 2],
    "wall": 5
  },
  "objects": [
    { "type": "Hero", "at": "start" },
    { "type": "Stairs", "at": "exit" },
    { "type": "Key", "at": "key" },
    { "type": "Gate", "at": "lock" },
    { "type": "Slime", "at": "rooms", "count": [0, 3], "from": 2 }
  ]
}
```

| Field                     | For          | What it does                                                                                             |
| ------------------------- | ------------ | -------------------------------------------------------------------------------------------------------- |
| `generator`               |              | `rooms`, `cave` or `joined`                                                                              |
| `columns`, `rows`         | rooms, caves | Size in cells. Joined rooms take the size they need.                                                     |
| `rooms`                   | all          | How many, or `[least, most]`. For a cave, how many chambers at least.                                    |
| `roomWidth`, `roomHeight` | rooms        | Size of a room in cells, or `[least, most]`                                                              |
| `corridor`                | rooms        | Width of the corridors, 1 to 3 cells                                                                     |
| `rock`                    | caves        | Part of the cells that start as rock: 0.3 is open, 0.55 narrow                                           |
| `locks`                   | all          | Locked doors. The level needs more rooms than locks.                                                     |
| `loops`                   | all          | Chance, 0 to 1, of a second way between neighbors. At 0 there is a single way from one place to another. |
| `tiles`                   | rooms, caves | How it is drawn: see below                                                                               |
| `objects`                 | all          | What to place: see below                                                                                 |
| `properties`              | all          | Properties of the map                                                                                    |

When nothing fits after 80 attempts, `generateLevel` throws an error that says what to change: a larger map, fewer rooms, fewer locks.

## Tiles

`floor` and `wall` take a tile number, a list to choose from at random, or the name of a [terrain](./tilemap-editor#terrains) of a tileset: its borders and corners then come by themselves. Wall tiles have to be in the `solid` list of their tileset, or in no list at all when the tileset has none.

`wallThickness` keeps that many cells of wall around the floor and leaves the rest empty. With `"projection": "isometric"`, `wallHeight` raises the walls by that many pixels.

## Objects

Each rule places map objects of one `type`: a class of the `objects/` folder, or a word handled by the [`on` option of `loadTilemap`](./tilemaps#objects). Two objects never share a cell.

| `at`        | Where                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------- |
| `start`     | Where the level begins                                                                   |
| `exit`      | In the room furthest from the start, behind the last lock                                |
| `key`       | One for each lock, with the property `lock`                                              |
| `lock`      | On each locked door, as an area that covers it, with the same `lock`                     |
| `door`      | On each doorway without a lock                                                           |
| `rooms`     | In every room but the first: `count` in each, with a `chance`, `from` so many rooms away |
| `corridors` | `count` in all                                                                           |
| `dead-ends` | In the rooms with one way in: a place for chests                                         |

`name` names the first object of a rule, and `properties` are given to each.

## Rooms drawn by hand

With the generator `joined`, rooms are maps made in the [tile map editor](./tilemap-editor). They are placed side by side so that their openings meet, and an opening left over is closed with the tiles beside it.

```json
{
  "generator": "joined",
  "templates": ["./rooms/*.tilemap.json"],
  "rooms": [8, 12],
  "locks": 1
}
```

```ts
const templates = import.meta.glob('./rooms/*.tilemap.json', { eager: true, import: 'default' });
const level = generateLevel(keep, { seed, templates });
```

In each room, place an object of type `connector` on every cell of the edge that leads out. An area drawn over several cells makes a wide opening. The property `kind` limits what it meets: a `river` only joins a `river`. Objects of type `spot` named `start`, `exit` or `key` say where those go; without one, a free cell near the middle is used. Every other object of the room is copied into the level.

| Map property | What it does                                                         |
| ------------ | -------------------------------------------------------------------- |
| `role`       | `start` or `exit`: the level begins or ends with one of these rooms  |
| `weight`     | How often the room is chosen. 2 is twice as often as 1, the default. |
| `max`        | How many times at most in a level                                    |

Rooms can use different tilesets; their cells must have the same size. Give the rooms two openings or more on average, or the level runs out of places to grow.

## What the level knows

`generateLevel` returns the map and what it is made of:

- `rooms`: place, size, `center`, `role`, `distance` from the start in rooms, number of `locks` before it, and the rooms it leads `to`. `distance` is a difficulty that rises by itself.
- `doors` and `keys`, with their cells.
- `cells`: wall, room, corridor or door for each cell, for a minimap.
- `start` and `exit`.

A game that changes a level afterwards can call `checkLevel(level)`: it returns a sentence for each thing that cannot be reached any more, and an empty list when all is well.

## Preview in VS Code

Opening a `.procgen.json` file shows the level with a seed field, its ways, locks, keys and objects. The fields on the left change the recipe, one undo step each, and the level follows. It runs the generator of the game: the seed you like there gives the same level in the game. Tiles and objects are written in the text of the file, opened with **Reopen Editor With… → Text Editor**.

## Limits

- Levels are seen from above: there is no generator for platformers, where a jump has to be possible.
- A level is made in one go, within a frame for small maps and in 10 to 120 ms for 60 × 40 cells. Make it during a transition. There are no endless maps.
- A change of version can change the level a seed gives. Save the map itself when a player keeps a level for long.
- Staggered maps are refused.
