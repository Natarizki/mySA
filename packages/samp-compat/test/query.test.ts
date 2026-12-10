/**
 * SPDX-License-Identifier: MPL-2.0
 */
import { describe, expect, test } from "bun:test";
import {
  buildInfoResponse,
  buildPingResponse,
  buildPlayersResponse,
  parseQueryRequest,
  isQueryPacket,
  QueryType,
} from "../src/query.ts";
import {
  buildRconRequest,
  buildRconResponse,
  isRconPacket,
  parseRconRequest,
} from "../src/rcon.ts";
import { DEFAULT_PROFILES, parseProfileList, Profiles } from "../src/profiles.ts";

const HEADER = [0x53, 0x41, 0x4d, 0x50, 127, 0, 0, 1, 0x1f, 0x90] as const;

function request(type: number) {
  return Uint8Array.from([...HEADER, type]);
}

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

describe("SA-MP query", () => {
  test("recognises the SAMP magic and rejects noise", () => {
    expect(isQueryPacket(request(QueryType.Info))).toBe(true);
    expect(isQueryPacket(Uint8Array.from([0x53, 0x41, 0x4d]))).toBe(false);
    expect(isQueryPacket(Uint8Array.from([0x00, ...HEADER, 0x69]))).toBe(false);
  });

  test("parses the request header and type", () => {
    const parsed = parseQueryRequest(request(QueryType.Rules));
    expect(parsed.type).toBe(QueryType.Rules);
    expect([...parsed.header]).toEqual([...HEADER, QueryType.Rules]);
  });

  test("info response is byte-exact", () => {
    const parsed = parseQueryRequest(request(QueryType.Info));
    const response = buildInfoResponse(parsed, {
      passworded: false,
      players: 3,
      maxPlayers: 50,
      hostname: "mySA!",
      gamemode: "Freeroam",
      language: "English",
    });

    expect(hex(response)).toBe(
      "53414d507f0000011f9069" +
        "00" + // passworded
        "0300" + // players
        "3200" + // max players
        "05000000" + "6d79534121" +
        "08000000" + "46726565726f616d" +
        "07000000" + "456e676c697368",
    );
  });

  test("truncates hostname, gamemode and language to browser limits", () => {
    const parsed = parseQueryRequest(request(QueryType.Info));
    const response = buildInfoResponse(parsed, {
      passworded: true,
      players: 0,
      maxPlayers: 1000,
      hostname: "x".repeat(100),
      gamemode: "y".repeat(100),
      language: "z".repeat(100),
    });
    const view = new DataView(response.buffer);
    expect(response[11]).toBe(1);
    expect(view.getUint32(16, true)).toBe(63);
    expect(view.getUint32(16 + 4 + 63, true)).toBe(39);
    expect(view.getUint32(16 + 4 + 63 + 4 + 39, true)).toBe(39);
  });

  test("players response is byte-exact", () => {
    // Built directly to avoid depending on the server package.
    const parsed = parseQueryRequest(request(QueryType.Players));
    const response = buildPlayersResponse(parsed, [{ name: "Bob", score: -5 }]);
    expect(hex(response)).toBe("53414d507f0000011f9063" + "0100" + "03" + "426f62" + "fbffffff");
  });

  test("ping echoes the request including its nonce", () => {
    const bytes = Uint8Array.from([...request(QueryType.Ping), 1, 2, 3, 4]);
    expect([...buildPingResponse(bytes)]).toEqual([...bytes]);
  });
});

describe("RCON", () => {
  test("round-trips password and command", () => {
    const built = buildRconRequest(request(QueryType.Rcon), "secret", "status");
    expect(isRconPacket(built)).toBe(true);

    const parsed = parseRconRequest(built);
    expect(parsed?.password).toBe("secret");
    expect(parsed?.command).toBe("status");
  });

  test("request layout is byte-exact", () => {
    const built = buildRconRequest(request(QueryType.Rcon), "pw", "status");
    expect(hex(built)).toBe(
      "53414d507f0000011f9078" + "0200" + "7077" + "0600" + "737461747573",
    );
  });

  test("response layout is byte-exact", () => {
    const built = buildRconResponse(request(QueryType.Rcon), "hello");
    expect(hex(built)).toBe("53414d507f0000011f9078" + "0500" + "68656c6c6f");
  });

  test("rejects malformed lengths", () => {
    const built = buildRconRequest(request(QueryType.Rcon), "pw", "status");
    expect(parseRconRequest(built.subarray(0, built.length - 2))).toBeNull();
  });
});

describe("profiles", () => {
  test("0.3.7 and 0.3.DL are distinct and validated", () => {
    expect(parseProfileList("0.3.7,0.3.DL")).toEqual(["0.3.7", "0.3.DL"]);
    expect(() => parseProfileList("0.3.8")).toThrow(/unknown profile/);
    expect(Profiles["0.3.DL"].dynamicObjects).toBe(true);
    expect(Profiles["0.3.7"].dynamicObjects).toBe(false);
    expect(DEFAULT_PROFILES).toHaveLength(2);
  });
});
