import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { kitPlugin } from '@beedywool/kit/vite';
import { defineConfig } from 'vite';

// The hub's window: Vue and the kit, served by Tauri from dist/ (Vite on :5299 during `tauri dev`).
// No service worker (the app is installed, not a PWA): the kit's plugin only keeps the kit out of
// dependency pre-bundling and puts the hub's version and the kit's in About.
export default defineConfig({
  plugins: [vue(), kitPlugin()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  clearScreen: false,
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
  server: { port: 5299, strictPort: true },
});
