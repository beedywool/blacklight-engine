# Replays and clips

A replay is the recording of what the players pressed, not of what the screen showed. The engine plays the same input again, from the same random seed, and the scene goes through the same states. Ten minutes of play take a few hundred kilobytes, the picture is as sharp as the game, and the viewer can pause, change the speed and jump.

```ts
import { playReplay, recordReplay, Scene, type ReplayRecorder } from '@blacklight/core';

export default class Level extends Scene<{ level: number }> {
  private replay!: ReplayRecorder;

  create({ level }: { level: number }) {
    this.replay = recordReplay(this); // first line: before anything random is drawn
    this.spawn(Player, { x: 80, y: 200 });
  }

  win() {
    if (this.replay.playing) return;
    this.goto('results', { replay: this.replay.finish() });
  }
}

// In the results scene
const player = await playReplay(this.game, replay);
```

<LiveExample src="concepts/replay" hint="Arrows collect coins for ten seconds, then the run plays again: pause, go back two seconds, change the speed. The yellow marks are the coins." />

## Recording

`recordReplay(scene, options)` goes first in `create()`. It stores the parameters of the scene, the state of `scene.random` and `game.random`, `game.state`, and then the input of every step: actions of each player, pointer and fingers. Called after the first step it throws, since a replay starts from the beginning of the scene.

| Option       | Default        | Meaning                                                                                             |
| ------------ | -------------- | --------------------------------------------------------------------------------------------------- |
| `params`     | `scene.params` | What `create()` needs to run again, when the parameters of `goto` hold more than JSON.              |
| `pointer`    | `true`         | Records the mouse and the fingers. `false` makes smaller replays in a game that does not read them. |
| `checkEvery` | `120`          | Steps between two checksums of the scene, used to notice a replay that went another way.            |

`mark(name, data?)` notes a moment (a goal, a boss) for a timeline. `finish()` stops and returns a `Replay`, plain JSON: write it with `JSON.stringify`, keep it with `game.platform.files`, or give it to the player with `saveFile(blob, name)`. The recording is in memory until then, and the engine sends it nowhere.

Analog values are rounded to a thousandth and the pointer to a tenth of a pixel, for the game as well as for the recording, so both see the same numbers.

## Playing

`playReplay(game, replay, { speed, paused, compatible })` goes to the scene of the replay, which must call `recordReplay`, and returns a `ReplayPlayer`.

| Member                                  | Meaning                                                                                       |
| --------------------------------------- | --------------------------------------------------------------------------------------------- |
| `pause()`, `resume()`, `paused`         | Stand still, go on. `resume()` at the end starts again.                                       |
| `speed`                                 | `0.1` to `16`.                                                                                |
| `seek(seconds)`, `seekStep(step)`       | Jumps, forward or backward, and resolves when the scene is there.                             |
| `time`, `duration`, `position`, `steps` | Where it is, in seconds and in steps.                                                         |
| `marks`                                 | Moments noted while recording.                                                                |
| `events`                                | `end`, and `diverged` when the scene no longer does what was recorded.                        |
| `seeking`                               | `true` while it simulates to reach another time.                                              |
| `stop()`                                | Ends the playback and gives the game its save data, `game.state` and clock back. Then `goto`. |

While a replay plays, the scene cannot change scene, open another one or pause the game, and what it writes in `game.save` and `game.state` is undone by `stop()`. Anything outside the engine is up to the game: test `recorder.playing` before unlocking an achievement or sending a score.

Jumping forward simulates without drawing. Jumping backward restores the closest of the states kept every 300 steps, or starts from the beginning when the scene holds something a [snapshot](./snapshots) does not (a running tween, a hosted scene). A scene that starts again is a new instance, so open the controls as a global screen (`uiOf(game).global`), as the example does.

## Versions

A change of rules makes the same input lead elsewhere, so a replay plays in the version of the game that recorded it. `parseReplay(text)` checks a file, and `playReplay` refuses with a `ReplayError` whose `code` says why:

| `code`         | Cause                                                                            |
| -------------- | -------------------------------------------------------------------------------- |
| `invalid`      | The file is not a replay, or is damaged.                                         |
| `format`       | Written by a newer engine.                                                       |
| `game`         | It is of another game.                                                           |
| `version`      | It is of another version. List it in `compatible` when the rules did not change. |
| `tick-rate`    | The game runs at another `tickRate`.                                             |
| `scene`        | The scene no longer exists.                                                      |
| `not-recorded` | The scene does not call `recordReplay`.                                          |
| `incomplete`   | Part of the run was not recorded.                                                |

A replay stays exact when the scene follows the rules of [determinism](./networking-determinism): `this.random` instead of `Math.random`, steps instead of `Date.now()`, nothing that waits for the network. When it does not, `diverged` gives the first step that differs.

## Online matches

A scene that plays a match with `rollback(scene, match)` is recorded the same way: call `recordReplay` before `rollback`. The recording holds the confirmed input of every player and who left, and plays back without a connection. Names are replaced by `Player 1`, `Player 2`…, so a shared replay names nobody.

## Clips

`recordClips` films the canvas all the time and keeps the last seconds in memory. A file exists only when the player asks for one.

```ts
import { clipSupported, recordClips, saveFile } from '@blacklight/core';

const clips = clipSupported() ? recordClips(game, { seconds: 20 }) : undefined;

// "Save the last seconds" in the pause menu; hide the entry when `clips` is undefined
const clip = await clips?.take();
if (clip) await saveFile(clip.blob, `clip.${clip.extension}`);
```

`saveFile` opens the share sheet on a phone and downloads the file elsewhere. The file is `mp4` where the platform encodes it and `webm` otherwise. `seconds` (15), `fps` (30), `bitrate` (5 Mbit/s) and `audio` (`true`) are options. A clip holds at least `seconds` once that much was played, and at most twice as much: a video cannot lose its beginning, so two takes overlap.

Filming encodes video while the game runs. Make it an option of the player, off on weak devices, and call `stop()` when it is turned off.

## Bug reports

The [telemetry module](./telemetry#bug-reports-with-a-replay) attaches a replay to a report the player writes, after asking.

```ts
const report = await this.game.modules.telemetry.reportBug(text, { replay });
```

## Limits

- One scene per replay. Recording starts again with the next scene.
- UI screens are HTML above the canvas: clips do not show them, and what a UI handler changes in the scene directly is not recorded. Let the scene read an action or `game.state` instead.
- Code after an `await` does not belong to a step. A scene that loads or waits in the middle of play can go another way at high speed.
- Values the scene reads from `game.save` are not recorded. Pass them as parameters of the scene.
- A `webm` clip has no length in its header on some browsers: the seek bar of a player can be wrong until the file is played once.
- Two machines with different engines (Chrome, Safari) agree as long as the scene uses the engine's math. See [Determinism](./networking-determinism).
