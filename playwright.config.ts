import { defineConfig, devices } from '@playwright/test';
import { GPU_ARGS } from './e2e/gpu';

/** Timings: they need an idle machine. */
const BENCHMARKS = [
  'bench.spec.ts',
  'bench-stress.spec.ts',
  'cold-start.spec.ts',
  'bench-android.spec.ts',
];

export default defineConfig({
  testDir: 'e2e',
  timeout: 180_000,
  fullyParallel: false,
  // Specs start their own builds and servers; more workers than this overload busy machines. CI
  // runs one at a time on each shard (.github/workflows/ci.yml): hosted runners have few CPUs and
  // draw WebGL in software, so two specs side by side miss their timeouts.
  workers: process.env.CI ? 1 : 2,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure' },
  // One reference per screenshot for every OS: scenes in gate tests avoid text, whose rendering differs.
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFileName}/{arg}{ext}',
  // Longer than Playwright's 5 s: specs side by side make each other wait. It costs nothing to a test
  // that passes.
  expect: { timeout: 15_000, toHaveScreenshot: { maxDiffPixelRatio: 0.01 } },
  // Missing references (a new OS in CI) are written and the test passes; CI uploads them.
  updateSnapshots: 'missing',
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], launchOptions: { args: GPU_ARGS } },
      testIgnore: BENCHMARKS,
    },
    // NF-01 and NF-02 benchmarks: timings need an idle machine, so they run on their own
    // (`pnpm bench`), one file at a time.
    {
      name: 'bench',
      testMatch: BENCHMARKS,
      workers: 1,
    },
  ],
});
