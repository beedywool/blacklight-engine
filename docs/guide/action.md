# Action and combat

`@blacklight/action` has the parts of an action game: hitboxes tied to animation frames, combos, projectiles, waves of enemies, and the feel of a hit. Attacks and waves are typed data. It is all simulation, saved in snapshots and safe under rollback.

```sh
pnpm blacklight add @blacklight/action
```

<LiveExample src="concepts/action" hint="Arrows move. X, X, X is the combo, Space throws seeds." />

## Attacks

`fighter()` makes an entry of `static behaviors`. List it after the behavior that moves the object.

```ts
import { Sprite, behaviors } from '@blacklight/core';
import { fighter } from '@blacklight/action';

const hero = fighter({
  team: 'heroes',
  health: 100,
  invincible: 500,
  attacks: {
    slash: {
      input: 'action',
      damage: 8,
      knockback: 24,
      hits: [{ frames: 'swing', shape: { type: 'circle', x: 20, radius: 18 } }],
      cancels: [{ into: 'thrust', frames: [3, 5] }],
    },
    thrust: {
      input: 'action',
      damage: 14,
      lunge: 30,
      hits: [{ frames: [1, 2], shape: { type: 'box', x: 8, y: -6, width: 44, height: 12 } }],
    },
  },
});

export class Hero extends Sprite {
  static behaviors = [behaviors.eightDirections({ speed: 120 }), hero, behaviors.flash()];
}
```

An attack plays the animation of its name, or the one in `animation`. When the sprite has `slash-left`, `slash-up` and so on, it picks the one for its direction. `frames` counts the frames of that animation from 0: a number, a range `[from, to]`, or the name of an event in the `.anim.json` file. An object without animations counts frames by itself, at `fps`.

Shapes are written for a fighter looking right. They turn with `angle`, or are mirrored with `view: 'side'`. A window of `hits` strikes each target once; two windows strike twice. Each window can replace `damage`, `knockback` and the other effects of the attack.

The target is hit where its hitbox is. `hurtbox` replaces it for good, and an attack's `hurt` replaces it on some frames: `{ frames: [1, 3], shape: 'none' }` is a dodge.

| Effect      | Default | Meaning                                             |
| ----------- | ------- | --------------------------------------------------- |
| `damage`    | `1`     | Health taken                                        |
| `knockback` | `0`     | Distance the target is pushed, in px; walls stop it |
| `launch`    | `0`     | Speed up, in px/s, for side views with gravity      |
| `stun`      | `200`   | Time the target cannot act, in ms                   |
| `hitStop`   | `60`    | Time both freeze, in ms; 0 for projectiles          |
| `shake`     | `0`     | Camera shake                                        |

## Teams, health and defeat

Fighters of a `team` do not hit each other. `invincible` is the time without hits after one; `protect(ms)` gives some at will. With `health`, the last hit destroys the object, unless `onDefeat` does something else. `takes` changes the damage: armor, weak points, a shield.

```ts
const me = hero.of(this);
me.hurt({ damage: 10, knockback: 40 }, { x: trap.x, y: trap.y });
this.scene.events.on('hit', ({ target, damage }) => this.showNumber(target, damage));
```

The scene emits `hit` and `defeat`. `touch: { damage: 5 }` hurts whoever the object touches. A fighter who is attacking or stunned does not walk: its movement actions read as released, and behaviors such as `patrol` stop. `moves: true` in an attack lets it walk.

## Combos

`input` starts an attack with an action. A list, `['down', 'action']`, is the last one pressed while the others are held, and wins over a plain `'action'`.

`cancels` says which attacks can follow, and on which frames; `on: 'hit'` asks for a hit first. A press that comes too early is kept for `buffer` ms (150) and used as soon as a window opens. `combo` counts hits in a row.

Enemies use `controlled: false` and start attacks by name: `wolf.of(this).attack('bite', { angle })`. The states of [`@blacklight/ai`](./ai#attacks) do this for you.

## Projectiles

`projectile()` makes a class fly, and `shoot()` fires it.

```ts
import { Sprite } from '@blacklight/core';
import { patterns, projectile, shoot } from '@blacklight/action';

export class Feather extends Sprite {
  static behaviors = [projectile({ speed: 300, damage: 3, pierce: 1 })];
}

shoot(this.scene, Feather, {
  from: this,
  team: 'foes',
  pattern: patterns.fan({ count: 5, spread: 60 }),
});
```

| `motion`                   | Flight                                                      |
| -------------------------- | ----------------------------------------------------------- |
| `'straight'`               | In a line                                                   |
| `{ type: 'homing', turn }` | Turns to the nearest enemy, up to `turn` degrees per second |
| `{ type: 'arc', gravity }` | Falls, for side views                                       |
| `{ type: 'lob', height }`  | Over walls to a point on the ground, where it hits          |

`pierce`, `bounces`, `blast` and `life` do what they say. Fast projectiles do not skip thin targets. `patterns.fan`, `ring`, `burst` and `spiral` return plain lists of angles and delays, and `repeat` and `mix` combine them. An attack fires on a frame with `shoots: { frame: 2, type: Feather }`.

A projectile that ends is not destroyed. It rests, invisible, and the next shot of its class uses it again. So `create()` runs once per object: what each shot needs goes in `onLaunch`. `prewarm(scene, Feather, 40)` makes them ahead, and `max` limits how many fly at once.

## Waves

```ts
import { WaveSpawner, defineWaves } from '@blacklight/action';

export class Horde extends WaveSpawner {
  static waves = defineWaves({
    places: { gate: { x: 40, y: 180 }, roof: { x: 100, y: 20, width: 400, height: 10 } },
    waves: [
      { groups: [{ spawn: 'Bat', count: 4, at: 'roof', every: 600 }], rest: 2000 },
      { name: 'Ogre', groups: [{ spawn: 'Ogre', at: 'gate' }], max: 6 },
    ],
  });

  onWaveStart({ number, name }) {
    this.scene.events.emit('banner', name ?? `Wave ${number}`);
  }
}
```

Spawn it and it starts; `autoStart: false` waits for `start()`. A wave ends when its enemies are gone or defeated, or after `until` ms. `max` limits how many are there at once, and `endless: { growth: 1.25 }` starts over with more. The scene emits `wave-start`, `wave-end` and `waves-done`.

## Feel, and players who want less of it

Hit stop and shake follow the player's settings:

| Setting              | Values | Effect                                                          |
| -------------------- | ------ | --------------------------------------------------------------- |
| `a11y.hitStop`       | 0 to 1 | Scales the freeze; 0 turns it off                               |
| `a11y.screenShake`   | 0 to 1 | Scales the shake; 0 turns it off                                |
| `a11y.reducedMotion` |        | No shake when it is on, or when the system asks for less motion |

```ts
this.game.settings.set('a11y.hitStop', 0);
```

The [settings screen](./ui-screens#settings) has a slider for each with `ui.push(SettingsScreen, { impact: true })`.

`combat(scene).hitStop` and `.shake` replace the settings for one scene. In a scene played online, hit stop is the same for everyone and the setting is ignored, since a freeze changes the simulation. Shake only moves the camera and always follows the setting.

## Together with AI

Hounds patrol, see or hear the hero, surround them and bite two at a time. Wardens keep away and shoot. Waves grow without end.

<LiveExample src="concepts/arena" hint="Arrows move, X strikes (three times for the combo), Space throws sparks." />

## Limits

- Hits are tested once a step, after everyone has moved. An animation faster than the game loses no frame, but a hitbox that moves far between two steps can pass over a small target. Projectiles are swept and cannot.
- A frozen fighter holds its own timers too. Other objects go on.
- Throws, grabs and blocking are not built in; `takes`, `onHurt` and states of your own cover simple ones.
- Functions are not saved: callbacks belong in the options of the class, not in one object.
- Projectiles at rest stay in the scene's object list and in its snapshots.
