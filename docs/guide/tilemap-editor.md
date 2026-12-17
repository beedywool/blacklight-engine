# Tile map editor

A `.tilemap.json` file opens in the tile map editor of the [VS Code extension](./vscode). It paints layers of tiles, sets what each tile does, and places objects with their properties. [Tilemaps](./tilemaps) describes how a scene shows the file and how the game reads its objects.

## Create a map

Run **Blacklight: New Tile Map**, or right-click `assets/`, `scenes/` or a folder in them. VS Code asks for a name, the image of the tileset, the size of a tile, the layout of the cells and the size of the map. The tile size is read from the name of the image when it holds one (`town@16x16.png`). The new file has a tile layer named `ground` and an object layer named `objects`, and goes next to the code of the scene:

```ts
import { loadTilemap, Scene } from '@blacklight/core';
import town from './town.tilemap.json';

export default class Town extends Scene {
  override create() {
    loadTilemap(this, town);
  }
}
```

The map can use any image of the game. The scene has to load it: keep it in the `assets/` folder of the scene, or name it in `static assets`.

## Paint

Choose a layer, choose tiles in the tileset (drag for several), then paint. A block of tiles is painted as a block, and a stroke repeats it from the cell where it started.

| Tool      | Key | What it does                                                                                      |
| --------- | --- | ------------------------------------------------------------------------------------------------- |
| Brush     | `B` | Paints the chosen tiles. `X` and `Y` flip them, `Z` turns them.                                   |
| Eraser    | `E` | Empties cells. `Alt` erases with the brush, the fill, the rectangle and the line.                 |
| Fill      | `G` | Fills the cells of the same tile that touch each other.                                           |
| Rectangle | `R` | Fills a rectangle, or draws its outline with **Outline only**.                                    |
| Line      | `L` | Draws a straight line.                                                                            |
| Pick      | `I` | Takes tiles of the map as the brush. The right mouse button does the same with the cell under it. |
| Height    | `H` | Raises, lowers or levels the [ground](#ground-height).                                            |

The wheel zooms, `Space` or the middle button pans, `0` fits the map and `1` shows it at 100 %. The toolbar shows or hides the grid, what blocks, and the animations of the tiles, and can dim the other layers.

Every tool works without a mouse. The arrow keys move a cell cursor, `Enter` uses the tool there, and a rectangle or a line is `Enter`, arrows, `Enter`. `Shift` with the arrows paints along the way. `Page Up` and `Page Down` change the layer, `Escape` cancels. In the tileset, the arrows choose a tile and `Shift` extends the choice.

A gesture is one undo step of VS Code, whatever the number of cells. The file can be edited as text at the same time, in a second editor: each follows the other.

## Ground height

`H` edits the height of the ground, for every layer of the map: hills, stairs and cliffs of an [isometric map](./isometric), or platforms seen from above.

- **Raise** and **Lower** change each cell of a stroke once, by **Step** pixels. The step starts at half a cell, the most a character climbs by default (`maxStep` of `findPath`). `Alt` does the opposite.
- **Level** gives the cells of a stroke the height of the one it starts from.
- **Size** is the side of the brush in cells.

The status line shows the height of the cell under the pointer. With the keyboard, `Enter` changes the cell of the cursor and `Shift` with the arrows goes on from there. The heights are written in the `heights` of the file, and removed from it when the whole map is flat again.

## Terrains

A terrain chooses the tile of each cell from its neighbors: paint grass over sand, and the borders and corners come by themselves. Open the **Terrain** tab, type a name, then choose the kind of set the tileset has.

| Set            | Tiles | Looks at                   | For                               |
| -------------- | ----- | -------------------------- | --------------------------------- |
| Blob           | 47    | The four sides and corners | Lawns, roofs, caves               |
| Edges (Wang)   | 16    | The four sides             | Paths, pipes, fences              |
| Corners (Wang) | 16    | The four corners of a cell | A ground that blends into another |

With **Set up tiles**, click the sides of a tile where the terrain goes on, and the middle of a tile to put it in the terrain or take it out. The tab counts the cases that have no tile and lists them: a case without a tile gets the closest one. When the sheet is drawn in the order of the masks, from 0 up, choose its tiles and press **Use the choice in order**. The masks are those of the file format: 1 top, 2 top right, 4 right, 8 bottom right, 16 bottom, 32 bottom left, 64 left, 128 top left.

Several tiles with the same sides are variants. Each cell takes one of them, always the same one for that cell, in proportion to their `weight` in the file. The outside of the map counts as more of the terrain, except with a corner set, where it counts as empty.

## What a tile does

The **Tile** tab edits the tiles chosen in the tileset, one or several at once.

- **Solid** blocks from every side, **One-way** from above only.
- **Shape** makes a solid tile a slope or a part of a tile. **Corners…** gives the corners in px of the tile: `0,16 16,0 16,16`. The shape has to be convex.
- **Animate** takes the chosen tiles as frames of the first one. The speed and the frames are edited on that tile.
- **Height** and **Sort offset** are those of [isometric maps](./isometric).
- **Properties** are read by the game.

These rules belong to the tileset of the file, so they hold in every layer. **Blocks**, in the settings of a layer, makes all of its tiles solid; once a tile of the tileset is set solid or open by hand, the list of the tileset decides instead.

## Objects

An object layer holds points, rectangles, ellipses, polygons, lines and single tiles. Choose a type and a shape, then click a cell, or drag over the cells of an area. A polygon is one click for each corner, then `Enter`. On an isometric map an area takes the shape of the cells it covers.

The types offered are the objects of the game with their public fields, `TriggerZone`, `WaterZone`, `AudioZone` and `spawn` of the engine, and the events of `@blacklight/rpg` when the `package.json` of the game names it. Each property gets a field of its kind: a number, true or false, a list of the allowed values, the scenes of the game, the sounds, or the spawns of the scene a door leads to. A property that is not set shows its default and is not written. Any other type or property can be typed by hand.

`V` selects and `O` places. Drag an object to move it and its corners to change it; double-click a side of a polygon to add a corner and `Alt`-click a corner to remove it. Positions snap to the cells, to half cells, or to whole pixels with `Alt`. With the keyboard, the arrows move the selection, `Ctrl+D` duplicates it and `Delete` removes it.

## The running game

With `blacklight dev` running, the game shows each edit a moment after it is made, before the file is saved. Only the cells and the objects that changed are touched: moving a door leaves the enemies where they are. The toolbar says whether a running game shows the map. A map in the older format with one layer is followed as well, until it is converted.

## Older files

A file with a single tile layer (`tileset` and `tiles` at its root) opens, and stays in that format when it is painted. **Convert to layers** gives it a list of layers, which objects need. The scene then has to show it with `loadTilemap(this, map)` instead of `spawn(TilemapLayer, { map })`.

Only the text of what changed is written: a stroke changes the rows it crosses. Fields the editor does not know are kept.

## Large maps

Measured on the development machine in headless Chromium 1440 × 900, software rendering, with six tile layers.

| Map       | File   | Open, whole map drawn | Drawing a frame while painting | Writing a stroke of 60 cells |
| --------- | ------ | --------------------- | ------------------------------ | ---------------------------- |
| 256 × 256 | 1.3 MB | 0.7 s                 | 0.7 ms, worst 2 ms             | 17 to 42 ms                  |
| 512 × 512 | 5.1 MB | 2.6 s                 | 0.8 ms, worst 2 ms             | 54 to 111 ms                 |

The map appears at once and fills in during that time. Two gestures drop frames: zooming with the wheel (17 ms for the median frame and 75 ms for the worst at 256 × 256), and a terrain rectangle over half of the map (48 ms for the worst frame at 256 × 256, 71 ms at 512 × 512). The figures are the highest of two runs, on a machine that was doing other work.

## Limits

- A map has 4 million cells at most in the editor.
- Heights of the ground are whole pixels, from 0 up.
- A turned object (`angle`) is resized with its fields, not with handles.
- A shape is convex. Split a concave one over several tiles.
- A tile that is animated shows its first frame when a cell is less than 4 px wide on screen.
- The types of `@blacklight/rpg` come from a list in the extension, not from the version installed in the game.
