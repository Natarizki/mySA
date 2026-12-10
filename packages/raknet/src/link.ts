/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Transport-independent datagram link, plus a UDP implementation.
 */
import { createSocket, type Socket } from "node:dgram";
import { formatAddress, parseAddress, type Address } from "./handshake.ts";

export type MessageHandler = (from: string, bytes: Uint8Array) => void;

export interface Link {
  /** Local "ip:port", known after binding. */
  readonly local: string;
  /** Monotonic milliseconds for timeouts and RTT. */
  now(): number;
  send(to: string, bytes: Uint8Array): void;
  onMessage(handler: MessageHandler): void;
  close(): Promise<void>;
}

export class UdpLink implements Link {
  #socket: Socket;
  #handler: MessageHandler | undefined;
  readonly local: string;

  private constructor(socket: Socket, local: string) {
    this.#socket = socket;
    this.local = local;

    socket.on("message", (msg, rinfo) => {
      this.#handler?.(formatAddress({ ip: rinfo.address, port: rinfo.port }), new Uint8Array(msg));
    });
  }

  static bind(port = 0, address: Address = { ip: "0.0.0.0", port: 0 }): Promise<UdpLink> {
    return new Promise((resolve, reject) => {
      const socket = createSocket({ type: "udp4", reuseAddr: true });
      socket.once("error", reject);
      socket.bind(port, address.ip === "0.0.0.0" ? undefined : address.ip, () => {
        socket.off("error", reject);
        const bound = socket.address() as { address: string; port: number };
        resolve(new UdpLink(socket, formatAddress({ ip: bound.address, port: bound.port })));
      });
    });
  }

  now(): number {
    return Date.now();
  }

  onMessage(handler: MessageHandler): void {
    this.#handler = handler;
  }

  send(to: string, bytes: Uint8Array): void {
    const address = parseAddress(to);
    this.#socket.send(bytes, address.port, address.ip);
  }

  close(): Promise<void> {
    return new Promise((resolve) => this.#socket.close(() => resolve()));
  }
}
