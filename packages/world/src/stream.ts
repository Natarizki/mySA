/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Per-viewer interest management and delta construction.
 *
 * An entity is *acquired* when it enters the inner ring around the viewer and
 * released only when it leaves the outer ring, so walking along a cell border
 * cannot make it flicker. Each viewer remembers the field generation it last
 * sent, which is exactly the delta it still owes that client.
 *
 * Bodies are encoded before the budget is charged, so the byte count in a
 * frame is the real payload size, not an estimate.
 */
import {
  encodeSpawn,
  encodeUpdate,
  type EncodedEntity,
  type Vec3,
} from "@mysa/protocol";
import type { EntityWorld } from "./world.ts";

export interface StreamOptions {
  /** Inner ring (cells) in which entities are acquired. Default 1 (3×3). */
  readonly acquireRing?: number;
  /** Outer ring (cells) an entity may remain in before release. Default 2 (5×5). */
  readonly releaseRing?: number;
  /** Payload budget per viewer per tick, in bytes. Default 1100. */
  readonly budgetBytes?: number;
  /** Removals emitted in a single frame. Default 256. */
  readonly maxRemovals?: number;
}

export interface StreamFrame {
  readonly spawns: EncodedEntity[];
  readonly updates: EncodedEntity[];
  readonly removed: number[];
  /** Sum of encoded entity bodies (no delta header). */
  readonly bytes: number;
  /** True when at least one candidate was deferred to a later tick. */
  readonly overflow: boolean;
}

interface KnownEntity {
  versions: Uint32Array;
  lastSentTick: number;
}

interface Candidate {
  readonly id: number;
  readonly spawn: boolean;
  readonly mask: number;
  readonly distance: number;
  readonly age: number;
}

const DEFAULTS = {
  acquireRing: 1,
  releaseRing: 2,
  budgetBytes: 1100,
  maxRemovals: 256,
} as const;

/** Spawns carry a small distance penalty so pending updates are not starved. */
const SPAWN_PENALTY = 60;

export class ViewerStream {
  readonly viewerId: number;
  readonly #known = new Map<number, KnownEntity>();

  constructor(viewerId: number) {
    this.viewerId = viewerId;
  }

  get knownCount(): number {
    return this.#known.size;
  }

  knows(id: number): boolean {
    return this.#known.has(id);
  }

  /** Forget everything; the next frame becomes a fresh baseline. */
  reset(): void {
    this.#known.clear();
  }

  collect(world: EntityWorld, tick: number, options: StreamOptions = {}): StreamFrame {
    const acquireRing = options.acquireRing ?? DEFAULTS.acquireRing;
    const releaseRing = options.releaseRing ?? DEFAULTS.releaseRing;
    const budgetBytes = Math.max(128, options.budgetBytes ?? DEFAULTS.budgetBytes);
    const maxRemovals = options.maxRemovals ?? DEFAULTS.maxRemovals;

    if (releaseRing < acquireRing) {
      throw new RangeError("stream: releaseRing must be >= acquireRing");
    }

    const viewer = world.get(this.viewerId);
    if (!viewer) {
      return { spawns: [], updates: [], removed: [], bytes: 0, overflow: false };
    }

    const position = viewer.position;
    const acquire = new Set(world.grid.idsAround(position, acquireRing));
    const release = new Set(world.grid.idsAround(position, releaseRing));

    const spawns: EncodedEntity[] = [];
    const updates: EncodedEntity[] = [];
    const removed: number[] = [];
    let bytes = 0;
    let overflow = false;

    // 1. Release entities that died or drifted outside the outer ring.
    const leaving: number[] = [];
    for (const id of this.#known.keys()) {
      if (id === this.viewerId) continue;
      if (!world.store.has(id) || !release.has(id)) leaving.push(id);
    }
    leaving.sort((a, b) => a - b);

    for (const id of leaving.slice(0, maxRemovals)) {
      removed.push(id);
      this.#known.delete(id);
    }
    if (leaving.length > maxRemovals) overflow = true;

    // 2. Rank spawns and updates together. Updates older than 30 ticks stop
    //    accumulating bonus; spawns stay ahead at equal distance and freshness.
    const candidates: Candidate[] = [];

    for (const id of acquire) {
      if (id === this.viewerId || this.#known.has(id)) continue;
      const entity = world.get(id);
      if (!entity) continue;
      candidates.push({
        id,
        spawn: true,
        mask: 0,
        distance: distance(position, entity.position),
        age: 0,
      });
    }

    for (const [id, known] of this.#known) {
      const entity = world.get(id);
      if (!entity) continue;
      const mask = entity.changedSince(known.versions);
      if (mask === 0) continue;
      candidates.push({
        id,
        spawn: false,
        mask,
        distance: distance(position, entity.position),
        age: tick - known.lastSentTick,
      });
    }

    candidates.sort((a, b) => {
      const delta = priority(a) - priority(b);
      return delta !== 0 ? delta : a.id - b.id;
    });

    // 3. Charge the budget only for bodies that are actually sent. A deferred
    //    entity keeps its baseline and is retried on the next tick.
    for (const candidate of candidates) {
      const entity = world.get(candidate.id);
      if (!entity) continue;

      const body = candidate.spawn
        ? encodeSpawn(entity.toWire())
        : encodeUpdate(entity.toWire(), candidate.mask);

      if (bytes + body.bytes.length > budgetBytes) {
        overflow = true;
        continue;
      }

      if (candidate.spawn) spawns.push(body);
      else updates.push(body);

      bytes += body.bytes.length;
      this.#known.set(candidate.id, {
        versions: entity.versions.slice(),
        lastSentTick: tick,
      });
    }

    return { spawns, updates, removed, bytes, overflow };
  }
}

function priority(candidate: Candidate): number {
  const staleness = Math.min(candidate.age, 30) * 2;
  return candidate.distance + (candidate.spawn ? SPAWN_PENALTY : 0) - staleness;
}

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
