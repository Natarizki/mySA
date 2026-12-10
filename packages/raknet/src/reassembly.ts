/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Fragment reassembly with a hard memory ceiling.
 */
import type { EncapsulatedPacket } from "./encapsulated.ts";
import { Defaults } from "./constants.ts";

interface Assembly {
  count: number;
  parts: Array<Uint8Array | undefined>;
  received: number;
  bytes: number;
  firstPacket: EncapsulatedPacket | undefined;
  createdAt: number;
}

export class Reassembler {
  readonly #assemblies = new Map<string, Assembly>();
  #totalBytes = 0;

  constructor(
    private readonly maxAssemblies = Defaults.maxFragments,
    private readonly maxBytes = Defaults.maxReassembledBytes,
    private readonly expiryMs = 30_000,
  ) {}

  get size(): number {
    return this.#assemblies.size;
  }

  get bytes(): number {
    return this.#totalBytes;
  }

  /**
   * Feed a fragment. Returns the reassembled packet once all fragments
   * arrived, using fragment 0's sequence and reliability metadata.
   */
  add(packet: EncapsulatedPacket, now: number): EncapsulatedPacket | null {
    const split = packet.split;
    if (!split) return packet;
    if (split.count === 0 || split.count > this.maxAssemblies || split.index >= split.count) {
      return null;
    }

    const key = `${split.id}:${packet.channel}`;
    let assembly = this.#assemblies.get(key);

    if (!assembly) {
      if (this.#totalBytes + packet.payload.length > this.maxBytes) this.#evictOldest();
      if (this.#assemblies.size >= this.maxAssemblies) this.#evictOldest();

      assembly = {
        count: split.count,
        parts: new Array(split.count).fill(undefined),
        received: 0,
        bytes: 0,
        firstPacket: split.index === 0 ? packet : undefined,
        createdAt: now,
      };
      this.#assemblies.set(key, assembly);
    }

    if (assembly.count !== split.count) {
      this.#assemblies.delete(key);
      return null;
    }

    if (assembly.parts[split.index]) return null; // duplicate fragment

    assembly.parts[split.index] = packet.payload;
    assembly.received++;
    assembly.bytes += packet.payload.length;
    this.#totalBytes += packet.payload.length;
    if (split.index === 0) assembly.firstPacket = packet;

    if (assembly.received < assembly.count) return null;

    this.#assemblies.delete(key);
    this.#totalBytes -= assembly.bytes;

    const first = assembly.firstPacket;
    if (!first) return null;

    let length = 0;
    for (const part of assembly.parts) length += part!.length;

    const payload = new Uint8Array(length);
    let offset = 0;
    for (const part of assembly.parts) {
      payload.set(part!, offset);
      offset += part!.length;
    }

    const { split: _split, ...rest } = first;
    void _split;
    return { ...rest, payload };
  }

  /** Drop assemblies that have been waiting too long or when memory is tight. */
  sweep(now: number): void {
    for (const [key, assembly] of this.#assemblies) {
      if (now - assembly.createdAt > this.expiryMs) {
        this.#assemblies.delete(key);
        this.#totalBytes -= assembly.bytes;
      }
    }
  }

  #evictOldest(): void {
    let oldestKey: string | undefined;
    let oldest = Infinity;
    for (const [key, assembly] of this.#assemblies) {
      if (assembly.createdAt < oldest) {
        oldest = assembly.createdAt;
        oldestKey = key;
      }
    }
    if (oldestKey !== undefined) {
      const assembly = this.#assemblies.get(oldestKey)!;
      this.#totalBytes -= assembly.bytes;
      this.#assemblies.delete(oldestKey);
    }
  }

  clear(): void {
    this.#assemblies.clear();
    this.#totalBytes = 0;
  }
}
