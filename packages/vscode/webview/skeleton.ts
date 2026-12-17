// Preview of a character made of bones: the page poses it with the code the game uses, and draws
// it on a canvas. Animations, skins, blending and aims are tried here; the file is not changed.
import { SkeletonPlayer } from '../../skeletal/src/player';
import { multiply, apply } from '../../skeletal/src/matrix';
import {
  attachmentOf,
  corners,
  resetPose,
  restPose,
  solve,
  type Pose,
} from '../../skeletal/src/pose';
import { COLOR, prepare, type ReadyAttachment, type Skeleton } from '../../skeletal/src/skeleton';
import type { SkeletonPart } from '../../skeletal/src/format';
import type { SkeletonState } from '../src/editors/skeleton';
import {
  button,
  connect,
  group,
  h,
  icon,
  iconButton,
  keepFocus,
  memory,
  note,
  pageTitle,
  select,
  send,
  slider,
  switchRow,
} from './common';
import type { Rect, View } from './scene-geometry';
import { stage } from './stage';
import { colors, FONT, head } from './tilemap-store';

const NONE = '';
const ui = memory({
  animation: NONE,
  over: NONE,
  skins: [] as string[],
  bones: false,
  blend: 150,
  speed: 1,
  aim: NONE,
});
let state: SkeletonState | undefined;
let data: Skeleton | undefined;
let player: SkeletonPlayer | undefined;
let pose: Pose | undefined;
let world = new Float64Array(0);
let picture: HTMLImageElement | undefined;
let box: Rect | undefined;
let playing = true;
let last = 0;
/** Point the chosen bone aims at. */
let goal: { x: number; y: number } | undefined;

const title = h('h1', {}, 'Skeleton');
const file = h('span', { class: 'muted ellipsis' });
const errorBox = h('section', { class: 'card scene-error', role: 'alert', hidden: true });
const toolbar = h('div', { class: 'toolbar' });
const time = h('div', {});
const view = stage({
  label: 'The character',
  bounds: () => box,
  draw,
  onDrag(at) {
    if (ui.aim === NONE) return false;
    goal = at;
    view.redraw();
    return true;
  },
});
const about = h('div', { role: 'status' });
const heard = h('div', {});
const side = h('section', { class: 'card' });
const facts = h('section', { class: 'card' });
const layout = h(
  'div',
  { class: 'scene-layout procgen-layout' },
  h('div', { class: 'scene-left' }, side, facts),
  h(
    'div',
    { class: 'scene-center' },
    view.element,
    time,
    h('div', { class: 'muted scene-footer' }, about, heard),
  ),
);
document.getElementById('app')!.replaceChildren(pageTitle(title, file), errorBox, toolbar, layout);

// ——— The character ———

function load(): void {
  if (!state?.skeleton) return;
  data = prepare(state.skeleton);
  pose = restPose(data);
  world = new Float64Array(data.parents.length * 6);
  player = new SkeletonPlayer(
    data,
    {
      event: (event) => (heard.textContent = `Event: ${event}`),
      end: (name) => {
        // Here an animation that ends starts again, or nobody sees it move.
        if (name === ui.animation) player!.play(name, { restart: true, blend: 0, speed: ui.speed });
      },
    },
    { base: restPose(data), target: restPose(data) },
  );
  const names = Object.keys(state.skeleton.animations ?? {});
  if (!names.includes(ui.animation)) ui.animation = names[0] ?? NONE;
  if (!names.includes(ui.over)) ui.over = NONE;
  if (!data.bones.has(ui.aim)) ui.aim = NONE;
  ui.skins = ui.skins.filter((skin) => data!.skins.has(skin));
  if (ui.animation) player.play(ui.animation, { blend: 0, speed: ui.speed });
  if (ui.over) player.play(ui.over, { layer: 1, blend: 0, speed: ui.speed });
  box = reach();
}

/** Room every animation needs, so the view does not jump from one to the next. */
function reach(): Rect | undefined {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  const keep = player!.save();
  for (const [name, animation] of [
    ['', undefined],
    ...Object.entries(data!.file.animations ?? {}),
  ] as const)
    for (let i = 0; i < (animation ? 6 : 1); i++) {
      if (animation)
        player!.load([
          [
            0,
            {
              entries: [
                {
                  name,
                  time: (animation.duration * i) / 6,
                  speed: 1,
                  blend: 0,
                  faded: 0,
                  ended: false,
                  fresh: false,
                },
              ],
              queue: [],
            },
          ],
        ]);
      else player!.load([]);
      place();
      pose!.shown.forEach((_, slot) => {
        const attachment = attachmentOf(data!, ui.skins, slot, pose!.shown);
        if (!attachment || attachment.type === 'box') return;
        for (const p of outline(slot, attachment)) {
          left = Math.min(left, p.x);
          right = Math.max(right, p.x);
          top = Math.min(top, p.y);
          bottom = Math.max(bottom, p.y);
        }
      });
    }
  player!.load(keep);
  if (!(right > left)) return { x: -50, y: -50, width: 100, height: 100 };
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function place(): void {
  resetPose(data!, pose!);
  player!.apply(pose!);
  const goals = new Map(goal && ui.aim ? [[ui.aim, goal]] : []);
  solve(data!, pose!, world, goals);
}

const m = new Float64Array(6);
const partOf = (attachment: ReadyAttachment): SkeletonPart =>
  data!.file.parts[attachment.def.part ?? attachment.name]!;

/** Corners of what a slot shows. */
function outline(slot: number, attachment: ReadyAttachment): { x: number; y: number }[] {
  if (attachment.type !== 'image') {
    const at: number[] = [];
    corners(data!, slot, attachment, pose!, world, at);
    return Array.from({ length: at.length / 2 }, (_, i) => ({ x: at[i * 2]!, y: at[i * 2 + 1]! }));
  }
  const part = partOf(attachment);
  const { width, height } = part.trim ?? part;
  const [px = 0.5, py = 0.5] = attachment.def.pivot ?? [];
  multiply(m, 0, world, data!.ready[slot]!.bone * 6, attachment.matrix, 0);
  return [
    [-px, -py],
    [1 - px, -py],
    [1 - px, 1 - py],
    [-px, 1 - py],
  ].map(([u, v]) => apply(m, 0, u! * width, v! * height));
}

// ——— Drawing ———

function draw(ctx: CanvasRenderingContext2D, v: View): boolean {
  if (!data || !pose || !player) return false;
  const now = performance.now();
  if (playing && last) player.advance(Math.min(100, now - last), () => ui.blend);
  last = playing ? now : 0;
  place();
  const c = colors();
  // The ground, at the height of the character's origin.
  ctx.strokeStyle = c.line;
  ctx.lineWidth = 1 / v.zoom;
  ctx.beginPath();
  ctx.moveTo(box!.x - box!.width, 0);
  ctx.lineTo(box!.x + box!.width * 2, 0);
  ctx.stroke();
  if (picture?.complete && picture.naturalWidth)
    for (const slot of pose.order) {
      const attachment = attachmentOf(data, ui.skins, slot, pose.shown);
      if (!attachment || attachment.type === 'box') continue;
      ctx.globalAlpha = pose.colors[slot * COLOR + 3]!;
      const blend = data.ready[slot]!.def.blend;
      ctx.globalCompositeOperation =
        blend === 'add'
          ? 'lighter'
          : blend === 'multiply' || blend === 'screen'
            ? blend
            : 'source-over';
      if (attachment.type === 'image') drawImage(ctx, slot, attachment);
      else drawMesh(ctx, slot, attachment);
    }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  drawBoxes(ctx, v);
  if (ui.bones) drawBones(ctx, v);
  if (goal && ui.aim) {
    ctx.beginPath();
    ctx.arc(goal.x, goal.y, 6 / v.zoom, 0, Math.PI * 2);
    ctx.lineWidth = 2 / v.zoom;
    ctx.strokeStyle = c.mark;
    ctx.stroke();
  }
  showTime();
  return playing;
}

let tinted: HTMLCanvasElement | undefined;
/** A part with the color of its slot: canvases have no tint. */
function source(
  slot: number,
  part: SkeletonPart,
): { image: CanvasImageSource; x: number; y: number } {
  const tint = [0, 1, 2].map((i) => Math.round(pose!.colors[slot * COLOR + i]! * 255));
  if (tint.every((v) => v === 255)) return { image: picture!, x: part.x, y: part.y };
  const [w, height] = part.rotated ? [part.height, part.width] : [part.width, part.height];
  tinted ??= document.createElement('canvas');
  tinted.width = Math.max(1, w);
  tinted.height = Math.max(1, height);
  const ctx = tinted.getContext('2d')!;
  ctx.drawImage(picture!, part.x, part.y, w, height, 0, 0, w, height);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = `rgb(${tint.join()})`;
  ctx.fillRect(0, 0, w, height);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(picture!, part.x, part.y, w, height, 0, 0, w, height);
  return { image: tinted, x: 0, y: 0 };
}

function drawImage(ctx: CanvasRenderingContext2D, slot: number, attachment: ReadyAttachment): void {
  const part = partOf(attachment);
  const whole = part.trim ?? { x: 0, y: 0, width: part.width, height: part.height };
  const [px = 0.5, py = 0.5] = attachment.def.pivot ?? [];
  multiply(m, 0, world, data!.ready[slot]!.bone * 6, attachment.matrix, 0);
  ctx.save();
  ctx.transform(m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!);
  ctx.translate(whole.x - px * whole.width, whole.y - py * whole.height);
  const { image, x, y } = source(slot, part);
  if (part.rotated) {
    ctx.transform(0, -1, 1, 0, 0, part.height);
    ctx.drawImage(image, x, y, part.height, part.width, 0, 0, part.height, part.width);
  } else ctx.drawImage(image, x, y, part.width, part.height, 0, 0, part.width, part.height);
  ctx.restore();
}

/** Each triangle is the picture seen through the transform that takes its corners there. */
function drawMesh(ctx: CanvasRenderingContext2D, slot: number, attachment: ReadyAttachment): void {
  const part = partOf(attachment);
  const { uvs, triangles } = attachment.def;
  const at: number[] = [];
  corners(data!, slot, attachment, pose!, world, at);
  const { image, x, y } = source(slot, part);
  const { width, height } = part.trim ?? part;
  const [cut, cutY] = part.trim ? [part.trim.x, part.trim.y] : [0, 0];
  for (let i = 0; i < triangles!.length; i += 3) {
    const [a, b, d] = [triangles![i]! * 2, triangles![i + 1]! * 2, triangles![i + 2]! * 2];
    const u = [a, b, d].map((n) => uvs![n]! * width - cut);
    const w = [a, b, d].map((n) => uvs![n + 1]! * height - cutY);
    const det = (u[1]! - u[0]!) * (w[2]! - w[0]!) - (u[2]! - u[0]!) * (w[1]! - w[0]!);
    if (Math.abs(det) < 1e-9) continue;
    const solveFor = (o: 0 | 1) => {
      const [p, q, r] = [at[a + o]!, at[b + o]!, at[d + o]!];
      const along = ((q - p) * (w[2]! - w[0]!) - (r - p) * (w[1]! - w[0]!)) / det;
      const down = ((r - p) * (u[1]! - u[0]!) - (q - p) * (u[2]! - u[0]!)) / det;
      return [along, down, p - along * u[0]! - down * w[0]!] as const;
    };
    const [xu, xw, x0] = solveFor(0);
    const [yu, yw, y0] = solveFor(1);
    // A little larger than the triangle, or thin lines show between two of them.
    const mx = (at[a]! + at[b]! + at[d]!) / 3;
    const my = (at[a + 1]! + at[b + 1]! + at[d + 1]!) / 3;
    ctx.save();
    ctx.beginPath();
    for (const n of [a, b, d]) {
      const far = Math.hypot(at[n]! - mx, at[n + 1]! - my) || 1;
      ctx.lineTo(
        at[n]! + ((at[n]! - mx) / far) * 0.6,
        at[n + 1]! + ((at[n + 1]! - my) / far) * 0.6,
      );
    }
    ctx.clip();
    ctx.transform(xu, yu, xw, yw, x0, y0);
    ctx.drawImage(image, x, y, part.width, part.height, 0, 0, part.width, part.height);
    ctx.restore();
  }
}

function drawBoxes(ctx: CanvasRenderingContext2D, v: View): void {
  ctx.strokeStyle = colors().mark;
  ctx.lineWidth = 1.5 / v.zoom;
  ctx.setLineDash([4 / v.zoom, 4 / v.zoom]);
  pose!.shown.forEach((_, slot) => {
    const attachment = attachmentOf(data!, ui.skins, slot, pose!.shown);
    if (attachment?.type !== 'box') return;
    ctx.beginPath();
    for (const p of outline(slot, attachment)) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    ctx.stroke();
  });
  ctx.setLineDash([]);
}

function drawBones(ctx: CanvasRenderingContext2D, v: View): void {
  const c = colors();
  const px = 1 / v.zoom;
  const { pointer } = view;
  let named: { name: string; x: number; y: number } | undefined;
  data!.file.bones.forEach((bone, i) => {
    const at = { x: world[i * 6 + 4]!, y: world[i * 6 + 5]! };
    const end = apply(world, i * 6, bone.length ?? 0, 0);
    for (const [color, width] of [
      [c.onMark, 4],
      [c.mark, 2],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = width * px;
      ctx.beginPath();
      ctx.moveTo(at.x, at.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(at.x, at.y, (width + 1) * px, 0, Math.PI * 2);
      ctx.fill();
    }
    if (pointer && Math.hypot(pointer.x - at.x, pointer.y - at.y) < 9 * px)
      named = { name: bone.name, ...at };
  });
  if (!named) return;
  ctx.font = `600 ${12 * px}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.lineWidth = 4 * px;
  ctx.strokeStyle = c.onMark;
  ctx.fillStyle = c.mark;
  ctx.strokeText(named.name, named.x, named.y - 12 * px);
  ctx.fillText(named.name, named.x, named.y - 12 * px);
}

// ——— Panels ———

let scrub: ReturnType<typeof slider> | undefined;
let scrubbed = '';
function showTime(): void {
  const duration = data!.file.animations?.[ui.animation]?.duration ?? 0;
  const key = `${ui.animation} ${duration}`;
  if (key !== scrubbed) {
    scrubbed = key;
    scrub = duration
      ? slider({
          key: 'time',
          label: 'Time',
          value: 0,
          min: 0,
          max: duration,
          format: (v) => `${Math.round(v)} / ${Math.round(duration)} ms`,
          onInput: (v) => {
            setPlaying(false);
            player!.current()!.time = v;
            view.redraw();
          },
        })
      : undefined;
    time.replaceChildren(...(scrub ? [scrub] : []));
  }
  scrub?.set(Math.round(player!.current()?.time ?? 0));
}

function setPlaying(on: boolean): void {
  if (playing === on) return;
  playing = on;
  last = 0;
  keepFocus(toolbar, () => toolbar.replaceChildren(...tools()));
  view.redraw();
}

function build(): void {
  if (!state) return;
  file.textContent = state.file;
  errorBox.hidden = !state.error;
  if (state.error)
    errorBox.replaceChildren(
      h('p', {}, icon('error'), h('span', {}, state.error)),
      button('Open as JSON', () => send('openText'), { icon: 'data_object' }),
    );
  layout.hidden = toolbar.hidden = !data || !state.skeleton;
  if (!data || !state.skeleton) return;
  keepFocus(toolbar, () => toolbar.replaceChildren(...tools()));
  keepFocus(side, () => side.replaceChildren(...options()));
  keepFocus(facts, () => facts.replaceChildren(...about_()));
  const { bones, slots } = state.skeleton;
  about.textContent = `${bones.length} bones · ${slots.length} slots`;
}

const animations = () => Object.keys(data!.file.animations ?? {});
const choice = (value: string) => ({ value, label: value });

function tools(): HTMLElement[] {
  return [
    ...(animations().length
      ? [
          group(
            'Playback',
            iconButton(
              playing ? 'pause' : 'play_arrow',
              playing ? 'Pause' : 'Play',
              () => setPlaying(!playing),
              {
                attrs: { 'data-key': 'play' },
              },
            ),
            iconButton(
              'replay',
              'From the beginning',
              () => {
                player!.play(ui.animation, { restart: true, blend: 0, speed: ui.speed });
                setPlaying(true);
              },
              { attrs: { 'data-key': 'replay' } },
            ),
          ),
          select({
            key: 'animation',
            label: 'Animation',
            compact: true,
            options: animations().map(choice),
            value: ui.animation,
            onChange: (name) => {
              ui.animation = name;
              player!.play(name, { blend: ui.blend, speed: ui.speed });
              setPlaying(true);
              build();
            },
          }),
        ]
      : []),
    ...((state!.characters?.length ?? 0) > 1
      ? [
          select({
            key: 'character',
            label: 'Character',
            compact: true,
            options: state!.characters!.map(choice),
            value: state!.character!,
            onChange: (name) => send('character', { name }),
          }),
        ]
      : []),
    group(
      'Show',
      iconButton(
        'polyline',
        'Bones',
        () => {
          ui.bones = !ui.bones;
          build();
          view.redraw();
        },
        { pressed: ui.bones, attrs: { 'data-key': 'bones' } },
      ),
      iconButton('fit_screen', 'Fit the character (0)', () => view.fit(), {
        attrs: { 'data-key': 'fit' },
      }),
    ),
  ];
}

function options(): Node[] {
  const skins = [...data!.skins.keys()].filter((skin) => skin !== 'default');
  return [
    head('tune', 'Try'),
    h(
      'div',
      { class: 'stack' },
      animations().length > 1 &&
        slider({
          key: 'blend',
          label: 'Blend between animations',
          value: ui.blend,
          min: 0,
          max: 600,
          step: 10,
          format: (v) => `${v} ms`,
          onChange: (v) => (ui.blend = v),
        }),
      animations().length > 0 &&
        slider({
          key: 'speed',
          label: 'Speed',
          value: ui.speed,
          min: 0.1,
          max: 3,
          step: 0.1,
          format: (v) => `× ${v.toFixed(1)}`,
          onInput: (v) => {
            ui.speed = v;
            for (const layer of [0, 1]) {
              const entry = player!.current(layer);
              if (entry) entry.speed = v;
            }
          },
        }),
      animations().length > 1 &&
        select({
          key: 'over',
          label: 'Another animation over it',
          hint: 'On layer 1, for the bones it moves',
          options: [{ value: NONE, label: 'None' }, ...animations().map(choice)],
          value: ui.over,
          onChange: (name) => {
            ui.over = name;
            if (name)
              player!.play(name, { layer: 1, blend: ui.blend, speed: ui.speed, restart: true });
            else player!.stop(1, ui.blend);
            view.redraw();
          },
        }),
      select({
        key: 'aim',
        label: 'Bone that aims',
        hint: ui.aim ? 'Drag in the picture to move its target' : undefined,
        options: [{ value: NONE, label: 'None' }, ...data!.file.bones.map((b) => choice(b.name))],
        value: ui.aim,
        onChange: (name) => {
          ui.aim = name;
          goal = undefined;
          build();
          view.redraw();
        },
      }),
      skins.length > 0 &&
        h(
          'div',
          { class: 'linked' },
          skins.map((skin) =>
            switchRow({
              key: `skin:${skin}`,
              label: skin,
              checked: ui.skins.includes(skin),
              onChange: (on) => {
                ui.skins = on ? [...ui.skins, skin] : ui.skins.filter((s) => s !== skin);
                view.redraw();
              },
            }),
          ),
        ),
    ),
  ];
}

function about_(): Node[] {
  const events = new Set(
    Object.values(data!.file.animations ?? {}).flatMap((a) => (a.events ?? []).map((e) => e.name)),
  );
  const boxes = data!.file.slots.filter((slot) =>
    Object.values(data!.file.skins).some((skin) =>
      Object.values(skin[slot.name] ?? {}).some(
        (a) => a.type === 'box' && a.vertices?.some(Boolean),
      ),
    ),
  );
  const rows: [string, string][] = [
    ['Events', [...events].join(', ')],
    ['Hit boxes', boxes.map((slot) => slot.name).join(', ')],
    ['Image', data!.file.image],
  ];
  return [
    head('category', 'In the file'),
    h(
      'dl',
      { class: 'skeleton-facts' },
      rows.filter(([, v]) => v).map(([k, v]) => [h('dt', { class: 'muted' }, k), h('dd', {}, v)]),
    ),
    ...(state!.warnings?.length ? [note('warning', state!.warnings.join('\n'))] : []),
  ];
}

connect<SkeletonState>((next) => {
  const same = JSON.stringify(next.skeleton) === JSON.stringify(state?.skeleton);
  state = next;
  if (!same) {
    try {
      load();
    } catch (error) {
      state = { ...next, skeleton: undefined, error: (error as Error).message };
    }
    view.fit();
  }
  if (next.image && picture?.src !== next.image) {
    picture = new Image();
    picture.onload = () => view.redraw();
    picture.src = next.image;
  }
  build();
  view.redraw();
});
