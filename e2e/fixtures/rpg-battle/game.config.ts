import { defineConfig } from '@blacklight/core';

// Battle fixture (e2e/rpg-battle.spec.ts): face to face, tactics, an online duel, and the recorded
// battle compared between JavaScript engines.
export default defineConfig({
  name: 'Battles',
  id: 'dev.blacklight.fixture.rpgbattle',
  version: '0.0.0',
  entry: 'face',
  seed: 'battle',
  // Two pages play against each other in the e2e test; neither may pause.
  pauseOnBlur: false,
  resolution: { width: 1280, height: 720, mode: 'extend' },
});
