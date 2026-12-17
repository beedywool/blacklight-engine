// A canvas to look at: it fills its place, follows the screen's density, and moves and zooms with
// the pointer, the wheel and the keyboard.
import { h } from './common';
import { fitView, toWorld, zoomAt, type Point, type Rect, type View } from './scene-geometry';
import { colors } from './tilemap-store';

export interface Stage {
  /** Element to place in the page. */
  element: HTMLElement;
  canvas: HTMLCanvasElement;
  /** Draws again at the next frame. */
  redraw(): void;
  /** Shows everything again. */
  fit(): void;
  /** Pointer in the world, while it is over the canvas. */
  pointer: Point | undefined;
}

/**
 * @param bounds - What `fit()` shows.
 * @param draw - Draws the world: the canvas is already moved and zoomed. Returns `true` to be
 * called again at the next frame.
 */
export function stage(config: {
  label: string;
  bounds: () => Rect | undefined;
  draw: (
    ctx: CanvasRenderingContext2D,
    view: View,
    size: { width: number; height: number },
  ) => boolean;
  /** Drags with the first button are the page's; the others move the view. */
  onDrag?: (at: Point, phase: 'start' | 'move' | 'end') => boolean;
}): Stage {
  const canvas = h('canvas', {
    class: 'scene-canvas',
    tabindex: 0,
    role: 'img',
    'data-key': 'stage',
    'aria-label': config.label,
  });
  const element = h('div', { class: 'scene-stage' }, canvas);
  let view: View | undefined;
  let touched = false;
  let size = { width: 0, height: 0 };
  let frame = 0;
  const self: Stage = { element, canvas, redraw, fit, pointer: undefined };

  function redraw(): void {
    frame ||= requestAnimationFrame(paint);
  }
  function fit(): void {
    touched = false;
    view = undefined;
    redraw();
  }
  function paint(): void {
    frame = 0;
    const ctx = canvas.getContext('2d');
    if (!ctx || size.width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const [w, height] = [Math.round(size.width * dpr), Math.round(size.height * dpr)];
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== height) canvas.height = height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = colors().stage;
    ctx.fillRect(0, 0, size.width, size.height);
    const bounds = config.bounds();
    if (!view && bounds) view = fitView(bounds, size.width, size.height);
    if (!view) return;
    ctx.setTransform(
      dpr * view.zoom,
      0,
      0,
      dpr * view.zoom,
      -view.x * view.zoom * dpr,
      -view.y * view.zoom * dpr,
    );
    if (config.draw(ctx, view, size)) redraw();
  }

  const local = (event: MouseEvent): Point => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  let pan: { start: Point; x: number; y: number } | undefined;
  let dragging = false;
  canvas.addEventListener('pointerdown', (event) => {
    if (!view) return;
    canvas.setPointerCapture(event.pointerId);
    const at = local(event);
    if (event.button === 0 && config.onDrag?.(toWorld(view, at), 'start')) dragging = true;
    else pan = { start: at, x: view.x, y: view.y };
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!view) return;
    const at = local(event);
    self.pointer = toWorld(view, at);
    if (dragging) config.onDrag!(self.pointer, 'move');
    else if (pan) {
      touched = true;
      view = {
        zoom: view.zoom,
        x: pan.x - (at.x - pan.start.x) / view.zoom,
        y: pan.y - (at.y - pan.start.y) / view.zoom,
      };
    }
    redraw();
  });
  for (const type of ['pointerup', 'pointercancel'] as const)
    canvas.addEventListener(type, () => {
      if (dragging && self.pointer) config.onDrag!(self.pointer, 'end');
      dragging = false;
      pan = undefined;
    });
  canvas.addEventListener('pointerleave', () => {
    self.pointer = undefined;
    redraw();
  });
  const zoom = (by: number, around: Point = { x: size.width / 2, y: size.height / 2 }) => {
    if (!view) return;
    touched = true;
    view = zoomAt(view, around, by);
    redraw();
  };
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * 0.0015), local(event));
    },
    { passive: false },
  );
  canvas.addEventListener('keydown', (event) => {
    const { key } = event;
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    if (by && view) {
      touched = true;
      view = {
        ...view,
        x: view.x + (by[0]! * 40) / view.zoom,
        y: view.y + (by[1]! * 40) / view.zoom,
      };
      redraw();
    } else if (key === '+' || key === '=') zoom(1.25);
    else if (key === '-') zoom(0.8);
    else if (key === '0') fit();
    else return;
    event.preventDefault();
  });
  new ResizeObserver(() => {
    const rect = element.getBoundingClientRect();
    size = {
      width: Math.max(1, Math.floor(rect.width)),
      height: Math.max(1, Math.floor(rect.height)),
    };
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    if (!touched) view = undefined;
    redraw();
  }).observe(element);
  return self;
}
