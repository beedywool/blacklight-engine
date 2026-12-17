# Tilemaps

A map is a grid of tiles drawn from one or several images, with objects placed on it: spawn points, doors, areas. It lives in a `.tilemap.json` file, drawn in the [tile map editor](./tilemap-editor) of the VS Code extension, imported from [Tiled](#tiled) or [LDtk](#ldtk), or written by hand, and `loadTilemap` shows it.

```ts
import { Scene, loadTilemap } from '@blacklight/core';
import town from './town.tilemap.json';

export default class Town extends Scene<{ door?: string }> {
  static override layers = ['ground', 'actors', 'roofs'];
  static override layerSort = { actors: 'y' as const };

  override create({ door = 'start' }: { door?: string } = {}) {
    const map = loadTilemap(this, town);
    const hero = this.spawn('Hero', { ...map.find(door)!.placement });
    this.camera.follow(hero);
    this.camera.bounds = map.area;
  }
}
```

<LiveExample src="concepts/map-objects" hint="The walls, the coins, the exit and the guard's route all come from room.tilemap.json." />

Each tile layer becomes a [`TilemapLayer`](./objects#tilemaplayer) in the scene layer of the same name, or the one named by its `layer`, or the default one. The images of the tilesets are normal assets and must be loaded with the scene: put them in its `assets/` folder or in `static assets`.

For isometric maps, heights and picking, see [Isometric maps](./isometric). A level with a single tile layer can stay in the smaller format shown with `spawn(TilemapLayer, { map })`.

## Objects

An object of the map has a `type`, which says what it is, and may have a `name`, which says which one it is. `loadTilemap` does the first of these that applies:

1. it calls `on[type]`, when the options have it;
2. it spawns the game's object of that name (`objects/door/door.object.ts` is `Door`), a `TriggerZone`, a `WaterZone` or an `AudioZone`. The object is placed at the center of the shape, its properties are set from `properties`, its name becomes a tag, and the shape becomes its hitbox when its class has none;
3. it draws it, when it is a tile without a type: a tree or a lamp placed by hand, as a `MapTile`;
4. it leaves it in `map.objects`, for the game to read.

```ts
const map = loadTilemap(this, town, {
  on: {
    Door: (door) =>
      this.spawn(TriggerZone, {
        ...door.placement,
        hitbox: door.hitbox,
        detects: 'Hero',
        onEnter: () => void this.goto('town', { door: String(door.properties.to) }),
      }),
  },
});
const route = map.find('guard-round')!.points;
```

`placement` holds `x`, `y`, `elevation`, `rotation` and `layer`: spread it into a `spawn`. A type that resembles the name of an object of the game without being one is reported in the console with the closest name.

| `map.`       | Meaning                                                         |
| ------------ | --------------------------------------------------------------- |
| `ground`     | The first tile layer: cells, heights, paths.                    |
| `layers`     | `Map` of every tile layer by name.                              |
| `area`       | Rectangle of the map in the scene, for `camera.bounds`.         |
| `objects`    | Every object of the file, spawned or not.                       |
| `find(what)` | First object with that name, else with that type.               |
| `spawned`    | `Map` from the id of a map object to the object spawned for it. |
| `properties` | Custom properties of the map.                                   |

| Map object                    | Meaning                                                                 |
| ----------------------------- | ----------------------------------------------------------------------- |
| `id`, `name`, `type`, `layer` | As in the file; `''` without a name or a type.                          |
| `x`, `y`, `elevation`         | Center in the scene, on the ground, and the height of the ground there. |
| `cell`                        | Cell of the center.                                                     |
| `width`, `height`, `angle`    | Size, and rotation in degrees.                                          |
| `shape`                       | `point`, `rectangle`, `ellipse`, `polygon`, `polyline` or `tile`.       |
| `points`                      | Corners in the scene of a polygon or a polyline: a patrol route.        |
| `hitbox`                      | Its area as a hitbox around its center.                                 |
| `properties`                  | Custom properties.                                                      |

`loadTilemap(scene, map, { at: { x, y } })` places the map elsewhere than at the origin, and `{ spawn: false }` reads the objects without creating any.

## The file

```json
{
  "columns": 3,
  "rows": 2,
  "cellWidth": 16,
  "cellHeight": 16,
  "tilesets": [{ "image": "town", "tileWidth": 16, "tileHeight": 16, "solid": [2] }],
  "layers": [
    { "type": "tiles", "name": "ground", "tiles": [1, 1, 2, 1, 1, 2] },
    {
      "type": "objects",
      "name": "things",
      "objects": [{ "id": 1, "name": "start", "type": "spawn", "x": 8, "y": 24 }]
    }
  ]
}
```

The JSON Schema is `@blacklight/core/schema/tilemap.schema.json`; naming it in a `$schema` field gives completion in an editor.

| Map field                     | Meaning                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------- |
| `columns`, `rows`             | Size in cells.                                                                         |
| `cellWidth`, `cellHeight`     | Size of a cell in pixels. Tiles may be taller: they stand on the bottom of their cell. |
| `projection`                  | `orthogonal` (default), `isometric` or `staggered`.                                    |
| `staggerAxis`, `staggerIndex` | Staggered maps, as in Tiled: `y` / `x`, `odd` / `even`.                                |
| `tilesets`                    | List of tilesets.                                                                      |
| `layers`                      | Layers, back to front.                                                                 |
| `heights`                     | Height of the ground of each cell in pixels, shared by the tile layers.                |
| `properties`                  | Custom properties.                                                                     |

A tile layer has `tiles`, one number per cell, row by row; 0 is empty. The optional fields of a layer are `layer` (scene layer), `visible`, `opacity`, `offsetX`, `offsetY`, `properties`, `solid` (every tile blocks, unless its tileset lists the solid ones) and `sort` (see [Isometric maps](./isometric#walls-and-characters)).

Tiles are numbered across tilesets: each tileset has a `firstTile`, 1 for the first one. Everything a tileset says about its tiles uses its own numbers, from 1 for the top left one, so a tileset can be moved to another map as it is.

| Tileset field                      | Meaning                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| `image`, `tileWidth`, `tileHeight` | Image key or path, and the size of a tile.                                     |
| `name`                             | Name shown in the editor.                                                      |
| `firstTile`                        | Number of its first tile in the map. Default 1.                                |
| `margin`, `spacing`                | Pixels around the image and between tiles.                                     |
| `offsetX`, `offsetY`               | Pixels its tiles are drawn to the right and lower.                             |
| `solid`, `jumpThru`                | Tiles that block, and tiles solid from above only.                             |
| `shapes`                           | Solid tiles that are not rectangles: tile → convex corners in tile pixels.     |
| `animated`                         | Tile → `{ frames, fps }`.                                                      |
| `heights`                          | Tile → height in pixels of what stands on it: a block of 16 px can be climbed. |
| `sortOffsets`                      | Tile → pixels below its default foot, for depth sorting.                       |
| `properties`                       | Tile → custom properties, read with `layer.getTileProperties(column, row)`.    |
| `terrains`                         | Rules for painting terrain in the editor. The engine does not read them.       |

A terrain is `{ name, color, mode, tiles: [{ tile, mask, weight }] }`. `mask` adds up the neighbors of the same terrain that the tile fits: 1 top, 2 top right, 4 right, 8 bottom right, 16 bottom, 32 bottom left, 64 left, 128 top left. `mode` says which ones count: `edge` for the four sides, `corner` for the four corners, `blob` for both, a corner counting only between two set sides.

Object positions are pixels from the top left corner of the map, on the ground, in every projection. `x` / `y` is the top left corner of a rectangle, an ellipse or a tile, and the position itself of a point; `points` are relative to it.

### Flipped tiles

A flipped tile is its number plus 2147483648 (left to right), 1073741824 (top to bottom) or 536870912 (along the diagonal, for quarter turns), as in Tiled. In code, use `setTile(column, row, tile, { x: true })`, `getFlip(column, row)`, and `readTile` / `writeTile` for raw values. `getTile` returns the number without its flips. Collision shapes are flipped with their tile.

## Tiled

`importTiled` converts a map saved by [Tiled](https://www.mapeditor.org) as JSON (`.tmj`):

```ts
import { importTiled, loadTilemap, type TiledMapFile } from '@blacklight/core';
import town from './town.tiled.json';

loadTilemap(this, importTiled(town as TiledMapFile, { images: { Town: 'town-tiles' } }));
```

The image of each tileset is the one whose name is the file name in Tiled (`../art/town.png` → `town`); `images` gives another one by tileset name. A tileset saved in its own file is either embedded in the map from Tiled, or passed in `tilesets: { 'props.tsj': props }`.

Every tile layer, object layer and group is read, with visibility, opacity and offsets; image layers are left out. Objects keep their class, shape, rotation and typed properties, and a tile object without a class takes that of its tile. Properties with a meaning:

| On      | Property                        | Effect                                      |
| ------- | ------------------------------- | ------------------------------------------- |
| a tile  | `solid`, `jumpThru` (bool)      | The tile blocks, or blocks from above only. |
| a tile  | `height`, `sortOffset` (number) | As `heights` and `sortOffsets` above.       |
| a layer | `layer` (string)                | Scene layer it is drawn in.                 |
| a layer | `solid`, `sort` (bool)          | As in the file format.                      |

A shape drawn in Tiled's collision editor makes the tile solid with that shape.

`TilemapLayer.fromTiled(map, layerName, image)` still converts one tile layer and the first tileset, for games that use it.

A `.tmj` (or `.tsj`) file can also be imported as it is: `import town from './town.tmj'`.

## LDtk

`importLdtk` converts a level of a project saved by [LDtk](https://ldtk.io). Put the `.ldtk` file in the scene's folder and its images in the assets:

```ts
import { importLdtk, loadTilemap } from '@blacklight/core';
import world from './world.ldtk';

const map = loadTilemap(this, importLdtk(world, { level: 'Cave', solid: ['walls'] }));
```

<LiveExample src="concepts/ldtk" hint="Arrows move. The door on the right leads to the other level; mud slows down." />

| In LDtk                       | In the map                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Tiles, AutoLayer              | Tile layers, with the tiles the rules placed. Tiles stacked in a cell or placed between cells go to more layers: `Walls`, `Walls-2`… |
| IntGrid                       | Its tiles, and a hidden tile layer `<name>-grid`. `getTileProperties(column, row)` gives the `value` and the `name` of a cell.       |
| IntGrid values                | Those named in `solid` (by default `solid`) block; those in `jumpThru` (by default `jumpThru`) block from above only.                |
| Entities                      | Objects whose type is the name of the entity, with its fields as properties. A text field `name` names the object.                   |
| A point field                 | `{ x, y }`, the center of the cell in pixels.                                                                                        |
| A reference to another entity | `{ level, id }`: the level's name and the id of the object in it.                                                                    |
| Fields and color of the level | `map.properties`, the color as `background`.                                                                                         |
| Enum tags and data on tiles   | A tag `solid` or `jumpThru` makes the tile block. Custom data that is a JSON object becomes the tile's properties.                   |

The grid layers come first, so `map.ground` is the lowest IntGrid: `map.ground.findPath()` and `isSolid()` follow it. A project without an IntGrid collides by its tags.

`ldtkLevels(world)` lists the levels with their place in the world, to show neighbors together:

```ts
for (const { name, x, y } of ldtkLevels(world))
  loadTilemap(this, importLdtk(world, { level: name }), { at: { x, y } });
```

The image of a tileset is found by its file name, or given in `images`, as for Tiled. With "Save levels separately", import the level files too and pass them: `levels: { Cave: cave }`. Large projects are smaller with "Minify JSON" in the project settings.

## Editing a map while the game runs

With `blacklight dev`, saving a `.tilemap.json` updates the running scene. Edited cells show at once, and cells the game changed with `setTile()` keep their value unless the file changed them too. Map objects that were edited are spawned again; the others, and everything else in the scene, keep their state. A map the game loaded with `layer.load()` after `create()` is left alone. Overlays and scenes hosted in another one show the saved map when they are opened again.

## Limits

- From LDtk: background images, parallax and the images of entities are not read. LDtk's built-in icons cannot be shipped in a game, so a layer drawn with them is refused. A tile larger than a cell blocks one cell: use an IntGrid for collisions.
- Tiled maps must be finite, with the layer format "CSV". Hexagonal maps, collections of images and object templates are refused with a message that says what to change; only the first shape of a tile is read, and ellipses are ignored there.
- Tile shapes must be convex. A concave polygon object spawned as a `TriggerZone`, a `WaterZone` or an `AudioZone` keeps its outline; another class gets its bounding rectangle.
