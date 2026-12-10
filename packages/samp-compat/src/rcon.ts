/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Legacy RCON over the query port.
 *
 * Request:  header('x') + u16 passwordLen + password + u16 commandLen + command
 * Response: header('x') + u16 messageLen + message
 */
import { QUERY_HEADER_SIZE, QueryType, isQueryPacket, withType } from "./query.ts";

export interface RconRequest {
  readonly header: Uint8Array;
  readonly password: string;
  readonly command: string;
}

export function isRconPacket(bytes: Uint8Array): boolean {
  return isQueryPacket(bytes) && bytes[QUERY_HEADER_SIZE - 1] === QueryType.Rcon;
}

export function parseRconRequest(bytes: Uint8Array): RconRequest | null {
  if (!isRconPacket(bytes)) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = QUERY_HEADER_SIZE;
  if (offset + 2 > bytes.length) return null;

  const passwordLength = view.getUint16(offset, true);
  offset += 2;
  if (offset + passwordLength + 2 > bytes.length) return null;
  const password = new TextDecoder().decode(bytes.subarray(offset, offset + passwordLength));
  offset += passwordLength;

  const commandLength = view.getUint16(offset, true);
  offset += 2;
  if (offset + commandLength > bytes.length) return null;
  const command = new TextDecoder().decode(bytes.subarray(offset, offset + commandLength));

  return { header: bytes.slice(0, QUERY_HEADER_SIZE), password, command };
}

export function buildRconRequest(header: Uint8Array, password: string, command: string): Uint8Array {
  const encoder = new TextEncoder();
  const pass = encoder.encode(password);
  const cmd = encoder.encode(command);
  if (pass.length > 0xffff || cmd.length > 0xffff) throw new RangeError("rcon: field too long");

  const out = new Uint8Array(QUERY_HEADER_SIZE + 2 + pass.length + 2 + cmd.length);
  const view = new DataView(out.buffer);
  out.set(withType(header, QueryType.Rcon), 0);
  let offset = QUERY_HEADER_SIZE;
  view.setUint16(offset, pass.length, true);
  offset += 2;
  out.set(pass, offset);
  offset += pass.length;
  view.setUint16(offset, cmd.length, true);
  offset += 2;
  out.set(cmd, offset);
  return out;
}

export function buildRconResponse(header: Uint8Array, message: string): Uint8Array {
  const encoded = new TextEncoder().encode(message);
  const out = new Uint8Array(QUERY_HEADER_SIZE + 2 + encoded.length);
  const view = new DataView(out.buffer);
  out.set(withType(header, QueryType.Rcon), 0);
  view.setUint16(QUERY_HEADER_SIZE, encoded.length, true);
  out.set(encoded, QUERY_HEADER_SIZE + 2);
  return out;
}
