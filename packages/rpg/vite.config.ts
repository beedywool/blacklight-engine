import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [vue()],
  build: {
    lib: {
      // The rules (items, party, battles) run without Vue; the screens are their own entry, and so
      // are online duels, the only part that needs @blacklight/net.
      entry: {
        index: 'src/index.ts',
        battle: 'src/battle/index.ts',
        online: 'src/online/index.ts',
        ui: 'src/ui/index.ts',
      },
      formats: ['es'],
      cssFileName: 'rpg',
    },
    target: 'es2023',
    sourcemap: true,
    rolldownOptions: { external: ['vue', 'motion', /^pixi\.js/, /^@blacklight\//] },
  },
});
