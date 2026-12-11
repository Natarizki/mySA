/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Host: datagram router, handshake state machine, MTU fallback and session
 * lifecycle. One Host is either a listener (server role) or a dialer (client).
 */
import { SystemId, Defaults, PROTOCOL_VERSION, Reliability, type ReliabilityId } from "./constants.ts";
import {
  decodeConnectionRequest,
  decodeOpenConnectionReply1,
  decodeOpenConnectionReply2,
  decodeOpenConnectionRequest1,
  decodeOpenConnectionRequest2,
  decodeUnconnectedPingTime,
  encodeConnectionRequest,
  encodeConnectionRequestAccepted,
  encodeDisconnectionNotification,
  encodeIncompatibleProtocol,
  encodeNewIncomingConnection,
  encodeOpenConnectionReply1,
  encodeOpenConnectionReply2,
  encodeOpenConnectionRequest1,
  encodeOpenConnectionRequest2,
  encodeUnconnectedPong,
  isOfflinePacket,
  parseAddress,
  type OpenConnectionRequest1,
} from "./handshake.ts";
import { UdpLink, type Link } from "./link.ts";
import { Session } from "./session.ts";

export interface HostOptions {
  mtu?: number;
  guid?: bigint;
  motd?: string;
  onConnect?: (session: Session) => void;
  onDisconnect?: (session: Session, reason: string) => void;
  onPacket?: (session: Session, payload: Uint8Array) => void;
  /** Claim a raw packet before RakNet sees it (queries, RCON). Return true if handled. */
  onRawPacket?: (from: string, bytes: Uint8Array) => boolean;
}

export const MTU_LADDER = [1492, 1400, 1200, 1024, 768, 576] as const;

export class Host {
  readonly link: Link;
  readonly role: "server" | "client";
  readonly guid: bigint;
  readonly motd: string;

  readonly #mtu: number;
  readonly #options: HostOptions;
  readonly #sessions = new Map<string, Session>();
  #closed = false;

  constructor(link: Link, role: "server" | "client", options: HostOptions = {}) {
    this.link = link;
    this.role = role;
    this.#options = options;
    this.#mtu = options.mtu ?? Defaults.mtu;
    this.guid = options.guid ?? randomGuid();
    this.motd = options.motd ?? "mySA!";

    link.onMessage((from, bytes) => this.#onMessage(from, bytes));
  }

  static async listen(port: number, options: HostOptions = {}): Promise<Host> {
    const link = await UdpLink.bind(port);
    return new Host(link, "server", options);
  }

  static async dial(remote: string, options: HostOptions = {}): Promise<{ host: Host; session: Session }> {
    const link = await UdpLink.bind(0);
    const host = new Host(link, "client", options);
    const session = host.connect(remote);
    return { host, session };
  }

  get sessions(): Session[] {
    return [...this.#sessions.values()];
  }

  session(remote: string): Session | undefined {
    return this.#sessions.get(remote);
  }

  /** Dial a remote. Returns immediately; connection completes on `tick`. */
  connect(remote: string): Session {
    if (this.role !== "client") throw new Error("host: only a client host can dial");
    parseAddress(remote); // validate early
    const existing = this.#sessions.get(remote);
    if (existing) return existing;

    const session = this.#createSession(remote);
    session.phase = 1;
    session.mtu = MTU_LADDER[0];
    session.mtuIndex = 0;
    session.lastHandshakeAt = this.link.now();
    // OpenConnectionRequest1 is an *offline* message: it travels raw, outside
    // the reliability layer, exactly as RakPeer sends it.
    this.link.send(remote, encodeOpenConnectionRequest1(session.mtu));
    return session;
  }

  send(
    session: Session,
    payload: Uint8Array,
    reliability: ReliabilityId = Reliability.ReliableOrdered,
    channel = 0,
  ): void {
    const framed = new Uint8Array(payload.length + 1);
    framed[0] = SystemId.UserPacket;
    framed.set(payload, 1);
    session.send(reliability, channel, framed);
  }

  tick(now = this.link.now()): void {
    if (this.#closed) return;

    for (const session of [...this.#sessions.values()]) session.tick(now);

    if (this.role === "client") {
      for (const session of [...this.#sessions.values()]) {
        if (session.state !== "connecting") continue;
        if (now - session.lastHandshakeAt < 600) continue;
        session.lastHandshakeAt = now;
        this.#retryHandshake(session, now);
      }
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;

    let notified = false;
    for (const session of this.#sessions.values()) {
      if (session.state === "connected") {
        session.sendControl(encodeDisconnectionNotification());
        session.flush();
        notified = true;
      }
      session.close("host-closed");
    }
    this.#sessions.clear();

    // The disconnect notification is a single unreliable datagram. Give the
    // socket a moment to transmit it before the descriptor is closed, otherwise
    // the peer only notices the departure on its 10 s timeout.
    if (notified) await new Promise((resolve) => setTimeout(resolve, 50));

    await this.link.close();
  }

  /* ------------------------------------------------------------ internals */

  #createSession(remote: string): Session {
    let session: Session;

    session = new Session(remote, {
      now: () => this.link.now(),
      sendRaw: (bytes) => this.link.send(remote, bytes),
      mtu: this.#mtu,
      guid: this.guid,
      hooks: {
        onUser: (payload) => this.#options.onPacket?.(session, payload.subarray(1)),
        onControl: (payload) => this.#handleControl(session, payload, this.link.now(), false),
        onConnect: () => this.#options.onConnect?.(session),
        onClose: (reason) => {
          this.#sessions.delete(remote);
          this.#options.onDisconnect?.(session, reason);
        },
      },
    });

    this.#sessions.set(remote, session);
    return session;
  }

  #onMessage(from: string, bytes: Uint8Array): void {
    if (this.#closed || bytes.length === 0) return;
    const now = this.link.now();

    if (this.#options.onRawPacket?.(from, bytes)) return;

    // Offline/system messages are recognised by the offline magic, exactly as
    // RakPeer does. Everything else is a reliability-layer datagram.
    if (isOfflinePacket(bytes)) {
      const session = this.#sessions.get(from) ?? (this.role === "server" ? this.#createSession(from) : undefined);
      if (session) this.#handleControl(session, bytes, now, true);
      return;
    }

    let session = this.#sessions.get(from);
    if (!session) {
      if (this.role !== "server") return;
      session = this.#createSession(from);
    }
    session.receiveDatagram(bytes, now);
  }

  #handleControl(session: Session, payload: Uint8Array, now: number, direct: boolean): void {
    const reply = (bytes: Uint8Array): void => {
      if (direct) {
        this.link.send(session.remote, bytes);
      } else {
        session.sendControl(bytes);
        session.flush(now);
      }
    };

    const id = payload[0];

    switch (id) {
      case SystemId.UnconnectedPing:
      case SystemId.UnconnectedPingOpenConnections: {
        const time = decodeUnconnectedPingTime(payload);
        const pong = encodeUnconnectedPong(time, this.guid, this.motd);
        if (direct) this.link.send(session.remote, pong);
        else {
          session.sendControl(pong);
          session.flush(now);
        }
        return;
      }

      case SystemId.OpenConnectionRequest1: {
        if (this.role !== "server") return;
        let request: OpenConnectionRequest1;
        try {
          request = decodeOpenConnectionRequest1(payload);
        } catch {
          return;
        }
        if (request.protocolVersion !== PROTOCOL_VERSION) {
          reply(encodeIncompatibleProtocol(PROTOCOL_VERSION, this.guid));
          return;
        }
        session.mtu = Math.min(this.#mtu, request.mtu, Defaults.maxMtu);
        session.phase = 1;
        reply(encodeOpenConnectionReply1(this.guid, session.mtu));
        return;
      }

      case SystemId.OpenConnectionRequest2: {
        if (this.role !== "server") return;
        const request = decodeOpenConnectionRequest2(payload);
        session.mtu = Math.min(session.mtu, request.mtu);
        session.clientGuid = request.guid;
        session.phase = 2;
        reply(encodeOpenConnectionReply2(this.guid, parseAddress(session.remote), session.mtu));
        return;
      }

      case SystemId.OpenConnectionReply1: {
        if (this.role !== "client") return;
        const reply1 = decodeOpenConnectionReply1(payload);
        session.mtu = Math.min(session.mtu, reply1.mtu);
        session.phase = 2;
        session.lastHandshakeAt = now;
        reply(encodeOpenConnectionRequest2(parseAddress(session.remote), session.mtu, session.guid));
        return;
      }

      case SystemId.OpenConnectionReply2: {
        if (this.role !== "client") return;
        const reply2 = decodeOpenConnectionReply2(payload);
        session.mtu = Math.min(session.mtu, reply2.mtu);
        session.phase = 3;
        session.lastHandshakeAt = now;
        // ConnectionRequest is the first *online* message: it goes through
        // the reliability layer from here on.
        session.sendControl(encodeConnectionRequest(session.guid, BigInt(now)));
        session.flush(now);
        return;
      }

      case SystemId.ConnectionRequest: {
        if (this.role !== "server") return;
        const request = decodeConnectionRequest(payload);
        session.clientGuid = request.guid;
        session.phase = 3;
        reply(encodeConnectionRequestAccepted(parseAddress(session.remote), 0, BigInt(now)));
        session.markConnected(now);
        return;
      }

      case SystemId.ConnectionRequestAccepted: {
        if (this.role !== "client") return;
        session.phase = 4;
        session.lastHandshakeAt = now;
        reply(encodeNewIncomingConnection(parseAddress(session.remote), BigInt(now)));
        session.markConnected(now);
        return;
      }

      case SystemId.NewIncomingConnection: {
        if (this.role !== "server") return;
        session.markConnected(now);
        return;
      }

      case SystemId.DisconnectionNotification:
        session.close("disconnected");
        return;

      case SystemId.IncompatibleProtocolVersion:
        session.close("incompatible-protocol");
        return;

      case SystemId.ConnectionAttemptFailed:
      case SystemId.AlreadyConnected:
      case SystemId.NoFreeIncomingConnections:
      case SystemId.ConnectionBanned:
        session.close(`rejected:${id}`);
        return;

      case SystemId.ConnectedPing: {
        // Echo a pong so keepalive RTT stays fresh.
        const frame = new Uint8Array(9);
        frame[0] = SystemId.ConnectedPong;
        frame.set(payload.subarray(1, 9), 1);
        session.sendControl(frame);
        session.flush(now);
        return;
      }

      default:
        return;
    }
  }

  #retryHandshake(session: Session, now: number): void {
    switch (session.phase) {
      case 1: {
        const next = session.mtuIndex + 1;
        if (next >= MTU_LADDER.length) {
          session.close("mtu-exhausted");
          return;
        }
        session.mtuIndex = next;
        session.mtu = MTU_LADDER[next]!;
        this.link.send(session.remote, encodeOpenConnectionRequest1(session.mtu));
        return;
      }
      case 2:
        this.link.send(
          session.remote,
          encodeOpenConnectionRequest2(parseAddress(session.remote), session.mtu, session.guid),
        );
        return;
      case 3:
        session.sendControl(encodeConnectionRequest(session.guid, BigInt(now)));
        session.flush(now);
        return;
      default:
        return;
    }
  }
}

function randomGuid(): bigint {
  let value = 0n;
  for (let i = 0; i < 8; i++) value = (value << 8n) | BigInt(Math.floor(Math.random() * 256));
  return value;
}
