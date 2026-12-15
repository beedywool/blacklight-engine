// Tooltips the kit's way (its lib/tooltip.ts): one M3 plain tooltip, shown after a mouse hover or
// a keyboard focus on an element with `data-tip`, never after a tap. The browser's `title` tooltip
// is not used anywhere: `v-tip` sets `data-tip` on our own elements, and the `title` attributes
// VitePress writes (the code blocks' copy button, the search dialog's buttons, outline links) are
// turned into `data-tip` as they appear. The docs cannot install the kit (it is the owner's app
// package), so this is a small rewrite with the same timing and look, not a copy.
import type { Directive } from 'vue';

const DELAY_MS = 350;
let bubble: HTMLDivElement | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let shownFor: HTMLElement | undefined;
/** The last input was a touch: a focus that follows it is the tap's, not the keyboard's. */
let touched = false;

const canHover = () => matchMedia('(hover: hover) and (pointer: fine)').matches;

/** `data-tip-cut`: the tip only says what an ellipsis hides, so it shows only when cut. */
function tipOf(target: HTMLElement): string {
  const text = target.dataset.tip ?? '';
  if (target.hasAttribute('data-tip-cut') && target.scrollWidth <= target.clientWidth) return '';
  return text;
}

function show(target: HTMLElement) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const text = tipOf(target);
    if (!text || !target.isConnected) return;
    if (!bubble) {
      bubble = document.createElement('div');
      bubble.className = 'm3-tooltip';
      bubble.setAttribute('role', 'tooltip');
      document.body.append(bubble);
    }
    bubble.textContent = text;
    const rect = target.getBoundingClientRect();
    const width = bubble.offsetWidth;
    const height = bubble.offsetHeight;
    const left = Math.min(
      Math.max(8, rect.left + rect.width / 2 - width / 2),
      innerWidth - width - 8,
    );
    const top = rect.top - height - 8 > 8 ? rect.top - height - 8 : rect.bottom + 8;
    bubble.style.left = `${left}px`;
    bubble.style.top = `${top}px`;
    bubble.classList.add('show');
    shownFor = target;
  }, DELAY_MS);
}

function hide() {
  clearTimeout(timer);
  bubble?.classList.remove('show');
  shownFor = undefined;
}

/** Moves a `title` to `data-tip` (and to `aria-label` when the element has no name of its own). */
function adoptTitle(element: Element) {
  if (!(element instanceof HTMLElement) || element instanceof HTMLIFrameElement) return;
  const title = element.getAttribute('title');
  if (title === null) return;
  element.removeAttribute('title');
  // Outline links carry their own text as a title: nothing to add.
  if (!title || element.textContent?.trim() === title.trim()) return;
  element.dataset.tip = title;
  if (!element.getAttribute('aria-label') && !element.textContent?.trim())
    element.setAttribute('aria-label', title);
}

/** Starts the tooltip and the `title` takeover for the whole page. Browser only, once. */
export function installTooltips(): void {
  addEventListener(
    'pointerdown',
    (event) => {
      touched = event.pointerType !== 'mouse';
      hide();
    },
    { capture: true, passive: true },
  );
  addEventListener('keydown', () => (touched = false), { capture: true, passive: true });
  addEventListener('scroll', hide, { capture: true, passive: true });
  document.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'mouse' || !canHover()) return;
    const target = (event.target as Element).closest<HTMLElement>('[data-tip]');
    if (target && target !== shownFor) show(target);
    else if (!target) hide();
  });
  document.addEventListener('focusin', (event) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-tip]');
    if (target && !touched && target.matches(':focus-visible')) show(target);
  });
  document.addEventListener('focusout', hide);

  document.querySelectorAll('[title]').forEach(adoptTitle);
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') adoptTitle(record.target as Element);
      else
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          adoptTitle(node);
          node.querySelectorAll('[title]').forEach(adoptTitle);
        }
    }
  }).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['title'],
  });
}

/**
 * `v-tip="'Delete file'"`: the name of an icon-only button or a short hint, in the tooltip and,
 * when the element has no `aria-label`, as its accessible name.
 */
export const vTip: Directive<HTMLElement, string | undefined> = {
  mounted(target, binding) {
    target.dataset.tip = binding.value ?? '';
    if (binding.value && !target.getAttribute('aria-label'))
      target.setAttribute('aria-label', binding.value);
  },
  updated(target, binding) {
    target.dataset.tip = binding.value ?? '';
  },
  beforeUnmount(target) {
    if (shownFor === target) hide();
  },
  // Server rendering: the attribute is in the HTML from the start.
  getSSRProps: (binding) => ({ 'data-tip': binding.value ?? '' }),
};
