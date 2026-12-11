/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * mySA! native protocol (our own client, not SA-MP legacy).
 *
 * A compact, versioned envelope carried inside RakNet reliable-ordered user
 * packets. Entity state is quantized: positions in 1/8 m, velocities in
 * 1/100 m/s and angles in 1/65536 of a turn. That keeps a spawn near 31 bytes
 * and a position-only update at 10 bytes.
 *
 * Frame layout (all byte aligned):
 *
 *   Hello    id(u8) protocol(u16) name(str8) version(str8)
 *   Welcome  id(u8) playerId(u32) tickRate(u16) cellSize(u16) serverTime(u32)
 *            position(qpos) rotation(qang) model(u16) skin(u16) health(u16)
 *   Ack      id(u8) tick(u32)
 *   Kick     id(u8) reason(str8)
 *   Delta    id(u8) tick(u32) ackTick(u32)
 *            removed: u16 count, u32 ids
 *            spawns:  u16 count, spawn bodies
 *            updates: u16 count, update bodies
 */
import { BitReader, BitWriter } from "./bitstream.ts";

export const NATIVE_PROTOCOL_VERSION = 1;

export const NativeMessage = {
  Hello: 0x01,
  Welcome: 0x02,
  Ack: 0x03,
  Kick: 0x04,
  Delta: 0x10,
  Ping: 0x20,
  Pong: 0x21,
} as const;

export type NativeMessageId = (typeof NativeMessage)[keyof typeof NativeMessage];

export const EntityKind = {
  Player: 0,
  Vehicle: 1,
  Object: 2,
  Pickup: 3,
  Checkpoint: 4,
} as const;

export type EntityKindId = (typeof EntityKind)[keyof typeof EntityKind];

/** Field presence mask used by delta updates and the world's version tracking. */
export const FieldMask = {
  Position: 1 << 0,
  Rotation: 1 << 1,
  Velocity: 1 << 2,
  Health: 1 << 3,
  Model: 1 << 4,
  Skin: 1 << 5,
  Name: 1 << 6,
} as const;

export type FieldMaskId = number;

/** Field order must match the world's per-field version indices. */
export const FIELD_ORDER = [
  FieldMask.Position,
  FieldMask.Rotation,
  FieldMask.Velocity,
  FieldMask.Health,
  FieldMask.Model,
  FieldMask.Skin,
  FieldMask.Name,
] as const;

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface WireEntity {
  readonly id: number;
  readonly kind: EntityKindId;
  readonly position: Vec3;
  readonly rotation: Vec3;
  readonly velocity: Vec3;
  readonly health: number;
  readonly model: number;
  readonly skin: number;
  readonly name: string;
}

/* ------------------------------------------------------------ primitives */

const POS_SCALE = 8; // 1/8 metre
const POS_LIMIT = 32768 / POS_SCALE;
const VEL_SCALE = 100; // 1/100 m/s
const VEL_LIMIT = 32768 / VEL_SCALE;
const ANGLE_STEPS = 65536;

function writeU32(w: BitWriter, value: number): void {
  w.writeU32Le(value);
}

function readU32(r: BitReader): number {
  return r.readU32Le();
}

function writeI16(w: BitWriter, value: number): void {
  w.writeU16Le(value & 0xffff);
}

function readI16(r: BitReader): number {
  const value = r.readU16Le();
  return value >= 0x8000 ? value - 0x10000 : value;
}

function quantize(value: number, scale: number, limit: number, what: string): number {
  if (!Number.isFinite(value)) throw new RangeError(`${what}: non-finite value`);
  const scaled = Math.round(value * scale);
  if (scaled < -limit || scaled > limit - 1) {
    throw new RangeError(`${what}: ${value} outside ±${limit / scale}`);
  }
  return scaled;
}

function writeQPos(w: BitWriter, v: Vec3): void {
  writeI16(w, quantize(v.x, POS_SCALE, 32768, "position.x"));
  writeI16(w, quantize(v.y, POS_SCALE, 32768, "position.y"));
  writeI16(w, quantize(v.z, POS_SCALE, 32768, "position.z"));
}

function readQPos(r: BitReader): Vec3 {
  return {
    x: readI16(r) / POS_SCALE,
    y: readI16(r) / POS_SCALE,
    z: readI16(r) / POS_SCALE,
  };
}

function writeQVel(w: BitWriter, v: Vec3): void {
  writeI16(w, quantize(v.x, VEL_SCALE, 32768, "velocity.x"));
  writeI16(w, quantize(v.y, VEL_SCALE, 32768, "velocity.y"));
  writeI16(w, quantize(v.z, VEL_SCALE, 32768, "velocity.z"));
}

function readQVel(r: BitReader): Vec3 {
  return {
    x: readI16(r) / VEL_SCALE,
    y: readI16(r) / VEL_SCALE,
    z: readI16(r) / VEL_SCALE,
  };
}

/** Angles wrap, so quantization is exact modulo one turn. */
function quantizeAngle(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError("angle: non-finite value");
  const turns = value / 360;
  const wrapped = turns - Math.floor(turns);
  return Math.round(wrapped * ANGLE_STEPS) & (ANGLE_STEPS - 1);
}

function writeQAng(w: BitWriter, v: Vec3): void {
  w.writeU16Le(quantizeAngle(v.x));
  w.writeU16Le(quantizeAngle(v.y));
  w.writeU16Le(quantizeAngle(v.z));
}

function readQAng(r: BitReader): Vec3 {
  return {
    x: (r.readU16Le() * 360) / ANGLE_STEPS,
    y: (r.readU16Le() * 360) / ANGLE_STEPS,
    z: (r.readU16Le() * 360) / ANGLE_STEPS,
  };
}

function writeString8(w: BitWriter, value: string, max = 255): void {
  const bytes = new TextEncoder().encode(value);
  if (bytes.length > max) throw new RangeError(`string8: ${bytes.length} bytes exceeds ${max}`);
  w.writeBits(bytes.length, 8);
  w.writeBytes(bytes);
}

function readString8(r: BitReader, max = 255): string {
  const length = r.readBits(8);
  if (length > max) throw new RangeError(`string8: ${length} bytes exceeds ${max}`);
  return new TextDecoder().decode(r.readBytes(length));
}

/* --------------------------------------------------------------- messages */

export interface HelloMessage {
  readonly protocol: number;
  readonly name: string;
  readonly version: string;
}

export interface WelcomeMessage {
  readonly playerId: number;
  readonly tickRate: number;
  readonly cellSize: number;
  readonly serverTime: number;
  readonly position: Vec3;
  readonly rotation: Vec3;
  readonly model: number;
  readonly skin: number;
  readonly health: number;
}

export interface EncodedEntity {
  /** Entity id, repeated here so frames can be sliced without re-parsing. */
  readonly id: number;
  readonly bytes: Uint8Array;
}

export interface DeltaMessage {
  readonly tick: number;
  readonly ackTick: number;
  readonly removed: number[];
  readonly spawns: WireEntity[];
  readonly updates: DeltaUpdate[];
}

export interface DeltaUpdate {
  readonly id: number;
  readonly mask: FieldMaskId;
  readonly position?: Vec3;
  readonly rotation?: Vec3;
  readonly velocity?: Vec3;
  readonly health?: number;
  readonly model?: number;
  readonly skin?: number;
  readonly name?: string;
}

export function encodeHello(message: HelloMessage): Uint8Array {
  const w = new BitWriter(64);
  w.writeBits(NativeMessage.Hello, 8);
  writeU16(w, message.protocol);
  writeString8(w, message.name, 32);
  writeString8(w, message.version, 64);
  return w.alignToByte().toBytes();
}

export function decodeHello(bytes: Uint8Array): HelloMessage {
  const r = new BitReader(bytes);
  if (r.readBits(8) !== NativeMessage.Hello) throw new Error("not a Hello message");
  return {
    protocol: r.readU16Le(),
    name: readString8(r, 32),
    version: readString8(r, 64),
  };
}

function writeU16(w: BitWriter, value: number): void {
  w.writeU16Le(value);
}

export function encodeWelcome(message: WelcomeMessage): Uint8Array {
  const w = new BitWriter(64);
  w.writeBits(NativeMessage.Welcome, 8);
  writeU32(w, message.playerId);
  writeU16(w, message.tickRate);
  writeU16(w, message.cellSize);
  writeU32(w, message.serverTime >>> 0);
  writeQPos(w, message.position);
  writeQAng(w, message.rotation);
  writeU16(w, message.model);
  writeU16(w, message.skin);
  writeU16(w, message.health);
  return w.alignToByte().toBytes();
}

export function decodeWelcome(bytes: Uint8Array): WelcomeMessage {
  const r = new BitReader(bytes);
  if (r.readBits(8) !== NativeMessage.Welcome) throw new Error("not a Welcome message");
  const playerId = readU32(r);
  const tickRate = r.readU16Le();
  const cellSize = r.readU16Le();
  const serverTime = readU32(r);
  const position = readQPos(r);
  const rotation = readQAng(r);
  const model = r.readU16Le();
  const skin = r.readU16Le();
  const health = r.readU16Le();
  return { playerId, tickRate, cellSize, serverTime, position, rotation, model, skin, health };
}

export function encodeAck(tick: number): Uint8Array {
  const w = new BitWriter(16);
  w.writeBits(NativeMessage.Ack, 8);
  writeU32(w, tick);
  return w.toBytes();
}

export function decodeAck(bytes: Uint8Array): number {
  const r = new BitReader(bytes);
  if (r.readBits(8) !== NativeMessage.Ack) throw new Error("not an Ack message");
  return readU32(r);
}

export function encodeKick(reason: string): Uint8Array {
  const w = new BitWriter(64);
  w.writeBits(NativeMessage.Kick, 8);
  writeString8(w, reason, 128);
  return w.alignToByte().toBytes();
}

export function decodeKick(bytes: Uint8Array): string {
  const r = new BitReader(bytes);
  if (r.readBits(8) !== NativeMessage.Kick) throw new Error("not a Kick message");
  return readString8(r, 128);
}

/** Fully encoded spawn body: id, kind, model, skin, health, state, name. */
export function encodeSpawn(entity: WireEntity): EncodedEntity {
  const w = new BitWriter(64);
  writeU32(w, entity.id);
  w.writeBits(entity.kind, 8);
  writeU16(w, entity.model);
  writeU16(w, entity.skin);
  writeU16(w, entity.health);
  writeQPos(w, entity.position);
  writeQAng(w, entity.rotation);
  writeQVel(w, entity.velocity);
  writeString8(w, entity.name, 32);
  return { id: entity.id, bytes: w.alignToByte().toBytes() };
}

/** Update body: id + mask + only the fields present in the mask. */
export function encodeUpdate(entity: WireEntity, mask: FieldMaskId): EncodedEntity {
  if (mask === 0) throw new RangeError("encodeUpdate: empty mask");
  const w = new BitWriter(64);
  writeU32(w, entity.id);
  w.writeBits(mask & 0x7f, 8);

  if (mask & FieldMask.Position) writeQPos(w, entity.position);
  if (mask & FieldMask.Rotation) writeQAng(w, entity.rotation);
  if (mask & FieldMask.Velocity) writeQVel(w, entity.velocity);
  if (mask & FieldMask.Health) writeU16(w, entity.health);
  if (mask & FieldMask.Model) writeU16(w, entity.model);
  if (mask & FieldMask.Skin) writeU16(w, entity.skin);
  if (mask & FieldMask.Name) writeString8(w, entity.name, 32);

  return { id: entity.id, bytes: w.alignToByte().toBytes() };
}

export function encodeDelta(
  tick: number,
  ackTick: number,
  removed: readonly number[],
  spawns: readonly EncodedEntity[],
  updates: readonly EncodedEntity[],
): Uint8Array {
  if (removed.length > 0xffff) throw new RangeError("delta: too many removals");
  if (spawns.length > 0xffff) throw new RangeError("delta: too many spawns");
  if (updates.length > 0xffff) throw new RangeError("delta: too many updates");

  const w = new BitWriter(256);
  w.writeBits(NativeMessage.Delta, 8);
  writeU32(w, tick);
  writeU32(w, ackTick);

  writeU16(w, removed.length);
  for (const id of removed) writeU32(w, id);

  writeU16(w, spawns.length);
  for (const spawn of spawns) w.writeBytes(spawn.bytes);

  writeU16(w, updates.length);
  for (const update of updates) w.writeBytes(update.bytes);

  return w.alignToByte().toBytes();
}

export function decodeDelta(bytes: Uint8Array): DeltaMessage {
  const r = new BitReader(bytes);
  if (r.readBits(8) !== NativeMessage.Delta) throw new Error("not a Delta message");
  const tick = readU32(r);
  const ackTick = readU32(r);

  const removedCount = r.readU16Le();
  const removed: number[] = [];
  for (let i = 0; i < removedCount; i++) removed.push(readU32(r));

  const spawnCount = r.readU16Le();
  const spawns: WireEntity[] = [];
  for (let i = 0; i < spawnCount; i++) spawns.push(readSpawn(r));

  const updateCount = r.readU16Le();
  const updates: DeltaUpdate[] = [];
  for (let i = 0; i < updateCount; i++) updates.push(readUpdate(r));

  return { tick, ackTick, removed, spawns, updates };
}

function readSpawn(r: BitReader): WireEntity {
  const id = readU32(r);
  const kind = r.readBits(8) as EntityKindId;
  const model = r.readU16Le();
  const skin = r.readU16Le();
  const health = r.readU16Le();
  const position = readQPos(r);
  const rotation = readQAng(r);
  const velocity = readQVel(r);
  const name = readString8(r, 32);
  return { id, kind, model, skin, health, position, rotation, velocity, name };
}

function readUpdate(r: BitReader): DeltaUpdate {
  const id = readU32(r);
  const mask = r.readBits(8);

  const update: {
    id: number;
    mask: number;
    position?: Vec3;
    rotation?: Vec3;
    velocity?: Vec3;
    health?: number;
    model?: number;
    skin?: number;
    name?: string;
  } = { id, mask };

  if (mask & FieldMask.Position) update.position = readQPos(r);
  if (mask & FieldMask.Rotation) update.rotation = readQAng(r);
  if (mask & FieldMask.Velocity) update.velocity = readQVel(r);
  if (mask & FieldMask.Health) update.health = r.readU16Le();
  if (mask & FieldMask.Model) update.model = r.readU16Le();
  if (mask & FieldMask.Skin) update.skin = r.readU16Le();
  if (mask & FieldMask.Name) update.name = readString8(r, 32);

  return update;
}
