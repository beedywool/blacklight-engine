# Skeletal animation

`@blacklight/skeletal` plays characters made of pictures held by bones. One small image and a few numbers replace a sheet with every frame: animations blend into each other, the arm can aim while the legs run, and a skin changes the pictures without touching the animations.

```sh
pnpm blacklight add @blacklight/skeletal
```

<LiveExample src="concepts/skeletal" hint="Arrows or A and D run, Space jumps, click shoots, Down changes the skin." />

A `Skeletal` is a game object with the methods of a [sprite](./sprites-and-animations):

```ts
import { Skeletal } from '@blacklight/skeletal';
import skeleton from './robot.skeleton.json';

export default class Robot extends Skeletal {
  static skeleton = skeleton;
  static blend = 140; // ms from one animation to the next

  update() {
    this.play(this.velocity.length > 0 ? 'run' : 'idle');
  }
}
```

The image is loaded with the scene, and the names of the animations are suggested by the editor, as for an `.anim.json`.

## Animations

`play(name)` can be called at every step: the same name keeps running, another one is blended in. `queue(name)` waits for the end, `onEnd` tells when an animation that does not loop is over, and `onFrame(event)` listens to the events of the file (a step, a hit).

| Option of `play` | What it does                                                                       |
| ---------------- | ---------------------------------------------------------------------------------- |
| `blend`          | Time to go from the pose it is in to the new animation, in ms. `static blend` else |
| `speed`          | 2 is twice as fast, 0 stops                                                        |
| `restart`        | Starts over when it is already playing                                             |
| `layer`          | Plays over the lower layers, for the bones it has keys for                         |

Layers are how a character shoots while it runs. `shoot` moves the arm only, so the legs keep running under it:

```ts
this.play('run');
this.play('shoot', { layer: 1 });
this.onEnd((name) => {
  if (name === 'shoot') this.stop({ layer: 1 });
});
```

A blend that is interrupted goes on from where it was, without a jump.

## Aims

`aim(bone, target)` turns a bone towards an object or a point of the scene, over the animation, until `aim(bone, null)`. The third argument says how much, from 0 to 1.

```ts
this.aim('head', player, 0.5); // looks at the player, half way
this.aim('gun', this.scene.pointer);
```

A bone can also reach a point: a foot that stays on a step, a hand on a lever. The file says so with `reach`, and the bone bends with its parent to bring its end there:

```json
"aims": [{ "bone": "shin", "reach": true, "bend": "left" }]
```

With a `target` in the file, the bone follows another bone by itself; `aim('shin', point)` takes over.

## Skins and attachments

A slot is a place where something is drawn, and shows one of the attachments the skins have for it. `wear('armor')` puts a skin over the default one; several can be worn, and the last one wins. `show('hand', 'sword')` chooses for one slot, whatever the animation says.

`attach(bone, object)` makes anything follow a bone: a Pixi object, or a game object with its own hitbox. `bone(name)` gives the place and the direction of a bone in the scene, where a bullet leaves.

```ts
create() {
  this.attach('hand', this.scene.spawn(Torch), { above: 'arm' });
}
```

## Hits

The hitbox of the object is the rectangle around the character at rest. It does not follow the animation, so an arm that goes up does not push a wall; set `static hitbox` for a tighter one.

Attacks use boxes drawn in the file: an attachment of type `box`, which an animation shows only while the blade cuts.

```ts
for (const enemy of this.scene.findAll(Enemy)) if (this.hits('blade', enemy)) enemy.hurt(1);
```

Bones are computed at the fixed step with the engine's deterministic math, so hits are the same in a replay and for every player of an online game.

## The file

A `.skeleton.json` file is checked by a JSON Schema in editors and by `blacklight lint`. Lengths are pixels, angles are degrees, times are milliseconds, and the values of keys are added to the pose at rest (scales are multiplied).

```json
{
  "image": "./robot.png",
  "parts": {
    "body": { "x": 0, "y": 0, "width": 32, "height": 48 },
    "arm": { "x": 32, "y": 0, "width": 28, "height": 10 }
  },
  "bones": [
    { "name": "root" },
    { "name": "arm", "parent": "root", "x": 8, "y": -14, "length": 24 }
  ],
  "slots": [
    { "name": "body", "bone": "root", "attachment": "body" },
    { "name": "arm", "bone": "arm", "attachment": "arm" }
  ],
  "skins": { "default": { "body": { "body": {} }, "arm": { "arm": { "x": 12 } } } },
  "animations": {
    "wave": {
      "duration": 600,
      "bones": {
        "arm": {
          "rotate": [
            { "at": 0, "value": -60, "ease": [0.4, 0, 0.2, 1] },
            { "at": 300, "value": -100 },
            { "at": 600, "value": -60 }
          ]
        }
      }
    }
  }
}
```

| Field        | What it holds                                                                              |
| ------------ | ------------------------------------------------------------------------------------------ |
| `image`      | One image for the whole character, relative to the object's folder or an asset key         |
| `parts`      | Rectangles of the image, by name                                                           |
| `bones`      | Parents first. `length` is needed by the bones that reach a point                          |
| `slots`      | What is drawn, from back to front                                                          |
| `skins`      | For each slot, its attachments: `image`, `mesh` or `box`. `default` is always on           |
| `aims`       | Bones that turn by themselves                                                              |
| `animations` | Keys of bones and slots, meshes that bend (`deform`), drawing order (`order`) and `events` |

A `mesh` cuts a part in triangles. With `weights`, each corner follows several bones, which bends a cape or a sleeve without a seam.

## From DragonBones

[DragonBones](https://github.com/DragonBones) is a free editor with an open format (MIT licence). Export with data version 5.5 as JSON, and the texture as an atlas, then give both files:

```ts
import { Skeletal, importDragonBones } from '@blacklight/skeletal';
import ske from './dragon_ske.json';
import tex from './dragon_tex.json';

export default class Dragon extends Skeletal {
  static skeleton = importDragonBones(ske, tex);
}
```

Bones, inverse kinematics, meshes, skins, colors, events and bounding boxes are taken over. What cannot be is written in the console once, with the name of what is concerned. Spine files are not read: its runtime needs a paid licence.

## Preview in VS Code

Opening a `.skeleton.json` or a `_ske.json` file shows the character and plays its animations: the blend between two of them, another one over it, skins, bones and hit boxes, and a bone that aims where you drag. It poses the character with the code of the game, and changes nothing in the file.

## Limits

- There is no editor: a character is made in DragonBones or written by hand. The preview only shows it.
- A character has one image.
- A character inside another (a DragonBones nested armature) is drawn at rest: its own animations do not play.
- Tints are kept, colors that are added (offsets) are not.
- A box of `hits()` has to be convex, as any polygon hitbox.
