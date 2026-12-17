// The curve between two keys: its name, and for a cubic bezier two handles to drag.
import { curveOf, easePath, type SequenceEase } from '../src/core/sequence';
import { h, select } from './common';
import { followPress } from './press';

const EASES: SequenceEase[] = [
  'linear',
  'easeIn',
  'easeOut',
  'easeInOut',
  'backIn',
  'backOut',
  'backInOut',
  'circIn',
  'circOut',
  'circInOut',
  'anticipate',
  'hold',
];

const SVG = 'http://www.w3.org/2000/svg';
function svg(tag: string, attrs: Record<string, string | number>): SVGElement {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

/** The curve between this key and the next: a name, or two handles to drag. */
export function easeFields(
  ease: SequenceEase | undefined,
  onChange: (ease: SequenceEase) => void,
  mixed = false,
): HTMLElement {
  const name = Array.isArray(ease) ? 'custom' : (ease ?? 'easeInOut');
  return h(
    'div',
    { class: 'stack stack--tight' },
    select({
      key: 'ease',
      label: 'Curve to the next key',
      options: [
        ...EASES.map((e) => ({ value: e as string, label: e as string })),
        { value: 'custom', label: 'custom' },
      ],
      value: mixed ? '' : name,
      placeholder: 'several',
      onChange: (value) =>
        onChange(
          value === 'custom'
            ? ([...(curveOf(ease ?? 'easeInOut') ?? [0.4, 0, 0.6, 1])] as SequenceEase)
            : (value as SequenceEase),
        ),
    }),
    !mixed && curve(ease, onChange),
  );
}

function curve(
  ease: SequenceEase | undefined,
  onChange: (ease: SequenceEase) => void,
): HTMLElement {
  const W = 200;
  const H = 160;
  // The box of 0 to 1 leaves room for curves that go past it.
  const x = (v: number) => 16 + v * (W - 32);
  const y = (v: number) => H - 40 - v * (H - 80);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Easing curve' });
  const line = svg('path', { class: 'seq-curve-line', fill: 'none' });
  const draw = (e: SequenceEase | undefined) =>
    line.setAttribute(
      'd',
      easePath(e)
        .map(([a, b], i) => `${i ? 'L' : 'M'}${x(a).toFixed(1)} ${y(b).toFixed(1)}`)
        .join(''),
    );
  draw(ease);
  root.append(
    svg('rect', {
      class: 'seq-curve-box',
      x: x(0),
      y: y(1),
      width: x(1) - x(0),
      height: y(0) - y(1),
    }),
    line,
  );
  const points = curveOf(ease ?? 'easeInOut');
  const wrap = h('div', { class: 'seq-curve' }, root as unknown as Node);
  if (!points) return wrap;
  const value = [...points] as [number, number, number, number];
  const arms = [0, 1].map((i) => svg('line', { class: 'seq-curve-arm', x1: x(i), y1: y(i) }));
  const move = () =>
    grips.forEach((grip, i) => {
      const [a, b] = [value[i * 2]!, value[i * 2 + 1]!];
      grip.style.left = `${(x(a) / W) * 100}%`;
      grip.style.top = `${(y(b) / H) * 100}%`;
      arms[i]!.setAttribute('x2', String(x(a)));
      arms[i]!.setAttribute('y2', String(y(b)));
    });
  const put = (i: number, a: number, b: number) => {
    value[i * 2] = Math.round(Math.min(1, Math.max(0, a)) * 100) / 100;
    value[i * 2 + 1] = Math.round(Math.min(1.5, Math.max(-0.5, b)) * 100) / 100;
    move();
    draw(value);
  };
  const grips = [0, 1].map((i) =>
    h('button', {
      type: 'button',
      class: 'seq-grip',
      'aria-label': `${i === 0 ? 'Start' : 'End'} of the curve: arrow keys move it`,
      'data-key': `grip:${i}`,
      onkeydown: (event: KeyboardEvent) => {
        const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[
          event.key
        ];
        if (!way) return;
        event.preventDefault();
        const by = event.shiftKey ? 0.1 : 0.02;
        put(i, value[i * 2]! + way[0]! * by, value[i * 2 + 1]! + way[1]! * by);
        onChange([...value]);
      },
      onpointerdown: (event: PointerEvent) => {
        if (event.button !== 0) return;
        event.preventDefault();
        grips[i]!.focus();
        const box = root.getBoundingClientRect();
        followPress(
          event,
          {
            move: (e) =>
              put(
                i,
                (((e.clientX - box.left) / box.width) * W - 16) / (W - 32),
                (H - 40 - ((e.clientY - box.top) / box.height) * H) / (H - 80),
              ),
            end: (moved, kept) => {
              if (moved && kept) onChange([...value]);
              else if (moved) {
                value.splice(0, 4, ...points);
                move();
                draw(value);
              }
            },
          },
          1,
        );
      },
    }),
  );
  root.append(...arms);
  wrap.append(...grips);
  move();
  return wrap;
}
