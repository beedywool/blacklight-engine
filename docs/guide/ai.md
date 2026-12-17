# Enemy AI

`@blacklight/ai` gives an object a mind: typed states, sight and hearing, and walking around walls. Guards patrol and search, packs surround a target without stacking, escorts keep a formation. All of it is simulation: it is saved in snapshots and runs under rollback in an online game.

```sh
pnpm blacklight add @blacklight/ai
```

<LiveExample src="concepts/ai" hint="Arrows move, X claps. Stay out of the cones." />

## A brain

`brain()` makes an entry of `static behaviors`. Keep it in a constant: `guard.of(this)` is then typed with its states.

```ts
import { Sprite } from '@blacklight/core';
import { brain, states } from '@blacklight/ai';

const guard = brain({
  start: 'patrol',
  speed: 70,
  targets: 'Hero',
  sight: { distance: 220, angle: 80 },
  states: {
    patrol: states.patrol({ radius: 120, onSight: 'chase', onSound: 'search' }),
    chase: states.chase({ speed: 130, onLost: 'search' }),
    search: states.search({ onSight: 'chase', onDone: 'return' }),
    return: states.returnHome({ onSight: 'chase', onDone: 'patrol' }),
  },
});

export class Guard extends Sprite {
  static behaviors = [guard];

  update() {
    const me = guard.of(this);
    this.play(`${me.state === 'chase' ? 'run' : 'walk'}-${me.facing}`);
  }
}
```

The names that `start`, `onSight` and the others use are checked against `states`, so a typo is a type error. `targets` takes a name, a tag, a class or a list of them.

| Option    | Default              | Effect                                                              |
| --------- | -------------------- | ------------------------------------------------------------------- |
| `speed`   | `100`                | Walking speed in px/s; each state can have its own                  |
| `sight`   | sees everything      | `distance`, `angle`, `near`, `through`, `eyes`                      |
| `hearing` | `1`                  | Factor on the radius of noises; 0 is deaf                           |
| `turn`    | `540`                | Turning speed in degrees per second                                 |
| `space`   | size of the body     | Distance kept from other brains; 0 lets them overlap                |
| `view`    | `'top'`              | `'side'` walks on the ground, falls, and stops at walls and ledges  |
| `path`    | tilemap, else a grid | `map`, `cellSize`, `every`                                          |
| `onHurt`  |                      | State it goes to when a fighter is hit                              |
| `decide`  |                      | A rule checked every step in every state, such as fleeing when weak |

## Ready-made states

| State               | What it does                                                                   | Leaves by                      |
| ------------------- | ------------------------------------------------------------------------------ | ------------------------------ |
| `states.idle`       | Stands still                                                                   | `onDone`, `onSight`, `onSound` |
| `states.patrol`     | Walks along `points`, or to random places within `radius` of its home          | `onSight`, `onSound`           |
| `states.chase`      | Runs after its target; `memory` is the time it still knows where a lost one is | `onClose`, `onLost`            |
| `states.attack`     | Faces its target for `windup`, strikes, rests                                  | `onDone`                       |
| `states.flee`       | Runs away from its target, out of corners                                      | `onDone`                       |
| `states.search`     | Goes where it last saw or heard something and looks around                     | `onSight`, `onDone`            |
| `states.returnHome` | Walks back to where it appeared                                                | `onSight`, `onSound`, `onDone` |
| `states.follow`     | Keeps its place in a formation behind a leader                                 | `onSight`, `onSound`, `onLost` |

## States of your own

A state has `enter`, `update` and `leave`, all optional. `update` returns the name of the next state, or nothing to stay.

```ts
import type { State } from '@blacklight/ai';

const roar: State<'charge'> = {
  enter: (me) => me.object.scene.audio.play('roar'),
  update(me) {
    me.lookAt(me.target);
    if (me.time > 500) return 'charge';
  },
};
```

The state object is shared by every enemy of the class. What one of them remembers goes in `me.memory`, which holds plain data, belongs to the state and is saved. `me.moveTo(point)` walks for one step and returns `true` on arrival; call it every step. `me.moveAway`, `me.lookAt`, `me.canSee`, `me.distance` and `me.target` cover the rest, and `me.go('chase')` changes state from outside.

## Sight and hearing

An enemy sees a target within `distance` pixels, in a cone of `angle` degrees, when no solid object or solid tile stands between their centers. `near` is a circle where it notices anyone, even behind its back. `through` lists collision layers it sees through, such as glass. Other enemies never block the view. It keeps the target it sees rather than jump to a closer one, and looks every 50 ms.

Noises are made by the game:

```ts
import { makeNoise } from '@blacklight/ai';

// Running is heard, walking is not.
if (this.velocity.length > 200) {
  makeNoise(this.scene, { x: this.x, y: this.y, radius: 160, by: this });
}
```

A state with `onSound` then changes, and `me.lastSeen` is the place of the noise. An alarm uses the same memory: `me.notice(hero)` gives a target to a guard who sees nothing.

## Finding the way

`moveTo` goes straight when nothing is in the way. Otherwise it plans on the cells of the scene's tilemap, or on a virtual grid over the scene when there is none, and cuts the corners of the result. The size of the body counts: a large enemy does not plan through a narrow door. It plans again at most every 400 ms. `me.blocked` is `true` when there is no way.

An object that also has `behaviors.gridMovement({ controlled: false })` walks cell by cell, with the same states.

In a side view (`view: 'side'`), an enemy walks left and right on its floor. It does not plan jumps.

## Groups

Enemies with a brain keep `space` pixels between them. On top of that:

- `states.chase({ surround: 90 })` gives each one a place on a circle around the target. Everyone takes the nearest side, so paths do not cross. `maxAttackers: 2` lets two at a time leave the circle to attack.
- `states.follow({ leader: 'Captain', formation: 'wedge' })` keeps a formation that turns with the leader: `'line'`, `'column'`, `'wedge'`, `'circle'`, or your own list of points.

`surroundPoints` and `formationOffset` are exported for states of your own.

## Attacks

`states.attack({ strike: (me) => … })` calls your code at the moment of the blow. With [`@blacklight/action`](./action), name the attacks instead, and they are checked too:

```ts
import { brain, states } from '@blacklight/ai';
import { fighter } from '@blacklight/action';

const jaws = fighter({ health: 12, controlled: false, attacks: { bite: {}, claw: {} } });

const wolf = brain({
  start: 'chase',
  targets: 'Hero',
  states: {
    chase: states.chase({ close: 40, onClose: 'attack', onLost: 'chase' }),
    attack: states.attack({ kit: jaws, use: ['claw', 'bite'], onDone: 'chase' }),
  },
});
// static behaviors = [wolf, jaws];
```

Neither package depends on the other. The brain looks for a behavior with `attack(name, { angle })`, `busy`, `stunned` and `defeated` (the `Combatant` interface), so a fighter of your own works as well. It waits while its object is stunned, and ignores targets that are defeated.

## Seeing what they think

`showBrains(scene)` draws the state, the sight cone cut by walls, the path and the last known place of the target. F9 shows and hides it. It has its own entry point, to be imported in dev only:

```ts
if (import.meta.env.DEV) {
  void import('@blacklight/ai/debug').then(({ showBrains }) => showBrains(this));
}
```

Written this way, a release build does not contain the overlay. If the condition is forgotten, its code ships but draws nothing.

## Limits

- A search looks at 4000 cells at most. In a very large open scene without a tilemap, raise `path.cellSize`.
- Enemies plan around solids, not around each other: in a corridor one body wide, two who meet push each other.
- Noises go through walls.
- Everyone in a chase costs time: 30 enemies who surround one target among 20 walls take about 1.6 ms a step and 100 take about 8 ms, measured in Node on a busy desktop.
- Sight is measured to the center of a target: someone half hidden behind a wall is either seen or not.
