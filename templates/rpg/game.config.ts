import { defineConfig } from '@blacklight/core';

export default defineConfig({
  name: 'Where the Wind Sleeps',
  id: 'com.example.windsleeps',
  version: '0.1.0',
  entry: 'title',
  // A square that every screen shows whole: a wide one adds ground on the sides, a phone held
  // upright adds some above and below.
  resolution: { width: 270, height: 270, mode: 'extend', pixelArt: true },
  window: { size: { width: 1280, height: 720 } },
  mobile: { orientation: 'any' },
  // One button talks, opens and turns the page.
  input: { actions: { interact: ['Enter', 'Space', 'KeyE', 'Pad:A'] } },
  save: { slots: 6 },
  locales: { default: 'en', fallback: 'en' },
  // Used only by `blacklight build --target steam`. 480 is Spacewar, Valve's test app: put your
  // own App ID here before uploading.
  steam: { appId: 480 },
});
