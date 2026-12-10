/**
 * SPDX-License-Identifier: MPL-2.0
 */
import { describe, expect, test } from "bun:test";
import { BitReader, BitWriter } from "../src/bitstream.ts";
import { Namespace } from "../src/ids.ts";
import { PacketRegistry } from "../src/registry.ts";
import {
  bytes,
  decodeFields,
  definePacket,
  encodeFields,
  f32,
  i32,
  shortBytes,
  u16,
  u8,
  varInt,
} from "../src/schema.ts";

const Position = definePacket("Position", 0x21, {
  x: f32,
  y: f32,
  z: f32,
  interior: u8,
  health: f32,
});

const Command = definePacket("Command", 0x42, {
  playerId: u16,
  delta: i32,
  note: shortBytes,
  flag: varInt,
});

describe("schema", () => {
  test("round-trips a struct with floats", () => {
    const value = { x: 1234.5, y: -987.25, z: 0.125, interior: 7, health: 99.5 };
    const encoded = encodeFields(Position, value);
    expect(decodeFields(Position, encoded)).toEqual(value);
  });

  test("round-trips mixed widths, bytes and varints", () => {
    const value = {
      playerId: 65535,
      delta: -123456,
      note: new Uint8Array([1, 2, 3, 4, 5]),
      flag: 300,
    };
    const encoded = encodeFields(Command, value);
    const decoded = decodeFields(Command, encoded);
    expect(decoded.playerId).toBe(value.playerId);
    expect(decoded.delta).toBe(value.delta);
    expect([...decoded.note]).toEqual([...value.note]);
    expect(decoded.flag).toBe(value.flag);
  });

  test("rejects wrong fixed-length payloads", () => {
    const Fixed = definePacket("Fixed", 1, { data: bytes(4) });
    expect(() =>
      encodeFields(Fixed, { data: new Uint8Array(3) } as never),
    ).toThrow(RangeError);
  });

  test("floats keep exact bit patterns", () => {
    for (const value of [0, -0, 1.5, -3.25, 1e-8, 3.4028234663852886e38]) {
      const w = new BitWriter(4);
      f32.write(w, value);
      const back = f32.read(new BitReader(w.toBytes()));
      // float32 only round-trips values that are exactly representable.
      expect(Object.is(back, Math.fround(value))).toBe(true);
    }
  });
});

describe("registry", () => {
  test("keys packets by namespace, profile and id", () => {
    const registry = new PacketRegistry();
    registry.register(Namespace.SampRpc, "0.3.7", Command);
    registry.register(Namespace.SampRpc, "0.3.DL", Command);

    expect(registry.get(Namespace.SampRpc, "0.3.7", Command.id)?.schema.name).toBe("Command");
    expect(registry.get(Namespace.SampRpc, "0.3.DL", Command.id)?.schema.name).toBe("Command");
    expect(registry.get(Namespace.SampSync, "0.3.7", Command.id)).toBeUndefined();
    expect(registry.forProfile("0.3.7")).toHaveLength(1);
  });

  test("rejects duplicate registrations", () => {
    const registry = new PacketRegistry();
    registry.register(Namespace.MySA, "native", Command);
    expect(() => registry.register(Namespace.MySA, "native", Command)).toThrow(/duplicate/);
  });
});
