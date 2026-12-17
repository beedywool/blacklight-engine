// WTR-05 benchmark: what the water surface, floating bodies and the particle fluid cost. Runs the
// release build of e2e/fixtures/water at 1280×720 and writes bench-results/water.json; the numbers
// in docs/benchmarks.md come from it. Timings need an idle machine, so it only runs when asked:
// `BLACKLIGHT_WATER_BENCH=1 pnpm exec playwright test bench-water --project chromium`.
//
// Each mode runs three times in a fresh context and keeps its best run, as e2e/bench.spec.ts does:
// other programs only ever slow a run down. The time of a step is CPU work and means something on
// any renderer; the frame rate means something with a hardware GPU only.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type Browser } from '@playwright/test';
import { isHardwareGpu } from '../scripts/bench.mjs';
import { CHROMIUM_ARGS, rendererScript, resultsDir, runnerName } from './bench-shared';
import { run, serve } from './server';

const fixture = resolve(import.meta.dirname, 'fixtures/water');
const port = 5448;
const RUNS = 3;

interface Result {
  mode: string;
  particles: number;
  fps: number;
  low1Fps: number;
  stepMs: number;
  frameMs: number;
}

const CASES: { name: string; query: string; budgetMs: number }[] = [
  { name: 'empty scene', query: 'bench=empty', budgetMs: 1 },
  { name: 'surface, 161 springs', query: 'bench=surface', budgetMs: 1 },
  { name: 'surface and 50 bodies', query: 'bench=bodies', budgetMs: 4 },
  { name: 'fluid, 300 particles', query: 'bench=fluid-smooth&particles=300', budgetMs: 4 },
  { name: 'fluid, 600 particles', query: 'bench=fluid-smooth&particles=600', budgetMs: 4 },
  { name: 'fluid, 600, simple', query: 'bench=fluid-simple&particles=600', budgetMs: 4 },
  { name: 'fluid, 2000 particles', query: 'bench=fluid-smooth&particles=2000', budgetMs: 16 },
];

test.skip(!process.env.BLACKLIGHT_WATER_BENCH, 'set BLACKLIGHT_WATER_BENCH=1 to measure');

let browser: Browser;
let stop: (() => void) | undefined;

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

test('the water surface and the fluid stay within their budget', async () => {
  test.setTimeout(CASES.length * RUNS * 60_000);
  let gpu = 'unknown';
  const table: (Result & { name: string })[] = [];
  for (const { name, query } of CASES) {
    let best: Result | undefined;
    for (let i = 0; i < RUNS; i++) {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 720 },
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`http://localhost:${port}/?${query}`);
      await expect(page.locator('#game')).toHaveAttribute('data-bench', /fps/, { timeout: 60_000 });
      const result = JSON.parse(
        (await page.locator('#game').getAttribute('data-bench'))!,
      ) as Result;
      if (gpu === 'unknown') gpu = await page.locator('#game canvas').evaluate(rendererScript);
      expect(errors).toEqual([]);
      await context.close();
      if (!best || result.stepMs < best.stepMs)
        best = { ...result, fps: Math.max(result.fps, best?.fps ?? 0) };
      else best.fps = Math.max(result.fps, best.fps);
    }
    table.push({ name, ...best! });
  }
  mkdirSync(resultsDir, { recursive: true });
  writeFileSync(
    join(resultsDir, 'water.json'),
    `${JSON.stringify({ runner: runnerName(gpu), gpu, date: new Date().toISOString(), table }, null, 2)}\n`,
  );
  console.log(`[bench] water on ${runnerName(gpu)}`);
  console.table(table);
  for (const row of table) {
    const { budgetMs } = CASES.find((c) => c.name === row.name)!;
    expect.soft(row.stepMs, `${row.name}: ms per step`).toBeLessThan(budgetMs);
    if (isHardwareGpu(gpu)) expect.soft(row.fps, `${row.name}: fps`).toBeGreaterThan(57);
  }
});
