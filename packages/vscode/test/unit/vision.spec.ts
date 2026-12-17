// @vitest-environment happy-dom
// CB-02: the preview shows colors as a color-blind player sees them.
import { expect, it } from 'vitest';
import { VISIONS, showVision } from '../../webview/vision';

it('puts a filter on the frame, and takes it away', () => {
  const target = document.body.appendChild(document.createElement('div'));
  const ids = VISIONS.map(({ value }) => {
    showVision(target, value);
    return target.style.filter;
  });
  expect(ids[0]).toBe('');
  expect(new Set(ids).size).toBe(VISIONS.length);
  expect(target.style.filter).toContain('vision-achromatopsia');
  const filters = [...document.querySelectorAll('filter')];
  expect(filters).toHaveLength(VISIONS.length - 1);
  // The matrices are made for linear values.
  for (const f of filters) expect(f.getAttribute('color-interpolation-filters')).toBe('linearRGB');
  const values = (id: string) =>
    document.querySelector(`#vision-${id} feColorMatrix`)!.getAttribute('values');
  expect(values('deuteranomaly')).not.toBe(values('deuteranopia'));
  // A choice saved by another version.
  showVision(target, 'unknown');
  expect(target.style.filter).toBe('');
});
