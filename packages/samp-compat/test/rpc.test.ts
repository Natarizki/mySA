/**
 * SPDX-License-Identifier: MPL-2.0
 */
import { describe, expect, test } from "bun:test";
import { SampReader, SampWriter } from "../src/wire.ts";
import {
  decodePlayerConnect,
  decodePlayerInit,
  decodePlayerJoin,
  decodeRequestChatMessage,
  decodeRequestCommandMessage,
  decodeRpc,
  encodeChatMessage,
  encodeClassResponse,
  encodeCommandMessage,
  encodePlayerInit,
  encodePlayerJoin,
  encodePlayerQuit,
  encodePlayerStreamIn,
  decodePlayerStreamIn,
  encodeRpc,
  encodeRpcFromWriter,
  encodeSendClientMessage,
  encodeSetPlayerSkin,
  encodeSetPlayerPosition,
  encodeSetWorldBounds,
  rgba,
  SampRpc,
  VEHICLE_MODEL_COUNT,
} from "../src/rpc.ts";

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

describe("RPC envelope", () => {
  test("layout is 20, rpc id, compressed bit length, payload", () => {
    const payload = Uint8Array.from([0xaa, 0xbb, 0xcc]);
    const encoded = encodeRpc(SampRpc.PlayerConnect, payload, 23);
    expect(encoded[0]).toBe(0x14);
    expect(encoded[1]).toBe(SampRpc.PlayerConnect);

    const decoded = decodeRpc(encoded);
    expect(decoded.id).toBe(SampRpc.PlayerConnect);
    expect(decoded.bitLength).toBe(23);
    // 23 bits: two full bytes plus the top 7 bits of the third.
    expect([...decoded.payload]).toEqual([0xaa, 0xbb, 0xcc]);
    expect(decoded.reader.u8()).toBe(0xaa);
    expect(decoded.reader.u8()).toBe(0xbb);
    expect(decoded.reader.bits(7)).toBe(0xcc >>> 1);
  });

  test("an 8-bit payload has no bit padding", () => {
    const encoded = encodeRpc(SampRpc.SetPlayerPosition, Uint8Array.from([0x01]));
    // 14 ID_RPC, 0c rpc id, f8 compressed payload length 8.
    expect(hex(encoded)).toBe("140cf801");
    expect(decodeRpc(encoded).bitLength).toBe(8);
  });

  test("rejects a bad packet id", () => {
    expect(() => decodeRpc(Uint8Array.from([0x13, 0x00]))).toThrow(RangeError);
  });

  test("encodeRpcFromWriter preserves exact bit length", () => {
    const payload = new SampWriter();
    payload.bit(1).u8(0x42);
    const encoded = encodeRpcFromWriter(0, payload);
    const decoded = decodeRpc(encoded);
    expect(decoded.bitLength).toBe(9);
    expect(decoded.reader.bit()).toBe(true);
    expect(decoded.reader.u8()).toBe(0x42);
  });
});

describe("join-critical RPC payloads", () => {
  test("PlayerConnect decodes the 0.3.7 layout", () => {
    const w = new SampWriter();
    w.u32(0x0a_03_07).u8(0).str8("Player").u32(0xdeadbeef).str8("KEY").str8("0.3.7");
    const data = decodePlayerConnect(w.toBytes());
    expect(data.versionNumber).toBe(0x0a0307);
    expect(data.modded).toBe(0);
    expect(data.name).toBe("Player");
    expect(data.challengeResponse).toBe(0xdeadbeef);
    expect(data.key).toBe("KEY");
    expect(data.versionString).toBe("0.3.7");
    expect(data.isUsingOfficialClient).toBe(false);
    expect(data.ompVersion).toBe(0);
  });

  test("PlayerConnect decodes the open.mp trailing version", () => {
    const w = new SampWriter();
    w.u32(1).u8(1).str8("Omp").u32(2).str8("").str8("open.mp").u32(0x000104);
    const data = decodePlayerConnect(w.toBytes());
    expect(data.versionString).toBe("open.mp");
    expect(data.isUsingOfficialClient).toBe(true);
    expect(data.ompVersion).toBe(0x000104);
  });

  test("PlayerJoin and PlayerQuit round-trip", () => {
    const join = encodePlayerJoin(42, rgba(1, 2, 3, 4), false, "Alice");
    const joinData = decodePlayerJoin(join.toBytes());
    expect(joinData).toEqual({
      playerId: 42,
      colour: rgba(1, 2, 3, 4),
      isNpc: false,
      name: "Alice",
    });

    const quit = encodePlayerQuit(42, 2);
    const r = new SampReader(quit.toBytes());
    expect(r.u16()).toBe(42);
    expect(r.u8()).toBe(2);
  });

  test("PlayerInit round-trips every field", () => {
    const vehicleModels = new Uint8Array(VEHICLE_MODEL_COUNT);
    for (let i = 0; i < vehicleModels.length; i++) vehicleModels[i] = i % 2;
    const input = {
      enableZoneNames: true,
      usePlayerPedAnims: false,
      allowInteriorWeapons: true,
      useLimitGlobalChatRadius: false,
      limitGlobalChatRadius: 200.5,
      enableStuntBonus: true,
      setNameTagDrawDistance: 70,
      disableInteriorEnterExits: false,
      disableNameTagLOS: true,
      manualVehicleEngineAndLights: false,
      setSpawnInfoCount: 3,
      playerId: 7,
      showNameTags: true,
      showPlayerMarkers: 2,
      setWorldTime: 12,
      setWeather: 10,
      setGravity: 0.008,
      lanMode: false,
      setDeathDropAmount: 1000,
      instagib: false,
      onFootRate: 40,
      inCarRate: 40,
      weaponRate: 40,
      multiplier: 1,
      lagCompensation: 1,
      serverName: "mySA!",
      vehicleModels,
      enableVehicleFriendlyFire: true,
    };

    const encoded = encodePlayerInit(input);
    const decoded = decodePlayerInit(encoded.toBytes());
    // Floats survive as their f32 representation; everything else is exact.
    expect(decoded).toEqual({ ...input, setGravity: decoded.setGravity });
    expect(decoded.setGravity).toBeCloseTo(input.setGravity, 6);
    // The bit-packed payload is not byte aligned; the RPC envelope must carry
    // the exact bit length rather than the padded byte count.
    const wrapped = decodeRpc(encodeRpcFromWriter(SampRpc.PlayerInit, encoded));
    expect(wrapped.bitLength).toBe(encoded.bitLength);
    expect(wrapped.bitLength % 8).not.toBe(0);
  });

  test("PlayerStreamIn differs by profile only by the custom skin", () => {
    const base = {
      playerId: 5,
      team: 1,
      skin: 0,
      customSkin: 0x1234,
      position: { x: 1, y: 2, z: 3 },
      angle: 90,
      colour: rgba(9, 8, 7, 6),
      fightingStyle: 4,
      skillLevel: Array.from({ length: 11 }, (_, i) => i),
    };
    // Profile-specific: 0.3.DL appends the custom skin id.
    const v37 = encodePlayerStreamIn(base, "0.3.7");
    const dl = encodePlayerStreamIn(base, "0.3.DL");
    expect(dl.toBytes().length).toBe(v37.toBytes().length + 4);

    const decoded37 = decodePlayerStreamIn(v37.toBytes(), "0.3.7");
    expect(decoded37.skillLevel).toEqual(base.skillLevel);
    expect(decoded37.position).toEqual(base.position);
    const decodedDl = decodePlayerStreamIn(dl.toBytes(), "0.3.DL");
    expect(decodedDl.customSkin).toBe(0x1234);
  });

  test("SetPlayerSkin uses a u32 id in 0.3.7 and u16 + custom in DL", () => {
    const v37 = encodeSetPlayerSkin(300, 100, "0.3.7").toBytes();
    expect(hex(v37)).toBe("2c01000064000000");

    const dl = encodeSetPlayerSkin(300, 100, "0.3.DL", 42).toBytes();
    expect(hex(dl)).toBe("2c01640000002a000000");
  });

  test("SendClientMessage, chat and command codecs", () => {
    const message = encodeSendClientMessage(rgba(255, 0, 0), "hello");
    const r = new SampReader(message.toBytes());
    expect(r.u32()).toBe(rgba(255, 0, 0));
    expect(r.str32()).toBe("hello");

    const chat = encodeChatMessage(3, "hi");
    const cr = new SampReader(chat.toBytes());
    expect(cr.u16()).toBe(3);
    expect(cr.str8()).toBe("hi");

    const request = new SampWriter();
    request.str8("hello chat");
    expect(decodeRequestChatMessage(request.toBytes())).toBe("hello chat");

    const command = new SampWriter();
    const text = "/weather";
    command.u32(text.length).bytes(Uint8Array.from([...text].map((c) => c.charCodeAt(0))));
    expect(decodeRequestCommandMessage(command.toBytes())).toBe(text);

    expect(decodeCommandRoundTrip(encodeCommandMessage("/help").toBytes())).toBe("/help");
  });

  test("class response and spawn info add the DL custom model", () => {
    const data = {
      selectable: 1,
      teamId: 2,
      modelId: 250,
      customModelId: 123,
      unknown1: 0,
      spawn: { x: 10, y: 20, z: 30 },
      zAngle: 45,
      weapons: [1, 2, 3],
      ammos: [10, 20, 30],
    };
    const v37 = encodeClassResponse(data, "0.3.7").toBytes();
    const dl = encodeClassResponse(data, "0.3.DL").toBytes();
    expect(dl.length).toBe(v37.length + 4);
  });

  test("simple setters keep the reference field order", () => {
    expect(hex(encodeSetPlayerPosition({ x: 1, y: 2, z: 3 }).toBytes())).toBe(
      "0000803f0000004000004040",
    );
    const bounds = encodeSetWorldBounds({ x: 1, y: 2, z: 3, w: 4 }).toBytes();
    expect(bounds.length).toBe(16);
    expect(hex(bounds)).toBe("0000803f000000400000404000008040");
  });
});

function decodeCommandRoundTrip(payload: Uint8Array): string {
  const r = new SampReader(payload);
  return r.str32();
}
