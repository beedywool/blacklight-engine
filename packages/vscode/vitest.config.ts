import { fileURLToPath } from 'node:url';
import { defineProject } from 'vitest/config';

// Unit tests of the parts that do not need VS Code; the integration tests run inside VS Code
// (`pnpm --filter blacklight-vscode test:integration`).
export default defineProject({
  // As in tsup.config.ts: the level generator without the renderer.
  resolve: {
    alias: {
      '@blacklight/core': fileURLToPath(new URL('src/core/engine.ts', import.meta.url)),
    },
  },
  test: { name: 'vscode', include: ['test/unit/**/*.spec.ts'], environment: 'node' },
});
