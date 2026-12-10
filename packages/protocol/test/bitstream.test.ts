/**
 * SPDX-License-Identifier: MPL-2.0
 */
import { describe, expect, test } from "bun:test";
import { BitReader, BitWriter } from "../src/bitstream.ts";
import {
  readVarInt32,
  readVarUInt32,
  unzigzag32,
  writeVarInt32,
  writeVarUInt32,
  zigzag32,
} from "../src/varint.ts";

/** Deterministic PRNG so a failure is always reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function maskFor(count: number): number {
  return count >= 32 ? 0xffffffff : 2 ** count - 1;
}

const ITERS = Number(process.env.FUZZ_ITERS ?? 200_000);

describe("BitWriter/BitReader", () => {
  test("packs the first bit into the least significant bit (RakNet order)", () => {
    const w = new BitWriter(1);
    w.writeBit(1).writeBit(0).writeBit(1).alignToByte();
    expect([...w.toBytes()]).toEqual([0b0000_0101]);
    expect(w.bitLength).toBe(8);
  });

  test("32-bit edge values round-trip", () => {
    for (const value of [0, 1, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff]) {
      const w = new BitWriter(4).writeBits(value, 32);
      expect(new BitReader(w.toBytes()).readBits(32)).toBe(value >>> 0);
    }
  });

  test("64-bit values round-trip through bigint", () => {
    const values = [0n, 1n, 2n ** 63n, 2n ** 64n - 1n, 0x0123456789abcdefn];
    for (const value of values) {
      const w = new BitWriter(8).writeUInt64(value);
      expect(new BitReader(w.toBytes()).readUInt64()).toBe(value);
    }
    expect(() => new BitWriter(8).writeUInt64(2n ** 64n)).toThrow(RangeError);
  });

  test("bytes survive unaligned offsets", () => {
    const payload = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00, 0x42]);
    const w = new BitWriter(4).writeBits(0b101, 3).writeBytes(payload).alignToByte();

    const r = new BitReader(w.toBytes()).skip(3);
    expect([...r.readBytes(payload.length)]).toEqual([...payload]);
  });

  test("growth past initial capacity preserves content", () => {
    const w = new BitWriter(1);
    for (let i = 0; i < 10_000; i++) w.writeBits(i & 0xff, 8);
    const bytes = w.toBytes();
    expect(bytes.length).toBe(10_000);
    const r = new BitReader(bytes);
    for (let i = 0; i < 10_000; i++) expect(r.readBits(8)).toBe(i & 0xff);
  });

  test("reading past the end throws instead of returning garbage", () => {
    const r = new BitReader(new Uint8Array([0xff]));
    expect(r.readBits(8)).toBe(0xff);
    expect(() => r.readBit()).toThrow(RangeError);
    expect(() => new BitReader(new Uint8Array([0xff])).readBits(9)).toThrow(RangeError);
    expect(() => new BitReader(new Uint8Array([1, 2, 3]), 20).readBytes(3)).toThrow(RangeError);
  });

  test("randomized bit round-trip", () => {
    const rand = mulberry32(0x5a17);

    for (let iter = 0; iter < ITERS; iter++) {
      const w = new BitWriter(1 + Math.floor(rand() * 4));
      const plan: Array<[value: number, count: number]> = [];
      const fields = 1 + Math.floor(rand() * 12);

      for (let f = 0; f < fields; f++) {
        const value = (rand() * 4294967296) >>> 0;
        const count = Math.floor(rand() * 33);
        plan.push([value, count]);
        w.writeBits(value, count);
      }

      const r = new BitReader(w.toBytes(), w.bitLength);
      for (const [value, count] of plan) {
        const got = r.readBits(count);
        const expected = (value & maskFor(count)) >>> 0;
        // Direct comparison: expect() per field costs more than the codec itself.
        if (got !== expected) {
          throw new Error(
            `iteration ${iter}: value=${value} count=${count} got=${got} expected=${expected}`,
          );
        }
      }
      if (r.remaining !== 0) {
        throw new Error(`iteration ${iter}: ${r.remaining} bits left unread`);
      }
    }

    expect(ITERS).toBeGreaterThan(0);
  }, 180_000);

  test("varint round-trip and known LEB128 encoding", () => {
    const w = new BitWriter(8);
    writeVarUInt32(w, 300);
    expect([...w.toBytes()]).toEqual([0xac, 0x02]);

    for (const value of [0, 1, 127, 128, 300, 0xffff, 0x100000, 0xffffffff]) {
      const bw = new BitWriter(8);
      writeVarUInt32(bw, value);
      expect(readVarUInt32(new BitReader(bw.toBytes()))).toBe(value >>> 0);
    }

    for (const value of [0, -1, 1, -2, 2, -2147483648, 2147483647]) {
      expect(unzigzag32(zigzag32(value))).toBe(value);
      const bw = new BitWriter(8);
      writeVarInt32(bw, value);
      expect(readVarInt32(new BitReader(bw.toBytes()))).toBe(value);
    }
  });

  test("varint rejects unaligned streams", () => {
    const w = new BitWriter(4).writeBit(1);
    expect(() => writeVarUInt32(w, 1)).toThrow(RangeError);
    const r = new BitReader(new Uint8Array(4)).skip(1);
    expect(() => readVarUInt32(r)).toThrow(RangeError);
  });
});
