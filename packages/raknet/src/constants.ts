/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * RakNet transport constants.
 *
 * The values and field widths here are taken from the vendored Oculus RakNet
 * 4.x source `native/raknet-peer/vendor/raknet` — specifically
 * `Source/InternalPacket.h`, `Source/PacketPriority.h`, `Source/BitStream.h`
 * and `Source/ReliabilityLayer.cpp`. They are not guesses.
 *
 * The SA-MP 0.3.7 client ships an older RakNet fork whose datagram framing is
 * simpler (no per-datagram timestamp, 16-bit datagram numbers). That fork is
 * selected by a wire profile once real client captures are available; these
 * constants describe the reference oracle we can test against today.
 */
export const RAKNET_MAGIC: Uint8Array = Uint8Array.from([
  0x00, 0xff, 0xff, 0x00, 0xfe, 0xfe, 0xfe, 0xfe, 0xfd, 0xfd, 0xfd, 0xfd, 0x12, 0x34, 0x56, 0x78,
]);

export const PROTOCOL_VERSION = 5;

/**
 * `PacketReliability` from PacketPriority.h. Only the receipt-less variants
 * are used by this transport; the `_WITH_ACK_RECEIPT` values are carried so a
 * foreign peer's packets decode correctly and are never silently mismapped.
 */
export const Reliability = {
  Unreliable: 0,
  UnreliableSequenced: 1,
  Reliable: 2,
  ReliableOrdered: 3,
  ReliableSequenced: 4,
  UnreliableWithAckReceipt: 5,
  ReliableWithAckReceipt: 6,
  ReliableOrderedWithAckReceipt: 7,
} as const;

export const NUMBER_OF_RELIABILITIES = 8;

export type ReliabilityId = (typeof Reliability)[keyof typeof Reliability];

/** Reliable types (retransmitted until acked). */
export function isReliable(reliability: ReliabilityId): boolean {
  return (
    reliability === Reliability.Reliable ||
    reliability === Reliability.ReliableOrdered ||
    reliability === Reliability.ReliableSequenced ||
    reliability === Reliability.ReliableWithAckReceipt ||
    reliability === Reliability.ReliableOrderedWithAckReceipt
  );
}

/** Types that carry a 24-bit `reliableMessageNumber`. */
export function hasMessageNumber(reliability: ReliabilityId): boolean {
  return isReliable(reliability);
}

/** Types that carry a 24-bit `sequencingIndex` (before the ordering index). */
export function hasSequencingIndex(reliability: ReliabilityId): boolean {
  return (
    reliability === Reliability.UnreliableSequenced ||
    reliability === Reliability.ReliableSequenced
  );
}

/** Types that carry a 24-bit `orderingIndex` + 8-bit `orderingChannel`. */
export function hasOrdering(reliability: ReliabilityId): boolean {
  return (
    reliability === Reliability.UnreliableSequenced ||
    reliability === Reliability.ReliableSequenced ||
    reliability === Reliability.ReliableOrdered ||
    reliability === Reliability.ReliableOrderedWithAckReceipt
  );
}

/**
 * Backwards-compatible helper: types whose ordering/sequencing index is taken
 * from the channel sequence counter.
 */
export function hasSequence(reliability: ReliabilityId): boolean {
  return hasOrdering(reliability);
}

export const SystemId = {
  ConnectedPing: 0x00,
  UnconnectedPing: 0x01,
  UnconnectedPingOpenConnections: 0x02,
  ConnectedPong: 0x03,
  DetectLostConnections: 0x04,
  OpenConnectionRequest1: 0x05,
  OpenConnectionReply1: 0x06,
  OpenConnectionRequest2: 0x07,
  OpenConnectionReply2: 0x08,
  ConnectionRequest: 0x09,
  ConnectionRequestAccepted: 0x10,
  ConnectionAttemptFailed: 0x11,
  AlreadyConnected: 0x12,
  NewIncomingConnection: 0x13,
  NoFreeIncomingConnections: 0x14,
  DisconnectionNotification: 0x15,
  ConnectionLost: 0x17,
  ConnectionBanned: 0x18,
  IncompatibleProtocolVersion: 0x19,
  UnconnectedPong: 0x1c,
  AdvertiseSystem: 0x1d,
  UserPacket: 0x86,
} as const;

export const Defaults = {
  /** IPv4 + UDP header overhead, subtracted when probing path MTU. */
  headerBytes: 28,
  mtu: 1400,
  minMtu: 576,
  maxMtu: 1492,
  connectTimeoutMs: 10_000,
  sessionTimeoutMs: 10_000,
  pingIntervalMs: 2_000,
  maxDatagramSize: 2048,
  maxFragments: 4096,
  maxReassembledBytes: 8 * 1024 * 1024,
  initialCwnd: 32,
  minCwnd: 8,
  maxCwnd: 512,
  maxRetransmits: 8,
  initialRttMs: 120,
} as const;

/**
 * Datagram header geometry from `DatagramHeaderFormat::Serialize` in
 * ReliabilityLayer.cpp, built with `INCLUDE_TIMESTAMP_WITH_DATAGRAMS == 1`.
 *
 * Data: valid, ack, nak, pair, continuous, needsBAndAS (6 bits) → align →
 *       sourceSystemTime (u32 LE) → datagramNumber (u24 LE)  = 8 bytes
 * Ack:  valid, ack, hasBAndAS (3 bits) → align → timestamp (u32 LE) = 5 bytes
 * Nak:  valid, ack, nak (3 bits) → align                      = 1 byte
 */
export const DatagramHeaderBytes = {
  data: 8,
  ack: 5,
  nak: 1,
} as const;

/** DatagramSequenceNumberType is `uint24_t` under the UDT congestion manager. */
export const MAX_DATAGRAM_SEQUENCE = 0xffffff;
export const MAX_MESSAGE_NUMBER = 0xffffff;
export const MAX_ORDERING_INDEX = 0xffffff;

/** Only 5 bits of ordering channel are representable. */
export const MAX_ORDERING_CHANNELS = 32;

/**
 * 24-bit sequence comparison: true when `a` is newer than `b`.
 * Assumes a window smaller than half the sequence space.
 */
export function seqAfter24(a: number, b: number): boolean {
  return a !== b && ((a - b) & 0xffffff) < 0x800000;
}

export function seqDistance24(a: number, b: number): number {
  return (a - b) & 0xffffff;
}

/** 16-bit variant, retained for callers that model older forks. */
export function seqAfter(a: number, b: number): boolean {
  return a !== b && ((a - b) & 0xffff) < 0x8000;
}

export function seqDistance(a: number, b: number): number {
  return (a - b) & 0xffff;
}
