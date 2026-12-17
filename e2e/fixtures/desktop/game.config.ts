import { defineConfig } from '@blacklight/core';

// Phase 3c gate fixture (e2e/desktop.spec.ts, e2e/security.spec.ts): saves, protected values and
// the desktop app. Release builds turn every security measure on.
export default defineConfig({
  name: 'Desktop Gate',
  id: 'dev.blacklight.fixture.desktop',
  version: '1.0.0',
  entry: 'main',
  pauseOnBlur: false,
  resolution: { width: 640, height: 360, mode: 'letterbox' },
  save: { slots: 3 },
  // `frame`: the website e2e/security.spec.ts serves and embeds.
  security: {
    protect: ['Player.hp', 'save.gold'],
    csp: { frame: ['http://127.0.0.1:5337'] },
    // The sign-in site e2e/desktop.spec.ts serves.
    popups: ['http://127.0.0.1:5338'],
  },
  window: { minSize: { width: 320, height: 180 } },
  steam: { appId: 480 },
  discord: { appId: '123456789012345678' },
  modules: { echo: { suffix: '!' } },
});
