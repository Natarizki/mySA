/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * The simulated world: an entity store plus the spatial index that streaming
 * queries. The clock is a plain tick counter; this package owns no sockets and
 * no timers, so it is deterministic and cheap to test.
 */
import type { EntityKindId } from "@mysa/protocol";
import { type Entity, type EntityInit } from "./entity.ts";
import { SpatialGrid } from "./grid.ts";
import { EntityStore } from "./store.ts";

export interface WorldOptions {
  /** Grid cell edge in metres. Default 300, roughly a San Andreas block group. */
  readonly cellSize?: number;
}

export class EntityWorld {
  readonly store: EntityStore;
  readonly grid: SpatialGrid;
  #tick = 0;

  constructor(options: WorldOptions = {}) {
    this.grid = new SpatialGrid(options.cellSize ?? 300);
    this.store = new EntityStore({
      onMove: (id, _from, to) => this.grid.move(id, to),
    });
  }

  create(kind: EntityKindId, init: EntityInit): Entity {
    const entity = this.store.create(kind, init);
    this.grid.add(entity.id, entity.position);
    return entity;
  }

  destroy(id: number): boolean {
    this.grid.remove(id);
    return this.store.destroy(id);
  }

  get(id: number): Entity | undefined {
    return this.store.get(id);
  }

  all(): Entity[] {
    return this.store.all();
  }

  get size(): number {
    return this.store.size;
  }

  /** Advance the simulation clock by one tick. */
  tick(): number {
    return ++this.#tick;
  }

  get tickCount(): number {
    return this.#tick;
  }
}
