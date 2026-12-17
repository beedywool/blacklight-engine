import { defineConfig } from '@blacklight/core';

// Lights gate fixture (e2e/lights.spec.ts).
export default defineConfig({
  name: 'Lights gate',
  id: 'dev.blacklight.fixture.lights',
  version: '0.0.0',
  entry: 'smooth',
  seed: 'gate',
  pauseOnBlur: false,
  resolution: { width: 640, height: 360, mode: 'letterbox' },
});
