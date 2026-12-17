# Matchmaking

`@blacklight/matchmaker` is a server that puts strangers together: players queue for a mode, the server groups those who are close to a same region and of a same level, and everybody meets in a room of the [relay](./networking-relay), where the match starts. You host it, like the relay. Friends who already know each other do not need it: a [room code](./networking#rooms-and-lobby) is enough.

```ts
import { findMatch } from '@blacklight/net';
import { MatchmakingScreen } from '@blacklight/ui';

const search = findMatch('wss://match.example.com', {
  game: this.game.config.id,
  player: playerId, // an account id, or a random id kept in game.settings
  name: 'Ana',
  mode: 'duel',
  rating: 1240,
});
const choice = await this.ui.modal(MatchmakingScreen, { search, mode: 'Duel' });
if (choice === 'found') {
  const { match, relay } = await search.result;
  this.goto('arena', { match });
}
```

The server runs without any configuration: every game id and mode name is accepted, a match has two players, and the relay is expected on port `5360` of the same host. Everything about who plays with whom can be [tuned](#tuning) without touching its code.

`match` is the same `OnlineMatch` a lobby gives: pass it to [`rollback`](./networking#rollback) or `lockstep`. Close `relay` when the match is over.

<LiveExample src="concepts/matchmaking" hint="The waiting screen over a pretend search: accept the match, then players arrive. The next search finds nobody. Enter or click to look again, Escape cancels." />

## Searching

| `findMatch` option | Default  | Meaning                                                                                                         |
| ------------------ | -------- | --------------------------------------------------------------------------------------------------------------- |
| `game`             | required | Game id, as in the server's configuration.                                                                      |
| `player`           | required | Id of the player. The other players never get it.                                                               |
| `name`             | required | Name shown to the others. It goes to the relay, not to the matchmaker.                                          |
| `mode`             | required | Mode, as named in the server's configuration.                                                                   |
| `players`          | `1`      | Players on this machine.                                                                                        |
| `friends`          | `0`      | Players on other machines who come along (below).                                                               |
| `rating`, `played` | none     | Rating of the party and rated matches played, as `report()` gave them last time.                                |
| `regions`          | all      | Regions accepted. The client measures the latency to the relay of each and leaves out those that do not answer. |
| `roles`            | all      | Roles accepted, the preferred one first: `['healer', 'tank']`, or one list per player of the party.             |
| `attributes`       | none     | Up to 16 values for [your own rule](#your-own-rule): `{ language: 'fr', crossplay: true }`.                     |
| `joinTimeout`      | `20`     | Seconds everybody has to reach the relay room.                                                                  |
| `token`            | none     | Access token, for a server that checks who connects.                                                            |

`search.status` says what is happening: `phase` is `connecting`, `searching`, `accepting`, `joining`, `done` or `failed`, with the seconds waited, how many players wait, how many of the match have accepted or arrived, and its bots. `search.events` emits `status` at least once per second. `search.accept()` accepts a match in a mode that asks; `search.cancel()` declines it, or leaves.

`search.result` resolves with:

| Field            | Meaning                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------ |
| `match`, `relay` | The match to give to the scene, and the connection behind it.                                    |
| `bots`           | Bots the game adds. They take the player numbers after the last player.                          |
| `teams`          | Team of each player number, then of each bot, from 0: `teams[number - 1]`. In a mode with teams. |
| `roles`          | Role of each player number, then of each bot. In a mode with roles.                              |
| `report(places)` | Says how the match ended, see [Ratings](#ratings).                                               |

It rejects with a `MatchmakingError`. Its `code` is `cancelled`, `timeout` (nobody suitable in the time of the mode), `closed` (the matchmaker cannot be reached), `relay` (the relay cannot), `not-accepted` (no answer in time), `penalty` (with the seconds to `wait`), or what the server refused: `unknown-game`, `unknown-mode`, `unknown-region`, `latency`, `party-size`, `roles`, `refused`, `version`, `busy`, `rate-limit`, `bad-request`.

When a player of the match leaves or does not arrive before the start, the others go back to the queue on their own. Once the match has begun, a player who leaves is the business of the session (see [Networking](./networking#spectators-and-players-who-leave)).

### Friends together

A party is a relay room of your own. Its leader searches for everybody with `friends`, and sends each match found to the others, who enter it with `joinMatch`:

```ts
// The leader
const search = findMatch(url, {
  ...options,
  friends: party.room!.members.length - 1,
});
search.events.on('found', (found) => party.setRoomData({ found }));

// Each friend
party.events.on('room', async (room) => {
  if (!room.data.found) return;
  const { match } = await joinMatch(room.data.found as FoundMatch, { game: id, name: 'Bo' });
  this.goto('arena', { match });
});
```

A match can fall through: `joinMatch` then throws with `code` `left`, and the next `found` brings another.

### Waiting screen

`MatchmakingScreen` shows the time, the players waiting, accepted or arrived, Accept and Decline when the mode asks, Cancel, and, when a search fails, the reason with Try again. It works with keyboard, gamepad, mouse and touch, and closes with `'found'`, `'cancelled'`, `'retry'` or `'failed'`. On `'retry'`, start a new search and open it again.

It follows the [theme](./ui-style) of the game, each part has a class (`bl-match__title`, `bl-match__time`, `bl-match__seat`…) and its texts are the `bl.match.*` messages. To replace it, open a component of yours: it needs nothing more than `search.status`, `search.events`, `accept()` and `cancel()`, the `MatchSearchView` interface. `findMatch` does not need a screen at all.

## Tuning

The configuration is a JSON file, or a module when it holds functions:

```js
// matchmaker.config.mjs
export default {
  regions: {
    eu: 'wss://relay-eu.example.com',
    us: 'wss://relay-us.example.com',
  },
  games: {
    'dev.example.mygame': {
      duel: { preset: 'ranked', timeout: 600 },
      arena: {
        teams: [3, 3],
        roles: { tank: 1, healer: 1, damage: 1 },
        skill: {
          curve: [
            [0, 80],
            [60, 400],
          ],
        },
        latency: {
          steps: [
            [0, 60],
            [20, 120],
            [45, 'any'],
          ],
        },
        tooFew: { then: 'bots', after: 60 },
        accept: 15,
      },
    },
  },
};
```

From TypeScript, `defineMatchmaker(config)` of `@blacklight/matchmaker` types it. A configuration that is not valid stops the server at start with the list of what is wrong, misspelt options included.

### Widening

What a player accepts grows with the time waited, separately for skill, latency, team balance and the difference between parties. Each takes a widening:

| Value                                           | Meaning                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------- |
| `100`                                           | 100, however long the wait.                                               |
| `'any'`                                         | No limit.                                                                 |
| `{ steps: [[0, 100], [20, 250], [60, 'any']] }` | 100 at first, 250 from 20 seconds on, anything from 60 on.                |
| `{ curve: [[0, 100], [60, 500]] }`              | A straight line between the points: 300 after 30 seconds, 500 from 60 on. |

Everybody in a match must accept it: somebody who arrives does not get an opponent far from their level because that one has waited for long.

### Options of a mode

| Option             | Default                                          | Meaning                                                                                                                                                                                  |
| ------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preset`           | none                                             | `casual`, `ranked` or `small` (below). The other options replace those of the preset.                                                                                                    |
| `players`          | `2`, or the sum of `teams`                       | Players of a full match, 2 to 8.                                                                                                                                                         |
| `teams`            | none                                             | Size of each team: `[2, 2]`, `[1, 4]`.                                                                                                                                                   |
| `roles`            | none                                             | Roles each team needs, adding up to its size: `{ tank: 1, healer: 1 }`.                                                                                                                  |
| `tooFew`           | `'wait'`                                         | When the longest wait reaches `after` (30 s) without a full match: `'wait'`, `'start'` with at least `min` players, or fill up with `'bots'`. Either the word, or `{ then, after }`.     |
| `min`              | `players`                                        | Fewest players to begin with. Set alone, it means `tooFew: 'start'`. `2` with `'start'`, `1` with `'bots'`.                                                                              |
| `party.min`        | `1`                                              | Fewest players of a party. `2` closes the mode to solo players.                                                                                                                          |
| `party.max`        | `players - 1`, or the largest team               | Most players of a party. `1` closes it to parties.                                                                                                                                       |
| `party.together`   | `'team'`                                         | `'team'` keeps a party in one team; `'match'` may split it to balance the teams.                                                                                                         |
| `party.difference` | `'any'`                                          | Widening. Difference between the largest party of each team (of the match, without teams). `0`: two friends only meet two friends.                                                       |
| `skill`            | curve: 100, 550 at 45 s, any at 60 s             | Widening. Distance between two ratings. `false`: skill is not used.                                                                                                                      |
| `latency`          | curve: 60, 120 at 20 s, 250 at 45 s, any at 60 s | Widening. Latency to the relay in ms, which decides when farther regions open. The closest region of a player is always accepted.                                                        |
| `maxLatency`       | none                                             | Latency nobody plays with, closest region included.                                                                                                                                      |
| `regions`          | all                                              | Regions the mode is played in.                                                                                                                                                           |
| `balance`          | `'any'`                                          | Widening. Distance between the average ratings of two teams. The best balance is looked for in any case.                                                                                 |
| `weights`          | below                                            | What makes a possible match better than another.                                                                                                                                         |
| `recent`           | `{ opponents: 'ignore' }`                        | `'avoid'` or `'prefer'` the opponents of the last `minutes` (15). It moves the score; it forbids nobody.                                                                                 |
| `accept`           | `false`                                          | Seconds everybody has to accept the match.                                                                                                                                               |
| `afterFailure`     | `'keep'`                                         | Place in the queue when somebody else broke the match: `'keep'` the time waited, `'front'`, or `'back'` as a new search.                                                                 |
| `penalty`          | `false`                                          | For declining, not answering, or leaving before the start: `seconds` (30) without searching, `times` (2) more at each repeat up to `max` (600), forgotten after `forget` (3600) seconds. |
| `timeout`          | `180`                                            | Seconds before a search ends without a match.                                                                                                                                            |
| `rating`           | see [Ratings](#ratings)                          | How ratings start and change.                                                                                                                                                            |
| `rule`, `rate`     | none                                             | [Your own functions](#your-own-rule).                                                                                                                                                    |

Among the matches a party could play, the server takes the one with the highest score: minutes waited by its parties × `wait`, minus each of these × its weight.

| Weight    | Default | Counted                                                     |
| --------- | ------- | ----------------------------------------------------------- |
| `skill`   | `1`     | Highest rating minus lowest, per 100 points.                |
| `latency` | `1`     | Highest latency, per 100 ms.                                |
| `balance` | `1`     | Distance between the averages of the teams, per 100 points. |
| `party`   | `0.5`   | Difference of party sizes, per player.                      |
| `recent`  | `1`     | Pairs of opponents who met recently, added with `'prefer'`. |
| `wait`    | `0.5`   | Each minute waited by each party.                           |

### Presets

Measured with the simulator on a mode of two players, one region, 12 arrivals per minute, over one hour:

| Preset   | For                                                                                        | Median wait | 90 % wait | 90 % skill gap |
| -------- | ------------------------------------------------------------------------------------------ | ----------- | --------- | -------------- |
| `casual` | A match soon, with less regard to skill.                                                   | 1 s         | 13 s      | 296            |
| `ranked` | Fair matches: strict limits, balanced teams, accept step, penalties, 10 placement matches. | 8 s         | 46 s      | 92             |
| `small`  | A game with few players: everything opens after 10 s, bots after 30 s.                     | 1 s         | 12 s      | 360            |

`PRESETS` exports them, to read or to copy.

### Options of the server

| Option                     | Default                      | Meaning                                                                                |
| -------------------------- | ---------------------------- | -------------------------------------------------------------------------------------- |
| `regions`                  | port `5360` of the same host | Relay of each region. Given to the players: `wss://` for a game served over HTTPS.     |
| `games`                    | any                          | Modes of each game id. A game with no mode (`{}`) accepts any name, with the defaults. |
| `interval`                 | `500`                        | Milliseconds between two rounds of matching. Longer rounds see more players at once.   |
| `limits.connections`       | `5000`                       | Connections at once.                                                                   |
| `limits.perAddress`        | `20`                         | Connections at once from one address.                                                  |
| `limits.connectsPerMinute` | `60`                         | New connections per minute from one address.                                           |
| `limits.burst`             | `20`                         | Messages a connection may send at once.                                                |
| `limits.messagesPerSecond` | `1`                          | Messages it earns back per second.                                                     |

### Your own rule

`rule` sees each possible match within the limits above, and answers `false` to refuse it, `true` to keep the server's score, or a number in its place:

```js
rule: ({ parties, score }) => {
  const [first] = parties;
  if (parties.some((p) => p.attributes.language !== first.attributes.language)) return false;
  return parties.every((p) => p.rating < 800) ? score + 5 : score; // beginners together
},
```

A candidate has `parties` (players, rating, seconds waited, latency, `attributes`, teams), `region`, `bots`, `skillGap`, `balance`, `latency` and `score`. To decide about skill or latency yourself, open the limit first (`skill: 'any'`). Keep the rule fast and free of random values. A rule that throws refuses the match and is logged.

### Simulator

`simulate` runs the real server on made-up players in simulated time, an hour in a second or so, and reports what they would live. The same seed gives the same report, so two configurations can be compared:

```sh
node servers/matchmaker/dist/matchmaker.cjs simulate matchmaker.json --mode duel --per-minute 4 --minutes 120
```

```text
parties       457
played        448 (98 %)
found nobody  9 (2 %)
left          0 (0 %)
waiting       0 (0 %)
matches       224, 2 players on average, 0 bots, 0 fell through

                  median      90 %       max
wait                16 s      88 s     278 s
skill gap             55       148       327
team gap               0         0         0
latency            30 ms     30 ms     30 ms
```

A population of your own goes in a file, given with `--population`:

```json
{
  "perMinute": 4,
  "deviation": 300,
  "parties": { "1": 0.7, "2": 0.3 },
  "places": [
    { "share": 0.8, "latency": { "eu": 25, "us": 110 } },
    { "share": 0.2, "latency": { "eu": 120, "us": 30 } }
  ],
  "roles": { "tank": 0.2, "healer": 0.2, "damage": 0.6 },
  "leave": 0.05
}
```

`simulate(config, options)` of `@blacklight/matchmaker` does the same from code and returns the report, for a test that fails when a change makes people wait. Made-up players come at a steady rate with ratings around an average: real ones come in waves, so watch the [counters](#counters) too.

## Ratings

The winner's game and the loser's both say how the match ended. When more than half of the parties say the same, the server computes the new ratings and gives each its own:

```ts
const { match, report } = await search.result;
// At the end: the place of each player number, the same for a team or a draw
const after = await report([2, 1]);
if (after) this.game.settings.set('rating', after); // { rating, played }, for the next search
```

`report` resolves with `undefined` when they do not agree within a minute. The server keeps no ratings: the game brings them back with the next search. To keep them yourself, pass `onRated` to `startMatchmaker`, which gets the ids, places and ratings of each result, and give them back with `verify` ([below](#checking-players)).

The update is Elo: what a player gains depends on who was beaten, and each player of a larger match is compared with every other. In a mode with teams, the averages of the teams are compared and everybody moves with their team. A party has one rating. Modes with `skill: false` have no ratings.

| `rating` option     | Default | Meaning                                                               |
| ------------------- | ------- | --------------------------------------------------------------------- |
| `start`             | `1000`  | Rating of somebody who brings none.                                   |
| `change`            | `32`    | Most points won or lost in a match.                                   |
| `placement.matches` | `0`     | First matches of a player that move the rating by `placement.change`. |
| `placement.change`  | `64`    | Most points won or lost in one of them.                               |
| `floor`             | `0`     | No rating goes below.                                                 |

`rate` replaces it. It gets `ratings`, `places`, `played` and `teams`, one value per party, and returns the new ratings:

```js
rate: ({ ratings, places }) => ratings.map((rating, i) => rating + (places[i] === 1 ? 10 : -5)),
```

`updateRatings(ratings, places)` of `@blacklight/net` is the same Elo for a server of your own.

## Hosting

### Docker

```sh
pnpm --filter @blacklight/matchmaker build
docker build -t blacklight-matchmaker servers/matchmaker
mkdir -p config && cp servers/matchmaker/matchmaker.example.json config/matchmaker.json
docker run -d --restart unless-stopped -p 5361:5361 --name matchmaker \
  -v "$PWD/config:/config:ro" -e BLACKLIGHT_MATCHMAKER_CONFIG=/config/matchmaker.json \
  blacklight-matchmaker
curl http://localhost:5361/health   # {"ok":true,"peers":0,"waiting":0,"matches":0}
```

Mount the folder, not the file: editors replace a file they save, and a container keeps seeing the old one. `servers/docker-compose.yml` has the server as the `matchmaker` service, under the profile `matchmaking`.

### Node

The build writes `dist/matchmaker.cjs`, one file with everything in it:

```sh
BLACKLIGHT_MATCHMAKER_CONFIG=./matchmaker.json node servers/matchmaker/dist/matchmaker.cjs
```

| Variable                                | Default                             | Meaning                                                                      |
| --------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------- |
| `BLACKLIGHT_MATCHMAKER_CONFIG`          | `./matchmaker.json`, when it exists | The configuration: `.json`, `.mjs` or `.js`.                                 |
| `BLACKLIGHT_MATCHMAKER_PORT`            | `5361`                              | TCP port.                                                                    |
| `BLACKLIGHT_MATCHMAKER_HOST`            | `0.0.0.0`                           | Interface to listen on.                                                      |
| `BLACKLIGHT_MATCHMAKER_MAX_PEERS`       | none                                | Replaces `limits.connections`.                                               |
| `BLACKLIGHT_MATCHMAKER_MAX_PER_ADDRESS` | none                                | Replaces `limits.perAddress`.                                                |
| `BLACKLIGHT_MATCHMAKER_TRUST_PROXY`     | `false`                             | `true` behind a reverse proxy: the address comes from its `X-Forwarded-For`. |
| `BLACKLIGHT_MATCHMAKER_STATS_TOKEN`     | none                                | Opens [`/stats`](#counters) to who has this secret.                          |

### Changing the configuration

The server reads the file again when it changes, within two seconds, or on `SIGHUP` (`docker kill -s HUP matchmaker`). Those who wait keep their place, under the new rules; a mode or a region that is gone sends its players an error. When the new configuration is wrong, the log says why and the old one stays. A module is read again by itself, not the files it imports. From code, `server.configure(config)` does the same, and throws when it is wrong.

### Counters

`GET /stats`, with the header `Authorization: Bearer <token>`, answers with numbers for each mode and nothing about anybody: players waiting, the longest wait now, the median and 90th percentile of the last 200 waits, matches made and fallen through, searches timed out and cancelled. `/health` has the totals, without a secret.

```sh
curl -H "Authorization: Bearer $TOKEN" http://localhost:5361/stats
```

### Reverse proxy

TLS and the WebSocket upgrade are the proxy's, as for the [relay](./networking-relay#docker). Set `BLACKLIGHT_MATCHMAKER_TRUST_PROXY=true`, or every player counts as one address and the limit stops the twenty-first. The server reads the last entry of `X-Forwarded-For`, the one your proxy adds. Leave the variable off without a proxy: anybody can write that header.

```nginx
location / {
  proxy_pass http://127.0.0.1:5361;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_read_timeout 120s;
}
```

### Checking players

Without more, the server believes the game about the player id and the rating. From code, `verify` asks your accounts server:

```ts
import { startMatchmaker } from '@blacklight/matchmaker';

await startMatchmaker({
  config,
  verify: async ({ player, token }) => {
    const account = await accounts.check(token);
    return account?.id === player && { rating: account.rating, played: account.played };
  },
  onRated: ({ mode, parties }) => accounts.saveRatings(mode, parties),
});
```

`false` refuses the player; `rating` and `played` replace what the game sent.

## Protection and privacy

- Every message is checked: type, length, known game, mode, region and role. A message is at most 16 KiB.
- The [limits](#options-of-the-server) cut off who connects or writes too much. A connection that says nothing for 10 seconds is closed.
- A player id holds one place: connecting again closes the first connection.
- The name of the relay room is 128 random bits, given only to its players. It is also what proves that a result comes from one of them.
- Everything is in memory; nothing is written to disk, and the log has counts only. The server knows the player id, rating, latencies, roles and attributes of who searches, until they disconnect. Ids stay longer for a match that can be rated (until its result, three hours at most), for `recent` (its `minutes`) and for `penalty` (its `forget`). The network address serves to count connections.
- Do not put anything personal in `attributes`.

## Limits

- Backfill does not exist: a match that runs cannot take new players. Its simulation starts with all of them, and the relay lets late comers watch only.
- The server does not see what happens after the start. A penalty for leaving a running match is yours to decide, with `verify`.
- When a player does not reach the relay, the server cannot tell who it was: nobody gets a penalty for it.
- One process holds the queues. Two instances do not share them, so run one per game or per group of games.
- Restarting the server ends the searches and forgets results, penalties and recent opponents; matches under way are on the relay and go on.
- For each party, the server compares a few dozen of the closest ones, not every possible match. A round over 5,000 waiting players took 0.2 to 0.5 s in matches of 2 or 8, and 1.5 s in two teams of 4, on a busy development machine; nothing else is answered meanwhile.
- Latency is measured to the relay, not between players: two players at 40 ms each are 80 ms apart.
- The relay does not know the matchmaker: anybody can still create rooms on it. Teams need a relay of the same version.
- Up to 8 players, like a relay room.
- Without `verify`, ids and ratings are what the game claims, and a modified game can claim anything. Two accomplices can report a match they did not play.
