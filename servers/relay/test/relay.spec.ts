// NET-01: relay server with rooms, codes, lobby and WebSocket transport, driven by the real
// client (RelayClient from @blacklight/net, over Node's WebSocket).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RelayClient, RelayError, type OnlineMatch } from '@blacklight/net';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@blacklight/net/protocol';
import { relayNativeModule, startRelay, type RelayServer } from '../src/index';
import { counterInstance } from '../../../packages/net/test/helpers';

let relay: RelayServer;
const clients: RelayClient[] = [];

async function client(name: string, game = 'test-game'): Promise<RelayClient> {
  const c = await RelayClient.connect(relay.local, { name, game });
  clients.push(c);
  return c;
}

function next<T>(subscribe: (resolve: (value: T) => void) => void): Promise<T> {
  return new Promise((resolve) => subscribe(resolve));
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  relay = await startRelay({ port: 0, host: '127.0.0.1' });
});

afterAll(async () => {
  for (const c of clients) c.close();
  await relay.close();
});

describe('a match starts once', () => {
  it('tells a session opened late who left meanwhile', async () => {
    const host = await client('Ana');
    const guest = await client('Bo');
    const other = await client('Cy');
    const room = await host.createRoom();
    await guest.joinRoom(room.code);
    await other.joinRoom(room.code);
    guest.setReady(true);
    other.setReady(true);
    await wait(50);
    const started = guest.match();
    const mine = await host.start();
    await started;
    // The game still loads its scene here while a player leaves.
    other.leave();
    await wait(50);
    const theirs = await guest.match();
    const sessions = [mine, theirs].map((match) =>
      counterInstance(match, { waitForPlayers: true }),
    );
    for (let i = 0; i < 60; i++) {
      for (const one of sessions) one.tick();
      await wait(2);
    }
    for (const { session } of sessions) {
      expect(session.waitingToBegin).toEqual([]);
      expect(session.frame).toBeGreaterThan(10);
    }
    host.leave();
    guest.leave();
  });

  it('hands each start to live waiters only, once, with its number', async () => {
    const host = await client('Ana');
    const guest = await client('Bo');
    const room = await host.createRoom();
    await guest.joinRoom(room.code);
    // A screen that waited, then closed (left the lobby): its wait is cancelled.
    const closed = new AbortController();
    const stale = guest.match({ signal: closed.signal });
    closed.abort(new Error('screen closed'));
    await expect(stale).rejects.toThrow('screen closed');
    let starts = 0;
    guest.events.on('start', () => starts++);
    const live = guest.match();
    guest.setReady(true);
    await wait(50);
    const first = await host.start();
    const seen = await live;
    expect(seen.id).toBe(first.id);
    expect(first.id).toBe(1);
    // The same start again (a repeated message) does not start a second game.
    (guest as unknown as { onStart(start: unknown): void }).onStart({
      match: first.id,
      seed: first.seed,
      players: first.players,
      spectators: [],
      late: false,
    });
    expect(starts).toBe(1);
    // The next match has the next number.
    await host.endMatch();
    guest.setReady(true);
    await wait(50);
    expect((await host.start()).id).toBe(2);
  });

  it('drops the waits of a member that leaves the room', async () => {
    const host = await client('Ana');
    await host.createRoom();
    const waiting = host.match();
    host.leave();
    await expect(waiting).rejects.toMatchObject({ code: 'not-in-room' });
  });
});

describe('a machine that never loads the match', () => {
  it('leaves the room after loadMs, the others play on', async () => {
    const strict = await startRelay({ port: 0, host: '127.0.0.1', loadMs: 200 });
    try {
      const host = await RelayClient.connect(strict.local, { name: 'Ana', game: 'g' });
      const guest = await RelayClient.connect(strict.local, { name: 'Bo', game: 'g' });
      const asleep = await RelayClient.connect(strict.local, { name: 'Cy', game: 'g' });
      clients.push(host, guest, asleep);
      const room = await host.createRoom();
      await guest.joinRoom(room.code);
      await asleep.joinRoom(room.code);
      const slow = asleep.member!;
      guest.setReady(true);
      asleep.setReady(true);
      await wait(50);
      const waiting = guest.match();
      const mine = await host.start();
      const theirs = await waiting;
      const left = next<number>((resolve) => mine.transport.onLeave(resolve));
      const out = next<string | undefined>((resolve) =>
        asleep.events.on('leftRoom', ({ reason }) => resolve(reason)),
      );
      mine.transport.send(new Uint8Array([1]));
      theirs.transport.send(new Uint8Array([1]));
      expect(await left).toBe(slow);
      expect(await out).toBe('not-loaded');
      expect(host.room!.members).toHaveLength(2);
    } finally {
      await strict.close();
    }
  });
});

describe('dropped connections', () => {
  const drop = (c: RelayClient) => (c as unknown as { socket: WebSocket }).socket.close();

  it('come back to their room and member id; the others see them away meanwhile', async () => {
    const host = await client('Ana');
    const guest = await client('Bo');
    const room = await host.createRoom();
    await guest.joinRoom(room.code);
    const member = guest.member;
    const away = next<void>((resolve) =>
      host.events.on('room', (state) => {
        if (state.members.some((m) => m.away)) resolve();
      }),
    );
    const back = next<void>((resolve) => guest.events.on('reconnected', resolve));
    drop(guest);
    await away;
    await back;
    expect(guest.member).toBe(member);
    await wait(50);
    expect(host.room!.members.some((m) => m.away)).toBe(false);
    expect(host.room!.members).toHaveLength(2);
  });

  it('come back into a running match without starting it again, and messages flow again', async () => {
    const host = await client('Ana');
    const guest = await client('Bo');
    const room = await host.createRoom();
    await guest.joinRoom(room.code);
    guest.setReady(true);
    await wait(50);
    const waiting = guest.match();
    const hostMatch = await host.start();
    const guestMatch = await waiting;
    let starts = 0;
    guest.events.on('start', () => starts++);
    const back = next<void>((resolve) => guest.events.on('reconnected', resolve));
    drop(guest);
    await back;
    await wait(100);
    expect(starts).toBe(0);
    const got = next<number>((resolve) =>
      hostMatch.transport.onMessage((data) => resolve(data[0]!)),
    );
    guestMatch.transport.send(new Uint8Array([42]));
    expect(await got).toBe(42);
  });

  it('leave the room for good once the relay stops waiting', async () => {
    const quick = await startRelay({ port: 0, host: '127.0.0.1', resumeMs: 150 });
    try {
      const host = await RelayClient.connect(quick.local, { name: 'Ana', game: 'g' });
      const guest = await RelayClient.connect(quick.local, {
        name: 'Bo',
        game: 'g',
        reconnectMs: 0,
      });
      clients.push(host, guest);
      const room = await host.createRoom();
      await guest.joinRoom(room.code);
      const closed = next<void>((resolve) => guest.events.on('close', () => resolve()));
      drop(guest);
      await closed;
      await wait(300);
      expect(host.room!.members).toHaveLength(1);
    } finally {
      await quick.close();
    }
  });

  it('give up after a relay restart: close, the waits for a match dropped', async () => {
    const lost = await startRelay({ port: 0, host: '127.0.0.1' });
    const host = await RelayClient.connect(lost.local, {
      name: 'Ana',
      game: 'g',
      reconnectMs: 600,
    });
    clients.push(host);
    await host.createRoom();
    const waiting = host.match();
    const events: string[] = [];
    host.events.on('reconnecting', () => events.push('reconnecting'));
    const closed = next<void>((resolve) => host.events.on('close', () => resolve()));
    await lost.close();
    await closed;
    expect(events).toEqual(['reconnecting']);
    await expect(waiting).rejects.toMatchObject({ code: 'closed' });
  });
});

describe('a relay that needs two machines to start', () => {
  it('refuses a match for one, then starts it for two', async () => {
    const strict = await startRelay({ port: 0, host: '127.0.0.1', minMembersToStart: 2 });
    try {
      const host = await RelayClient.connect(strict.local, { name: 'Ana', game: 'g' });
      const guest = await RelayClient.connect(strict.local, { name: 'Bo', game: 'g' });
      clients.push(host, guest);
      // Two players on one machine are still one machine.
      const room = await host.createRoom({ players: 2 });
      await expect(host.start()).rejects.toMatchObject({ code: 'too-few-members' });
      await guest.joinRoom(room.code);
      await guest.setReady(true);
      await wait(50);
      await expect(host.start()).resolves.toBeDefined();
    } finally {
      await strict.close();
    }
  });
});

describe('relay server', () => {
  it('answers the health check and lists LAN addresses', async () => {
    const response = await fetch(`http://127.0.0.1:${relay.port}/health`);
    expect(await response.json()).toMatchObject({ ok: true });
    expect(relay.local).toBe(`ws://127.0.0.1:${relay.port}`);
    expect(Array.isArray(relay.urls)).toBe(true);
  });

  it('refuses another protocol version and invalid names', async () => {
    await expect(RelayClient.connect(relay.local, { name: '', game: 'g' })).rejects.toThrow(
      /1 to 32/,
    );
    await expect(
      RelayClient.connect(relay.local, { name: 'x'.repeat(40), game: 'g' }),
    ).rejects.toBeInstanceOf(RelayError);
  });

  it('creates rooms with codes, lists public ones, joins and starts a match', async () => {
    const host = await client('Ana');
    const guest = await client('Bo');
    const other = await client('Cy', 'another-game');
    const room = await host.createRoom({ maxPlayers: 2, public: true, data: { mode: 'sumo' } });
    expect(room.code).toHaveLength(ROOM_CODE_LENGTH);
    expect([...room.code].every((c) => ROOM_CODE_ALPHABET.includes(c))).toBe(true);
    expect(room.host).toBe(host.member);

    const lobby = await guest.listRooms();
    expect(lobby.find((r) => r.code === room.code)).toMatchObject({
      host: 'Ana',
      players: 1,
      data: { mode: 'sumo' },
    });
    expect((await other.listRooms()).find((r) => r.code === room.code)).toBeUndefined();
    await expect(other.joinRoom(room.code)).rejects.toMatchObject({ code: 'room-not-found' });

    const updated = next<unknown>((resolve) => host.events.on('room', resolve));
    const joined = await guest.joinRoom(room.code.toLowerCase());
    expect(joined.members.map((m) => m.name)).toEqual(['Ana', 'Bo']);
    await updated;

    await expect(host.start()).rejects.toMatchObject({ code: 'not-ready', message: /Bo/ });
    await expect(guest.start()).rejects.toMatchObject({ code: 'not-host' });
    const ready = next<unknown>((resolve) =>
      host.events.on(
        'room',
        (r) => r.members.every((m) => m.ready || m.id === r.host) && resolve(r),
      ),
    );
    guest.setReady(true);
    await ready;

    const third = await client('Di');
    await expect(third.joinRoom(room.code)).rejects.toMatchObject({ code: 'room-full' });

    const guestMatch = guest.match();
    const hostMatch = await host.start('fixed-seed');
    const theirs = await guestMatch;
    expect(hostMatch.seed).toBe('fixed-seed');
    expect(theirs.players).toEqual([
      { number: 1, member: host.member, name: 'Ana' },
      { number: 2, member: guest.member, name: 'Bo' },
    ]);
    expect(hostMatch.local).toEqual([1]);
    expect(theirs.local).toEqual([2]);
    expect((await guest.listRooms()).find((r) => r.code === room.code)).toBeUndefined();

    // Binary frames: to everyone else, or to one member; the relay stamps the sender.
    const received = next<[Uint8Array, number]>((resolve) =>
      theirs.transport.onMessage((data, from) => resolve([data, from])),
    );
    hostMatch.transport.send(new Uint8Array([7, 8, 9]));
    const [data, from] = await received;
    expect([...data]).toEqual([7, 8, 9]);
    expect(from).toBe(host.member);
    const direct = next<Uint8Array>((resolve) => hostMatch.transport.onMessage((d) => resolve(d)));
    theirs.transport.send(new Uint8Array([1]), host.member);
    expect([...(await direct)]).toEqual([1]);

    // Joining a started room: only as a spectator, which gets the match as a late member.
    await expect(third.joinRoom(room.code)).rejects.toMatchObject({ code: 'started' });
    const lateMatch = third.match();
    await third.joinRoom(room.code, { spectator: true });
    expect(await lateMatch).toMatchObject({ late: true, local: [], seed: 'fixed-seed' });

    // A member leaving a started room is announced to the session transport.
    const left = next<number>((resolve) => hostMatch.transport.onLeave(resolve));
    guest.close();
    expect(await left).toBe(theirs.self);
  });

  it('shows the tag and counts the players of a member who enters a named room', async () => {
    const ana = await client('Ana');
    const bo = await client('Bo');
    await ana.enterNamedRoom('tagged', { tag: 'red' });
    const room = await bo.enterNamedRoom('tagged', { players: 2, tag: 'b'.repeat(40) });
    expect(room.members.map((m) => [m.players, m.tag])).toEqual([
      [1, 'red'],
      [2, 'b'.repeat(32)],
    ]);
    ana.close();
    bo.close();
  });

  it('enters rooms by name: the first creates, the others join, spelling kept', async () => {
    const ana = await client('Ana');
    const bo = await client('Bo');
    const room = await ana.enterNamedRoom('Salon de Ana', { maxPlayers: 4 });
    expect(room.code).toBe('Salon de Ana');
    expect(room.members.map((m) => m.name)).toEqual(['Ana']);
    const joined = await bo.enterNamedRoom('Salon de Ana');
    expect(joined.host).toBe(room.host);
    expect(joined.members.map((m) => m.name)).toEqual(['Ana', 'Bo']);
    ana.close();
    bo.close();
  });

  it("shares the host's room data with every member", async () => {
    const host = await client('Ana');
    const guest = await client('Bo');
    const room = await host.createRoom();
    await guest.joinRoom(room.code);
    await expect(guest.setRoomData({ mode: 'x' })).rejects.toMatchObject({ code: 'not-host' });
    const seen = next<{ mode?: unknown }>((resolve) =>
      guest.events.on('room', (r) => r.data.mode && resolve(r.data)),
    );
    await host.setRoomData({ mode: 'sumo' });
    expect((await seen).mode).toBe('sumo');
  });

  it('starts another match in the same room once the host ended the first', async () => {
    const host = await client('Ana');
    const guest = await client('Bo');
    const room = await host.createRoom();
    await guest.joinRoom(room.code);
    const isReady = () =>
      next<unknown>((resolve) =>
        host.events.on(
          'room',
          (r) => r.members.every((m) => m.ready || m.id === r.host) && resolve(r),
        ),
      );
    let ready = isReady();
    guest.setReady();
    await ready;
    const first = await host.start('one');
    expect(first.seed).toBe('one');
    expect((await guest.match()).seed).toBe('one');

    await expect(guest.endMatch()).rejects.toMatchObject({ code: 'not-host' });
    const reset = next<unknown>((resolve) =>
      guest.events.on('room', (r) => !r.started && resolve(r)),
    );
    const lobby = await host.endMatch({ next: 'rematch' });
    expect(lobby.started).toBe(false);
    expect(lobby.data).toEqual({ next: 'rematch' });
    expect(lobby.members.every((m) => !m.ready)).toBe(true);
    await reset;

    const waiting = guest.match();
    ready = isReady();
    guest.setReady();
    await ready;
    await host.start('two');
    expect((await waiting).seed).toBe('two');
    host.close();
    guest.close();
  });

  it('gives the room to another member when the host leaves before the start', async () => {
    const host = await client('Host');
    const guest = await client('Guest');
    const room = await host.createRoom();
    await guest.joinRoom(room.code);
    const changed = next<number>((resolve) =>
      guest.events.on('room', (r) => r.members.length === 1 && resolve(r.host)),
    );
    host.leave();
    expect(await changed).toBe(guest.member);
    guest.leave();
    await wait(50);
    expect(relay.hub.rooms.has(room.code)).toBe(false);
  });

  it('counts couch players: two local players take two slots', async () => {
    const host = await client('Couch');
    const room = await host.createRoom({ maxPlayers: 3, players: 2 });
    const guest = await client('Solo');
    await guest.joinRoom(room.code);
    guest.setReady(true);
    await wait(50);
    const match: OnlineMatch = await host.start();
    expect(match.local).toEqual([1, 2]);
    expect(match.players.map((p) => p.name)).toEqual(['Couch 1', 'Couch 2', 'Solo']);
  });

  it('carries a rollback session between two machines', async () => {
    const host = await client('A');
    const guest = await client('B');
    const room = await host.createRoom({ maxPlayers: 2 });
    await guest.joinRoom(room.code);
    guest.setReady(true);
    await wait(50);
    const guestMatch = guest.match();
    const instances = [counterInstance(await host.start()), counterInstance(await guestMatch)];
    for (let f = 0; f < 240; f++) {
      for (const i of instances) i.tick();
      await wait(2);
    }
    const [a, b] = instances.map((i) => i.session.checksums);
    let compared = 0;
    for (const [frame, hash] of a!)
      if (b!.has(frame)) {
        expect(b!.get(frame)).toBe(hash);
        compared++;
      }
    expect(compared).toBeGreaterThan(3);
  });

  it('runs as the relay native module of the desktop app', async () => {
    const native = relayNativeModule();
    await expect(native.start({ port: 80 })).rejects.toThrow(/1024 to 65535/);
    await expect(native.start('5360')).rejects.toThrow(/port\?: number/);
    const info = await native.start({ port: 5368 });
    expect(info.port).toBe(5368);
    expect(info.local).toBe('ws://127.0.0.1:5368');
    expect(await native.start()).toEqual(info);
    const c = await RelayClient.connect(info.local, { name: 'Lan', game: 'g' });
    await c.createRoom();
    expect(await native.status()).toMatchObject({ running: true, rooms: 1, peers: 1 });
    c.close();
    await native.stop();
    expect(await native.status()).toEqual({ running: false, rooms: 0, peers: 0 });
  });
});

describe('relay rooms: names, passwords, places and host actions', () => {
  it('lists a room by its label, locks it with a password and lets a pass in', async () => {
    const host = await client('Host', 'rooms-game');
    const guest = await client('Guest', 'rooms-game');
    const friend = await client('Friend', 'rooms-game');
    const room = await host.createRoom({
      maxPlayers: 8,
      public: true,
      label: 'Friday cubes',
      password: 'sesame',
    });
    expect(room).toMatchObject({ label: 'Friday cubes', locked: true });
    const listed = (await guest.listRooms()).find((r) => r.code === room.code);
    expect(listed).toMatchObject({
      label: 'Friday cubes',
      locked: true,
      started: false,
      spectators: 0,
      players: 1,
    });
    await expect(guest.joinRoom(room.code)).rejects.toMatchObject({ code: 'password-needed' });
    await expect(guest.joinRoom(room.code, { password: 'nope' })).rejects.toMatchObject({
      code: 'wrong-password',
    });
    const joined = await guest.joinRoom(room.code, { password: 'sesame', players: 2 });
    expect(joined.members.find((m) => m.name === 'Guest')).toMatchObject({
      players: 2,
      readyPlayers: [false, false],
    });
    const { pass, expires } = await guest.createPass();
    expect(expires).toBeGreaterThan(Date.now());
    await expect(friend.joinRoom(room.code, { pass: 'forged' })).rejects.toMatchObject({
      code: 'password-needed',
    });
    const withPass = await friend.joinRoom(room.code, { pass });
    expect(withPass.members.map((m) => m.name)).toEqual(['Host', 'Guest', 'Friend']);
  });

  it('keeps a ready flag per local player and changes how many play', async () => {
    const host = await client('Ha', 'rooms-game');
    const pair = await client('Pair', 'rooms-game');
    const room = await host.createRoom({ maxPlayers: 3 });
    await pair.joinRoom(room.code, { players: 2 });
    const mine = () => pair.room!.members.find((m) => m.id === pair.member)!;
    const changed = () => next<unknown>((resolve) => pair.events.on('room', resolve));
    let update = changed();
    pair.setReady(true, 0);
    await update;
    expect(mine()).toMatchObject({ ready: false, readyPlayers: [true, false] });
    update = changed();
    pair.setReady(true, 1);
    await update;
    expect(mine()).toMatchObject({ ready: true, readyPlayers: [true, true] });
    await expect(pair.setPlayers(3)).rejects.toMatchObject({ code: 'room-full' });
    const one = await pair.setPlayers(1);
    expect(one.members.find((m) => m.id === pair.member)).toMatchObject({
      players: 1,
      ready: true,
    });
    expect(one.members.find((m) => m.id === pair.member)?.readyPlayers).toBeUndefined();
  });

  it('lets the host give its role, remove one local player or a whole member', async () => {
    const host = await client('Boss', 'rooms-game');
    const pair = await client('Two', 'rooms-game');
    const solo = await client('Solo', 'rooms-game');
    const room = await host.createRoom({ maxPlayers: 8 });
    await pair.joinRoom(room.code, { players: 2 });
    await solo.joinRoom(room.code);
    await expect(pair.kick(solo.member!)).rejects.toMatchObject({ code: 'not-host' });

    const removedPlayer = next<number>((resolve) => pair.events.on('kickedPlayer', resolve));
    const afterKick = await host.kick(pair.member!, 1);
    expect(await removedPlayer).toBe(1);
    expect(afterKick.members.find((m) => m.id === pair.member)).toMatchObject({ players: 1 });

    const kicked = next<void>((resolve) => solo.events.on('kicked', resolve));
    const left = next<object>((resolve) => solo.events.on('leftRoom', resolve));
    const afterSolo = await host.kick(solo.member!);
    await Promise.all([kicked, left]);
    expect(solo.room).toBeUndefined();
    expect(afterSolo.members.map((m) => m.name)).toEqual(['Boss', 'Two']);

    const handed = await host.makeHost(pair.member!);
    expect(handed.host).toBe(pair.member);
    await expect(host.makeHost(host.member!)).rejects.toMatchObject({ code: 'not-host' });
  });

  it('lists started rooms on demand, lets late comers watch and play from the next match', async () => {
    const host = await client('Start', 'late-game');
    const player = await client('Plays', 'late-game');
    const late = await client('Late', 'late-game');
    const room = await host.createRoom({ maxPlayers: 4, public: true });
    await player.joinRoom(room.code);
    const ready = next<unknown>((resolve) =>
      host.events.on(
        'room',
        (r) => r.members.every((m) => m.ready || m.id === r.host) && resolve(r),
      ),
    );
    player.setReady(true);
    await ready;
    await host.start('seed');
    expect((await late.listRooms()).find((r) => r.code === room.code)).toBeUndefined();
    expect(
      (await late.listRooms({ started: true })).find((r) => r.code === room.code),
    ).toMatchObject({ started: true });
    await expect(late.joinRoom(room.code)).rejects.toMatchObject({ code: 'started' });
    const watching = await late.joinRoom(room.code, { spectateIfStarted: true, players: 2 });
    expect(watching.members.find((m) => m.name === 'Late')).toMatchObject({
      spectator: true,
      players: 0,
      waiting: 2,
    });
    await expect(player.spectate(true)).rejects.toMatchObject({ code: 'started' });
    const back = await host.endMatch();
    expect(back.members.find((m) => m.name === 'Late')).toMatchObject({
      spectator: false,
      players: 2,
    });
    // Watching between matches, then playing again with the same local players.
    const watched = await late.spectate(true);
    expect(watched.members.find((m) => m.name === 'Late')).toMatchObject({
      spectator: true,
      players: 0,
    });
    const again = await late.spectate(false);
    expect(again.members.find((m) => m.name === 'Late')).toMatchObject({
      spectator: false,
      players: 2,
    });
    await expect(host.spectate(true)).rejects.toMatchObject({ code: 'bad-request' });
  });
});
