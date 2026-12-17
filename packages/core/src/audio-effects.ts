import { clamp } from './math';

/**
 * How a place sounds: echo, muffled, distant. Used by `AudioManager.effect` and by `AudioZone`.
 *
 * @example
 * ```ts
 * const cave: AudioEffect = { reverb: 0.5, room: 2.5 };
 * const underWater: AudioEffect = { lowpass: 600, buses: ['sfx', 'voice', 'music'] };
 * ```
 */
export interface AudioEffect {
  /** Share of echo added to the sound, 0 to 1. @defaultValue `0` */
  reverb?: number;
  /** How long the echo lasts, in seconds, 0.1 to 8: a closet 0.3, a cave 3. @defaultValue `1.5` */
  room?: number;
  /** Frequencies above this many hertz are removed: 600 sounds under water, 1500 behind a wall. */
  lowpass?: number;
  /** Frequencies below this many hertz are removed: 500 sounds like an old radio. */
  highpass?: number;
  /** Buses that sound this way. @defaultValue `['sfx', 'voice']` */
  buses?: ('music' | 'sfx' | 'voice' | 'ui')[];
}

const OPEN_HIGH = 22_000;
const OPEN_LOW = 10;
/** Time constant that brings `setTargetAtTime` within 5 % after `ms`. */
const ease = (ms: number) => Math.max(ms, 15) / 3000;

const impulses = new WeakMap<BaseAudioContext, Map<number, AudioBuffer>>();

/** The echo of an empty room: noise that dies away. The same on every start. */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  let known = impulses.get(ctx);
  if (!known) impulses.set(ctx, (known = new Map()));
  const kept = known.get(seconds);
  if (kept) return kept;
  const length = Math.max(1, Math.round(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  // Not the game's generator: sound must never change the numbers the game draws.
  let seed = 0x2545f491;
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      data[i] = (seed / 0x80000000) * (1 - i / length) ** 3;
    }
  }
  known.set(seconds, buffer);
  return buffer;
}

/** The filters and the echo of one bus, put between the bus and the master volume. */
export class EffectChain {
  private readonly high: BiquadFilterNode;
  private readonly low: BiquadFilterNode;
  private echo: { room: number; send: GainNode; convolver: ConvolverNode } | undefined;

  constructor(
    private readonly ctx: AudioContext,
    input: AudioNode,
    private readonly output: AudioNode,
  ) {
    this.high = ctx.createBiquadFilter();
    this.high.type = 'highpass';
    this.high.frequency.value = OPEN_LOW;
    this.low = ctx.createBiquadFilter();
    this.low.type = 'lowpass';
    this.low.frequency.value = this.highest;
    input.disconnect(output);
    input.connect(this.high);
    this.high.connect(this.low);
    this.low.connect(output);
  }

  private get highest(): number {
    return Math.min(OPEN_HIGH, this.ctx.sampleRate / 2);
  }

  /** Goes to `effect` over `fade` ms; `undefined` is the plain sound. */
  apply(effect: AudioEffect | undefined, fade: number): void {
    const now = this.ctx.currentTime;
    const time = ease(fade);
    const to = (param: AudioParam, value: number) => {
      param.cancelScheduledValues(now);
      param.setTargetAtTime(value, now, time);
    };
    to(this.low.frequency, clamp(effect?.lowpass ?? this.highest, 20, this.highest));
    to(this.high.frequency, clamp(effect?.highpass ?? OPEN_LOW, OPEN_LOW, this.highest));
    const amount = clamp(effect?.reverb ?? 0, 0, 1);
    const room = Math.round(clamp(effect?.room ?? 1.5, 0.1, 8) * 10) / 10;
    if (this.echo && (amount === 0 || this.echo.room !== room)) {
      const { send, convolver, room: lasts } = this.echo;
      this.echo = undefined;
      to(send.gain, 0);
      // The echo already in the air dies away before its nodes go.
      setTimeout(
        () => {
          this.low.disconnect(send);
          convolver.disconnect();
        },
        fade * 2 + lasts * 1000,
      );
    }
    if (amount === 0) return;
    if (!this.echo) {
      const send = this.ctx.createGain();
      send.gain.value = 0;
      const convolver = this.ctx.createConvolver();
      convolver.buffer = impulse(this.ctx, room);
      this.low.connect(send);
      send.connect(convolver);
      convolver.connect(this.output);
      this.echo = { room, send, convolver };
    }
    to(this.echo.send.gain, amount);
  }
}
