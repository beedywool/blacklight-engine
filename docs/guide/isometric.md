# Isometric maps

A map with `projection: 'isometric'` draws its cells as diamonds. Everything else works as on a square map: solid tiles block, `gridMovement` walks from cell to cell, objects come from the map file. `'staggered'` is the same diamonds laid out in a rectangle, for maps that fill the screen. [`templates/rpg`](./templates#rpg) ends with a battle on an isometric map.

```json
{
  "projection": "isometric",
  "columns": 10,
  "rows": 10,
  "cellWidth": 64,
  "cellHeight": 32
}
```

<LiveExample src="concepts/isometric" hint="Click a cell to walk there, over the stairs to the raised ground. Arrows walk along the diamonds." />

The fields above are part of the [map file](./tilemaps#the-file). `cellHeight` is usually half of `cellWidth`, but any size works. Columns go down to the right, rows down to the left, and the bounding box of the map starts at the position of the layer, as in Tiled.

## Ground and height

On an isometric map an object has a place on the ground, `x` / `y`, and a height above it, `elevation`. Only the drawing moves up with `elevation`: hitboxes, distances, depth and the camera's bounds are measured on the ground, so a character on a hill and one at its foot are compared the same way. The place of an object is between its feet: draw it above its position, or give a sprite an anchor of `{ x: 0.5, y: 1 }`.

The map gives each cell a height with `heights`, and a tile a height of its own with `tileset.heights` (a crate one can stand on). `getHeight(column, row)` is the sum of the two, and `setHeight` changes the ground.

| `TilemapLayer`              | Meaning                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| `cellToScene(column, row)`  | Center of a cell: `{ x, y, elevation }`, to spread into a `spawn`.                               |
| `cellAt(x, y)`              | Cell of a point on the ground: where an object is.                                               |
| `pickCell(x, y)`            | Cell seen at a point: what the pointer is over, heights and sides included. `undefined` outside. |
| `elevationAt(x, y)`         | Height of the ground at a point.                                                                 |
| `cellToScreen(column, row)` | Center of a cell on screen, for an interface drawn over the map.                                 |
| `screenToCell({ x, y })`    | Cell seen at a point of the screen.                                                              |
| `findPath(start, goal)`     | Cells to walk around its solid tiles and cliffs, or `undefined`.                                 |

```ts
const cell = this.map.ground.pickCell(this.pointer.x, this.pointer.y);
if (cell && this.pointer.pressed)
  this.hero.behavior<GridMovement>('gridMovement')!.moveTo(cell.column, cell.row);
```

Use `pickCell` for the pointer and `cellAt` for objects: a cell raised by 32 px is seen 32 px above its place on the ground.

## Walls and characters

A wall must hide who is behind it and be hidden by who is in front. Put the walls and the characters in one scene layer, sorted with `'iso'`:

```ts
export default class Town extends Scene {
  static override layers = ['ground', 'actors'];
  static override layerSort = { actors: 'iso' as const };
}
```

In a sorted layer, the tiles that rise above their cell (taller than it, on raised ground, or with a height) are drawn one by one among the objects; the flat ones stay under everything, drawn in chunks. `"sort": true` on a map layer sorts every tile, `false` none. Keep the flat ground in its own unsorted layer. Ground with cliffs high enough to hide a character goes in the sorted layer too.

A tile is compared by the bottom of its cell and an object by its `y`, so an object on a cell is in front of the tile of that cell. `tileset.sortOffsets` moves the foot of one tile, `sortOffset` that of an object. See [depth sorting](./scenes#depth-sorting) for the whole order.

## Moving

[`gridMovement`](../behaviors/grid-movement) with `map: true` takes the cells, the solid tiles and the heights from the map:

```ts
static override behaviors = [behaviors.gridMovement({ map: true, speed: 5 })];
```

Right goes to the next column, down to the next row. Its `facing` is the direction on screen (`'downright'` for right), which is what [directional animations](./sprites-and-animations#directions-and-fallback) need. A step up or down of more than `maxStep` pixels, half the height of a cell by default, is a cliff.

For free movement, `eightDirections` with `verticalSpeed: 0.5` covers the diamonds at an even pace and `slide: 1` glides along walls. Set the height from the ground in `update()`:

```ts
static override behaviors = [
  behaviors.eightDirections({ speed: 200, verticalSpeed: 0.5, slide: 1 }),
];

override update() {
  this.elevation = this.map.ground.elevationAt(this.x, this.y);
}
```

Solid tiles block with their diamond, or with the polygon in `tileset.shapes`.

## Move ranges and boards

`TileGrid` is the geometry without the drawing, for a battle board, a tool or a test:

```ts
import { TileGrid } from '@blacklight/core';

const board = new TileGrid({
  columns: 8,
  rows: 8,
  cellWidth: 64,
  cellHeight: 32,
  projection: 'isometric',
});
const range = board.findReachable({ column: 2, row: 3 }, 4, (c, r) => this.isWall(c, r));
```

`findReachable(start, budget, blocked, { cost, canStep })` lists the cells that can be reached with what each costs; `findPath` takes the same options. `step(cell, dx, dy)` gives a neighbor, `distance(a, b)` counts steps, `outline(column, row)` gives the corners of a cell.

## Limits

- Heights block `gridMovement` and `findPath`. `move()` and the free movement behaviors only see solid tiles: put a solid tile at a cliff they must not cross.
- `elevationAt` steps from one cell to the next; a ramp is stairs of small steps.
- Objects are compared by one point each. A sprite much wider than a cell can be drawn on the wrong side of a wall it stands beside: split it, or split its footprint over several objects.
- `findPath` of a layer sees the solid tiles of that layer. `gridMovement` sees those of every layer, and solid objects.
- Raised tiles in a sorted layer follow the position and the scale of their map, not its rotation.
- Hexagonal maps are not supported.
