// The tileset side of the tile map editor: the picker, and under it what the selected tiles do,
// the terrains, and the tileset itself.
import { cleanMask, masksOf, missingMasks, NEIGHBORS, tilesInMaskOrder } from '../src/core/terrain';
import {
  nextFirstTile,
  type CornerMode,
  type Terrain,
  type TilePatch,
  type Tileset,
} from '../src/core/tilemap';
import {
  button,
  fold,
  group,
  h,
  icon,
  iconButton,
  keepFocus,
  segmented,
  select as menu,
  tabs,
  textInput,
  tip,
  toast,
} from './common';
import { num, propertyFields } from './tilemap-fields';
import {
  change,
  collision,
  colors,
  edit,
  firstTile,
  head,
  layer,
  map,
  nodes,
  ONE_WAY,
  page,
  picture,
  SOLID,
  store,
  TERRAIN_COLORS,
  terrainColor,
  tileset,
  tilesets,
  ui,
} from './tilemap-store';

// ——— Picker ———

const canvas = h('canvas', {
  class: 'tiles-canvas',
  tabindex: 0,
  role: 'application',
  'data-key': 'tiles',
  'aria-label': 'Tileset: arrows choose a tile, Shift extends the choice',
});
const scroller = h('div', { class: 'tiles-scroll checker' }, canvas);
let zoom = 1;
/** Ends of the rectangle being chosen, by tile number. */
let anchor = 1;
let end = 1;
let dragging: 'pick' | 'mark' | undefined;
/** Masks changed by the drag in progress. */
let marks: Map<number, number | undefined> | undefined;
let markOn = true;

const sheet = () => map.sheets[ui.tileset];

/** Chooses tiles of the tileset to paint with. */
export function choose(tiles: number[], columns = tiles.length): void {
  const first = firstTile();
  ui.tiles = tiles;
  ui.stamp = {
    columns,
    rows: Math.max(1, Math.round(tiles.length / columns)),
    tiles: tiles.map((t) => first + t - 1),
  };
  ui.terrain = ui.marking ? ui.terrain : '';
  if (layer()?.type === 'tiles' && (ui.tool === 'erase' || ui.tool === 'pick')) ui.tool = 'brush';
}

function chooseBetween(a: number, b: number): void {
  const s = sheet();
  if (!s?.columns) return;
  const at = (t: number) => ({ x: (t - 1) % s.columns, y: Math.floor((t - 1) / s.columns) });
  const [p, q] = [at(a), at(b)];
  const tiles: number[] = [];
  for (let y = Math.min(p.y, q.y); y <= Math.max(p.y, q.y); y++)
    for (let x = Math.min(p.x, q.x); x <= Math.max(p.x, q.x); x++)
      tiles.push(y * s.columns + x + 1);
  choose(tiles, Math.abs(p.x - q.x) + 1);
}

function tileUnder(event: MouseEvent): { tile: number; x: number; y: number } | undefined {
  const s = sheet();
  if (!s?.columns) return undefined;
  const rect = canvas.getBoundingClientRect();
  const { tileWidth, tileHeight, margin = 0, spacing = 0 } = s.tileset;
  const px = (event.clientX - rect.left) / zoom - margin;
  const py = (event.clientY - rect.top) / zoom - margin;
  const rows = s.count / s.columns;
  const column = Math.max(0, Math.min(s.columns - 1, Math.floor(px / (tileWidth + spacing))));
  const row = Math.max(0, Math.min(rows - 1, Math.floor(py / (tileHeight + spacing))));
  return {
    tile: row * s.columns + column + 1,
    x: (px - column * (tileWidth + spacing)) / tileWidth,
    y: (py - row * (tileHeight + spacing)) / tileHeight,
  };
}

/** The neighbor bit of a place in a tile (0–1), or 0 for its center. */
function bitAt(mode: CornerMode, x: number, y: number): number {
  const [dx, dy] = [x - 0.5, y - 0.5];
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 0.17) return 0;
  if (mode === 'corner') return dy < 0 ? (dx < 0 ? 128 : 2) : dx < 0 ? 32 : 8;
  if (mode === 'edge') return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 64 : 4) : dy < 0 ? 1 : 16;
  const column = x < 1 / 3 ? -1 : x > 2 / 3 ? 1 : 0;
  const row = y < 1 / 3 ? -1 : y > 2 / 3 ? 1 : 0;
  return NEIGHBORS.find((n) => n.column === column && n.row === row)?.bit ?? 0;
}

const current = (): Terrain | undefined => tileset()?.terrains?.find((t) => t.name === ui.terrain);
const maskIn = (terrain: Terrain, tile: number): number | undefined =>
  marks?.has(tile) ? marks.get(tile) : terrain.tiles.find((t) => t.tile === tile)?.mask;

function mark(event: MouseEvent, start: boolean): void {
  const terrain = current();
  const at = tileUnder(event);
  if (!terrain || !at) return;
  marks ??= new Map();
  const bit = bitAt(terrain.mode, at.x, at.y);
  const mask = maskIn(terrain, at.tile);
  if (bit === 0) {
    if (start) {
      markOn = mask === undefined;
      marks.set(at.tile, markOn ? 0 : undefined);
    }
    return;
  }
  if (start) markOn = !((mask ?? 0) & bit);
  marks.set(at.tile, markOn ? (mask ?? 0) | bit : mask === undefined ? mask : mask & ~bit);
}

function commitMarks(): void {
  const terrain = current();
  const changes = marks;
  marks = undefined;
  if (terrain && changes) setMasks(terrain, changes);
}

/** Writes the masks of tiles of a terrain; `undefined` takes a tile out of it. */
function setMasks(terrain: Terrain, masks: Map<number, number | undefined>): void {
  const left = new Map(masks);
  const tiles = terrain.tiles.flatMap((t) => {
    if (!left.has(t.tile)) return [t];
    const mask = left.get(t.tile);
    left.delete(t.tile);
    return mask === undefined ? [] : [{ ...t, mask }];
  });
  for (const [tile, mask] of left) if (mask !== undefined) tiles.push({ tile, mask });
  setTerrain(terrain, { tiles });
}

function setTerrain(terrain: Terrain, patch: Partial<Terrain>): void {
  const terrains = tileset()!.terrains!.map((t) => (t === terrain ? { ...t, ...patch } : t));
  if (patch.name) ui.terrain = patch.name;
  change({ op: 'tileset.update', tileset: ui.tileset, patch: { terrains } });
}

canvas.addEventListener('pointerdown', (event) => {
  const at = tileUnder(event);
  if (!at || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  if (ui.marking && current()) {
    dragging = 'mark';
    mark(event, true);
    anchor = end = at.tile;
    ui.tiles = [at.tile];
    drawTiles();
    return;
  }
  if (event.ctrlKey || event.metaKey) {
    choose(
      ui.tiles.includes(at.tile) ? ui.tiles.filter((t) => t !== at.tile) : [...ui.tiles, at.tile],
    );
    if (ui.tiles.length === 0) choose([at.tile]);
    anchor = end = at.tile;
    page.panels();
    return;
  }
  dragging = 'pick';
  if (!event.shiftKey) anchor = at.tile;
  end = at.tile;
  chooseBetween(anchor, end);
  drawTiles();
});
canvas.addEventListener('pointermove', (event) => {
  if (!dragging) return;
  if (dragging === 'mark') mark(event, false);
  else {
    const at = tileUnder(event);
    if (!at || at.tile === end) return;
    end = at.tile;
    chooseBetween(anchor, end);
  }
  drawTiles();
});
function release(): void {
  if (!dragging) return;
  if (dragging === 'mark') commitMarks();
  dragging = undefined;
  page.panels();
  page.redraw();
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('keydown', (event) => {
  const s = sheet();
  if (!s?.columns || event.ctrlKey || event.metaKey) return;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -s.columns, ArrowDown: s.columns }[
    event.key
  ];
  if (!step) return;
  event.preventDefault();
  event.stopPropagation();
  const next = end + step;
  const wraps =
    Math.abs(step) === 1 &&
    Math.floor((next - 1) / s.columns) !== Math.floor((end - 1) / s.columns);
  if (next < 1 || next > s.count || wraps) return;
  end = next;
  if (!event.shiftKey) anchor = end;
  chooseBetween(anchor, end);
  reveal(end);
  page.panels();
  page.redraw();
});

/** Scrolls the tileset to a tile. */
function reveal(tile: number): void {
  const s = sheet();
  if (!s?.columns) return;
  const r = map.source(s, tile);
  const [x, y, w, height] = [r.x * zoom, r.y * zoom, r.width * zoom, r.height * zoom];
  if (x < scroller.scrollLeft) scroller.scrollLeft = x;
  else if (x + w > scroller.scrollLeft + scroller.clientWidth)
    scroller.scrollLeft = x + w - scroller.clientWidth;
  if (y < scroller.scrollTop) scroller.scrollTop = y;
  else if (y + height > scroller.scrollTop + scroller.clientHeight)
    scroller.scrollTop = y + height - scroller.clientHeight;
}

/** Shows the tile picked on the map in the tileset. */
export function showPicked(value: number): void {
  const { sheet: found, local } = map.sheetOf(value);
  const index = found ? map.sheets.indexOf(found) : -1;
  if (index < 0) return;
  ui.tileset = index;
  ui.tiles = [local];
  anchor = end = local;
  page.panels();
  reveal(local);
}

export function drawTiles(): void {
  const s = sheet();
  const image = s?.image;
  if (!s || !image) {
    canvas.hidden = true;
    return;
  }
  canvas.hidden = false;
  const width = scroller.clientWidth || 240;
  const fit = width / image.naturalWidth;
  zoom = ui.sheetZoom || (fit >= 1 ? Math.min(4, Math.floor(fit)) : fit);
  const w = Math.max(1, Math.round(image.naturalWidth * zoom));
  const height = Math.max(1, Math.round(image.naturalHeight * zoom));
  // A very large sheet at two pixels a point would take hundreds of megabytes.
  const dpr = w * height > 4_000_000 ? 1 : window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
  if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, height);
  ctx.imageSmoothingEnabled = zoom < 1;
  ctx.drawImage(image, 0, 0, w, height);
  const { tileset: t } = s;
  const box = (tile: number) => {
    const r = map.source(s, tile);
    return { x: r.x * zoom, y: r.y * zoom, width: r.width * zoom, height: r.height * zoom };
  };
  const c = colors();
  // Lines between the tiles.
  ctx.globalAlpha = 0.2;
  ctx.strokeStyle = c.text;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let tile = 1; tile <= s.count; tile++) {
    const r = box(tile);
    ctx.rect(Math.round(r.x) + 0.5, Math.round(r.y) + 0.5, r.width, r.height);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  if (ui.tab === 'tile') drawRules(ctx, t, s.count, box);
  const terrain = ui.tab === 'terrain' ? current() : undefined;
  if (terrain) {
    const tiles = new Set([...terrain.tiles.map((x) => x.tile), ...(marks?.keys() ?? [])]);
    for (const tile of tiles) {
      const mask = maskIn(terrain, tile);
      if (mask !== undefined && tile <= s.count) drawMask(ctx, terrain, mask, box(tile));
    }
  }
  if (!(ui.marking && terrain)) {
    const chosen = new Set(ui.tiles);
    ctx.lineWidth = 2;
    for (const [color, inset] of [
      [c.onMark, 2.5],
      [c.mark, 1],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (const tile of chosen) {
        if (tile > s.count) continue;
        const r = box(tile);
        const [x0, y0, x1, y1] = [
          r.x + inset,
          r.y + inset,
          r.x + r.width - inset,
          r.y + r.height - inset,
        ];
        // Around the whole choice: no line between two chosen tiles.
        const edge = (other: number, ax: number, ay: number, bx: number, by: number) => {
          if (chosen.has(other)) return;
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
        };
        const firstColumn = (tile - 1) % s.columns === 0;
        const lastColumn = tile % s.columns === 0;
        edge(tile - s.columns, x0, y0, x1, y0);
        edge(tile + s.columns, x0, y1, x1, y1);
        edge(firstColumn ? 0 : tile - 1, x0, y0, x0, y1);
        edge(lastColumn ? 0 : tile + 1, x1, y0, x1, y1);
      }
      ctx.stroke();
    }
  }
}

type Box = { x: number; y: number; width: number; height: number };

/** What blocks, what moves: drawn on the tiles of the picker. */
function drawRules(
  ctx: CanvasRenderingContext2D,
  t: Tileset,
  count: number,
  box: (tile: number) => Box,
): void {
  for (let tile = 1; tile <= count; tile++) {
    const what = collision(tile);
    const shape = t.shapes?.[tile];
    const r = box(tile);
    if (what !== 'none') {
      const points = shape ?? [
        [0, 0],
        [t.tileWidth, 0],
        [t.tileWidth, t.tileHeight],
        [0, t.tileHeight],
      ];
      ctx.beginPath();
      if (what === 'jumpThru' && !shape) {
        ctx.moveTo(r.x + 1, r.y + 2);
        ctx.lineTo(r.x + r.width - 1, r.y + 2);
      } else {
        points.forEach(([x, y], i) =>
          i
            ? ctx.lineTo(r.x + x! * zoom, r.y + y! * zoom)
            : ctx.moveTo(r.x + x! * zoom, r.y + y! * zoom),
        );
        ctx.closePath();
      }
      if (what === 'solid') {
        ctx.fillStyle = SOLID;
        ctx.fill();
      } else {
        ctx.strokeStyle = ONE_WAY;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    if (t.animated?.[tile]) {
      // A small triangle, as on a play button.
      const size = Math.min(8, r.width / 2);
      const [x, y] = [r.x + r.width - size - 2, r.y + r.height - size - 2];
      ctx.fillStyle = colors().mark;
      ctx.strokeStyle = colors().onMark;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + size, y + size / 2);
      ctx.lineTo(x, y + size);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
}

/** The sides of a tile that continue the terrain, as colored places in the tile. */
function drawMask(ctx: CanvasRenderingContext2D, terrain: Terrain, mask: number, r: Box): void {
  ctx.fillStyle = terrainColor(terrain);
  ctx.globalAlpha = 0.6;
  const third = { x: r.width / 3, y: r.height / 3 };
  ctx.beginPath();
  ctx.rect(r.x + third.x, r.y + third.y, third.x, third.y);
  for (const n of NEIGHBORS)
    if (mask & n.bit)
      ctx.rect(r.x + (n.column + 1) * third.x, r.y + (n.row + 1) * third.y, third.x, third.y);
  ctx.fill();
  ctx.globalAlpha = 1;
}

new ResizeObserver(() => drawTiles()).observe(scroller);

// ——— Panel ———

/** The card of the tileset; its canvas stays the same element, so it keeps the focus. */
export function buildTiles(root: HTMLElement): void {
  const sets = tilesets();
  const set = tileset();
  const missing = !!set && !!store.state && !picture(set.image);
  keepFocus(root, () => {
    const focused = document.activeElement === canvas;
    const top = scroller.scrollTop;
    root.replaceChildren(
      ...nodes(
        head(
          'grid_view',
          'Tiles',
          group(
            'Turn the brush',
            iconButton('flip', 'Flip the brush left to right (X)', () => turn('x')),
            iconButton('swap_vert', 'Flip the brush top to bottom (Y)', () => turn('y')),
            iconButton('rotate_90_degrees_cw', 'Turn the brush (Z)', () => turn('turn')),
          ),
        ),
        sets.length > 1 &&
          menu({
            key: 'tileset',
            label: 'Tileset',
            options: sets.map((t, i) => ({ value: String(i), label: t.name ?? t.image })),
            value: String(ui.tileset),
            onChange: (value) => {
              ui.tileset = Number(value);
              anchor = end = 1;
              choose([1]);
              page.panels();
            },
          }),
        missing
          ? h(
              'p',
              { class: 'error small' },
              `No image of the game is named "${set.image}": choose another one in Tileset.`,
            )
          : scroller,
        tabs(
          'Tileset',
          [
            { value: 'tile', label: 'Tile', icon: 'tune' },
            { value: 'terrain', label: 'Terrain', icon: 'landscape' },
            { value: 'tileset', label: 'Tileset', icon: 'image' },
          ],
          ui.tab,
          (tab) => {
            ui.tab = tab as typeof ui.tab;
            if (tab !== 'terrain') ui.marking = false;
            page.panels();
          },
        ),
        h(
          'div',
          { class: 'stack stack--tight' },
          set &&
            (ui.tab === 'tile'
              ? tileTab(set)
              : ui.tab === 'terrain'
                ? terrainTab(set)
                : setTab(set)),
        ),
      ),
    );
    if (focused) canvas.focus();
    scroller.scrollTop = top;
  });
  drawTiles();
}

let turn = (how: 'x' | 'y' | 'turn'): void => void how;
/** The page turns the brush: it owns the preview on the map. */
export const onTurn = (run: typeof turn): void => void (turn = run);

// ——— Tile ———

/** Slopes and parts of a tile, as corners in fractions of it. */
const PRESETS: { value: string; label: string; points: [number, number][] | null }[] = [
  { value: 'full', label: 'Whole tile', points: null },
  {
    value: 'up-right',
    label: 'Slope, up to the right',
    points: [
      [0, 1],
      [1, 0],
      [1, 1],
    ],
  },
  {
    value: 'up-left',
    label: 'Slope, up to the left',
    points: [
      [0, 0],
      [1, 1],
      [0, 1],
    ],
  },
  {
    value: 'low-right',
    label: 'Gentle slope right, lower half',
    points: [
      [0, 1],
      [1, 0.5],
      [1, 1],
    ],
  },
  {
    value: 'high-right',
    label: 'Gentle slope right, upper half',
    points: [
      [0, 0.5],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  },
  {
    value: 'high-left',
    label: 'Gentle slope left, upper half',
    points: [
      [0, 0],
      [1, 0.5],
      [1, 1],
      [0, 1],
    ],
  },
  {
    value: 'low-left',
    label: 'Gentle slope left, lower half',
    points: [
      [0, 0.5],
      [1, 1],
      [0, 1],
    ],
  },
  {
    value: 'top',
    label: 'Upper half',
    points: [
      [0, 0],
      [1, 0],
      [1, 0.5],
      [0, 0.5],
    ],
  },
  {
    value: 'bottom',
    label: 'Lower half',
    points: [
      [0, 0.5],
      [1, 0.5],
      [1, 1],
      [0, 1],
    ],
  },
];

const scaled = (points: [number, number][], t: Tileset): [number, number][] =>
  points.map(([x, y]) => [x * t.tileWidth, y * t.tileHeight]);

/** A value every tile shares; `undefined` when they differ or none has it. */
function shared<T>(values: T[]): T | undefined {
  const first = JSON.stringify(values[0]);
  return values.every((v) => JSON.stringify(v) === first) ? values[0] : undefined;
}

function tileTab(t: Tileset): Node[] {
  const tiles = ui.tiles;
  const count = sheet()?.count ?? 0;
  const patch = (next: TilePatch) =>
    change({ op: 'tiles.update', tileset: ui.tileset, tiles, patch: next, count });
  const what = shared(tiles.map((tile) => collision(tile)));
  const shape = shared(tiles.map((tile) => t.shapes?.[tile] ?? null));
  const preset =
    shape === undefined
      ? ''
      : (PRESETS.find(
          (p) => JSON.stringify(p.points && scaled(p.points, t)) === JSON.stringify(shape),
        )?.value ?? 'custom');
  const one = tiles.length === 1 ? tiles[0]! : undefined;
  const animation = one === undefined ? undefined : t.animated?.[one];
  return nodes(
    h(
      'p',
      { class: 'small muted' },
      one === undefined ? `${tiles.length} tiles` : `Tile ${firstTile() + one - 1}`,
    ),
    segmented({
      key: 'collision',
      label: 'What the tile does',
      options: [
        { value: 'none', label: 'Open' },
        { value: 'solid', label: 'Solid' },
        { value: 'jumpThru', label: 'One-way' },
      ],
      value: what ?? '',
      onChange: (value) => patch({ collision: value as NonNullable<TilePatch['collision']> }),
    }),
    what !== 'none' &&
      menu({
        key: 'shape',
        label: 'Shape',
        options: [
          ...PRESETS.map(({ value, label }) => ({ value, label })),
          { value: 'custom', label: 'Corners…' },
        ],
        placeholder: 'Mixed',
        value: preset,
        onChange: (value) => {
          const found = PRESETS.find((p) => p.value === value);
          patch({
            shape: found
              ? found.points && scaled(found.points, t)
              : scaled(
                  [
                    [0, 0],
                    [1, 0],
                    [1, 1],
                    [0, 1],
                  ],
                  t,
                ),
          });
        },
      }),
    what !== 'none' &&
      !!shape &&
      labelled(
        'Corners, in px of the tile',
        textInput('corners', shape.map((p) => p.join(',')).join(' '), (text) => {
          const points = text
            .trim()
            .split(/\s+/)
            .map((pair) => pair.split(',').map(Number));
          if (points.length < 3 || points.some((p) => p.length !== 2 || !p.every(Number.isFinite)))
            toast('Write three corners or more as x,y pairs: 0,16 16,0 16,16.', true);
          else if (patch({ shape: points as [number, number][] })) return;
          page.panels();
        }),
      ),
    h(
      'div',
      { class: 'pair' },
      num(
        'tile-height',
        'Height',
        shared(tiles.map((x) => t.heights?.[x])),
        (n) => patch({ height: n || null }),
        { placeholder: '0' },
      ),
      num(
        'tile-sort',
        'Sort offset',
        shared(tiles.map((x) => t.sortOffsets?.[x])),
        (n) => patch({ sortOffset: n || null }),
        { placeholder: '0' },
      ),
    ),
    tiles.length > 1 &&
      button(
        `Animate tile ${firstTile() + tiles[0]! - 1} with these`,
        () => {
          const frames = tiles;
          const at = tiles[0]!;
          edit({
            op: 'tiles.update',
            tileset: ui.tileset,
            tiles: [at],
            patch: { animation: { frames, fps: 8 } },
            count,
          });
          anchor = end = at;
          choose([at]);
          page.panels();
        },
        { icon: 'animation', tip: 'The first tile shows the chosen ones in turn' },
      ),
    animation &&
      h(
        'div',
        { class: 'prop-custom' },
        h(
          'div',
          { class: 'pair' },
          num('fps', 'Frames a second', animation.fps, (fps) => {
            if (fps && fps > 0) patch({ animation: { ...animation, fps } });
            else page.panels();
          }),
          labelled(
            'Frames',
            textInput(
              'frames',
              animation.frames.map((f) => f + firstTile() - 1).join(', '),
              (text) => {
                const frames = text
                  .split(/[\s,]+/)
                  .filter(Boolean)
                  .map((f) => Number(f) - firstTile() + 1);
                if (
                  frames.length &&
                  frames.every((f) => Number.isInteger(f) && f >= 1 && f <= count)
                )
                  patch({ animation: { ...animation, frames } });
                else {
                  toast('Write the numbers of tiles of this tileset: 5, 6, 7.', true);
                  page.panels();
                }
              },
            ),
          ),
        ),
        iconButton('close', 'Stop animating the tile', () => patch({ animation: null })),
      ),
    fold(
      'tile-properties',
      'Properties',
      h(
        'div',
        { class: 'stack stack--tight' },
        one === undefined
          ? h('p', { class: 'small muted' }, 'Choose one tile to edit its properties.')
          : propertyFields({
              key: 'tile-prop',
              properties: t.properties?.[one],
              onChange: (properties) => patch({ properties }),
            }),
      ),
    ),
  );
}

const labelled = (label: string, input: HTMLElement) =>
  h('label', { class: 'tf' }, h('span', { class: 'lbl' }, label), input);

// ——— Terrain ———

const MODES: { value: CornerMode; label: string; hint: string }[] = [
  { value: 'blob', label: 'Blob, 47 tiles', hint: 'Sides and corners: grass, roofs, caves' },
  { value: 'edge', label: 'Edges, 16 tiles', hint: 'The four sides: paths, pipes, fences' },
  {
    value: 'corner',
    label: 'Corners, 16 tiles',
    hint: 'Wang corners: ground that blends into another',
  },
];

function dot(color: string): HTMLElement {
  const element = h('span', { class: 'terrain-dot' });
  element.style.background = color;
  return element;
}

function terrainTab(t: Tileset): Node[] {
  const terrains = t.terrains ?? [];
  const terrain = current();
  return nodes(
    terrains.length === 0 &&
      h(
        'p',
        { class: 'small muted' },
        'A terrain chooses the tile of each cell from its neighbors. Name one, then say which sides of each tile continue it.',
      ),
    terrains.length > 0 &&
      h(
        'div',
        { class: 'linked' },
        terrains.map((x) =>
          h(
            'button',
            {
              type: 'button',
              class: `item st${x.name === ui.terrain ? ' selected' : ''}`,
              'aria-pressed': String(x.name === ui.terrain),
              'data-key': `terrain:${x.name}`,
              onclick: () => {
                ui.terrain = ui.terrain === x.name ? '' : x.name;
                if (!ui.terrain) ui.marking = false;
                if (ui.tool === 'pick') ui.tool = 'brush';
                page.panels();
                page.redraw();
              },
            },
            dot(terrainColor(x)),
            h('span', { class: 'grow ellipsis' }, x.name),
            h(
              'span',
              { class: 'muted' },
              `${masksOf(x.mode).length - missingMasks(x).length}/${masksOf(x.mode).length}`,
            ),
          ),
        ),
      ),
    h(
      'form',
      {
        class: 'inline-form',
        onsubmit: (event: Event) => {
          event.preventDefault();
          const input = (event.target as HTMLFormElement).elements.namedItem(
            'name',
          ) as HTMLInputElement;
          const name = input.value.trim();
          if (!name) return;
          if (tilesets().some((s) => s.terrains?.some((x) => x.name === name)))
            return toast(`The map already has a terrain "${name}".`, true);
          ui.terrain = name;
          ui.marking = true;
          change({
            op: 'tileset.update',
            tileset: ui.tileset,
            patch: {
              terrains: [
                ...terrains,
                {
                  name,
                  color: TERRAIN_COLORS[terrains.length % TERRAIN_COLORS.length]!,
                  mode: 'blob',
                  tiles: [],
                },
              ],
            },
          });
        },
      },
      labelled(
        'New terrain',
        h('input', {
          type: 'text',
          name: 'name',
          placeholder: 'grass',
          autocomplete: 'off',
          'data-key': 'new-terrain',
        }),
      ),
      tip(
        h(
          'button',
          { class: 'icon-btn st', type: 'submit', 'aria-label': 'Add the terrain' },
          icon('add'),
        ),
        'Add the terrain',
      ),
    ),
    terrain && terrainSetup(terrain),
  );
}

function terrainSetup(terrain: Terrain): HTMLElement {
  const tiles = ui.tiles;
  const one = tiles.length === 1 ? tiles[0]! : undefined;
  const mask = one === undefined ? undefined : terrain.tiles.find((t) => t.tile === one)?.mask;
  const missing = missingMasks(terrain);
  const shown = NEIGHBORS.filter((n) =>
    terrain.mode === 'blob' ? true : terrain.mode === 'edge' ? !(n.bit & 170) : !!(n.bit & 170),
  );
  return h(
    'div',
    { class: 'stack stack--tight' },
    labelled(
      'Name',
      textInput('terrain-name', terrain.name, (name) => {
        const taken = tilesets().some((s) =>
          s.terrains?.some((x) => x !== terrain && x.name === name.trim()),
        );
        if (name.trim() && !taken) return setTerrain(terrain, { name: name.trim() });
        toast(
          taken ? `The map already has a terrain "${name.trim()}".` : 'A terrain needs a name.',
          true,
        );
        page.panels();
      }),
    ),
    menu({
      key: 'terrain-mode',
      label: 'Set',
      options: MODES,
      value: terrain.mode,
      onChange: (mode) =>
        setTerrain(terrain, {
          mode: mode as CornerMode,
          tiles: terrain.tiles.map((t) => ({ ...t, mask: cleanMask(t.mask, mode as CornerMode) })),
        }),
    }),
    h(
      'div',
      { class: 'terrain-colors', role: 'group', 'aria-label': 'Color in the editor' },
      TERRAIN_COLORS.map((color, i) =>
        h(
          'button',
          {
            type: 'button',
            class: `terrain-color st${color === terrain.color ? ' on' : ''}`,
            'aria-label': `Color ${i + 1}`,
            'aria-pressed': String(color === terrain.color),
            'data-key': `color:${i}`,
            onclick: () => setTerrain(terrain, { color }),
          },
          dot(color),
        ),
      ),
    ),
    segmented({
      key: 'marking',
      label: 'What a click in the tileset does',
      options: [
        { value: 'paint', label: 'Paint', icon: 'brush' },
        { value: 'mark', label: 'Set up tiles', icon: 'edit' },
      ],
      value: ui.marking ? 'mark' : 'paint',
      onChange: (value) => {
        ui.marking = value === 'mark';
        page.panels();
      },
    }),
    ui.marking &&
      h(
        'p',
        { class: 'small muted' },
        'Click the sides of a tile where the terrain goes on, and its middle to put it in the terrain or take it out.',
      ),
    ui.marking &&
      h(
        'div',
        { class: 'mask-row' },
        h(
          'div',
          { class: 'mask', role: 'group', 'aria-label': one ? `Sides of tile ${one}` : 'Sides' },
          [-1, 0, 1].flatMap((row) =>
            [-1, 0, 1].map((column) => {
              const n = shown.find((x) => x.column === column && x.row === row);
              const middle = column === 0 && row === 0;
              if (!n && !middle) return h('span', {});
              const on = middle ? mask !== undefined : !!((mask ?? 0) & n!.bit);
              const name = middle ? 'In the terrain' : `Goes on to the ${n!.name}`;
              const b = h('button', {
                type: 'button',
                class: 'mask-bit st',
                disabled: one === undefined,
                'aria-label': name,
                'aria-pressed': String(on),
                'data-key': `mask:${column}:${row}`,
                onclick: () =>
                  setMasks(
                    terrain,
                    new Map([[one!, middle ? (on ? undefined : 0) : (mask ?? 0) ^ n!.bit]]),
                  ),
              });
              if (on) b.style.background = terrainColor(terrain);
              return tip(b, name);
            }),
          ),
        ),
        h(
          'p',
          { class: 'small muted grow' },
          one === undefined
            ? 'Choose one tile.'
            : `Tile ${firstTile() + one - 1}. The same sides with the keyboard: Tab, then Space.`,
        ),
      ),
    missing.length > 0 &&
      fold(
        'missing-masks',
        `${missing.length} of ${masksOf(terrain.mode).length} cases without a tile`,
        h(
          'p',
          { class: 'small muted' },
          one === undefined
            ? 'These get the closest tile. Choose one tile, then click a case to give it to that tile.'
            : `These get the closest tile. Click one to give it to tile ${firstTile() + one - 1}.`,
        ),
        h(
          'div',
          { class: 'mask-list' },
          missing.map((m) => {
            const c = h('canvas', { width: 24, height: 24 });
            const ctx = c.getContext('2d');
            if (ctx) drawMask(ctx, terrain, m, { x: 0, y: 0, width: 24, height: 24 });
            const sides = NEIGHBORS.filter((n) => m & n.bit).map((n) => n.name);
            return tip(
              h(
                'button',
                {
                  type: 'button',
                  class: 'mask-case st',
                  disabled: one === undefined,
                  'data-key': `case:${m}`,
                  'aria-label': sides.length ? `Goes on to the ${sides.join(', ')}` : 'Alone',
                  onclick: () => setMasks(terrain, new Map([[one!, m]])),
                },
                c,
              ),
              sides.length ? `Goes on to the ${sides.join(', ')}` : 'Alone',
            );
          }),
        ),
      ),
    h(
      'div',
      { class: 'actions' },
      tiles.length > 1 &&
        button(
          'Use the choice in order',
          () => setTerrain(terrain, { tiles: tilesInMaskOrder(terrain.mode, tiles) }),
          {
            icon: 'grid_view',
            tip: 'Gives the chosen tiles, in order, the cases from the lowest mask to the highest: for a sheet drawn in that order',
          },
        ),
      button(
        'Remove',
        () => {
          const terrains = tileset()!.terrains!.filter((x) => x !== terrain);
          ui.terrain = '';
          ui.marking = false;
          change({
            op: 'tileset.update',
            tileset: ui.tileset,
            patch: { terrains: terrains.length ? terrains : null },
          });
        },
        { icon: 'delete', style: 'outlined' },
      ),
    ),
  );
}

// ——— Tileset ———

function setTab(t: Tileset): Node[] {
  const choices = store.state?.choices ?? [];
  const patch = (next: Extract<Parameters<typeof change>[0], { op: 'tileset.update' }>['patch']) =>
    change({ op: 'tileset.update', tileset: ui.tileset, patch: next });
  const size = (n: number | undefined, name: string, set: (value: number) => void) => {
    if (n && Number.isInteger(n) && n > 0) return set(n);
    toast(`The ${name} of a tile is a whole number of px above 0.`, true);
    page.panels();
  };
  const known = choices.some((c) => c.ref === t.image);
  const images = choices.map((c) => ({ value: c.ref, label: c.ref, hint: c.path }));
  return nodes(
    menu({
      key: 'image',
      label: 'Image',
      options: known ? images : [{ value: t.image, label: t.image }, ...images],
      value: t.image,
      onChange: (image) => patch({ image }),
    }),
    h(
      'div',
      { class: 'pair' },
      num(
        'tile-w',
        'Tile width',
        t.tileWidth,
        (n) => size(n, 'width', (tileWidth) => patch({ tileWidth })),
        { min: 1 },
      ),
      num(
        'tile-h',
        'Tile height',
        t.tileHeight,
        (n) => size(n, 'height', (tileHeight) => patch({ tileHeight })),
        { min: 1 },
      ),
      num('margin', 'Margin', t.margin, (n) => patch({ margin: n || null }), {
        placeholder: '0',
        min: 0,
      }),
      num('spacing', 'Spacing', t.spacing, (n) => patch({ spacing: n || null }), {
        placeholder: '0',
        min: 0,
      }),
      num('offset-x', 'Offset X', t.offsetX, (n) => patch({ offsetX: n || null }), {
        placeholder: '0',
      }),
      num('offset-y', 'Offset Y', t.offsetY, (n) => patch({ offsetY: n || null }), {
        placeholder: '0',
      }),
    ),
    menu({
      key: 'sheet-zoom',
      label: 'Size of the tiles here',
      options: [
        { value: '0', label: 'Fit the panel' },
        ...[0.5, 1, 2, 3, 4].map((z) => ({ value: String(z), label: `${z * 100} %` })),
      ],
      value: String(ui.sheetZoom),
      onChange: (value) => {
        ui.sheetZoom = Number(value);
        page.panels();
      },
    }),
    choices.length > 0 &&
      menu({
        key: 'add-tileset',
        label: 'Add a tileset',
        placeholder: 'Choose an image',
        options: images,
        value: '',
        onChange: (image) => {
          const size = /@(\d+)x(\d+)/.exec(image);
          const tileWidth = size ? Number(size[1]) : t.tileWidth;
          const tileHeight = size ? Number(size[2]) : t.tileHeight;
          const first = nextFirstTile(
            tilesets(),
            map.sheets.map((s) => s.count),
          );
          const index = tilesets().length;
          if (
            !edit({
              op: 'tileset.add',
              tileset: { image, tileWidth, tileHeight, firstTile: first },
            })
          )
            return page.panels();
          ui.tileset = index;
          anchor = end = 1;
          choose([1]);
          page.panels();
        },
      }),
    tilesets().length > 1 &&
      button(
        'Remove the tileset',
        () => {
          const index = ui.tileset;
          if (edit({ op: 'tileset.remove', tileset: index })) {
            ui.tileset = 0;
            choose([1]);
          }
          page.panels();
        },
        { icon: 'delete', style: 'outlined', tip: 'Erase its tiles from the map first' },
      ),
  );
}
