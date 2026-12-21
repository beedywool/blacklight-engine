import { EventBus } from './events';
import { clamp } from './math';
import type { Settings } from './settings';

/** The three kinds of color blindness the engine corrects for and simulates. */
export type ColorDeficiency = 'protanopia' | 'deuteranopia' | 'tritanopia';

/** Color filters for color-blind players: daltonization (colors shifted to stay distinct). */
export type ColorFilter = 'none' | ColorDeficiency | 'grayscale';

/** A 3×3 color matrix, row by row: `[r→r, g→r, b→r, r→g, …]`. */
export type ColorMatrix = [number, number, number, number, number, number, number, number, number];

const IDENTITY: ColorMatrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// Daltonization (Fidaner, Lin and Ozguven): simulate the deficiency in LMS space, then move the
// lost difference into channels the player still sees. Linear, so it folds into one matrix; applied
// to sRGB values.
const CORRECTION: Record<ColorDeficiency, ColorMatrix> = {
  protanopia: correction(
    simulateInLms([0, 2.02344, -2.52581, 0, 1, 0, 0, 0, 1]),
    [0, 0, 0, 0.7, 1, 0, 0.7, 0, 1],
  ),
  deuteranopia: correction(
    simulateInLms([1, 0, 0, 0.494207, 0, 1.24827, 0, 0, 1]),
    [0, 0, 0, 0.7, 1, 0, 0.7, 0, 1],
  ),
  // The LMS model breaks down for tritanopia (it turns reds into blues): this one starts from the
  // simulation below. The lost blue-yellow difference goes to red and, reversed, to green, the
  // axis these players see best; blue itself is left as it is.
  tritanopia: correction(
    [1, 0, 0, 0, 1, 0, 0.004733, 0.691367, 0.3039],
    [0, 0, 0.7, 0, 0, -0.7, 0, 0, 0],
  ),
};

/** `1 + shift × (1 − simulation)`. */
function correction(simulation: ColorMatrix, shift: ColorMatrix): ColorMatrix {
  const lost = IDENTITY.map((v, i) => v - simulation[i]!) as ColorMatrix;
  const moved = multiply(shift, lost);
  return IDENTITY.map((v, i) => v + moved[i]!) as ColorMatrix;
}

function simulateInLms(simulation: ColorMatrix): ColorMatrix {
  const toLms: ColorMatrix = [
    17.8824, 43.5161, 4.11935, 3.45565, 27.1554, 3.86714, 0.0299566, 0.184309, 1.46709,
  ];
  return multiply(invert(toLms), multiply(simulation, toLms));
}

// Machado, Oliveira and Fernandes (2009), severity 1. These apply to linear RGB, not sRGB.
const SIMULATION: Record<ColorDeficiency, ColorMatrix> = {
  protanopia: [
    0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998,
  ],
  deuteranopia: [
    0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881,
  ],
  tritanopia: [
    1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039,
  ],
};

/** Luminance of linear RGB on every channel: what a player who sees no color at all gets. */
const LUMINANCE: ColorMatrix = [
  0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722,
];

function multiply(a: ColorMatrix, b: ColorMatrix): ColorMatrix {
  const out = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      for (let k = 0; k < 3; k++) out[r * 3 + c]! += a[r * 3 + k]! * b[k * 3 + c]!;
  return out as ColorMatrix;
}

function invert([a, b, c, d, e, f, g, h, i]: ColorMatrix): ColorMatrix {
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    A / det,
    -(b * i - c * h) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    -(a * f - c * d) / det,
    C / det,
    -(a * h - b * g) / det,
    (a * e - b * d) / det,
  ];
}

/** Mixes the identity (strength 0) and `matrix` (strength 1). */
function mix(matrix: ColorMatrix, strength: number): ColorMatrix {
  const s = clamp(strength, 0, 1);
  if (s === 1) return [...matrix];
  return IDENTITY.map((v, i) => v + (matrix[i]! - v) * s) as ColorMatrix;
}

/**
 * The matrix of a color filter, for shaders and tests. It applies to sRGB values (the numbers of a
 * CSS color), and `strength` goes from 0 (no change) to 1.
 *
 * @example
 * ```ts
 * import { colorFilterMatrix } from '@blacklight/core';
 *
 * colorFilterMatrix('deuteranopia', 0.5); // [r→r, g→r, b→r, r→g, …]
 * ```
 */
export function colorFilterMatrix(filter: ColorFilter, strength = 1): ColorMatrix {
  if (filter === 'none') return [...IDENTITY];
  if (filter === 'grayscale')
    return mix([0.299, 0.587, 0.114, 0.299, 0.587, 0.114, 0.299, 0.587, 0.114], strength);
  return mix(CORRECTION[filter], strength);
}

/**
 * The matrix that shows colors the way a color-blind player sees them, to check a game's art. It
 * is the opposite of a filter: do not offer it to players. It applies to **linear** RGB values;
 * with an SVG filter, that is `color-interpolation-filters="linearRGB"`. `severity` goes from 0
 * (normal vision) to 1 (the cone is missing); values between are an approximation.
 *
 * @example
 * ```ts
 * import { applyColorMatrix, colorSimulationMatrix } from '@blacklight/core';
 *
 * applyColorMatrix(game.mount, colorSimulationMatrix('deuteranopia'), { linear: true });
 * ```
 */
export function colorSimulationMatrix(
  deficiency: ColorDeficiency | 'achromatopsia',
  severity = 1,
): ColorMatrix {
  return mix(deficiency === 'achromatopsia' ? LUMINANCE : SIMULATION[deficiency], severity);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Applies a color matrix to an element and everything in it (canvas and HTML), through an SVG
 * filter and the element's `filter` style. `null` removes it.
 *
 * @example
 * ```ts
 * import { applyColorMatrix, colorFilterMatrix } from '@blacklight/core';
 *
 * applyColorMatrix(document.body, colorFilterMatrix('tritanopia'));
 * applyColorMatrix(document.body, null);
 * ```
 */
export function applyColorMatrix(
  target: HTMLElement,
  matrix: ColorMatrix | null,
  options: {
    /** The matrix applies to linear RGB (simulation) instead of sRGB (correction). */
    linear?: boolean;
    /** Id of the SVG filter element. @defaultValue one made from the matrix */
    id?: string;
  } = {},
): void {
  if (!matrix) {
    target.style.removeProperty('filter');
    return;
  }
  const m = matrix.map((v) => Number(v.toFixed(5)));
  const id =
    options.id ??
    `bl-color-matrix-${options.linear ? 'linear' : 'srgb'}-${m.join('_').replace(/[^\w-]/g, 'p')}`;
  const document = target.ownerDocument;
  if (!document.getElementById(id)) {
    let svg: Element | null = document.getElementById('bl-color-filters');
    if (!svg) {
      svg = document.createElementNS(SVG_NS, 'svg');
      svg.id = 'bl-color-filters';
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden');
      document.body.append(svg);
    }
    const element = document.createElementNS(SVG_NS, 'filter');
    element.id = id;
    element.setAttribute('color-interpolation-filters', options.linear ? 'linearRGB' : 'sRGB');
    // Exactly the element: the default region is 10 % larger on each side.
    for (const [name, value] of Object.entries({ x: '0', y: '0', width: '1', height: '1' }))
      element.setAttribute(name, value);
    const node = document.createElementNS(SVG_NS, 'feColorMatrix');
    node.setAttribute('type', 'matrix');
    node.setAttribute(
      'values',
      [m.slice(0, 3), m.slice(3, 6), m.slice(6, 9)]
        .map((row) => [...row, 0, 0].join(' '))
        .join(' ') + ' 0 0 0 1 0',
    );
    element.append(node);
    svg.append(element);
  }
  target.style.filter = `url(#${id})`;
}

/**
 * The settings {@link ColorFilterControl} saves: the same keys as the accessibility options of
 * `@blacklight/ui`, so a game can add the UI layer later and keep its players' choice.
 */
const FILTER_SETTING = 'a11y.colorFilter';
const STRENGTH_SETTING = 'a11y.colorFilterStrength';
const FILTERS: ColorFilter[] = ['none', 'protanopia', 'deuteranopia', 'tritanopia', 'grayscale'];

/** Events of {@link ColorFilterControl}. */
export interface ColorFilterEvents {
  /** The filter or its strength changed. */
  change: {
    /** The filter in use. */
    filter: ColorFilter;
    /** Its strength, 0–1. */
    strength: number;
  };
}

/**
 * The player's color filter, as `game.colorFilter`: corrects colors for a kind of color blindness
 * over the whole game (canvas and Vue screens), with a strength. Saved in the settings and applied
 * at the next start. Games with `@blacklight/ui` get a control for it in the settings screen.
 *
 * @example
 * ```ts
 * this.game.colorFilter.set('deuteranopia', 0.8);
 * this.game.colorFilter.set('none');
 * ```
 */
export class ColorFilterControl {
  /** `change` when the filter or its strength changes. */
  readonly events = new EventBus<ColorFilterEvents>();
  private current: ColorFilter = 'none';
  private amount = 1;

  /** @internal Created by the game. */
  constructor(
    private readonly target: HTMLElement | undefined,
    private readonly settings: Settings,
  ) {
    const filter = settings.get<ColorFilter>(FILTER_SETTING);
    const strength = settings.get<number>(STRENGTH_SETTING);
    if (filter && FILTERS.includes(filter)) this.current = filter;
    if (typeof strength === 'number') this.amount = clamp(strength, 0, 1);
    if (this.current !== 'none') this.apply();
  }

  /** Filter in use. */
  get filter(): ColorFilter {
    return this.current;
  }

  /** Strength of the filter, 0–1. */
  get strength(): number {
    return this.amount;
  }

  /**
   * Changes the filter, saves it and applies it at once. Without `strength`, the current one is
   * kept.
   */
  set(filter: ColorFilter, strength = this.amount): void {
    if (!FILTERS.includes(filter))
      throw new Error(`Unknown color filter "${filter}". Known: ${FILTERS.join(', ')}.`);
    const amount = clamp(strength, 0, 1);
    if (filter === this.current && amount === this.amount) return;
    if (filter !== this.current) this.settings.set(FILTER_SETTING, filter);
    if (amount !== this.amount) this.settings.set(STRENGTH_SETTING, amount);
    this.current = filter;
    this.amount = amount;
    this.apply();
    this.events.emit('change', { filter, strength: amount });
  }

  private apply(): void {
    // Without a page (a console runtime), the filter is the host's to draw; nothing to style here.
    if (!this.target) return;
    const { current, amount } = this;
    applyColorMatrix(
      this.target,
      current === 'none' || amount === 0 ? null : colorFilterMatrix(current, amount),
      {
        id: `bl-color-filter-${current}${amount === 1 ? '' : `-${Math.round(amount * 1000)}`}`,
      },
    );
  }
}
