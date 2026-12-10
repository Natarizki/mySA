/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Encapsulated packets: one user/control payload inside a datagram, with
 * reliability, ordering and fragmentation metadata.
 *
 * Layout (bit-packed, mirrors RakNet's encapsulated header):
 *   valid(1) reliability(3) hasSequence(1)
 *   [ sequence(16) channel(8) ]
 *   [ messageNumber(24) ]                 when reliable
 *   split(1)
 *   [ count(32) id(16) index(32) ]        when split
 *   bitLength(16)
 *   payload
 *
 * Each packet is byte-aligned when it starts, so datagrams are a plain
 * concatenation of encoded packets. The exact bit layout is reconciled against
 * the C oracle during G2; the structured fields are stable.
 */
import { BitReader, BitWriter } from "@mysa/protocol";
import { hasSequence, isReliable, type ReliabilityId } from "./constants.ts";

export interface SplitInfo {
  readonly count: number;
  readonly id: number;
  readonly index: number;
}

export interface EncapsulatedPacket {
  readonly reliability: ReliabilityId;
  readonly sequence: number;
  readonly channel: number;
  readonly messageNumber: number;
  readonly split?: SplitInfo;
  readonly payload: Uint8Array;
}

const MAX_PAYLOAD_BYTES = 8191; // 16-bit bit length

export function encodeEncapsulated(packet: EncapsulatedPacket): Uint8Array {
  if (packet.payload.length > MAX_PAYLOAD_BYTES) {
    throw new RangeError(`encapsulated: payload ${packet.payload.length} bytes exceeds fragment limit`);
  }

  const w = new BitWriter(32 + packet.payload.length);
  w.writeBit(1);
  w.writeBits(packet.reliability, 3);

  const sequenced = hasSequence(packet.reliability);
  w.writeBit(sequenced ? 1 : 0);
  if (sequenced) {
    w.writeBits(packet.sequence, 16);
    w.writeBits(packet.channel, 8);
  }

  if (isReliable(packet.reliability)) w.writeBits(packet.messageNumber, 24);

  w.writeBit(packet.split ? 1 : 0);
  if (packet.split) {
    w.writeBits(packet.split.count, 32);
    w.writeBits(packet.split.id, 16);
    w.writeBits(packet.split.index, 32);
  }

  w.writeBits(packet.payload.length * 8, 16);
  w.writeBytes(packet.payload);
  return w.alignToByte().toBytes();
}

export function decodeEncapsulated(r: BitReader): EncapsulatedPacket | null {
  if (r.remaining < 8) return null;

  const valid = r.readBit();
  if (valid !== 1) return null;

  const reliability = r.readBits(3) as ReliabilityId;
  if (reliability > 4) throw new Error(`encapsulated: bad reliability ${reliability}`);

  const sequenced = r.readBit() === 1;
  let sequence = 0;
  let channel = 0;
  if (sequenced) {
    sequence = r.readBits(16);
    channel = r.readBits(8);
  }

  const messageNumber = isReliable(reliability) ? r.readBits(24) : 0;

  const splitFlag = r.readBit() === 1;
  let split: SplitInfo | undefined;
  if (splitFlag) {
    split = {
      count: r.readBits(32),
      id: r.readBits(16),
      index: r.readBits(32),
    };
  }

  const bitLength = r.readBits(16);
  if (bitLength % 8 !== 0) throw new Error(`encapsulated: unaligned payload ${bitLength} bits`);
  const bytes = bitLength / 8;
  if (bytes > r.remaining / 8) return null;

  const payload = r.readBytes(bytes);
  r.alignToByte();

  const packet: EncapsulatedPacket = {
    reliability,
    sequence,
    channel,
    messageNumber,
    payload,
  };
  return split ? { ...packet, split } : packet;
}

/** Maximum payload per fragment for a given MTU (conservative header reserve). */
export function fragmentSize(mtu: number): number {
  return Math.max(64, mtu - 40);
}

export function splitPayload(payload: Uint8Array, maxSize: number): Uint8Array[] {
  if (payload.length <= maxSize) return [payload];
  const parts: Uint8Array[] = [];
  for (let offset = 0; offset < payload.length; offset += maxSize) {
    parts.push(payload.subarray(offset, Math.min(offset + maxSize, payload.length)));
  }
  return parts;
}
