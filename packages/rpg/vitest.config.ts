import vue from '@vitejs/plugin-vue';
import { fileURLToPath } from 'node:url';
import { defineProject } from 'vitest/config';

export default defineProject({
  plugins: [vue()],
  resolve: {
    alias: [
      {
        find: /^@blacklight\/core\/debug$/,
        replacement: fileURLToPath(new URL('../core/src/debug/index.ts', import.meta.url)),
      },
      {
        find: /^@blacklight\/core$/,
        replacement: fileURLToPath(new URL('../core/src/index.ts', import.meta.url)),
      },
      {
        find: /^@blacklight\/rpg$/,
        replacement: fileURLToPath(new URL('src/index.ts', import.meta.url)),
      },
      {
        find: /^@blacklight\/rpg\/battle$/,
        replacement: fileURLToPath(new URL('src/battle/index.ts', import.meta.url)),
      },
      {
        find: /^@blacklight\/ui$/,
        replacement: fileURLToPath(new URL('../ui/src/index.ts', import.meta.url)),
      },
      {
        find: /^@blacklight\/net$/,
        replacement: fileURLToPath(new URL('../net/src/index.ts', import.meta.url)),
      },
      {
        find: /^@blacklight\/net\/testing$/,
        replacement: fileURLToPath(new URL('../net/src/testing.ts', import.meta.url)),
      },
    ],
  },
  test: {
    name: 'rpg',
    include: ['test/**/*.spec.ts'],
    environment: 'happy-dom',
    setupFiles: ['test/setup.ts'],
  },
});
