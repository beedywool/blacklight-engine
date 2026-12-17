// What changes over the life of a particle, drawn from its birth to its death: a curve of sizes or
// of opacities, and a row of colors. Points are dragged, added with a click, removed with Delete.
import { colorOf } from '../../core/src/objects/particle-math';
import type { ColorPoint, CurvePoint } from '../../core/src/objects/particles';
import { h, slider, textInput, toast } from './common';
import { followPress } from './press';

const SVG = 'http://www.w3.org/2000/svg';
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const hundredth = (v: number) => Math.round(v * 100) / 100;

/** Share of a place from the left and from the top of an element. */
function within(element: HTMLElement, event: MouseEvent): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return {
    x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
    y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
  };
}

/** Where point `i` may go: the ends stay at the ends, the others between their neighbors. */
function room(points: readonly { at: number }[], i: number): [number, number] {
  if (i === 0) return [0, 0];
  if (i === points.length - 1) return [1, 1];
  return [points[i - 1]!.at + 0.01, points[i + 1]!.at - 0.01];
}

/** Points with one at each end. */
export function withEnds<P extends { at: number }>(points: readonly P[]): P[] {
  const out = points.map((p) => ({ ...p }));
  if (out[0]!.at > 0) out.unshift({ ...out[0]!, at: 0 });
  if (out.at(-1)!.at < 1) out.push({ ...out.at(-1)!, at: 1 });
  return out;
}

export interface CurveConfig {
  key: string;
  label: string;
  points: CurvePoint[];
  /** Value at the top. */
  max: number;
  format: (value: number) => string;
  onInput: (points: CurvePoint[]) => void;
  onChange: (points: CurvePoint[]) => void;
}

/** A value over the life of a particle. */
export function lifeCurve(config: CurveConfig): HTMLElement {
  const points = withEnds(config.points);
  const { max, format } = config;
  const shown = h('span', { class: 'num' });
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(SVG, 'polyline');
  svg.append(line);
  const plot = h('div', { class: 'life__plot' }, svg as unknown as Node);
  let grips: HTMLButtonElement[] = [];

  const draw = (named?: number) => {
    line.setAttribute(
      'points',
      points.map((p) => `${p.at * 100},${(1 - Math.min(1, p.value / max)) * 100}`).join(' '),
    );
    grips.forEach((grip, i) => {
      const p = points[i]!;
      grip.style.left = `${p.at * 100}%`;
      grip.style.top = `${(1 - Math.min(1, p.value / max)) * 100}%`;
      grip.setAttribute(
        'aria-label',
        `${config.label} at ${Math.round(p.at * 100)} %: ${format(p.value)}. Arrow keys move it, Delete removes it.`,
      );
    });
    const p = named === undefined ? undefined : points[named];
    shown.textContent = p
      ? `${format(p.value)} at ${Math.round(p.at * 100)} %`
      : `${format(points[0]!.value)} → ${format(points.at(-1)!.value)}`;
  };
  const put = (i: number, at: number, value: number) => {
    const [low, high] = room(points, i);
    points[i] = {
      at: hundredth(clamp(at, low, high)),
      value: hundredth(clamp(value, 0, max)),
    };
    draw(i);
    config.onInput(points);
  };
  const remove = (i: number) => {
    if (i === 0 || i === points.length - 1) return toast('The ends of a curve stay.');
    points.splice(i, 1);
    build();
    config.onChange(points);
  };
  const drag = (i: number, event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    grips[i]!.focus();
    followPress(
      event,
      {
        move: (e) => {
          const { x, y } = within(plot, e);
          put(i, x, (1 - y) * max);
        },
        end: () => {
          draw();
          config.onChange(points);
        },
      },
      1,
    );
  };
  const build = () => {
    for (const grip of grips) grip.remove();
    grips = points.map((_, i) =>
      h('button', {
        type: 'button',
        class: 'seq-grip',
        'data-key': `${config.key}:${i}`,
        onpointerdown: (event: PointerEvent) => drag(i, event),
        onkeydown: (event: KeyboardEvent) => {
          if (event.key === 'Delete' || event.key === 'Backspace') return remove(i);
          const way = {
            ArrowLeft: [-0.01, 0],
            ArrowRight: [0.01, 0],
            ArrowUp: [0, 0.02],
            ArrowDown: [0, -0.02],
          }[event.key];
          if (!way) return;
          event.preventDefault();
          put(i, points[i]!.at + way[0]!, points[i]!.value + way[1]! * max);
          config.onChange(points);
        },
      }),
    );
    plot.append(...grips);
    draw();
  };
  plot.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const { x, y } = within(plot, event);
    const i = points.findIndex((p) => p.at > x);
    if (i < 1) return;
    points.splice(i, 0, { at: hundredth(x), value: hundredth((1 - y) * max) });
    build();
    config.onInput(points);
    drag(i, event);
  });
  build();
  return h(
    'div',
    { class: 'life' },
    h('div', { class: 'slider__head' }, h('span', {}, config.label), shown),
    plot,
  );
}

// ——— Colors ———

const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

function toHsv(color: number): [number, number, number] {
  const [r, g, b] = [(color >> 16) & 255, (color >> 8) & 255, color & 255].map((v) => v / 255) as [
    number,
    number,
    number,
  ];
  const top = Math.max(r, g, b);
  const span = top - Math.min(r, g, b);
  const hue =
    span === 0
      ? 0
      : top === r
        ? ((g - b) / span + 6) % 6
        : top === g
          ? (b - r) / span + 2
          : (r - g) / span + 4;
  return [Math.round(hue * 60), Math.round(top ? (span / top) * 100 : 0), Math.round(top * 100)];
}

function fromHsv([hue, saturation, value]: [number, number, number]): number {
  const channel = (n: number) => {
    const k = (n + hue / 60) % 6;
    const v = value / 100;
    return Math.round((v - v * (saturation / 100) * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return (channel(5) << 16) | (channel(3) << 8) | channel(1);
}

/** The tint over the life of a particle, and the fields of the color picked. */
export function lifeColors(config: {
  key: string;
  points: ColorPoint[];
  /** Color the fields are of. */
  selected: number;
  onSelect: (index: number) => void;
  onInput: (points: ColorPoint[]) => void;
  onChange: (points: ColorPoint[]) => void;
}): HTMLElement {
  const points = withEnds(config.points);
  const index = Math.min(config.selected, points.length - 1);
  const plot = h('div', { class: 'life__plot life__plot--colors' });
  const strip = h('div', { class: 'life__strip' });
  const fields = h('div', { class: 'stack stack--tight' });
  const grips = points.map((_, i) =>
    h('button', {
      type: 'button',
      class: `seq-grip life__stop${i === index ? ' selected' : ''}`,
      'data-key': `${config.key}:${i}`,
      onpointerdown: (event: PointerEvent) => {
        event.preventDefault();
        event.stopPropagation();
        grips[i]!.focus();
        followPress(event, {
          move: (e) => {
            const [low, high] = room(points, i);
            points[i]!.at = hundredth(clamp(within(plot, e).x, low, high));
            draw();
            config.onInput(points);
          },
          end: (moved) => (moved ? config.onChange(points) : config.onSelect(i)),
        });
      },
      onclick: (event: MouseEvent) => event.detail === 0 && config.onSelect(i),
      onkeydown: (event: KeyboardEvent) => {
        if (event.key !== 'Delete' && event.key !== 'Backspace') return;
        if (i === 0 || i === points.length - 1) return toast('The first and last colors stay.');
        points.splice(i, 1);
        config.onSelect(i - 1);
        config.onChange(points);
      },
    }),
  );
  const draw = () => {
    strip.style.background = `linear-gradient(to right, ${points
      .map((p) => `${hex(colorOf(p.color))} ${p.at * 100}%`)
      .join()})`;
    grips.forEach((grip, i) => {
      const p = points[i]!;
      const color = hex(colorOf(p.color));
      grip.style.left = `${p.at * 100}%`;
      grip.style.top = '50%';
      grip.style.setProperty('--stop', color);
      grip.setAttribute(
        'aria-label',
        `Color ${color} at ${Math.round(p.at * 100)} %. Enter edits it, Delete removes it.`,
      );
    });
  };
  plot.append(strip, ...grips);
  plot.addEventListener('click', (event) => {
    if (event.target !== plot && event.target !== strip) return;
    const { x } = within(plot, event);
    const i = points.findIndex((p) => p.at > x);
    if (i < 1) return;
    points.splice(i, 0, { at: hundredth(x), color: points[i - 1]!.color });
    config.onSelect(i);
    config.onChange(points);
  });
  const hsv = toHsv(colorOf(points[index]!.color));
  const input = textInput(`${config.key}:hex`, hex(colorOf(points[index]!.color)), (text) => {
    try {
      const typed = text.trim();
      const color = colorOf(typed.startsWith('#') ? typed : `#${typed}`);
      points[index]!.color = hex(color);
      config.onChange(points);
    } catch {
      toast(`"${text}" is not a color: write it as #ff8800.`, true);
      input.value = hex(colorOf(points[index]!.color));
    }
  });
  const part = (i: 0 | 1 | 2, label: string, max: number, unit: string) =>
    slider({
      key: `${config.key}:${label}`,
      label,
      value: hsv[i],
      min: 0,
      max,
      format: (v) => `${v}${unit}`,
      onInput: (v) => {
        hsv[i] = v;
        points[index]!.color = hex(fromHsv(hsv));
        input.value = String(points[index]!.color);
        draw();
        config.onInput(points);
      },
      onChange: () => config.onChange(points),
    });
  fields.append(
    h('label', { class: 'tf' }, h('span', { class: 'lbl' }, `Color ${index + 1}`), input),
    part(0, 'Hue', 359, '°'),
    part(1, 'Saturation', 100, ' %'),
    part(2, 'Brightness', 100, ' %'),
  );
  draw();
  return h(
    'div',
    { class: 'life' },
    h('div', { class: 'slider__head' }, h('span', {}, 'Color over its life')),
    plot,
    fields,
  );
}
