/**
 * SPDX-License-Identifier: MPL-2.0
 */
import { describe, expect, test } from "bun:test";
import { SampReader, SampWriter } from "../src/wire.ts";
import {
  readAimSync,
  readBulletSync,
  readFootSync,
  readPassengerSync,
  readSpectatorSync,
  readStatsSync,
  readTrailerSync,
  readUnoccupiedSync,
  readVehicleSync,
  readWeaponsUpdate,
  SyncPacket,
  writeAimSync,
  writeBulletSync,
  writeFootSync,
  writeMarkersSync,
  writePassengerSync,
  writeSpectatorSync,
  writeStatsSync,
  writeTrailerSync,
  writeUnoccupiedSync,
  writeVehicleSync,
} from "../src/sync.ts";

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

const identity = { w: 1, x: 0, y: 0, z: 0 };
const pos = { x: 1, y: 2, z: 3 };

function clientFoot(): Uint8Array {
  // The client -> server layout uses raw floats and two separate percent bytes.
  return new SampWriter()
    .u16(0)
    .u16(0)
    .u16(0x1234)
    .vec3(pos)
    .quatRaw(identity)
    .percentPairRaw({ x: 100, y: 50 })
    .u8(0x42)
    .u8(1)
    .vec3({ x: 0.5, y: -0.5, z: 0 })
    .vec3({ x: 0.25, y: 0.5, z: 0.75 })
    .u16(100)
    .u16(1189)
    .u16(4)
    .toBytes();
}

describe("SA-MP sync packet IDs", () => {
  test("match the open.mp packet enumeration", () => {
    expect(SyncPacket.PlayerVehicleSync).toBe(200);
    expect(SyncPacket.PlayerAimSync).toBe(203);
    expect(SyncPacket.PlayerWeaponsUpdate).toBe(204);
    expect(SyncPacket.PlayerStatsSync).toBe(205);
    expect(SyncPacket.PlayerBulletSync).toBe(206);
    expect(SyncPacket.PlayerFootSync).toBe(207);
    expect(SyncPacket.PlayerMarkersSync).toBe(208);
    expect(SyncPacket.PlayerUnoccupiedSync).toBe(209);
    expect(SyncPacket.PlayerTrailerSync).toBe(210);
    expect(SyncPacket.PlayerPassengerSync).toBe(211);
    expect(SyncPacket.PlayerSpectatorSync).toBe(212);
  });
});

describe("client -> server sync reads", () => {
  test("foot sync decodes the raw client layout", () => {
    const data = readFootSync(new SampReader(clientFoot()));
    expect(data.leftRight).toBe(0);
    expect(data.upDown).toBe(0);
    expect(data.keys).toBe(0x1234);
    expect(data.position).toEqual(pos);
    expect(data.rotation).toEqual(identity);
    expect(data.healthArmour).toEqual({ x: 100, y: 50 });
    expect(data.weaponAdditionalKey).toBe(0x42);
    expect(data.specialAction).toBe(1);
    expect(data.velocity).toEqual({ x: 0.5, y: -0.5, z: 0 });
    expect(data.surfingOffset).toEqual({ x: 0.25, y: 0.5, z: 0.75 });
    expect(data.surfingId).toBe(100);
    expect(data.animationId).toBe(1189);
    expect(data.animationFlags).toBe(4);
  });

  test("aim sync decodes the client layout", () => {
    const payload = new SampWriter()
      .u8(1)
      .vec3({ x: 0.5, y: 1, z: -0.5 })
      .vec3(pos)
      .f32(2.5)
      .u8(0x42)
      .u8(1)
      .toBytes();
    expect(readAimSync(new SampReader(payload))).toEqual({
      camMode: 1,
      camFrontVector: { x: 0.5, y: 1, z: -0.5 },
      camPos: pos,
      aimZ: 2.5,
      zoomWeaponState: 0x42,
      aspectRatio: 1,
    });
  });

  test("bullet sync decodes the client layout", () => {
    const payload = new SampWriter()
      .u8(1)
      .u16(300)
      .vec3(pos)
      .vec3({ x: 4, y: 5, z: 6 })
      .vec3({ x: 0, y: 0, z: 0 })
      .u8(24)
      .toBytes();
    expect(readBulletSync(new SampReader(payload))).toEqual({
      hitType: 1,
      hitId: 300,
      origin: pos,
      hitPos: { x: 4, y: 5, z: 6 },
      offset: { x: 0, y: 0, z: 0 },
      weaponId: 24,
    });
  });

  test("vehicle sync decodes the raw client layout", () => {
    const payload = new SampWriter()
      .u16(100)
      .u16(0)
      .u16(0)
      .u16(0)
      .quatRaw(identity)
      .vec3(pos)
      .vec3({ x: 0.5, y: 0, z: 0 })
      .f32(500)
      .percentPairRaw({ x: 100, y: 100 })
      .u8(0)
      .u8(1)
      .u8(0)
      .u16(42)
      .u32(7)
      .toBytes();
    const data = readVehicleSync(new SampReader(payload));
    expect(data.vehicleId).toBe(100);
    expect(data.rotation).toEqual(identity);
    expect(data.velocity).toEqual({ x: 0.5, y: 0, z: 0 });
    expect(data.health).toBe(500);
    expect(data.playerHealthArmour).toEqual({ x: 100, y: 100 });
    expect(data.siren).toBe(true);
    expect(data.landingGear).toBe(false);
    expect(data.trailerId).toBe(42);
    expect(data.hydraThrustAngle).toBe(7);
  });

  test("passenger, unoccupied, trailer and spectator decode the client layout", () => {
    const passenger = new SampWriter()
      .u16(100)
      .u16(2)
      .percentPairRaw({ x: 80, y: 40 })
      .u16(0)
      .u16(0)
      .u16(0x1234)
      .vec3(pos)
      .toBytes();
    expect(readPassengerSync(new SampReader(passenger))).toMatchObject({
      vehicleId: 100,
      driveBySeatAdditionalKeyWeapon: 2,
      healthArmour: { x: 80, y: 40 },
      keys: 0x1234,
      position: pos,
    });

    const unoccupied = new SampWriter()
      .u16(100)
      .u8(2)
      .vec3({ x: 0, y: 0, z: 0 })
      .vec3({ x: 0, y: 0, z: 0 })
      .vec3(pos)
      .vec3({ x: 0, y: 0, z: 0 })
      .vec3({ x: 0, y: 0, z: 0 })
      .f32(500)
      .toBytes();
    expect(readUnoccupiedSync(new SampReader(unoccupied))).toMatchObject({
      vehicleId: 100,
      seatId: 2,
      position: pos,
      health: 500,
    });

    const trailer = new SampWriter()
      .u16(100)
      .vec3(pos)
      .vec4({ x: 0, y: 0, z: 0, w: 1 })
      .vec3({ x: 0, y: 0, z: 0 })
      .vec3({ x: 0, y: 0, z: 0 })
      .toBytes();
    expect(readTrailerSync(new SampReader(trailer))).toMatchObject({
      vehicleId: 100,
      position: pos,
      quat: { x: 0, y: 0, z: 0, w: 1 },
    });

    const spectator = new SampWriter().u16(0).u16(0).u16(0x1234).vec3(pos).toBytes();
    expect(readSpectatorSync(new SampReader(spectator))).toEqual({
      leftRight: 0,
      upDown: 0,
      keys: 0x1234,
      position: pos,
    });
  });

  test("stats sync is two signed i32", () => {
    expect(readStatsSync(new SampReader(Uint8Array.from([0xfb, 0xff, 0xff, 0xff, 0x64, 0, 0, 0])))).toEqual({
      money: -5,
      drunkLevel: 100,
    });
  });

  test("weapons update stops at slot zero", () => {
    const payload = new SampWriter()
      .u16(3)
      .u16(0xffff)
      .u8(1)
      .u8(24)
      .u16(500)
      .u8(5)
      .u8(31)
      .u16(100)
      .u8(0)
      .toBytes();
    const update = readWeaponsUpdate(new SampReader(payload));
    expect(update.targetPlayer).toBe(3);
    expect(update.targetActor).toBe(0xffff);
    expect(update.weapons).toEqual([
      { slot: 1, id: 24, ammo: 500 },
      { slot: 5, id: 31, ammo: 100 },
    ]);
  });
});

describe("server -> client sync writes", () => {
  test("foot sync golden vector", () => {
    const w = writeFootSync({
      playerId: 7,
      leftRight: 0,
      upDown: 0,
      keys: 0x1234,
      position: pos,
      rotation: identity,
      healthArmour: { x: 100, y: 50 },
      weaponAdditionalKey: 0x42,
      specialAction: 1,
      velocity: { x: 0, y: 0, z: 0 },
    });
    expect(hex(w.toBytes())).toBe(
      "cf07000d048000200fc00000100000101000000000000003e1080400000000",
    );
    expect(w.bitLength).toBe(248);
  });

  test("vehicle sync golden vector", () => {
    const w = writeVehicleSync({
      playerId: 7,
      vehicleId: 100,
      leftRight: 0,
      upDown: 0,
      keys: 0,
      rotation: identity,
      position: pos,
      velocity: { x: 0, y: 0, z: 0 },
      health: 500,
      playerHealthArmour: { x: 100, y: 100 },
      additionalKeyWeapon: 0,
      siren: false,
      landingGear: false,
      hydraThrustAngle: 0,
      hasTrailer: false,
      trailerId: 0,
    });
    expect(hex(w.toBytes())).toBe(
      "c80700640000000000000000000000000000000803f000000400000404000000000f401ff000",
    );
    expect(w.bitLength).toBe(304);
  });

  test("markers sync golden vector", () => {
    const w = writeMarkersSync({
      markers: [
        { playerId: 1, streamMarker: true, position: { x: 1.9, y: -2.9, z: 3.1 } },
        { playerId: 2, streamMarker: false },
      ],
    });
    expect(hex(w.toBytes())).toBe("d002000000010080807f7f8180010000");
    expect(w.bitLength).toBe(122);
  });

  test("aim, bullet, passenger, unoccupied, trailer and spectator golden", () => {
    expect(
      hex(
        writeAimSync({
          playerId: 7,
          camMode: 1,
          camFrontVector: { x: 0.5, y: 1, z: -0.5 },
          camPos: pos,
          aimZ: 2.5,
          zoomWeaponState: 0x42,
          aspectRatio: 1,
        }).toBytes(),
      ),
    ).toBe("cb0700010000003f0000803f000000bf0000803f0000004000004040000020404201");

    expect(
      hex(
        writeBulletSync({
          playerId: 7,
          hitType: 1,
          hitId: 300,
          origin: pos,
          hitPos: { x: 4, y: 5, z: 6 },
          offset: { x: 0, y: 0, z: 0 },
          weaponId: 24,
        }).toBytes(),
      ),
    ).toBe(
      "ce0700012c010000803f0000004000004040000080400000a0400000c04000000000000000000000000018",
    );

    expect(
      hex(
        writePassengerSync({
          playerId: 7,
          vehicleId: 100,
          driveBySeatAdditionalKeyWeapon: 2,
          healthArmour: { x: 80, y: 40 },
          leftRight: 0,
          upDown: 0,
          keys: 0x1234,
          position: pos,
        }).toBytes(),
      ),
    ).toBe("d307006400020050280000000034120000803f0000004000004040");

    expect(
      hex(
        writeUnoccupiedSync({
          playerId: 7,
          vehicleId: 100,
          seatId: 2,
          roll: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          position: pos,
          velocity: { x: 0, y: 0, z: 0 },
          angularVelocity: { x: 0, y: 0, z: 0 },
          health: 500,
        }).toBytes(),
      ),
    ).toBe(
      "d107006400020000000000000000000000000000000000000000000000000000803f00000040000040400000000000000000000000000000000000000000000000000000fa43",
    );

    expect(
      hex(
        writeTrailerSync({
          playerId: 7,
          vehicleId: 100,
          position: pos,
          quat: { x: 0, y: 0, z: 0, w: 1 },
          velocity: { x: 0, y: 0, z: 0 },
          turnVelocity: { x: 0, y: 0, z: 0 },
        }).toBytes(),
      ),
    ).toBe(
      "d2070064000000803f00000040000040400000000000000000000000000000803f000000000000000000000000000000000000000000000000",
    );

    expect(
      hex(writeSpectatorSync({ leftRight: 0, upDown: 0, keys: 0x1234, position: pos }).toBytes()),
    ).toBe("d40d048000200fc00000100000101000");
  });

  test("stats write is exactly two i32 with no packet id", () => {
    const w = writeStatsSync({ money: -5, drunkLevel: 100 });
    expect(hex(w.toBytes())).toBe("fbffffff64000000");
    expect(w.bitLength).toBe(64);
  });

  test("foot sync skips zero movement flags", () => {
    const w = writeFootSync({
      playerId: 1,
      leftRight: 0,
      upDown: 0,
      keys: 0,
      position: { x: 0, y: 0, z: 0 },
      rotation: identity,
      healthArmour: { x: 100, y: 100 },
      weaponAdditionalKey: 0,
      specialAction: 0,
      velocity: { x: 0, y: 0, z: 0 },
    });
    const r = new SampReader(w.toBytes(), w.bitLength);
    expect(r.u8()).toBe(SyncPacket.PlayerFootSync);
    expect(r.u16()).toBe(1);
    expect(r.bit()).toBe(false); // left/right omitted
    expect(r.bit()).toBe(false); // up/down omitted
  });
});
