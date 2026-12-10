/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Server entry point: RakNet host plus the legacy query/RCON listener that
 * makes mySA! visible in the SA-MP server browser.
 */
import { Host, Reliability, UdpLink, type Session } from "@mysa/raknet";
import {
  QueryType,
  buildInfoResponse,
  buildPingResponse,
  buildPlayersResponse,
  buildRconResponse,
  buildRulesResponse,
  isQueryPacket,
  parseQueryRequest,
  parseRconRequest,
  type PlayerEntry,
  type RuleEntry,
  type ServerInfo,
} from "@mysa/samp-compat";
import { Ticker, type TickStats } from "./tick.ts";
import { World } from "./world.ts";

export interface ServerConfig {
  readonly port: number;
  readonly hostname?: string;
  readonly gamemode?: string;
  readonly language?: string;
  readonly maxPlayers?: number;
  readonly password?: string;
  readonly rconPassword?: string;
  readonly motd?: string;
  readonly tickMs?: number;
}

export class Server {
  readonly host: Host;
  readonly world = new World();
  readonly config: Required<Pick<ServerConfig, "hostname" | "gamemode" | "language" | "maxPlayers">> &
    ServerConfig;
  readonly ticker: Ticker;

  #startedAt = Date.now();

  private constructor(link: UdpLink, config: ServerConfig) {
    this.config = {
      ...config,
      hostname: config.hostname ?? "mySA!",
      gamemode: config.gamemode ?? "Freeroam",
      language: config.language ?? "English",
      maxPlayers: config.maxPlayers ?? 100,
    };
    this.ticker = new Ticker(config.tickMs ?? 33);

    this.host = new Host(link, "server", {
      motd: config.motd ?? `${this.config.hostname} | ${this.config.gamemode}`,
      onRawPacket: (from, bytes) => this.#handleRaw(from, bytes),
    });
  }

  static async start(config: ServerConfig): Promise<Server> {
    const link = await UdpLink.bind(config.port);
    return new Server(link, config);
  }

  get port(): number {
    const local = this.host.link.local;
    return Number(local.slice(local.lastIndexOf(":") + 1));
  }

  get uptimeSeconds(): number {
    return Math.floor((Date.now() - this.#startedAt) / 1000);
  }

  startTicking(): void {
    this.ticker.start((now) => this.host.tick(now));
  }

  stopTicking(): void {
    this.ticker.stop();
  }

  tickStats(): TickStats {
    return this.ticker.stats();
  }

  send(session: Session, channel: number, payload: Uint8Array): void {
    this.host.send(session, payload, Reliability.ReliableOrdered, channel);
  }

  broadcast(payload: Uint8Array): void {
    for (const session of this.host.sessions) {
      if (session.state === "connected") this.host.send(session, payload);
    }
  }

  async stop(): Promise<void> {
    this.stopTicking();
    await this.host.close();
  }

  /* ------------------------------------------------------------ internals */

  #handleRaw(from: string, bytes: Uint8Array): boolean {
    if (!isQueryPacket(bytes)) return false;

    // RCON shares the query header but carries a longer body.
    if (bytes[10] === QueryType.Rcon) {
      const request = parseRconRequest(bytes);
      if (request) this.#handleRcon(from, request.header, request.password, request.command);
      return true;
    }

    const request = parseQueryRequest(bytes);
    switch (request.type) {
      case QueryType.Info:
        this.#reply(from, buildInfoResponse(request, this.info()));
        return true;
      case QueryType.Players:
        this.#reply(
          from,
          buildPlayersResponse(
            request,
            this.world.all().map<PlayerEntry>((player) => ({
              name: player.name,
              score: player.score,
            })),
          ),
        );
        return true;
      case QueryType.Rules:
        this.#reply(from, buildRulesResponse(request, this.rules()));
        return true;
      case QueryType.Ping:
        this.#reply(from, buildPingResponse(bytes));
        return true;
      default:
        return true;
    }
  }

  info(): ServerInfo {
    return {
      passworded: this.config.password !== undefined,
      players: this.world.size,
      maxPlayers: this.config.maxPlayers,
      hostname: this.config.hostname,
      gamemode: this.config.gamemode,
      language: this.config.language,
    };
  }

  rules(): RuleEntry[] {
    return [
      { name: "version", value: "mySA! 0.0.0" },
      { name: "mapname", value: "San Andreas" },
      { name: "language", value: this.config.language },
      { name: "uptime", value: `${this.uptimeSeconds}s` },
      { name: "tickrate", value: `${Math.round(1000 / (this.config.tickMs ?? 33))}` },
    ];
  }

  #handleRcon(from: string, header: Uint8Array, password: string, command: string): void {
    if (this.config.rconPassword === undefined) {
      this.#reply(from, buildRconResponse(header, "RCON is disabled."));
      return;
    }
    if (password !== this.config.rconPassword) {
      this.#reply(from, buildRconResponse(header, "Invalid RCON password."));
      return;
    }

    const [verb = "", ...args] = command.trim().split(/\s+/);
    let message: string;

    switch (verb.toLowerCase()) {
      case "status":
        message =
          `${this.config.hostname} | ${this.world.size}/${this.config.maxPlayers} players | ` +
          `uptime ${this.uptimeSeconds}s | tick p95 ${this.ticker.stats().p95Ms.toFixed(2)}ms`;
        break;
      case "players":
        message =
          this.world
            .all()
            .map((player) => `#${player.id} ${player.name} (${player.score})`)
            .join(", ") || "No players online.";
        break;
      case "say":
        message = args.length
          ? "Chat delivery lands with the SA-MP sync layer (Phase 2)."
          : "usage: say <message>";
        break;
      case "help":
        message = "commands: status, players, say <text>, help";
        break;
      case "":
        message = "empty command";
        break;
      default:
        message = `unknown command: ${verb}`;
    }

    this.#reply(from, buildRconResponse(header, message));
  }

  #reply(to: string, bytes: Uint8Array): void {
    this.host.link.send(to, bytes);
  }
}
