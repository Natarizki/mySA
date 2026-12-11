/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Player lifecycle on top of RakNet: handshake, native Hello, world spawn,
 * streaming and teardown. The RakNet session is the transport; this layer is
 * the game session a script sees.
 */
import {
  EntityKind,
  NATIVE_PROTOCOL_VERSION,
  NativeMessage,
  decodeAck,
  decodeHello,
  encodeDelta,
  encodeKick,
  encodeWelcome,
  type Vec3,
} from "@mysa/protocol";
import { Reliability, type Host, type Session } from "@mysa/raknet";
import { ViewerStream, type Entity, type EntityWorld } from "@mysa/world";

export interface RosterPlayer {
  id: number;
  name: string;
  score: number;
  ping: number;
}

export interface Roster {
  add(name: string): RosterPlayer;
  remove(id: number): boolean;
  get(id: number): RosterPlayer | undefined;
  all(): RosterPlayer[];
}

export type PlayerPhase = "hello" | "spawned";

export interface PlayerSession {
  readonly remote: string;
  readonly session: Session;
  phase: PlayerPhase;
  entity: Entity | undefined;
  roster: RosterPlayer | undefined;
  stream: ViewerStream | undefined;
  ackTick: number;
  connectedAt: number;
}

export interface PlayerManagerOptions {
  readonly host: Host;
  readonly world: EntityWorld;
  readonly roster: Roster;
  readonly tickRate: number;
  readonly maxPlayers: number;
  readonly spawnPosition?: Vec3;
  /** Per-client delta budget per tick, in bytes. */
  readonly budgetBytes?: number;
}

const MAX_NAME_LENGTH = 24;
const DEFAULT_SPAWN: Vec3 = { x: 0, y: 0, z: 3 };

export class PlayerManager {
  readonly #host: Host;
  readonly #world: EntityWorld;
  readonly #roster: Roster;
  readonly #options: PlayerManagerOptions;
  readonly #players = new Map<string, PlayerSession>();

  constructor(options: PlayerManagerOptions) {
    this.#host = options.host;
    this.#world = options.world;
    this.#roster = options.roster;
    this.#options = options;
  }

  get size(): number {
    return this.#players.size;
  }

  get spawnedCount(): number {
    let count = 0;
    for (const player of this.#players.values()) if (player.phase === "spawned") count++;
    return count;
  }

  get(remote: string): PlayerSession | undefined {
    return this.#players.get(remote);
  }

  all(): PlayerSession[] {
    return [...this.#players.values()];
  }

  onConnect(session: Session): void {
    if (this.#players.has(session.remote)) return;
    this.#players.set(session.remote, {
      remote: session.remote,
      session,
      phase: "hello",
      entity: undefined,
      roster: undefined,
      stream: undefined,
      ackTick: 0,
      connectedAt: this.#host.link.now(),
    });
  }

  onDisconnect(session: Session, _reason: string): void {
    const player = this.#players.get(session.remote);
    if (!player) return;
    this.#players.delete(session.remote);

    if (player.entity) this.#world.destroy(player.entity.id);
    if (player.roster) this.#roster.remove(player.roster.id);
  }

  onPacket(session: Session, payload: Uint8Array): void {
    const player = this.#players.get(session.remote);
    if (!player || payload.length === 0) return;

    switch (payload[0]) {
      case NativeMessage.Hello:
        this.#handleHello(player, payload);
        return;
      case NativeMessage.Ack:
        try {
          player.ackTick = Math.max(player.ackTick, decodeAck(payload));
        } catch {
          // Malformed ack is ignored; deltas remain reliable-ordered.
        }
        return;
      default:
        return;
    }
  }

  /** Emit one delta per spawned client. Call once per server tick. */
  tick(tick: number): void {
    for (const player of this.#players.values()) {
      if (player.phase !== "spawned" || !player.entity || !player.stream) continue;
      if (player.session.state !== "connected") continue;

      const entry = player.roster;
      if (entry) entry.ping = Math.round(player.session.rtt);

      const frame = player.stream.collect(this.#world, tick, {
        ...(this.#options.budgetBytes === undefined
          ? {}
          : { budgetBytes: this.#options.budgetBytes }),
      });

      if (frame.spawns.length === 0 && frame.updates.length === 0 && frame.removed.length === 0) {
        continue;
      }

      this.#send(
        player.session,
        encodeDelta(tick, player.ackTick, frame.removed, frame.spawns, frame.updates),
      );
    }
  }

  #handleHello(player: PlayerSession, payload: Uint8Array): void {
    if (player.phase !== "hello") return;

    let hello;
    try {
      hello = decodeHello(payload);
    } catch {
      this.#kick(player.session, "malformed hello");
      return;
    }

    if (hello.protocol !== NATIVE_PROTOCOL_VERSION) {
      this.#kick(player.session, `protocol ${hello.protocol} unsupported`);
      return;
    }

    if (this.#players.size >= this.#options.maxPlayers) {
      this.#kick(player.session, "server full");
      return;
    }

    const name = sanitizeName(hello.name);
    const spawn = this.#options.spawnPosition ?? DEFAULT_SPAWN;

    const entity = this.#world.create(EntityKind.Player, {
      position: spawn,
      rotation: { x: 0, y: 0, z: 0 },
      health: 100,
      model: 0,
      skin: 0,
      name,
    });

    const roster = this.#roster.add(name);

    player.phase = "spawned";
    player.entity = entity;
    player.roster = roster;
    player.ackTick = 0;
    player.stream = new ViewerStream(entity.id);

    this.#send(
      player.session,
      encodeWelcome({
        playerId: entity.id,
        tickRate: this.#options.tickRate,
        cellSize: this.#world.grid.cellSize,
        serverTime: this.#host.link.now() >>> 0,
        position: entity.position,
        rotation: entity.rotation,
        model: entity.model,
        skin: entity.skin,
        health: entity.health,
      }),
    );
  }

  #kick(session: Session, reason: string): void {
    this.#send(session, encodeKick(reason));
  }

  #send(session: Session, payload: Uint8Array): void {
    this.#host.send(session, payload, Reliability.ReliableOrdered, 0);
    session.flush(this.#host.link.now());
  }
}

function sanitizeName(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned : "Player";
}
