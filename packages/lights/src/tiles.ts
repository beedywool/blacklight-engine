import type { Rect, TilemapLayer } from '@blacklight/core';
import { mergeEdges, shapeCorners, type Edge } from './geometry';

/** Cells per side of a block of tiles whose outline is kept together. */
const BLOCK = 16;

interface Block {
  /** Tile numbers it was built from. */
  hash: number;
  /** Outline in map pixels: it stays valid when the layer moves. */
  edges: Edge[];
}

/** Position and scale of a tile layer. */
interface Placement {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
}

/**
 * Outlines of the solid tiles of one layer, in blocks of 16 × 16 cells. A block is rebuilt when one
 * of its tiles changes; only the blocks near a light are looked at, so the size of the map does not
 * matter.
 */
export class TileEdges {
  private readonly blocks = new Map<number, Block>();
  private readonly boxes = new Map<number, Rect>();
  private grid: unknown;
  /** Blocks built since the start (for tests). */
  builds = 0;

  constructor(readonly layer: TilemapLayer) {}

  /** Outline of the solid tiles around `area` (scene coordinates), as the layer is placed. */
  edges(area: Rect, at: Placement): Edge[] {
    const { layer } = this;
    if (layer.columns === 0 || at.scaleX === 0 || at.scaleY === 0) return [];
    if (this.grid !== layer.grid) {
      this.blocks.clear();
      this.boxes.clear();
      this.grid = layer.grid;
    }
    const out: Edge[] = [];
    const mirrored = at.scaleX * at.scaleY < 0;
    const columns = Math.ceil(layer.columns / BLOCK);
    const rows = Math.ceil(layer.rows / BLOCK);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const box = this.box(column, row);
        const left = Math.min(at.x + box.x * at.scaleX, at.x + (box.x + box.width) * at.scaleX);
        const top = Math.min(at.y + box.y * at.scaleY, at.y + (box.y + box.height) * at.scaleY);
        if (
          left > area.x + area.width ||
          top > area.y + area.height ||
          left + box.width * Math.abs(at.scaleX) < area.x ||
          top + box.height * Math.abs(at.scaleY) < area.y
        )
          continue;
        for (const e of this.block(column, row).edges) {
          const ax = at.x + e.ax * at.scaleX;
          const ay = at.y + e.ay * at.scaleY;
          const bx = at.x + e.bx * at.scaleX;
          const by = at.y + e.by * at.scaleY;
          // A mirrored layer turns the outline around; keep the outside on the same side.
          out.push(mirrored ? { ax: bx, ay: by, bx: ax, by: ay } : { ax, ay, bx, by });
        }
      }
    }
    return out;
  }

  /** Bounds of a block in map pixels. */
  private box(column: number, row: number): Rect {
    const id = row * 65536 + column;
    let box = this.boxes.get(id);
    if (!box) this.boxes.set(id, (box = this.measure(column, row)));
    return box;
  }

  private measure(column: number, row: number): Rect {
    const { grid } = this.layer;
    const c0 = column * BLOCK;
    const r0 = row * BLOCK;
    const c1 = Math.min(grid.columns, c0 + BLOCK) - 1;
    const r1 = Math.min(grid.rows, r0 + BLOCK) - 1;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    // The second and second-to-last rows and columns stick out on staggered maps.
    for (const c of new Set([c0, Math.min(c1, c0 + 1), Math.max(c0, c1 - 1), c1])) {
      for (const r of new Set([r0, Math.min(r1, r0 + 1), Math.max(r0, r1 - 1), r1])) {
        for (const p of grid.outline(c, r)) {
          left = Math.min(left, p.x);
          right = Math.max(right, p.x);
          top = Math.min(top, p.y);
          bottom = Math.max(bottom, p.y);
        }
      }
    }
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  private block(column: number, row: number): Block {
    const { layer } = this;
    const id = row * 65536 + column;
    const c0 = column * BLOCK;
    const r0 = row * BLOCK;
    let hash = 17;
    // One cell around the block too: its tiles hide the edges they share with this block.
    for (let r = r0 - 1; r <= r0 + BLOCK; r++)
      for (let c = c0 - 1; c <= c0 + BLOCK; c++)
        hash = (Math.imul(hash, 31) + layer.getTile(c, r)) | 0;
    const known = this.blocks.get(id);
    if (known?.hash === hash) return known;
    this.builds++;
    const t = layer.sceneTransform();
    const box = this.box(column, row);
    const margin = { x: layer.cellWidth * 1.5, y: layer.cellHeight * 1.5 };
    const x0 = t.x + (box.x - margin.x) * t.scaleX;
    const x1 = t.x + (box.x + box.width + margin.x) * t.scaleX;
    const y0 = t.y + (box.y - margin.y) * t.scaleY;
    const y1 = t.y + (box.y + box.height + margin.y) * t.scaleY;
    const solids = layer
      .solidShapes({
        x: Math.min(x0, x1),
        y: Math.min(y0, y1),
        width: Math.abs(x1 - x0),
        height: Math.abs(y1 - y0),
      })
      .filter((s) => !s.jumpThru)
      .map((s) =>
        shapeCorners(s.shape).map((p) => ({
          x: (p.x - t.x) / t.scaleX,
          y: (p.y - t.y) / t.scaleY,
        })),
      );
    const edges = mergeEdges(solids, (index) => {
      const corners = solids[index]!;
      let x = 0;
      let y = 0;
      for (const p of corners) {
        x += p.x / corners.length;
        y += p.y / corners.length;
      }
      const cell = layer.grid.cellAt(x, y);
      return Math.floor(cell.column / BLOCK) === column && Math.floor(cell.row / BLOCK) === row;
    });
    const block = { hash, edges };
    this.blocks.set(id, block);
    return block;
  }
}
