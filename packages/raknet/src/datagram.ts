/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Datagram framing and ACK/NAK range lists.
 *
 * Mirrors `DatagramHeaderFormat::{Serialize,Deserialize}` and
 * `DataStructures::RangeList<T>::{Serialize,Deserialize}` in the vendored
 * RakNet source, with `INCLUDE_TIMESTAMP_WITH_DATAGRAMS == 1`:
 *
 *   data: valid(1) ack(1) nak(1) pair(1) continuous(1) needsBandAS(1) | align
 *         timestamp(u32 LE) datagramNumber(u24 LE)
 *   ack:  valid(1) ack(1) hasBandAS(1) | align
 *         timestamp(u32 LE) [bandAS(float32 LE)] rangeList
 *   nak:  valid(1) ack(1) nak(1) | align rangeList
 *
 *   rangeList: count(u16 LE)
 *              { single(u8) min(u24 LE) [max(u24 LE)] } * count
 *
 * The `single` field is written as a whole byte ("Use one byte, intead of one
 * bit, for speed"), not a bit.
 */
import { BitReader, BitWriter } from "@mysa/protocol";
import { DatagramHeaderBytes, MAX_DATAGRAM_SEQUENCE } from "./constants.ts";

export type DatagramKind = "data" | "ack" | "nak";

export interface DataHeader {
  readonly kind: "data";
  readonly sequence: number;
  readonly timestamp: number;
  readonly packetPair: boolean;
  readonly continuousSend: boolean;
  readonly needsBandAS: boolean;
}

export interface AckHeader {
  readonly kind: "ack";
  readonly timestamp: number;
  readonly hasBandAS: boolean;
  readonly bandAS: number;
}

export interface NakHeader {
  readonly kind: "nak";
}

export type DatagramHeader = DataHeader | AckHeader | NakHeader;

function writeU32Be(w: BitWriter, value: number): void {
  w.writeU32Be(value);
}

function readU32Be(r: BitReader): number {
  return r.readU32Be();
}

function writeU24Le(w: BitWriter, value: number): void {
  checkU24(value, "u24");
  w.writeU24Le(value);
}

function readU24Le(r: BitReader): number {
  return r.readU24Le();
}

function checkU24(value: number, what: string): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_DATAGRAM_SEQUENCE) {
    throw new RangeError(`${what}: value ${value} does not fit in 24 bits`);
  }
}

export function writeDataHeader(
  w: BitWriter,
  sequence: number,
  timestamp: number,
  options: { packetPair?: boolean; continuousSend?: boolean; needsBandAS?: boolean } = {},
): void {
  w.writeBit(1); // valid
  w.writeBit(0); // ack
  w.writeBit(0); // nak
  w.writeBit(options.packetPair ? 1 : 0);
  w.writeBit(options.continuousSend ? 1 : 0);
  w.writeBit(options.needsBandAS ? 1 : 0);
  w.alignToByte();
  writeU32Be(w, timestamp);
  writeU24Le(w, sequence);
}

export function writeAckHeader(
  w: BitWriter,
  timestamp: number,
  hasBandAS = false,
  bandAS = 0,
): void {
  w.writeBit(1); // valid
  w.writeBit(1); // ack
  w.writeBit(hasBandAS ? 1 : 0);
  w.alignToByte();
  writeU32Be(w, timestamp);
  if (hasBandAS) {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, bandAS, true);
    w.writeU32Be(view.getUint32(0, true));
  }
}

export function writeNakHeader(w: BitWriter): void {
  w.writeBit(1); // valid
  w.writeBit(0); // ack
  w.writeBit(1); // nak
  w.alignToByte();
}

export function readDatagramHeader(r: BitReader): DatagramHeader {
  const valid = r.readBit();
  if (valid !== 1) throw new Error("datagram: not a valid packet (offline id?)");

  const isAck = r.readBit() === 1;
  if (isAck) {
    const hasBandAS = r.readBit() === 1;
    r.alignToByte();
    const timestamp = readU32Be(r);
    let bandAS = 0;
    if (hasBandAS) {
      const view = new DataView(new ArrayBuffer(4));
      view.setUint32(0, readU32Be(r), true);
      bandAS = view.getFloat32(0, true);
    }
    return { kind: "ack", timestamp, hasBandAS, bandAS };
  }

  const isNak = r.readBit() === 1;
  if (isNak) {
    r.alignToByte();
    return { kind: "nak" };
  }

  const packetPair = r.readBit() === 1;
  const continuousSend = r.readBit() === 1;
  const needsBandAS = r.readBit() === 1;
  r.alignToByte();
  const timestamp = readU32Be(r);
  const sequence = readU24Le(r);
  return { kind: "data", sequence, timestamp, packetPair, continuousSend, needsBandAS };
}

/* --------------------------------------------------------------- ranges */

export interface SequenceRange {
  readonly min: number;
  readonly max: number;
}

/** Collapse a set of sequences into ascending, merged ranges. */
export function compressRanges(sequences: readonly number[]): SequenceRange[] {
  const sorted = [...new Set(sequences)].sort((a, b) => a - b);
  const ranges: SequenceRange[] = [];

  for (const seq of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && seq === last.max + 1) {
      ranges[ranges.length - 1] = { min: last.min, max: seq };
    } else {
      ranges.push({ min: seq, max: seq });
    }
  }
  return ranges;
}

export function writeRangeList(w: BitWriter, ranges: readonly SequenceRange[]): void {
  w.alignToByte();
  if (ranges.length > 0xffff) throw new RangeError("range list: too many ranges");
  w.writeU16Be(ranges.length);
  for (const range of ranges) {
    checkU24(range.min, "range.min");
    checkU24(range.max, "range.max");
    if (range.max < range.min) throw new RangeError(`range list: inverted ${range.min}..${range.max}`);

    w.writeBits(range.min === range.max ? 1 : 0, 8); // single, one whole byte
    writeU24Le(w, range.min);
    if (range.min !== range.max) writeU24Le(w, range.max);
  }
}

export function readRangeList(r: BitReader): number[] {
  r.alignToByte();
  const count = r.readU16Be();
  const out: number[] = [];

  for (let i = 0; i < count; i++) {
    const single = r.readBits(8) !== 0;
    const min = readU24Le(r);
    const max = single ? min : readU24Le(r);
    if (max < min) throw new Error(`range list: inverted ${min}..${max}`);
    if (max - min > 0x100000) throw new Error(`range list: range too large ${min}..${max}`);
    for (let seq = min; seq <= max; seq++) out.push(seq);
  }
  return out;
}

/* ------------------------------------------------------------- builders */

export function encodeDataDatagram(
  sequence: number,
  timestamp: number,
  payloads: readonly Uint8Array[],
  options: { packetPair?: boolean; continuousSend?: boolean; needsBandAS?: boolean } = {},
): Uint8Array {
  const w = new BitWriter(64);
  writeDataHeader(w, sequence, timestamp, options);
  for (const payload of payloads) w.writeBytes(payload);
  return w.alignToByte().toBytes();
}

export function encodeAckDatagram(
  timestamp: number,
  sequences: readonly number[],
  nak = false,
): Uint8Array {
  const w = new BitWriter(64);
  if (nak) writeNakHeader(w);
  else writeAckHeader(w, timestamp);
  writeRangeList(w, compressRanges(sequences));
  return w.alignToByte().toBytes();
}

export { DatagramHeaderBytes };
