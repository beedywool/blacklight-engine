import { defineConfig } from '@blacklight/core';

// AI and action gate fixture (e2e/gameplay.spec.ts). Two of its scenes are the examples of the docs.
export default defineConfig({
  name: 'Gameplay gate',
  id: 'dev.blacklight.fixture.gameplay',
  version: '0.0.0',
  entry: 'watch',
  seed: 'gate',
  pauseOnBlur: false,
  resolution: { width: 1280, height: 720, mode: 'letterbox' },
});
