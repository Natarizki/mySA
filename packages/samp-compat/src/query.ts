/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * SA-MP legacy query protocol (the one the server browser speaks), and RCON.
 *
 * Wire format, verified against open.mp's LegacyNetwork query component:
 *   request[0..3]  "SAMP"
 *   request[4..7]  client-visible server IPv4
 *   request[8..9]  server port, little-endian
 *   request[10]    type: 'i' info, 'c' players, 'r' rules, 'p' ping,
 *                  'o' open.mp extra, 'x' rcon
 * The response echoes the first 11 bytes and appends a payload. All integers
 * are native little-endian.
 */

export const QUERY_HEADER_SIZE = 11;

export const QueryType = {
  Info: 0x69, // i
  Players: 0x63, // c
  Rules: 0x72, // r
  Ping: 0x70, // p
  Extra: 0x6f, // o
  Rcon: 0x78, // x
} as const;

export interface QueryRequest {
  /** First 11 bytes, echoed verbatim into the response. */
  readonly header: Uint8Array;
  readonly type: number;
}

export interface ServerInfo {
  readonly passworded: boolean;
  readonly players: number;
  readonly maxPlayers: number;
  readonly hostname: string;
  readonly gamemode: string;
  readonly language: string;
}

export interface PlayerEntry {
  readonly name: string;
  readonly score: number;
}

export interface RuleEntry {
  readonly name: string;
  readonly value: string;
}

export function isQueryPacket(bytes: Uint8Array): boolean {
  return (
    bytes.length >= QUERY_HEADER_SIZE &&
    bytes[0] === 0x53 &&
    bytes[1] === 0x41 &&
    bytes[2] === 0x4d &&
    bytes[3] === 0x50
  );
}

export function parseQueryRequest(bytes: Uint8Array): QueryRequest {
  if (!isQueryPacket(bytes)) throw new Error("query: not a SAMP packet");
  return { header: bytes.slice(0, QUERY_HEADER_SIZE), type: bytes[QUERY_HEADER_SIZE - 1]! };
}

class ByteWriter {
  readonly #buffer: Uint8Array;
  readonly #view: DataView;
  #offset = 0;

  constructor(capacity: number) {
    this.#buffer = new Uint8Array(capacity);
    this.#view = new DataView(this.#buffer.buffer);
  }

  u8(value: number): this {
    this.#view.setUint8(this.#offset, value);
    this.#offset += 1;
    return this;
  }

  u16(value: number): this {
    this.#view.setUint16(this.#offset, value, true);
    this.#offset += 2;
    return this;
  }

  u32(value: number): this {
    this.#view.setUint32(this.#offset, value, true);
    this.#offset += 4;
    return this;
  }

  i32(value: number): this {
    this.#view.setInt32(this.#offset, value, true);
    this.#offset += 4;
    return this;
  }

  raw(bytes: Uint8Array): this {
    this.#buffer.set(bytes, this.#offset);
    this.#offset += bytes.length;
    return this;
  }

  /** uint32 length prefix + UTF-8 bytes. */
  str32(value: string): this {
    const encoded = new TextEncoder().encode(value);
    this.u32(encoded.length).raw(encoded);
    return this;
  }

  /** uint8 length prefix + UTF-8 bytes. */
  str8(value: string): this {
    const encoded = new TextEncoder().encode(value);
    if (encoded.length > 0xff) throw new RangeError(`query: string too long: ${encoded.length}`);
    this.u8(encoded.length).raw(encoded);
    return this;
  }

  finish(): Uint8Array {
    return this.#buffer;
  }
}

function sized(...parts: number[]): number {
  return parts.reduce((sum, value) => sum + value, 0);
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** Info response: passworded, players, max, hostname, gamemode, language. */
export function buildInfoResponse(request: QueryRequest, info: ServerInfo): Uint8Array {
  const hostname = info.hostname.slice(0, 63);
  const gamemode = info.gamemode.slice(0, 39);
  const language = info.language.slice(0, 39);

  const size =
    QUERY_HEADER_SIZE +
    sized(1, 2, 2) +
    sized(4 + byteLength(hostname), 4 + byteLength(gamemode), 4 + byteLength(language));

  const w = new ByteWriter(size);
  w.raw(request.header)
    .u8(info.passworded ? 1 : 0)
    .u16(info.players)
    .u16(info.maxPlayers)
    .str32(hostname)
    .str32(gamemode)
    .str32(language);

  return w.finish();
}

export function buildPlayersResponse(request: QueryRequest, players: readonly PlayerEntry[]): Uint8Array {
  const size =
    QUERY_HEADER_SIZE + 2 + players.reduce((sum, player) => sum + 1 + byteLength(player.name) + 4, 0);

  const w = new ByteWriter(size);
  w.raw(request.header).u16(players.length);
  for (const player of players) w.str8(player.name).i32(player.score);
  return w.finish();
}

export function buildRulesResponse(request: QueryRequest, rules: readonly RuleEntry[]): Uint8Array {
  const size =
    QUERY_HEADER_SIZE +
    2 +
    rules.reduce((sum, rule) => sum + 1 + byteLength(rule.name) + 1 + byteLength(rule.value), 0);

  const w = new ByteWriter(size);
  w.raw(request.header).u16(rules.length);
  for (const rule of rules) w.str8(rule.name).str8(rule.value);
  return w.finish();
}

/** Ping is echoed verbatim, including the 4-byte nonce the browser appends. */
export function buildPingResponse(requestBytes: Uint8Array): Uint8Array {
  return requestBytes.slice();
}

/** Set the response type byte on a copy of the echoed header. */
export function withType(header: Uint8Array, type: number): Uint8Array {
  const copy = header.slice();
  copy[QUERY_HEADER_SIZE - 1] = type;
  return copy;
}
