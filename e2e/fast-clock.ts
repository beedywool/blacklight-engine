import { test as base, type BrowserContext } from '@playwright/test';
import { GPU_ARGS } from './gpu';

/**
 * How many times faster than the clock a story is played. Software rendering cannot draw enough
 * frames for more than a little.
 */
export const SPEED = GPU_ARGS.length > 0 ? 6 : 2;

/** A wait of `ms` of the game's time, in real milliseconds. */
export const gameMs = (ms: number): number => ms / SPEED;

/**
 * Makes time go `SPEED` times faster in the pages of a context: the clocks, the frames' times, the
 * timers, and the animations of the interface. The game makes the same steps, one after the other;
 * only the waiting between them is shorter.
 */
async function speedUp(context: BrowserContext): Promise<void> {
  await context.addInitScript((speed) => {
    const now = performance.now.bind(performance);
    const date = Date.now.bind(Date);
    const started = date();
    performance.now = () => now() * speed;
    Date.now = () => started + (date() - started) * speed;
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => frame((time) => callback(time * speed));
    for (const name of ['setTimeout', 'setInterval'] as const) {
      const real = window[name].bind(window) as (
        handler: TimerHandler,
        ms?: number,
        ...rest: unknown[]
      ) => number;
      window[name] = ((handler: TimerHandler, ms = 0, ...rest: unknown[]) =>
        real(handler, ms / speed, ...rest)) as never;
    }
  }, SPEED);
  context.on('page', (page) => {
    void (async () => {
      const devtools = await context.newCDPSession(page);
      await devtools.send('Animation.enable');
      await devtools.send('Animation.setPlaybackRate', { playbackRate: SPEED });
    })().catch(() => undefined); // Closed before it began.
  });
}

/**
 * `test` for specs that play for long: their games run {@link SPEED} times faster. Frames come as
 * fast as they are drawn instead of 60 times a second, so a game still makes about one step in
 * each. What measures time or plays sound keeps Playwright's own `test`.
 */
export const test = base.extend({
  launchOptions: [
    { args: [...GPU_ARGS, '--disable-frame-rate-limit', '--disable-gpu-vsync'] },
    { scope: 'worker' },
  ],
  context: async ({ context }, use) => {
    await speedUp(context);
    await use(context);
  },
});
