// Writes the loops of docs/examples/concepts/adaptive-audio.ts: 120 bpm, two bars, made here (CC0).
// Run from the repository root: node e2e/fixtures/generate-audio-example.mjs
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const out = resolve(import.meta.dirname, '../../docs/examples/assets');
const RATE = 11025;
const BEAT = 5512;
const LENGTH = BEAT * 8;
const note = (n) => 440 * 2 ** ((n - 69) / 12);

/** Adds one sound to the loop; what passes the end comes back at the start. */
function add(data, at, seconds, wave) {
  const start = Math.round(at * BEAT);
  for (let i = 0; i < seconds * RATE; i++)
    data[(start + i) % LENGTH] += wave(i / RATE) * Math.min(1, i / 60);
}
const pluck = (n, volume, decay) => (t) =>
  volume *
  Math.exp(-t * decay) *
  (Math.sin(2 * Math.PI * note(n) * t) + 0.3 * Math.sin(4 * Math.PI * note(n) * t));
let seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

const loops = {
  'calm-loop': (d) => {
    for (const [i, n] of [57, 64, 69, 64, 53, 60, 69, 60].entries())
      add(d, i, 1, pluck(n, 0.25, 3));
    for (const [i, n] of [45, 41].entries()) add(d, i * 4, 2, pluck(n, 0.25, 1));
  },
  'calm-drums': (d) => {
    for (let i = 0; i < 8; i++) {
      if (i % 2 === 0)
        add(
          d,
          i,
          0.2,
          (t) =>
            0.6 *
            Math.exp(-t * 18) *
            Math.sin(2 * Math.PI * (50 * t + 4 * (1 - Math.exp(-t * 30)))),
        );
      else add(d, i, 0.15, (t) => 0.25 * Math.exp(-t * 28) * noise());
      add(d, i + 0.5, 0.05, (t) => 0.12 * Math.exp(-t * 90) * noise());
    }
  },
  'calm-lead': (d) => {
    const tune = [76, 79, 81, 79, 76, 74, 72, 74, 76, 72, 69, 72, 74, 72, 69, 67];
    for (const [i, n] of tune.entries()) add(d, i / 2, 0.3, pluck(n, 0.16, 7));
  },
  'tense-loop': (d) => {
    for (let i = 0; i < 16; i++) add(d, i / 2, 0.25, pluck(i < 8 ? 40 : 41, 0.35, 8));
    for (const [i, n] of [64, 65, 64, 70].entries()) add(d, i * 2, 0.9, pluck(n, 0.2, 3));
  },
};

for (const [name, fill] of Object.entries(loops)) {
  const data = new Float64Array(LENGTH);
  fill(data);
  const wav = Buffer.alloc(44 + LENGTH * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + LENGTH * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(LENGTH * 2, 40);
  data.forEach((v, i) =>
    wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32000), 44 + i * 2),
  );
  writeFileSync(join(out, `${name}.wav`), wav);
}
