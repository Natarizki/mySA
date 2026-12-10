/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Variable-length integers. LEB128 with 7 payload bits per byte, plus the
 * zigzag mapping used for signed values.
 */
import type { BitReader, BitWriter } from "./bitstream.ts";

function assertAligned(aligned: boolean, what: string): void {
  if (!aligned) throw new RangeError(`${what}: stream must be byte-aligned`);
}

export function zigzag32(value: number): number {
  return ((value << 1) ^ (value >> 31)) >>> 0;
}

export function unzigzag32(value: number): number {
  return ((value >>> 1) ^ -(value & 1)) | 0;
}

/** Write an unsigned 32-bit LEB128 varint. */
export function writeVarUInt32(w: BitWriter, value: number): void {
  assertAligned(w.aligned, "writeVarUInt32");
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new RangeError(`writeVarUInt32: out of range: ${value}`);
  }

  let rest = value >>> 0;
  do {
    const byte = rest & 0x7f;
    rest >>>= 7;
    w.writeBits(rest === 0 ? byte : byte | 0x80, 8);
  } while (rest !== 0);
}

/** Read an unsigned 32-bit LEB128 varint. */
export function readVarUInt32(r: BitReader): number {
  assertAligned(r.aligned, "readVarUInt32");

  let value = 0;
  let shift = 0;
  for (let i = 0; i < 5; i++) {
    const byte = r.readBits(8);
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return value >>> 0;
    shift += 7;
  }
  throw new RangeError("readVarUInt32: value exceeds 32 bits");
}

export function writeVarInt32(w: BitWriter, value: number): void {
  writeVarUInt32(w, zigzag32(value));
}

export function readVarInt32(r: BitReader): number {
  return unzigzag32(readVarUInt32(r));
}
