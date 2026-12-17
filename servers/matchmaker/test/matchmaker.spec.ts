// MM-01…MM-04 end to end: the real client, the real matchmaker and the real relay over WebSockets.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MatchmakingError } from '@blacklight/net';
import {
  findMatch,
  joinMatch,
  measureRegions,
  updateRatings,
  type FindMatchOptions,
  type FoundMatch,
  type MatchResult,
  type SearchResult,
  type MatchSearch,
} from '@blacklight/net';
import { startRelay, type RelayServer } from '@blacklight/relay';
import {
  MatchmakerHub,
  startMatchmaker,
  type MatchmakerOptions,
  type MatchmakerServer,
  type ModeConfig,
  type RatedResult,
} from '../src';

let relay: RelayServer;
let server: MatchmakerServer;
const open: { cancel(): void; result: Promise<SearchResult> }[] = [];
const servers: MatchmakerServer[] = [];
const logs: string[] = [];

const modes: { [name: string]: ModeConfig } = {
  duel: { players: 2 },
  trio: { players: 3 },
  quad: { players: 4 },
  quick: { players: 2, timeout: 5 },
  skill: { players: 2, skill: 10 },
  asks: { accept: 3, penalty: { seconds: 20 } },
  teams: { teams: [2, 2], roles: { tank: 1, healer: 1 }, tooFew: { then: 'bots', after: 0 } },
};
const config = (limits = {}) => ({
  regions: { eu: relay.local, far: 'ws://127.0.0.1:1' },
  games: { game: modes },
  interval: 50,
  limits: { perAddress: 100, connectsPerMinute: 1000, ...limits },
});

async function matchmaker(options: Partial<MatchmakerOptions> = {}): Promise<MatchmakerServer> {
  const s = await startMatchmaker({
    config: config(),
    port: 0,
    host: '127.0.0.1',
    log: (line) => logs.push(line),
    ...options,
  });
  servers.push(s);
  return s;
}

let ids = 0;
function search(options: Partial<FindMatchOptions> = {}, on = server): MatchSearch {
  const n = ++ids;
  const s = findMatch(on.local, {
    game: 'game',
    player: `secret-id-${n}`,
    name: `P${n}`,
    mode: 'duel',
    regions: ['eu'],
    ...options,
  });
  open.push(s);
  return s;
}

const phase = (s: MatchSearch, wanted: string) =>
  vi.waitFor(() => expect(s.status.phase).toBe(wanted), { timeout: 8000, interval: 5 });
const failure = (s: MatchSearch) =>
  s.result.then(
    () => undefined,
    (e: MatchmakingError) => e.code,
  );

beforeAll(async () => {
  relay = await startRelay({ port: 0, host: '127.0.0.1' });
  server = await matchmaker();
});
afterEach(async () => {
  for (const s of open.splice(0)) {
    s.cancel();
    await s.result.then(
      (r) => r.relay.close(),
      () => {},
    );
  }
});
afterAll(async () => {
  for (const s of servers) await s.close();
  await relay.close();
});

describe('finding a match', () => {
  it('brings two players into a relay match that works', async () => {
    const a = search();
    await phase(a, 'searching');
    expect(a.status).toMatchObject({ waiting: 1, players: 0 });
    const b = search();
    const [first, second] = await Promise.all([a.result, b.result]);
    expect(first.match.seed).toBe(second.match.seed);
    expect(first.match.players).toHaveLength(2);
    expect([...first.match.local, ...second.match.local].sort()).toEqual([1, 2]);
    expect(a.status).toMatchObject({ phase: 'done', arrived: 2, players: 2 });
    const heard = new Promise((resolve) => second.match.transport.onMessage(resolve));
    first.match.transport.send(new Uint8Array([7]));
    expect(await heard).toEqual(new Uint8Array([7]));
    await vi.waitFor(() => expect(server.hub.stats()).toMatchObject({ peers: 0, waiting: 0 }));
    // Once it began, cancelling does nothing.
    a.cancel();
    expect(a.status.phase).toBe('done');
  });

  it('counts the players of each machine and the friends who follow', async () => {
    const leader = search({ mode: 'quad', friends: 1 });
    const follower = new Promise<MatchResult>((resolve) =>
      leader.events.on('found', (found) =>
        resolve(joinMatch(found, { game: 'game', name: 'Friend' })),
      ),
    );
    const couch = search({ mode: 'quad', players: 2 });
    const [a, b, c] = await Promise.all([leader.result, follower, couch.result]);
    expect(a.match.players).toHaveLength(4);
    expect(c.match.local).toHaveLength(2);
    expect(new Set([a, b, c].map((r) => r.match.seed)).size).toBe(1);
    b.relay.close();
  });

  it('does not put together modes, regions or levels that differ', async () => {
    const list = [
      search({ mode: 'duel' }),
      search({ mode: 'trio' }),
      search({ mode: 'skill', rating: 1000 }),
      search({ mode: 'skill', rating: 1100 }),
    ];
    for (const s of list) await phase(s, 'searching');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(list.map((s) => s.status.phase)).toEqual(list.map(() => 'searching'));
  });

  it('measures the regions and leaves out those that do not answer', async () => {
    const measured = await measureRegions({ far: 'ws://127.0.0.1:1', eu: relay.local });
    expect(Object.keys(measured)).toEqual(['eu']);
    expect(measured.eu).toBeLessThan(1000);
    const a = search({ regions: undefined });
    const b = search({ regions: undefined });
    expect((await a.result).match.players).toHaveLength(2);
    await b.result;
  });

  it('gives every machine the same teams and roles, bots included', async () => {
    const duo = search({ mode: 'teams', players: 2, roles: [['tank'], ['healer']] });
    const alone = await duo.result;
    expect(alone.bots).toBe(2);
    expect(new Set(alone.teams!.slice(0, 2)).size).toBe(1);
    expect(alone.roles).toEqual(['tank', 'healer', 'tank', 'healer']);
    const full = await matchmaker({
      config: { ...config(), games: { game: { teams: { ...modes.teams, tooFew: 'wait' } } } },
    });
    const list = [['tank'], ['healer'], ['healer', 'tank'], ['tank', 'healer']].map((roles) =>
      search({ mode: 'teams', roles }, full),
    );
    const results = await Promise.all(list.map((s) => s.result));
    const [first] = results;
    for (const r of results) {
      expect(r.teams).toEqual(first!.teams);
      expect(r.roles).toEqual(first!.roles);
    }
    expect([...first!.teams!].sort()).toEqual([0, 0, 1, 1]);
    // What this player got is among what they accept.
    results.forEach((r, i) => {
      const own = r.roles![r.match.local[0]! - 1]!;
      expect([['tank'], ['healer'], ['tank', 'healer'], ['tank', 'healer']][i]).toContain(own);
    });
  });

  it('works for any game without a configuration', async () => {
    const bare = await matchmaker({ config: undefined });
    const [a, b] = [1, 2].map((n) => {
      const socket = new WebSocket(bare.local);
      const heard: { t: string; regions?: object; match?: { relay: string } }[] = [];
      socket.addEventListener('message', (e) => heard.push(JSON.parse(String(e.data))));
      const say = (m: object) => socket.send(JSON.stringify(m));
      socket.addEventListener('open', () => {
        say({ t: 'hello', version: 1, game: 'whatever', player: `p${n}` });
        say({ t: 'queue', mode: 'anything', party: 1, regions: { default: 5 } });
      });
      return { socket, heard };
    });
    await vi.waitFor(() => expect(b!.heard.at(-1)!.t).toBe('found'), { timeout: 4000 });
    expect(a!.heard[0]!.regions).toEqual({ default: '' });
    expect(bare.hub.modeStats()).toEqual([]);
    a!.socket.close();
    b!.socket.close();
  });
});

describe('accepting a match', () => {
  it('begins when everybody has accepted', async () => {
    const a = search({ mode: 'asks' });
    const b = search({ mode: 'asks' });
    await phase(a, 'accepting');
    expect(a.status).toMatchObject({ players: 2, arrived: 0, accepted: false, bots: 0 });
    a.accept();
    a.accept();
    await phase(b, 'accepting');
    await vi.waitFor(() => expect(b.status.arrived).toBe(1));
    expect(a.status.accepted).toBe(true);
    b.accept();
    const [first, second] = await Promise.all([a.result, b.result]);
    expect(first.match.seed).toBe(second.match.seed);
  });

  it('sends the others back when one declines, who waits before searching again', async () => {
    const a = search({ mode: 'asks' });
    const b = search({ mode: 'asks', player: 'leaver' });
    await phase(a, 'accepting');
    a.accept();
    await phase(b, 'accepting');
    b.cancel();
    await phase(a, 'searching');
    expect(a.status).toMatchObject({ accepted: false, players: 0 });
    const again = search({ mode: 'asks', player: 'leaver' });
    expect(await failure(again)).toBe('penalty');
    expect(again.status.error!.wait).toBeGreaterThan(15);
  });

  it('drops who does not answer', async () => {
    const a = search({ mode: 'asks' });
    const b = search({ mode: 'asks' });
    await phase(a, 'accepting');
    a.accept();
    expect(await failure(b)).toBe('not-accepted');
    await phase(a, 'searching');
  });
});

describe('results and ratings', () => {
  const pair = async (on = server, mode = 'duel') => {
    const a = search({ mode, player: 'ana', rating: 1000, played: 4 }, on);
    const b = search({ mode, player: 'bo', rating: 1000 }, on);
    const [x, y] = await Promise.all([a.result, b.result]);
    const places = x.match.players.map((p) => (p.number === x.match.local[0] ? 1 : 2));
    return { x, y, places };
  };

  it('rates a match when the players agree', async () => {
    const rated: RatedResult[] = [];
    const s = await matchmaker({ onRated: (r) => rated.push(r) });
    const { x, y, places } = await pair(s);
    const [winner, loser] = await Promise.all([x.report(places), y.report(places)]);
    expect(winner).toEqual({ rating: 1016, played: 5 });
    expect(loser).toEqual({ rating: 984, played: 1 });
    expect(rated).toHaveLength(1);
    const ana = rated[0]!.parties.find((p) => p.player === 'ana');
    expect(ana).toEqual({ player: 'ana', place: 1, before: 1000, rating: 1016, played: 5 });
    // Once only.
    expect(await x.report(places)).toBeUndefined();
    await expect(x.report([1])).rejects.toThrow(/place of each/);
  });

  it('does not when they disagree, and takes a report from nobody else', async () => {
    const rated: RatedResult[] = [];
    const s = await matchmaker({ onRated: (r) => rated.push(r) });
    const { x, y, places } = await pair(s);
    void x.report(places);
    void y.report([...places].reverse());
    const said: string[] = [];
    const stranger = new WebSocket(s.local);
    stranger.addEventListener('message', (e) => said.push(JSON.parse(String(e.data)).t));
    stranger.addEventListener('open', () => {
      const say = (m: object) => stranger.send(JSON.stringify(m));
      say({ t: 'hello', version: 1, game: 'game', player: 'eve', report: true });
      say({ t: 'result', match: 'm-guess', places: [1, 2] });
      say({ t: 'queue', mode: 'duel', party: 1, regions: { eu: 1 } });
    });
    await vi.waitFor(() => expect(said).toEqual(['welcome', 'error', 'error']));
    stranger.close();
    expect(rated).toEqual([]);
  });

  it('uses the rating update of the developer, with the floor', async () => {
    const own: ModeConfig = {
      rating: { floor: 900 },
      rate: ({ ratings, places }) => ratings.map((r, i) => (places[i] === 1 ? r + 7 : 0)),
    };
    const s = await matchmaker({ config: { ...config(), games: { game: { own } } } });
    const { x, y, places } = await pair(s, 'own');
    const [winner, loser] = await Promise.all([x.report(places), y.report(places)]);
    expect([winner!.rating, loser!.rating]).toEqual([1007, 900]);
  });
});

describe('running it', () => {
  it('takes a new configuration without losing who waits, and keeps the old one when wrong', async () => {
    const s = await matchmaker();
    const a = search({ mode: 'skill', rating: 1000 }, s);
    const b = search({ mode: 'skill', rating: 1500 }, s);
    const gone = search({ mode: 'trio' }, s);
    for (const one of [a, b, gone]) await phase(one, 'searching');
    const wrong = { games: { game: { skill: { players: 99 } } } };
    expect(() => s.configure(wrong)).toThrow(/players/);
    expect(s.hub.interval).toBe(50);
    expect(s.hub.stats().waiting).toBe(3);
    s.configure({ ...config(), interval: 60, games: { game: { skill: { skill: 'any' } } } });
    expect(await failure(gone)).toBe('unknown-mode');
    expect((await a.result).match.seed).toBe((await b.result).match.seed);
  });

  it('counts for the host, without a word about anybody, behind a secret', async () => {
    const s = await matchmaker({ statsToken: 'open' });
    await Promise.all([search({}, s), search({}, s)].map((one) => one.result));
    const waiting = search({ mode: 'trio' }, s);
    await phase(waiting, 'searching');
    const url = `${s.local.replace('ws', 'http')}/stats`;
    expect((await fetch(url)).status).toBe(401);
    const answer = await fetch(url, { headers: { authorization: 'Bearer open' } });
    const text = await answer.text();
    const stats = JSON.parse(text) as { modes: { mode: string }[] };
    const of = (mode: string) => stats.modes.find((m) => m.mode === mode);
    expect(of('duel')).toMatchObject({ matches: 1, waiting: 0, failed: 0 });
    expect(of('trio')).toMatchObject({ matches: 0, waiting: 1 });
    expect(text).not.toContain('secret-id');
    expect((await fetch(`${server.local.replace('ws', 'http')}/stats`)).status).toBe(426);
  });

  it('sends back to the front, to the back, or where they were', () => {
    const order = (afterFailure: ModeConfig['afterFailure']) => {
      let now = 0;
      const hub = new MatchmakerHub({
        config: { ...config(), games: { game: { m: { afterFailure, skill: 'any' } } } },
        now: () => now,
      });
      const join = (player: string) => {
        const sent: { t: string }[] = [];
        const handle = hub.connect({ send: (d) => void sent.push(JSON.parse(d)), close() {} });
        const say = (m: object) => handle.receive(JSON.stringify(m));
        say({ t: 'hello', version: 1, game: 'game', player });
        say({ t: 'queue', mode: 'm', party: 1, regions: { eu: 9 }, rating: 1000 });
        return { sent, say };
      };
      const a = join('a');
      const b = join('b');
      now = 1000;
      hub.tick();
      b.say({ t: 'cancel' });
      expect(a.sent.at(-1)!.t).toBe('player-left');
      now = 5000;
      a.say({ t: 'requeue' });
      return a.sent.at(-1);
    };
    expect(order('keep')).toMatchObject({ t: 'queued', waited: 5 });
    expect(order('front')).toMatchObject({ waited: 5 });
    expect(order('back')).toMatchObject({ waited: 0 });
  });
});

describe('cancelling, leaving, waiting too long (MM-04)', () => {
  it('cancels in the queue', async () => {
    const a = search();
    await phase(a, 'searching');
    a.cancel();
    expect(await failure(a)).toBe('cancelled');
    expect(a.status).toMatchObject({ phase: 'failed', error: { code: 'cancelled' } });
    await vi.waitFor(() => expect(server.hub.stats().waiting).toBe(0));
  });

  it('sends the others back to the queue when a player leaves before the start', async () => {
    const a = search({ mode: 'trio' });
    const b = search({ mode: 'trio' });
    await phase(a, 'searching');
    await phase(b, 'searching');
    const found: FoundMatch[] = [];
    a.events.on('found', (match) => found.push(match));
    const quitter = search({ mode: 'trio' });
    // Leaves as soon as the match is found: the relay room is never complete.
    quitter.events.on('found', () => quitter.cancel());
    await phase(quitter, 'failed');
    await phase(a, 'searching');
    await phase(b, 'searching');
    const c = search({ mode: 'trio' });
    const results = await Promise.all([a.result, b.result, c.result]);
    expect(results.every((r) => r.match.players.length === 3)).toBe(true);
    expect(found).toHaveLength(2);
    expect(found[0]!.room).not.toBe(found[1]!.room);
    expect(found[0]!.room.length).toBeLessThanOrEqual(32);
  });

  it('gives up on a player who never arrives, and drops one whose connection breaks', async () => {
    const a = search({ joinTimeout: 0.3 });
    const absent = new WebSocket(server.local);
    const said: string[] = [];
    absent.addEventListener('message', (e) => said.push(JSON.parse(String(e.data)).t));
    await new Promise((resolve) => absent.addEventListener('open', resolve));
    absent.send(JSON.stringify({ t: 'hello', version: 1, game: 'game', player: 'absent' }));
    await vi.waitFor(() => expect(said).toContain('welcome'));
    absent.send(JSON.stringify({ t: 'queue', mode: 'duel', party: 1, regions: { eu: 5 } }));
    await phase(a, 'joining');
    await phase(a, 'searching');
    expect(said).toContain('player-left');
    absent.close();
    const b = search();
    expect((await a.result).match.players).toHaveLength(2);
    await b.result;
  });

  it('ends after the time of the mode', async () => {
    let now = 0;
    const hub = new MatchmakerHub({ config: config(), now: () => now });
    const sent: { t: string; left?: number }[] = [];
    const peer = hub.connect({ send: (d) => void sent.push(JSON.parse(d)), close() {} });
    peer.receive(JSON.stringify({ t: 'hello', version: 1, game: 'game', player: 'a' }));
    await Promise.resolve();
    peer.receive(JSON.stringify({ t: 'queue', mode: 'quick', party: 1, regions: { eu: 5 } }));
    now = 4000;
    hub.tick();
    expect(sent.at(-1)).toMatchObject({ t: 'queued', left: 1 });
    now = 5000;
    hub.tick();
    expect(sent.at(-1)).toEqual({ t: 'timeout' });
    expect(hub.stats().waiting).toBe(0);
    const s = search({ mode: 'quick' });
    expect(await failure(s)).toBe('timeout');
  }, 12_000);

  it('says when a server cannot be reached', async () => {
    const nowhere = findMatch('127.0.0.1:1', {
      game: 'game',
      player: 'x',
      name: 'X',
      mode: 'duel',
    });
    expect(await failure(nowhere)).toBe('closed');
    expect(await failure(search({ regions: ['far'] }))).toBe('relay');
  });
});

describe('protection (MM-03)', () => {
  it('refuses what the configuration does not allow', async () => {
    expect(await failure(search({ mode: 'chess' }))).toBe('unknown-mode');
    expect(await failure(search({ game: 'other' }))).toBe('unknown-game');
    expect(await failure(search({ regions: ['mars'] }))).toBe('unknown-region');
    expect(await failure(search({ roles: ['tank'] }))).toBe('roles');
    expect(await failure(search({ mode: 'teams', roles: ['king'] }))).toBe('roles');
    expect(await failure(search({ attributes: { text: 'x'.repeat(65) } }))).toBe('bad-request');
    expect(await failure(search({ players: 2 }))).toBe('party-size');
    expect(await failure(search({ player: 'x'.repeat(65) }))).toBe('bad-request');
    expect(await failure(search({ rating: 1e9 }))).toBe('bad-request');
  });

  it('survives malformed messages, before and after hello', async () => {
    const hub = new MatchmakerHub({ config: config({ burst: 1000 }) });
    const sent: { t: string; code?: string }[] = [];
    const peer = hub.connect({ send: (d) => void sent.push(JSON.parse(d)), close() {} });
    const junk = [
      '{',
      '[]',
      'null',
      '3',
      '{}',
      '{"t":4}',
      '{"t":"queue"}',
      '{"t":"toString"}',
      '{"t":"requeue"}',
    ];
    for (const text of junk) peer.receive(text);
    expect(sent.every((m) => m.t === 'error')).toBe(true);
    expect(sent).toHaveLength(junk.length);
    peer.receive(JSON.stringify({ t: 'hello', version: 1, game: 'game', player: 'a' }));
    await Promise.resolve();
    expect(sent.at(-1)!.t).toBe('welcome');
    const queue = { t: 'queue', mode: 'duel', party: 1, regions: { eu: 5 } };
    const bad = [
      ...junk,
      { ...queue, mode: { a: 1 } },
      { ...queue, mode: '__proto__' },
      { ...queue, party: 1.5 },
      { ...queue, party: '1' },
      { ...queue, regions: 'eu' },
      { ...queue, regions: {} },
      { ...queue, regions: { eu: -1 } },
      { ...queue, regions: { eu: '5' } },
      { ...queue, regions: { mars: 5 } },
      { ...queue, attributes: [1] },
      { ...queue, attributes: { a: {} } },
      { ...queue, played: -1 },
      { ...queue, roles: 'tank' },
      { ...queue, rating: 'high' },
      { ...queue, rating: null },
      { t: 'hello', version: 1, game: 'game', player: 'b' },
    ];
    const before = sent.length;
    for (const m of bad) peer.receive(typeof m === 'string' ? m : JSON.stringify(m));
    expect(sent.slice(before).map((m) => m.t)).toEqual(bad.map(() => 'error'));
    expect(hub.stats().waiting).toBe(0);
    peer.receive(JSON.stringify(queue));
    expect(hub.stats().waiting).toBe(1);
  });

  it('cuts off who sends too much, and gives the allowance back with time', () => {
    let now = 0;
    const hub = new MatchmakerHub({ config: config({ burst: 5 }), now: () => now });
    const closed = vi.fn();
    const peer = hub.connect({ send() {}, close: closed });
    for (let i = 0; i < 5; i++) peer.receive('{}');
    now = 3000;
    for (let i = 0; i < 3; i++) peer.receive('{}');
    expect(closed).not.toHaveBeenCalled();
    peer.receive('{}');
    expect(closed).toHaveBeenCalledWith(1008, 'rate-limit');
    expect(hub.stats().peers).toBe(0);
  });

  it('limits connections per address, per minute and in all', async () => {
    const count = async (limits: object, n: number) => {
      const s = await matchmaker({ config: config(limits) });
      const codes: number[] = [];
      const sockets = Array.from({ length: n }, () => new WebSocket(s.local));
      for (const socket of sockets)
        socket.addEventListener('close', (e) => void codes.push((e as CloseEvent).code));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const refused = codes.length;
      for (const socket of sockets) socket.close();
      return { refused, codes };
    };
    expect((await count({ perAddress: 3 }, 5)).refused).toBe(2);
    expect((await count({ connectsPerMinute: 4 }, 5)).refused).toBe(1);
    expect((await count({ connections: 1 }, 3)).codes.slice(0, 2)).toEqual([1013, 1013]);
  });

  it('asks the owner who may play and with which rating', async () => {
    const strict = await matchmaker({
      verify: async ({ player, token }) =>
        token === 'good' && { rating: player === 'strong' ? 5000 : 1000 },
    });
    expect(await failure(search({}, strict))).toBe('refused');
    expect(await failure(search({ token: 'bad' }, strict))).toBe('refused');
    // Both claim the same level; the server knows better.
    const a = search({ token: 'good', mode: 'skill', rating: 1000, player: 'strong' }, strict);
    const b = search({ token: 'good', mode: 'skill', rating: 1000 }, strict);
    await phase(a, 'searching');
    await phase(b, 'searching');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(b.status.phase).toBe('searching');
    const c = search({ token: 'good', mode: 'skill', rating: 9000 }, strict);
    await Promise.all([b.result, c.result]);
    expect(a.status.phase).toBe('searching');
  });

  it('replaces the first connection of a player who comes back', async () => {
    const a = search({ player: 'same' });
    await phase(a, 'searching');
    const b = search({ player: 'same' });
    expect(await failure(a)).toBe('refused');
    await phase(b, 'searching');
    expect(server.hub.stats().waiting).toBe(1);
  });

  it('never writes or forwards a player id', async () => {
    const a = search();
    const seen: string[] = [];
    a.events.on('found', (f) => seen.push(JSON.stringify(f)));
    const b = search();
    const { match } = await a.result;
    await b.result;
    expect(logs.length).toBeGreaterThan(0);
    expect([...logs, ...seen, JSON.stringify(match)].join()).not.toContain('secret-id');
    const health = await fetch(server.local.replace('ws', 'http') + '/health');
    expect(Object.keys((await health.json()) as object)).toEqual([
      'ok',
      'peers',
      'waiting',
      'matches',
    ]);
  });
});

describe('updateRatings', () => {
  it('moves points from who loses to who wins', () => {
    expect(updateRatings([1000, 1000], [1, 2])).toEqual([1016, 984]);
    expect(updateRatings([1000, 1000], [1, 1])).toEqual([1000, 1000]);
    const [favourite] = updateRatings([1400, 1000], [1, 2]);
    expect(favourite).toBeLessThan(1404);
    const upset = updateRatings([1400, 1000], [2, 1]);
    expect(upset[1]! - 1000).toBeGreaterThan(25);
    expect(updateRatings([1000, 1000, 1000], [1, 2, 3])).toEqual([1016, 1000, 984]);
    expect(() => updateRatings([1], [])).toThrow(/one place per rating/);
  });
});
