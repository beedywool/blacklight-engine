// The preview as a color-blind player sees it: the colors of the frame are changed on their way to
// the screen, so the game knows nothing of it and needs no reload.
import {
  applyColorMatrix,
  colorSimulationMatrix,
  type ColorDeficiency,
} from '../../core/src/color-filter';

interface Vision {
  value: string;
  label: string;
  of?: ColorDeficiency | 'achromatopsia';
  severity?: number;
}

/** Most common first. The weak forms are the same cones, working in part. */
export const VISIONS: readonly Vision[] = [
  { value: 'normal', label: 'All colors' },
  { value: 'deuteranomaly', label: 'Green-weak', of: 'deuteranopia', severity: 0.6 },
  { value: 'deuteranopia', label: 'No green', of: 'deuteranopia' },
  { value: 'protanomaly', label: 'Red-weak', of: 'protanopia', severity: 0.6 },
  { value: 'protanopia', label: 'No red', of: 'protanopia' },
  { value: 'tritanopia', label: 'No blue', of: 'tritanopia' },
  { value: 'achromatopsia', label: 'No color', of: 'achromatopsia' },
];

/** Shows what an element holds as a kind of vision does; an unknown one shows all colors. */
export function showVision(target: HTMLElement, value: string): void {
  const vision = VISIONS.find((v) => v.value === value);
  applyColorMatrix(
    target,
    vision?.of ? colorSimulationMatrix(vision.of, vision.severity ?? 1) : null,
    { linear: true, id: `vision-${vision?.value}` },
  );
}
