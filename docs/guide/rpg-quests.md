# Quests

A quest is a list of named steps and what it gives at the end. Steps move on by a condition or from a script, the journal shows them, and the reward is given once.

<LiveExample src="rpg/quests" hint="Read the board, pick three flowers, come back. Escape opens the menu: the journal is one of its pages." />

```ts
import { defineQuests } from '@blacklight/rpg';

export const quests = defineQuests({
  'lost-bell': {
    name: 'The lost bell',
    description: 'The village bell was put away, and nobody dares to fetch it.',
    steps: {
      find: { text: 'Find the bell in the cellar.', when: { items: { bell: 1 } } },
      return: { text: 'Bring the bell back to Orla.' },
    },
    reward: { money: 50, experience: 30, items: { charm: 1 } },
  },
});

declare module '@blacklight/rpg' {
  interface RpgRegister {
    quests: typeof quests;
  }
}
```

With the quests registered, `isAt('lost-bell', 'retrun')` is a type error.

## Steps

A step with `when` ends by itself as soon as its condition holds, wherever the party is: the second step above starts when the bell enters the bag, from a chest, a shop or a battle. A condition that already holds when the step begins ends it at once. A step without `when` waits for a script.

```ts
orla: async ({ rpg, say, take, startQuest, complete }) => {
  if (rpg.quests.isAt('lost-bell', 'return')) {
    await take('bell');
    return complete('lost-bell');
  }
  if (rpg.quests.status('lost-bell') === 'none') {
    await say('Our bell lies in the cellar.');
    await startQuest('lost-bell');
  }
},
```

| `rpg.quests`             | Meaning                                                                 |
| ------------------------ | ----------------------------------------------------------------------- |
| `status(quest)`          | `'none'`, `'active'`, `'completed'` or `'failed'`.                      |
| `step(quest)`, `isAt(…)` | The step it is at, while active.                                        |
| `list(status?)`          | What the journal shows.                                                 |
| `start(quest)`           | `false` when it is active or completed. A failed quest can start again. |
| `advance(quest, step?)`  | The next step, or a later one by its name. Past the last, it completes. |
| `complete(quest)`        | Gives the reward. `false` when the quest is not active.                 |
| `fail(quest)`            | Ends it without reward.                                                 |

The helpers with the same names in a script also tell the player.

## Conditions

The same conditions serve quests and shops. Everything given must hold.

```ts
when: { flags: { 'storm-over': true }, atLeast: { lanterns: 3 }, quests: { garland: 'completed' } }
when: ({ state, count }) => state.is('storm-over') || count('rope') > 0
```

| Field     | Holds when                                          |
| --------- | --------------------------------------------------- |
| `flags`   | Switches of `game.state` have these values.         |
| `atLeast` | Counters of `game.state` reach these values.        |
| `items`   | The bag has that many. What is worn does not count. |
| `quests`  | Other quests stand there.                           |
| `money`   | The party has at least that much.                   |
| `level`   | Its highest member is at least at that level.       |

A function can read `state`, `count(item)`, `quest(name)`, `money` and `level`. It runs each time the state changes, so keep it short, and change nothing in it.

## Listening

```ts
this.listen(rpg.events, 'quest-advanced', ({ quest, step }) => {
  if (quest === 'lost-bell' && step === 'return') this.audio.play('bell');
});
```

The events are sent when something happens, not when a save is loaded or a snapshot restored.

## Limits

- Steps are a line, not a tree. For two ways through a story, use two quests, or `advance` past the steps that do not apply. A quest never goes back a step.
- A completed quest cannot start again. For a daily errand, use a counter and a script.
- A save made at a step that an update of the game removed continues at the first step. Keep the names of steps when you change their text.
