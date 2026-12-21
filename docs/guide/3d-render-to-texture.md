# Render to texture

A model can be drawn into a texture instead of directly into the frame. The texture is then an image like any other: in the scene it is shown by a sprite, so Pixi filters, masks, `alpha` and `tint` apply; in a Vue screen it is shown by a canvas, so CSS applies. The model still renders through the game's shared WebGL context, with the same files, animations and lights as a [`Model3D`](./3d).

## In a scene

```ts
import { Graphics } from '@blacklight/core';
import { Model3D } from '@blacklight/three';
import { ColorMatrixFilter } from 'pixi.js';

export default class Portrait extends Model3D {
  static override model = '@models/hero.glb';
  static override pixelsPerUnit = 220;
  static override renderToTexture = { width: 200, height: 200, center: { x: 0, y: 1.5 } };
  static override view = { camera: 'perspective' as const, fov: 30 };

  override create() {
    const sepia = new ColorMatrixFilter();
    sepia.sepia(false);
    this.filters = [sepia];
    const mask = this.scene.spawn(Graphics, { x: this.x, y: this.y, layer: 'hud' });
    mask.draw.circle(0, 0, 74).fill(0xffffff);
    this.mask = mask;
    // The origin is at the feet: move down so the head (1.5 units up) is in the circle.
    this.teleport(this.x, this.y + 1.5 * Portrait.pixelsPerUnit);
  }
}
```

The object keeps every `Model3D` behavior (position, layer, `play`, `rotation3d`, snapshots); only the drawing changes. The texture is redrawn once per displayed frame, also while the game is paused, and only while the object is visible.

| `static renderToTexture` field | Default                            | Meaning                                                             |
| ------------------------------ | ---------------------------------- | ------------------------------------------------------------------- |
| `width`, `height`              | the bounding sphere, with a margin | Texture size in virtual pixels.                                     |
| `resolution`                   | `game.textResolution`              | Texture pixels per virtual pixel (screen pixels per virtual pixel). |
| `center`                       | the bounding sphere's center       | Point of the model, in model units, at the middle of the texture.   |

`true` takes every default. The texture's center is also the perspective camera's center, so a perspective model in a texture is seen from the front, wherever the object is on screen. With `static view` the object uses its own camera and lights; otherwise those of its layer.

## In a Vue screen

`ModelView` from `@blacklight/three/ui` shows a model in a `@blacklight/ui` screen. Sizes are UI virtual pixels, like the rest of the screen.

```vue
<script setup lang="ts">
import { ModelView } from '@blacklight/three/ui';
</script>

<template>
  <div class="character">
    <ModelView model="hero" animation="idle" :width="360" :height="480" :spin="45" />
  </div>
</template>
```

| Prop              | Default                        | Meaning                                                            |
| ----------------- | ------------------------------ | ------------------------------------------------------------------ |
| `model`           | required                       | Asset key (`hero`) or path (`@models/hero.glb`); loaded if needed. |
| `animation`       | first clip                     | Clip to play; changing the prop plays the new one.                 |
| `width`, `height` | `256`                          | Size in UI virtual pixels.                                         |
| `spin`            | `0`                            | Turning speed around the vertical axis, degrees per second.        |
| `yaw`             | `0`                            | Starting turn, in degrees.                                         |
| `view`            | perspective, fov 30            | Camera and lights ([options](./3d#layers-cameras-and-lights)).     |
| `pixelsPerUnit`   | model fills 90 % of the height | Scale of the model.                                                |
| `center`          | the bounds' center             | Point of the model, in model units, at the middle of the canvas.   |
| `animations`      | none                           | Per-clip settings, as `static animations`.                         |

It emits `ready` with its `ModelPreview` once the model is shown; the preview's `play()` and `object3d` control it from code. The model animates in real time: a pause menu that stops the game still shows it moving. The element is a `<canvas class="bl-model-view">`; CSS filters, `clip-path`, masks and transforms apply to it like to any element.

Without Vue, `ModelPreview` does the same for any page element:

```ts
import { ModelPreview } from '@blacklight/three';

const preview = new ModelPreview(game, { model: 'hero', width: 320, height: 420, spin: 30 });
document.querySelector('#shop')!.append(preview.canvas);
await preview.ready;
preview.play('wave');
// when the element goes away
preview.destroy();
```

### Objects built by code, and still pictures

`object` replaces `model` with a Three.js object made by the game: a character assembled from parts, recolored or posed by hand. The preview shows it as it is, without cloning it, and leaves it to the game to dispose of. `center` with `pixelsPerUnit` frames a part of it, such as the head and shoulders.

Live previews share a budget per game: `ModelPreview.liveBudget` previews redrawn per frame at most (those waiting longest first) and `ModelPreview.liveFps` frames per second each. Both are unlimited by default and 2 and 15 on platforms short of memory (`game.platform.lowMemory`, consoles); a preview waiting its turn keeps its picture and catches up on its animation when drawn.

A list of portraits does not need live views: `ModelPreview.still` draws one frame into the canvas and frees the texture right away, so the GPU is read once per picture instead of every frame.

```ts
import { ModelPreview } from '@blacklight/three';

const canvas = await ModelPreview.still(game, {
  object: character, // posed by the game
  width: 180,
  height: 180,
  yaw: 25, // turned towards the right of the picture
  pixelsPerUnit: 120,
  center: { x: 0, y: 1.6 }, // the head and shoulders
});
card.querySelector('img')!.src = canvas.toDataURL();
```

## Resolution scale (a graphics setting)

`Model3D.resolutionScale` sets how sharp every model is, as a share of the screen's resolution. At `1`, the default, a model draws straight to the screen. Below `1`, each model draws into its own texture that much coarser, which a sprite stretches back to its size: at `0.5` a model fills a quarter of the pixels, which is what a weak GPU needs. Render-to-texture models multiply their own `resolution` by it. The change applies from the next frame, so a settings screen can set it while models are on screen.

```ts
import { Model3D } from '@blacklight/three';

const SCALES = { low: 0.5, medium: 0.75, high: 1 };
Model3D.resolutionScale = SCALES[settings.graphics];
```

## How it works

In a scene, the object holds a Pixi `RenderTexture` with a depth buffer; each frame, before Pixi draws the screen, the model is drawn into it through the [shared context](./3d#shared-webgl-context), and a Pixi sprite shows it. For a Vue screen there is no Pixi sprite to show it: after the model is drawn into the texture, its pixels are read back and copied into the canvas. The live views of a game share one readback a frame: their pictures are put side by side in one texture, their colors made straight on the GPU, and read into a pixel buffer without waiting; the next frame, once the GPU has finished, the pixels go to the canvases. A view therefore shows the model one frame late, and when the GPU falls behind, the views skip a frame rather than the game. Without WebGL 2, each view reads its picture at once, waiting for the GPU.

## Limits

- A still is a picture of one moment: it does not follow later changes of the object. Draw it again when what it shows changes.
- The Vue views copy pixels from the GPU every frame: one read for all of them (a round trip to the GPU process in Firefox), then a copy into each canvas. The cost grows with their total size: keep them small, and destroy them when hidden (unmounting does it). Eight busts of 260 × 234 cost about 1.5 ms a frame in Firefox, less in Chrome.
- A texture has a fixed size: parts of the model outside it are cut. Animations that reach far (a sword swing) need a larger `width` / `height` than the rest bounds.
- Each render-to-texture model has its own texture: memory is `width × height × resolution² × 4` bytes, plus a depth buffer.
- Pixel-art mode does not apply to the texture's content.
- Below a resolution scale of `1`, a model drawn in a perspective layer is seen from the middle of its own texture, not from the middle of the screen: a model far from the middle shows a little less of its side than when drawn straight to the screen.
