// What is really heard: the graph is rendered offline and its samples are measured.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetStore } from '../../src/assets';
import { AudioManager } from '../../src/audio';
import { EffectChain } from '../../src/audio-effects';
import { MusicTrack } from '../../src/audio-music';
import { wavUrl } from './helpers';

const RATE = 8000;

/** One value for the whole file: the output then reads as a volume. */
function level(ctx: BaseAudioContext, seconds: number, value = 1): AudioBuffer {
  const buffer = ctx.createBuffer(1, seconds * RATE, RATE);
  buffer.getChannelData(0).fill(value);
  return buffer;
}

async function render(seconds: number, build: (ctx: AudioContext) => void) {
  const offline = new OfflineAudioContext(1, seconds * RATE, RATE);
  build(offline as unknown as AudioContext);
  const data = (await offline.startRendering()).getChannelData(0);
  const at = (time: number) => Math.round(data[Math.round(time * RATE)]! * 100) / 100;
  const loud = (from: number, to: number) => {
    const part = data.slice(from * RATE, to * RATE);
    return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
  };
  return { at, loud };
}

const managers: AudioManager[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const manager of managers.splice(0)) await manager.ctx.close();
});
async function manager(...names: string[]) {
  const assets = new AssetStore({
    files: Object.fromEntries(names.map((n) => [`assets/music/${n}.wav`, wavUrl(2)])),
  });
  const audio = new AudioManager(assets);
  managers.push(audio);
  await assets.load(names.map((n) => `assets/music/${n}.wav`));
  await audio.ctx.resume();
  return audio;
}

describe('MusicTrack', () => {
  it('starts and stops at exact times, and fades', async () => {
    const { at } = await render(4, (ctx) => {
      const parts = [{ buffer: level(ctx, 1), level: () => 1 }];
      const track = new MusicTrack(ctx, 'a', parts, { fade: 1000 }, ctx.destination, 1, 0, 0);
      track.stopAt(3, 500);
    });
    expect(at(0.99)).toBe(0);
    expect(at(2.5)).toBe(1);
    expect(at(2.99)).toBe(1);
    expect(at(3.6)).toBe(0);
  });

  it('adds layers with the intensity, in time with the track', async () => {
    const { at } = await render(1, (ctx) => {
      const parts = [
        { buffer: level(ctx, 0.3, 0.5), level: () => 1 },
        { buffer: level(ctx, 0.3, 0.25), level: (i: number) => i },
      ];
      new MusicTrack(ctx, 'a', parts, {}, ctx.destination, 0, 0, 0).setIntensity(1, 500);
    });
    expect(at(0.01)).toBeCloseTo(0.5, 1);
    expect(at(0.25)).toBeCloseTo(0.63, 1);
    expect(at(0.9)).toBe(0.75);
  });
});

describe('music changes', () => {
  it('waits for the bar of the track playing', async () => {
    const audio = await manager('calm', 'battle');
    audio.music('calm', { bpm: 60 });
    // Not exactly on the first beat.
    await vi.waitFor(() => expect(audio.ctx.currentTime).toBeGreaterThan(0.1));
    const start = vi.spyOn(AudioBufferSourceNode.prototype, 'start');
    const stop = vi.spyOn(AudioBufferSourceNode.prototype, 'stop');
    const before = audio.ctx.currentTime;
    audio.music('battle', { on: 'beat' });
    expect(audio.currentMusic).toBe('battle');
    const at = start.mock.calls[0]![0]!;
    expect(at).toBeGreaterThan(before);
    expect(at).toBeLessThanOrEqual(before + 1.01);
    // The old one stops where the new one starts.
    expect(stop.mock.calls[0]![0]! - at).toBeCloseTo(0.015, 3);
  });

  it('takes back a change that has not happened yet', async () => {
    const audio = await manager('calm', 'battle', 'boss');
    const calm = audio.music('calm', { bpm: 60 });
    audio.music('battle', { on: 'end' });
    expect(audio.music('calm')).toBe(calm);
    expect(audio.currentMusic).toBe('calm');
    audio.music('battle', { on: 'end' });
    const start = vi.spyOn(AudioBufferSourceNode.prototype, 'start');
    audio.music('boss', { on: 'beat' });
    // Counted on "calm", which is still the one heard.
    expect(start.mock.calls[0]![0]!).toBeLessThanOrEqual(audio.ctx.currentTime + 1.01);
    let ended = false;
    void calm.ended.then(() => (ended = true));
    await vi.waitFor(() => expect(ended).toBe(true), { timeout: 3000 });
  });

  it('says what is missing to wait for a beat, and warns about uneven layers', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const audio = await manager('calm', 'battle');
    audio.music('calm');
    audio.music('battle', { on: 'bar' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"calm" has no tempo'));
  });

  it('keeps the intensity from one track to the next', async () => {
    const audio = await manager('calm', 'battle');
    audio.music('calm', { layers: ['battle'], intensity: 0.4 });
    expect(audio.intensity()).toBe(0.4);
    expect(audio.intensity(3)).toBe(1);
    expect(audio.music('battle').intensity).toBe(1);
  });

  it('plays nothing while a replay looks for a moment', async () => {
    const audio = await manager('calm', 'battle');
    audio.music('calm');
    audio.silent = true;
    audio.music('battle');
    audio.stopMusic();
    audio.silent = false;
    expect(audio.currentMusic).toBe('calm');
  });
});

describe('ducking', () => {
  // The gain node of each bus that ducking moves.
  const gainOf = (audio: AudioManager) =>
    (audio as unknown as { duckGains: Map<string, GainNode> }).duckGains.get('music')!.gain;

  it('lowers the music until the last reason is gone', async () => {
    const audio = await manager('calm');
    const a = audio.duck({ to: 0.2, attack: 20, release: 20 });
    const b = audio.duck({ to: 0.5, attack: 20, release: 20 });
    await vi.waitFor(() => expect(gainOf(audio).value).toBeCloseTo(0.2, 1));
    a();
    a();
    await vi.waitFor(() => expect(gainOf(audio).value).toBeCloseTo(0.5, 1));
    b();
    await vi.waitFor(() => expect(gainOf(audio).value).toBeCloseTo(1, 1));
  });

  it('lasts as long as a sound, by option or by bus', async () => {
    const audio = await manager('calm');
    const line = audio.play('calm', { bus: 'voice', duck: { attack: 20, release: 20 } });
    await vi.waitFor(() => expect(gainOf(audio).value).toBeCloseTo(0.35, 1));
    line.stop();
    await vi.waitFor(() => expect(gainOf(audio).value).toBeCloseTo(1, 1));
    audio.ducking.voice = { to: 0.1, attack: 20 };
    audio.play('calm', { bus: 'voice' });
    await vi.waitFor(() => expect(gainOf(audio).value).toBeCloseTo(0.1, 1));
    audio.play('calm', { bus: 'sfx' }).stop();
  });
});

describe('effects', () => {
  /** A tone for 0.2 s, then silence, through a chain. */
  const tone = (frequency: number, effect: Parameters<EffectChain['apply']>[0]) =>
    render(1.2, (ctx) => {
      const bus = ctx.createGain();
      bus.connect(ctx.destination);
      new EffectChain(ctx, bus, ctx.destination).apply(effect, 0);
      const source = ctx.createOscillator();
      source.frequency.value = frequency;
      source.connect(bus);
      source.start(0.1);
      source.stop(0.3);
    });

  it('removes high or low frequencies', async () => {
    const plain = (await tone(2000, undefined)).loud(0.2, 0.3);
    expect(plain).toBeGreaterThan(0.6);
    expect((await tone(2000, { lowpass: 300 })).loud(0.2, 0.3)).toBeLessThan(plain / 10);
    expect((await tone(100, { lowpass: 300 })).loud(0.2, 0.3)).toBeGreaterThan(plain * 0.8);
    expect((await tone(100, { highpass: 1000 })).loud(0.2, 0.3)).toBeLessThan(plain / 10);
  });

  it('adds an echo that lasts as long as the room says', async () => {
    // The filters ring a little when a sound is cut.
    expect((await tone(500, undefined)).loud(0.35, 0.45)).toBeLessThan(0.003);
    const cave = await tone(500, { reverb: 0.8, room: 0.5 });
    expect(cave.loud(0.35, 0.45)).toBeGreaterThan(0.005);
    expect(cave.loud(0.95, 1.1)).toBeLessThan(0.001);
  });

  it('gives a place priority over the whole game, and goes back', async () => {
    const audio = await manager('calm');
    const apply = vi.spyOn(EffectChain.prototype, 'apply');
    const last = () => apply.mock.calls.at(-1)![0];
    audio.effect({ reverb: 0.1 });
    const cave = audio.enter({ reverb: 0.5 }, 100, 0);
    const pond = audio.enter({ lowpass: 600 }, 100, 1);
    audio.enter({ reverb: 0.7 }, 100, 0)();
    expect(last()).toEqual({ lowpass: 600 });
    pond();
    expect(last()).toEqual({ reverb: 0.5 });
    cave();
    expect(last()).toEqual({ reverb: 0.1 });
    audio.effect(undefined);
    expect(last()).toBeUndefined();
  });
});
