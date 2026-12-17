// OPT-01: stress tests next to the 300-sprite benchmark, where the cost of the engine's own loops
// shows. Part of `pnpm bench`; same method as bench.spec.ts (release build, cross-origin isolated
// pages, times divided by a calibration loop, best of several runs, baseline per runner).
//
// - stress-objects: 2,000 moving, animated, colliding objects in a level of 16 screens, with
//   searches by class, tag and id.
// - stress-map: a tile map of 512 × 512 (262,144 tiles) under a moving camera.
// - stress-match: the rollback match of the NET gate with 8 players, in Node: 150 ms of latency,
//   20 ms of jitter, 2 % loss. No page, no drawing.
//
// `stepRelative` (a step and its drawing) and `heapMb` are compared with the baseline. The
// absolute limits below hold on any machine: they are sizes, not times.
import { resolve } from 'node:path';
import { chromium, expect, test, type Browser, type TestInfo } from '@playwright/test';
import { formatComparison, median, summarize } from '../scripts/bench.mjs';
import { CHROMIUM_ARGS, RUNS, recordRuns, rendererScript } from './bench-shared';
import { runGate } from './fixtures/net/scenes/lobby/gate';
import { run, serve } from './server';

const fixture = resolve(import.meta.dirname, 'fixtures/bench-stress');
const port = 5447;
/** The software renderer of a CI runner needs minutes for what takes seconds with a GPU. */
const RUN_MS = 180_000;
/** Textures of the map test at 1920×1080: the chunks around the camera's way, not all 1,024. */
const MAP_TEXTURES_MB = 200;

type Run = Record<string, number>;

let browser: Browser | undefined;
let stop: (() => void) | undefined;
let gpu = 'unknown';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(300_000);
  run('pnpm', ['build'], fixture);
  stop = await serve(fixture, 'preview', port);
  browser = await chromium.launch({
    args: CHROMIUM_ARGS,
    executablePath: process.env.BLACKLIGHT_BENCH_CHROMIUM,
  });
});

test.afterAll(async () => {
  await browser?.close();
  stop?.();
});

async function measure(scene: string): Promise<Run> {
  const context = await browser!.newContext({
    viewport: { width: 1920, height: 1080 },
    serviceWorkers: 'block',
  });
  try {
    await context.route('**/*', async (route) => {
      const response = await route.fetch({ maxRetries: 2 });
      await route.fulfill({
        response,
        headers: {
          ...response.headers(),
          'cross-origin-opener-policy': 'same-origin',
          'cross-origin-embedder-policy': 'require-corp',
        },
      });
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://localhost:${port}/?scene=${scene}`);
    await page.waitForFunction(() => 'blacklightStress' in window, null, { timeout: RUN_MS });
    const result = await page.evaluate(
      () => (window as unknown as { blacklightStress: Run }).blacklightStress,
    );
    if (gpu === 'unknown') gpu = await page.locator('#game canvas').evaluate(rendererScript);
    expect(errors).toEqual([]);
    return {
      ...result,
      stepRelative: (result.stepMs! + result.drawMs!) / result.calibrationMs!,
    };
  } finally {
    await context.close();
  }
}

async function repeat(count: number, one: () => Promise<Run>): Promise<Run[]> {
  const runs: Run[] = [];
  for (let i = 0; i < count; i++) runs.push(await one());
  return runs;
}

/** Runs, records and compares one stress test; returns every run. */
async function stress(
  profile: string,
  one: () => Promise<Run>,
  testInfo: TestInfo,
): Promise<Run[]> {
  testInfo.setTimeout(60_000 + 2 * RUNS * RUN_MS);
  const first = await repeat(RUNS, one);
  const { rows, runs } = await recordRuns({
    profile,
    gpu,
    runs: first,
    more: () => repeat(RUNS, one),
    testInfo,
  });
  console.log(`[bench] ${profile} (medians)`, summarize(runs));
  expect(
    rows.filter((row) => row.regressed).map((row) => row.metric),
    formatComparison(rows),
  ).toEqual([]);
  return runs as Run[];
}

// eslint-disable-next-line no-empty-pattern
test('2,000 objects stay within 10 % of the baseline', async ({}, testInfo) => {
  await stress('stress-objects', () => measure('objects'), testInfo);
});

// eslint-disable-next-line no-empty-pattern
test('a map of 512 × 512 tiles stays within 10 % of the baseline', async ({}, testInfo) => {
  const runs = await stress('stress-map', () => measure('map'), testInfo);
  for (const { texturesMb } of runs) expect(texturesMb).toBeLessThan(MAP_TEXTURES_MB);
});

// eslint-disable-next-line no-empty-pattern
test('a match of 8 players stays within 10 % of the baseline', async ({}, testInfo) => {
  const frames = 600;
  const players = 8;
  const match = async (): Promise<Run> => {
    const speed = [calibrate()];
    const start = performance.now();
    const result = await runGate({ players, frames });
    const tickMs = (performance.now() - start) / frames / players;
    speed.push(calibrate());
    expect(result.desyncs).toEqual([]);
    return { tickMs, calibrationMs: median(speed), stepRelative: tickMs / median(speed) };
  };
  // The first one compiles the code.
  await match();
  await stress('stress-match', match, testInfo);
});

/** The calibration loop of the pages, warmed up. */
function calibrate(): number {
  const values = Float64Array.from({ length: 4000 }, (_, i) => i);
  const times: number[] = [];
  for (let run = 0; run < 15; run++) {
    const start = performance.now();
    for (let pass = 0; pass < 20; pass++)
      for (let i = 0; i < values.length; i++) values[i] = Math.sin(values[i]! + pass) * 1.0001;
    times.push(performance.now() - start);
  }
  return median(times);
}
