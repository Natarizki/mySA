/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Deterministic in-memory network for transport tests: loss, duplication,
 * jitter and a path-MTU clamp, driven by a virtual clock.
 */
import type { Link, MessageHandler } from "../src/link.ts";

interface Queued {
  at: number;
  from: string;
  to: string;
  bytes: Uint8Array;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class SimBackplane {
  time = 0;
  loss = 0;
  duplicate = 0;
  latency = 20;
  jitter = 5;
  maxBytes = Number.POSITIVE_INFINITY;

  readonly #queue: Queued[] = [];
  readonly #handlers = new Map<string, MessageHandler>();
  readonly #rand: () => number;

  constructor(seed = 1) {
    this.#rand = mulberry32(seed);
  }

  link(id: string): Link {
    return new SimLink(this, id);
  }

  register(id: string, handler: MessageHandler): void {
    this.#handlers.set(id, handler);
  }

  send(from: string, to: string, bytes: Uint8Array): void {
    if (bytes.length > this.maxBytes) return;
    if (this.#rand() < this.loss) return;

    const delay = this.latency + Math.floor(this.#rand() * this.jitter);
    this.#push({ at: this.time + delay, from, to, bytes });

    if (this.#rand() < this.duplicate) {
      this.#push({ at: this.time + delay + Math.floor(this.#rand() * 15), from, to, bytes });
    }
  }

  #push(message: Queued): void {
    this.#queue.push(message);
  }

  advance(ms: number, hosts: ReadonlyArray<{ tick(now?: number): void }>, step = 5): void {
    const target = this.time + ms;
    while (this.time < target) {
      this.time = Math.min(target, this.time + step);
      this.#deliverDue();
      for (const host of hosts) host.tick(this.time);
    }
  }

  #deliverDue(): void {
    if (this.#queue.length === 0) return;
    const due: Queued[] = [];
    const later: Queued[] = [];
    for (const message of this.#queue) {
      if (message.at <= this.time) due.push(message);
      else later.push(message);
    }
    if (due.length === 0) return;

    this.#queue.length = 0;
    this.#queue.push(...later);
    due.sort((a, b) => a.at - b.at);

    for (const message of due) {
      this.#handlers.get(message.to)?.(message.from, message.bytes);
    }
  }
}

class SimLink implements Link {
  readonly local: string;
  readonly #backplane: SimBackplane;

  constructor(backplane: SimBackplane, id: string) {
    this.#backplane = backplane;
    this.local = id;
  }

  now(): number {
    return this.#backplane.time;
  }

  send(to: string, bytes: Uint8Array): void {
    this.#backplane.send(this.local, to, bytes);
  }

  onMessage(handler: MessageHandler): void {
    this.#backplane.register(this.local, handler);
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
