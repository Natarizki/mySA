/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Version-tagged packet registry.
 *
 * A single id can mean different things depending on the protocol profile
 * (SA-MP 0.3.7 vs 0.3.DL, or a future mySA! client revision), so entries are
 * keyed by namespace + profile + id rather than id alone.
 */
import type { NamespaceId } from "./ids.ts";
import { packetKey } from "./ids.ts";
import type { PacketSchema, Shape } from "./schema.ts";

export interface RegisteredPacket<S extends Shape = Shape> {
  readonly namespace: NamespaceId;
  readonly profile: string;
  readonly schema: PacketSchema<S>;
}

export class PacketRegistry {
  readonly #entries = new Map<string, RegisteredPacket>();

  register<S extends Shape>(
    namespace: NamespaceId,
    profile: string,
    schema: PacketSchema<S>,
  ): void {
    const key = `${packetKey(namespace, schema.id)}@${profile}`;
    if (this.#entries.has(key)) {
      throw new Error(`registry: duplicate packet ${schema.name} (${key})`);
    }
    this.#entries.set(key, {
      namespace,
      profile,
      schema: schema as PacketSchema,
    });
  }

  get(namespace: NamespaceId, profile: string, id: number): RegisteredPacket | undefined {
    return this.#entries.get(`${packetKey(namespace, id)}@${profile}`);
  }

  /** Every packet defined for a profile, e.g. for codegen or a compat report. */
  forProfile(profile: string): RegisteredPacket[] {
    return [...this.#entries.values()].filter((entry) => entry.profile === profile);
  }

  get size(): number {
    return this.#entries.size;
  }
}
