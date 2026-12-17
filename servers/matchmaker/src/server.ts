import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { DEFAULT_MATCHMAKER_PORT } from '@blacklight/net/protocol';
import type { MatchmakerConfig } from './config';
import { MatchmakerHub, type HubOptions } from './hub';

/** Options of {@link startMatchmaker}. */
export interface MatchmakerOptions extends HubOptions {
  /** TCP port; 0 picks a free one. @defaultValue `5361` (`BLACKLIGHT_MATCHMAKER_PORT`) */
  port?: number;
  /** Interface to listen on. @defaultValue `'0.0.0.0'` */
  host?: string;
  /**
   * The server is behind a reverse proxy: take the address from the last `X-Forwarded-For` entry.
   * Leave it off otherwise, anybody can write that header. @defaultValue `false`
   */
  trustProxy?: boolean;
  /** Milliseconds between keepalive pings; silent connections are closed after two. @defaultValue `10000` */
  keepalive?: number;
  /**
   * Secret for `GET /stats`, the counters of each mode, sent as `Authorization: Bearer <token>`.
   * @defaultValue none: there is no such page
   */
  statsToken?: string;
}

/** A running matchmaker. */
export interface MatchmakerServer {
  readonly port: number;
  /** Address for this machine (`ws://127.0.0.1:5361`). */
  readonly local: string;
  readonly hub: MatchmakerHub;
  /**
   * Takes another configuration without a restart; those who wait keep their place.
   *
   * @throws Error that lists what is wrong; the configuration in force then stays.
   */
  configure(config: MatchmakerConfig): void;
  /** Closes every connection and the port. */
  close(): Promise<void>;
}

/** Largest message accepted: a `hello` with an access token. */
const MAX_PAYLOAD = 16 * 1024;
const HELLO_TIMEOUT = 10_000;

/** Compares without telling, by the time it takes, how much of the secret was right. */
function same(given: string, secret: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Counts connections per address, in memory only and for a minute at most. */
class AddressLimits {
  private readonly open = new Map<string, number>();
  private readonly recent = new Map<string, number>();

  constructor(private readonly hub: MatchmakerHub) {}

  enter(address: string): boolean {
    const open = this.open.get(address) ?? 0;
    const recent = this.recent.get(address) ?? 0;
    const { perAddress, connectsPerMinute } = this.hub.limits;
    if (open >= perAddress || recent >= connectsPerMinute) return false;
    this.open.set(address, open + 1);
    this.recent.set(address, recent + 1);
    return true;
  }

  leave(address: string): void {
    const open = (this.open.get(address) ?? 1) - 1;
    if (open > 0) this.open.set(address, open);
    else this.open.delete(address);
  }

  forget(): void {
    this.recent.clear();
  }
}

function addressOf(request: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const header = request.headers['x-forwarded-for'];
    const last = (Array.isArray(header) ? header.join(',') : header)?.split(',').at(-1)?.trim();
    if (last) return last;
  }
  return request.socket.remoteAddress ?? '';
}

/**
 * Starts a matchmaking server: WebSocket on `/`, health check on `/health`. The Docker image and the
 * `blacklight-matchmaker` command call it; call it yourself to check players with `verify`.
 *
 * @example
 * ```ts
 * import { startMatchmaker } from '@blacklight/matchmaker';
 *
 * // Without a configuration: any game, matches of two, a relay on port 5360 of the same host.
 * const server = await startMatchmaker({
 *   config: {
 *     regions: { eu: 'wss://relay.example.com' },
 *     games: { 'dev.example.mygame': { duel: { players: 2 } } },
 *   },
 * });
 * // later
 * await server.close();
 * ```
 */
export async function startMatchmaker(options: MatchmakerOptions = {}): Promise<MatchmakerServer> {
  const hub = new MatchmakerHub(options);
  const limits = new AddressLimits(hub);
  const http: Server = createServer((request, response) => {
    if (request.url === '/health') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true, ...hub.stats() }));
      return;
    }
    if (request.url === '/stats' && options.statsToken) {
      const known = same(request.headers.authorization ?? '', `Bearer ${options.statsToken}`);
      response.writeHead(known ? 200 : 401, { 'content-type': 'application/json' });
      response.end(JSON.stringify(known ? { ...hub.stats(), modes: hub.modeStats() } : {}));
      return;
    }
    response.writeHead(426, { 'content-type': 'text/plain' });
    response.end('Blacklight matchmaker: connect with findMatch() from @blacklight/net.\n');
  });
  const wss = new WebSocketServer({ server: http, maxPayload: MAX_PAYLOAD });
  const alive = new WeakMap<WebSocket, boolean>();
  wss.on('connection', (socket, request) => {
    const address = addressOf(request, options.trustProxy ?? false);
    socket.on('error', () => socket.terminate());
    if (!limits.enter(address)) {
      socket.close(1013, 'too many connections');
      return;
    }
    alive.set(socket, true);
    const peer = hub.connect({
      send: (data) => {
        if (socket.readyState === socket.OPEN) socket.send(data);
      },
      close: (code, reason) => socket.close(code, reason),
    });
    let greeted = false;
    const hello = setTimeout(() => {
      if (!greeted) socket.close(1008, 'no hello');
    }, HELLO_TIMEOUT);
    socket.on('pong', () => alive.set(socket, true));
    socket.on('message', (data, isBinary) => {
      greeted = true;
      if (isBinary) return socket.close(1003, 'text only');
      peer.receive((data as Buffer).toString('utf8'));
    });
    socket.on('close', () => {
      clearTimeout(hello);
      limits.leave(address);
      peer.close();
    });
  });
  let matching = setInterval(() => hub.tick(), hub.interval).unref();
  const timers = [
    setInterval(() => limits.forget(), 60_000),
    // A player whose connection vanished must not be given a match for long.
    setInterval(() => {
      for (const socket of wss.clients) {
        if (alive.get(socket) === false) {
          socket.terminate();
          continue;
        }
        alive.set(socket, false);
        socket.ping();
      }
    }, options.keepalive ?? 10_000),
  ];
  for (const timer of timers) timer.unref();

  const requested = options.port ?? DEFAULT_MATCHMAKER_PORT;
  await new Promise<void>((resolve, reject) => {
    http.once('error', (error: NodeJS.ErrnoException) =>
      reject(
        error.code === 'EADDRINUSE'
          ? new Error(`Port ${requested} is in use: stop the other server or pass another port.`, {
              cause: error,
            })
          : error,
      ),
    );
    http.listen(requested, options.host ?? '0.0.0.0', () => resolve());
  });
  const address = http.address();
  const port = typeof address === 'object' && address ? address.port : requested;
  return {
    port,
    local: `ws://127.0.0.1:${port}`,
    hub,
    configure(config) {
      hub.configure(config);
      clearInterval(matching);
      matching = setInterval(() => hub.tick(), hub.interval).unref();
    },
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(matching);
        for (const timer of timers) clearInterval(timer);
        for (const socket of wss.clients) socket.terminate();
        wss.close(() => http.close(() => resolve()));
      }),
  };
}
