import { EventBus } from './events';
import type { SoundHandle } from './audio';
import type { Game } from './game';
import { Vector2 } from './math';
import type { InputManager, PointerState } from './input/input';
import type { SceneName } from './register';
import {
  hashData,
  ReplayError,
  type Replay,
  type ReplayFrame,
  type ReplayMark,
} from './replay-file';
import { Scene, type ObjectSnapshot, type SceneSnapshot } from './scene';
import { decode, encodeFields, isPlain, type Encoded } from './serialize';

type AnyScene = Scene<never>;

/** Options of {@link recordReplay}. */
export interface RecordReplayOptions {
  /** Parameters `create()` needs to run again, when they are not those of `goto` or hold more than JSON. */
  params?: unknown;
  /** Record the pointer and the fingers too. Turn it off in a game that does not read them. @defaultValue `true` */
  pointer?: boolean;
  /** Steps between two checksums of the scene. @defaultValue `120` */
  checkEvery?: number;
}

/** Options of {@link playReplay}. */
export interface PlayReplayOptions {
  /** Other versions of the game whose replays still play: those with the same rules. */
  compatible?: readonly string[];
  /** Speed at the start, see {@link ReplayPlayer.speed}. @defaultValue `1` */
  speed?: number;
  /** Start paused. @defaultValue `false` */
  paused?: boolean;
}

/** Events of {@link ReplayPlayer.events}. */
export interface ReplayPlayerEvents {
  /** The last step was played; the player is now paused. */
  end: void;
  /** The scene no longer does what was recorded: something in it is not deterministic. */
  diverged: {
    /** First step whose checksum differs. */
    step: number;
  };
}

/** What `create()` of a replayed scene must find, left by the player for {@link recordReplay}. */
interface Pending {
  replay: Replay;
  attach(scene: AnyScene, recorder: ReplayRecorder): void;
}

const PENDING = new WeakMap<Game, Pending>();
const RECORDERS = new WeakMap<object, ReplayRecorder>();

/** Settings of the player that change what a scene does, not only how it looks. */
const RULE_SETTINGS = ['a11y.hitStop'];

const TYPES: PointerState['type'][] = ['mouse', 'touch', 'pen'];
const HELD = 1;
const PRESSED = 2;
const RELEASED = 4;
const flags = (held: boolean, pressed: boolean, released: boolean) =>
  (held ? HELD : 0) | (pressed ? PRESSED : 0) | (released ? RELEASED : 0);

/** Pads and pointers give long decimals: what a player cannot feel is not worth storing. */
const round = (value: number, steps: number) => Math.round(value * steps) / steps;

const json = (value: unknown): unknown =>
  value === undefined ? undefined : (JSON.parse(JSON.stringify(value) ?? 'null') as unknown);

/**
 * Checksum of the objects of a scene. Records shared by two snapshots are hashed once. Engine state
 * (text, video position) is left out: it depends on the machine.
 */
class SceneChecksum {
  private readonly known = new WeakMap<ObjectSnapshot, number>();
  private last: SceneSnapshot | undefined;

  constructor(private readonly scene: AnyScene) {}

  now(): number {
    const snapshot = (this.last = this.scene.snapshot(this.last));
    let hash = hashData(snapshot.random);
    for (const object of snapshot.objects) {
      let own = this.known.get(object);
      if (own === undefined) {
        const { id, type, core, data, behaviors } = object;
        this.known.set(object, (own = hashData([id, type, core, data, behaviors])));
      }
      hash = hashData(own, hash);
    }
    return hash >>> 0;
  }
}

/**
 * Records a scene, see {@link recordReplay}. The recording stays in memory until you take it with
 * {@link finish}; nothing is written or sent.
 *
 * @example
 * ```ts
 * const recorder = recordReplay(this);
 * // … when the match ends:
 * const replay = recorder.finish();
 * ```
 */
export class ReplayRecorder {
  /**
   * `true` while the scene plays a replay instead of being played. Test it before opening a pause
   * menu, unlocking an achievement or sending a score.
   */
  readonly playing: boolean;
  /** @internal Parameters written in the replay; `@blacklight/net` removes player names. */
  params: unknown;
  private readonly scene: AnyScene;
  private readonly source: Replay | undefined;
  private readonly frames: string[] = [];
  private readonly actions = new Map<string, number>();
  private checks: [number, number][] = [];
  private marked: ReplayMark[] = [];
  private readonly start: Pick<Replay, 'random' | 'gameRandom' | 'state' | 'settings'>;
  private readonly checksum: SceneChecksum;
  private readonly options: RecordReplayOptions;
  private gap = false;
  private active = true;

  /** @internal Use {@link recordReplay}. */
  constructor(scene: AnyScene, options: RecordReplayOptions, source?: Replay) {
    this.scene = scene;
    this.options = options;
    this.source = source;
    this.playing = source !== undefined;
    this.params = source ? source.params : json(options.params ?? scene.params);
    this.checksum = new SceneChecksum(scene);
    this.start = {
      random: scene.random.state,
      gameRandom: scene.game.random.state,
      state: (json(scene.game.state?.entries()) ?? {}) as Replay['state'],
    };
    const settings = RULE_SETTINGS.map((key) => [key, scene.game.settings?.get(key)] as const);
    const known = settings.filter((entry): entry is [string, number] => entry[1] !== undefined);
    if (known.length > 0) this.start.settings = Object.fromEntries(known);
    if (source) return;
    const step = scene.step.bind(scene);
    scene.step = (dt: number) => {
      if (this.active) this.before();
      this.stepping = true;
      try {
        step(dt);
      } finally {
        this.stepping = false;
      }
      if (this.active) this.after();
    };
  }

  /** Steps recorded so far. */
  get steps(): number {
    return this.source?.steps ?? this.frames.length;
  }

  /** Step being simulated during `update()`, the next one otherwise. */
  get frame(): number {
    return this.stepping ? this.scene.steps - 1 : this.scene.steps;
  }

  /** @internal */
  stepping = false;

  /** Moments noted so far, or those of the replay being played. */
  get marks(): readonly ReplayMark[] {
    return this.source?.marks ?? this.marked;
  }

  /**
   * Notes a moment (a goal, a new round, a death), to jump to it in the replay. While a replay plays
   * it does nothing: its own marks are already there.
   *
   * @param step - Step it belongs to. @defaultValue the current one
   */
  mark(name: string, data?: unknown, step = this.scene.steps): void {
    if (this.playing || !this.active) return;
    this.marked.push({ step, name, ...(data !== undefined && { data: json(data) }) });
  }

  /**
   * Gives the recording up to now; it goes on, so it can be taken again later. While a replay plays,
   * gives that replay.
   *
   * @throws {@link ReplayError} `incomplete` when this machine did not see the beginning (a spectator
   *   who joined a match in progress).
   */
  finish(): Replay {
    if (this.source) return this.source;
    if (this.gap)
      throw new ReplayError(
        'incomplete',
        'This recording misses its first steps: the machine joined after the start.',
      );
    const index = new Map<string, number>();
    const runs: number[] = [];
    for (const frame of this.frames) {
      let i = index.get(frame);
      if (i === undefined) index.set(frame, (i = index.size));
      if (runs.at(-2) === i) runs[runs.length - 1]!++;
      else runs.push(i, 1);
    }
    const { config } = this.scene.game;
    return {
      kind: 'blacklight-replay',
      format: 1,
      game: config.id,
      version: config.version,
      scene: this.scene.name,
      ...(this.params !== undefined && { params: this.params }),
      tickRate: config.tickRate,
      steps: this.frames.length,
      ...this.start,
      actions: [...this.actions.keys()],
      frames: [...index.keys()].map((text) => JSON.parse(text) as ReplayFrame),
      runs,
      checks: this.checks.map((c) => [...c] as [number, number]),
      marks: this.marked.map((m) => ({ ...m })),
    };
  }

  /** Stops recording; what was recorded can still be taken. */
  stop(): void {
    this.active = false;
  }

  private before(): void {
    const at = this.scene.steps;
    // Rollback runs steps again, with the inputs that were missing the first time.
    if (at < this.frames.length) {
      this.frames.length = at;
      while (this.checks.length > 0 && this.checks.at(-1)![0] > at) this.checks.pop();
    } else if (at > this.frames.length) {
      this.gap = true;
      this.active = false;
      return;
    }
    const text = JSON.stringify(this.read());
    const last = this.frames.at(-1);
    // The same string again costs a pointer, not a copy.
    this.frames.push(text === last ? last : text);
  }

  private after(): void {
    const at = this.scene.steps;
    if (at % (this.options.checkEvery ?? 120) === 0) this.checks.push([at, this.checksum.now()]);
  }

  private read(): ReplayFrame {
    const input = this.scene.game.input;
    const frame: ReplayFrame = {};
    // Online, every machine must simulate the same values, recorded or not.
    const exact = this.scene.synced;
    if (!input.blocked)
      for (const player of input.players)
        for (const [action, s] of player.stateMap) {
          if (!exact) s.value = round(s.value, 1000);
          const f = flags(s.held, s.pressed, s.released);
          if (f === 0 && s.value === 0) continue;
          let index = this.actions.get(action);
          if (index === undefined) this.actions.set(action, (index = this.actions.size));
          (frame.a ??= []).push([player.number, index, s.value, f]);
        }
    if (this.options.pointer === false) return frame;
    const p = input.pointer;
    if (!exact) {
      p.x = round(p.x, 10);
      p.y = round(p.y, 10);
    }
    const f = flags(p.down, p.pressed, p.released);
    frame.p = [p.x, p.y, f, TYPES.indexOf(p.type)];
    if (input.touches.size > 0) frame.t = [...input.touches].map(([id, at]) => [id, at.x, at.y]);
    return frame;
  }
}

/**
 * Records everything needed to play a scene again: the state of the random generators, `game.state`
 * and the input of each step. Call it first in `create()`, before anything random is drawn. The same
 * line makes the scene replayable: when {@link playReplay} starts it, the input comes from the replay.
 *
 * @example
 * ```ts
 * export default class Level extends Scene<{ level: number }> {
 *   replay!: ReplayRecorder;
 *
 *   create({ level }: { level: number }) {
 *     this.replay = recordReplay(this);
 *     this.spawn(Player, { x: 80, y: 200 });
 *   }
 *
 *   win() {
 *     if (!this.replay.playing) this.goto('results', { replay: this.replay.finish() });
 *   }
 * }
 * ```
 */
export function recordReplay(
  scene: Scene<never>,
  options: RecordReplayOptions = {},
): ReplayRecorder {
  if (scene.steps > 0)
    throw new Error(
      `recordReplay() was called after ${scene.steps} steps of scene "${scene.name}": call it first in create(), a replay starts from the beginning.`,
    );
  const pending = PENDING.get(scene.game);
  const replayed = pending?.replay.scene === scene.name ? pending : undefined;
  if (replayed) {
    scene.random.state = [...replayed.replay.random];
    scene.game.random.state = [...replayed.replay.gameRandom];
    PENDING.delete(scene.game);
  }
  const recorder = new ReplayRecorder(scene, options, replayed?.replay);
  RECORDERS.set(scene, recorder);
  scene.disposables.add(() => recorder.stop());
  replayed?.attach(scene, recorder);
  return recorder;
}

/**
 * The recorder of a scene, `undefined` when it has none: for packages that add to the recording.
 *
 * @example
 * ```ts
 * if (recorderOf(scene)?.playing) return; // no achievement while a replay plays
 * ```
 */
export function recorderOf(scene: Scene<never>): ReplayRecorder | undefined {
  return RECORDERS.get(scene);
}

const SILENT: SoundHandle = {
  key: '',
  ended: Promise.resolve(),
  stop() {},
  setVolume() {},
  setPosition() {},
};

/** A state to seek from. */
interface Keyframe {
  snapshot: SceneSnapshot;
  fields: Record<string, Encoded>;
}

/** Steps between two keyframes. */
const KEYFRAME_STEPS = 300;
/** Steps simulated in a row while seeking, before the page gets a turn. */
const SEEK_BATCH_MS = 12;

let sceneKeys: ReadonlySet<string> | undefined;

/** Fields of every scene; the others belong to the game and are part of a keyframe. */
function engineSceneKeys(): ReadonlySet<string> {
  if (sceneKeys) return sceneKeys;
  const bare = new (class extends (Scene as unknown as new () => object) {})();
  return (sceneKeys = new Set([...Object.keys(bare), 'game', 'name', 'random', 'params', 'step']));
}

/**
 * Gives the scene back the fields of a keyframe. Objects and lists are filled in place: the UI may
 * be watching them.
 */
function restoreFields(scene: AnyScene, fields: Record<string, Encoded>): void {
  const target = scene as unknown as Record<string, unknown>;
  for (const [key, encoded] of Object.entries(fields)) {
    const value = decode(encoded, (id) => scene.byId(id));
    const current = target[key];
    if (Array.isArray(current) && Array.isArray(value)) current.splice(0, current.length, ...value);
    else if (isPlain(current) && isPlain(value)) {
      for (const name of Object.keys(current)) if (!(name in value)) delete current[name];
      Object.assign(current, value);
    } else if (current instanceof Vector2 && value instanceof Vector2) current.copy(value);
    else target[key] = value;
  }
}

/**
 * Plays a {@link Replay}: pause, speed, jump to a time. Created by {@link playReplay}.
 *
 * @example
 * ```ts
 * const player = await playReplay(game, replay);
 * player.speed = 2;
 * await player.seek(30); // seconds
 * player.events.on('end', () => showReplayMenu());
 * ```
 */
export class ReplayPlayer {
  /** The end, or a run that no longer follows the recording. */
  readonly events = new EventBus<ReplayPlayerEvents>();
  /** The scene that plays; a new instance after a jump that had to start again. */
  scene!: Scene<never>;
  /** `true` while the replay stands still. */
  paused = false;
  /** `true` while it simulates to reach another time: skip effects that must not repeat. */
  seeking = false;
  private readonly inputs: Uint32Array;
  private step!: (dt: number) => void;
  private readonly keyframes = new Map<number, Keyframe>();
  private keyframesTrusted = true;
  private readonly checks: ReadonlyMap<number, number>;
  private checksum!: SceneChecksum;
  private recorder!: ReplayRecorder;
  private diverged = false;
  private rate = 1;
  private due = 0;
  private stopped = false;
  private jump: Promise<void> = Promise.resolve();
  private readonly undo: (() => void)[] = [];
  /** The state shown comes from a keyframe. */
  private restored = false;
  private reported = false;
  private readonly open: (name: SceneName, params?: unknown) => Promise<void>;

  /** @internal Use {@link playReplay}. */
  constructor(
    /** The game it plays in. */
    readonly game: Game,
    /** The recording. */
    readonly replay: Replay,
  ) {
    this.checks = new Map(replay.checks);
    this.inputs = new Uint32Array(replay.steps);
    let at = 0;
    for (let i = 0; i < replay.runs.length; i += 2)
      this.inputs.fill(replay.runs[i]!, at, (at += replay.runs[i + 1]!));
    this.open = game.goto.bind(game);
    this.guard();
  }

  /** @internal Given to a screen as a prop, Vue must not wrap it: it compares objects by identity. */
  get __v_skip(): boolean {
    return true;
  }

  /** Step shown now, 0 to {@link steps}. */
  get position(): number {
    return this.scene.steps;
  }

  /** Steps of the replay. */
  get steps(): number {
    return this.replay.steps;
  }

  /** Time shown now, in seconds. */
  get time(): number {
    return this.position / this.replay.tickRate;
  }

  /** Length of the replay, in seconds. */
  get duration(): number {
    return this.steps / this.replay.tickRate;
  }

  /** Moments the game noted while recording, for a timeline. */
  get marks(): readonly ReplayMark[] {
    return this.replay.marks;
  }

  /** Speed, 0.1 to 16: 0.5 is slow motion, 4 plays four steps where one was played. */
  get speed(): number {
    return this.rate;
  }

  set speed(value: number) {
    if (!Number.isFinite(value)) throw new RangeError(`A replay speed is a number, got ${value}.`);
    this.rate = Math.min(16, Math.max(0.1, value));
    // Below 1 the clock slows down, which keeps the movement smooth between two steps.
    this.game.time.scale = Math.min(1, this.rate);
    this.due = 0;
  }

  /** Stands still at the step shown now. */
  pause(): void {
    this.paused = true;
  }

  /** Goes on; from the beginning when the replay was at its end. */
  async resume(): Promise<void> {
    if (this.position >= this.steps) await this.seekStep(0);
    this.paused = false;
  }

  /** Jumps to a time in seconds. Paused or playing, it stays so. */
  seek(seconds: number): Promise<void> {
    return this.seekStep(Math.round(seconds * this.replay.tickRate));
  }

  /**
   * Jumps to a step. Forward it simulates without drawing; backward it starts from the closest saved
   * state, or from the beginning when the scene holds something a snapshot does not (a running tween,
   * a hosted scene, physics bodies).
   */
  seekStep(step: number): Promise<void> {
    const target = Math.min(this.steps, Math.max(0, Math.round(step)));
    this.jump = this.jump
      .catch(() => {})
      .then(async () => {
        if (this.stopped) return;
        this.seeking = true;
        try {
          await this.go(target);
        } finally {
          this.seeking = false;
        }
      });
    return this.jump;
  }

  /**
   * Ends the playback and gives the game back what it had: save data, `game.state`, `goto`, the speed
   * of the clock. The scene stays on screen, still; leave it with `goto`.
   */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (PENDING.get(this.game)?.replay === this.replay) PENDING.delete(this.game);
    for (const undo of this.undo.reverse()) undo();
  }

  /** @internal Starts the scene (again). */
  async begin(): Promise<void> {
    const { scene, params } = this.replay;
    let attached: AnyScene | undefined;
    PENDING.set(this.game, {
      replay: this.replay,
      attach: (instance, recorder) => {
        attached = instance;
        this.recorder = recorder;
        this.attach(instance);
      },
    });
    this.game.state?.restore(json(this.replay.state) as Replay['state']);
    const clean = () => PENDING.delete(this.game);
    await this.open(scene as SceneName, json(params)).finally(clean);
    if (!attached)
      throw new ReplayError(
        'not-recorded',
        `Scene "${scene}" does not call recordReplay(this) in create(): a replay needs it to give the scene its input.`,
      );
  }

  private attach(scene: AnyScene): void {
    this.scene = scene;
    this.checksum = new SceneChecksum(scene);
    this.step = scene.step.bind(scene);
    scene.step = (dt: number) => this.tick(dt);
    // Left by other means than the player (the game was destroyed).
    scene.disposables.add(() => {
      if (this.scene === scene && !this.seeking) this.stop();
    });
  }

  /** A replay must not change the player's game: no save, no change of scene, no pause of its own. */
  private guard(): void {
    const { game } = this;
    const { save, time } = game;
    const replace = <T extends object, K extends keyof T>(target: T, key: K, value: T[K]) => {
      const own = Object.getOwnPropertyDescriptor(target, key);
      target[key] = value;
      this.undo.push(() => {
        if (own) Object.defineProperty(target, key, own);
        else delete target[key];
      });
    };
    const never = () => new Promise<never>(() => {});
    replace(game, 'goto', never);
    replace(game, 'overlay', never);
    const random = game.random.state;
    const scale = time.scale;
    this.undo.push(() => {
      game.random.state = random;
      time.scale = scale;
    });
    if (!save) return;
    replace(save, 'save', () => Promise.resolve({ date: 0, playTime: 0 }));
    const { data, slot, playTime } = save;
    save.data = json(data) as typeof data;
    this.undo.push(() => {
      save.data = data;
      save.slot = slot;
      save.playTime = playTime;
      save.onReplaced?.();
    });
  }

  private tick(dt: number): void {
    if (this.stopped || this.paused || this.seeking) return this.scene.settle();
    this.due += Math.max(1, this.rate);
    for (; this.due >= 1 && !this.paused; this.due--) this.forward(dt);
  }

  /** Plays one step with its recorded input. */
  private forward(dt: number): void {
    const at = this.scene.steps;
    if (at < this.steps) {
      if (at % KEYFRAME_STEPS === 0 && !this.keyframes.has(at)) this.saveKeyframe(at);
      this.withInput(this.replay.frames[this.inputs[at]!]!, () => this.step(dt));
      this.verify();
    }
    if (this.scene.steps >= this.steps && !this.seeking) {
      this.paused = true;
      this.due = 0;
      this.events.emit('end');
    }
  }

  private verify(): void {
    const expected = this.checks.get(this.scene.steps);
    if (expected === undefined || this.diverged || this.checksum.now() === expected) return;
    this.diverged = true;
    if (this.seeking) return;
    // A keyframe that did not hold everything: start again and come back to this step.
    if (this.restored) void this.seekStep(this.scene.steps);
    else this.report();
  }

  private withInput(frame: ReplayFrame, run: () => void): void {
    const { game } = this;
    const input = game.input;
    const { pointer, touches, blocked } = input;
    const players = input.players.map((p) => p.stateMap);
    const kept = { pointer: { ...pointer }, touches: [...touches] };
    const { play, silent } = game.audio;
    const { pause, settings } = game;
    const get = settings?.get;
    this.applyInput(input, frame);
    if (settings)
      settings.get = <T>(key: string) =>
        RULE_SETTINGS.includes(key)
          ? (this.replay.settings?.[key] as T | undefined)
          : get.call<typeof settings, [string], T | undefined>(settings, key);
    input.blocked = false;
    if (this.seeking) {
      game.audio.play = () => SILENT;
      game.audio.silent = true;
    }
    game.pause = () => {};
    this.recorder.stepping = true;
    try {
      run();
    } finally {
      this.recorder.stepping = false;
      game.pause = pause;
      if (settings) settings.get = get;
      game.audio.play = play;
      game.audio.silent = silent;
      input.blocked = blocked;
      Object.assign(pointer, kept.pointer);
      touches.clear();
      for (const [id, at] of kept.touches) touches.set(id, at);
      input.players.forEach((p, i) => p.setStates(players[i]!));
    }
  }

  private applyInput(input: InputManager, frame: ReplayFrame): void {
    const states = input.players.map(() => new Map<string, ReturnType<typeof state>>());
    const state = (value: number, f: number) => ({
      value,
      held: (f & HELD) !== 0,
      pressed: (f & PRESSED) !== 0,
      released: (f & RELEASED) !== 0,
    });
    for (const [player, action, value, f] of frame.a ?? [])
      states[player - 1]!.set(this.replay.actions[action]!, state(value, f));
    input.players.forEach((p, i) => p.setStates(states[i]!));
    const [x, y, f, type] = frame.p ?? [0, 0, 0, 0];
    const { held, pressed, released } = state(0, f);
    Object.assign(input.pointer, { x, y, down: held, pressed, released, type: TYPES[type] });
    input.touches.clear();
    for (const [id, tx, ty] of frame.t ?? []) input.touches.set(id, { x: tx, y: ty });
  }

  /** Nothing is saved while the scene holds something snapshots leave out. */
  private saveKeyframe(at: number): void {
    const { scene } = this;
    if (!this.keyframesTrusted || this.diverged) return;
    if (scene.tweens.size > 0 || scene.hosted.length > 0) return;
    const previous = this.keyframes.get(at - KEYFRAME_STEPS)?.snapshot;
    const known = engineSceneKeys();
    const keys = Object.keys(scene).filter((key) => !known.has(key));
    this.keyframes.set(at, {
      snapshot: scene.snapshot(previous),
      fields: encodeFields(scene, keys),
    });
  }

  private async go(target: number): Promise<void> {
    if (target < this.position || (this.diverged && this.restored)) await this.back(target);
    await this.run(target);
    if (this.diverged && this.restored) {
      await this.back(target);
      await this.run(target);
    }
    if (this.diverged) this.report();
    this.scene.settle();
  }

  private report(): void {
    if (this.reported) return;
    this.reported = true;
    this.events.emit('diverged', { step: this.position });
  }

  private async back(target: number): Promise<void> {
    if (this.diverged && this.restored) {
      // The scene keeps something snapshots do not hold: from now on only the long way is right.
      this.keyframesTrusted = false;
      this.keyframes.clear();
    }
    const from = Math.max(-1, ...[...this.keyframes.keys()].filter((at) => at <= target));
    const keyframe = this.keyframes.get(from);
    if (!keyframe) return this.restart();
    const { scene } = this;
    scene.tweens.clear();
    while (scene.hosted.length > 0) scene.closeHosted(scene.hosted[0]!);
    scene.restore(keyframe.snapshot);
    restoreFields(scene, keyframe.fields);
    this.restored = true;
  }

  private async restart(): Promise<void> {
    this.diverged = false;
    this.restored = false;
    await this.begin();
  }

  private async run(target: number): Promise<void> {
    const { dt } = this.game.time;
    let until = performance.now() + SEEK_BATCH_MS;
    while (this.scene.steps < target && !this.stopped) {
      this.forward(dt);
      // Code after an `await` of the game runs between two steps, as it did when recording.
      await Promise.resolve();
      if (performance.now() < until) continue;
      await new Promise((resolve) => setTimeout(resolve));
      until = performance.now() + SEEK_BATCH_MS;
    }
  }
}

/**
 * Plays a replay: goes to its scene, which must call {@link recordReplay}, and feeds it the recorded
 * input. While it plays, the scene cannot change scene or write a save; call `stop()` on the player,
 * then `goto`, to leave.
 *
 * @example
 * ```ts
 * const player = await playReplay(this.game, replay);
 * player.events.on('end', () => {
 *   player.stop();
 *   void this.game.goto('title');
 * });
 * ```
 * @throws {@link ReplayError} when the replay is of another game or version: the rules may have
 *   changed since, and the same input would give another run.
 */
export async function playReplay(
  game: Game,
  replay: Replay,
  options: PlayReplayOptions = {},
): Promise<ReplayPlayer> {
  const { id, version, tickRate } = game.config;
  if (replay.game !== id)
    throw new ReplayError(
      'game',
      `This replay is of "${replay.game}", not of this game ("${id}").`,
    );
  if (replay.version !== version && !options.compatible?.includes(replay.version))
    throw new ReplayError(
      'version',
      `This replay was recorded with version ${replay.version} of the game and this is version ${version}. The rules may have changed, so it would not show what happened. List the version in \`compatible\` if they did not.`,
    );
  if (replay.tickRate !== tickRate)
    throw new ReplayError(
      'tick-rate',
      `This replay runs at ${replay.tickRate} steps per second and the game at ${tickRate}: restore \`tickRate\` in game.config.ts to play it.`,
    );
  if (!game.sceneNames.includes(replay.scene))
    throw new ReplayError(
      'scene',
      `This game has no scene "${replay.scene}" to play the replay in.`,
    );
  const player = new ReplayPlayer(game, replay);
  player.paused = true;
  try {
    await player.begin();
  } catch (error) {
    player.stop();
    throw error;
  }
  player.speed = options.speed ?? 1;
  player.paused = options.paused ?? false;
  return player;
}
