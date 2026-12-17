# gridMovement

Moves cell by cell, for puzzle games, tactics and roguelikes. The object stays on cell centers.

```ts
static override behaviors = [behaviors.gridMovement({ cellSize: 32, speed: 8 })];

// later: walk to a cell along the shortest path
this.behavior<GridMovement>('gridMovement')!.moveTo(12, 4);
```

On a tilemap, `map: true` takes the cells from it, whatever its [projection](../guide/isometric), with its heights:

```ts
static override behaviors = [behaviors.gridMovement({ map: true, speed: 5 })];
```

| Option       | Default                       | Meaning                                                                      |
| ------------ | ----------------------------- | ---------------------------------------------------------------------------- |
| `cellSize`   | required without `map`        | Cell size in px, or `{ width, height }`.                                     |
| `map`        | none                          | `true` for the first `TilemapLayer` of the scene, or the name or tag of one. |
| `maxStep`    | half a cell height            | With `map`: highest step up or down between two cells, in px.                |
| `speed`      | `6`                           | Cells per second.                                                            |
| `diagonal`   | `false`                       | Allow diagonal steps in `moveTo` paths.                                      |
| `actions`    | `left`, `right`, `up`, `down` | Actions read while idle.                                                     |
| `controlled` | `true`                        | Read input; set `false` for objects moved only by `moveTo`.                  |

`cell` is the cell the object is in or heading to, `moving` is `true` while a step or a path is in progress, `path` lists the cells still to walk, `facing` is the last direction walked or tried, on screen, and `isBlocked(column, row)` tests a cell against solids. `place(column, row)` puts the object on a cell at once. `moveTo(column, row)` finds a path with A* and returns `false` when the cell cannot be reached. The `findPath(start, goal, blocked, { diagonal, maxNodes })` function behind it is exported for other uses; it explores at most 5000 cells by default. It also takes `cost(column, row)` for slow ground (1 or more) and `canStep(from, to)` for what can only be crossed one way; `findReachable(start, budget, blocked, options)` lists every cell within a move range.

With `map`, the edges of the map, the solid tiles of every layer, solid objects and steps higher than `maxStep` block, and so does a cell that another solid walker is entering. `elevation` follows the ground from one cell to the next, and each cell takes the same time whichever way it is crossed.

`gridMovement` sets `x` / `y` directly: it does not slide along walls, it refuses to enter a blocked cell.

## Example

<LiveExample src="behaviors/grid-movement" hint="Arrows step one cell; click a cell to walk there along the shortest path." />

## Limits

- It sets `x` / `y` directly: it refuses to enter a blocked cell instead of sliding along walls.
