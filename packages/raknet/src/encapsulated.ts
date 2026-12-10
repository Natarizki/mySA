/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Encapsulated packets: one user/control payload inside a datagram, with
 * reliability, ordering and fragmentation metadata.
 *
 * Byte-for-byte layout from `ReliabilityLayer::WriteToBitStreamFromInternalPacket`
 * (native/raknet-peer/vendor/raknet/Source/ReliabilityLayer.cpp):
 *
 *   align
 *   reliability(3)
 *   hasSplit(1)
 *   align
 *   dataBitLength(u16 LE)            // payload length in *bits*
 *   [ reliableMessageNumber(u24 LE) ] when reliability is reliable
 *   align
 *   [ sequencingIndex(u24 LE) ]       when UNRELIABLE_SEQUENCED / RELIABLE_SEQUENCED
 *   [ orderingIndex(u24 LE) orderingChannel(u8) ]
 *                                     when sequenced or ordered
 *   [ splitPacketCount(u32 LE) splitPacketId(u16 LE) splitPacketIndex(u32 LE) ]
 *   payload bytes                    // ceil(dataBitLength / 8), aligned
 *
 * There is no validity bit and no hasSequence bit: the datagram header carries
 * validity, and the presence of the sequence fields is derived from
 * `reliability`. The old placeholder got all three of those wrong.
 */
import { BitReader, BitWriter } from "@mysa/protocol";
import {
  MAX_MESSAGE_NUMBER,
  MAX_ORDERING_CHANNELS,
  NUMBER_OF_RELIABILITIES,
  hasMessageNumber,
  hasOrdering,
  hasSequencingIndex,
  type ReliabilityId,
} from "./constants.ts";

export interface SplitInfo {
  readonly count: number;
  readonly id: number;
  readonly index: number;
}

export interface EncapsulatedPacket {
  readonly reliability: ReliabilityId;
  /** Ordering index (written for ordered + sequenced). */
  readonly sequence: number;
  /** Sequence index (written only for sequenced types). Defaults to 0. */
  readonly sequencingIndex?: number;
  readonly channel: number;
  readonly messageNumber: number;
  /** Payload length in bits; defaults to `payload.length * 8`. */
  readonly bitLength?: number;
  readonly split?: SplitInfo;
  readonly payload: Uint8Array;
}

const MAX_PAYLOAD_BITS = 0xffff;

function writeU24Le(w: BitWriter, value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_MESSAGE_NUMBER) {
    throw new RangeError(`encapsulated: ${value} does not fit in 24 bits`);
  }
  w.writeU24Le(value);
}

function readU24Le(r: BitReader): number {
  return r.readU24Le();
}

export function encodeEncapsulated(packet: EncapsulatedPacket): Uint8Array {
  const bitLength = packet.bitLength ?? packet.payload.length * 8;
  if (bitLength <= 0 || bitLength > MAX_PAYLOAD_BITS) {
    throw new RangeError(`encapsulated: bit length ${bitLength} out of range (1..${MAX_PAYLOAD_BITS})`);
  }
  if (bitLength > packet.payload.length * 8) {
    throw new RangeError("encapsulated: bit length exceeds payload bytes");
  }

  const w = new BitWriter(32 + packet.payload.length);
  w.alignToByte();

  w.writeBits(packet.reliability, 3);
  w.writeBit(packet.split ? 1 : 0);
  w.alignToByte();

  w.writeU16Be(bitLength); // dataBitLength: WriteAlignedVar16 swaps to big-endian
  if (hasMessageNumber(packet.reliability)) writeU24Le(w, packet.messageNumber);
  w.alignToByte();

  if (hasSequencingIndex(packet.reliability)) {
    writeU24Le(w, packet.sequencingIndex ?? 0);
  }

  if (hasOrdering(packet.reliability)) {
    writeU24Le(w, packet.sequence);
    if (packet.channel < 0 || packet.channel >= MAX_ORDERING_CHANNELS) {
      throw new RangeError(`encapsulated: ordering channel ${packet.channel} out of range`);
    }
    w.writeBits(packet.channel, 8);
  }

  if (packet.split) {
    const { count, id, index } = packet.split;
    if (count <= 0 || index < 0 || index >= count) {
      throw new RangeError(`encapsulated: bad split ${index}/${count}`);
    }
    // Split fields use WriteAlignedVar32/Var16, which swap to big-endian.
    w.writeU32Be(count >>> 0);
    w.writeU16Be(id & 0xffff);
    w.writeU32Be(index >>> 0);
  }

  const bytes = Math.ceil(bitLength / 8);
  w.writeBytes(packet.payload.subarray(0, bytes));
  return w.alignToByte().toBytes();
}

export function decodeEncapsulated(r: BitReader): EncapsulatedPacket | null {
  // The smallest packet is a byte of header plus one payload byte.
  if (r.remaining < 16) return null;

  r.alignToByte();

  const reliability = r.readBits(3) as ReliabilityId;
  const hasSplit = r.readBit() === 1;
  r.alignToByte();

  const bitLength = r.readU16Be();
  if (bitLength === 0) return null;
  if (reliability >= NUMBER_OF_RELIABILITIES) {
    throw new Error(`encapsulated: bad reliability ${reliability}`);
  }

  const messageNumber = hasMessageNumber(reliability) ? readU24Le(r) : 0;
  r.alignToByte();

  const sequencingIndex = hasSequencingIndex(reliability) ? readU24Le(r) : 0;

  let sequence = 0;
  let channel = 0;
  if (hasOrdering(reliability)) {
    sequence = readU24Le(r);
    channel = r.readBits(8);
    if (channel >= MAX_ORDERING_CHANNELS) {
      throw new Error(`encapsulated: bad ordering channel ${channel}`);
    }
  }

  let split: SplitInfo | undefined;
  if (hasSplit) {
    const count = r.readU32Be();
    const id = r.readU16Be();
    const index = r.readU32Be();
    if (count === 0 || index >= count) {
      throw new Error(`encapsulated: bad split ${index}/${count}`);
    }
    split = { count, id, index };
  }

  const bytes = Math.ceil(bitLength / 8);
  if (bytes > Math.floor(r.remaining / 8)) return null;
  const payload = r.readBytes(bytes);
  r.alignToByte();

  const packet: EncapsulatedPacket = {
    reliability,
    sequence,
    sequencingIndex,
    channel,
    messageNumber,
    bitLength,
    payload,
  };
  return split ? { ...packet, split } : packet;
}

/** Maximum payload per fragment for a given MTU (conservative header reserve). */
export function fragmentSize(mtu: number): number {
  return Math.max(64, mtu - 48);
}

export function splitPayload(payload: Uint8Array, maxSize: number): Uint8Array[] {
  if (payload.length <= maxSize) return [payload];
  const parts: Uint8Array[] = [];
  for (let offset = 0; offset < payload.length; offset += maxSize) {
    parts.push(payload.subarray(offset, Math.min(offset + maxSize, payload.length)));
  }
  return parts;
}
