/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Legacy RakNet datagram framing, as shipped by the SA-MP 0.3.7 / 0.3.DL
 * client. This is *not* RakNet 4.081: the legacy profile has no per-datagram
 * timestamp or datagram number, and reliability is four bits wide.
 *
 * Reference:
 *   openmultiplayer/RakNet @ b4d5d681
 *     Source/ReliabilityLayer.cpp  (GenerateDatagram, WriteTo/FromBitStream)
 *     Include/raknet/DS_RangeList.h (ack range serialisation)
 *     Include/raknet/InternalPacket.h
 *     Include/raknet/PacketPriority.h
 *   openmultiplayer/open.mp @ 2b4a69dd
 *     Server/Components/LegacyNetwork (consumer)
 *
 * Datagram layout:
 *   1 bit   hasAcks
 *   if set: compressed u16 rangeCount, then per range:
 *             1 bit  maxEqualToMin
 *             u16    min
 *             u16    max            (omitted when max == min)
 *   then zero or more internal packets back to back.
 *
 * Internal packet layout:
 *   u16     messageNumber (little-endian)
 *   4 bits  reliability (6..10)
 *   if ordered/sequenced (7, 9, 10):
 *     5 bits orderingChannel
 *     u16    orderingIndex (little-endian)
 *   1 bit   isSplit
 *   if split:
 *     u16             splitPacketId
 *     compressed u32  splitPacketIndex
 *     compressed u32  splitPacketCount
 *   compressed u16  dataBitLength
 *   byte align, then ceil(dataBitLength / 8) payload bytes.
 */
import { SampReader, SampWriter } from "./wire.ts";

export const LegacyPacketId = {
  ConnectionRequest: 11,
  AuthKey: 12,
  Rpc: 20,
  OpenConnectionRequest: 24,
  OpenConnectionReply: 25,
  OpenConnectionCookie: 26,
  NewIncomingConnection: 30,
  ConnectionRequestAccepted: 34,
  UserPacketEnum: 94,
} as const;

export const LegacyReliability = {
  Unreliable: 6,
  UnreliableSequenced: 7,
  Reliable: 8,
  ReliableOrdered: 9,
  ReliableSequenced: 10,
} as const;

export type LegacyReliabilityValue = (typeof LegacyReliability)[keyof typeof LegacyReliability];

const ORDERED_OR_SEQUENCED = new Set<number>([
  LegacyReliability.UnreliableSequenced,
  LegacyReliability.ReliableOrdered,
  LegacyReliability.ReliableSequenced,
]);

export function needsOrderingIndex(reliability: number): boolean {
  return ORDERED_OR_SEQUENCED.has(reliability);
}

export function isValidReliability(reliability: number): boolean {
  return reliability >= 6 && reliability <= 10;
}

export interface AckRange {
  min: number;
  max: number;
}

export interface SplitInfo {
  id: number;
  index: number;
  count: number;
}

export interface InternalPacket {
  messageNumber: number;
  reliability: LegacyReliabilityValue;
  orderingChannel?: number;
  orderingIndex?: number;
  split?: SplitInfo;
  /** Exact payload length in bits; the last byte may be zero-padded. */
  bitLength: number;
  payload: Uint8Array;
}

export interface Datagram {
  acks: AckRange[];
  packets: InternalPacket[];
}

function byteLength(bits: number): number {
  return (bits + 7) >>> 3;
}

export function writeAckRanges(writer: SampWriter, ranges: readonly AckRange[]): void {
  writer.compressedUint(ranges.length, 16);
  for (const range of ranges) {
    if (!Number.isInteger(range.min) || !Number.isInteger(range.max)) {
      throw new TypeError("ack range bounds must be integers");
    }
    if (range.min < 0 || range.max < range.min || range.max > 0xffff) {
      throw new RangeError(`invalid ack range ${range.min}..${range.max}`);
    }
    const maxEqualToMin = range.min === range.max;
    writer.bit(maxEqualToMin);
    writer.u16(range.min);
    if (!maxEqualToMin) writer.u16(range.max);
  }
}

export function readAckRanges(reader: SampReader): AckRange[] {
  const count = reader.compressedUint(16);
  const ranges: AckRange[] = [];
  for (let i = 0; i < count; i++) {
    const maxEqualToMin = reader.bit();
    const min = reader.u16();
    const max = maxEqualToMin ? min : reader.u16();
    if (max < min) throw new RangeError(`ack range ${min}..${max} is inverted`);
    ranges.push({ min, max });
  }
  return ranges;
}

export function writeInternalPacket(writer: SampWriter, packet: InternalPacket): void {
  if (!isValidReliability(packet.reliability)) {
    throw new RangeError(`invalid reliability ${packet.reliability}`);
  }
  if (packet.messageNumber < 0 || packet.messageNumber > 0xffff) {
    throw new RangeError(`messageNumber out of range: ${packet.messageNumber}`);
  }
  if (packet.payload.length !== byteLength(packet.bitLength)) {
    throw new RangeError(
      `payload length ${packet.payload.length} does not match bitLength ${packet.bitLength}`,
    );
  }

  writer.u16(packet.messageNumber);
  writer.bits(packet.reliability, 4);

  if (needsOrderingIndex(packet.reliability)) {
    writer.bits(packet.orderingChannel ?? 0, 5);
    writer.u16(packet.orderingIndex ?? 0);
  }

  writer.bit(packet.split !== undefined);
  if (packet.split) {
    writer.u16(packet.split.id);
    writer.compressedUint(packet.split.index, 32);
    writer.compressedUint(packet.split.count, 32);
  }

  writer.compressedUint(packet.bitLength, 16);
  writer.alignToByte();
  writer.bytes(packet.payload);
}

export function readInternalPacket(reader: SampReader): InternalPacket | null {
  if (reader.remaining < 16) return null;

  const messageNumber = reader.u16();
  const reliability = reader.bits(4);
  if (!isValidReliability(reliability)) return null;

  const packet: InternalPacket = {
    messageNumber,
    reliability: reliability as LegacyReliabilityValue,
    bitLength: 0,
    payload: new Uint8Array(0),
  };

  if (needsOrderingIndex(reliability)) {
    packet.orderingChannel = reader.bits(5);
    packet.orderingIndex = reader.u16();
  }

  if (reader.bit()) {
    packet.split = {
      id: reader.u16(),
      index: reader.compressedUint(32),
      count: reader.compressedUint(32),
    };
  }

  const length = reader.compressedUint(16);
  if (length === 0) return null;
  packet.bitLength = length;

  reader.alignToByte();
  packet.payload = reader.bytes(byteLength(length));
  return packet;
}

/** Serialise one legacy datagram (acks followed by internal packets). */
export function encodeDatagram(datagram: Datagram): Uint8Array {
  const writer = new SampWriter(512);
  if (datagram.acks.length > 0) {
    writer.bit(1);
    writeAckRanges(writer, datagram.acks);
  } else {
    writer.bit(0);
  }
  for (const packet of datagram.packets) writeInternalPacket(writer, packet);
  return writer.toBytes();
}

/** Decode one legacy datagram. Invalid trailing padding is ignored. */
export function decodeDatagram(bytes: Uint8Array, bitLength = bytes.length * 8): Datagram {
  const reader = new SampReader(bytes, bitLength);
  const acks = reader.bit() ? readAckRanges(reader) : [];
  const packets: InternalPacket[] = [];

  while (reader.remaining >= 16) {
    const packet = readInternalPacket(reader);
    if (!packet) break;
    packets.push(packet);
  }

  return { acks, packets };
}
