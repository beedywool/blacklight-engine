import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/debug.ts'],
  format: ['esm'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2023',
  external: ['@blacklight/core', /^pixi\.js/],
});
