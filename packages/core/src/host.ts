import type { ApplicationOptions } from 'pixi.js';
import type { InputManager } from './input/input';
import type { Point, Rect } from './math';

/** Size of the area a host gives the game, in CSS pixels (or device pixels where there is no CSS). */
export interface HostSize {
  /** Width in CSS pixels (screen pixels on hosts without a page). */
  width: number;
  /** Height in CSS pixels (screen pixels on hosts without a page). */
  height: number;
}

/** Space kept clear by the device at each edge (notches, rounded corners), in the units of {@link HostSize}. */
export interface HostInsets {
  /** Space at the top. */
  top: number;
  /** Space at the right. */
  right: number;
  /** Space at the bottom. */
  bottom: number;
  /** Space at the left. */
  left: number;
}

/**
 * Where a game runs: what gives it a surface to draw on, a size, input and visibility events. A web
 * page is one host ({@link domHost}, made from `mount`); a platform without a page (a console
 * homebrew runtime, a headless test) brings its own. Every method but `size` is optional, so a host
 * only says what it has.
 *
 * @example
 * ```ts
 * const host: GameHost = {
 *   renderer: { canvas: screen as never, context: gl as never },
 *   size: () => ({ width: screen.width, height: screen.height }),
 *   devicePixelRatio: 1,
 * };
 * await createGame(config, { scenes, host });
 * ```
 */
export interface GameHost {
  /** The page element the game fills, on hosts that have a page; UI layers add themselves to it. */
  readonly element?: HTMLElement;
  /** Options merged into the PixiJS renderer's (a canvas and WebGL context to draw on, for one). */
  readonly renderer?: Partial<ApplicationOptions>;
  /** Pixels per CSS pixel. @defaultValue `globalThis.devicePixelRatio`, else 1 */
  readonly devicePixelRatio?: number;
  /** Called once the renderer exists: a page puts the canvas in place. */
  attachCanvas?(canvas: unknown): void;
  /** The area the game fills now. */
  size(): HostSize;
  /** Calls `listener` when the size or the pixel ratio changes. */
  onResize?(listener: () => void): void;
  /** Calls `listener` with `true` when the game goes to the background, `false` when it is back. */
  onVisibility?(listener: (hidden: boolean) => void): void;
  /** Feeds keyboard and pointer events to the game's input; `toVirtual` converts host positions. */
  attachInput?(input: InputManager, toVirtual: (x: number, y: number) => Point): void;
  /** Where the canvas is in the host's coordinates (its top-left corner). @defaultValue (0, 0) */
  canvasOrigin?(): Point;
  /** Area free of notches and rounded corners, in host pixels, or `undefined` for all of it. */
  safeInsets?(): HostInsets | undefined;
  /** Window or tab title. */
  setTitle?(title: string): void;
  /** State shown to tools (`data-blacklight-*` attributes on a page). */
  setState?(key: 'state' | 'scene', value: string): void;
  /**
   * Keeps the game's clock running while it is in the background, for games that do not pause
   * there (`pauseOnBlur: false`). `tick` advances one frame.
   */
  keepRunningWhenHidden?(tick: () => void): void;
}

/**
 * The host of a web page: the game fills `mount`, follows its size and the page's visibility, and
 * reads the keyboard and pointer from the page. `createGame` makes one from `mount`.
 *
 * @example
 * ```ts
 * await createGame(config, { scenes, host: domHost(document.getElementById('game')!) });
 * ```
 */
export function domHost(mount: HTMLElement): GameHost {
  let canvasElement: HTMLCanvasElement | undefined;
  let safeProbe: HTMLElement | undefined;
  return {
    element: mount,
    attachCanvas(canvas) {
      canvasElement = canvas as HTMLCanvasElement;
      Object.assign(mount.style, {
        display: 'grid',
        placeItems: 'center',
        overflow: 'hidden',
        background: '#000',
      });
      canvasElement.style.display = 'block';
      mount.append(canvasElement);
    },
    size: () => ({ width: mount.clientWidth, height: mount.clientHeight }),
    onResize(listener) {
      new ResizeObserver(listener).observe(mount);
      matchMedia(`(resolution: ${globalThis.devicePixelRatio}dppx)`).addEventListener?.(
        'change',
        listener,
      );
    },
    onVisibility(listener) {
      document.addEventListener('visibilitychange', () => listener(document.hidden));
      window.addEventListener('blur', () => listener(true));
      window.addEventListener('focus', () => listener(false));
    },
    attachInput(input, toVirtual) {
      if (canvasElement) input.attach(canvasElement, toVirtual);
    },
    canvasOrigin() {
      const rect = canvasElement?.getBoundingClientRect();
      return { x: rect?.left ?? 0, y: rect?.top ?? 0 };
    },
    safeInsets() {
      if (!canvasElement) return undefined;
      if (!safeProbe) {
        safeProbe = document.createElement('div');
        safeProbe.style.cssText =
          'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
        document.body.append(safeProbe);
      }
      const style = getComputedStyle(safeProbe);
      const canvas = canvasElement.getBoundingClientRect();
      return {
        left: Math.max(0, parseFloat(style.paddingLeft) - canvas.left),
        top: Math.max(0, parseFloat(style.paddingTop) - canvas.top),
        right: Math.max(0, parseFloat(style.paddingRight) - (innerWidth - canvas.right)),
        bottom: Math.max(0, parseFloat(style.paddingBottom) - (innerHeight - canvas.bottom)),
      };
    },
    setTitle(title) {
      document.title = title;
    },
    setState(key, value) {
      mount.dataset[key === 'state' ? 'blacklightState' : 'blacklightScene'] = value;
    },
    keepRunningWhenHidden(tick) {
      // A browser stops animation frames in a hidden tab; a worker's timer is not throttled.
      if (typeof Worker === 'undefined' || typeof Blob === 'undefined') return;
      let timer: Worker | undefined;
      const url = URL.createObjectURL(
        new Blob(['setInterval(() => postMessage(0), 1000 / 60);'], { type: 'text/javascript' }),
      );
      document.addEventListener('visibilitychange', () => {
        timer?.terminate();
        timer = undefined;
        if (!document.hidden) return;
        timer = new Worker(url);
        timer.onmessage = tick;
      });
    },
  };
}

/** @internal The safe area in virtual pixels, from a host's insets. */
export function safeAreaOf(
  insets: { top: number; right: number; bottom: number; left: number } | undefined,
  v: { originX: number; originY: number; scale: number; canvasWidth: number; canvasHeight: number },
): Rect {
  const { top = 0, right = 0, bottom = 0, left = 0 } = insets ?? {};
  return {
    x: (left - v.originX) / v.scale,
    y: (top - v.originY) / v.scale,
    width: (v.canvasWidth - left - right) / v.scale,
    height: (v.canvasHeight - top - bottom) / v.scale,
  };
}
