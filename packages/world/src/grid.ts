/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Uniform spatial hash on the XY plane. San Andreas is effectively flat for
 * interest management: Z only matters for line of sight, which arrives with
 * the occlusion pass.
 */
import type { Vec3 } from "@mysa/protocol";

interface Cell {
  readonly cx: number;
  readonly cy: number;
}

function cellOf(value: number, size: number): number {
  return Math.floor(value / size);
}

function key(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

export class SpatialGrid {
  readonly cellSize: number;
  readonly #cells = new Map<string, Set<number>>();
  readonly #where = new Map<number, Cell>();

  constructor(cellSize = 300) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError(`SpatialGrid: invalid cell size ${cellSize}`);
    }
    this.cellSize = cellSize;
  }

  get size(): number {
    return this.#where.size;
  }

  add(id: number, position: Vec3): void {
    const cell: Cell = {
      cx: cellOf(position.x, this.cellSize),
      cy: cellOf(position.y, this.cellSize),
    };
    this.#where.set(id, cell);
    const k = key(cell.cx, cell.cy);
    let bucket = this.#cells.get(k);
    if (!bucket) {
      bucket = new Set();
      this.#cells.set(k, bucket);
    }
    bucket.add(id);
  }

  move(id: number, position: Vec3): void {
    const previous = this.#where.get(id);
    const next: Cell = {
      cx: cellOf(position.x, this.cellSize),
      cy: cellOf(position.y, this.cellSize),
    };
    if (previous && previous.cx === next.cx && previous.cy === next.cy) return;

    if (previous) {
      const oldKey = key(previous.cx, previous.cy);
      const bucket = this.#cells.get(oldKey);
      bucket?.delete(id);
      if (bucket && bucket.size === 0) this.#cells.delete(oldKey);
    }

    this.#where.set(id, next);
    const newKey = key(next.cx, next.cy);
    let bucket = this.#cells.get(newKey);
    if (!bucket) {
      bucket = new Set();
      this.#cells.set(newKey, bucket);
    }
    bucket.add(id);
  }

  remove(id: number): boolean {
    const previous = this.#where.get(id);
    if (!previous) return false;
    const oldKey = key(previous.cx, previous.cy);
    const bucket = this.#cells.get(oldKey);
    bucket?.delete(id);
    if (bucket && bucket.size === 0) this.#cells.delete(oldKey);
    this.#where.delete(id);
    return true;
  }

  cell(id: number): Cell | undefined {
    const cell = this.#where.get(id);
    return cell ? { cx: cell.cx, cy: cell.cy } : undefined;
  }

  /** Ids in the square ring `radius` cells around `position` (Chebyshev). */
  idsAround(position: Vec3, radius: number): number[] {
    const cx = cellOf(position.x, this.cellSize);
    const cy = cellOf(position.y, this.cellSize);
    const out: number[] = [];

    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const bucket = this.#cells.get(key(cx + dx, cy + dy));
        if (bucket) for (const id of bucket) out.push(id);
      }
    }
    return out.sort((a, b) => a - b);
  }
}
