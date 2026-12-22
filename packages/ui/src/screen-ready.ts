import type { ComponentInternalInstance, VNode } from 'vue';

/**
 * Longest a screen stays hidden waiting for its pictures and fonts, in ms. Past it the screen
 * shows anyway: a slow or broken file must not keep the game blank.
 */
export const SCREEN_READY_TIMEOUT = 3000;

/** URLs already decoded once: a screen that uses only those shows in the same frame. */
const decoded = new Set<string>();

/**
 * The elements a screen draws: its own root and what it teleports elsewhere (a screen may move
 * its whole content to `<body>`), found by walking the rendered tree of the screen's component.
 */
export function screenRoots(
  root: HTMLElement,
  instance: ComponentInternalInstance | null,
): HTMLElement[] {
  const roots = [root];
  const visit = (vnode: VNode, teleported: boolean): void => {
    if (teleported && vnode.el instanceof HTMLElement && !root.contains(vnode.el)) {
      roots.push(vnode.el);
      return; // its descendants are searched through the element
    }
    if (vnode.component) return visit(vnode.component.subTree, teleported);
    if (vnode.suspense?.activeBranch) return visit(vnode.suspense.activeBranch, teleported);
    const isTeleport = (vnode.type as { __isTeleport?: boolean } | null)?.__isTeleport === true;
    if (Array.isArray(vnode.children)) {
      for (const child of vnode.children) {
        if (child && typeof child === 'object' && '__v_isVNode' in child) {
          visit(child as VNode, teleported || isTeleport);
        }
      }
    }
  };
  if (instance) visit(instance.subTree, false);
  return roots;
}

/** `url(...)` values of a computed `background-image` or `mask-image`. */
function cssUrls(value: string, into: Set<string>): void {
  if (!value || value === 'none') return;
  for (const match of value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)) {
    const url = match[2];
    if (url && !url.startsWith('#')) into.add(url);
  }
}

/**
 * Waits for an image to load, then to decode. `decode()` alone is not enough: Chromium settles it
 * early for an SVG still downloading, which would show the screen without its picture.
 */
function ready(image: HTMLImageElement, url: string): Promise<void> {
  if (decoded.has(url)) return Promise.resolve();
  const loaded = image.complete
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        image.addEventListener('load', () => resolve(), { once: true });
        image.addEventListener('error', () => resolve(), { once: true });
      });
  return loaded
    .then(() => (image.naturalWidth > 0 ? image.decode() : undefined))
    .then(
      () => void (image.naturalWidth > 0 && decoded.add(url)),
      () => undefined, // a missing picture shows as missing; it must not hold the screen
    );
}

function decodeUrl(url: string): Promise<void> {
  if (decoded.has(url)) return Promise.resolve();
  const image = new Image();
  image.src = url;
  return ready(image, url);
}

/**
 * Resolves once the pictures and fonts of `roots` are ready to paint: `<img>` and `<image>`
 * sources, CSS background and mask images of every element (and of its `::before` and
 * `::after`), and the fonts its text uses. Resolves after `timeout` ms at the latest.
 */
export function whenScreenReady(
  roots: HTMLElement[],
  timeout = SCREEN_READY_TIMEOUT,
): Promise<void> {
  if (typeof document === 'undefined' || timeout <= 0) return Promise.resolve();
  const waits: Promise<unknown>[] = [];
  const urls = new Set<string>();
  for (const root of roots) {
    const elements = [root, ...root.querySelectorAll<Element>('*')];
    for (const element of elements) {
      if (element instanceof HTMLImageElement) {
        if (element.currentSrc || element.src) {
          const src = element.currentSrc || element.src;
          if (!decoded.has(src)) waits.push(ready(element, src));
        }
      } else if (element instanceof SVGImageElement) {
        const href = element.href.baseVal;
        if (href) urls.add(href);
      }
      for (const pseudo of [null, '::before', '::after']) {
        const style = getComputedStyle(element, pseudo);
        cssUrls(style.backgroundImage, urls);
        cssUrls(style.maskImage, urls);
      }
    }
  }
  for (const url of urls) waits.push(decodeUrl(url));
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (fonts) {
    // Reading a size lays the text out, which starts loading the fonts it uses.
    void roots[0]?.offsetHeight;
    waits.push(fonts.ready);
  }
  if (waits.length === 0) return Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    Promise.all(waits).then(() => undefined),
    new Promise<void>((resolve) => (timer = setTimeout(resolve, timeout))),
  ]).finally(() => clearTimeout(timer));
}
