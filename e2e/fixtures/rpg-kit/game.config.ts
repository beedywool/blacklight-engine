import { defineConfig } from '@blacklight/core';

// RPG kit fixture (e2e/rpg-kit.spec.ts): two maps, people, a quest, a shop, a battle and saves.
export default defineConfig({
  name: 'The bell of Low Fen',
  id: 'dev.blacklight.fixture.rpgkit',
  version: '0.0.0',
  entry: 'title',
  seed: 'fen',
  pauseOnBlur: false,
  resolution: { width: 480, height: 270, mode: 'extend', pixelArt: true },
  input: { actions: { interact: ['Enter', 'Space', 'KeyE', 'Pad:A'] } },
  save: { slots: 4 },
});
