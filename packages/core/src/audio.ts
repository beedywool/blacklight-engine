import { AUDIO_EXTENSIONS, extension, type AssetStore } from './assets';
import type { MusicCue } from './audio-beat';
import { EffectChain, type AudioEffect } from './audio-effects';
import { MusicTrack, layerLevel, type MusicHandle, type MusicOptions } from './audio-music';
import { EventBus } from './events';
import { clamp, type Point } from './math';
import type { AssetKey } from './register';

/**
 * A volume bus. Every sound plays on one of `music`, `sfx`, `voice` or `ui`; `master` scales them
 * all. Players set bus volumes in the options menu (`game.audio.volume('music', 0.5)`).
 */
export type Bus = 'master' | 'music' | 'sfx' | 'voice' | 'ui';
const BUSES: Bus[] = ['master', 'music', 'sfx', 'voice', 'ui'];

/** How a sound plays: bus, volume, pitch, looping, fade-in and position in the scene. */
export interface PlayOptions {
  /** @defaultValue `'sfx'` */
  bus?: Exclude<Bus, 'master'>;
  /** 0–1 (or more to boost). @defaultValue `1` */
  volume?: number;
  /** Playback rate (pitch). @defaultValue `1` */
  rate?: number;
  /** Restart from `loopStart` at the end instead of stopping. @defaultValue `false` (`true` for music) */
  loop?: boolean;
  /** Loop section in seconds (music with an intro). */
  loopStart?: number;
  /** End of the loop section in seconds. @defaultValue the end of the file */
  loopEnd?: number;
  /** Fade-in duration in ms. */
  fade?: number;
  /** Position in the scene: the sound pans and fades with the distance to the listener. */
  at?: Point;
  /** Distance (virtual px) at which a positioned sound is silent. @defaultValue `1200` */
  range?: number;
  /** Lowers the music while this sound plays. @defaultValue the rule of its bus in `audio.ducking` */
  duck?: boolean | DuckOptions;
}

/** How other sounds are lowered under an important one. */
export interface DuckOptions {
  /** Buses to lower. @defaultValue `['music']` */
  buses?: Exclude<Bus, 'master'>[];
  /** What is left of their volume, 0 to 1. @defaultValue `0.35` */
  to?: number;
  /** Time to go down, in ms. @defaultValue `120` */
  attack?: number;
  /** Time to come back, in ms. @defaultValue `600` */
  release?: number;
}

/** An effect asked for by a place; the most important one is heard. */
interface Environment {
  effect: AudioEffect;
  fade: number;
  priority: number;
}

/** A playing sound. */
export interface SoundHandle {
  /** Key or path the sound was played with. */
  readonly key: string;
  /** Resolves when the sound ends or is stopped. */
  readonly ended: Promise<void>;
  /** Stops, optionally fading out over `fade` ms. */
  stop(fade?: number): void;
  /** Changes the volume (0–1), optionally over `fade` ms. */
  setVolume(volume: number, fade?: number): void;
  /** Moves a positioned sound. */
  setPosition(at: Point): void;
}

export interface AudioEvents {
  play: { key: string; bus: Bus };
  music: { key: string | undefined };
}

const VOLUMES_SETTING = 'audio.volumes';

/** Settings store used to persist bus volumes. */
export interface AudioSettings {
  get<T>(key: string): T | undefined;
  set(key: string, value: unknown): void;
}

/**
 * Sound and music through Web Audio, with volume buses (music, sfx, voice, ui) under a master.
 * The audio context unlocks on the first click, tap or key press, as browsers require.
 *
 * @example
 * ```ts
 * this.audio.play('coin');
 * this.audio.music('battle', { fade: 800 });
 * this.audio.volume('music', 0.5);
 * ```
 */
export class AudioManager {
  /** `play` when a sound starts, `music` when the music track changes (`key` undefined: stopped). */
  readonly events = new EventBus<AudioEvents>();
  /** Listener position for positioned sounds; the scene sets it to the camera center. */
  listener: Point = { x: 0, y: 0 };
  /** Sounds played since the game started, newest last (last 50). For tests and the debug overlay. */
  readonly history: string[] = [];
  private context: AudioContext | undefined;
  private buses = new Map<Bus, GainNode>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly volumes: Record<Bus, number>;
  /**
   * Buses whose sounds lower the music by themselves: `audio.ducking.voice = { to: 0.4 }` makes
   * room for every spoken line. Empty at the start.
   */
  readonly ducking: Partial<Record<Exclude<Bus, 'master'>, boolean | DuckOptions>> = {};
  /** @internal Set while a replay looks for a moment: music asked for is not played. */
  silent = false;
  private track: MusicTrack | undefined;
  /** The track a change on the beat leaves, until `at`. */
  private leaving: { track: MusicTrack; at: number } | undefined;
  private lastIntensity = 0;
  /** Between each bus and its effects: what ducking lowers, apart from the player's volumes. */
  private readonly duckGains = new Map<Bus, GainNode>();
  private readonly ducks = new Set<Required<DuckOptions>>();
  private readonly chains = new Map<Bus, EffectChain>();
  private baseEffect: AudioEffect | undefined;
  private readonly environments: Environment[] = [];
  private readonly positioned = new Set<{
    at: Point;
    range: number;
    panner: StereoPannerNode;
    gain: GainNode;
  }>();

  constructor(
    private readonly assets: AssetStore,
    private readonly settings?: AudioSettings,
  ) {
    this.volumes = {
      master: 1,
      music: 0.8,
      sfx: 1,
      voice: 1,
      ui: 0.8,
      ...settings?.get<Record<Bus, number>>(VOLUMES_SETTING),
    };
    assets.decodeAudio = (path, url) => this.decode(path, url);
  }

  /** The Web Audio context, created on first use. */
  get ctx(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext();
      const master = this.context.createGain();
      master.connect(this.context.destination);
      this.buses.set('master', master);
      for (const bus of BUSES.slice(1)) {
        const gain = this.context.createGain();
        const duck = this.context.createGain();
        gain.connect(duck);
        duck.connect(master);
        this.buses.set(bus, gain);
        this.duckGains.set(bus, duck);
      }
      for (const bus of BUSES) this.buses.get(bus)!.gain.value = this.volumes[bus];
    }
    return this.context;
  }

  /**
   * Resumes the context on a user gesture. Browsers disagree on which gestures count (Firefox refuses
   * `pointerdown` and accepts `click` or `pointerup`), so it keeps trying until the context runs.
   */
  attach(target: EventTarget = window): void {
    const gestures = [
      'pointerdown',
      'pointerup',
      'mousedown',
      'mouseup',
      'click',
      'keydown',
      'keyup',
      'touchstart',
      'touchend',
    ];
    const stop = () => {
      for (const name of gestures) target.removeEventListener(name, unlock, true);
    };
    const unlock = () => {
      const context = this.ctx;
      if (context.state === 'running') return stop();
      void context
        .resume()
        .then(() => {
          if (context.state === 'running') stop();
        })
        .catch(() => {});
    };
    for (const name of gestures) target.addEventListener(name, unlock, true);
  }

  /** `true` once the browser allows sound. */
  get unlocked(): boolean {
    return this.context?.state === 'running';
  }

  /**
   * @internal The sound of the game as a media stream, to film it. It goes on playing for the
   * player; call `stop` when the stream is no longer needed.
   */
  capture(): { stream: MediaStream; stop(): void } {
    const output = this.ctx.createMediaStreamDestination();
    const master = this.buses.get('master')!;
    master.connect(output);
    return { stream: output.stream, stop: () => master.disconnect(output) };
  }

  /**
   * Suspends or resumes all sound (window hidden), or with `{ ui: true }` only the game buses:
   * music, sfx and voice fade out while the `ui` bus keeps playing (pause menus).
   */
  setPaused(paused: boolean, options: { ui?: boolean } = {}): void {
    if (!this.context) return;
    if (!options.ui) {
      void (paused ? this.context.suspend() : this.context.resume());
      return;
    }
    const now = this.context.currentTime;
    for (const bus of ['music', 'sfx', 'voice'] as const) {
      const gain = this.buses.get(bus)!.gain;
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(paused ? 0 : this.volumes[bus], now, 0.05);
    }
  }

  /** Gets or sets a bus volume (0–1); saved with the settings. */
  volume(bus: Bus, value?: number): number {
    if (value !== undefined) {
      this.volumes[bus] = clamp(value, 0, 2);
      const gain = this.buses.get(bus);
      if (gain && this.context)
        gain.gain.setTargetAtTime(this.volumes[bus], this.context.currentTime, 0.015);
      this.settings?.set(VOLUMES_SETTING, this.volumes);
    }
    return this.volumes[bus];
  }

  /**
   * Decodes one file. A format the browser cannot decode (Ogg on old iOS) is skipped with a
   * warning: another format of the same sound plays instead.
   */
  private async decode(path: string, url: string): Promise<void> {
    try {
      const data = await (await fetch(url)).arrayBuffer();
      this.buffers.set(path, await this.ctx.decodeAudioData(data));
    } catch (error) {
      console.warn(
        `[blacklight] Cannot decode ${path} in this browser; other formats of it are used.`,
        error,
      );
    }
  }

  /** Picks the file this browser plays best among the formats of one sound. */
  private pick(paths: string[]): string {
    if (paths.length === 1) return paths[0]!;
    const probe = typeof document === 'undefined' ? undefined : document.createElement('audio');
    const types: Record<string, string> = {
      ogg: 'audio/ogg; codecs="vorbis"',
      opus: 'audio/ogg; codecs="opus"',
      m4a: 'audio/mp4; codecs="mp4a.40.2"',
      aac: 'audio/aac',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      webm: 'audio/webm',
      flac: 'audio/flac',
    };
    const ranked = [...paths].sort(
      (a, b) => AUDIO_EXTENSIONS.indexOf(extension(a)) - AUDIO_EXTENSIONS.indexOf(extension(b)),
    );
    return ranked.find((p) => probe?.canPlayType?.(types[extension(p)] ?? '')) ?? ranked[0]!;
  }

  /** Project paths of a sound key, for preloading. */
  resolve(key: AssetKey, preferDirs: string[] = []): string[] {
    return this.assets.find(key, { preferDirs, extensions: AUDIO_EXTENSIONS });
  }

  /** The decoded file of a key, in the format this browser plays best. */
  private loaded(key: AssetKey, preferDirs: string[]): AudioBuffer {
    const paths = this.resolve(key, preferDirs);
    const decoded = paths.filter((p) => this.buffers.has(p));
    const path = this.pick(decoded.length > 0 ? decoded : paths);
    const buffer = this.buffers.get(path);
    if (!buffer)
      throw new Error(
        `Sound "${key}" (${path}) is not loaded. Add it to the scene's \`static assets\`.`,
      );
    return buffer;
  }

  /**
   * Plays a sound by key (file name) or path. The file must be loaded (scene `static assets`, or
   * any file under the scene's own `assets/` folder, which the scene preloads).
   */
  play(key: AssetKey, options: PlayOptions = {}, preferDirs: string[] = []): SoundHandle {
    const buffer = this.loaded(key, preferDirs);
    const bus = options.bus ?? 'sfx';
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = options.rate ?? 1;
    source.loop = options.loop ?? false;
    if (options.loopStart !== undefined) source.loopStart = options.loopStart;
    if (options.loopEnd !== undefined) source.loopEnd = options.loopEnd;
    const gain = ctx.createGain();
    const volume = options.volume ?? 1;
    let tail: AudioNode = gain;
    source.connect(gain);
    let entry: { at: Point; range: number; panner: StereoPannerNode; gain: GainNode } | undefined;
    if (options.at) {
      const panner = ctx.createStereoPanner();
      const distanceGain = ctx.createGain();
      gain.connect(distanceGain).connect(panner);
      tail = panner;
      entry = { at: { ...options.at }, range: options.range ?? 1200, panner, gain: distanceGain };
      this.positioned.add(entry);
      this.applyPosition(entry);
    }
    tail.connect(this.buses.get(bus)!);
    const now = ctx.currentTime;
    if (options.fade) {
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(volume, now + options.fade / 1000);
    } else {
      gain.gain.value = volume;
    }
    source.start();
    let finish: () => void = () => {};
    const ended = new Promise<void>((resolve) => (finish = resolve));
    source.onended = () => {
      if (entry) this.positioned.delete(entry);
      gain.disconnect();
      finish();
    };
    const duck = options.duck ?? this.ducking[bus];
    if (duck) void ended.then(this.duck(duck === true ? {} : duck));
    const name = typeof key === 'string' ? key : String(key);
    this.history.push(name);
    if (this.history.length > 50) this.history.shift();
    this.events.emit('play', { key: name, bus });
    return {
      key: name,
      ended,
      stop: (fade = 0) => {
        const t = ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setValueAtTime(gain.gain.value, t);
        gain.gain.linearRampToValueAtTime(0, t + fade / 1000);
        source.stop(t + fade / 1000 + 0.01);
      },
      setVolume: (value, fade = 0) => {
        const t = ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setValueAtTime(gain.gain.value, t);
        gain.gain.linearRampToValueAtTime(value, t + Math.max(fade, 10) / 1000);
      },
      setPosition: (at) => {
        if (!entry) return;
        entry.at = { ...at };
        this.applyPosition(entry);
      },
    };
  }

  /**
   * Plays music on the music bus, looping. The previous track fades out while this one fades in
   * (`fade` ms), at once or on the beat (`on`). Playing the track already playing does nothing,
   * apart from an `intensity` given with it.
   *
   * @example
   * ```ts
   * this.audio.music('forest', { bpm: 96, layers: ['forest-drums', 'forest-brass'] });
   * this.audio.intensity(0.5); // the drums are in
   * this.audio.music('boss', { on: 'bar', bpm: 140 });
   * ```
   */
  music(key: AssetKey, options: MusicOptions = {}, preferDirs: string[] = []): MusicHandle {
    if (this.silent) return SILENT_MUSIC;
    const name = String(key);
    if (this.track?.key === name) {
      if (options.intensity !== undefined) this.intensity(options.intensity);
      return this.track;
    }
    const { layers = [], fade = 0 } = options;
    const parts = [
      { buffer: this.loaded(key, preferDirs), level: () => 1 },
      ...layers.map((entry, i) => {
        const layer = typeof entry === 'object' ? entry : { key: entry };
        return {
          buffer: this.loaded(layer.key, preferDirs),
          level: layerLevel(layer, i, layers.length),
        };
      }),
    ];
    const { duration } = parts[0]!.buffer;
    for (const [i, { buffer }] of parts.entries())
      if (Math.abs(buffer.duration - duration) > 0.05 && options.loopEnd === undefined)
        console.warn(
          `[blacklight] Layer ${i} of the music "${name}" lasts ${buffer.duration.toFixed(2)} s and the track ${duration.toFixed(2)} s: they would not repeat together. Export them with the same length, or set \`loopEnd\`.`,
        );
    if (options.intensity !== undefined) this.lastIntensity = clamp(options.intensity, 0, 1);
    const from = this.takeBack();
    // Coming back to the track a change on the beat had not left yet.
    if (from?.key === name) {
      this.track = from;
      from.setIntensity(this.lastIntensity);
    } else {
      const at = from ? this.cueOf(from, options.on) : this.ctx.currentTime;
      const offset = from && options.sync ? from.positionAt(at) % duration : 0;
      this.leave(from, at, fade);
      const output = this.buses.get('music')!;
      const { ctx, lastIntensity } = this;
      this.track = new MusicTrack(ctx, name, parts, options, output, at, offset, lastIntensity);
      this.history.push(name);
      if (this.history.length > 50) this.history.shift();
      this.events.emit('play', { key: name, bus: 'music' });
    }
    this.events.emit('music', { key: name });
    return this.track;
  }

  /** Stops the music, fading out over `fade` ms, at once or on the beat (`on`). */
  stopMusic(options: { fade?: number; on?: MusicCue } = {}): void {
    if (this.silent) return;
    const from = this.takeBack();
    if (from) this.leave(from, this.cueOf(from, options.on), options.fade ?? 0);
    this.track = undefined;
    this.events.emit('music', { key: undefined });
  }

  /**
   * Intensity of the music, 0 to 1, followed by its layers; with a value, changes it over `fade` ms
   * (1000 by default). It is kept from one track to the next.
   *
   * @example
   * ```ts
   * const close = this.findAll('Enemy').filter((e) => e.distanceTo(this.player) < 400).length;
   * this.audio.intensity(Math.min(1, close / 4));
   * ```
   */
  intensity(value?: number, fade?: number): number {
    if (value !== undefined && !this.silent) {
      const next = clamp(value, 0, 1);
      // Called at each step by games: the fade under way goes on when nothing changed.
      if (next !== this.lastIntensity) {
        this.lastIntensity = next;
        this.track?.setIntensity(next, fade);
      }
    }
    return this.lastIntensity;
  }

  /** Key of the music playing, or about to on the next beat. */
  get currentMusic(): string | undefined {
    return this.track?.key;
  }

  /** The track that is heard now, after cancelling a change still waiting for its beat. */
  private takeBack(): MusicTrack | undefined {
    const { leaving } = this;
    this.leaving = undefined;
    if (!leaving || leaving.at <= this.ctx.currentTime) return this.track;
    this.track?.stop();
    leaving.track.keepPlaying();
    return leaving.track;
  }

  private cueOf(track: MusicTrack, on: MusicCue = 'now'): number {
    if ((on === 'beat' || on === 'bar') && !track.timing.bpm)
      console.warn(
        `[blacklight] The music "${track.key}" has no tempo, so the change cannot wait for its ${on}. Give it when the track starts: \`audio.music('${track.key}', { bpm: 120 })\`.`,
      );
    return track.cue(on);
  }

  private leave(track: MusicTrack | undefined, at: number, fade: number): void {
    if (!track) return;
    track.stopAt(at, fade);
    if (at > this.ctx.currentTime) this.leaving = { track, at };
  }

  /**
   * Lowers the music (or other buses) until the returned function is called: a menu, a conversation
   * without voices. Sounds do it themselves with `play(key, { duck: true })` or `audio.ducking`.
   *
   * @example
   * ```ts
   * const restore = this.game.audio.duck({ to: 0.2 });
   * await talk();
   * restore();
   * ```
   */
  duck(options: DuckOptions = {}): () => void {
    const duck = { buses: ['music' as const], to: 0.35, attack: 120, release: 600, ...options };
    this.ducks.add(duck);
    this.applyDucks(duck.buses, duck.attack);
    return () => {
      if (this.ducks.delete(duck)) this.applyDucks(duck.buses, duck.release);
    };
  }

  private applyDucks(buses: Bus[], time: number): void {
    const { currentTime } = this.ctx;
    for (const bus of buses) {
      const levels = [...this.ducks].filter((d) => (d.buses as Bus[]).includes(bus));
      // The lowest wins: two lines at once do not lower the music twice.
      const level = Math.min(1, ...levels.map((d) => clamp(d.to, 0, 1)));
      const gain = this.duckGains.get(bus)?.gain;
      gain?.cancelScheduledValues(currentTime);
      gain?.setTargetAtTime(level, currentTime, Math.max(time, 15) / 3000);
    }
  }

  /**
   * Gives every sound an echo or a filter, over `fade` ms; `undefined` goes back to the plain sound.
   * For a part of a map, spawn an `AudioZone`, which has priority over this one.
   *
   * @example
   * ```ts
   * this.game.audio.effect({ lowpass: 600, buses: ['sfx', 'music'] }); // the player is stunned
   * ```
   */
  effect(effect: AudioEffect | undefined, fade = 400): void {
    this.baseEffect = effect;
    this.applyEffects(fade);
  }

  /** @internal An effect of a place, above `effect()`; the result takes it away. */
  enter(effect: AudioEffect, fade: number, priority: number): () => void {
    const place: Environment = { effect, fade, priority };
    this.environments.push(place);
    this.applyEffects(fade);
    return () => {
      const index = this.environments.indexOf(place);
      if (index < 0) return;
      this.environments.splice(index, 1);
      this.applyEffects(fade);
    };
  }

  private applyEffects(fade: number): void {
    let place: Environment | undefined;
    // The last one entered among those with the highest priority.
    for (const other of this.environments)
      if (!place || other.priority >= place.priority) place = other;
    const effect = place?.effect ?? this.baseEffect;
    for (const bus of ['music', 'sfx', 'voice', 'ui'] as const) {
      const mine = effect && (effect.buses ?? ['sfx', 'voice']).includes(bus) ? effect : undefined;
      let chain = this.chains.get(bus);
      if (!chain) {
        if (!mine) continue;
        const { ctx } = this;
        chain = new EffectChain(ctx, this.duckGains.get(bus)!, this.buses.get('master')!);
        this.chains.set(bus, chain);
      }
      chain.apply(mine, fade);
    }
  }

  /** @internal Updates positioned sounds after the listener moved. */
  updateListener(listener: Point): void {
    this.listener = { ...listener };
    for (const entry of this.positioned) this.applyPosition(entry);
  }

  private applyPosition(entry: {
    at: Point;
    range: number;
    panner: StereoPannerNode;
    gain: GainNode;
  }): void {
    const dx = entry.at.x - this.listener.x;
    const dy = entry.at.y - this.listener.y;
    entry.panner.pan.value = clamp(dx / (entry.range / 2), -1, 1);
    entry.gain.gain.value = clamp(1 - Math.hypot(dx, dy) / entry.range, 0, 1);
  }
}

/** What `music` gives while a replay looks for a moment. */
const SILENT_MUSIC: MusicHandle = {
  key: '',
  ended: Promise.resolve(),
  intensity: 0,
  stop() {},
  setVolume() {},
  setPosition() {},
  setIntensity() {},
};
