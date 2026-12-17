import { reactive, watch } from 'vue';
import type { ColorFilter, ColorFilterControl, Settings } from '@blacklight/core';

export { colorFilterMatrix, type ColorFilter } from '@blacklight/core';

/** Accessibility options of the player, saved in settings under `a11y.*` (UI-16). */
export interface AccessibilitySettings {
  /** Multiplies text in rich text, dialogue, subtitles and toasts (`--bl-text-scale`). 0.8–2. */
  textScale: number;
  /** `high` darkens backdrops, outlines text and thickens the focus ring. */
  contrast: 'normal' | 'high';
  /** Filter applied to the whole game (canvas and UI). */
  colorFilter: ColorFilter;
  /** How much the filter shifts colors, 0–1. */
  colorFilterStrength: number;
  /** `system` follows `prefers-reduced-motion`; `on` / `off` override it. */
  reducedMotion: 'system' | 'on' | 'off';
  /** Show subtitles for videos and voice lines. */
  subtitles: boolean;
  /** Size multiplier of subtitles. 0.75–2. */
  subtitleSize: number;
  /** Opacity of the box behind subtitles, 0–1. */
  subtitleBackground: number;
  /** Typewriter speed in characters per second; `0` shows text at once. */
  textSpeed: number;
  /** How long fighters freeze on impact, 0 (off) to 1: read by `@blacklight/action`. */
  hitStop: number;
  /** How much impacts shake the camera, 0 (off) to 1: read by `@blacklight/action`. */
  screenShake: number;
}

/** Defaults of {@link AccessibilitySettings}. */
export const ACCESSIBILITY_DEFAULTS: Readonly<AccessibilitySettings> = Object.freeze({
  textScale: 1,
  contrast: 'normal',
  colorFilter: 'none',
  colorFilterStrength: 1,
  reducedMotion: 'system',
  subtitles: true,
  subtitleSize: 1,
  subtitleBackground: 0.6,
  textSpeed: 45,
  hitStop: 1,
  screenShake: 1,
});

/**
 * The player's accessibility options. Reactive: changing a field updates the UI at once and saves
 * it (once the UI layer is installed).
 *
 * @example
 * ```ts
 * import { accessibility } from '@blacklight/ui';
 * accessibility.textScale = 1.25;
 * accessibility.colorFilter = 'deuteranopia';
 * ```
 */
export const accessibility: AccessibilitySettings = reactive({ ...ACCESSIBILITY_DEFAULTS });

let stopSaving: (() => void) | undefined;

/** @internal Reads saved options and saves every later change. */
export function bindAccessibility(settings: Settings): void {
  stopSaving?.();
  for (const key of Object.keys(ACCESSIBILITY_DEFAULTS) as (keyof AccessibilitySettings)[]) {
    const saved = settings.get(`a11y.${key}`);
    const fallback = ACCESSIBILITY_DEFAULTS[key];
    Object.assign(accessibility, {
      [key]: typeof saved === typeof fallback ? saved : fallback,
    });
  }
  stopSaving = watch(
    () => ({ ...accessibility }),
    (now, before) => {
      for (const key of Object.keys(now) as (keyof AccessibilitySettings)[])
        if (now[key] !== before[key]) settings.set(`a11y.${key}`, now[key]);
    },
  );
}

/**
 * `true` when animations should be skipped: the player's option, else the system setting.
 * Transitions, timelines, typewriters and rich-text effects check it; check it in your own
 * animations too.
 *
 * @example
 * ```ts
 * import { prefersReducedMotion } from '@blacklight/ui';
 *
 * if (!prefersReducedMotion()) this.camera.shake(8, 300);
 * ```
 */
export function prefersReducedMotion(): boolean {
  if (accessibility.reducedMotion !== 'system') return accessibility.reducedMotion === 'on';
  return (
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * @internal Keeps the options and the game's filter (`game.colorFilter`, which applies it) the
 * same, whichever of the two changes.
 */
export function bindColorFilter(control: ColorFilterControl): void {
  watch(
    () => [accessibility.colorFilter, accessibility.colorFilterStrength] as const,
    ([filter, strength]) => control.set(filter, strength),
    { immediate: true },
  );
  control.events.on('change', ({ filter, strength }) =>
    Object.assign(accessibility, { colorFilter: filter, colorFilterStrength: strength }),
  );
}
