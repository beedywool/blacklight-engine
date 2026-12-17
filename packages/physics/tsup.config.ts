import { defineConfig } from 'tsup';

export default defineConfig({
  // `water` never imports Rapier: a game that wants only the surface does not load its WASM.
  entry: ['src/index.ts', 'src/water.ts'],
  // Declarations refer to the built core, not to its sources (see tsconfig.json).
  tsconfig: 'tsconfig.build.json',
  format: ['esm'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2023',
  external: ['@blacklight/core', '@dimforge/rapier2d-compat', /^pixi\.js/],
});
