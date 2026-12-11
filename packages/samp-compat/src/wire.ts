/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * SA-MP wire primitives.
 *
 * This is a bit-level port of open.mp's `NetworkBitStream` helpers, which are
 * themselves the reference for what a SA-MP 0.3.7 / 0.3.DL client puts on the
 * wire. Source of truth:
 *
 *   open.mp            Shared/Network/bitstream.{hpp,cpp} @ f223fbd9
 *   open.mp            Shared/NetCode/*.hpp            @ 2b4a69dd
 *
 * Bit order matches the RakNet `BitStream` used by SA-MP: most significant bit
 * first inside every byte, with a partial field left-aligned. Integers larger
 * than one byte are written in little-endian byte order, one byte at a time.
 *
 * The compressed-int scheme is RakNet's "byte match" encoding, *not* LEB128.
 * It is reproduced bit-for-bit below (`writeCompressedUint` /
 * `readCompressedUint`), including the 4-bit final-nibble shortcut.
 */
import { BitReader, BitWriter } from "@mysa/protocol";

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec4 {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** Rotation quaternion, laid out like `glm::quat`: w, x, y, z. */
export interface Quat {
  w: number;
  x: number;
  y: number;
  z: number;
}

const F32 = new DataView(new ArrayBuffer(4));

/** Raw IEEE-754 single precision bits, as a little-endian u32. */
export function floatToU32(value: number): number {
  F32.setFloat32(0, value, true);
  return F32.getUint32(0, true);
}

/** Reinterpret a little-endian u32 as an IEEE-754 single. */
export function u32ToFloat(bits: number): number {
  F32.setUint32(0, bits >>> 0, true);
  return F32.getFloat32(0, true);
}

const COMPRESSED_VEC_EPSILON = 0.00001;

/**
 * Writer for SA-MP netcode payloads. Wraps the shared MSB-first `BitWriter`
 * and exposes only the operations the legacy protocol actually uses.
 */
export class SampWriter {
  readonly stream: BitWriter;

  constructor(bytes = 256) {
    this.stream = new BitWriter(bytes);
  }

  get bitLength(): number {
    return this.stream.bitLength;
  }

  get aligned(): boolean {
    return this.stream.aligned;
  }

  toBytes(): Uint8Array {
    return this.stream.toBytes();
  }

  bit(value: boolean | number): this {
    this.stream.writeBit(value ? 1 : 0);
    return this;
  }

  bits(value: number, count: number): this {
    this.stream.writeBits(value, count);
    return this;
  }

  alignToByte(): this {
    this.stream.alignToByte();
    return this;
  }

  u8(value: number): this {
    this.stream.writeUIntLe(value, 1);
    return this;
  }

  i8(value: number): this {
    return this.u8(value & 0xff);
  }

  u16(value: number): this {
    this.stream.writeUIntLe(value, 2);
    return this;
  }

  i16(value: number): this {
    return this.u16(value & 0xffff);
  }

  u24(value: number): this {
    this.stream.writeUIntLe(value, 3);
    return this;
  }

  u32(value: number): this {
    this.stream.writeUIntLe(value, 4);
    return this;
  }

  i32(value: number): this {
    return this.u32(value >>> 0);
  }

  f32(value: number): this {
    return this.u32(floatToU32(value));
  }

  bytes(value: Uint8Array): this {
    this.stream.writeBytes(value);
    return this;
  }

  /** `writeDynStr8`: length-prefixed byte string, no terminator. */
  str8(value: string): this {
    const bytes = encodeLatin1(value);
    this.u8(bytes.length);
    this.bytes(bytes);
    return this;
  }

  /** `writeDynStr16`: 16-bit length prefix. */
  str16(value: string): this {
    const bytes = encodeLatin1(value);
    this.u16(bytes.length);
    this.bytes(bytes);
    return this;
  }

  /** `writeDynStr32`: 32-bit length prefix. */
  str32(value: string): this {
    const bytes = encodeLatin1(value);
    this.u32(bytes.length);
    this.bytes(bytes);
    return this;
  }

  /**
   * RakNet compressed unsigned integer (`WriteCompressed` with
   * `unsignedData = true`). `bits` must be a multiple of 8 (8/16/32/64).
   */
  compressedUint(value: number, bits = 32): this {
    return this.#compressedIntegral(value >>> 0, bits, true);
  }

  /**
   * RakNet compressed signed integer (`WriteCompressed` with
   * `unsignedData = false`): identical shape, but 0xFF high bytes collapse.
   */
  compressedInt(value: number, bits = 32): this {
    return this.#compressedIntegral(value >>> 0, bits, false);
  }

  /** `WriteCompressed(float)`: u16 quantisation into [-1, 1]. */
  compressedFloat(value: number): this {
    let v = value;
    if (v < -1) v = -1;
    if (v > 1) v = 1;
    return this.u16(Math.trunc((v + 1) * 32767.5));
  }

  /** Raw `Vector3`: three little-endian floats. */
  vec3(value: Vec3): this {
    return this.f32(value.x).f32(value.y).f32(value.z);
  }

  /** Raw `Vector4`: four little-endian floats. */
  vec4(value: Vec4): this {
    return this.f32(value.x).f32(value.y).f32(value.z).f32(value.w);
  }

  /** Raw `glm::quat`: w, x, y, z as four little-endian floats. */
  quatRaw(value: Quat): this {
    return this.f32(value.w).f32(value.x).f32(value.y).f32(value.z);
  }

  /** `WriteNormQuat`: four sign bits then three u16 magnitudes (x, y, z). */
  normQuat(value: Quat): this {
    this.bit(value.w < 0);
    this.bit(value.x < 0);
    this.bit(value.y < 0);
    this.bit(value.z < 0);
    this.u16(Math.trunc(Math.abs(value.x) * 65535));
    this.u16(Math.trunc(Math.abs(value.y) * 65535));
    this.u16(Math.trunc(Math.abs(value.z) * 65535));
    return this;
  }

  /** `writeCompressedVEC3`: magnitude float, then three compressed floats. */
  compressedVec3(value: Vec3): this {
    const magnitude = Math.sqrt(value.x * value.x + value.y * value.y + value.z * value.z);
    this.f32(magnitude);
    if (magnitude > COMPRESSED_VEC_EPSILON) {
      this.compressedFloat(value.x / magnitude);
      this.compressedFloat(value.y / magnitude);
      this.compressedFloat(value.z / magnitude);
    }
    return this;
  }

  /**
   * `writeCompressedPercentPair`: two 4-bit percent values in one byte.
   * Used server -> client. See `percentPairRaw` for the other direction.
   */
  percentPairPacked(value: Vec2): this {
    const q = (v: number): number => (v >= 100 ? 0x0f : Math.ceil(v / 7) & 0x0f);
    return this.u8((q(value.x) << 4) | q(value.y));
  }

  /** Two separate bytes (health, armour). Used client -> server. */
  percentPairRaw(value: Vec2): this {
    return this.u8(value.x).u8(value.y);
  }

  #compressedIntegral(value: number, bits: number, unsigned: boolean): this {
    if (!Number.isInteger(bits) || bits < 8 || bits % 8 !== 0 || bits > 64) {
      throw new RangeError(`compressed integer: bits must be a multiple of 8 in 8..64, got ${bits}`);
    }

    const size = bits >>> 3;
    const buf = new Uint8Array(size);
    let v = value;
    for (let i = 0; i < size; i++) {
      buf[i] = v & 0xff;
      v = Math.floor(v / 256);
    }

    const byteMatch = unsigned ? 0x00 : 0xff;
    let currentByte = size - 1;

    while (currentByte > 0) {
      if (buf[currentByte] === byteMatch) {
        this.bit(1);
      } else {
        this.bit(0);
        for (let i = 0; i <= currentByte; i++) this.u8(buf[i]!);
        return this;
      }
      currentByte--;
    }

    const halfByteMatch = unsigned ? 0x00 : 0xf0;
    if ((buf[0]! & 0xf0) === halfByteMatch) {
      this.bit(1);
      this.bits(buf[0]! & 0x0f, 4);
    } else {
      this.bit(0);
      this.u8(buf[0]!);
    }
    return this;
  }
}

/**
 * Reader for SA-MP netcode payloads. Mirrors `SampWriter`; the client ->
 * server and server -> client layouts differ, so callers choose the matching
 * helper explicitly.
 */
export class SampReader {
  readonly stream: BitReader;

  constructor(bytes: Uint8Array, bitLength = bytes.length * 8) {
    this.stream = new BitReader(bytes, bitLength);
  }

  get bitPosition(): number {
    return this.stream.bitPosition;
  }

  get bitLength(): number {
    return this.stream.bitLength;
  }

  get remaining(): number {
    return this.stream.remaining;
  }

  get aligned(): boolean {
    return this.stream.aligned;
  }

  bit(): boolean {
    return this.stream.readBit() === 1;
  }

  bits(count: number): number {
    return this.stream.readBits(count);
  }

  alignToByte(): this {
    this.stream.alignToByte();
    return this;
  }

  u8(): number {
    return this.stream.readUIntLe(1);
  }

  i8(): number {
    const v = this.u8();
    return v >= 0x80 ? v - 0x100 : v;
  }

  u16(): number {
    return this.stream.readUIntLe(2);
  }

  i16(): number {
    const v = this.u16();
    return v >= 0x8000 ? v - 0x10000 : v;
  }

  u24(): number {
    return this.stream.readUIntLe(3);
  }

  u32(): number {
    return this.stream.readUIntLe(4);
  }

  i32(): number {
    return this.u32() | 0;
  }

  f32(): number {
    return u32ToFloat(this.u32());
  }

  bytes(count: number): Uint8Array {
    return this.stream.readBytes(count);
  }

  str8(): string {
    const length = this.u8();
    return decodeLatin1(this.bytes(length));
  }

  str16(): string {
    const length = this.u16();
    return decodeLatin1(this.bytes(length));
  }

  str32(): string {
    const length = this.u32();
    return decodeLatin1(this.bytes(length));
  }

  compressedUint(bits = 32): number {
    return this.#readCompressedIntegral(bits, true);
  }

  compressedInt(bits = 32): number {
    return this.#readCompressedIntegral(bits, false);
  }

  compressedFloat(): number {
    return this.u16() / 32767.5 - 1;
  }

  vec3(): Vec3 {
    return { x: this.f32(), y: this.f32(), z: this.f32() };
  }

  vec4(): Vec4 {
    return { x: this.f32(), y: this.f32(), z: this.f32(), w: this.f32() };
  }

  quatRaw(): Quat {
    return { w: this.f32(), x: this.f32(), y: this.f32(), z: this.f32() };
  }

  normQuat(): Quat {
    const wNeg = this.bit();
    const xNeg = this.bit();
    const yNeg = this.bit();
    const zNeg = this.bit();
    let x = this.u16() / 65535;
    let y = this.u16() / 65535;
    let z = this.u16() / 65535;
    if (xNeg) x = -x;
    if (yNeg) y = -y;
    if (zNeg) z = -z;
    let difference = 1 - x * x - y * y - z * z;
    if (difference < 0) difference = 0;
    let w = Math.sqrt(difference);
    if (wNeg) w = -w;
    return { w, x, y, z };
  }

  /** `readCompressedPercentPair`: two separate bytes. */
  percentPairRaw(): Vec2 {
    return { x: this.u8(), y: this.u8() };
  }

  /** Decode the packed server -> client percent byte back into two values. */
  percentPairPacked(): Vec2 {
    const packed = this.u8();
    return { x: packed >> 4, y: packed & 0x0f };
  }

  #readCompressedIntegral(bits: number, unsigned: boolean): number {
    if (!Number.isInteger(bits) || bits < 8 || bits % 8 !== 0 || bits > 64) {
      throw new RangeError(`compressed integer: bits must be a multiple of 8 in 8..64, got ${bits}`);
    }

    const size = bits >>> 3;
    const buf = new Uint8Array(size);
    const byteMatch = unsigned ? 0x00 : 0xff;
    const halfByteMatch = unsigned ? 0x00 : 0xf0;
    let currentByte = size - 1;

    while (currentByte > 0) {
      if (this.bit()) {
        buf[currentByte] = byteMatch;
        currentByte--;
      } else {
        const chunk = this.bytes(currentByte + 1);
        buf.set(chunk, 0);
        return assemble(buf, unsigned);
      }
    }

    if (this.bit()) {
      buf[0] = (this.bits(4) | halfByteMatch) & 0xff;
    } else {
      buf[0] = this.u8();
    }
    return assemble(buf, unsigned);
  }
}

function assemble(bytes: Uint8Array, unsigned: boolean): number {
  let value = 0;
  for (let i = bytes.length - 1; i >= 0; i--) value = value * 256 + bytes[i]!;
  if (unsigned) return value >>> 0;
  // Two's complement sign extension within the field width.
  const signBit = 2 ** (bytes.length * 8 - 1);
  if (value >= signBit) value -= 2 ** (bytes.length * 8);
  return value;
}

function encodeLatin1(value: string): Uint8Array {
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) out[i] = value.charCodeAt(i) & 0xff;
  return out;
}

function decodeLatin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]!);
  return out;
}
