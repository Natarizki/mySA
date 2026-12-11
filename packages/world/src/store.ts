/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Entity id allocation and lookup.
 *
 * Ids are reused only after the previous owner was destroyed. Streamed deltas
 * are reliable-ordered, so a client always observes the removal before it can
 * receive a new entity under the same id.
 */
import type { EntityKindId } from "@mysa/protocol";
import { Entity, type EntityHooks, type EntityInit } from "./entity.ts";

export class EntityStore {
  readonly #entities = new Map<number, Entity>();
  readonly #free: number[] = [];
  readonly #hooks: EntityHooks;
  #nextId = 1;

  constructor(hooks: EntityHooks = {}) {
    this.#hooks = hooks;
  }

  create(kind: EntityKindId, init: EntityInit): Entity {
    const id = this.#free.pop() ?? this.#nextId++;
    const entity = new Entity(id, kind, init, this.#hooks);
    this.#entities.set(id, entity);
    return entity;
  }

  destroy(id: number): boolean {
    if (!this.#entities.delete(id)) return false;
    this.#free.push(id);
    return true;
  }

  get(id: number): Entity | undefined {
    return this.#entities.get(id);
  }

  has(id: number): boolean {
    return this.#entities.has(id);
  }

  all(): Entity[] {
    return [...this.#entities.values()].sort((a, b) => a.id - b.id);
  }

  get size(): number {
    return this.#entities.size;
  }
}
