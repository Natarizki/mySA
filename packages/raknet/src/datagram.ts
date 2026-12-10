/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Datagram framing: the outer envelope carrying ACK/NACK or encapsulated
 * packets. Sequence numbers are 16-bit big-endian.
 */
import { BitReader, BitWriter } from "@mysa/protocol";
import { DatagramFlag } from "./constants.ts";

export interface DatagramHeader {
  readonly ack: boolean;
  readonly nak: boolean;
  readonly sequence: number;
}

export function writeDatagramHeader(
  w: BitWriter,
  sequence: number,
  ack = false,
  nak = false,
): void {
  let flags = DatagramFlag.Valid;
  if (ack) flags |= DatagramFlag.Ack;
  if (nak) flags |= DatagramFlag.Nak;
  w.writeBits(flags, 8);
  w.writeBits((sequence >> 8) & 0xff, 8);
  w.writeBits(sequence & 0xff, 8);
}

export function readDatagramHeader(r: BitReader): DatagramHeader {
  const flags = r.readBits(8);
  if ((flags & DatagramFlag.Valid) === 0) {
    throw new Error(`datagram: invalid header 0x${flags.toString(16)}`);
  }
  const sequence = (r.readBits(8) << 8) | r.readBits(8);
  return {
    ack: (flags & DatagramFlag.Ack) !== 0,
    nak: (flags & DatagramFlag.Nak) !== 0,
    sequence,
  };
}

/** Compress a set of sequence numbers into single/range records. */
export function encodeAckBody(sequences: readonly number[]): Uint8Array {
  const sorted = [...new Set(sequences)].sort((a, b) => a - b);
  const records: Array<{ start: number; end: number }> = [];

  for (const seq of sorted) {
    const last = records[records.length - 1];
    if (last && seq === last.end + 1) last.end = seq;
    else records.push({ start: seq, end: seq });
  }

  const w = new BitWriter(16 + records.length * 5);
  w.writeBits(records.length, 16);
  for (const record of records) {
    if (record.start === record.end) {
      w.writeBits(1, 8);
      w.writeBits(record.start, 16);
    } else {
      w.writeBits(0, 8);
      w.writeBits(record.start, 16);
      w.writeBits(record.end, 16);
    }
  }
  return w.toBytes();
}

export function decodeAckBody(r: BitReader): number[] {
  const count = r.readBits(16);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const single = r.readBits(8) === 1;
    const start = r.readBits(16);
    if (single) {
      out.push(start);
    } else {
      const end = r.readBits(16);
      if (end < start) throw new Error(`datagram: inverted ack range ${start}..${end}`);
      for (let seq = start; seq <= end; seq++) out.push(seq);
    }
  }
  return out;
}

export function encodeAckDatagram(sequence: number, sequences: readonly number[], nak = false): Uint8Array {
  const w = new BitWriter(64);
  writeDatagramHeader(w, sequence, !nak, nak);
  w.writeBytes(encodeAckBody(sequences));
  return w.toBytes();
}
