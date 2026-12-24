import {
  recorderOf,
  type DisplayOnly,
  type ObjectSnapshot,
  type ReplayRecorder,
  type ActionName,
  type PlayerInput,
  type Scene,
  type SceneSnapshot,
  type SoundHandle,
} from '@blacklight/core';
import { stableStringify } from './checksum';
import { InputCodec, type ActionState, type InputLayout } from './codec';
import { RollbackSession, type RollbackOptions } from './rollback';
import type { OnlineMatch, Transport } from './transport';

/** Options of {@link rollback}. */
export interface SceneRollbackOptions extends Omit<RollbackOptions, 'inputSize' | 'sample'> {
  /** Actions that travel over the network: a list of button actions, a layout or a codec. */
  inputs: readonly ActionName[] | InputLayout | InputCodec;
  /**
   * Reads a local player's input. By default local player `k` (1-based, in `match.local` order)
   * is `input.player(k)` of this machine. Tests and bots pass their own.
   */
  sample?: (player: number, frame: number) => Uint8Array;
}

/** What the adapter changes on `PlayerInput` while it simulates (internal core methods). */
interface InjectablePlayer {
  readonly stateMap: Map<string, ActionState>;
  setStates(states: Map<string, ActionState>): void;
}

const SILENT: SoundHandle = {
  key: '',
  ended: Promise.resolve(),
  stop() {},
  setVolume() {},
  setPosition() {},
};

/** Mark of a replay where players left the match. */
const LEFT_MARK = 'net:left';

/** A replay has nobody to talk to. */
const NOWHERE: Transport = { send() {}, onMessage: () => () => {}, onLeave: () => () => {} };

/** Parameters of a recorded match: who played is nobody's business but theirs. */
function withoutNames(params: unknown, seed: string): unknown {
  if (typeof params !== 'object' || params === null) return params;
  const match = params as Partial<OnlineMatch>;
  if (match.seed === seed && Array.isArray(match.players))
    return {
      ...match,
      players: match.players.map((p) => ({ ...p, name: `Player ${p.number}` })),
      transport: undefined,
    };
  if (Array.isArray(params)) return params.map((value) => withoutNames(value, seed));
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => [key, withoutNames(value, seed)]),
  );
}

/**
 * @internal Text of a snapshot, equal to `stableStringify({ ...snapshot, memory: undefined })`. Snapshots
 * share the records of unchanged objects, so their text is kept and only the others are written.
 * `displayOnly` tells what to leave out of the objects of a class.
 */
export class SnapshotText {
  private readonly known = new WeakMap<ObjectSnapshot, string>();

  constructor(
    private readonly displayOnly?: (type: string) => readonly DisplayOnly[] | undefined,
  ) {}

  of(snapshot: SceneSnapshot): string {
    const objects = `[${snapshot.objects.map((o) => this.object(o)).join(',')}]`;
    const parts: string[] = [];
    for (const key of Object.keys(snapshot).sort() as (keyof SceneSnapshot)[]) {
      if (key === 'memory') continue;
      const text = key === 'objects' ? objects : stableStringify(snapshot[key]);
      if (text !== undefined) parts.push(`${JSON.stringify(key)}:${text}`);
    }
    return `{${parts.join(',')}}`;
  }

  private object(record: ObjectSnapshot): string {
    let text = this.known.get(record);
    if (text === undefined) this.known.set(record, (text = stableStringify(this.compared(record))));
    return text;
  }

  private compared(record: ObjectSnapshot): object {
    const left = this.displayOnly?.(record.type);
    if (!left?.length) return record;
    const without = (part: DisplayOnly) => (left.includes(part) ? { [part]: undefined } : {});
    return {
      ...record,
      ...without('animation'),
      ...without('state'),
      core: { ...record.core, ...without('alpha'), ...without('visible') },
    };
  }
}

/**
 * A rollback session running a scene: the scene's `step` goes through the session, which feeds
 * every player's network input to `input.player(n)` and restores snapshots on rollback.
 * Created by {@link rollback}; keep the returned object to read `frame`, `replaying` and `events`.
 *
 * @example
 * ```ts
 * this.net = rollback(this, match, { inputs: ['left', 'right', 'action'] });
 * if (!this.net.replaying) this.audio.play('hit');
 * this.net.events.on('leave', ({ players }) => this.showLeft(players));
 * ```
 */
export class SceneRollback {
  /** The underlying session (checksums, stats, input delay). */
  readonly session: RollbackSession<SceneSnapshot>;
  /** Packs the scene's actions for the network. */
  readonly codec: InputCodec;
  /** The match being played. */
  readonly match: OnlineMatch;
  private readonly original: (dt: number) => void;
  private readonly recorder: ReplayRecorder | undefined;
  /** The step another wrapper (a recording) put on the scene before this session. */
  private outer: ((dt: number) => void) | undefined;
  private dt: number;
  private local: Uint8Array[] = [];
  private stepping: number | undefined;
  private disposed = false;
  private retired = false;
  private last: SceneSnapshot | undefined;
  private readonly text = new SnapshotText();
  private readonly comparedText = new SnapshotText(
    (type) => this.scene.game.objectClass(type, this.scene.name).displayOnly,
  );

  constructor(
    /** The scene played online. */
    readonly scene: Scene<never>,
    match: OnlineMatch,
    options: SceneRollbackOptions,
  ) {
    this.recorder = recorderOf(scene);
    this.match = match = this.recorder?.playing ? { ...match, transport: NOWHERE } : match;
    this.codec =
      options.inputs instanceof InputCodec
        ? options.inputs
        : new InputCodec(
            Array.isArray(options.inputs)
              ? { buttons: options.inputs as readonly ActionName[] }
              : (options.inputs as InputLayout),
          );
    // Same random sequence on every machine, whatever happened before the match.
    scene.random.seed(match.seed);
    scene.synced = true;
    this.dt = scene.game.time.dt;
    this.original = scene.step.bind(scene);
    const sample = options.sample ?? ((player: number) => this.local[match.local.indexOf(player)]!);
    this.session = new RollbackSession(match, this.game(), {
      ...options,
      inputSize: this.codec.size,
      sample,
    });
    // A replay already gives the scene the input every machine agreed on.
    if (this.recorder?.playing) this.session.dispose();
    else {
      this.record();
      this.outer = Object.hasOwn(scene, 'step') ? scene.step : undefined;
      scene.step = (dt: number) => this.tick(dt);
    }
    scene.disposables.add(() => !this.retired && this.dispose());
  }

  /** What a replay of the match needs and the scene's input does not tell. */
  private record(): void {
    const { recorder, match } = this;
    if (!recorder) return;
    this.session.events.on('leave', ({ players, frame }) =>
      recorder.mark(LEFT_MARK, { players }, frame),
    );
    recorder.params = withoutNames(recorder.params, match.seed);
  }

  private game() {
    return {
      // Each snapshot shares what did not change with the one before it (OPT-07).
      save: () => (this.last = this.scene.snapshot(this.last)),
      load: (state: SceneSnapshot) => {
        this.scene.restore(state);
        // Timers are functions, which no text holds: those `create()` started go on from the match's time.
        if (!state.memory) this.scene.timers.skipTo(this.timeOf(state.steps));
        this.last = state;
      },
      step: (inputs: readonly Uint8Array[], previous: readonly Uint8Array[], frame: number) => {
        inputs.forEach((input, i) => {
          const player = this.scene.game.input.player(i + 1) as unknown as InjectablePlayer;
          player.setStates(this.codec.states(input, previous[i]!));
        });
        this.stepping = frame;
        try {
          this.original(this.dt);
        } finally {
          this.stepping = undefined;
        }
      },
      serialize: (state: SceneSnapshot) => this.text.of(state),
      compared: (state: SceneSnapshot) => this.comparedText.of(state),
      deserialize: (text: string) => JSON.parse(text) as SceneSnapshot,
      canSync: ({ memory }: SceneSnapshot) =>
        !memory ||
        ![memory.timers, ...memory.objectTimers.values()].some(({ timers }) =>
          timers.some(([timer]) => timer.holdsSync),
        ),
    };
  }

  /** Game time (ms) after `steps` steps, added up as the timers do: a product differs in its last digits. */
  private timeOf(steps: number): number {
    let time = 0;
    for (let step = 0; step < steps; step++) time += this.dt * 1000;
    return time;
  }

  private tick(dt: number): void {
    if (this.disposed) return this.original(dt);
    this.dt = dt;
    const input = this.scene.game.input;
    // Local devices are read before the network inputs replace the players' states.
    this.local = this.match.local.map((_, k) => this.codec.read(input.player(k + 1)));
    const players = input.players as unknown as InjectablePlayer[];
    const saved = players.map((p) => p.stateMap);
    const blocked = input.blocked;
    const audio = this.scene.game.audio;
    const play = audio.play;
    // A modal screen on one machine must not freeze the simulation on that machine only.
    input.blocked = false;
    audio.play = (...args) => (this.session.replaying ? SILENT : play.apply(audio, args));
    try {
      this.session.tick();
    } finally {
      audio.play = play;
      input.blocked = blocked;
      players.forEach((p, i) => p.setStates(saved[i]!));
    }
  }

  /** Step being simulated (during `update`), or the next one. */
  get frame(): number {
    if (this.recorder?.playing) return this.recorder.frame;
    return this.stepping ?? this.session.frame;
  }

  /** `true` while steps run again after a rollback: skip effects that must not repeat. */
  get replaying(): boolean {
    return this.session.replaying;
  }

  /**
   * The last step every machine agrees on: a result reached on a step up to it is final (see
   * {@link RollbackSession.confirmedFrame}).
   */
  get confirmedFrame(): number {
    return this.recorder?.playing ? this.recorder.frame : this.session.confirmedFrame;
  }

  /** Player numbers still loading, before the first step (option `waitForPlayers`). */
  get waitingToBegin(): number[] {
    return this.recorder?.playing ? [] : this.session.waitingToBegin;
  }

  /** The session's events: `desync`, `desyncReport`, `leave`, `stall`, `synced`. */
  get events() {
    return this.session.events;
  }

  /** The session's counters: rollbacks, stalls, round trips (for a debug overlay). */
  get stats() {
    return this.session.stats;
  }

  /** Steps of input delay; can change during the match. */
  get delay(): number {
    return this.session.delay;
  }

  set delay(steps: number) {
    this.session.delay = Math.max(0, Math.round(steps));
  }

  /**
   * `false` once the machine of `player` left. Deterministic inside the simulation: every
   * machine sees the player leave at the same step.
   */
  connected(player: number): boolean {
    if (!this.recorder?.playing) return this.session.connected(player, this.frame);
    const left = this.recorder.marks.find(
      (m) => m.name === LEFT_MARK && (m.data as { players: number[] }).players.includes(player),
    );
    return left === undefined || this.frame < left.step;
  }

  /** The `PlayerInput` of player `n` of the match (what simulation code reads). */
  player(n: number): PlayerInput {
    return this.scene.game.input.player(n);
  }

  /**
   * The match is over and its scene closes, but a machine whose connection dropped as it ended still gets the
   * last inputs of this one (see {@link RollbackSession.retire}). Call {@link SceneRollback.dispose} when the
   * next match starts or the room is left.
   */
  retire(): void {
    if (this.disposed || this.recorder?.playing) return;
    this.release();
    this.retired = true;
    this.session.retire();
  }

  /** Stops the session; the scene steps on its own again. Called when the scene ends. */
  dispose(): void {
    this.session.dispose();
    this.release();
  }

  /** The scene steps on its own again. */
  private release(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.recorder?.playing) return;
    if (this.outer) this.scene.step = this.outer;
    else delete (this.scene as { step?: unknown }).step;
  }
}

/**
 * Plays a scene online with rollback (NET-02). Call it first in `create()`, before spawning
 * anything random: it seeds `scene.random` with the match seed. From then on every fixed step
 * runs through the session; simulation code reads `input.player(n)` (or `this.input` of an
 * object whose `player` is `n`) as for local players.
 *
 * @example
 * ```ts
 * export default class PushPushOnline extends Scene<{ match: OnlineMatch }> {
 *   net!: SceneRollback;
 *
 *   create({ match }: { match: OnlineMatch }) {
 *     this.net = rollback(this, match, { inputs: ['left', 'right', 'up', 'down', 'action'] });
 *     for (const p of match.players) this.spawn(Wrestler, { x: 200 * p.number, y: 300, player: p.number });
 *     this.net.events.on('desync', (d) => console.error('desync at step', d.frame));
 *   }
 * }
 * ```
 */
export function rollback(
  scene: Scene<never>,
  match: OnlineMatch,
  options: SceneRollbackOptions,
): SceneRollback {
  return new SceneRollback(scene, match, options);
}
