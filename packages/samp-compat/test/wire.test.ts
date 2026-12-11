/**
 * SPDX-License-Identifier: MPL-2.0
 */
import { describe, expect, test } from "bun:test";
import { SampReader, SampWriter } from "../src/wire.ts";

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function writer(): SampWriter {
  return new SampWriter(64);
}

describe("SA-MP wire primitives", () => {
  test("little-endian integers match the on-wire byte order", () => {
    const w = writer();
    w.u8(0xab).u16(0x1234).u24(0x010203).u32(0xdeadbeef);
    expect(hex(w.toBytes())).toBe("ab3412030201efbeadde");

    const r = new SampReader(w.toBytes());
    expect(r.u8()).toBe(0xab);
    expect(r.u16()).toBe(0x1234);
    expect(r.u24()).toBe(0x010203);
    expect(r.u32()).toBe(0xdeadbeef);
  });

  test("signed integers use two's complement little-endian", () => {
    const w = writer();
    w.i8(-1).i16(-2).i32(-3);
    expect(hex(w.toBytes())).toBe("fffefffdffffff");

    const r = new SampReader(w.toBytes());
    expect(r.i8()).toBe(-1);
    expect(r.i16()).toBe(-2);
    expect(r.i32()).toBe(-3);
  });

  test("floats are raw IEEE-754 single precision", () => {
    const w = writer();
    w.f32(1.5).f32(-2).f32(3);
    expect(hex(w.toBytes())).toBe("0000c03f000000c000004040");

    const r = new SampReader(w.toBytes());
    expect(r.f32()).toBe(1.5);
    expect(r.f32()).toBe(-2);
    expect(r.f32()).toBe(3);
  });

  test("raw vec3 and quat are little-endian floats", () => {
    const w = writer();
    w.vec3({ x: 1.5, y: -2, z: 3 });
    w.quatRaw({ w: 1, x: 0, y: 0, z: 0 });
    expect(hex(w.toBytes())).toBe("0000c03f000000c0000040400000803f000000000000000000000000");

    const r = new SampReader(w.toBytes());
    expect(r.vec3()).toEqual({ x: 1.5, y: -2, z: 3 });
    expect(r.quatRaw()).toEqual({ w: 1, x: 0, y: 0, z: 0 });
  });

  test("length-prefixed strings", () => {
    const w = writer();
    w.str8("SA-MP").str16("hi").str32("x");
    expect(hex(w.toBytes())).toBe("0553412d4d50020068690100000078");

    const r = new SampReader(w.toBytes());
    expect(r.str8()).toBe("SA-MP");
    expect(r.str16()).toBe("hi");
    expect(r.str32()).toBe("x");
  });

  test("compressed unsigned integer golden vectors", () => {
    const cases: Array<[number, string, number]> = [
      [0, "f0", 8],
      [1, "f1", 8],
      [127, "e7f0", 12], // 0x7f has a zero high nibble -> 4-bit final
      [0x1234, "c68240", 19],
    ];
    for (const [value, expected, bitLength] of cases) {
      const w = writer();
      w.compressedUint(value, 32);
      expect(w.bitLength).toBe(bitLength);
      expect(hex(w.toBytes())).toBe(expected);
      const r = new SampReader(w.toBytes(), bitLength);
      expect(r.compressedUint(32)).toBe(value);
    }
  });

  test("compressed signed integer golden vectors", () => {
    const cases: Array<[number, string, number]> = [
      [-1, "ff", 8],
      [-256, "e000", 12],
      [-128, "e800", 12],
    ];
    for (const [value, expected, bitLength] of cases) {
      const w = writer();
      w.compressedInt(value, 32);
      expect(w.bitLength).toBe(bitLength);
      expect(hex(w.toBytes())).toBe(expected);
      const r = new SampReader(w.toBytes(), bitLength);
      expect(r.compressedInt(32)).toBe(value);
    }
  });

  test("compressed integer round-trips at every width", () => {
    for (const bits of [8, 16, 32] as const) {
      const max = bits === 32 ? 0xffffffff : 2 ** bits - 1;
      for (const value of [0, 1, 2, 7, 8, 255, 256, 0x7fff, max]) {
        if (value > max) continue;
        const w = writer();
        w.compressedUint(value, bits);
        const r = new SampReader(w.toBytes(), w.bitLength);
        expect(r.compressedUint(bits)).toBe(value);
      }
    }
  });

  test("compressed signed integer round-trips at 16 and 32 bits", () => {
    for (const bits of [16, 32] as const) {
      const values = [0, 1, -1, 127, -128, 256, -256, 0x7fff, -0x8000, bits === 32 ? 0x7fffffff : 0x7fff];
      for (const value of values) {
        if (value < -(2 ** (bits - 1)) || value > 2 ** (bits - 1) - 1) continue;
        const w = writer();
        w.compressedInt(value, bits);
        const r = new SampReader(w.toBytes(), w.bitLength);
        expect(r.compressedInt(bits)).toBe(value);
      }
    }
  });

  test("compressed float quantisation", () => {
    const cases: Array<[number, string]> = [
      [0, "ff7f"],
      [1, "ffff"],
      [-1, "0000"],
      [0.5, "ffbf"],
      [-0.5, "ff3f"],
    ];
    for (const [value, expected] of cases) {
      const w = writer();
      w.compressedFloat(value);
      expect(hex(w.toBytes())).toBe(expected);
      const r = new SampReader(w.toBytes());
      expect(r.compressedFloat()).toBeCloseTo(value, 3);
    }
  });

  test("normalised quaternion is four sign bits plus three u16", () => {
    const identity = { w: 1, x: 0, y: 0, z: 0 };
    const w = writer();
    w.normQuat(identity);
    expect(w.bitLength).toBe(4 + 3 * 16);
    expect(hex(w.toBytes())).toBe("00000000000000");

    const r = new SampReader(w.toBytes(), w.bitLength);
    const q = r.normQuat();
    expect(q.w).toBeCloseTo(1, 6);
    expect(q.x).toBe(0);
    expect(q.y).toBe(0);
    expect(q.z).toBe(0);
  });

  test("normalised quaternion round-trips a unit rotation", () => {
    const q = { w: 0.70710677, x: 0, y: 0.70710677, z: 0 };
    const w = writer();
    w.normQuat(q);
    const r = new SampReader(w.toBytes(), w.bitLength);
    const back = r.normQuat();
    expect(back.x).toBeCloseTo(q.x, 3);
    expect(back.y).toBeCloseTo(q.y, 3);
    expect(back.z).toBeCloseTo(q.z, 3);
    expect(back.w).toBeCloseTo(q.w, 3);
  });

  test("compressed vec3 golden vector", () => {
    const w = writer();
    w.compressedVec3({ x: 3, y: 4, z: 0 });
    expect(hex(w.toBytes())).toBe("0000a040cccc65e6ff7f");

    const magnitude = 5;
    const r = new SampReader(w.toBytes());
    expect(r.f32()).toBe(magnitude);
    expect(r.compressedFloat() * magnitude).toBeCloseTo(3, 2);
    expect(r.compressedFloat() * magnitude).toBeCloseTo(4, 2);
    expect(r.compressedFloat() * magnitude).toBeCloseTo(0, 2);
  });

  test("percent pair packs server-bound and reads client-bound forms", () => {
    const packed = writer();
    packed.percentPairPacked({ x: 100, y: 50 });
    expect(hex(packed.toBytes())).toBe("f8");
    expect(new SampReader(packed.toBytes()).percentPairPacked()).toEqual({ x: 15, y: 8 });

    const raw = writer();
    raw.percentPairRaw({ x: 100, y: 50 });
    expect(hex(raw.toBytes())).toBe("6432");
    expect(new SampReader(raw.toBytes()).percentPairRaw()).toEqual({ x: 100, y: 50 });
  });

  test("unaligned fields survive a round-trip", () => {
    const w = writer();
    w.bit(1).u16(0x1234).bit(0).compressedUint(0x1234, 32).f32(2.5);
    const r = new SampReader(w.toBytes(), w.bitLength);
    expect(r.bit()).toBe(true);
    expect(r.u16()).toBe(0x1234);
    expect(r.bit()).toBe(false);
    expect(r.compressedUint(32)).toBe(0x1234);
    expect(r.f32()).toBe(2.5);
  });
});
