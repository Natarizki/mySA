/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * SA-MP version profiles. The codec surface differs between 0.3.7 and 0.3.DL
 * (dynamic objects and attachment RPCs), so every packet definition is tagged
 * with the profile it belongs to rather than assuming a single wire format.
 *
 * Fields marked "pending capture" are placeholders until the G2 capture pass
 * confirms them against a real client.
 */
export type ProfileId = "0.3.7" | "0.3.DL";

export interface SampProfile {
  readonly id: ProfileId;
  /** Value reported in the server browser and the connect handshake. */
  readonly clientVersion: string;
  /** RakNet protocol revision the fork expects (pending capture). */
  readonly protocolVersion: number;
  readonly maxPlayers: number;
  readonly dynamicObjects: boolean;
  readonly maxObjects: number;
  readonly maxPickups: number;
  readonly maxTextDraws: number;
  readonly maxDialogs: number;
}

export const Profiles: Record<ProfileId, SampProfile> = {
  "0.3.7": {
    id: "0.3.7",
    clientVersion: "0.3.7-R5",
    protocolVersion: 5,
    maxPlayers: 1000,
    dynamicObjects: false,
    maxObjects: 1000,
    maxPickups: 4096,
    maxTextDraws: 2048,
    maxDialogs: 32768,
  },
  "0.3.DL": {
    id: "0.3.DL",
    clientVersion: "0.3.DL-R1",
    protocolVersion: 5,
    maxPlayers: 1000,
    dynamicObjects: true,
    maxObjects: 1000,
    maxPickups: 4096,
    maxTextDraws: 2048,
    maxDialogs: 32768,
  },
};

export const DEFAULT_PROFILES: readonly ProfileId[] = ["0.3.7", "0.3.DL"];

export function isProfile(value: string): value is ProfileId {
  return value === "0.3.7" || value === "0.3.DL";
}

export function parseProfileList(value: string): ProfileId[] {
  const ids = value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const out: ProfileId[] = [];
  for (const id of ids) {
    if (!isProfile(id)) throw new Error(`profiles: unknown profile "${id}"`);
    out.push(id);
  }
  return out;
}
