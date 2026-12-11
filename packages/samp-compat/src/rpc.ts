/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Legacy RakNet RPC envelope and the join-critical SA-MP RPC payloads.
 *
 * Envelope (openmultiplayer/RakNet, RakPeer::RPC with RAKNET_LEGACY):
 *   u8          ID_RPC (20)
 *   u8          rpc id
 *   compressed  payload bit length (u32)
 *   bits        payload (exactly bitLength bits, no byte padding)
 *
 * Payload layouts come from open.mp `Shared/NetCode/*.hpp` @ 2b4a69dd.
 * Fields that differ between 0.3.7 and 0.3.DL are selected by `ProfileId`.
 */
import { LegacyPacketId } from "./raknet-legacy.ts";
import { SampReader, SampWriter, type Vec3, type Vec4 } from "./wire.ts";
import type { ProfileId } from "./profiles.ts";

export const SampRpc = {
  SetPlayerName: 11,
  SetPlayerPosition: 12,
  SetPlayerHealth: 14,
  SetWorldBounds: 17,
  SetPlayerFacingAngle: 19,
  SetVehicleHealth: 147,
  SetPlayerSkillLevel: 34,
  SetPlayerVirtualWorld: 48,
  PlayerRequestCommandMessage: 50,
  GivePlayerWeapon: 22,
  ResetPlayerWeapons: 21,
  SetPlayerArmedWeapon: 67,
  PlayerRequestSpawnResponse: 129,
  SetPlayerTeam: 69,
  SetPlayerColor: 72,
  SetPlayerSkin: 153,
  SetPlayerInterior: 156,
  SetPlayerWeather: 152,
  SetSpawnInfo: 68,
  PlayerRequestClassResponse: 128,
  PlayerRequestClass: 128,
  PlayerRequestSpawn: 129,
  SendClientMessage: 93,
  PlayerRequestChatMessage: 101,
  PlayerChatMessage: 101,
  PlayerConnect: 25,
  PlayerJoin: 137,
  PlayerQuit: 138,
  PlayerInit: 139,
  PlayerStreamIn: 32,
  PlayerStreamOut: 163,
} as const;

export const ORDERING_CHANNEL = {
  Internal: 0,
  SyncPacket: 1,
  SyncRPC: 2,
  Unordered: 3,
  Reliable: 4,
  DownloadRequest: 5,
} as const;

/** Bit-exact payload writer, as required by the RPC envelope. */
function writePayloadBits(writer: SampWriter, payload: Uint8Array, bitLength: number): void {
  const fullBytes = bitLength >>> 3;
  for (let i = 0; i < fullBytes; i++) writer.u8(payload[i]!);
  const remainder = bitLength & 7;
  if (remainder > 0) {
    writer.bits(payload[fullBytes]! >>> (8 - remainder), remainder);
  }
}

function readPayloadBits(reader: SampReader, bitLength: number): Uint8Array {
  const out = new Uint8Array((bitLength + 7) >>> 3);
  const fullBytes = bitLength >>> 3;
  for (let i = 0; i < fullBytes; i++) out[i] = reader.u8();
  const remainder = bitLength & 7;
  if (remainder > 0) out[fullBytes] = reader.bits(remainder) << (8 - remainder);
  return out;
}

export function encodeRpc(id: number, payload: Uint8Array, bitLength = payload.length * 8): Uint8Array {
  if (!Number.isInteger(id) || id < 0 || id > 255) {
    throw new RangeError(`RPC id out of range: ${id}`);
  }
  if (bitLength < 0 || bitLength > payload.length * 8) {
    throw new RangeError(`payload bitLength ${bitLength} exceeds ${payload.length * 8} bits`);
  }

  const writer = new SampWriter(payload.length + 16);
  writer.u8(LegacyPacketId.Rpc);
  writer.u8(id);
  writer.compressedUint(bitLength, 32);
  writePayloadBits(writer, payload, bitLength);
  return writer.toBytes();
}

export function encodeRpcFromWriter(id: number, payload: SampWriter): Uint8Array {
  return encodeRpc(id, payload.toBytes(), payload.bitLength);
}

export interface DecodedRpc {
  id: number;
  payload: Uint8Array;
  bitLength: number;
  reader: SampReader;
}

export function decodeRpc(bytes: Uint8Array, bitLength = bytes.length * 8): DecodedRpc {
  const outer = new SampReader(bytes, bitLength);
  const packetId = outer.u8();
  if (packetId !== LegacyPacketId.Rpc) {
    throw new RangeError(`not an RPC packet: first byte 0x${packetId.toString(16)}`);
  }
  const id = outer.u8();
  const payloadBitLength = outer.compressedUint(32);
  const remaining = outer.remaining;
  if (payloadBitLength > remaining) {
    throw new RangeError(`RPC ${id} claims ${payloadBitLength} bits, only ${remaining} remain`);
  }
  const payload = readPayloadBits(outer, payloadBitLength);
  return {
    id,
    payload,
    bitLength: payloadBitLength,
    reader: new SampReader(payload, payloadBitLength),
  };
}

/** Compose an SA-MP RGBA colour word (r, g, b, a). */
export function rgba(r: number, g: number, b: number, a = 0xff): number {
  return (((r & 0xff) << 24) | ((g & 0xff) << 16) | ((b & 0xff) << 8) | (a & 0xff)) >>> 0;
}

export interface PlayerConnectData {
  versionNumber: number;
  modded: number;
  name: string;
  challengeResponse: number;
  key: string;
  versionString: string;
  /** Present only for open.mp-aware clients. */
  isUsingOfficialClient: boolean;
  ompVersion: number;
}

/** Client -> server, RPC 25. */
export function decodePlayerConnect(payload: Uint8Array): PlayerConnectData {
  const reader = new SampReader(payload);
  const versionNumber = reader.u32();
  const modded = reader.u8();
  const name = reader.str8();
  const challengeResponse = reader.u32();
  const key = reader.str8();
  const versionString = reader.str8();

  let isUsingOfficialClient = false;
  let ompVersion = 0;
  if (reader.remaining >= 32) {
    ompVersion = reader.u32();
    isUsingOfficialClient = true;
  }

  return {
    versionNumber,
    modded,
    name,
    challengeResponse,
    key,
    versionString,
    isUsingOfficialClient,
    ompVersion,
  };
}

export interface PlayerInitData {
  enableZoneNames: boolean;
  usePlayerPedAnims: boolean;
  allowInteriorWeapons: boolean;
  useLimitGlobalChatRadius: boolean;
  limitGlobalChatRadius: number;
  enableStuntBonus: boolean;
  setNameTagDrawDistance: number;
  disableInteriorEnterExits: boolean;
  disableNameTagLOS: boolean;
  manualVehicleEngineAndLights: boolean;
  setSpawnInfoCount: number;
  playerId: number;
  showNameTags: boolean;
  showPlayerMarkers: number;
  setWorldTime: number;
  setWeather: number;
  setGravity: number;
  lanMode: boolean;
  setDeathDropAmount: number;
  instagib: boolean;
  onFootRate: number;
  inCarRate: number;
  weaponRate: number;
  multiplier: number;
  lagCompensation: number;
  serverName: string;
  /** 212 entries: models 400..611 inclusive. */
  vehicleModels: Uint8Array;
  enableVehicleFriendlyFire: boolean;
}

export const VEHICLE_MODEL_COUNT = 611 - 400 + 1;

/** Server -> client, RPC 139. */
export function encodePlayerInit(data: PlayerInitData): SampWriter {
  if (data.vehicleModels.length !== VEHICLE_MODEL_COUNT) {
    throw new RangeError(`vehicleModels must have ${VEHICLE_MODEL_COUNT} entries`);
  }

  const w = new SampWriter(512);
  w.bit(data.enableZoneNames);
  w.bit(data.usePlayerPedAnims);
  w.bit(data.allowInteriorWeapons);
  w.bit(data.useLimitGlobalChatRadius);
  w.f32(data.limitGlobalChatRadius);
  w.bit(data.enableStuntBonus);
  w.f32(data.setNameTagDrawDistance);
  w.bit(data.disableInteriorEnterExits);
  w.bit(data.disableNameTagLOS);
  w.bit(data.manualVehicleEngineAndLights);
  w.u32(data.setSpawnInfoCount);
  w.u16(data.playerId);
  w.bit(data.showNameTags);
  w.u32(data.showPlayerMarkers);
  w.u8(data.setWorldTime);
  w.u8(data.setWeather);
  w.f32(data.setGravity);
  w.bit(data.lanMode);
  w.u32(data.setDeathDropAmount);
  w.bit(data.instagib);
  w.u32(data.onFootRate);
  w.u32(data.inCarRate);
  w.u32(data.weaponRate);
  w.u32(data.multiplier);
  w.u32(data.lagCompensation);
  w.str8(data.serverName);
  w.bytes(data.vehicleModels);
  w.u32(data.enableVehicleFriendlyFire ? 1 : 0);
  return w;
}

export function decodePlayerInit(payload: Uint8Array): PlayerInitData {
  const r = new SampReader(payload);
  const data: PlayerInitData = {
    enableZoneNames: r.bit(),
    usePlayerPedAnims: r.bit(),
    allowInteriorWeapons: r.bit(),
    useLimitGlobalChatRadius: r.bit(),
    limitGlobalChatRadius: r.f32(),
    enableStuntBonus: r.bit(),
    setNameTagDrawDistance: r.f32(),
    disableInteriorEnterExits: r.bit(),
    disableNameTagLOS: r.bit(),
    manualVehicleEngineAndLights: r.bit(),
    setSpawnInfoCount: r.u32(),
    playerId: r.u16(),
    showNameTags: r.bit(),
    showPlayerMarkers: r.u32(),
    setWorldTime: r.u8(),
    setWeather: r.u8(),
    setGravity: r.f32(),
    lanMode: r.bit(),
    setDeathDropAmount: r.u32(),
    instagib: r.bit(),
    onFootRate: r.u32(),
    inCarRate: r.u32(),
    weaponRate: r.u32(),
    multiplier: r.u32(),
    lagCompensation: r.u32(),
    serverName: r.str8(),
    vehicleModels: r.bytes(VEHICLE_MODEL_COUNT),
    enableVehicleFriendlyFire: r.u32() !== 0,
  };
  return data;
}

/** Server -> client, RPC 137. */
export function encodePlayerJoin(
  playerId: number,
  colour: number,
  isNpc: boolean,
  name: string,
): SampWriter {
  const w = new SampWriter();
  w.u16(playerId);
  w.u32(colour);
  w.u8(isNpc ? 1 : 0);
  w.str8(name);
  return w;
}

export interface PlayerJoinData {
  playerId: number;
  colour: number;
  isNpc: boolean;
  name: string;
}

export function decodePlayerJoin(payload: Uint8Array): PlayerJoinData {
  const r = new SampReader(payload);
  return { playerId: r.u16(), colour: r.u32(), isNpc: r.u8() !== 0, name: r.str8() };
}

/** Server -> client, RPC 138. */
export function encodePlayerQuit(playerId: number, reason: number): SampWriter {
  return new SampWriter().u16(playerId).u8(reason);
}

export function decodePlayerQuit(payload: Uint8Array): { playerId: number; reason: number } {
  const r = new SampReader(payload);
  return { playerId: r.u16(), reason: r.u8() };
}

export interface PlayerStreamInData {
  playerId: number;
  team: number;
  skin: number;
  customSkin?: number;
  position: Vec3;
  angle: number;
  colour: number;
  fightingStyle: number;
  /** 11 skill levels (weapon skill levels). */
  skillLevel: readonly number[];
}

/** Server -> client, RPC 32. 0.3.DL appends the custom skin id. */
export function encodePlayerStreamIn(data: PlayerStreamInData, profile: ProfileId): SampWriter {
  if (data.skillLevel.length !== 11) throw new RangeError("skillLevel must have 11 entries");
  const w = new SampWriter();
  w.u16(data.playerId);
  w.u8(data.team);
  w.u32(data.skin);
  if (profile === "0.3.DL") w.u32(data.customSkin ?? 0);
  w.vec3(data.position);
  w.f32(data.angle);
  w.u32(data.colour);
  w.u8(data.fightingStyle);
  for (const skill of data.skillLevel) w.u16(skill);
  return w;
}

export function decodePlayerStreamIn(payload: Uint8Array, profile: ProfileId): PlayerStreamInData {
  const r = new SampReader(payload);
  const playerId = r.u16();
  const team = r.u8();
  const skin = r.u32();
  const customSkin = profile === "0.3.DL" ? r.u32() : undefined;
  const position = r.vec3();
  const angle = r.f32();
  const colour = r.u32();
  const fightingStyle = r.u8();
  const skillLevel: number[] = [];
  for (let i = 0; i < 11; i++) skillLevel.push(r.u16());
  const result: PlayerStreamInData = {
    playerId,
    team,
    skin,
    position,
    angle,
    colour,
    fightingStyle,
    skillLevel,
  };
  if (customSkin !== undefined) result.customSkin = customSkin;
  return result;
}

/** Server -> client, RPC 163. */
export function encodePlayerStreamOut(playerId: number): SampWriter {
  return new SampWriter().u16(playerId);
}

/** Server -> client, RPC 11. */
export function encodeSetPlayerName(playerId: number, name: string, success: number): SampWriter {
  return new SampWriter().u16(playerId).str8(name).u8(success);
}

/** Server -> client, RPC 93. */
export function encodeSendClientMessage(colour: number, message: string): SampWriter {
  return new SampWriter().u32(colour).str32(message);
}

/** Client -> server, RPC 101. */
export function decodeRequestChatMessage(payload: Uint8Array): string {
  return new SampReader(payload).str8();
}

/** Server -> client, RPC 101. */
export function encodeChatMessage(playerId: number, message: string): SampWriter {
  return new SampWriter().u16(playerId).str8(message);
}

/**
 * Client -> server, RPC 50: u32 length, then the raw command text (no
 * per-string terminator). Length must be 2..256 as enforced by open.mp.
 */
export function decodeRequestCommandMessage(payload: Uint8Array): string {
  const r = new SampReader(payload);
  const length = r.u32();
  if (length < 2 || length > 256) throw new RangeError(`invalid command length ${length}`);
  if (length > r.remaining / 8) throw new RangeError("command length exceeds payload");
  return String.fromCharCode(...r.bytes(length));
}

/** Server -> client, RPC 50. */
export function encodeCommandMessage(message: string): SampWriter {
  return new SampWriter().str32(message);
}

export interface ClassResponseData {
  selectable: number;
  teamId: number;
  modelId: number;
  customModelId?: number;
  unknown1: number;
  spawn: Vec3;
  zAngle: number;
  weapons: readonly number[];
  ammos: readonly number[];
}

/** Server -> client, RPC 128. */
export function encodeClassResponse(data: ClassResponseData, profile: ProfileId): SampWriter {
  if (data.weapons.length !== 3 || data.ammos.length !== 3) {
    throw new RangeError("weapons and ammos must each have 3 entries");
  }
  const w = new SampWriter();
  w.u8(data.selectable);
  w.u8(data.teamId);
  w.u32(data.modelId);
  if (profile === "0.3.DL") w.u32(data.customModelId ?? 0);
  w.u8(data.unknown1);
  w.vec3(data.spawn);
  w.f32(data.zAngle);
  for (const weapon of data.weapons) w.u32(weapon);
  for (const ammo of data.ammos) w.u32(ammo);
  return w;
}

export interface SpawnInfoData {
  teamId: number;
  modelId: number;
  customModelId?: number;
  unknown1: number;
  spawn: Vec3;
  zAngle: number;
  weapons: readonly number[];
  ammos: readonly number[];
}

/** Server -> client, RPC 68. */
export function encodeSetSpawnInfo(data: SpawnInfoData, profile: ProfileId): SampWriter {
  if (data.weapons.length !== 3 || data.ammos.length !== 3) {
    throw new RangeError("weapons and ammos must each have 3 entries");
  }
  const w = new SampWriter();
  w.u8(data.teamId);
  w.u32(data.modelId);
  if (profile === "0.3.DL") w.u32(data.customModelId ?? 0);
  w.u8(data.unknown1);
  w.vec3(data.spawn);
  w.f32(data.zAngle);
  for (const weapon of data.weapons) w.u32(weapon);
  for (const ammo of data.ammos) w.u32(ammo);
  return w;
}

/** Server -> client, RPC 129 (request-spawn response). */
export function encodeRequestSpawnResponse(allow: number): SampWriter {
  return new SampWriter().u32(allow);
}

/** Server -> client, RPC 12. */
export function encodeSetPlayerPosition(position: Vec3): SampWriter {
  return new SampWriter().vec3(position);
}

/** Server -> client, RPC 14. */
export function encodeSetPlayerHealth(health: number): SampWriter {
  return new SampWriter().f32(health);
}

/** Server -> client, RPC 19. */
export function encodeSetPlayerFacingAngle(angle: number): SampWriter {
  return new SampWriter().f32(angle);
}

/** Server -> client, RPC 72. */
export function encodeSetPlayerColor(playerId: number, colour: number): SampWriter {
  return new SampWriter().u16(playerId).u32(colour);
}

/** Server -> client, RPC 156. */
export function encodeSetPlayerInterior(interior: number): SampWriter {
  return new SampWriter().u8(interior);
}

/** Server -> client, RPC 48. */
export function encodeSetPlayerVirtualWorld(worldId: number): SampWriter {
  return new SampWriter().i32(worldId);
}

/** Server -> client, RPC 69. */
export function encodeSetPlayerTeam(playerId: number, team: number): SampWriter {
  return new SampWriter().u16(playerId).u8(team);
}

/** Server -> client, RPC 34. */
export function encodeSetPlayerSkillLevel(
  playerId: number,
  skillType: number,
  skillLevel: number,
): SampWriter {
  return new SampWriter().u16(playerId).u32(skillType).u16(skillLevel);
}

/** Server -> client, RPC 152. */
export function encodeSetPlayerWeather(weatherId: number): SampWriter {
  return new SampWriter().u8(weatherId);
}

/** Server -> client, RPC 17. */
export function encodeSetWorldBounds(bounds: Vec4): SampWriter {
  return new SampWriter().vec4(bounds);
}

/**
 * Server -> client, RPC 153. 0.3.7 uses a u32 player id and no custom skin;
 * 0.3.DL uses u16 + u32 skin + u32 custom skin.
 */
export function encodeSetPlayerSkin(
  playerId: number,
  skin: number,
  profile: ProfileId,
  customSkin = 0,
): SampWriter {
  const w = new SampWriter();
  if (profile === "0.3.7") {
    w.u32(playerId);
    w.u32(skin);
    return w;
  }
  w.u16(playerId);
  w.u32(skin);
  w.u32(customSkin);
  return w;
}
