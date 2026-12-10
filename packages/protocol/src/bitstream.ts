/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Bit-accurate reader / writer.
 *
 * Bit order matches RakNet's `BitStream`: within each byte the first written
 * bit occupies the least significant bit, and multi-bit integers are written
 * least significant bit first. At a byte-aligned offset this is therefore
 * identical to little-endian byte packing, which lets byte payloads take a
 * fast path without changing the wire format.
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
    const mask = 1 << (this.#pos & 7);
    const byte = this.#buf[index]!;
    this.#buf[index] = bit & 1 ? byte | mask : byte & ~mask;
    this.#pos++;
    return this;
  }

  /** Write `count` (0-32) low bits of `value`, least significant first. */
  writeBits(value: number, count: number): this {
    if (!Number.isInteger(count) || count < 0 || count > 32) {
      throw new RangeError(`writeBits: count must be an integer in 0..32, got ${count}`);
    }
    if (count === 0) return this;

    this.#ensure(count);
    for (let i = 0; i < count; i++) this.writeBit((value >>> i) & 1);
    return this;
  }

  /** Write an unsigned 64-bit value as `count` (0-64) low bits. */
  writeUInt64(value: bigint, count = 64): this {
    if (!Number.isInteger(count) || count < 0 || count > 64) {
      throw new RangeError(`writeUInt64: count must be an integer in 0..64, got ${count}`);
    }
    if (value < 0n || value >= 1n << BigInt(count)) {
      throw new RangeError(`writeUInt64: ${value} does not fit in ${count} bits`);
    }

    this.#ensure(count);
    for (let i = 0n; i < BigInt(count); i++) {
      this.writeBit(Number((value >> i) & 1n));
    }
    return this;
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
    const bit = (this.#buf[this.#pos >>> 3]! >>> (this.#pos & 7)) & 1;
    this.#pos++;
    return bit;
  }

  /** Read `count` (0-32) bits, least significant first. */
  readBits(count: number): number {
    if (!Number.isInteger(count) || count < 0 || count > 32) {
      throw new RangeError(`readBits: count must be an integer in 0..32, got ${count}`);
    }
    this.#need(count);

    let value = 0;
    for (let i = 0; i < count; i++) {
      value += this.readBit() * 2 ** i;
    }
    return value >>> 0;
  }

  readUInt64(count = 64): bigint {
    if (!Number.isInteger(count) || count < 0 || count > 64) {
      throw new RangeError(`readUInt64: count must be an integer in 0..64, got ${count}`);
    }
    this.#need(count);

    let value = 0n;
    for (let i = 0n; i < BigInt(count); i++) {
      value |= BigInt(this.readBit()) << i;
    }
    return value;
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
