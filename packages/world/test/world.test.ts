/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Entity versions, spatial grid and per-viewer streaming.
 */
import { describe, expect, test } from "bun:test";
import {
  EntityKind,
  FieldMask,
  decodeDelta,
  encodeDelta,
} from "@mysa/protocol";
import { EntityWorld } from "../src/world.ts";
import { ViewerStream } from "../src/stream.ts";

function world(cellSize = 300): EntityWorld {
  return new EntityWorld({ cellSize });
}

function at(x: number, y: number, z = 0) {
  return { x, y, z };
}

describe("entity store", () => {
  test("ids are reused only after destruction", () => {
    const w = world();
    const first = w.create(EntityKind.Player, { position: at(0, 0) });
    const second = w.create(EntityKind.Vehicle, { position: at(1, 0) });
    expect(first.id).toBe(1);
    expect(second.id).toBe(2);

    w.destroy(first.id);
    const reused = w.create(EntityKind.Object, { position: at(2, 0) });
    expect(reused.id).toBe(1);
  });

  test("field versions track only the fields that actually changed", () => {
    const w = world();
    const entity = w.create(EntityKind.Player, { position: at(0, 0) });
    const baseline = entity.versions.slice();

    expect(entity.changedSince(baseline)).toBe(0);

    entity.setHealth(50);
    expect(entity.changedSince(baseline)).toBe(FieldMask.Health);

    entity.setPosition(at(10, 0));
    expect(entity.changedSince(baseline)).toBe(FieldMask.Health | FieldMask.Position);

    // Setting the same value is a no-op and must not dirty the field.
    entity.setHealth(50);
    expect(entity.changedSince(baseline)).toBe(FieldMask.Health | FieldMask.Position);
  });

  test("moving an entity keeps the grid in sync", () => {
    const w = world(300);
    const a = w.create(EntityKind.Vehicle, { position: at(10, 10) });
    expect(w.grid.cell(a.id)).toEqual({ cx: 0, cy: 0 });

    a.setPosition(at(400, 10));
    expect(w.grid.cell(a.id)).toEqual({ cx: 1, cy: 0 });
    expect(w.grid.idsAround(at(400, 10), 0)).toEqual([a.id]);
    expect(w.grid.idsAround(at(10, 10), 0)).toEqual([]);
  });
});

describe("viewer streaming", () => {
  test("spawns an entity once, then sends nothing until it changes", () => {
    const w = world();
    const viewer = w.create(EntityKind.Player, { position: at(0, 0) });
    const car = w.create(EntityKind.Vehicle, { position: at(400, 0), name: "Sultan" });
    const stream = new ViewerStream(viewer.id);

    const first = stream.collect(w, 1);
    expect(first.spawns.map((s) => s.id)).toEqual([car.id]);
    expect(first.updates).toHaveLength(0);
    expect(stream.knows(car.id)).toBe(true);

    const second = stream.collect(w, 2);
    expect(second.spawns).toHaveLength(0);
    expect(second.updates).toHaveLength(0);
    expect(second.removed).toHaveLength(0);
  });

  test("hysteresis: release only after leaving the outer ring", () => {
    const w = world(300);
    const viewer = w.create(EntityKind.Player, { position: at(0, 0) });
    const car = w.create(EntityKind.Vehicle, { position: at(400, 0) }); // cell 1
    const stream = new ViewerStream(viewer.id);

    stream.collect(w, 1);
    expect(stream.knows(car.id)).toBe(true);

    car.setPosition(at(700, 0)); // cell 2: outside acquire, inside release
    const held = stream.collect(w, 2);
    expect(stream.knows(car.id)).toBe(true);
    expect(held.removed).not.toContain(car.id);
    // The move is still an update, not a re-spawn.
    expect(held.updates).toHaveLength(1);

    car.setPosition(at(1000, 0)); // cell 3: beyond release
    const gone = stream.collect(w, 3);
    expect(stream.knows(car.id)).toBe(false);
    expect(gone.removed).toEqual([car.id]);
  });

  test("does not stream the viewer to itself", () => {
    const w = world();
    const viewer = w.create(EntityKind.Player, { position: at(0, 0) });
    const stream = new ViewerStream(viewer.id);
    const frame = stream.collect(w, 1);
    expect(frame.spawns).toHaveLength(0);
    expect(stream.knows(viewer.id)).toBe(false);
  });

  test("delta masks match the fields changed since the last send", () => {
    const w = world();
    const viewer = w.create(EntityKind.Player, { position: at(0, 0) });
    const car = w.create(EntityKind.Vehicle, { position: at(50, 0), name: "Bravura" });
    const stream = new ViewerStream(viewer.id);

    stream.collect(w, 1);
    car.setPosition(at(60, 0));
    car.setHealth(40);

    const frame = stream.collect(w, 2);
    expect(frame.updates).toHaveLength(1);

    const frameBytes = encodeDelta(2, 0, frame.removed, frame.spawns, frame.updates);
    const decoded = decodeDelta(frameBytes).updates[0]!;
    expect(decoded.mask).toBe(FieldMask.Position | FieldMask.Health);
    expect(decoded.position).toEqual({ x: 60, y: 0, z: 0 });
    expect(decoded.health).toBe(40);

    // With the baseline advanced, the next tick is empty.
    expect(stream.collect(w, 3).updates).toHaveLength(0);
  });

  test("respects the byte budget and catches up on later ticks", () => {
    const w = world(300);
    const viewer = w.create(EntityKind.Player, { position: at(0, 0) });
    const ids: number[] = [];
    for (let i = 0; i < 12; i++) {
      ids.push(w.create(EntityKind.Vehicle, { position: at(40 + i * 10, 0) }).id);
    }

    const stream = new ViewerStream(viewer.id);
    const first = stream.collect(w, 1, { budgetBytes: 128 });
    expect(first.overflow).toBe(true);
    expect(first.bytes).toBeLessThanOrEqual(128);
    expect(first.spawns.length).toBeGreaterThan(0);
    expect(first.spawns.length).toBeLessThan(ids.length);

    // Subsequent ticks fill in the rest without duplicates.
    let sent = new Set(first.spawns.map((s) => s.id));
    for (let tick = 2; tick < 10 && sent.size < ids.length; tick++) {
      const frame = stream.collect(w, tick, { budgetBytes: 128 });
      for (const spawn of frame.spawns) sent.add(spawn.id);
    }
    expect(sent.size).toBe(ids.length);
  });

  test("a destroyed entity is removed for every viewer that knew it", () => {
    const w = world();
    const viewer = w.create(EntityKind.Player, { position: at(0, 0) });
    const car = w.create(EntityKind.Vehicle, { position: at(50, 0) });
    const stream = new ViewerStream(viewer.id);

    stream.collect(w, 1);
    expect(stream.knows(car.id)).toBe(true);

    w.destroy(car.id);
    const frame = stream.collect(w, 2);
    expect(frame.removed).toEqual([car.id]);
    expect(frame.spawns).toHaveLength(0);
  });

  test("release ring must not be smaller than acquire ring", () => {
    const w = world();
    const viewer = w.create(EntityKind.Player, { position: at(0, 0) });
    const stream = new ViewerStream(viewer.id);
    expect(() => stream.collect(w, 1, { acquireRing: 2, releaseRing: 1 })).toThrow();
  });
});
