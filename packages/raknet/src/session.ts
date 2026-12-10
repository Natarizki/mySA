/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Per-connection state: reliability, ordering, fragmentation, ACKs, congestion
 * and timeouts. Transport-agnostic; the host supplies a `sendRaw` sink.
 */
import { BitReader } from "@mysa/protocol";
import {
  DatagramHeaderBytes,
  Defaults,
  Reliability,
  SystemId,
  hasSequencingIndex,
  hasSequence,
  isReliable,
  seqAfter24,
  type ReliabilityId,
} from "./constants.ts";
import { encodeAckDatagram, encodeDataDatagram, readDatagramHeader, readRangeList } from "./datagram.ts";
import {
  decodeEncapsulated,
  encodeEncapsulated,
  fragmentSize,
  splitPayload,
  type EncapsulatedPacket,
  type SplitInfo,
} from "./encapsulated.ts";
import { Reassembler } from "./reassembly.ts";

export type SessionState = "connecting" | "connected" | "closed";

export interface SessionHooks {
  onUser(payload: Uint8Array, now: number): void;
  onControl(payload: Uint8Array, now: number): void;
  onConnect(now: number): void;
  onClose(reason: string): void;
}

export interface SessionOptions {
  now: () => number;
  sendRaw: (bytes: Uint8Array) => void;
  hooks: SessionHooks;
  mtu?: number;
  guid: bigint;
}

interface OutPacket {
  reliability: ReliabilityId;
  channel: number;
  payload: Uint8Array;
  sequence: number;
  sequencingIndex: number;
  messageNumber: number;
  split: SplitInfo | undefined;
  attempts: number;
}

interface SentDatagram {
  sentAt: number;
  packets: OutPacket[];
}

interface OrderingState {
  expected: number;
  buffer: Map<number, EncapsulatedPacket>;
}

export class Session {
  readonly remote: string;
  readonly guid: bigint;

  state: SessionState = "connecting";
  /** 0 idle, 1 request1 sent, 2 request2 sent, 3 connection request sent, 4 connected. */
  phase = 0;
  mtu: number;
  mtuIndex = 0;
  lastHandshakeAt = 0;
  lastRecv: number;
  clientGuid = 0n;

  readonly stats = {
    datagramsSent: 0,
    datagramsReceived: 0,
    packetsSent: 0,
    packetsReceived: 0,
    retransmits: 0,
    acksSent: 0,
  };

  readonly #now: () => number;
  readonly #sendRaw: (bytes: Uint8Array) => void;
  readonly #hooks: SessionHooks;

  #nextDatagram = 0;
  readonly #unacked = new Map<number, SentDatagram>();
  #pending: OutPacket[] = [];
  #acks = new Set<number>();
  #received = new Set<number>();
  #nextMessage = 0;
  #nextSplitId = 0;
  readonly #channelSeq = new Map<number, number>();
  readonly #order = new Map<number, OrderingState>();
  readonly #sequenced = new Map<number, number>();
  readonly #reassembler = new Reassembler();
  readonly #seen = new Set<number>();
  #seenOrder: number[] = [];

  #rtt: number = Defaults.initialRttMs;
  #rto = 320;
  #cwnd: number = Defaults.initialCwnd;
  #closed = false;
  #firstRecv = true;
  #highestRecv = 0;

  constructor(remote: string, options: SessionOptions) {
    this.remote = remote;
    this.guid = options.guid;
    this.mtu = options.mtu ?? Defaults.mtu;
    this.#now = options.now;
    this.#sendRaw = options.sendRaw;
    this.#hooks = options.hooks;
    this.lastRecv = this.#now();
    this.lastHandshakeAt = this.lastRecv;
  }

  get rtt(): number {
    return this.#rtt;
  }

  get rto(): number {
    return this.#rto;
  }

  get cwnd(): number {
    return this.#cwnd;
  }

  get inFlight(): number {
    return this.#unacked.size;
  }

  get backpressured(): boolean {
    return this.#pending.length > 0 || this.#unacked.size >= this.#cwnd;
  }

  /** Queue a control/handshake payload, allowed before the session connects. */
  sendControl(payload: Uint8Array): void {
    this.#pending.push({
      reliability: Reliability.Unreliable,
      channel: 0,
      payload,
      sequence: 0,
      sequencingIndex: 0,
      messageNumber: 0,
      split: undefined,
      attempts: 0,
    });
  }

  /** Queue an application payload. The host frames the user-packet id. */
  send(reliability: ReliabilityId, channel: number, payload: Uint8Array): void {
    if (this.state !== "connected") {
      throw new Error(`session ${this.remote}: cannot send while ${this.state}`);
    }
    if (payload.length === 0) throw new Error("session: refusing to send an empty payload");

    const parts = splitPayload(payload, fragmentSize(this.mtu));
    const sequenced = hasSequence(reliability);

    if (parts.length === 1) {
      const sequence = sequenced ? this.#takeSequence(channel) : 0;
      this.#pending.push({
        reliability,
        channel,
        payload: parts[0]!,
        sequence,
        sequencingIndex: hasSequencingIndex(reliability) ? sequence : 0,
        messageNumber: isReliable(reliability) ? this.#takeMessageNumber() : 0,
        split: undefined,
        attempts: 0,
      });
      return;
    }

    // Split messages share one ordering sequence so reassembly cannot leave
    // gaps in the ordered channel.
    const sharedSequence = sequenced ? this.#takeSequence(channel) : 0;
    const sequencingIndex = hasSequencingIndex(reliability) ? sharedSequence : 0;
    const splitId = this.#nextSplitId++ & 0xffff;
    parts.forEach((part, index) => {
      this.#pending.push({
        reliability,
        channel,
        payload: part,
        sequence: sharedSequence,
        sequencingIndex,
        messageNumber: isReliable(reliability) ? this.#takeMessageNumber() : 0,
        split: { count: parts.length, id: splitId, index },
        attempts: 0,
      });
    });
  }

  receiveDatagram(bytes: Uint8Array, now: number): void {
    if (this.state === "closed") return;
    this.lastRecv = now;
    this.stats.datagramsReceived++;

    let r: BitReader;
    let header: ReturnType<typeof readDatagramHeader>;
    try {
      r = new BitReader(bytes);
      header = readDatagramHeader(r);
    } catch {
      return; // malformed datagram: drop, never kill the session
    }

    if (header.kind === "ack" || header.kind === "nak") {
      let sequences: number[];
      try {
        sequences = readRangeList(r);
      } catch {
        return;
      }
      if (header.kind === "nak") this.#onNak(sequences);
      else this.#onAck(sequences, now);
      return;
    }

    this.#acks.add(header.sequence);
    this.#trackReceived(header.sequence, now);

    while (r.remaining >= 8) {
      let packet: EncapsulatedPacket | null;
      try {
        packet = decodeEncapsulated(r);
      } catch {
        return;
      }
      if (!packet) break;
      // Application callbacks run outside the parse guard, so a throwing
      // consumer is not mistaken for a malformed packet.
      this.#handlePacket(packet, now);
    }
  }

  /** Push queued acks/packets out immediately (used for handshake replies). */
  flush(now = this.#now()): void {
    if (this.state === "closed") return;
    if (this.#acks.size > 0) this.#flushAcks(now);
    this.#flush(now);
  }

  tick(now = this.#now()): void {
    if (this.state === "closed") return;

    if (this.state === "connected" && now - this.lastRecv > Defaults.sessionTimeoutMs) {
      this.close("timeout");
      return;
    }
    if (this.state === "connecting" && now - this.lastHandshakeAt > Defaults.connectTimeoutMs) {
      this.close("handshake-timeout");
      return;
    }

    this.#reassembler.sweep(now);
    this.flush(now);
    this.#retransmit(now);
    this.#flush(now);
  }

  close(reason: string): void {
    if (this.#closed) return;
    this.#closed = true;
    this.state = "closed";
    this.#reassembler.clear();
    this.#hooks.onClose(reason);
  }

  markConnected(now: number): void {
    if (this.state === "connected") return;
    this.state = "connected";
    this.phase = 4;
    this.lastRecv = now;
    this.#hooks.onConnect(now);
  }

  /* ------------------------------------------------------------ internals */

  #takeSequence(channel: number): number {
    const current = this.#channelSeq.get(channel) ?? 0;
    this.#channelSeq.set(channel, (current + 1) & 0xffffff);
    return current;
  }

  #takeMessageNumber(): number {
    const value = this.#nextMessage;
    this.#nextMessage = (this.#nextMessage + 1) & 0xffffff;
    return value;
  }

  #nextDatagramSequence(): number {
    const value = this.#nextDatagram;
    this.#nextDatagram = (this.#nextDatagram + 1) & 0xffffff;
    return value;
  }

  #trackReceived(sequence: number, now: number): void {
    if (this.#firstRecv) {
      this.#firstRecv = false;
      this.#highestRecv = sequence;
      this.#received.add(sequence);
      return;
    }

    if (seqAfter24(sequence, this.#highestRecv)) {
      const missing: number[] = [];
      let cursor = (this.#highestRecv + 1) & 0xffffff;
      while (cursor !== sequence && missing.length < 64) {
        if (!this.#received.has(cursor)) missing.push(cursor);
        cursor = (cursor + 1) & 0xffffff;
      }
      if (missing.length > 0) this.#sendAcknowledgement(missing, true, now);
      this.#highestRecv = sequence;
    }

    this.#received.add(sequence);
    if (this.#received.size > 8192) this.#received.clear();
  }

  #handlePacket(packet: EncapsulatedPacket, now: number): void {
    this.stats.packetsReceived++;

    if (isReliable(packet.reliability)) {
      if (this.#seen.has(packet.messageNumber)) return;
      this.#remember(packet.messageNumber);
    }

    if (packet.payload.length === 0) return;

    // Fragments carry arbitrary payload bytes, so classify only whole
    // packets: a split packet always belongs to the application.
    if (!packet.split && packet.payload[0] !== SystemId.UserPacket) {
      this.#hooks.onControl(packet.payload, now);
      return;
    }

    let delivered = packet;
    if (packet.split) {
      const assembled = this.#reassembler.add(packet, now);
      if (!assembled) return;
      delivered = assembled;
    }

    this.#deliver(delivered, now);
  }

  #remember(messageNumber: number): void {
    this.#seen.add(messageNumber);
    this.#seenOrder.push(messageNumber);
    if (this.#seenOrder.length > 4096) {
      const oldest = this.#seenOrder.shift()!;
      this.#seen.delete(oldest);
    }
  }

  #deliver(packet: EncapsulatedPacket, now: number): void {
    switch (packet.reliability) {
      case Reliability.ReliableOrdered:
        this.#deliverOrdered(packet, now);
        break;
      case Reliability.UnreliableSequenced:
      case Reliability.ReliableSequenced:
        this.#deliverSequenced(packet, now);
        break;
      default:
        this.#hooks.onUser(packet.payload, now);
    }
  }

  #deliverOrdered(packet: EncapsulatedPacket, now: number): void {
    let state = this.#order.get(packet.channel);
    if (!state) {
      state = { expected: 0, buffer: new Map() };
      this.#order.set(packet.channel, state);
    }

    if (packet.sequence === state.expected) {
      this.#hooks.onUser(packet.payload, now);
      state.expected = (state.expected + 1) & 0xffffff;

      for (;;) {
        const next = state.buffer.get(state.expected);
        if (!next) break;
        state.buffer.delete(state.expected);
        this.#hooks.onUser(next.payload, now);
        state.expected = (state.expected + 1) & 0xffffff;
      }
    } else if (seqAfter24(packet.sequence, state.expected)) {
      if (state.buffer.size < 4096) state.buffer.set(packet.sequence, packet);
    }
  }

  #deliverSequenced(packet: EncapsulatedPacket, now: number): void {
    const index = packet.sequencingIndex ?? packet.sequence;
    const last = this.#sequenced.get(packet.channel);
    if (last === undefined || seqAfter24(index, last)) {
      this.#sequenced.set(packet.channel, index);
      this.#hooks.onUser(packet.payload, now);
    }
  }

  #onAck(sequences: readonly number[], now: number): void {
    for (const sequence of sequences) {
      const datagram = this.#unacked.get(sequence);
      if (!datagram) continue;
      this.#unacked.delete(sequence);

      if (datagram.packets.some((packet) => isReliable(packet.reliability))) {
        const sample = Math.max(0, now - datagram.sentAt);
        this.#rtt = this.#rtt * 0.875 + sample * 0.125;
        this.#rto = Math.min(2000, Math.max(120, Math.round(this.#rtt * 1.6 + 40)));
        this.#cwnd = Math.min(Defaults.maxCwnd, this.#cwnd + 1);
      }
    }
  }

  #onNak(sequences: readonly number[]): void {
    for (const sequence of sequences) {
      const datagram = this.#unacked.get(sequence);
      if (!datagram) continue;
      this.#unacked.delete(sequence);
      this.#requeue(datagram.packets);
      this.#cwnd = Math.max(Defaults.minCwnd, Math.floor(this.#cwnd / 2));
    }
  }

  #requeue(packets: OutPacket[]): void {
    this.stats.retransmits += packets.length;
    for (const packet of packets) {
      packet.attempts++;
      if (packet.attempts > Defaults.maxRetransmits) {
        this.close("retransmit-limit");
        return;
      }
    }
    this.#pending = [...packets, ...this.#pending];
  }

  #retransmit(now: number): void {
    const expired: OutPacket[] = [];
    for (const [sequence, datagram] of this.#unacked) {
      if (now - datagram.sentAt < this.#rto) continue;
      this.#unacked.delete(sequence);
      expired.push(...datagram.packets);
    }
    if (expired.length === 0) return;
    this.#requeue(expired);
    this.#cwnd = Math.max(Defaults.minCwnd, Math.floor(this.#cwnd / 2));
  }

  #flushAcks(now: number): void {
    const sequences = [...this.#acks];
    this.#acks.clear();
    this.#sendRaw(encodeAckDatagram(now & 0xffffffff, sequences));
    this.stats.acksSent++;
  }

  #sendAcknowledgement(sequences: number[], nak: boolean, now: number): void {
    this.#sendRaw(encodeAckDatagram(now & 0xffffffff, sequences, nak));
    this.stats.acksSent++;
  }

  #flush(now: number): void {
    while (this.#pending.length > 0 && this.#unacked.size < this.#cwnd) {
      const batch: OutPacket[] = [];
      const encoded: Uint8Array[] = [];
      let size = DatagramHeaderBytes.data;

      while (this.#pending.length > 0) {
        const packet = this.#pending[0]!;
        const frame = encodeEncapsulated(toEncapsulated(packet));

        // A lone oversized packet is a path-MTU probe, so it is allowed
        // through in its own datagram.
        if (size + frame.length > this.mtu && batch.length > 0) break;
        if (frame.length + DatagramHeaderBytes.data > Defaults.maxDatagramSize) {
          this.#pending.shift();
          continue;
        }

        this.#pending.shift();
        batch.push(packet);
        encoded.push(frame);
        size += frame.length;
      }

      if (batch.length === 0) continue;

      const sequence = this.#nextDatagramSequence();
      const datagram = encodeDataDatagram(sequence, now & 0xffffffff, encoded);

      this.#unacked.set(sequence, { sentAt: now, packets: batch });
      this.#sendRaw(datagram);
      this.stats.datagramsSent++;
      this.stats.packetsSent += batch.length;
    }
  }
}

function toEncapsulated(packet: OutPacket): EncapsulatedPacket {
  const base = {
    reliability: packet.reliability,
    sequence: packet.sequence,
    sequencingIndex: packet.sequencingIndex,
    channel: packet.channel,
    messageNumber: packet.messageNumber,
    payload: packet.payload,
  };
  return packet.split ? { ...base, split: packet.split } : base;
}
