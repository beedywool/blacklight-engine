import { defineConfig } from '@blacklight/core';

// Water fixture (e2e/water.spec.ts, e2e/bench-water.spec.ts): fixed seed, keeps running in a
// background tab.
export default defineConfig({
  name: 'Water',
  id: 'dev.blacklight.fixture.water',
  version: '0.0.0',
  entry: 'pool',
  seed: 'water',
  pauseOnBlur: false,
  resolution: { width: 1280, height: 720, mode: 'letterbox' },
});
