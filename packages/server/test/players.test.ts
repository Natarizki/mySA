/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Phase 1 end to end: a real native client dials the server over UDP, sends a
 * Hello, receives Welcome and streamed deltas, then disconnects.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  EntityKind,
  FieldMask,
  NATIVE_PROTOCOL_VERSION,
  NativeMessage,
  decodeDelta,
  decodeKick,
  decodeWelcome,
  encodeHello,
  type DeltaMessage,
  type WelcomeMessage,
} from "@mysa/protocol";
import { Host, type Session } from "@mysa/raknet";
import { Server } from "../src/server.ts";

const servers: Server[] = [];
const hosts: Host[] = [];
const tickers: Array<ReturnType<typeof setInterval>> = [];

afterEach(async () => {
  for (const ticker of tickers.splice(0)) clearInterval(ticker);
  for (const host of hosts.splice(0)) await host.close().catch(() => {});
  for (const server of servers.splice(0)) await server.stop().catch(() => {});
});

async function until(condition: () => boolean, what: string, timeoutMs = 8_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(10);
  }
}

async function startServer(): Promise<Server> {
  const server = await Server.start({ port: 0, maxPlayers: 8, tickMs: 20 });
  servers.push(server);
  server.startTicking();
  return server;
}

interface Client {
  readonly host: Host;
  readonly session: Session;
  welcome: WelcomeMessage | undefined;
  readonly deltas: DeltaMessage[];
  kicked: string | undefined;
  joined: boolean;
}

async function dial(server: Server): Promise<Client> {
  const client: Client = {
    host: undefined as unknown as Host,
    session: undefined as unknown as Session,
    welcome: undefined,
    deltas: [],
    kicked: undefined,
    joined: false,
  };

  const { host, session } = await Host.dial(`127.0.0.1:${server.port}`, {
    onPacket: (_session, payload) => {
      switch (payload[0]) {
        case NativeMessage.Welcome:
          client.welcome = decodeWelcome(payload);
          break;
        case NativeMessage.Delta:
          client.deltas.push(decodeDelta(payload));
          break;
        case NativeMessage.Kick:
          client.kicked = decodeKick(payload);
          break;
        default:
          break;
      }
    },
  });

  (client as { host: Host }).host = host;
  (client as { session: Session }).session = session;

  hosts.push(host);
  tickers.push(setInterval(() => host.tick(), 10));

  await until(() => session.state === "connected", "client handshake");
  return client;
}

async function join(client: Client, name: string): Promise<void> {
  client.host.send(
    client.session,
    encodeHello({ protocol: NATIVE_PROTOCOL_VERSION, name, version: "0.1.0" }),
  );
  client.session.flush();
  await until(() => client.welcome !== undefined || client.kicked !== undefined, `${name} welcome`);
  client.joined = true;
}

describe("native player session over UDP", () => {
  test("join, welcome, spawn streaming, delta updates and removal", async () => {
    const server = await startServer();
    const car = server.sim.create(EntityKind.Vehicle, {
      position: { x: 20, y: 0, z: 3 },
      model: 411,
      name: "Infernus",
    });

    const client = await dial(server);
    await join(client, "Tester");

    const welcome = client.welcome!;
    expect(welcome.playerId).toBeGreaterThan(0);
    expect(welcome.tickRate).toBe(50);
    expect(welcome.cellSize).toBe(300);
    expect(welcome.position).toEqual({ x: 0, y: 0, z: 3 });

    await until(
      () => client.deltas.some((delta) => delta.spawns.some((spawn) => spawn.id === car.id)),
      "vehicle spawn",
    );

    const spawn = client.deltas
      .flatMap((delta) => delta.spawns)
      .find((candidate) => candidate.id === car.id)!;
    expect(spawn.kind).toBe(EntityKind.Vehicle);
    expect(spawn.model).toBe(411);
    expect(spawn.name).toBe("Infernus");
    expect(spawn.position).toEqual({ x: 20, y: 0, z: 3 });

    expect(server.world.size).toBe(1);
    expect(server.world.all()[0]!.name).toBe("Tester");

    // Move the car: the next deltas must carry a position-only update.
    car.setPosition({ x: 30.5, y: 4, z: 3 });
    await until(
      () =>
        client.deltas.some((delta) =>
          delta.updates.some(
            (update) => update.id === car.id && (update.mask & FieldMask.Position) !== 0,
          ),
        ),
      "position update",
    );

    const update = client.deltas
      .flatMap((delta) => delta.updates)
      .find((candidate) => candidate.id === car.id)!;
    expect(update.position).toEqual({ x: 30.5, y: 4, z: 3 });
    expect(update.mask & FieldMask.Health).toBe(0);

    // Destroy the car: every viewer gets an explicit removal.
    server.sim.destroy(car.id);
    await until(
      () => client.deltas.some((delta) => delta.removed.includes(car.id)),
      "vehicle removal",
    );

    client.host.close();
    await until(() => server.world.size === 0, "player cleanup");
  });

  test("a client with the wrong protocol version is kicked", async () => {
    const server = await startServer();
    const client = await dial(server);

    client.host.send(
      client.session,
      encodeHello({ protocol: NATIVE_PROTOCOL_VERSION + 1, name: "Old", version: "0.0.1" }),
    );
    client.session.flush();

    await until(() => client.kicked !== undefined, "kick");
    expect(client.kicked).toContain("protocol");
    expect(server.world.size).toBe(0);
  });

  test("two clients see each other as players", async () => {
    const server = await startServer();
    const alice = await dial(server);
    await join(alice, "Alice");

    const bob = await dial(server);
    await join(bob, "Bob");

    await until(
      () =>
        alice.deltas.some((delta) =>
          delta.spawns.some((spawn) => spawn.kind === EntityKind.Player && spawn.name === "Bob"),
        ),
      "alice sees bob",
    );

    expect(server.world.size).toBe(2);
    expect(server.players.spawnedCount).toBe(2);

    alice.host.close();
    bob.host.close();
    await until(() => server.world.size === 0, "both players cleaned up");
  });
});
