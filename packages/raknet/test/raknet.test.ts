/**
 * SPDX-License-Identifier: MPL-2.0
 */
import { describe, expect, test } from "bun:test";
import { Reliability } from "../src/constants.ts";
import { Host } from "../src/host.ts";
import type { Session } from "../src/session.ts";
import { SimBackplane } from "./sim.ts";

const SERVER = "10.0.0.1:7777";
const CLIENT = "10.0.0.2:4000";

interface Env {
  server: Host;
  client: Host;
  session: Session;
  received: Uint8Array[];
  serverSession(): Session | undefined;
  disconnectReason(): string | undefined;
  lastPacket(): Uint8Array | undefined;
}

function pair(net: SimBackplane): Env {
  let serverSession: Session | undefined;
  let disconnectReason: string | undefined;
  let lastPacket: Uint8Array | undefined;
  const received: Uint8Array[] = [];

  const server = new Host(net.link(SERVER), "server", {
    motd: "mySA!",
    onConnect: (session) => {
      serverSession = session;
    },
    onDisconnect: (_session, reason) => {
      disconnectReason = reason;
    },
    onPacket: (_session, payload) => {
      lastPacket = payload;
      received.push(payload);
    },
  });

  const client = new Host(net.link(CLIENT), "client");
  const session = client.connect(SERVER);

  return {
    server,
    client,
    session,
    received,
    serverSession: () => serverSession,
    disconnectReason: () => disconnectReason,
    lastPacket: () => lastPacket,
  };
}

function runUntil(
  net: SimBackplane,
  hosts: ReadonlyArray<{ tick(now?: number): void }>,
  condition: () => boolean,
  limitMs = 30_000,
  step = 5,
): void {
  while (!condition() && net.time < limitMs) net.advance(step, hosts, step);
}

describe("raknet handshake", () => {
  test("client and server reach connected", () => {
    const net = new SimBackplane(1);
    const env = pair(net);

    runUntil(net, [env.server, env.client], () => env.session.state === "connected");
    expect(env.session.state).toBe("connected");
    expect(env.serverSession()?.state).toBe("connected");
    expect(env.session.remote).toBe(SERVER);
  });

  test("handshake survives 15% loss and 5% duplication", () => {
    const net = new SimBackplane(2);
    net.loss = 0.15;
    net.duplicate = 0.05;
    const env = pair(net);

    runUntil(net, [env.server, env.client], () => env.session.state === "connected", 20_000);
    expect(env.session.state).toBe("connected");
  });

  test("falls back through the MTU ladder when the path is clamped", () => {
    const net = new SimBackplane(3);
    net.maxBytes = 1200;
    const env = pair(net);

    runUntil(net, [env.server, env.client], () => env.session.state === "connected", 20_000);
    expect(env.session.state).toBe("connected");
    expect(env.session.mtu).toBeLessThanOrEqual(1200);
  });

  test("gives up when nobody answers", () => {
    const net = new SimBackplane(4);
    let reason: string | undefined;
    const client = new Host(net.link(CLIENT), "client", {
      onDisconnect: (_session, why) => {
        reason = why;
      },
    });
    const session = client.connect(SERVER);

    runUntil(net, [client], () => session.state === "closed", 20_000);
    expect(session.state).toBe("closed");
    expect(reason).toBeDefined();
  });
});

describe("reliability", () => {
  test("delivers 200 ordered messages exactly once, in order, under 5% loss", () => {
    const net = new SimBackplane(5);
    const env = pair(net);
    runUntil(net, [env.server, env.client], () => env.session.state === "connected");

    net.loss = 0.05;
    net.duplicate = 0.02;
    net.jitter = 10;

    for (let i = 0; i < 200; i++) {
      const payload = new Uint8Array(8);
      new DataView(payload.buffer).setUint32(0, i, true);
      env.client.send(env.session, payload, Reliability.ReliableOrdered);
    }

    runUntil(net, [env.server, env.client], () => env.received.length >= 200, 40_000);

    const indices = env.received
      .slice(0, 200)
      .map((payload) => new DataView(payload.buffer, payload.byteOffset).getUint32(0, true));

    expect(indices).toEqual(Array.from({ length: 200 }, (_, i) => i));
  });

  test("reassembles a 200 KB payload split across fragments", () => {
    const net = new SimBackplane(6);
    const env = pair(net);
    runUntil(net, [env.server, env.client], () => env.session.state === "connected");

    const payload = new Uint8Array(200_000);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 31) & 0xff;

    env.client.send(env.session, payload, Reliability.ReliableOrdered);
    runUntil(net, [env.server, env.client], () => env.lastPacket() !== undefined, 40_000);

    const got = env.lastPacket();
    expect(got).toBeDefined();
    expect(got!.length).toBe(payload.length);
    expect(Buffer.from(got!).equals(Buffer.from(payload))).toBe(true);
  });

  test("a reliable message survives a heavy loss burst", () => {
    const net = new SimBackplane(7);
    const env = pair(net);
    runUntil(net, [env.server, env.client], () => env.session.state === "connected");

    env.client.send(env.session, Uint8Array.from([9, 9, 9, 9]), Reliability.Reliable);
    net.loss = 0.9;
    net.advance(2_000, [env.server, env.client]);
    net.loss = 0;

    runUntil(net, [env.server, env.client], () => env.received.length > 0, 20_000);
    expect(env.received[0]).toEqual(Uint8Array.from([9, 9, 9, 9]));
  });
});
