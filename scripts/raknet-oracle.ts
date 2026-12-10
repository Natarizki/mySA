/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * G2 live oracle: compile the vendored RakNet, run its BitStream through the
 * same call sequence the reliability layer uses, and diff the bytes against
 * @mysa/raknet.
 *
 * The vendored source is ~140 MB of upstream code and is deliberately not
 * committed. When it (or a C++ compiler) is missing this step skips and exits
 * 0 — the recorded vectors in packages/raknet/test/wire.test.ts still guard the
 * format on every test run.
 */
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { BitWriter } from "@mysa/protocol";
import { Reliability } from "../packages/raknet/src/constants.ts";
import {
  writeAckHeader,
  writeDataHeader,
  writeNakHeader,
  writeRangeList,
} from "../packages/raknet/src/datagram.ts";
import { encodeEncapsulated } from "../packages/raknet/src/encapsulated.ts";

const root = new URL("..", import.meta.url).pathname;
const peerDir = `${root}native/raknet-peer`;
const vendor = `${peerDir}/vendor/raknet`;
const buildDir = `${peerDir}/build`;
const binary = `${buildDir}/oracle`;

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function skip(reason: string): never {
  console.log(`raknet oracle SKIPPED: ${reason}`);
  process.exit(0);
}

async function which(cmd: string): Promise<string | null> {
  try {
    const found = Bun.which(cmd);
    return found ?? null;
  } catch {
    return null;
  }
}

/** Build the C++ oracle from the vendored sources. */
async function build(): Promise<boolean> {
  if (!existsSync(`${vendor}/Source/BitStream.cpp`)) {
    skip(`vendor source missing at ${vendor}`);
  }

  const cxx =
    (await which("clang++")) ??
    (await which("g++")) ??
    (await which("c++"));
  if (!cxx) skip("no C++ compiler (clang++/g++/c++) found");

  if (existsSync(binary) && !process.env.MYSA_ORACLE_REBUILD) {
    const src = Bun.file(`${peerDir}/oracle.cpp`);
    const bin = Bun.file(binary);
    if ((await bin.stat()).mtimeMs >= (await src.stat()).mtimeMs) return true;
  }

  await mkdir(buildDir, { recursive: true });
  const args = [
    "-std=c++11",
    "-O1",
    "-DNDEBUG",
    `-I${vendor}/Source`,
    `${peerDir}/oracle.cpp`,
    `${peerDir}/stubs.cpp`,
    `${vendor}/Source/BitStream.cpp`,
    `${vendor}/Source/RakMemoryOverride.cpp`,
    "-o",
    binary,
  ];
  console.log(`compiling oracle with ${cxx} …`);
  const proc = Bun.spawn([cxx, ...args], { stdout: "inherit", stderr: "inherit" });
  const code = await proc.exited;
  if (code !== 0) throw new Error(`oracle compile failed (exit ${code})`);
  return true;
}

interface Vector {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** Every vector the C++ oracle prints, reproduced by our encoders. */
function expectedVectors(): Vector[] {
  const vectors: Vector[] = [];

  const push = (name: string, w: BitWriter) => vectors.push({ name, bytes: w.toBytes() });

  const header = new BitWriter();
  writeDataHeader(header, 0x010203, 0xdeadbeef);
  push("data_header_plain", header);

  const flags = new BitWriter();
  writeDataHeader(flags, 0x000001, 0x00000001, {
    packetPair: true,
    continuousSend: true,
    needsBandAS: true,
  });
  push("data_header_flags", flags);

  const ack = new BitWriter();
  writeAckHeader(ack, 0x01020304);
  push("ack_header", ack);

  const nak = new BitWriter();
  writeNakHeader(nak);
  push("nak_header", nak);

  const singles = new BitWriter();
  writeRangeList(singles, [
    { min: 5, max: 5 },
    { min: 9, max: 9 },
  ]);
  push("range_singles", singles);

  const multi = new BitWriter();
  writeRangeList(multi, [{ min: 1, max: 3 }]);
  push("range_multi", multi);

  const mixed = new BitWriter();
  writeRangeList(mixed, [
    { min: 0x10, max: 0x12 },
    { min: 0x20, max: 0x20 },
  ]);
  push("range_mixed", mixed);

  const enc = (name: string, packet: Parameters<typeof encodeEncapsulated>[0]) =>
    vectors.push({ name, bytes: encodeEncapsulated(packet) });

  enc("encap_unreliable", {
    reliability: Reliability.Unreliable,
    sequence: 0,
    channel: 0,
    messageNumber: 0,
    payload: Uint8Array.from([0xaa, 0xbb]),
  });

  enc("encap_reliable", {
    reliability: Reliability.Reliable,
    sequence: 0,
    channel: 0,
    messageNumber: 0x0a0b0c,
    payload: Uint8Array.from([0x01, 0x02, 0x03]),
  });

  enc("encap_ordered", {
    reliability: Reliability.ReliableOrdered,
    sequence: 0x020304,
    channel: 5,
    messageNumber: 7,
    payload: Uint8Array.from([0x86, 0x01, 0x02, 0x03]),
  });

  enc("encap_sequenced", {
    reliability: Reliability.ReliableSequenced,
    sequence: 3,
    sequencingIndex: 0x000102,
    channel: 0,
    messageNumber: 1,
    payload: Uint8Array.from([0x09]),
  });

  enc("encap_split", {
    reliability: Reliability.ReliableOrdered,
    sequence: 0,
    channel: 0,
    messageNumber: 0,
    split: { count: 2, id: 0x1234, index: 1 },
    payload: Uint8Array.from([0x07, 0x08]),
  });

  enc("encap_user_ordered", {
    reliability: Reliability.ReliableOrdered,
    sequence: 0,
    channel: 0,
    messageNumber: 1,
    payload: Uint8Array.from([0x86, 0xde, 0xad]),
  });

  return vectors;
}

/** Run the C++ oracle and parse its `name hex` lines. */
async function runOracle(): Promise<Map<string, string>> {
  const proc = Bun.spawn([binary], { stdout: "pipe", stderr: "inherit" });
  const text = await new Response(proc.stdout).text();
  const code = await proc.exited;
  if (code !== 0) throw new Error(`oracle exited ${code}`);

  const out = new Map<string, string>();
  for (const line of text.trim().split("\n")) {
    const [name, value] = line.trim().split(/\s+/);
    if (name && value) out.set(name, value.toLowerCase());
  }
  return out;
}

async function main(): Promise<void> {
  await build();
  const oracle = await runOracle();
  const expected = expectedVectors();

  let failures = 0;
  console.log("\n  vector                     c++ oracle        typescript        result");
  console.log("  -------------------------------------------------------------------------");

  for (const { name, bytes } of expected) {
    const want = oracle.get(name);
    const got = hex(bytes);

    if (want === undefined) {
      console.log(`  ${name.padEnd(26)} (missing in oracle output)`);
      failures++;
      continue;
    }

    const ok = want === got;
    console.log(
      `  ${name.padEnd(26)} ${want.padEnd(17)} ${got.padEnd(17)} ${ok ? "ok" : "MISMATCH"}`,
    );
    if (!ok) failures++;
  }

  const extra = [...oracle.keys()].filter((k) => !expected.some((v) => v.name === k));
  for (const name of extra) {
    console.log(`  ${name.padEnd(26)} only in oracle: ${oracle.get(name)}`);
    failures++;
  }

  if (failures > 0) {
    console.error(`\n✗ ${failures} wire vector(s) diverged from RakNet`);
    process.exit(1);
  }

  console.log(`\n✓ ${expected.length} wire vectors match the RakNet oracle byte for byte`);
}

await main();
