/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Declarative packet schemas.
 *
 * Fields are written back to back with no implicit alignment, because the
 * SA-MP wire format is bit-packed. Codecs that require byte alignment (varints,
 * raw bytes) assert it themselves.
 */
import { BitReader, BitWriter } from "./bitstream.ts";
import { readVarInt32, readVarUInt32, writeVarInt32, writeVarUInt32 } from "./varint.ts";

export interface Codec<T> {
  readonly kind: string;
  write(w: BitWriter, value: T): void;
  read(r: BitReader): T;
}

export const u8: Codec<number> = {
  kind: "u8",
  write: (w, v) => void w.writeBits(v, 8),
  read: (r) => r.readBits(8),
};

export const u16: Codec<number> = {
  kind: "u16",
  write: (w, v) => void w.writeBits(v, 16),
  read: (r) => r.readBits(16),
};

export const u32: Codec<number> = {
  kind: "u32",
  write: (w, v) => void w.writeBits(v, 32),
  read: (r) => r.readBits(32),
};

export const i32: Codec<number> = {
  kind: "i32",
  write: (w, v) => void w.writeBits(v, 32),
  read: (r) => r.readBits(32) | 0,
};

export const bool: Codec<boolean> = {
  kind: "bool",
  write: (w, v) => void w.writeBit(v ? 1 : 0),
  read: (r) => r.readBit() === 1,
};

export const f32: Codec<number> = {
  kind: "f32",
  write: (w, v) => {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, v, true);
    w.writeBits(view.getUint32(0, true), 32);
  },
  read: (r) => {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, r.readBits(32), true);
    return view.getFloat32(0, true);
  },
};

export const varUInt: Codec<number> = {
  kind: "varUInt",
  write: (w, v) => writeVarUInt32(w, v),
  read: (r) => readVarUInt32(r),
};

export const varInt: Codec<number> = {
  kind: "varInt",
  write: (w, v) => writeVarInt32(w, v),
  read: (r) => readVarInt32(r),
};

/** Fixed-length byte block. */
export function bytes(length: number): Codec<Uint8Array> {
  return {
    kind: `bytes(${length})`,
    write: (w, v) => {
      if (v.length !== length) throw new RangeError(`bytes(${length}): got ${v.length}`);
      w.writeBytes(v);
    },
    read: (r) => r.readBytes(length),
  };
}

/** Length-prefixed byte block with a 16-bit count. */
export const shortBytes: Codec<Uint8Array> = {
  kind: "shortBytes",
  write: (w, v) => {
    if (v.length > 0xffff) throw new RangeError(`shortBytes: ${v.length} exceeds 65535`);
    w.writeBits(v.length, 16);
    w.writeBytes(v);
  },
  read: (r) => r.readBytes(r.readBits(16)),
};

export type Shape = Record<string, Codec<unknown>>;

export type ShapeValue<S extends Shape> = {
  [K in keyof S]: S[K] extends Codec<infer T> ? T : never;
};

export interface PacketSchema<S extends Shape = Shape> {
  readonly name: string;
  readonly id: number;
  readonly fields: S;
}

export function definePacket<const S extends Shape>(
  name: string,
  id: number,
  fields: S,
): PacketSchema<S> {
  if (!Number.isInteger(id) || id < 0 || id > 0xffff) {
    throw new RangeError(`definePacket(${name}): id out of range: ${id}`);
  }
  return { name, id, fields };
}

/** Encode fields only; the caller frames the packet id if it needs one. */
export function encodeFields<S extends Shape>(schema: PacketSchema<S>, value: ShapeValue<S>): Uint8Array {
  const w = new BitWriter(64);
  for (const key of Object.keys(schema.fields) as Array<keyof S & string>) {
    schema.fields[key]!.write(w, value[key]);
  }
  return w.alignToByte().toBytes();
}

export function decodeFields<S extends Shape>(
  schema: PacketSchema<S>,
  data: Uint8Array,
): ShapeValue<S> {
  const r = new BitReader(data);
  const out = {} as ShapeValue<S>;
  for (const key of Object.keys(schema.fields) as Array<keyof S & string>) {
    out[key] = schema.fields[key]!.read(r) as ShapeValue<S>[keyof S & string];
  }
  return out;
}
