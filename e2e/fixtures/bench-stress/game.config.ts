import { defineConfig } from '@blacklight/core';

// OPT-01 stress tests (e2e/bench-stress.spec.ts): fixed seed, keeps running in a background tab.
export default defineConfig({
  name: 'Stress tests',
  id: 'dev.blacklight.fixture.benchstress',
  version: '0.0.0',
  entry: 'menu',
  seed: 'stress',
  pauseOnBlur: false,
  resolution: { width: 1920, height: 1080, mode: 'extend' },
});
