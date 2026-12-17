# Turn-based battles

`@blacklight/rpg` plays turn-based battles from definitions: you write skills, statuses, enemies and stats as data, and the package runs the rules, the AI and the screens. The rules live in `@blacklight/rpg/battle`, which draws nothing. Two views show them: the face-to-face screen on this page, and the board of [Tactics battles](./rpg-battle-tactics). A skill, a status or an enemy works the same in both.

```sh
pnpm blacklight add @blacklight/rpg
pnpm blacklight add @blacklight/ui
```

Import the styles once, for instance in the entry scene:

```ts
import '@blacklight/rpg/style.css';
```

<LiveExample src="rpg/battle" hint="Arrows and Enter, or click. Change the view, the skills or the enemies in the code." />

## Definitions

Each `define…` function takes named definitions and keeps the names for the types. `defineRpg` joins them and checks every reference between them, so a skill that inflicts a status nobody defined fails at start, with the closest name in the message.

```ts
import {
  defineElements,
  defineEnemies,
  defineRpg,
  defineSkills,
  defineStatuses,
} from '@blacklight/rpg';

export const rpg = defineRpg({
  elements: defineElements({ fire: { name: 'Fire' } }),
  statuses: defineStatuses({
    sleep: { name: 'Sleep', duration: 2, blocks: ['act'], endsOnDamage: true },
  }),
  skills: defineSkills({
    ember: {
      name: 'Ember',
      element: 'fire',
      cost: { mp: 4 },
      target: 'enemy',
      effects: [{ type: 'damage', stat: 'magic', power: 120 }],
    },
    lull: {
      name: 'Lull',
      target: 'enemy',
      effects: [{ type: 'status', status: 'sleep', chance: 70 }],
    },
  }),
  enemies: defineEnemies({
    moth: {
      name: 'Lamp moth',
      stats: { maxHp: 34, attack: 11, defense: 4, speed: 9 },
      affinities: { fire: 'weak' },
      experience: 12,
    },
  }),
});
```

A skill has a `target` (`enemy`, `all-enemies`, `random-enemy`, `ally`, `all-allies`, `self`, `fallen-ally`) and a list of `effects`, applied in order to each target:

| Effect   | Main fields                                                         | What it does                                                                                  |
| -------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `damage` | `power`, `stat`, `element`, `accuracy`, `critical`, `hits`, `drain` | Hits with a percentage of a stat. `magic` is resisted by `resistance`, the rest by `defense`. |
| `heal`   | `amount`, `percent`, `power`, `resource`                            | Restores hit points, or magic points with `resource: 'mp'`.                                   |
| `status` | `status`, `chance`, `duration`                                      | Puts a status on the target.                                                                  |
| `cure`   | `statuses`                                                          | Removes these statuses, or every ailment.                                                     |
| `revive` | `percent`                                                           | Brings a fallen ally back.                                                                    |

Items use the same effects in their `use` field. A status can change stats, hurt or heal every turn, block actions, skills or movement, end when its bearer is hit, and cancel other statuses. Affinities are `weak`, `resist`, `immune`, `absorb` and `reflect`.

To have names checked by TypeScript everywhere, register them once:

```ts
declare module '@blacklight/rpg' {
  interface RpgRegister {
    skills: keyof typeof rpg.skills;
    enemies: keyof typeof rpg.enemies;
  }
}
```

## A battle in a scene

```ts
import { createBattle, memberUnit } from '@blacklight/rpg/battle';
import { playBattle } from '@blacklight/rpg/ui';

const battle = createBattle(rpg, {
  seed: this.random.int(0, 1e9),
  party: party.map((member) => memberUnit(rpg, member)),
  enemies: ['moth', 'moth'],
  items: { potion: 3 },
});
const result = await playBattle(this, battle, { view: 'first-person' });
```

`playBattle` opens over the scene, which reads no input meanwhile, and resolves when the player closes the result. The battle works on copies: your party, bag and money do not change. `result` holds what to write back.

| Field       | Meaning                                                                             |
| ----------- | ----------------------------------------------------------------------------------- |
| `outcome`   | `'won'`, `'lost'`, `'fled'` or `'draw'`, for the party.                             |
| `rewards`   | `experience`, `money` and `items` of the fallen enemies. Zero unless the party won. |
| `party`     | `id`, `hp`, `mp` and lasting `statuses` of each member.                             |
| `itemsUsed` | Items to take out of the bag.                                                       |
| `reason`    | Why it stopped early: `surrender`, `disconnected`, `timeout`…                       |

Options of `playBattle`:

| Option       | Default   | Meaning                                                                                                      |
| ------------ | --------- | ------------------------------------------------------------------------------------------------------------ |
| `view`       | `'party'` | `'party'` shows both sides; `'first-person'` shows the enemies, the party being cards at the bottom.         |
| `background` | plain     | Any CSS background. `'transparent'` shows the scene.                                                         |
| `images`     | none      | Image URL per actor or enemy name. Without one, a placeholder figure is drawn.                               |
| `objects`    | none      | Returns the game object of a unit the scene draws itself; the screen adds its bar, cursor and numbers to it. |
| `onEvent`    | none      | Called before each event is shown. Return a promise to hold the next one, during an animation for instance.  |
| `speed`      | `1`       | Speed of the animations. `0` skips them.                                                                     |
| `enemyHp`    | `true`    | Shows hit points under the enemies.                                                                          |
| `summary`    | `true`    | Shows the result and the rewards.                                                                            |
| `controller` | the AI    | Who plays the other side: see [Online duels](#online-duels).                                                 |

Every command can be given with a gamepad, the keyboard, a mouse or a finger. Colors and fonts come from the [theme](./ui-style). The texts are English until `locales/<lang>.json` translates them under `rpg.battle`; `BATTLE_MESSAGES` lists the keys. Names of your own definitions are looked up too: `rpg.skills.ember.name`, `rpg.skills.ember.description`.

The screen keeps its text readable on a phone by laying itself out again rather than shrinking. That needs the whole window: use `mode: 'extend'` in the game's `resolution` for a portrait phone, since `letterbox` leaves a thin band.

## Turn order

| `order`    | Who acts                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------- |
| `'speed'`  | Everyone once per round, the fastest first. The default.                                                            |
| `'gauge'`  | Each unit fills a gauge at its speed and acts when it is full, so a unit twice as fast acts twice as often.         |
| `'rounds'` | Everyone picks a command first, then the round is played by speed. `priority` on a skill goes before speed.         |
| `'phases'` | One whole side, then the other, in any order inside a side. The default of [tactics battles](./rpg-battle-tactics). |

The gauge advances between turns, not in real time: the player can think as long as needed, and the battle stays a list of actions.

With `oneMore: true`, hitting a weakness or landing a critical hit knocks the target down and gives the attacker another turn, once per target until it stands up at its next turn. It cannot be combined with `'rounds'`.

## Enemy AI

An enemy's `ai` is a table. Among the rows that can be played now, one is drawn by `weight`.

```ts
ai: [
  { skill: 'mend', when: { allyBelow: 40 }, weight: 4 },
  { skill: 'lull', when: { targetWithout: 'sleep' } },
  { action: 'attack', prefer: 'weakest', weight: 2 },
];
```

Conditions are `hpBelow`, `hpAbove`, `fromTurn`, `everyTurns`, `allyBelow`, `allyFallen`, `alone` and `targetWithout`. For a boss with a plan, `ai: 'boss'` names a function given in `rules: { ai: { boss: ({ battle, unit, random }) => … } }`. It returns an action and must only use what it receives, never the clock or `Math.random()`.

`rules` also replaces the damage formula and the percentages of weaknesses, resistances, critical hits and guard. A hit does `attack × power / 100 − defense / 2`, give or take 10 %, and at least 1.

## The core alone

`Battle` has no clock and no picture, so a test, a server or a view of your own can drive it.

```ts
while (battle.next) {
  const unit = battle.next.units[0]!;
  const action = {
    type: 'attack',
    unit,
    target: battle.targets(unit, { type: 'attack' })[0]!,
  } as const;
  const refusal = battle.check(action); // { code: 'cost', message: 'Ember costs 4 MP; Noor has 2.' }
  const events = refusal ? battle.auto() : battle.act(action);
}
```

- `battle.state` is plain JSON. `Battle.resume(rpg, { setup: battle.setup, state })` continues a saved battle.
- `battle.log` holds the setup and the actions. `Battle.replay(rpg, log)` plays it again to the same state, byte for byte, on every JavaScript engine. `battle.checksum()` compares two battles.
- `check` refuses an illegal action with a code and a sentence; `act` throws the same refusal.
- `forecast`, `targets`, `affected` and `upcoming` answer what a menu needs to know.

A log only fits the definitions and rules it was recorded with: change a skill's power and old replays go another way.

## Online duels

Two players fight each other over [`@blacklight/net`](./networking), through the relay or a local network.

```ts
import { Duel } from '@blacklight/rpg/online';

const duel = new Duel(match, {
  data: rpg,
  team: { units: party.map((member) => memberUnit(rpg, member)), items: { potion: 2 } },
  battle: { order: 'rounds' },
  accept: ({ units }) => (units.length > 4 ? 'Four units at most.' : undefined),
});
client.events.on('close', () => duel.connectionLost());
this.listen(this.game.events, 'step', () => duel.poll());

const battle = await duel.ready;
await playBattle(this, battle, { controller: duel });
console.log(duel.ended); // { winner: 'party', won: true, reason: null }
```

Player 1 is the `party` side and player 2 the `enemies` side; each sees itself on its own side of the screen. Both machines run the battle and exchange only decisions. A decision travels in two steps: first its SHA-256 fingerprint, then, once both fingerprints are in, the decision. A modified game can neither read the other player's command before its own is fixed nor change it afterwards. Each exchange also mixes random text from both players into the seed, so nobody knows the next roll.

Each machine checks every action against the rules and against who owns the unit. An action that fails, a decision that does not match its fingerprint, or a team refused by `accept` loses the duel with the reason `invalid`. Stats come from the other player's machine: `accept` is where you refuse impossible ones.

A player who leaves loses at once (`disconnected`). After `turnTime` (60 s) the units play by themselves, and a player whose game stops answering loses after `patience` more (15 s). `duel.surrender()` gives up.

## Limits

- Both sides are fixed for the whole battle: no third side, no reinforcements, no unit that changes side.
- Stats and damage are whole numbers.
- With `'rounds'`, a command cannot be taken back once given, and it is played by the next standing target if its own has fallen.
- The figures of the face-to-face screen are still images. For animated battlers, draw them in the scene and pass `objects` and `onEvent`.
- A duel has two players, one per machine. Two people who agree to cheat together can: there is no referee on a server. Two modified clients are outside what fingerprints protect.
- Browsers slow down timers in a hidden tab. A player who leaves the tab for longer than `turnTime` and `patience` loses by timeout.
- Levels, experience curves and the bag are not part of a battle.
