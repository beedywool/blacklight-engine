# Relay server

`@blacklight/relay` is the server online games connect to: it holds rooms, gives them codes, lists public rooms of a game and forwards messages between the members of a room. It does not run game code and does not look inside game messages, so one relay serves every game.

It runs three ways: as a Docker container on a server, as a Node command, or inside the desktop app for LAN play.

## Docker

```sh
pnpm --filter @blacklight/relay build
docker build -t blacklight-relay servers/relay
docker run -d --restart unless-stopped -p 5360:5360 --name relay blacklight-relay
curl http://localhost:5360/health   # {"ok":true,"peers":0,"rooms":0,"started":0}
```

The build bundles the server and its one dependency (`ws`) into `dist/relay.cjs`; the image is `node:24-alpine` plus that file, runs as the `node` user and has a health check on `/health`.

Put it behind a reverse proxy that terminates TLS, so games served over HTTPS connect with `wss://`. The proxy must forward WebSocket upgrades on `/`:

```nginx
location / {
  proxy_pass http://127.0.0.1:5360;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_read_timeout 120s;
}
```

## Node

In a game, `pnpm blacklight add @blacklight/relay` installs the relay of the game's engine release. On a server without a game, install it from the release's asset (here 1.2.0; take the version of your games' engine):

```sh
pnpm add https://github.com/beedywool/blacklight-engine/releases/download/v1.2.0/blacklight-relay-1.2.0.tgz
pnpm exec blacklight-relay
```

| Variable                     | Default   | Meaning                 |
| ---------------------------- | --------- | ----------------------- |
| `BLACKLIGHT_RELAY_PORT`      | `5360`    | TCP port.               |
| `BLACKLIGHT_RELAY_HOST`      | `0.0.0.0` | Interface to listen on. |
| `BLACKLIGHT_RELAY_MAX_ROOMS` | `1000`    | Rooms open at once.     |
| `BLACKLIGHT_RELAY_MAX_PEERS` | `5000`    | Connections at once.    |

From code:

```ts
import { startRelay } from '@blacklight/relay';

const relay = await startRelay({ port: 5360 });
console.log(relay.urls); // ['ws://192.168.1.20:5360', …] LAN addresses first
await relay.close();
```

| `startRelay` option | Default     | Meaning                                                                                                  |
| ------------------- | ----------- | -------------------------------------------------------------------------------------------------------- |
| `port`              | `5360`      | `0` picks a free port (tests).                                                                           |
| `host`              | `'0.0.0.0'` | Interface.                                                                                               |
| `keepalive`         | `20000`     | Ms between pings; a connection silent for two pings is closed.                                           |
| `maxRooms`          | `1000`      | Rooms open at once.                                                                                      |
| `maxPeers`          | `5000`      | Connections at once.                                                                                     |
| `spectatorLimit`    | `32`        | Most spectator places a room may ask for.                                                                |
| `minMembersToStart` | `1`         | Machines with players a room needs before its host may start (`too-few-members` otherwise).              |
| `resumeMs`          | `10000`     | Ms a member whose connection dropped keeps its place (room, member id, match) to come back.              |
| `loadMs`            | `0`         | Ms a machine has to send its first match message after a start before it leaves the room; `0`: no limit. |
| `log`               | none        | Receives one line per room created, started and closed.                                                  |

## LAN hosting from the desktop app

`hostLan(game)` in `@blacklight/net` calls the native module `relay`, which `@blacklight/native` registers in Electron's main process from `relayNativeModule()` of this package:

| Method         | Argument            | Result                                                                                       |
| -------------- | ------------------- | -------------------------------------------------------------------------------------------- |
| `relay.start`  | `{ port?: number }` | `{ port, urls, local }`; starts once, later calls return the running relay. Port 1024–65535. |
| `relay.stop`   | none                | Stops it and disconnects its members.                                                        |
| `relay.status` | none                | `{ running, port?, rooms, peers }`.                                                          |

Arguments come from the renderer and are validated before use. The OS firewall may ask the player to allow incoming connections the first time.

## Dropped connections and comebacks

`RelayClient` comes back by itself when its connection drops while it is in a room: it emits `reconnecting`,
tries again after 0.25 s, 0.5 s, 1 s, 2 s… for `reconnectMs` (10 s by default, its `connect` option), and
introduces itself with the secret `token` the relay gave it in `welcome`. The relay kept the member's place for
`resumeMs` meanwhile (the others see the member `away` in the room), so it gets the same member id, the room, and
the running match back: `reconnected`, then `room` and `start` again. A start it already had (same
`StartInfo.match` number) is not handed out a second time, so the game does not restart; the rollback session
resends the inputs the others did not acknowledge, and the match goes on.

Too late (or the relay restarted): a connection that comes back as someone new is out of the room (`leftRoom`);
no connection at all within `reconnectMs` ends with `close`. `close()` on purpose leaves the room at once.

Each start reaches a waiting `match()` once: give it an `AbortSignal` (`match({ signal })`) from the screen
that waits, so a screen that closed does not start the next match too.

## Protocol

Control messages are JSON text frames; game data are binary frames. A client sends `hello` (name, game id, protocol version) first, then `create`, `join`, `list`, `ready`, `start`, `leave`, `ping`; requests carry an `id` and answers echo it as `re`. The server answers `welcome`, `room` (the whole room after any change), `rooms`, `start` (seed, numbered players, spectators, `late` for spectators joining a started match), `left` (a member left a started match), `left-room`, `error` (with a `code`), `pong`.

A binary frame from a client starts with the target member id (`0` for every other member); the server replaces it with the sender's id and forwards the frame. Frames are limited to 64 KiB. The types are in `@blacklight/net/protocol`.

## Limits

- One process, rooms in memory: a restart closes every room. Run one relay per region rather than a cluster.
- No accounts, no rate limiting beyond the size limits: anyone who knows the address can create rooms. Put it behind a proxy with rate limits for a public deployment.
- The relay forwards inputs without checking them (it is not authoritative).
- WebSocket runs over TCP: on a lossy connection a lost packet delays the following ones, which shows as rollbacks or short waits.
