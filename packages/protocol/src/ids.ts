/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Packet identifier namespaces.
 *
 * Transport-level identifiers (RakNet system ids) live in @mysa/raknet, not
 * here, because they differ between the stock RakNet baseline and the SA-MP
 * fork. This module only namespaces the application layer, so an id can never
 * be confused between an RPC, a sync packet and a mySA! packet.
 */

/** Namespaces an application packet can belong to. */
export const Namespace = {
  /** Transport / RakNet system message. */
  RakNet: 0,
  /** SA-MP remote procedure call (client -> server or server -> client). */
  SampRpc: 1,
  /** SA-MP sync packet (player, vehicle, aim, ...). */
  SampSync: 2,
  /** mySA! native packet, used by our own client. */
  MySA: 3,
} as const;

export type NamespaceId = (typeof Namespace)[keyof typeof Namespace];

/**
 * A packet id scoped to a namespace. Branded so a bare number cannot be
 * passed where a namespaced id is expected.
 */
export type PacketId<N extends NamespaceId = NamespaceId> = number & {
  readonly __namespace: N;
};

export function packetId<N extends NamespaceId>(ns: N, id: number): PacketId<N> {
  if (!Number.isInteger(id) || id < 0) {
    throw new RangeError(`packetId: id must be a non-negative integer, got ${id}`);
  }
  return id as PacketId<N>;
}

/** Stable "ns:id" key, suitable for registry lookups and logs. */
export function packetKey(ns: NamespaceId, id: number): string {
  return `${ns}:${id}`;
}
