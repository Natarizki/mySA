/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * RakNet transport constants.
 *
 * The engine ids below follow the RakNet 3.x baseline (as used by PocketMine
 * and the open.mp network stack). The SA-MP fork overrides a handful of them,
 * so the profile layer in @mysa/samp-compat owns the verified values and these
 * stay the stock defaults.
 */
export const RAKNET_MAGIC: Uint8Array = Uint8Array.from([
  0x00, 0xff, 0xff, 0x00, 0xfe, 0xfe, 0xfe, 0xfe, 0xfd, 0xfd, 0xfd, 0xfd, 0x12, 0x34, 0x56, 0x78,
]);

export const PROTOCOL_VERSION = 5;

export const Reliability = {
  Unreliable: 0,
  UnreliableSequenced: 1,
  Reliable: 2,
  ReliableOrdered: 3,
  ReliableSequenced: 4,
} as const;

export type ReliabilityId = (typeof Reliability)[keyof typeof Reliability];

export function hasSequence(reliability: ReliabilityId): boolean {
  return (
    reliability === Reliability.UnreliableSequenced ||
    reliability === Reliability.ReliableOrdered ||
    reliability === Reliability.ReliableSequenced
  );
}

export function isReliable(reliability: ReliabilityId): boolean {
  return reliability >= Reliability.Reliable;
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

/** Datagram header flag bits. */
export const DatagramFlag = {
  Valid: 0x80,
  Ack: 0x40,
  Nak: 0x20,
} as const;

/**
 * Sequence comparison with 16-bit wrap-around: true when `a` is newer than `b`.
 * Assumes a window smaller than half the sequence space.
 */
export function seqAfter(a: number, b: number): boolean {
  return a !== b && ((a - b) & 0xffff) < 0x8000;
}

export function seqDistance(a: number, b: number): number {
  return (a - b) & 0xffff;
}
