import {
  type Animator,
  didYouMean,
  GameObject,
  type ActionName,
  type Scene,
  type SoundHandle,
} from '@blacklight/core';
import { readProperty, SilentAnimation, writeProperty, type SequenceAnimated } from './drive';
import { setFade } from './fade';
import {
  channelsOf,
  keysAt,
  parseSequence,
  sequenceDuration,
  TIME_EPSILON,
  type SequenceCameraTrack,
  type SequenceDialogueClip,
  type SequenceFile,
  type SequenceInput,
  type SequenceKey,
  type SequenceMusicClip,
  type SequenceValue,
} from './format';
import {
  contentOf,
  findSequence,
  onSequenceChange,
  pathOf,
  type SequenceMarkers,
  type SequenceName,
  type SequenceObjects,
} from './registry';

/** How a sequence ended. */
export type SequenceEnd = 'ended' | 'skipped' | 'stopped';

/** What a marker function receives. */
export interface SequenceMarkerEvent {
  /** Name written on the marker. */
  name: string;
  /** Values written on the marker. */
  data: Record<string, SequenceValue>;
  /** The sequence: pause it to wait for something, then resume it. */
  player: SequencePlayer;
  /** The scene it plays in. */
  scene: Scene<never>;
  /** The player is skipping: do what the moment changes, without taking time. */
  skipping: boolean;
}

/** A function called by markers. */
export type SequenceMarker = (event: SequenceMarkerEvent) => void;

/** A line to show. */
export interface SequenceLine {
  /** The text, or a translation key. */
  text: string;
  /** Speaker id or name. */
  speaker?: string;
  /** Character and expression. */
  portrait?: string;
}

/** A line on screen. */
export interface SequenceLineHandle {
  /** The player moved on. */
  readonly read: boolean;
  /** Takes the line away. */
  close(): void;
}

/**
 * Shows the lines of dialogue tracks. `sequenceDialogue` of `@blacklight/sequencer/ui` does it with
 * the `DialogueBox` of `@blacklight/ui`; any object with this shape works.
 *
 * @example
 * ```ts
 * import type { SequenceDialogue } from '@blacklight/sequencer';
 *
 * const subtitles: SequenceDialogue = {
 *   show(line, scene) {
 *     const screen = scene.ui.open('Subtitle', { text: line.text });
 *     return { read: true, close: () => screen.close() }; // never waits for the player
 *   },
 * };
 * ```
 */
export interface SequenceDialogue {
  /** Shows a line, in place of the one before. */
  show(line: SequenceLine, scene: Scene<never>): SequenceLineHandle;
}

/** Functions and objects a sequence uses, which its file refers to by name. */
export interface SequenceSetup<N = string> {
  /** Objects by the name tracks give them. Other names are looked up with `scene.find(name)`. */
  objects?: Partial<Record<SequenceObjects<N>, GameObject>>;
  /** Functions by the name markers give them. */
  markers?: Partial<Record<SequenceMarkers<N>, SequenceMarker>>;
  /** Shows dialogue. @defaultValue the one of {@link setupSequencer} */
  dialogue?: SequenceDialogue;
}

/** Options of {@link playSequence}. */
export interface SequenceOptions<N = string> extends SequenceSetup<N> {
  /** Input action that skips the sequence. */
  skipWith?: ActionName;
  /** Starts at that time in seconds, as if what comes before had been skipped. @defaultValue `0` */
  from?: number;
  /**
   * Called in the fixed step where the sequence ends, before `finished` resolves. Use it in place
   * of `finished` in an online game, where every player must go on in the same step.
   */
  onEnd?: (end: SequenceEnd) => void;
}

/** State of a player in snapshots: plain JSON. */
interface PlayerState {
  file: SequenceFile;
  path: string | undefined;
  time: number;
  before: number;
  paused: boolean;
  skipping: boolean;
  started: boolean;
  skipWith: string | undefined;
  /** Values the properties had when their track reached them, by `track:property`. */
  starts: Record<string, SequenceValue>;
  /** Objects found, by target. */
  targets: Record<string, number>;
  /** Line shown by each dialogue track: the index of its clip, and whether it was read. */
  lines: Record<string, { clip: number; read: boolean }>;
  /** Objects `takeControl` holds, by id. */
  held: number[];
  /** What the camera followed. */
  followed: { id: number; options: object } | undefined;
}

/** A line holds the clock this long before its end, so nothing that starts at its end starts. */
const HOLD = 2 * TIME_EPSILON;

const fresh = (file: SequenceFile, path: string | undefined): PlayerState => ({
  file,
  path,
  time: 0,
  before: -1,
  paused: false,
  skipping: false,
  started: false,
  skipWith: undefined,
  starts: {},
  targets: {},
  lines: {},
  held: [],
  followed: undefined,
});

interface Run {
  options: SequenceOptions;
  finish: (end: SequenceEnd) => void;
  finished: Promise<SequenceEnd>;
}

// Functions and promises cannot be in a snapshot. They are kept by scene and player id, so a player
// created again by `scene.restore()` finds them.
const runs = new WeakMap<Scene<never>, Map<number, Run>>();
const setups = new WeakMap<Scene<never>, SequenceSetup>();
let defaults: SequenceSetup = {};

/**
 * Functions shared by every sequence. With a scene, they are for that scene: call it in `create()`
 * so a game loaded in the middle of a sequence finds them again. Without one, they are for the
 * whole game. What {@link playSequence} gets comes first.
 *
 * @example
 * ```ts
 * import { setupSequencer } from '@blacklight/sequencer';
 *
 * create() {
 *   setupSequencer(this, { markers: { openGate: () => this.gate.open() } });
 * }
 * ```
 */
export function setupSequencer(setup: SequenceSetup): void;
export function setupSequencer(scene: Scene<never>, setup: SequenceSetup): void;
export function setupSequencer(first: SequenceSetup | Scene<never>, setup?: SequenceSetup): void {
  if (setup) setups.set(first as Scene<never>, setup);
  else defaults = { ...defaults, ...(first as SequenceSetup) };
}

/**
 * A sequence that plays in a scene. {@link playSequence} creates it. It is an object of the scene
 * without an image: it advances with the fixed step, pauses with the game and is part of snapshots.
 *
 * @example
 * ```ts
 * const cutscene = playSequence(this, 'intro');
 * cutscene.pause();
 * cutscene.resume();
 * cutscene.skip();
 * if ((await cutscene.finished) === 'skipped') this.hint('You can watch it again at the inn.');
 * ```
 */
export class SequencePlayer extends GameObject {
  static override objectName = 'SequencePlayer';
  private data: PlayerState = fresh({ tracks: [] }, undefined);
  private over: SequenceEnd | undefined;
  private length = 0;
  private readonly sounds = new Map<string, SoundHandle>();
  private readonly shown = new Map<string, { clip: number; handle?: SequenceLineHandle }>();
  private readonly silent = new Map<GameObject, SilentAnimation>();
  private readonly warned = new Set<string>();
  private run: Run | undefined;

  constructor() {
    super();
    this.markEngineKeys();
  }

  /** @internal Starts; `playSequence` calls it. */
  begin(file: SequenceFile, path: string | undefined, options: SequenceOptions): void {
    this.data = { ...fresh(file, path), skipWith: options.skipWith };
    this.length = sequenceDuration(file);
    let finish: Run['finish'] = () => {};
    const finished = new Promise<SequenceEnd>((resolve) => (finish = resolve));
    this.run = { options, finish, finished };
    const known = runs.get(this.scene) ?? new Map<number, Run>();
    runs.set(this.scene, known.set(this.id, this.run));
    this.loadSounds();
    this.watch();
    this.takeControl();
    const { following, followSettings } = this.scene.camera;
    if (following instanceof GameObject)
      this.data.followed = { id: following.id, options: { ...followSettings } };
    if (options.from) this.runTo(Math.min(options.from, this.length));
    // Before the first frame, so nothing shows where it was before the sequence.
    else this.applyValues();
  }

  // State.

  /** Name of the sequence (its path without `.sequence.json`), when it has one. */
  get sequence(): string | undefined {
    return this.data.path;
  }

  /** Seconds played. It stands still while a line waits for the player. */
  get time(): number {
    return this.data.time;
  }

  /** Length in seconds. */
  get duration(): number {
    return this.length;
  }

  /** `true` after {@link SequencePlayer.pause}. */
  get paused(): boolean {
    return this.data.paused;
  }

  /** `true` once it ended. */
  get done(): boolean {
    return this.over !== undefined;
  }

  /**
   * Resolves when the sequence ends, with how. Like the scripts of a scene, it never settles when
   * the scene ends first.
   */
  get finished(): Promise<SequenceEnd> {
    return this.run?.finished ?? Promise.resolve(this.over ?? 'ended');
  }

  /** Stops the clock of the sequence. Sounds already started play to their end. */
  pause(): void {
    this.data.paused = true;
  }

  /** Goes on after {@link SequencePlayer.pause}. */
  resume(): void {
    this.data.paused = false;
  }

  /**
   * Goes to the end at the next step: objects, camera, animations, music and cover end as if the
   * sequence had been watched, and every marker left is called, with `skipping` set. Sounds and
   * lines are left out.
   */
  skip(): void {
    this.data.skipping = true;
    this.data.paused = false;
  }

  /** Ends the sequence where it is. */
  stop(): void {
    this.end('stopped');
  }

  // Steps.

  /** @internal One fixed step. */
  protected override stepInternal(dt: number): void {
    const { data } = this;
    if (this.done) return;
    this.keepControl(data.started ? dt : 0);
    // The UI's input: a line on screen hides the keys from the game.
    if (data.skipWith && this.scene.input.uiPlayer(1).pressed(data.skipWith as ActionName))
      this.skip();
    if (data.skipping) return this.skipToEnd(dt);
    if (data.paused) return;
    if (!data.started) data.started = true;
    else this.advance(dt, false);
    this.process(false);
    if (!this.done && this.alive && this.atEnd()) this.end('ended');
  }

  private atEnd(): boolean {
    return (
      !this.data.paused &&
      this.data.time >= this.length - TIME_EPSILON &&
      Object.values(this.data.lines).every((line) => line.read)
    );
  }

  /** Moves the clock, up to the end of a line nobody read yet. */
  private advance(dt: number, silent: boolean): void {
    const { data } = this;
    let next = Math.min(this.length, data.time + dt);
    if (!silent)
      for (const { clip } of this.waiting()) next = Math.min(next, clip.at + clip.duration - HOLD);
    data.time = Math.max(data.time, next);
  }

  /** Lines that hold the clock at the end of their clip. */
  private waiting(): { clip: SequenceDialogueClip }[] {
    return Object.entries(this.data.lines).flatMap(([track, line]) => {
      const clip = this.lineClip(track, line.clip);
      return clip && !line.read && clip.wait !== false ? [{ clip }] : [];
    });
  }

  private lineClip(track: string, index: number): SequenceDialogueClip | undefined {
    const found = this.data.file.tracks[Number(track)];
    return found?.type === 'dialogue' ? found.clips[index] : undefined;
  }

  private skipToEnd(dt: number): void {
    this.quiet();
    for (const line of Object.values(this.data.lines)) line.read = true;
    if (!this.data.started) this.data.started = true;
    else this.advance(dt, true);
    this.simulate(dt, () => this.atEnd());
    if (!this.done && this.alive) this.end('skipped');
  }

  /**
   * Plays the steps of the sequence without the rest of the scene. They are the same steps as when
   * it is watched, so the result is the same by construction.
   */
  private simulate(dt: number, until: () => boolean): void {
    const ms = dt * 1000;
    const { camera } = this.scene;
    for (const object of this.animated())
      this.silent.set(object, new SilentAnimation(object as never));
    let music: SequenceMusicClip | undefined;
    for (;;) {
      music = this.process(true) ?? music;
      if (this.done || !this.alive || until()) break;
      for (const [object, animation] of this.silent) if (object.alive) animation.step(ms);
      camera.step(ms);
      this.advance(dt, true);
    }
    for (const [object, animation] of this.silent) if (object.alive) animation.done();
    this.silent.clear();
    if (music && this.alive && !this.scrubbing) this.playMusic(music);
  }

  /**
   * @internal Goes to a time as skipping does. The playhead of the editor leaves out the music and
   * the functions of the game too (`scrub`).
   */
  runTo(time: number, scrub = false): void {
    this.scrubbing = scrub;
    this.jumping = true;
    this.data.started = true;
    this.simulate(this.scene.game.time.dt, () => this.data.time >= time - TIME_EPSILON);
    this.scrubbing = this.jumping = false;
  }

  private scrubbing = false;
  private jumping = false;

  private animated(): GameObject[] {
    const out = new Set<GameObject>();
    for (const track of this.data.file.tracks) {
      if (track.type !== 'animation' || track.off) continue;
      const target = this.target(track.target);
      if (target && typeof (target as unknown as SequenceAnimated).play === 'function')
        out.add(target);
    }
    return [...out];
  }

  /** Everything that happens between the previous moment and now. Returns the last music, when silent. */
  private process(silent: boolean): SequenceMusicClip | undefined {
    const { data } = this;
    const from = data.before;
    const to = data.time;
    // Written first: a marker may end the sequence, or throw, and nothing must run twice.
    data.before = to;
    let music: SequenceMusicClip | undefined;
    const starts = (at: number) => at > from + TIME_EPSILON && at <= to + TIME_EPSILON;
    this.applyValues(from);
    data.file.tracks.forEach((track, index) => {
      if (track.off || this.done || !this.alive) return;
      switch (track.type) {
        case 'camera':
          this.stepCamera(track, from, to);
          break;
        case 'animation':
          for (const clip of track.clips) {
            const target = () =>
              this.target(track.target) as (GameObject & SequenceAnimated) | undefined;
            if (starts(clip.at)) this.animate(target(), clip.play, track.target, clip.speed);
            if (clip.then && clip.duration && starts(clip.at + clip.duration))
              this.animate(target(), clip.then, track.target);
          }
          break;
        case 'sound':
          track.clips.forEach((clip, i) => {
            const key = `${index}:${i}`;
            if (clip.duration && starts(clip.at + clip.duration)) this.silence(key, clip.fade);
            if (silent || !starts(clip.at)) return;
            this.playSound(key, clip.sound, {
              bus: clip.bus ?? 'sfx',
              volume: clip.volume,
              rate: clip.rate,
              loop: clip.loop,
              fade: clip.fade && clip.fade * 1000,
            });
          });
          break;
        case 'music':
          for (const clip of track.clips) {
            if (!starts(clip.at)) continue;
            if (silent) music = clip;
            else this.playMusic(clip);
          }
          break;
        case 'dialogue':
          this.stepLines(track.clips, String(index), starts, silent);
          break;
        case 'marker':
          if (this.scrubbing) break;
          for (const marker of track.markers)
            if (starts(marker.at) && !this.done && this.alive) this.call(marker.call, marker.data);
          break;
      }
    });
    return music;
  }

  /** Writes the keyed properties at the current time, for the tracks that did not end before `from`. */
  private applyValues(from = -1): void {
    const { time, file, starts } = this.data;
    file.tracks.forEach((track, index) => {
      if (track.off) return;
      for (const [name, keys] of channelsOf(track)) {
        const first = keys[0];
        const last = keys.at(-1);
        // A track lets go of a property at its last key: the game may change it after.
        if (!first || first.at > time + TIME_EPSILON || last!.at <= from + TIME_EPSILON) continue;
        const id = `${index}:${name}`;
        const jump = this.jumps(keys, from, time);
        if (track.type === 'fade') {
          starts[id] ??= 0;
          const color = parseInt((track.color ?? '#000000').slice(1), 16) || 0;
          setFade(this.scene, Number(keysAt(keys, time, starts[id])), color);
          continue;
        }
        if (track.type === 'camera') {
          const { camera } = this.scene;
          if (!(name in CAMERA)) {
            this.warn(`The camera has no "${name}": use x, y, zoom or angle.`);
            continue;
          }
          const [property, factor] = CAMERA[name as keyof typeof CAMERA];
          starts[id] ??= camera[property] / factor;
          if (name === 'x' || name === 'y') camera.unfollow();
          camera[property] = Number(keysAt(keys, time, starts[id])) * factor;
          continue;
        }
        const object = this.target((track as { target: string }).target);
        if (!object) continue;
        starts[id] ??= readProperty(object, name) ?? 0;
        if (!writeProperty(object, name, keysAt(keys, time, starts[id])!, jump))
          this.warn(`${object.objectName} has no property "${name}".`);
      }
    });
  }

  /** The value jumps at this step instead of going there. */
  private jumps(keys: SequenceKey[], from: number, to: number): boolean {
    return keys.some(
      (key, i) =>
        key.at > from + TIME_EPSILON &&
        key.at <= to + TIME_EPSILON &&
        (i === 0 || keys[i - 1]!.ease === 'hold'),
    );
  }

  private stepCamera(track: SequenceCameraTrack, from: number, to: number): void {
    const { camera } = this.scene;
    for (const clip of track.clips ?? []) {
      const end = clip.at + clip.duration;
      const starting = clip.at > from + TIME_EPSILON && clip.at <= to + TIME_EPSILON;
      if (clip.follow) {
        const ending = end > from + TIME_EPSILON && end <= to + TIME_EPSILON;
        const target = starting ? this.target(clip.follow) : undefined;
        if (target) camera.follow(target, clip.lerp === undefined ? {} : { lerp: clip.lerp });
        else if (ending) camera.unfollow();
      }
      if (clip.shake && starting) camera.shake(clip.shake, clip.duration * 1000);
    }
  }

  private animate(
    target: (GameObject & SequenceAnimated) | undefined,
    name: string,
    called: string,
    speed = 1,
  ): void {
    if (!target) return;
    const silent = this.silent.get(target);
    if (silent) silent.play(name, speed);
    else if (typeof target.play === 'function') target.play(name, { restart: true, speed });
    else this.warn(`"${called}" (${target.objectName}) has no animations to play "${name}".`);
  }

  // Dialogue.

  private stepLines(
    clips: SequenceDialogueClip[],
    track: string,
    starts: (at: number) => boolean,
    silent: boolean,
  ): void {
    const { lines, time } = this.data;
    clips.forEach((clip, index) => {
      if (starts(clip.at)) lines[track] = { clip: index, read: silent };
    });
    const line = lines[track];
    if (!line || silent) return;
    const clip = clips[line.clip];
    const shown = this.shown.get(track);
    if (!clip) return void delete lines[track];
    const over = time >= clip.at + clip.duration - 2 * HOLD;
    // The state decides, not the moment: a line comes back after `scene.restore()`.
    if (!line.read && shown?.clip !== line.clip) {
      const handle = this.show(clip);
      if (clip.voice) this.playSound(`voice:${track}`, clip.voice, { bus: 'voice' });
      if (shown) shown.handle?.close();
      this.shown.set(track, { clip: line.clip, handle });
    }
    const current = this.shown.get(track);
    // Without a dialogue window nobody can move on: the line lasts as long as its clip.
    if (current?.handle ? current.handle.read || (over && clip.wait === false) : over)
      line.read = true;
    if (line.read && current) {
      this.silence(`voice:${track}`, 0.05);
      // A line that follows at once takes the place of this one, so the window does not blink.
      const follows = clips.some((c) => c.at > clip.at && c.at >= time && c.at < time + 0.1);
      if (!follows) {
        current.handle?.close();
        this.shown.delete(track);
      }
    }
  }

  private show(clip: SequenceDialogueClip): SequenceLineHandle | undefined {
    const dialogue = this.options.dialogue;
    if (!dialogue) {
      this.warn(
        'This sequence has dialogue, and nothing shows it: pass `dialogue: sequenceDialogue` from "@blacklight/sequencer/ui" to playSequence() or setupSequencer().',
      );
      return undefined;
    }
    const { text, speaker, portrait } = clip;
    return dialogue.show(
      { text, ...(speaker && { speaker }), ...(portrait && { portrait }) },
      this.scene,
    );
  }

  private get options(): SequenceOptions {
    const given = this.run?.options ?? {};
    const scene = this.scene && setups.get(this.scene);
    return {
      ...defaults,
      ...scene,
      ...given,
      objects: { ...defaults.objects, ...scene?.objects, ...given.objects },
      markers: { ...defaults.markers, ...scene?.markers, ...given.markers },
      dialogue: given.dialogue ?? scene?.dialogue ?? defaults.dialogue,
    };
  }

  private call(name: string, data: Record<string, SequenceValue> = {}): void {
    const { markers = {} } = this.options;
    const marker = (markers as Record<string, SequenceMarker | undefined>)[name];
    if (!marker) {
      this.warn(
        `No function for the marker "${name}".${didYouMean(name, Object.keys(markers))} Pass it to playSequence(): { markers: { ${name}: () => … } }.`,
      );
      return;
    }
    marker({
      name,
      data,
      player: this,
      scene: this.scene,
      skipping: this.data.skipping || this.jumping,
    });
  }

  // Sound.

  private get ownFolder(): string[] {
    return [`scenes/${this.scene.name}`];
  }

  /** Sounds of a sequence need no `static assets`: they load when it starts. */
  private loadSounds(): void {
    for (const track of this.data.file.tracks) {
      const keys =
        track.type === 'sound'
          ? track.clips.map((c) => c.sound)
          : track.type === 'music'
            ? track.clips.map((c) => c.music)
            : track.type === 'dialogue'
              ? track.clips.map((c) => c.voice)
              : [];
      for (const key of keys) if (key) void this.load(key).catch(() => {});
    }
  }

  private async load(key: string): Promise<void> {
    const { audio, assets } = this.scene.game;
    await assets.load(audio.resolve(key, this.ownFolder));
  }

  private playSound(
    id: string,
    key: string,
    options: {
      bus: 'sfx' | 'voice' | 'ui';
      volume?: number;
      rate?: number;
      loop?: boolean;
      fade?: number;
    },
  ): void {
    const play = () => this.scene.audio.play(key, options);
    const keep = (handle: SoundHandle | undefined) => handle && this.sounds.set(id, handle);
    try {
      keep(play());
    } catch {
      // Not there yet: it plays late rather than never, unless the sequence ended meanwhile.
      this.load(key)
        .then(() => {
          if (this.alive && !this.done && !this.data.skipping) keep(play());
        })
        .catch((error: unknown) =>
          this.warn(`Sound "${key}": ${error instanceof Error ? error.message : String(error)}`),
        );
    }
  }

  private playMusic(clip: SequenceMusicClip): void {
    const { scene } = this;
    const fade = (clip.fade ?? 0) * 1000;
    if (clip.music === null) return scene.audio.stopMusic({ fade });
    const key = clip.music;
    const play = () => scene.audio.music(key, { fade, volume: clip.volume ?? 1 });
    try {
      play();
    } catch {
      this.load(key)
        .then(() => scene.game.scene === scene && play())
        .catch((error: unknown) =>
          this.warn(`Music "${key}": ${error instanceof Error ? error.message : String(error)}`),
        );
    }
  }

  private silence(id: string, fade = 0): void {
    this.sounds.get(id)?.stop(fade * 1000);
    this.sounds.delete(id);
  }

  /** Stops the sounds and takes the lines away. */
  private quiet(): void {
    for (const id of [...this.sounds.keys()]) this.silence(id, 0.1);
    for (const { handle } of this.shown.values()) handle?.close();
    this.shown.clear();
  }

  // Objects.

  private target(name: string): GameObject | undefined {
    const { targets } = this.data;
    const id = targets[name];
    if (id !== undefined) {
      const known = this.scene.byId(id);
      return known?.alive ? known : undefined;
    }
    const given = (this.options.objects as Record<string, GameObject | undefined>)[name];
    const found = given ?? this.scene.find(name);
    if (!found) {
      this.warn(
        `No object "${name}" in scene "${this.scene.name}". Pass it to playSequence(): { objects: { ${/^[A-Za-z_]\w*$/.test(name) ? name : `'${name}'`}: … } }, or give an object that tag.`,
      );
      return undefined;
    }
    targets[name] = found.id;
    return found;
  }

  /** Finds the objects whose own code stops for the whole sequence. */
  private takeControl(): void {
    for (const track of this.data.file.tracks) {
      if (track.type !== 'object' || track.off || !track.takeControl) continue;
      const object = this.target(track.target);
      if (!object || this.data.held.includes(object.id)) continue;
      object.velocity.set(0, 0);
      this.data.held.push(object.id);
    }
    this.keepControl(0);
  }

  /** Holds them one more step. Their animations go on: the sequence plays those. */
  private keepControl(dt: number): void {
    for (const id of this.data.held) {
      const object = this.scene.byId(id);
      if (!object?.alive) continue;
      if (dt > 0) (object as Partial<{ animator: Animator }>).animator?.step(dt * 1000);
      object.hold(this.scene.game.time.dt * 1500);
    }
  }

  private end(how: SequenceEnd): void {
    if (this.done) return;
    this.over = how;
    const { data, scene } = this;
    this.silent.clear();
    for (const id of data.held) {
      const object = scene.byId(id);
      if (object) object.holding = 0;
    }
    const camera = data.file.tracks.find(
      (t): t is SequenceCameraTrack => t.type === 'camera' && !t.off,
    );
    if (camera) {
      const before = data.followed && scene.byId(data.followed.id);
      if (camera.after !== 'stay' && before) scene.camera.follow(before, data.followed!.options);
      else if (camera.clips?.some((clip) => clip.follow)) scene.camera.unfollow();
    }
    const loops = data.file.tracks.flatMap((track, i) =>
      track.type === 'sound' ? track.clips.map((c, j) => (c.loop ? `${i}:${j}` : '')) : [],
    );
    for (const id of how === 'ended' ? loops.filter(Boolean) : [...this.sounds.keys()])
      this.silence(id, 0.1);
    for (const { handle } of this.shown.values()) handle?.close();
    this.shown.clear();
    const { run } = this;
    run?.options.onEnd?.(how);
    run?.finish(how);
    this.destroy();
  }

  override onDestroy(): void {
    // The scene ended, or went back to before the sequence.
    if (!this.done) this.quiet();
  }

  private warn(message: string): void {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    const { onProblem } = this;
    if (onProblem) onProblem(message);
    else console.warn(`[blacklight] Sequence ${this.data.path ?? ''}: ${message}`);
  }

  /** @internal Receives the problems in place of the console: the editor shows them. */
  declare onProblem: ((message: string) => void) | undefined;

  // Hot reload and snapshots.

  /** A saved `.sequence.json` reaches the sequence on its way. */
  private watch(): void {
    this.disposables.add(
      onSequenceChange((path) => {
        if (path !== this.data.path || this.done) return;
        this.replaceFile(contentOf(path)!);
      }),
    );
  }

  private replaceFile(content: SequenceFile | SequenceInput): void {
    let file: SequenceFile;
    try {
      file = parseSequence(content);
    } catch (error) {
      console.warn(`[blacklight] ${(error as Error).message} The sequence goes on as it was.`);
      return;
    }
    // Indexes of tracks and clips may have moved: what depends on them starts again.
    this.quiet();
    Object.assign(this.data, { file, starts: {}, lines: {} });
    this.length = sequenceDuration(file);
    this.data.time = Math.min(this.data.time, this.length);
  }

  override snapshotState(): Record<string, unknown> {
    // The file goes in by reference: it never changes, and is too large to copy at every rollback.
    const { file, ...rest } = this.data;
    return { ...structuredClone(rest), file };
  }

  override restoreState(state: Record<string, unknown>): void {
    const { file, ...rest } = state as unknown as PlayerState;
    this.data = { ...structuredClone(rest), file };
    this.length = sequenceDuration(file);
    for (const [track, { clip }] of this.shown)
      if (this.data.lines[track]?.clip !== clip) {
        this.shown.get(track)?.handle?.close();
        this.shown.delete(track);
      }
  }

  override onRestore(): void {
    this.run = runs.get(this.scene)?.get(this.id);
    this.loadSounds();
    this.watch();
  }
}

/** Names the setup of a scene gives, for the editor. */
export function setupNames(scene: Scene<never>): {
  objects: Record<string, GameObject>;
  markers: string[];
} {
  const own = setups.get(scene);
  return {
    objects: { ...defaults.objects, ...own?.objects } as Record<string, GameObject>,
    markers: Object.keys({ ...defaults.markers, ...own?.markers }),
  };
}

/** What shows the lines of a scene when {@link playSequence} is not told. */
export function lineSetup(scene: Scene<never>): SequenceDialogue | undefined {
  return setups.get(scene)?.dialogue ?? defaults.dialogue;
}

const CAMERA = {
  x: ['x', 1],
  y: ['y', 1],
  zoom: ['zoom', 1],
  angle: ['rotation', Math.PI / 180],
} as const;

/** Content and path of what was asked to play. */
export function resolveSequence(
  scene: Scene<never>,
  sequence: string | SequenceFile | SequenceInput,
): { file: SequenceFile; path: string | undefined } {
  const path = typeof sequence === 'string' ? findSequence(sequence, scene.name) : pathOf(sequence);
  const content = typeof sequence === 'string' ? contentOf(path!) : sequence;
  return { file: parseSequence(content), path };
}

/**
 * Plays a sequence in a scene: by name, when the game runs with the CLI, or from an imported
 * `.sequence.json`. Await `finished` to go on after it.
 *
 * @example
 * ```ts
 * import { playSequence } from '@blacklight/sequencer';
 *
 * await playSequence(this, 'intro', {
 *   objects: { hero: this.player },
 *   markers: { openGate: () => this.gate.open() },
 *   skipWith: 'back',
 * }).finished;
 * ```
 */
export function playSequence<const N extends SequenceName | SequenceFile | SequenceInput>(
  scene: Scene<never>,
  sequence: N,
  options: SequenceOptions<N> = {},
): SequencePlayer {
  const { file, path } = resolveSequence(scene, sequence as string | SequenceFile);
  const player = scene.spawn(SequencePlayer, {
    layer: scene.defaultLayer,
  });
  player.begin(file, path, options as SequenceOptions);
  return player;
}

/**
 * The sequences playing in a scene, oldest first: to keep the hero still while one plays.
 *
 * @example
 * ```ts
 * import { sequencesOf } from '@blacklight/sequencer';
 *
 * update() {
 *   if (sequencesOf(this).length > 0) return;
 *   this.readControls();
 * }
 * ```
 */
export function sequencesOf(scene: Scene<never>): SequencePlayer[] {
  return scene.objects.filter(
    (o): o is SequencePlayer => o instanceof SequencePlayer && o.alive && !o.done,
  );
}
