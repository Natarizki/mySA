/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Bit-accurate reader / writer.
 *
 * Bit order matches RakNet's `BitStream`: within each byte the **most
 * significant** bit is written/read first, and a partial field is written
 * left-aligned. This was verified against the vendored RakNet: `Write(true)`
 * produces 0x80, not 0x01 (`BitStream::Write1` sets `0x80 >> (bits & 7)`).
 *
 * Byte-aligned integers are not bit-reversed: they are emitted as their
 * little-endian bytes, one byte at a time, which is what RakNet's aligned and
 * generic `Write` do on a little-endian host. The `*Le` helpers make that
 * explicit so callers never have to reason about the bit order.
 */
export class BitWriter {
  #buf: Uint8Array;
  #pos = 0;

  constructor(bytes = 64) {
    this.#buf = new Uint8Array(Math.max(bytes, 8));
  }

  /** True when the next bit starts a new byte. */
  get aligned(): boolean {
    return (this.#pos & 7) === 0;
  }

  get bitLength(): number {
    return this.#pos;
  }

  get byteLength(): number {
    return (this.#pos + 7) >>> 3;
  }

  get capacityBits(): number {
    return this.#buf.length * 8;
  }

  #ensure(bits: number): void {
    const need = this.#pos + bits;
    if (need <= this.capacityBits) return;

    let bytes = this.#buf.length;
    while (bytes * 8 < need) bytes *= 2;

    const next = new Uint8Array(bytes);
    next.set(this.#buf.subarray(0, this.byteLength));
    this.#buf = next;
  }

  writeBit(bit: number): this {
    this.#ensure(1);
    const index = this.#pos >>> 3;
    const mask = 0x80 >> (this.#pos & 7);
    const byte = this.#buf[index]!;
    this.#buf[index] = bit & 1 ? byte | mask : byte & ~mask;
    this.#pos++;
    return this;
  }

  /** Write `count` (0-32) low bits of `value`, most significant first. */
  writeBits(value: number, count: number): this {
    if (!Number.isInteger(count) || count < 0 || count > 32) {
      throw new RangeError(`writeBits: count must be an integer in 0..32, got ${count}`);
    }
    if (count === 0) return this;

    this.#ensure(count);
    for (let i = count - 1; i >= 0; i--) this.writeBit((value >>> i) & 1);
    return this;
  }

  /** Write an unsigned 64-bit value as `count` (0-64) bits, MSB first. */
  writeUInt64(value: bigint, count = 64): this {
    if (!Number.isInteger(count) || count < 0 || count > 64) {
      throw new RangeError(`writeUInt64: count must be an integer in 0..64, got ${count}`);
    }
    if (value < 0n || value >= 1n << BigInt(count)) {
      throw new RangeError(`writeUInt64: ${value} does not fit in ${count} bits`);
    }

    this.#ensure(count);
    for (let i = BigInt(count) - 1n; i >= 0n; i--) {
      this.writeBit(Number((value >> i) & 1n));
    }
    return this;
  }

  /** Write a little-endian integer of 1-4 bytes, regardless of bit offset. */
  writeUIntLe(value: number, bytes: number): this {
    if (!Number.isInteger(bytes) || bytes < 1 || bytes > 4) {
      throw new RangeError(`writeUIntLe: bytes must be 1..4, got ${bytes}`);
    }
    const unsigned = value >>> 0;
    for (let i = 0; i < bytes; i++) this.writeBits((unsigned >>> (8 * i)) & 0xff, 8);
    return this;
  }

  writeU16Le(value: number): this {
    return this.writeUIntLe(value, 2);
  }

  writeU24Le(value: number): this {
    return this.writeUIntLe(value, 3);
  }

  writeU32Le(value: number): this {
    return this.writeUIntLe(value, 4);
  }

  /** Big-endian 16-bit, matching RakNet's generic `Write(unsigned short)`. */
  writeU16Be(value: number): this {
    return this.writeBits(value & 0xffff, 16);
  }

  /** Big-endian 32-bit, matching RakNet's generic `Write(uint32_t)`. */
  writeU32Be(value: number): this {
    return this.writeBits(value >>> 0, 32);
  }

  /** Write raw bytes. Safe at unaligned offsets. */
  writeBytes(bytes: Uint8Array): this {
    if (this.aligned) {
      this.#ensure(bytes.length * 8);
      this.#buf.set(bytes, this.#pos >>> 3);
      this.#pos += bytes.length * 8;
      return this;
    }
    for (let i = 0; i < bytes.length; i++) this.writeBits(bytes[i]!, 8);
    return this;
  }

  /** Pad with zero bits until the next byte boundary. */
  alignToByte(): this {
    while (!this.aligned) this.writeBit(0);
    return this;
  }

  /** Copy of the written bytes; trailing padding bits are zero. */
  toBytes(): Uint8Array {
    return this.#buf.slice(0, this.byteLength);
  }
}

export class BitReader {
  #buf: Uint8Array;
  #pos = 0;
  #bits: number;

  constructor(bytes: Uint8Array, bitLength = bytes.length * 8) {
    if (!Number.isInteger(bitLength) || bitLength < 0 || bitLength > bytes.length * 8) {
      throw new RangeError(`BitReader: bitLength ${bitLength} exceeds ${bytes.length * 8}`);
    }
    this.#buf = bytes;
    this.#bits = bitLength;
  }

  get aligned(): boolean {
    return (this.#pos & 7) === 0;
  }

  get bitLength(): number {
    return this.#bits;
  }

  get bitPosition(): number {
    return this.#pos;
  }

  get remaining(): number {
    return this.#bits - this.#pos;
  }

  #need(bits: number): void {
    if (this.#pos + bits > this.#bits) {
      throw new RangeError(
        `readBits: need ${bits} bits at ${this.#pos}, only ${this.remaining} remain`,
      );
    }
  }

  readBit(): number {
    this.#need(1);
    const bit = (this.#buf[this.#pos >>> 3]! >>> (7 - (this.#pos & 7))) & 1;
    this.#pos++;
    return bit;
  }

  /** Read `count` (0-32) bits, most significant first. */
  readBits(count: number): number {
    if (!Number.isInteger(count) || count < 0 || count > 32) {
      throw new RangeError(`readBits: count must be an integer in 0..32, got ${count}`);
    }
    this.#need(count);

    let value = 0;
    for (let i = 0; i < count; i++) {
      value = value * 2 + this.readBit();
    }
    return value >>> 0;
  }

  readUInt64(count = 64): bigint {
    if (!Number.isInteger(count) || count < 0 || count > 64) {
      throw new RangeError(`readUInt64: count must be an integer in 0..64, got ${count}`);
    }
    this.#need(count);

    let value = 0n;
    for (let i = 0; i < count; i++) {
      value = (value << 1n) | BigInt(this.readBit());
    }
    return value;
  }

  /** Read a little-endian integer of 1-4 bytes, regardless of bit offset. */
  readUIntLe(bytes: number): number {
    if (!Number.isInteger(bytes) || bytes < 1 || bytes > 4) {
      throw new RangeError(`readUIntLe: bytes must be 1..4, got ${bytes}`);
    }
    let value = 0;
    for (let i = 0; i < bytes; i++) value += this.readBits(8) * 2 ** (8 * i);
    return value >>> 0;
  }

  readU16Le(): number {
    return this.readUIntLe(2);
  }

  readU24Le(): number {
    return this.readUIntLe(3);
  }

  readU32Le(): number {
    return this.readUIntLe(4);
  }

  readU16Be(): number {
    return this.readBits(16);
  }

  readU32Be(): number {
    return this.readBits(32);
  }

  readBytes(count: number): Uint8Array {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`readBytes: count must be a non-negative integer, got ${count}`);
    }
    this.#need(count * 8);

    if (this.aligned) {
      const start = this.#pos >>> 3;
      this.#pos += count * 8;
      return this.#buf.slice(start, start + count);
    }

    const out = new Uint8Array(count);
    for (let i = 0; i < count; i++) out[i] = this.readBits(8);
    return out;
  }

  /** Skip `bits` bits, validating that they exist. */
  skip(bits: number): this {
    if (!Number.isInteger(bits) || bits < 0) {
      throw new RangeError(`skip: bits must be a non-negative integer, got ${bits}`);
    }
    this.#need(bits);
    this.#pos += bits;
    return this;
  }

  alignToByte(): this {
    const pad = (8 - (this.#pos & 7)) & 7;
    if (pad > 0) this.skip(pad);
    return this;
  }
}
