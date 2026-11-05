import { describe, expect, it, vi } from 'vitest';
import { AudioManager } from '../src/audio';

/** A browser that only accepts some gestures: `resume` works once `allowed` is set. */
function fakeContext() {
  const state = { allowed: false, context: undefined as { state: string } | undefined };
  class FakeContext {
    state = 'suspended';
    destination = {};
    constructor() {
      state.context = this;
    }
    createGain() {
      return { gain: { value: 1 }, connect() {} };
    }
    async resume() {
      if (state.allowed) this.state = 'running';
    }
  }
  vi.stubGlobal('AudioContext', FakeContext);
  return state;
}

describe('sound unlock', () => {
  it('keeps trying until a gesture is accepted, as Firefox refuses pointerdown', async () => {
    const browser = fakeContext();
    const assets = {} as ConstructorParameters<typeof AudioManager>[0];
    const audio = new AudioManager(assets);
    const target = new EventTarget();
    audio.attach(target);

    target.dispatchEvent(new Event('pointerdown'));
    await Promise.resolve();
    expect(audio.unlocked).toBe(false);

    browser.allowed = true;
    target.dispatchEvent(new Event('click'));
    await Promise.resolve();
    expect(audio.unlocked).toBe(true);
    vi.unstubAllGlobals();
  });
});
