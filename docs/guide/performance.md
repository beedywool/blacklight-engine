# Performance

What the engine does by itself to keep frames short, what you can ask for, and how to find what takes time in your game. Measured numbers are in [Benchmarks](/benchmarks#stress-tests-opt).

<LiveExample src="concepts/performance" hint="Arrows cross a map of 160,000 tiles; Space switches the quality. The yellow path is searched 20 cells per step." />

## What is not drawn

A tile map is drawn in blocks of tiles, and only the blocks that a camera shows, plus those about to show, one per frame. A block that was never near a camera costs nothing: no sprites, no texture. Every tile is there for the logic from the start: collisions, `getTile`, `isSolid` and paths do not depend on the camera. Split screens, zoom, rotation, layers that you move or scale yourself (parallax) and pictures of the scene drawn to a texture are taken into account.

Other objects are drawn wherever they are, because for most of them that is the cheaper way: finding out where a sprite is takes longer than letting the graphics card skip it. An object that redraws itself is the exception. Set `cullable` on it and it is left out of the picture while no camera shows it:

```ts
export default class Enemy extends Sprite {
  // Has a name and a health bar that change all the time.
  override cullable = true;
}
```

Its logic, its collisions and its children's `update()` run all the same. The engine measures the object with its children, its rotation and scale and the reach of its filters. An object whose drawing it cannot measure (particles among the children) is always drawn, unless you give the area yourself in the object's coordinates: `enemy.cullArea = new Rectangle(-50, -80, 100, 100)`.

`static culling = false` in a scene draws everything, all blocks of its maps included.

## Layers drawn once

A layer that holds a background, decor or a board that stays still can be kept in a texture: the graphics card then draws one picture for it instead of each of its objects, every frame.

```ts
export default class Arena extends Scene {
  static override layers = ['board', 'main'];
  static override cachedLayers = ['board'];
}
```

The engine draws the texture again by itself when an object is added to the layer or leaves it, and when one of its objects moves, turns, scales, fades, shows, hides, or changes image or text. A change deeper inside an object, such as a child of its own or a graphic it redraws, is not seen: call `this.refreshLayer('board')` after it. No layer is cached unless the scene lists it, so a scene that does not ask draws as before. Cache only layers that rarely change. A layer that is drawn again every frame costs more than one that is not cached.

## The first frame of a scene

When a scene starts, the engine draws it once into a small hidden texture before showing it. The graphics card prepares the shaders, and the texts and images of the scene are uploaded then, during the loading. Without this, all of it happened during the first visible frame, which then took several frames' worth of time. `game.warmUp()` does it again on demand, for example after a scene adds many new kinds of objects at once.

## Images in memory

When a scene ends, the images that no other running scene needs leave the graphics card. They stay in the computer's memory, so one that is drawn again comes back by itself and no code has to change.

With `freeImages: true` in `game.config.ts` they leave memory too, and load again, from the browser's cache, the next time a scene needs them. Use it for a game with many large images on phones. A scene must then list every image it uses in `static assets`: one that an earlier scene happened to load is gone, and using it is an error that names the scene it was freed with.

In both cases an image stays when:

- another running scene, an overlay or a hosted scene lists it, or uses a class that draws it;
- a scene loaded ahead of time with `game.preload()` needs it and has not started and ended yet;
- you loaded it with `game.assets.load()`: those stay until the game ends;
- the scene says `static keepAssets = true`.

Sounds, fonts, JSON and text files stay loaded. An image that a scene uses without listing it used to work when an earlier scene had loaded it; it now stops with an error that names the scene and says what to add to `static assets`.

## Compressed images

A PNG is small on disk, but the graphics card holds it unpacked: 4 bytes per pixel, so one 4096 × 4096 atlas page takes 64 MB. `compressImages: true` adds a version that the card reads as it is, 1 byte per pixel: 16 MB for the same page.

```ts
export default defineConfig({
  // …
  compressImages: true,
});
```

`blacklight build` then writes a `.ktx2` file next to every atlas page and every loose PNG of 128 × 128 pixels or more. The game downloads those instead, so the download does not double, and a device that reads none of the formats gets the PNG files. The dev server is not affected. Game code does not change.

- The picture loses a little, as in a good JPEG. Flat colors and soft gradients look the same; check fine text drawn in images. With `resolution.pixelArt` the setting is refused.
- The first build takes longer: up to ten seconds for a full 4096 × 4096 page. The results are kept in `node_modules/.cache`.
- The game gets 0.9 MB more files (the decoder), downloaded with the first image. A game whose images fit in a few megabytes gains nothing.
- 3D textures and images shown by the UI (`<img>`, CSS) are not changed.

## Automatic quality

`quality: 'auto'` in `game.config.ts` draws less when the device cannot keep up:

```ts
export default defineConfig({
  // …
  quality: 'auto',
});
```

When frames are late for a second, `game.quality.level` goes from 0 (everything) to 1, then 2 and 3. After ten good seconds it goes up by one again; when that was too much, the next try waits twice as long. If level 3 does not help either, the drawing is not what is slow: everything is drawn again and the next try is a minute later.

| Level | Resolution | Lights (`quality: 'auto'`) | Particles drawn |
| ----- | ---------- | -------------------------- | --------------- |
| 0     | 100 %      | as detected                | all             |
| 1     | 85 %       | one level down             | 70 %            |
| 2     | 70 %       | two levels down            | 40 %            |
| 3     | 55 %       | two levels down            | 20 %            |

Only the picture changes. The logic, random numbers, `particles.count`, saves and online matches are the same at every level. The resolution of pixel art games does not change, and lights never go below `low`, where a dark room would look lit. A light quality that the player chose is kept.

`game.quality.auto` turns it on and off from a settings menu. Setting `game.quality.level` chooses a level by hand and turns `auto` off. Your own effects can follow it:

```ts
this.game.on('quality', ({ level }) => {
  this.mist.visible = level < 2;
});
```

## Long path searches

`findPath` answers at once, which can take several milliseconds across a large map. `PathSearch` gives the same path over several steps:

```ts
import { PathSearch } from '@blacklight/core';

this.search = new PathSearch(from, to, (column, row) => walls.isSolid(column, row));

// In update(): 200 cells per step.
if (!this.search.done && this.search.step(200)) this.follow(this.search.path);
```

`path` is `undefined` when there is none. The map must not change during the search. In a game with rollback, keep `search.explored` in a field of the object and write it back after a rollback.

## Finding what is slow

The profiler splits each frame between scenes, object classes, behaviors, filters, render passes and parts of the engine. The VS Code extension shows it for the running game, with its warnings, and compares two recordings: see [Profiler](./vscode#profiler).

It can also be used from code. It is in `@blacklight/core/debug`, which release builds do not contain:

```ts
if (import.meta.env.DEV) {
  const { startProfiler } = await import('@blacklight/core/debug');
  const profiler = startProfiler(game);
  setTimeout(() => {
    profiler.stop();
    console.table(profiler.summary().slice(0, 10)); // average milliseconds per frame
  }, 5000);
}
```

Times are own times: what a behavior takes is not counted again in its object, so they add up to the work of the frame. `profiler.read()` returns the frames one by one, with the number of steps, objects and draw calls.

It also recognizes three mistakes, in `profiler.read().warnings`, each with what to do about it:

| Code                      | Seen when                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------ |
| `too-many-lights`         | more lights are in view than the quality level draws                                 |
| `tilemap-redrawn`         | tiles of a map change in most frames                                                 |
| `objects-never-destroyed` | a class only grows for ten seconds, by 30 objects or more, with hardly any destroyed |

## Limits

- The profiler measures the main thread. Time on the graphics card is not measured: when `work` is short and frames are still late, the drawing is too heavy for it (resolution, filters, lights).
- The profiler itself takes time for each object and each call, so compare its numbers with each other, not with a game that runs without it.
- Browsers round their clock to 0.1 ms on pages that are not cross-origin isolated. One frame's small entries read 0 or 0.1; their average over many frames is right.
- A block of a map that comes into view is drawn in that frame when the camera moves faster than one block per frame, or jumps.
- Automatic quality cannot tell a slow graphics card from a busy processor. It finds out by trying, which takes about five seconds.
