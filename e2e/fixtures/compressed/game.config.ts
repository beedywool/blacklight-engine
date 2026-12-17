import { defineConfig } from '@blacklight/core';

// OPT-04 fixture (e2e/compressed-images.spec.ts): the release build adds KTX2 images.
export default defineConfig({
  name: 'Compressed images',
  id: 'dev.blacklight.fixture.compressed',
  version: '0.0.0',
  entry: 'main',
  compressImages: true,
  resolution: { width: 640, height: 360, mode: 'letterbox' },
});
