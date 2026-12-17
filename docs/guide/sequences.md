# Sequences and cutscenes

`@blacklight/sequencer` plays cutscenes written as data: a `.sequence.json` file holds tracks of keys and clips over time, the sequence editor of the VS Code extension draws them on a timeline, and a scene plays the file and waits for its end. The file moves things and nothing else: no condition, variable or branch fits in it. Where a cutscene needs a decision, a marker calls a TypeScript function.

```sh
pnpm blacklight add @blacklight/sequencer
```

<LiveExample src="concepts/sequence" hint="Enter or a click reads a line. Escape skips to the end, which leaves the same scene as watching." />

## Play one

```ts
import { Scene } from '@blacklight/core';
import { playSequence } from '@blacklight/sequencer';

export default class Harbor extends Scene {
  async arrive() {
    const { finished } = playSequence(this, 'intro', {
      markers: { openGate: () => this.gate.open() },
      skipWith: 'back',
    });
    await finished; // 'ended', 'skipped' or 'stopped'
    this.hero.locked = false;
  }
}
```

In a game made with the CLI, sequences have names: `'intro'` is `intro.sequence.json` of the current scene, else of another folder, and `'scenes/harbor/intro'` names one file among several. The names, the objects and the markers of each file are typed, so a marker that no longer exists is an error in the editor. An imported file works too: `playSequence(this, intro)`.

A sequence runs on the fixed steps of its scene. It stops with the scene, with the pause of the game and with `game.time.scale`, and two runs give the same result. `playSequence()` returns a player with `pause()`, `resume()`, `skip()`, `stop()`, `time` and `duration`; `sequencesOf(scene)` lists those that play.

| Option     | Effect                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------- |
| `objects`  | Objects by the names the tracks use. Without it a name is a tag, or a class, of the scene |
| `markers`  | Functions the markers call                                                                |
| `skipWith` | Action that skips the sequence, read even while a line of dialogue holds the input        |
| `from`     | Starts at a time, with the state the sequence has there                                   |
| `dialogue` | What shows lines, in place of the dialogue box of `@blacklight/ui`                        |
| `onEnd`    | Called at the end. Unlike `await`, it needs no script that waits                          |

`setupSequencer(this, { objects, markers })` in `create()` gives the same options to every sequence of a scene, and to the editor: objects without a tag of their own are found in it only through these names.

## Tracks

| Track       | What it holds                                                                                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `camera`    | Keys for `x`, `y`, `zoom` and `angle`; clips that follow an object or shake. At the end the camera follows again what it followed (`after: "stay"`: not) |
| `object`    | Keys for any field of an object: `x`, `y`, `alpha`, `angle`, `scale.x`, `visible`, `tint`, or one of yours                                               |
| `light`     | The same for the lights of `@blacklight/lights`: `color`, `intensity`, `radius`                                                                          |
| `animation` | Clips that call `play(name)` on an object, with a speed and the animation that follows                                                                   |
| `dialogue`  | Lines: a text or a translation key, a speaker, a portrait, a voice                                                                                       |
| `sound`     | Sound effects. With a length, the sound stops at the end of its clip                                                                                     |
| `music`     | Changes of music, with a cross-fade. The music stays after the sequence                                                                                  |
| `fade`      | Opacity of a color over the scene. A sequence that ends covered stays covered: `clearFade(scene)` uncovers it                                            |
| `marker`    | Calls to your functions, with plain data                                                                                                                 |

A key holds a time, a value and the curve to the next key: a name (`easeInOut` by default, the names of [`tween()`](./time-and-events)), four numbers of a CSS cubic bezier, or `hold`. Numbers and `#rrggbb` colors blend; anything else changes at its key. A first key without a value starts from where the property is when the sequence gets there, so a character walks from wherever the player left it.

```json
{
  "$schema": "../../node_modules/@blacklight/core/schema/sequence.schema.json",
  "tracks": [
    {
      "type": "object",
      "target": "Hero",
      "takeControl": true,
      "properties": { "x": [{ "at": 0 }, { "at": 2, "value": 640 }] }
    },
    {
      "type": "animation",
      "target": "Hero",
      "clips": [{ "at": 0, "duration": 2, "play": "run", "then": "idle" }]
    },
    { "type": "marker", "markers": [{ "at": 2, "call": "openGate" }] }
  ]
}
```

The code of an object still runs during a sequence, and a behavior that moves it fights the keys. `takeControl` stops its `update()`, behaviors and timers until the end, while its animations go on.

## Dialogue

With `@blacklight/ui` in the game, lines show in its dialogue box, and the generated entry connects the two. The sequence waits at the end of a line until the player has read it; `"wait": false` closes the line at the end of its clip instead. Names and colors of speakers go in once:

```ts
import { setupSequencer } from '@blacklight/sequencer';
import { createSequenceDialogue } from '@blacklight/sequencer/ui';

setupSequencer({
  dialogue: createSequenceDialogue({ speakers: { mira: { name: 'Mira', color: '#f6c177' } } }),
});
```

An [Ink](./ui-dialogue) story with choices plays from a marker that pauses the sequence:

```ts
playSequence(this, 'trial', {
  markers: {
    ask: async ({ player, skipping }) => {
      if (skipping) return;
      player.pause();
      await this.askTheJudge();
      player.resume();
    },
  },
});
```

## Skipping

`skip()` goes through the rest of the sequence within one step and leaves the state watching leaves: positions, camera, animations, music, cover. Sounds and lines are left out. Markers are called, with `skipping: true`, because what they do may matter later: open the gate at once instead of playing its animation. The rest of the scene does not move on meanwhile, so enemies stand where they were when the player pressed the key.

## Snapshots and saves

A playing sequence is part of the scene's [snapshot](./snapshots): restored, it goes on at its time, with its line of dialogue. The functions of `markers` are not data. A player created again by a restore takes those of `setupSequencer()`, so a scene that can be saved during a cutscene gives its markers there. The promise of the first player does not come back either: a restored scene finds its sequence with `sequencesOf(scene)` and waits for the `finished` of that one.

## The editor

A `.sequence.json` opens in the sequence editor; **Blacklight: New Sequence** creates one in a scene's folder. The scene shows above the timeline when the dev server runs (a button starts it), and follows the playhead. It is the real scene of the game, held there: `goto()` does nothing in it, and what a sequence changed is put back before each move. **Game** moves the game that already runs in a browser or on a device instead, and lets it go when the editor closes. While scrubbing, markers are not called and the music does not change. Play changes the music and calls the markers `setupSequencer()` knows; those given to `playSequence()` are written in the browser's console, since the editor plays the file itself.

- **Add track** lists the types, and fills the new track with an object of the scene and its values.
- Drag keys and clips; drag the edge of a clip to trim it. They snap to other items, to the playhead and to the ruler: <kbd>S</kbd> turns that off, <kbd>Alt</kbd> during a drag does without, <kbd>Escape</kbd> gives the drag up.
- A double click on a lane adds a key or a clip there, <kbd>K</kbd> adds one at the playhead. Drag an object's handle over the picture to set its `x` and `y` at the playhead.
- <kbd>Shift</kbd> + click and a rectangle select several items, also across tracks. <kbd>Ctrl</kbd> + <kbd>C</kbd>, <kbd>X</kbd>, <kbd>V</kbd>, <kbd>D</kbd> and <kbd>A</kbd> copy, cut, paste at the playhead, duplicate and select all.
- <kbd>Space</kbd> plays and pauses, <kbd>,</kbd> and <kbd>.</kbd> move one frame, <kbd>Home</kbd> and <kbd>End</kbd> go to the ends, <kbd>Ctrl</kbd> + wheel zooms and <kbd>F</kbd> shows everything.
- Without a pointer: the arrows go from item to item, <kbd>Alt</kbd> + arrows move the selection, and the panel beside the timeline has a field for everything, the curve included.

Every change is one undo step of the file. In a game that runs, saving the file changes the sequence that plays, without a reload.

## Limits

- A sound that started plays on while the sequence is paused. `stop()` and the end of the sequence stop looped sounds and those with a length.
- A fade covers the canvas, HUD included, but not the Vue screens over it.
- The file does not know what objects exist: one that is missing is reported once in the console, and the rest of the sequence plays.
- The curve of a key applies to its property only. Two keys of one property cannot share a time.
