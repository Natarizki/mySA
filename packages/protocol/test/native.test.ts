/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Native protocol codec: round trips, quantization and field masks.
 */
import { describe, expect, test } from "bun:test";
import {
  EntityKind,
  FieldMask,
  NATIVE_PROTOCOL_VERSION,
  decodeAck,
  decodeDelta,
  decodeHello,
  decodeKick,
  decodeWelcome,
  encodeAck,
  encodeDelta,
  encodeHello,
  encodeKick,
  encodeSpawn,
  encodeUpdate,
  encodeWelcome,
  type WireEntity,
} from "../src/native.ts";

const exact: WireEntity = {
  id: 7,
  kind: EntityKind.Vehicle,
  position: { x: 123.375, y: -456.5, z: 10.125 },
  rotation: { x: 0, y: 90, z: 180 },
  velocity: { x: 1.25, y: -0.5, z: 0 },
  health: 250,
  model: 411,
  skin: 3,
  name: "Infernus",
};

describe("native handshake messages", () => {
  test("hello round trips name and version", () => {
    const bytes = encodeHello({ protocol: NATIVE_PROTOCOL_VERSION, name: "Natarizki", version: "0.1.0" });
    expect(decodeHello(bytes)).toEqual({
      protocol: NATIVE_PROTOCOL_VERSION,
      name: "Natarizki",
      version: "0.1.0",
    });
  });

  test("welcome round trips spawn state at 1/8 m precision", () => {
    const bytes = encodeWelcome({
      playerId: 42,
      tickRate: 30,
      cellSize: 300,
      serverTime: 0xdeadbeef,
      position: exact.position,
      rotation: exact.rotation,
      model: 0,
      skin: 12,
      health: 100,
    });
    const decoded = decodeWelcome(bytes);
    expect(decoded.playerId).toBe(42);
    expect(decoded.tickRate).toBe(30);
    expect(decoded.cellSize).toBe(300);
    expect(decoded.serverTime).toBe(0xdeadbeef);
    expect(decoded.position).toEqual(exact.position);
    expect(decoded.rotation.x).toBeCloseTo(0, 6);
    expect(decoded.rotation.y).toBeCloseTo(90, 6);
    expect(decoded.rotation.z).toBeCloseTo(180, 6);
    expect(decoded.skin).toBe(12);
  });

  test("ack and kick round trip", () => {
    expect(decodeAck(encodeAck(0x01020304))).toBe(0x01020304);
    expect(decodeKick(encodeKick("server full"))).toBe("server full");
  });

  test("rejects a name that exceeds the wire limit", () => {
    expect(() => encodeHello({ protocol: 1, name: "x".repeat(33), version: "1" })).toThrow();
  });
});

describe("native delta messages", () => {
  test("spawn and update bodies round trip through a delta frame", () => {
    const spawn = encodeSpawn(exact);
    const update = encodeUpdate(
      { ...exact, position: { x: 200, y: -300.25, z: 11 }, health: 199 },
      FieldMask.Position | FieldMask.Health,
    );

    const bytes = encodeDelta(77, 76, [9, 10], [spawn], [update]);
    const delta = decodeDelta(bytes);

    expect(delta.tick).toBe(77);
    expect(delta.ackTick).toBe(76);
    expect(delta.removed).toEqual([9, 10]);
    expect(delta.spawns).toHaveLength(1);
    expect(delta.spawns[0]).toEqual(exact);

    expect(delta.updates).toHaveLength(1);
    const changed = delta.updates[0]!;
    expect(changed.id).toBe(7);
    expect(changed.mask).toBe(FieldMask.Position | FieldMask.Health);
    expect(changed.position).toEqual({ x: 200, y: -300.25, z: 11 });
    expect(changed.health).toBe(199);
    // Fields outside the mask stay absent.
    expect(changed.rotation).toBeUndefined();
    expect(changed.velocity).toBeUndefined();
    expect(changed.name).toBeUndefined();
  });

  test("an update only encodes the masked fields", () => {
    const positionOnly = encodeUpdate(exact, FieldMask.Position).bytes;
    const frame = encodeDelta(1, 0, [], [], [encodeUpdate(exact, FieldMask.Position)]);
    const decoded = decodeDelta(frame).updates[0]!;

    expect(decoded.position).toEqual(exact.position);
    expect(decoded.health).toBeUndefined();
    expect(decoded.model).toBeUndefined();
    // 4-byte id + 1-byte mask + 6-byte quantized position.
    expect(positionOnly.length).toBe(11);
  });

  test("empty update masks are refused", () => {
    expect(() => encodeUpdate(exact, 0)).toThrow();
  });

  test("positions beyond the quantized range are refused", () => {
    expect(() => encodeSpawn({ ...exact, position: { x: 5000, y: 0, z: 0 } })).toThrow();
  });
});
