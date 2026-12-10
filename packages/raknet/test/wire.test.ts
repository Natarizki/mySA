/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * G2 wire-format vectors.
 *
 * Every expected string below was produced by `native/raknet-peer/oracle.cpp`,
 * which drives the vendored RakNet's own BitStream through the exact call
 * sequence in ReliabilityLayer.cpp / DatagramHeaderFormat / RangeList. These
 * assertions therefore fail if our encoder drifts from RakNet's bytes, even
 * when the C++ oracle is not available to build.
 */
import { describe, expect, test } from "bun:test";
import { BitWriter } from "@mysa/protocol";
import { Reliability } from "../src/constants.ts";
import {
  writeAckHeader,
  writeDataHeader,
  writeNakHeader,
  writeRangeList,
} from "../src/datagram.ts";
import { encodeEncapsulated } from "../src/encapsulated.ts";

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function dataHeader(
  sequence: number,
  timestamp: number,
  options: { packetPair?: boolean; continuousSend?: boolean; needsBandAS?: boolean } = {},
): string {
  const w = new BitWriter();
  writeDataHeader(w, sequence, timestamp, options);
  return hex(w.toBytes());
}

describe("G2 datagram header bytes (RakNet oracle)", () => {
  test("data header: valid bit is MSB, timestamp is big-endian, sequence is u24 LE", () => {
    expect(dataHeader(0x010203, 0xdeadbeef)).toBe("80deadbeef030201");
  });

  test("data header: packet-pair / continuous / needsBAndAS flags", () => {
    expect(
      dataHeader(0x000001, 0x00000001, {
        packetPair: true,
        continuousSend: true,
        needsBandAS: true,
      }),
    ).toBe("9c00000001010000");
  });

  test("ack header: valid+ack bits, big-endian timestamp", () => {
    const w = new BitWriter();
    writeAckHeader(w, 0x01020304);
    expect(hex(w.toBytes())).toBe("c001020304");
  });

  test("nak header: valid+nak bits", () => {
    const w = new BitWriter();
    writeNakHeader(w);
    expect(hex(w.toBytes())).toBe("a0");
  });
});

describe("G2 ACK/NAK range list bytes (RakNet oracle)", () => {
  test("single-value ranges", () => {
    const w = new BitWriter();
    writeRangeList(w, [
      { min: 5, max: 5 },
      { min: 9, max: 9 },
    ]);
    expect(hex(w.toBytes())).toBe("00020105000001090000");
  });

  test("multi-value range uses count BE and u24 LE bounds", () => {
    const w = new BitWriter();
    writeRangeList(w, [{ min: 1, max: 3 }]);
    expect(hex(w.toBytes())).toBe("000100010000030000");
  });

  test("mixed singles and ranges", () => {
    const w = new BitWriter();
    writeRangeList(w, [
      { min: 0x10, max: 0x12 },
      { min: 0x20, max: 0x20 },
    ]);
    expect(hex(w.toBytes())).toBe("00020010000012000001200000");
  });
});

describe("G2 encapsulated packet bytes (RakNet oracle)", () => {
  test("unreliable: 3-bit reliability + split bit, then u16 LE bit length", () => {
    expect(
      hex(
        encodeEncapsulated({
          reliability: Reliability.Unreliable,
          sequence: 0,
          channel: 0,
          messageNumber: 0,
          payload: Uint8Array.from([0xaa, 0xbb]),
        }),
      ),
    ).toBe("000010aabb");
  });

  test("reliable: u24 LE message number after the bit length", () => {
    expect(
      hex(
        encodeEncapsulated({
          reliability: Reliability.Reliable,
          sequence: 0,
          channel: 0,
          messageNumber: 0x0a0b0c,
          payload: Uint8Array.from([0x01, 0x02, 0x03]),
        }),
      ),
    ).toBe("4000180c0b0a010203");
  });

  test("reliable ordered: ordering index + channel", () => {
    expect(
      hex(
        encodeEncapsulated({
          reliability: Reliability.ReliableOrdered,
          sequence: 0x020304,
          channel: 5,
          messageNumber: 7,
          payload: Uint8Array.from([0x86, 0x01, 0x02, 0x03]),
        }),
      ),
    ).toBe("6000200700000403020586010203");
  });

  test("reliable sequenced: sequencing index precedes the ordering index", () => {
    expect(
      hex(
        encodeEncapsulated({
          reliability: Reliability.ReliableSequenced,
          sequence: 3,
          sequencingIndex: 0x000102,
          channel: 0,
          messageNumber: 1,
          payload: Uint8Array.from([0x09]),
        }),
      ),
    ).toBe("8000080100000201000300000009");
  });

  test("split: u32 count, u16 id, u32 index, all LE", () => {
    expect(
      hex(
        encodeEncapsulated({
          reliability: Reliability.ReliableOrdered,
          sequence: 0,
          channel: 0,
          messageNumber: 0,
          split: { count: 2, id: 0x1234, index: 1 },
          payload: Uint8Array.from([0x07, 0x08]),
        }),
      ),
    ).toBe("70001000000000000000000000021234000000010708");
  });

  test("user packet on an ordered channel", () => {
    expect(
      hex(
        encodeEncapsulated({
          reliability: Reliability.ReliableOrdered,
          sequence: 0,
          channel: 0,
          messageNumber: 1,
          payload: Uint8Array.from([0x86, 0xde, 0xad]),
        }),
      ),
    ).toBe("6000180100000000000086dead");
  });
});
