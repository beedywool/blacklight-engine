/**
 * How much lighting a device gets: `'high'` and `'medium'` draw shadows, `'low'` draws lights
 * without shadows, `'tint'` only colors the lit layers with the ambient light.
 */
export type LightQuality = 'high' | 'medium' | 'low' | 'tint';

/** What a quality level draws. */
export interface LightBudget {
  /** Most lights drawn in one view; the ones that matter least are left out. */
  maxLights: number;
  /** Whether lights cast shadows. */
  shadows: boolean;
  /** Resolution of the smooth light map, relative to the screen. */
  scale: number;
}

/**
 * Light count, shadows and light map resolution of each quality level. Change the light count
 * per scene with `maxLights` in {@link LightingOptions}.
 *
 * @example
 * ```ts
 * import { LIGHT_BUDGETS } from '@blacklight/lights';
 *
 * LIGHT_BUDGETS.medium.maxLights; // 24
 * ```
 */
export const LIGHT_BUDGETS: Readonly<Record<LightQuality, Readonly<LightBudget>>> = {
  high: { maxLights: 64, shadows: true, scale: 0.5 },
  medium: { maxLights: 24, shadows: true, scale: 0.35 },
  low: { maxLights: 12, shadows: false, scale: 0.25 },
  tint: { maxLights: 0, shadows: false, scale: 0 },
};

/** What {@link detectLightQuality} looks at. */
export interface LightDevice {
  /** Version of the WebGL context, `0` for another renderer (WebGPU). */
  webgl: number;
  /** Name of the GPU, when the browser tells. */
  gpu: string;
  /** Largest texture the GPU takes, in pixels. */
  maxTextureSize: number;
  /** Phone or tablet. */
  mobile: boolean;
}

/** Software renderers: every pixel is drawn by the CPU. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;
/** Phone GPUs from before about 2018 and entry-level ones. */
const WEAK =
  /adreno \(tm\) [34]\d\d|adreno \(tm\) 50\d|mali-(4|t)\d|mali-g(31|51|52)\b|powervr (sgx|rogue g[e6x]8?)|videocore|tegra [2-4]\b/i;

/**
 * Quality level of a device, from its GPU. This is what `quality: 'auto'` uses.
 *
 * @example
 * ```ts
 * detectLightQuality({ webgl: 2, gpu: 'Adreno (TM) 740', maxTextureSize: 16384, mobile: true }); // 'medium'
 * detectLightQuality({ webgl: 1, gpu: '', maxTextureSize: 4096, mobile: true }); // 'tint'
 * ```
 */
export function detectLightQuality(device: LightDevice): LightQuality {
  if (device.webgl < 2) return 'tint';
  if (SOFTWARE.test(device.gpu) || WEAK.test(device.gpu) || device.maxTextureSize < 4096)
    return 'low';
  return device.mobile ? 'medium' : 'high';
}

/** `level`, `steps` lower. Never as low as `'tint'`: a dark room would turn into a lit one. */
export function lowerQuality(level: LightQuality, steps: number): LightQuality {
  if (level === 'tint' || steps <= 0) return level;
  const levels: LightQuality[] = ['high', 'medium', 'low'];
  return levels[Math.min(levels.length - 1, levels.indexOf(level) + steps)]!;
}

/** A light competing for the budget. */
export interface LightCandidate {
  /** Position in the scene. */
  x: number;
  /** Position in the scene. */
  y: number;
  /** Reach in pixels. */
  radius: number;
  /** Strength. */
  strength: number;
  /** Lights with a higher priority are kept first. */
  priority: number;
}

/** The lights that touch `view`. */
export function lightsInView<T extends LightCandidate>(
  lights: readonly T[],
  view: { x: number; y: number; width: number; height: number },
): T[] {
  return lights.filter((light) => {
    if (light.strength <= 0 || light.radius <= 0) return false;
    const dx = light.x - Math.min(Math.max(light.x, view.x), view.x + view.width);
    const dy = light.y - Math.min(Math.max(light.y, view.y), view.y + view.height);
    return dx * dx + dy * dy < light.radius * light.radius;
  });
}

/**
 * The lights that touch `view`, at most `max`: higher priority first, then the ones that light the
 * view most (bright, large, near its middle). The order of `lights` decides ties.
 */
export function pickLights<T extends LightCandidate>(
  lights: readonly T[],
  view: { x: number; y: number; width: number; height: number },
  max: number,
): T[] {
  const seen = lightsInView(lights, view);
  if (seen.length <= max) return seen;
  const cx = view.x + view.width / 2;
  const cy = view.y + view.height / 2;
  const score = new Map(
    seen.map((light) => {
      const dx = light.x - cx;
      const dy = light.y - cy;
      return [
        light,
        (light.strength * light.radius) / (light.radius + Math.sqrt(dx * dx + dy * dy)),
      ];
    }),
  );
  return seen
    .sort((a, b) => b.priority - a.priority || score.get(b)! - score.get(a)!)
    .slice(0, max);
}
