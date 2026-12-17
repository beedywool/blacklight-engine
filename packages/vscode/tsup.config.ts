import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsup';

/** The level generator runs in a page: it gets the parts of the engine without a renderer. */
const engine = fileURLToPath(new URL('src/core/engine.ts', import.meta.url));

// The extension host loads CommonJS: the extension and its tests are bundled to .cjs with every
// dependency (TypeScript included) except the `vscode` module the host provides.
export default defineConfig([
  {
    entry: { extension: 'src/extension.ts' },
    outDir: 'dist',
    format: ['cjs'],
    outExtension: () => ({ js: '.cjs' }),
    platform: 'node',
    target: 'node20',
    external: ['vscode'],
    noExternal: [/^(?!vscode$)/],
    esbuildOptions(options) {
      options.alias = { '@blacklight/core': engine };
    },
    minify: true,
    clean: true,
  },
  {
    entry: {
      animation: 'webview/animation.ts',
      slicer: 'webview/slicer.ts',
      scene: 'webview/scene.ts',
      timeline: 'webview/timeline.ts',
      sequence: 'webview/sequence.ts',
      'ui-preview': 'webview/ui-preview.ts',
      config: 'webview/config.ts',
      assets: 'webview/assets.ts',
      translations: 'webview/translations.ts',
      tilemap: 'webview/tilemap.ts',
      procgen: 'webview/procgen.ts',
      skeleton: 'webview/skeleton.ts',
      particles: 'webview/particles.ts',
      profiler: 'webview/profiler.ts',
    },
    outDir: 'dist-webview',
    format: ['iife'],
    outExtension: () => ({ js: '.js' }),
    platform: 'browser',
    target: 'es2022',
    esbuildOptions(options) {
      options.alias = { '@blacklight/core': engine };
    },
    minify: true,
    clean: true,
  },
  {
    entry: { suite: 'test/integration/suite.ts' },
    outDir: 'dist-test',
    format: ['cjs'],
    outExtension: () => ({ js: '.cjs' }),
    platform: 'node',
    target: 'node20',
    external: ['vscode'],
    noExternal: [/^(?!vscode$)/],
    clean: true,
  },
]);
