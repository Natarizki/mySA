/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Offline handshake messages. All of these are byte-oriented; big-endian
 * integers are written explicitly because the bitstream is little-endian.
 */
import { BitReader, BitWriter } from "@mysa/protocol";
import { PROTOCOL_VERSION, RAKNET_MAGIC, SystemId } from "./constants.ts";

export interface Address {
  readonly ip: string;
  readonly port: number;
}

export function parseAddress(value: string): Address {
  const index = value.lastIndexOf(":");
  if (index < 0) throw new Error(`address: expected ip:port, got "${value}"`);
  const port = Number(value.slice(index + 1));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`address: bad port in "${value}"`);
  }
  return { ip: value.slice(0, index), port };
}

export function formatAddress(address: Address): string {
  return `${address.ip}:${address.port}`;
}

function writeU16BE(w: BitWriter, value: number): void {
  w.writeBits((value >> 8) & 0xff, 8);
  w.writeBits(value & 0xff, 8);
}

function readU16BE(r: BitReader): number {
  return (r.readBits(8) << 8) | r.readBits(8);
}

function writeU64BE(w: BitWriter, value: bigint): void {
  for (let shift = 56n; shift >= 0n; shift -= 8n) {
    w.writeBits(Number((value >> shift) & 0xffn), 8);
  }
}

function readU64BE(r: BitReader): bigint {
  let value = 0n;
  for (let i = 0; i < 8; i++) value = (value << 8n) | BigInt(r.readBits(8));
  return value;
}

function writeString16(w: BitWriter, value: string): void {
  const bytes = new TextEncoder().encode(value);
  writeU16BE(w, bytes.length);
  w.writeBytes(bytes);
}

function readString16(r: BitReader): string {
  return new TextDecoder().decode(r.readBytes(readU16BE(r)));
}

export function writeAddress(w: BitWriter, address: Address): void {
  const parts = address.ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    throw new Error(`address: only IPv4 is supported, got "${address.ip}"`);
  }
  w.writeBits(4, 8);
  for (const part of parts) w.writeBits(part, 8);
  writeU16BE(w, address.port);
}

export function readAddress(r: BitReader): Address {
  const version = r.readBits(8);
  if (version !== 4) throw new Error(`address: unsupported version ${version}`);
  const ip = `${r.readBits(8)}.${r.readBits(8)}.${r.readBits(8)}.${r.readBits(8)}`;
  return { ip, port: readU16BE(r) };
}

function base(id: number): BitWriter {
  const w = new BitWriter(64);
  w.writeBits(id, 8);
  w.writeBytes(RAKNET_MAGIC);
  return w;
}

function magicAt(bytes: Uint8Array, offset: number): boolean {
  if (bytes.length < offset + RAKNET_MAGIC.length) return false;
  for (let i = 0; i < RAKNET_MAGIC.length; i++) {
    if (bytes[offset + i] !== RAKNET_MAGIC[i]) return false;
  }
  return true;
}

/**
 * RakPeer tells offline messages apart from reliability-layer datagrams by the
 * position of the 16-byte offline magic, not by the first byte — the two spaces
 * overlap numerically (a data datagram can start with 0x01, which is also
 * ID_UNCONNECTED_PING). Mirrors `ProcessOfflineNetworkPacket` in RakPeer.cpp.
 */
export function isOfflinePacket(bytes: Uint8Array): boolean {
  if (bytes.length < 1) return false;
  switch (bytes[0]) {
    case SystemId.UnconnectedPing:
    case SystemId.UnconnectedPingOpenConnections:
      return magicAt(bytes, 1 + 8);
    case SystemId.UnconnectedPong:
      return magicAt(bytes, 1 + 8 + 8);
    case SystemId.OpenConnectionReply1:
    case SystemId.OpenConnectionReply2:
    case SystemId.OpenConnectionRequest1:
    case SystemId.OpenConnectionRequest2:
    case SystemId.ConnectionAttemptFailed:
    case SystemId.NoFreeIncomingConnections:
    case SystemId.ConnectionBanned:
    case SystemId.AlreadyConnected:
      return magicAt(bytes, 1);
    case SystemId.IncompatibleProtocolVersion:
      // RakNet checks offset 2; we write version + guid before the magic.
      return magicAt(bytes, 2) || magicAt(bytes, 1 + 1 + 8);
    default:
      return false;
  }
}

/* ---------------------------------------------------------------- offline */

export function encodeUnconnectedPing(time: bigint, guid?: bigint): Uint8Array {
  const w = new BitWriter(32);
  w.writeBits(SystemId.UnconnectedPing, 8);
  writeU64BE(w, time);
  if (guid !== undefined) writeU64BE(w, guid);
  w.writeBytes(RAKNET_MAGIC);
  return w.toBytes();
}

export function encodeUnconnectedPong(time: bigint, guid: bigint, info: string): Uint8Array {
  const w = new BitWriter(64);
  w.writeBits(SystemId.UnconnectedPong, 8);
  writeU64BE(w, time);
  writeU64BE(w, guid);
  w.writeBytes(RAKNET_MAGIC);
  writeString16(w, info);
  return w.toBytes();
}

/** Echoed client timestamp from an unconnected ping. */
export function decodeUnconnectedPingTime(bytes: Uint8Array): bigint {
  const r = new BitReader(bytes);
  const id = r.readBits(8);
  if (id !== SystemId.UnconnectedPing && id !== SystemId.UnconnectedPingOpenConnections) {
    throw new Error(`expected unconnected ping, got ${id}`);
  }
  return readU64BE(r);
}

/* ------------------------------------------------------------- open conn */

export interface OpenConnectionRequest1 {
  readonly protocolVersion: number;
  readonly mtu: number;
}

/**
 * The request carries no MTU field: its *size* is the probe. Pad the packet
 * out to the candidate MTU so the peer can measure what survives.
 */
export function encodeOpenConnectionRequest1(mtu: number, version = PROTOCOL_VERSION): Uint8Array {
  if (mtu < DefaultHandshakeHeader || mtu > 65535) {
    throw new RangeError(`openConnectionRequest1: mtu out of range: ${mtu}`);
  }
  const w = base(SystemId.OpenConnectionRequest1);
  w.writeBits(version, 8);
  const bytes = w.toBytes();
  const out = new Uint8Array(mtu);
  out.set(bytes);
  return out;
}

const DefaultHandshakeHeader = 18; // id + magic + version

export function decodeOpenConnectionRequest1(bytes: Uint8Array): OpenConnectionRequest1 {
  const r = new BitReader(bytes);
  const id = r.readBits(8);
  if (id !== SystemId.OpenConnectionRequest1) throw new Error(`expected request1, got ${id}`);
  r.readBytes(16);
  return { protocolVersion: r.readBits(8), mtu: bytes.length };
}

export interface OpenConnectionReply1 {
  readonly guid: bigint;
  readonly mtu: number;
  readonly security: boolean;
}

export function encodeOpenConnectionReply1(guid: bigint, mtu: number, security = false): Uint8Array {
  const w = base(SystemId.OpenConnectionReply1);
  writeU64BE(w, guid);
  w.writeBits(security ? 1 : 0, 8);
  writeU16BE(w, mtu);
  return w.toBytes();
}

export function decodeOpenConnectionReply1(bytes: Uint8Array): OpenConnectionReply1 {
  const r = new BitReader(bytes);
  if (r.readBits(8) !== SystemId.OpenConnectionReply1) throw new Error("expected reply1");
  r.readBytes(16);
  return { guid: readU64BE(r), security: r.readBits(8) === 1, mtu: readU16BE(r) };
}

export interface OpenConnectionRequest2 {
  readonly address: Address;
  readonly mtu: number;
  readonly guid: bigint;
}

export function encodeOpenConnectionRequest2(
  address: Address,
  mtu: number,
  guid: bigint,
): Uint8Array {
  const w = base(SystemId.OpenConnectionRequest2);
  writeAddress(w, address);
  writeU16BE(w, mtu);
  writeU64BE(w, guid);
  return w.toBytes();
}

export function decodeOpenConnectionRequest2(bytes: Uint8Array): OpenConnectionRequest2 {
  const r = new BitReader(bytes);
  if (r.readBits(8) !== SystemId.OpenConnectionRequest2) throw new Error("expected request2");
  r.readBytes(16);
  return { address: readAddress(r), mtu: readU16BE(r), guid: readU64BE(r) };
}

export interface OpenConnectionReply2 {
  readonly guid: bigint;
  readonly address: Address;
  readonly mtu: number;
  readonly encryption: boolean;
}

export function encodeOpenConnectionReply2(
  guid: bigint,
  address: Address,
  mtu: number,
  encryption = false,
): Uint8Array {
  const w = base(SystemId.OpenConnectionReply2);
  writeU64BE(w, guid);
  writeAddress(w, address);
  writeU16BE(w, mtu);
  w.writeBits(encryption ? 1 : 0, 8);
  return w.toBytes();
}

export function decodeOpenConnectionReply2(bytes: Uint8Array): OpenConnectionReply2 {
  const r = new BitReader(bytes);
  if (r.readBits(8) !== SystemId.OpenConnectionReply2) throw new Error("expected reply2");
  r.readBytes(16);
  return {
    guid: readU64BE(r),
    address: readAddress(r),
    mtu: readU16BE(r),
    encryption: r.readBits(8) === 1,
  };
}

/* ---------------------------------------------------------------- online */

export interface ConnectionRequest {
  readonly guid: bigint;
  readonly time: bigint;
  readonly security: boolean;
}

export function encodeConnectionRequest(
  guid: bigint,
  time: bigint,
  security = false,
): Uint8Array {
  const w = new BitWriter(24);
  w.writeBits(SystemId.ConnectionRequest, 8);
  writeU64BE(w, guid);
  writeU64BE(w, time);
  w.writeBits(security ? 1 : 0, 8);
  return w.toBytes();
}

export function decodeConnectionRequest(bytes: Uint8Array): ConnectionRequest {
  const r = new BitReader(bytes);
  if (r.readBits(8) !== SystemId.ConnectionRequest) throw new Error("expected connectionRequest");
  return { guid: readU64BE(r), time: readU64BE(r), security: r.readBits(8) === 1 };
}

export function encodeConnectionRequestAccepted(
  clientAddress: Address,
  systemIndex = 0,
  time = BigInt(Date.now()),
): Uint8Array {
  const w = new BitWriter(256);
  w.writeBits(SystemId.ConnectionRequestAccepted, 8);
  writeAddress(w, clientAddress);
  writeU16BE(w, systemIndex);
  for (let i = 0; i < 20; i++) {
    // RakNet fills these with 255.255.255.255:0 when unknown.
    w.writeBits(4, 8);
    for (let b = 0; b < 4; b++) w.writeBits(255, 8);
    writeU16BE(w, 0);
  }
  writeU64BE(w, time);
  writeU64BE(w, time);
  return w.toBytes();
}

export function decodeConnectionRequestAccepted(bytes: Uint8Array): {
  address: Address;
  systemIndex: number;
} {
  const r = new BitReader(bytes);
  if (r.readBits(8) !== SystemId.ConnectionRequestAccepted) throw new Error("expected accepted");
  const address = readAddress(r);
  const systemIndex = readU16BE(r);
  return { address, systemIndex };
}

export function encodeNewIncomingConnection(address: Address, time = BigInt(Date.now())): Uint8Array {
  const w = new BitWriter(256);
  w.writeBits(SystemId.NewIncomingConnection, 8);
  writeAddress(w, address);
  for (let i = 0; i < 20; i++) {
    w.writeBits(4, 8);
    for (let b = 0; b < 4; b++) w.writeBits(255, 8);
    writeU16BE(w, 0);
  }
  writeU64BE(w, time);
  writeU64BE(w, time);
  return w.toBytes();
}

export function encodeDisconnectionNotification(): Uint8Array {
  return Uint8Array.from([SystemId.DisconnectionNotification]);
}

export function encodeIncompatibleProtocol(version: number, guid: bigint): Uint8Array {
  const w = new BitWriter(32);
  w.writeBits(SystemId.IncompatibleProtocolVersion, 8);
  w.writeBits(version, 8);
  writeU64BE(w, guid);
  w.writeBytes(RAKNET_MAGIC);
  return w.toBytes();
}

export function encodeConnectedPing(time: bigint): Uint8Array {
  const w = new BitWriter(16);
  w.writeBits(SystemId.ConnectedPing, 8);
  writeU64BE(w, time);
  return w.toBytes();
}
