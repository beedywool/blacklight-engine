// Particle effects (`.particles.json`): reading and checking one, the effects to start from, and
// what one costs to draw.
import { validate, type Schema } from '../../../cli/src/json-schema';
import schema from '../../../core/schema/particles.schema.json';
import type { ParticlesFile } from '../../../core/src/objects/particles';
import { formatJson } from './json';

export type { ParticlesFile };

/**
 * Checks the content of an effect against its schema.
 *
 * @throws Error naming the first field that is wrong.
 */
export function checkEffect(value: unknown): ParticlesFile {
  const [error] = validate(value, schema as unknown as Schema);
  if (error) throw new Error(`${error.path || 'The effect'} ${error.message}.`);
  return value as ParticlesFile;
}

/** Reads the text of an effect. An empty file is an effect with every default. */
export function parseEffect(text: string): ParticlesFile {
  return checkEffect(text.trim() ? (JSON.parse(text) as unknown) : {});
}

/** Effects to start from. */
export const PRESETS: Record<string, { label: string; effect: ParticlesFile }> = {
  fire: {
    label: 'Fire',
    effect: {
      shape: 'soft',
      rate: 60,
      lifetime: [500, 1000],
      speed: [60, 130],
      angle: [258, 282],
      gravity: { x: 0, y: -80 },
      area: { width: 44, height: 8 },
      scaleCurve: [
        { at: 0, value: 1.2 },
        { at: 0.25, value: 2.4 },
        { at: 1, value: 0.3 },
      ],
      alphaCurve: [
        { at: 0, value: 0 },
        { at: 0.15, value: 0.4 },
        { at: 1, value: 0 },
      ],
      colors: [
        { at: 0, color: '#ffe9a8' },
        { at: 0.35, color: '#ff9a2e' },
        { at: 1, color: '#7a1500' },
      ],
      additive: true,
    },
  },
  smoke: {
    label: 'Smoke',
    effect: {
      shape: 'soft',
      rate: 14,
      lifetime: [1800, 2800],
      speed: [30, 60],
      angle: [255, 285],
      gravity: { x: 10, y: -12 },
      area: 10,
      scale: [1.5, 6],
      alphaCurve: [
        { at: 0, value: 0 },
        { at: 0.2, value: 0.35 },
        { at: 1, value: 0 },
      ],
      colors: [
        { at: 0, color: '#8a8a8a' },
        { at: 1, color: '#c4c4c4' },
      ],
      rotation: [0, 360],
      spin: [-25, 25],
    },
  },
  rain: {
    label: 'Rain',
    effect: {
      shape: 'square',
      rate: 220,
      lifetime: [600, 800],
      speed: [850, 1050],
      angle: [98, 101],
      area: { width: 900, height: 20 },
      scale: [0.12, 0.12],
      alpha: [0.6, 0.35],
      colors: [{ at: 0, color: '#b9d7f2' }],
      align: true,
      stretch: 14,
    },
  },
  sparks: {
    label: 'Sparks',
    effect: {
      shape: 'circle',
      rate: 0,
      burst: 36,
      lifetime: [300, 750],
      speed: [180, 520],
      angle: [0, 360],
      gravity: { x: 0, y: 700 },
      scale: [0.45, 0.1],
      alpha: [1, 0.4],
      colors: [
        { at: 0, color: '#ffffff' },
        { at: 0.3, color: '#ffd60a' },
        { at: 1, color: '#ff5500' },
      ],
      align: true,
      stretch: 4,
      additive: true,
    },
  },
  magic: {
    label: 'Magic',
    effect: {
      shape: 'star',
      rate: 45,
      lifetime: [700, 1500],
      speed: [10, 60],
      angle: [0, 360],
      gravity: { x: 0, y: -30 },
      area: 46,
      scaleCurve: [
        { at: 0, value: 0 },
        { at: 0.3, value: 1.1 },
        { at: 0.6, value: 0.5 },
        { at: 1, value: 0 },
      ],
      alpha: [1, 1],
      colors: [
        { at: 0, color: '#ffffff' },
        { at: 0.4, color: '#b388ff' },
        { at: 1, color: '#64d2ff' },
      ],
      rotation: [0, 360],
      spin: [-120, 120],
      additive: true,
    },
  },
};

export type Cost = 'light' | 'medium' | 'heavy';

/**
 * About how many particles of an effect live at once, how much of a 1280 × 720 screen they cover
 * (each layer counted), and what that means for the frame rate.
 */
export function costOf(effect: ParticlesFile): { alive: number; screens: number; level: Cost } {
  const middle = (value: number | [number, number] | undefined, otherwise: number) =>
    value === undefined ? otherwise : typeof value === 'number' ? value : (value[0] + value[1]) / 2;
  const rate = effect.emitting === false ? 0 : (effect.rate ?? 20);
  const alive = Math.min(
    effect.max ?? 500,
    Math.round((rate * middle(effect.lifetime, 800)) / 1000) + (effect.burst ?? 0),
  );
  const sizes = effect.scaleCurve?.length
    ? effect.scaleCurve.map((point) => point.value)
    : (effect.scale ?? [1, 1]);
  const size = sizes.reduce((sum, v) => sum + v * v, 0) / sizes.length;
  const screens = (alive * size * 256 * (effect.stretch ?? 1)) / (1280 * 720);
  const level =
    alive > 1000 || screens > 4 ? 'heavy' : alive > 300 || screens > 1 ? 'medium' : 'light';
  return { alive, screens, level };
}

/** Text of a new effect file. */
export function newEffectText(preset: string): string {
  const found = PRESETS[preset];
  if (!found)
    throw new Error(`No effect "${preset}" to start from: ${Object.keys(PRESETS).join(', ')}.`);
  return formatJson(found.effect);
}
