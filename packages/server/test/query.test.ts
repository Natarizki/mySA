/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * G6/G7: a real UDP round trip against the running server, asserting the exact
 * bytes a SA-MP server browser would receive.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { createSocket, type Socket } from "node:dgram";
import { QueryType } from "@mysa/samp-compat";
import { Server } from "../src/server.ts";

const HEADER = [0x53, 0x41, 0x4d, 0x50, 127, 0, 0, 1, 0x1f, 0x90];

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

const servers: Server[] = [];
const sockets: Socket[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop();
  for (const socket of sockets.splice(0)) socket.close();
});

async function startServer(): Promise<Server> {
  const server = await Server.start({
    port: 0,
    hostname: "mySA!",
    gamemode: "Freeroam",
    language: "English",
    maxPlayers: 50,
    rconPassword: "secret",
  });
  servers.push(server);
  return server;
}

function ask(port: number, bytes: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const socket = createSocket("udp4");
    sockets.push(socket);
    const timer = setTimeout(() => reject(new Error("query timed out")), 2_000);
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.once("message", (message) => {
      clearTimeout(timer);
      resolve(new Uint8Array(message));
    });
    socket.send(bytes, port, "127.0.0.1");
  });
}

describe("server query over real UDP", () => {
  test("info response matches the SA-MP browser format exactly", async () => {
    const server = await startServer();
    const response = await ask(server.port, Uint8Array.from([...HEADER, QueryType.Info]));

    expect(hex(response)).toBe(
      "53414d507f0000011f9069" +
        "00" +
        "0000" +
        "3200" +
        "05000000" + "6d79534121" +
        "08000000" + "46726565726f616d" +
        "07000000" + "456e676c697368",
    );
  });

  test("ping is echoed with its nonce intact", async () => {
    const server = await startServer();
    const request = Uint8Array.from([...HEADER, QueryType.Ping, 0xde, 0xad, 0xbe, 0xef]);
    const response = await ask(server.port, request);
    expect([...response]).toEqual([...request]);
  });

  test("rules expose version, map and tickrate", async () => {
    const server = await startServer();
    const response = await ask(server.port, Uint8Array.from([...HEADER, QueryType.Rules]));
    const text = Buffer.from(response).toString("latin1");
    expect(text).toContain("version");
    expect(text).toContain("mySA! 0.0.0");
    expect(text).toContain("mapname");
    expect(text).toContain("tickrate");
  });

  test("RCON rejects a bad password and answers a good one", async () => {
    const server = await startServer();

    const wrong = new TextEncoder().encode("wrongpass");
    const denied = await ask(
      server.port,
      Uint8Array.from([
        ...HEADER,
        QueryType.Rcon,
        wrong.length,
        0x00,
        ...wrong,
        0x06,
        0x00,
        ...new TextEncoder().encode("status"),
      ]),
    );
    expect(Buffer.from(denied).toString("latin1")).toContain("Invalid RCON password.");

    const command = new TextEncoder().encode("status");
    const allowed = await ask(
      server.port,
      Uint8Array.from([
        ...HEADER,
        QueryType.Rcon,
        0x06,
        0x00,
        ...new TextEncoder().encode("secret"),
        command.length,
        0x00,
        ...command,
      ]),
    );
    expect(Buffer.from(allowed).toString("latin1")).toContain("mySA!");
  });
});
