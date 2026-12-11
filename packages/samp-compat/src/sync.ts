/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * SA-MP sync packets. Packet IDs are the raw `ID_USER_PACKET_ENUM + n`
 * values; open.mp's `Packet::*.read()` expects the leading packet id to have
 * already been consumed by the dispatcher, which is exactly how they are
 * implemented below.
 *
 * Several packets are deliberately asymmetric: a SA-MP client sends raw
 * floats and separate health/armour bytes, while the server sends compressed
 * quaternions/velocities and a packed percent byte. Each function documents
 * which direction it is for. Reference: open.mp `Shared/NetCode` @ 2b4a69dd.
 */
import { SampReader, SampWriter, type Quat, type Vec2, type Vec3, type Vec4 } from "./wire.ts";

export const SyncPacket = {
  PlayerVehicleSync: 200,
  PlayerAimSync: 203,
  PlayerWeaponsUpdate: 204,
  PlayerStatsSync: 205,
  PlayerBulletSync: 206,
  PlayerFootSync: 207,
  PlayerMarkersSync: 208,
  PlayerUnoccupiedSync: 209,
  PlayerTrailerSync: 210,
  PlayerPassengerSync: 211,
  PlayerSpectatorSync: 212,
} as const;

export interface FootSync {
  leftRight: number;
  upDown: number;
  keys: number;
  position: Vec3;
  rotation: Quat;
  healthArmour: Vec2;
  weaponAdditionalKey: number;
  specialAction: number;
  velocity: Vec3;
  surfingId: number;
  surfingOffset: Vec3;
  animationId: number;
  animationFlags: number;
}

/** client -> server, packet 207 (raw floats, separate health/armour bytes). */
export function readFootSync(reader: SampReader): FootSync {
  const leftRight = reader.u16();
  const upDown = reader.u16();
  const keys = reader.u16();
  const position = reader.vec3();
  const rotation = reader.quatRaw();
  const healthArmour = reader.percentPairRaw();
  const weaponAdditionalKey = reader.u8();
  const specialAction = reader.u8();
  const velocity = reader.vec3();
  const surfingOffset = reader.vec3();
  const surfingId = reader.u16();
  const animationId = reader.u16();
  const animationFlags = reader.u16();
  return {
    leftRight,
    upDown,
    keys,
    position,
    rotation,
    healthArmour,
    weaponAdditionalKey,
    specialAction,
    velocity,
    surfingId,
    surfingOffset,
    animationId,
    animationFlags,
  };
}

export interface FootSyncWrite {
  playerId: number;
  leftRight: number;
  upDown: number;
  keys: number;
  position: Vec3;
  rotation: Quat;
  healthArmour: Vec2;
  weaponAdditionalKey: number;
  specialAction: number;
  velocity: Vec3;
  surfing?: { id: number; offset: Vec3 };
  animationId?: number;
  animationFlags?: number;
}

/** server -> client, packet 207 (normalised quat, compressed velocity). */
export function writeFootSync(data: FootSyncWrite): SampWriter {
  const w = new SampWriter(128);
  w.u8(SyncPacket.PlayerFootSync);
  w.u16(data.playerId);

  w.bit(data.leftRight > 0);
  if (data.leftRight) w.u16(data.leftRight);

  w.bit(data.upDown > 0);
  if (data.upDown) w.u16(data.upDown);

  w.u16(data.keys);
  w.vec3(data.position);
  w.normQuat(data.rotation);
  w.percentPairPacked(data.healthArmour);
  w.u8(data.weaponAdditionalKey);
  w.u8(data.specialAction);
  w.compressedVec3(data.velocity);

  w.bit(data.surfing !== undefined);
  if (data.surfing) {
    w.u16(data.surfing.id);
    w.vec3(data.surfing.offset);
  }

  const animationId = data.animationId ?? 0;
  w.bit(animationId > 0);
  if (animationId > 0) {
    w.u16(animationId);
    w.u16(data.animationFlags ?? 0);
  }
  return w;
}

export interface AimSync {
  camMode: number;
  camFrontVector: Vec3;
  camPos: Vec3;
  aimZ: number;
  zoomWeaponState: number;
  aspectRatio: number;
}

/** client -> server, packet 203 (no player id). */
export function readAimSync(reader: SampReader): AimSync {
  return {
    camMode: reader.u8(),
    camFrontVector: reader.vec3(),
    camPos: reader.vec3(),
    aimZ: reader.f32(),
    zoomWeaponState: reader.u8(),
    aspectRatio: reader.u8(),
  };
}

export interface AimSyncWrite extends AimSync {
  playerId: number;
}

/** server -> client, packet 203. */
export function writeAimSync(data: AimSyncWrite): SampWriter {
  const w = new SampWriter(64);
  w.u8(SyncPacket.PlayerAimSync);
  w.u16(data.playerId);
  w.u8(data.camMode);
  w.vec3(data.camFrontVector);
  w.vec3(data.camPos);
  w.f32(data.aimZ);
  w.u8(data.zoomWeaponState);
  w.u8(data.aspectRatio);
  return w;
}

export interface BulletSync {
  hitType: number;
  hitId: number;
  origin: Vec3;
  hitPos: Vec3;
  offset: Vec3;
  weaponId: number;
}

/** client -> server, packet 206. */
export function readBulletSync(reader: SampReader): BulletSync {
  return {
    hitType: reader.u8(),
    hitId: reader.u16(),
    origin: reader.vec3(),
    hitPos: reader.vec3(),
    offset: reader.vec3(),
    weaponId: reader.u8(),
  };
}

export interface BulletSyncWrite extends BulletSync {
  playerId: number;
}

/** server -> client, packet 206. */
export function writeBulletSync(data: BulletSyncWrite): SampWriter {
  const w = new SampWriter(96);
  w.u8(SyncPacket.PlayerBulletSync);
  w.u16(data.playerId);
  w.u8(data.hitType);
  w.u16(data.hitId);
  w.vec3(data.origin);
  w.vec3(data.hitPos);
  w.vec3(data.offset);
  w.u8(data.weaponId);
  return w;
}

export interface StatsSync {
  money: number;
  drunkLevel: number;
}

/** client -> server, packet 205. */
export function readStatsSync(reader: SampReader): StatsSync {
  return { money: reader.i32(), drunkLevel: reader.i32() };
}

/**
 * server -> client, packet 205. open.mp's `write()` emits neither the packet
 * id nor a player id here; callers send it on the per-player stats channel.
 * Kept byte-identical to the reference pending a real capture.
 */
export function writeStatsSync(data: StatsSync): SampWriter {
  const w = new SampWriter(16);
  w.i32(data.money);
  w.i32(data.drunkLevel);
  return w;
}

export interface WeaponSlot {
  slot: number;
  id: number;
  ammo: number;
}

export interface WeaponsUpdate {
  targetPlayer: number;
  targetActor: number;
  weapons: WeaponSlot[];
}

/** client -> server, packet 204 (slot 0 terminates the list). */
export function readWeaponsUpdate(reader: SampReader): WeaponsUpdate {
  const targetPlayer = reader.u16();
  const targetActor = reader.u16();
  const weapons: WeaponSlot[] = [];
  while (weapons.length < 13) {
    const slot = reader.u8();
    if (slot === 0) break;
    const id = reader.u8();
    const ammo = reader.u16();
    weapons.push({ slot, id, ammo });
  }
  return { targetPlayer, targetActor, weapons };
}

export interface PlayerMarker {
  playerId: number;
  streamMarker: boolean;
  position?: Vec3;
}

export interface MarkersSyncWrite {
  markers: PlayerMarker[];
}

/** server -> client, packet 208. */
export function writeMarkersSync(data: MarkersSyncWrite): SampWriter {
  const w = new SampWriter(64 + data.markers.length * 12);
  w.u8(SyncPacket.PlayerMarkersSync);
  w.u32(data.markers.length);
  for (const marker of data.markers) {
    if (marker.streamMarker && !marker.position) {
      throw new RangeError(`marker for player ${marker.playerId} is streamed but has no position`);
    }
    w.u16(marker.playerId);
    w.bit(marker.streamMarker);
    if (marker.streamMarker && marker.position) {
      w.i16(Math.trunc(marker.position.x));
      w.i16(Math.trunc(marker.position.y));
      w.i16(Math.trunc(marker.position.z));
    }
  }
  return w;
}

export interface VehicleSync {
  playerId: number;
  vehicleId: number;
  leftRight: number;
  upDown: number;
  keys: number;
  rotation: Quat;
  position: Vec3;
  velocity: Vec3;
  health: number;
  playerHealthArmour: Vec2;
  additionalKeyWeapon: number;
  siren: boolean;
  landingGear: boolean;
  hydraThrustAngle: number;
  hasTrailer: boolean;
  trailerId: number;
}

/** client -> server, packet 200 (raw quat/velocity floats). */
export function readVehicleSync(reader: SampReader): Omit<VehicleSync, "playerId"> {
  return {
    vehicleId: reader.u16(),
    leftRight: reader.u16(),
    upDown: reader.u16(),
    keys: reader.u16(),
    rotation: reader.quatRaw(),
    position: reader.vec3(),
    velocity: reader.vec3(),
    health: reader.f32(),
    playerHealthArmour: reader.percentPairRaw(),
    additionalKeyWeapon: reader.u8(),
    siren: reader.u8() !== 0,
    landingGear: reader.u8() !== 0,
    trailerId: reader.u16(),
    hydraThrustAngle: reader.u32(),
    hasTrailer: false,
  };
}

/** server -> client, packet 200 (normalised quat, compressed velocity). */
export function writeVehicleSync(data: VehicleSync): SampWriter {
  const w = new SampWriter(128);
  w.u8(SyncPacket.PlayerVehicleSync);
  w.u16(data.playerId);
  w.u16(data.vehicleId);
  w.u16(data.leftRight);
  w.u16(data.upDown);
  w.u16(data.keys);
  w.normQuat(data.rotation);
  w.vec3(data.position);
  w.compressedVec3(data.velocity);
  w.u16(data.health & 0xffff);
  w.percentPairPacked(data.playerHealthArmour);
  w.u8(data.additionalKeyWeapon);
  w.bit(data.siren);
  w.bit(data.landingGear);

  w.bit(data.hydraThrustAngle > 0);
  if (data.hydraThrustAngle > 0) w.u32(data.hydraThrustAngle);

  w.bit(data.hasTrailer);
  if (data.hasTrailer) w.u16(data.trailerId);
  return w;
}

export interface PassengerSync {
  playerId: number;
  vehicleId: number;
  driveBySeatAdditionalKeyWeapon: number;
  healthArmour: Vec2;
  leftRight: number;
  upDown: number;
  keys: number;
  position: Vec3;
}

/** client -> server, packet 211 (separate health/armour bytes). */
export function readPassengerSync(reader: SampReader): Omit<PassengerSync, "playerId"> {
  return {
    vehicleId: reader.u16(),
    driveBySeatAdditionalKeyWeapon: reader.u16(),
    healthArmour: reader.percentPairRaw(),
    leftRight: reader.u16(),
    upDown: reader.u16(),
    keys: reader.u16(),
    position: reader.vec3(),
  };
}

/** server -> client, packet 211 (also separate health/armour bytes). */
export function writePassengerSync(data: PassengerSync): SampWriter {
  const w = new SampWriter(64);
  w.u8(SyncPacket.PlayerPassengerSync);
  w.u16(data.playerId);
  w.u16(data.vehicleId);
  w.u16(data.driveBySeatAdditionalKeyWeapon);
  w.u8(data.healthArmour.x);
  w.u8(data.healthArmour.y);
  w.u16(data.leftRight);
  w.u16(data.upDown);
  w.u16(data.keys);
  w.vec3(data.position);
  return w;
}

export interface UnoccupiedSync {
  playerId: number;
  vehicleId: number;
  seatId: number;
  roll: Vec3;
  rotation: Vec3;
  position: Vec3;
  velocity: Vec3;
  angularVelocity: Vec3;
  health: number;
}

/** client -> server, packet 209. */
export function readUnoccupiedSync(reader: SampReader): Omit<UnoccupiedSync, "playerId"> {
  return {
    vehicleId: reader.u16(),
    seatId: reader.u8(),
    roll: reader.vec3(),
    rotation: reader.vec3(),
    position: reader.vec3(),
    velocity: reader.vec3(),
    angularVelocity: reader.vec3(),
    health: reader.f32(),
  };
}

/** server -> client, packet 209. */
export function writeUnoccupiedSync(data: UnoccupiedSync): SampWriter {
  const w = new SampWriter(128);
  w.u8(SyncPacket.PlayerUnoccupiedSync);
  w.u16(data.playerId);
  w.u16(data.vehicleId);
  w.u8(data.seatId);
  w.vec3(data.roll);
  w.vec3(data.rotation);
  w.vec3(data.position);
  w.vec3(data.velocity);
  w.vec3(data.angularVelocity);
  w.f32(data.health);
  return w;
}

export interface TrailerSync {
  playerId: number;
  vehicleId: number;
  position: Vec3;
  quat: Vec4;
  velocity: Vec3;
  turnVelocity: Vec3;
}

/** client -> server, packet 210. */
export function readTrailerSync(reader: SampReader): Omit<TrailerSync, "playerId"> {
  return {
    vehicleId: reader.u16(),
    position: reader.vec3(),
    quat: reader.vec4(),
    velocity: reader.vec3(),
    turnVelocity: reader.vec3(),
  };
}

/** server -> client, packet 210. */
export function writeTrailerSync(data: TrailerSync): SampWriter {
  const w = new SampWriter(128);
  w.u8(SyncPacket.PlayerTrailerSync);
  w.u16(data.playerId);
  w.u16(data.vehicleId);
  w.vec3(data.position);
  w.vec4(data.quat);
  w.vec3(data.velocity);
  w.vec3(data.turnVelocity);
  return w;
}

export interface SpectatorSync {
  leftRight: number;
  upDown: number;
  keys: number;
  position: Vec3;
}

/** client -> server, packet 212. */
export function readSpectatorSync(reader: SampReader): SpectatorSync {
  return {
    leftRight: reader.u16(),
    upDown: reader.u16(),
    keys: reader.u16(),
    position: reader.vec3(),
  };
}

/** server -> client, packet 212. */
export function writeSpectatorSync(data: SpectatorSync): SampWriter {
  const w = new SampWriter(64);
  w.u8(SyncPacket.PlayerSpectatorSync);
  w.bit(data.leftRight > 0);
  if (data.leftRight) w.u16(data.leftRight);
  w.bit(data.upDown > 0);
  if (data.upDown) w.u16(data.upDown);
  w.u16(data.keys);
  w.vec3(data.position);
  return w;
}
