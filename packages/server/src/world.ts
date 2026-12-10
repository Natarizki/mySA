/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Player/entity registry. Deliberately small for Phase 0; streaming and
 * vehicles arrive with the sync layer.
 */
export interface Player {
  readonly id: number;
  name: string;
  score: number;
  ping: number;
}

export class World {
  readonly #players = new Map<number, Player>();
  readonly #freeIds: number[] = [];
  #nextId = 1;

  add(name: string): Player {
    const id = this.#freeIds.pop() ?? this.#nextId++;
    const player: Player = { id, name, score: 0, ping: 0 };
    this.#players.set(id, player);
    return player;
  }

  remove(id: number): boolean {
    if (!this.#players.delete(id)) return false;
    this.#freeIds.push(id);
    return true;
  }

  get(id: number): Player | undefined {
    return this.#players.get(id);
  }

  all(): Player[] {
    return [...this.#players.values()].sort((a, b) => a.id - b.id);
  }

  get size(): number {
    return this.#players.size;
  }
}
