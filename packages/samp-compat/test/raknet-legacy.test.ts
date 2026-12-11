/**
 * SPDX-License-Identifier: MPL-2.0
 */
import { describe, expect, test } from "bun:test";
import {
  decodeDatagram,
  encodeDatagram,
  LegacyPacketId,
  LegacyReliability,
  needsOrderingIndex,
  type InternalPacket,
} from "../src/raknet-legacy.ts";

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function packet(overrides: Partial<InternalPacket> = {}): InternalPacket {
  return {
    messageNumber: 0x1234,
    reliability: LegacyReliability.Reliable,
    bitLength: 8,
    payload: Uint8Array.from([0xab]),
    ...overrides,
  };
}

describe("legacy RakNet framing", () => {
  test("packet IDs match the SA-MP legacy enumeration", () => {
    expect(LegacyPacketId.ConnectionRequest).toBe(11);
    expect(LegacyPacketId.AuthKey).toBe(12);
    expect(LegacyPacketId.Rpc).toBe(20);
    expect(LegacyPacketId.OpenConnectionRequest).toBe(24);
    expect(LegacyPacketId.OpenConnectionReply).toBe(25);
    expect(LegacyPacketId.OpenConnectionCookie).toBe(26);
    expect(LegacyPacketId.UserPacketEnum).toBe(94);
  });

  test("reliability values are the SA-MP legacy offset", () => {
    expect(LegacyReliability.Unreliable).toBe(6);
    expect(LegacyReliability.UnreliableSequenced).toBe(7);
    expect(LegacyReliability.Reliable).toBe(8);
    expect(LegacyReliability.ReliableOrdered).toBe(9);
    expect(LegacyReliability.ReliableSequenced).toBe(10);
    expect(needsOrderingIndex(7)).toBe(true);
    expect(needsOrderingIndex(8)).toBe(false);
    expect(needsOrderingIndex(9)).toBe(true);
    expect(needsOrderingIndex(10)).toBe(true);
  });

  test("simple datagram is byte-exact", () => {
    const bytes = encodeDatagram({ acks: [], packets: [packet()] });
    expect(hex(bytes)).toBe("1a094380ab");

    const decoded = decodeDatagram(bytes);
    expect(decoded.acks).toEqual([]);
    expect(decoded.packets).toHaveLength(1);
    expect(decoded.packets[0]).toMatchObject({
      messageNumber: 0x1234,
      reliability: LegacyReliability.Reliable,
      bitLength: 8,
    });
    expect([...decoded.packets[0]!.payload]).toEqual([0xab]);
  });

  test("ack ranges serialize exactly", () => {
    const bytes = encodeDatagram({ acks: [{ min: 1, max: 1 }, { min: 5, max: 7 }], packets: [] });
    expect(hex(bytes)).toBe("e501000280038000");

    const decoded = decodeDatagram(bytes);
    expect(decoded.acks).toEqual([
      { min: 1, max: 1 },
      { min: 5, max: 7 },
    ]);
    expect(decoded.packets).toEqual([]);
  });

  test("ordered packets carry channel and index", () => {
    const bytes = encodeDatagram({
      acks: [],
      packets: [
        packet({
          messageNumber: 7,
          reliability: LegacyReliability.ReliableOrdered,
          orderingChannel: 3,
          orderingIndex: 9,
          bitLength: 12,
          payload: Uint8Array.from([0x12, 0x30]),
        }),
      ],
    });
    expect(hex(bytes)).toBe("038048c2401e001230");

    const decoded = decodeDatagram(bytes).packets[0]!;
    expect(decoded.orderingChannel).toBe(3);
    expect(decoded.orderingIndex).toBe(9);
    expect(decoded.bitLength).toBe(12);
    expect([...decoded.payload]).toEqual([0x12, 0x30]);
  });

  test("split packets carry id, index and count", () => {
    const bytes = encodeDatagram({
      acks: [],
      packets: [
        packet({
          messageNumber: 0xffff,
          split: { id: 258, index: 2, count: 3 },
          bitLength: 16,
          payload: Uint8Array.from([0xde, 0xad]),
        }),
      ],
    });
    expect(hex(bytes)).toBe("7fffc40807cbce10dead");

    const decoded = decodeDatagram(bytes).packets[0]!;
    expect(decoded.split).toEqual({ id: 258, index: 2, count: 3 });
    expect(decoded.bitLength).toBe(16);
    expect([...decoded.payload]).toEqual([0xde, 0xad]);
  });

  test("multiple coalesced packets round-trip", () => {
    const packets: InternalPacket[] = [
      packet({ messageNumber: 1, bitLength: 8, payload: Uint8Array.from([0x01]) }),
      packet({
        messageNumber: 2,
        reliability: LegacyReliability.ReliableSequenced,
        orderingChannel: 1,
        orderingIndex: 4,
        bitLength: 20,
        payload: Uint8Array.from([0xa1, 0xb2, 0xc0]),
      }),
      packet({ messageNumber: 3, reliability: LegacyReliability.Unreliable, bitLength: 8, payload: Uint8Array.from([0x03]) }),
    ];

    const bytes = encodeDatagram({ acks: [{ min: 9, max: 11 }], packets });
    const decoded = decodeDatagram(bytes);
    expect(decoded.acks).toEqual([{ min: 9, max: 11 }]);
    expect(decoded.packets).toHaveLength(3);
    for (let i = 0; i < packets.length; i++) {
      expect(decoded.packets[i]!.messageNumber).toBe(packets[i]!.messageNumber);
      expect(decoded.packets[i]!.reliability).toBe(packets[i]!.reliability);
      expect(decoded.packets[i]!.bitLength).toBe(packets[i]!.bitLength);
      expect([...decoded.packets[i]!.payload]).toEqual([...packets[i]!.payload]);
    }
  });

  test("rejects incomplete or invalid internal packets", () => {
    expect(() =>
      encodeDatagram({
        acks: [],
        packets: [packet({ bitLength: 9, payload: Uint8Array.from([0xaa]) })],
      }),
    ).toThrow(RangeError);

    expect(() =>
      encodeDatagram({
        acks: [],
        // @ts-expect-error deliberately invalid reliability
        packets: [packet({ reliability: 3 })],
      }),
    ).toThrow(RangeError);
  });
});
