# Tactics battles

A tactics battle is a [turn-based battle](./rpg-battle) with a board: units stand on cells, walk, and reach only so far. Skills, statuses, elements, AI and results are the same; the board adds movement, ranges and ground. `TacticsView` plays it on a tilemap.

<LiveExample src="rpg/tactics" hint="Pick a blue unit, a cell, then a command. Change the map, the ranges or the terrains in the code." />

## The board

`boardFromTilemap` turns a tile layer into a board: the map you draw is the map you play on. It takes the terrain of each tile number and the terrain of all others.

```ts
import { defineTerrains } from '@blacklight/rpg';
import { boardFromTilemap, createBattle, memberUnit } from '@blacklight/rpg/battle';
import ridge from './ridge.tilemap.json';

const terrains = defineTerrains({
  grass: { name: 'Grass' },
  forest: { name: 'Forest', cost: 2, defense: 25, evasion: 10 },
  spring: { name: 'Spring', heal: 10 },
  rock: { name: 'Rock', cost: 'blocked' },
}); // goes into defineRpg({ …, terrains })

const battle = createBattle(rpg, {
  seed: this.random.int(0, 1e9),
  board: boardFromTilemap(ridge, { 2: 'forest', 3: 'rock', 4: 'spring' }, 'grass'),
  party: [memberUnit(rpg, noor, undefined, { cell: { column: 1, row: 4 } })],
  enemies: [{ enemy: 'moth', cell: { column: 8, row: 3 } }],
});
```

| Terrain field | Meaning                                                                |
| ------------- | ---------------------------------------------------------------------- |
| `cost`        | Movement spent to enter the cell, 1 by default; `'blocked'` is a wall. |
| `defense`     | Percent less damage taken there.                                       |
| `evasion`     | Percent less chance to be hit there.                                   |
| `heal`        | Percent of `maxHp` restored at the start of each turn; negative hurts. |

A unit walks up to its `move` stat, in four directions, through its allies but not through enemies. On a map with cell heights, a step of more than half a cell is a cliff; set `maxStep` on the board for units that climb. Paths come from core's `findPath` and `findReachable`, so they match what `gridMovement` does on the same map.

In a game built on the [RPG kit](./rpg), `rpg.createBattle` takes the party and the bag from the game, and `cells` says where the members start, in the order of the party; those without a cell stay out. `rpg.applyBattle` writes the result back.

```ts
const battle = rpg.createBattle([{ enemy: 'moth', cell: { column: 8, row: 3 } }], {
  board: boardFromTilemap(ridge, { 3: 'rock' }, 'grass'),
  cells: [
    { column: 1, row: 4 },
    { column: 1, row: 5 },
  ],
});
// … TacticsView plays it …
const { levelUps } = rpg.applyBattle(battle.result!);
```

`scenes/throat` of [`templates/rpg`](./templates#rpg) is a whole battle of this kind on an isometric map, with its starting cells drawn in the map.

## Ranges

A skill's `range` counts cells walked without turning back: `{ min: 2, max: 3 }` is a bow that cannot hit next to it. Without a range a skill reaches the next cell, and an `all-` skill reaches everyone. `area: 1` also touches the units around the target. `min` only applies to enemies: an ally can always be helped up close. Both fields are ignored face to face, so one skill serves both views.

## The view

```ts
import { TacticsView } from '@blacklight/rpg/ui';

static layers = ['ground', 'actors'];
static layerSort = { actors: 'y' as const }; // 'iso' on an isometric map

const map = this.spawn(TilemapLayer, { map: ridge, layer: 'ground' });
const view = this.spawn(TacticsView, { battle, map, layer: 'ground', unitLayer: 'actors' });
const result = await view.finished;
```

| Property     | Default     | Meaning                                                                                                        |
| ------------ | ----------- | -------------------------------------------------------------------------------------------------------------- |
| `battle`     | required    | A battle with a `board` of the map's size.                                                                     |
| `map`        | required    | The `TilemapLayer` under it, orthogonal or isometric.                                                          |
| `unitLayer`  | the scene's | Layer of the figures. Sort it by depth so units pass behind walls.                                             |
| `figures`    | pawns       | Spawns the object of a unit, anchored at its feet, and returns it. The view places, moves and fades it.        |
| `onEvent`    | none        | Called before each event is shown: start a walk or attack animation here. A promise holds the next event back. |
| `controller` | the AI      | Who plays the other side, an online `Duel` for instance.                                                       |
| `speed`      | `1`         | Speed of the animations; `0` skips them.                                                                       |
| `summary`    | `true`      | Shows the result before `finished` resolves.                                                                   |
| `minCell`    | `40`        | Smallest height of a cell on screen, in CSS px: the camera zooms in on a phone. `0` leaves the camera alone.   |

With a keyboard or a gamepad, the directions move the cursor, confirm picks a unit, a cell or a target, back takes one step back, and the tab buttons (Q and E, LB and RB) jump to the next unit or target. Confirm on an empty cell offers to end the turn. With a mouse, point and click. With a finger, tap; a first tap on a target shows what the command would do, a second one does it, and dragging moves the map.

A walk is only a proposal until a command is given: back returns the unit to its cell. The player then sees the forecast of a command, with its damage, its chance to hit and the target's affinity, before choosing.

The view moves the scene's camera to keep the cursor and the acting unit in the middle of the screen. The scene should not make it follow something else meanwhile.

## Phases or turns

With a board the default order is `'phases'`: the player moves every unit in any order, then the enemies do. `first: 'enemies'` lets them start. `order: 'speed'` and `order: 'gauge'` work on a board too, one unit at a time. `'rounds'` does not.

An enemy without a target in reach walks toward the nearest one, around walls. Its `ai` table works as face to face, with the conditions and preferences applied to the targets it can reach this turn.

## Online

A `Duel` takes a board and the starting cells of both sides. Both players must pass the same ones.

```ts
const duel = new Duel(match, {
  data: rpg,
  team,
  battle: { board },
  cells: {
    party: [
      { column: 0, row: 2 },
      { column: 0, row: 4 },
    ],
    enemies: [
      { column: 11, row: 2 },
      { column: 11, row: 4 },
    ],
  },
});
const battle = await duel.ready;
this.spawn(TacticsView, { battle, map, controller: duel });
```

## Limits

- A unit takes one cell. Two units never end on the same one.
- Ranges ignore walls and heights: there is no line of sight.
- A unit walks before it acts, not after.
- Staggered maps are refused: rows and columns do not measure distance on them.
- A snapshot restores the battle, the figures and the view within the same run of the game. An online duel cannot go back: its battle is left as it is.
