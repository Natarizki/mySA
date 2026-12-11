/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Phase 0 gate runner. Each step must exit 0 for the gate to pass.
 */
type Step = { name: string; cmd: string[]; env?: Record<string, string> };

const steps: Step[] = [
  { name: "G10 license hygiene", cmd: ["bun", "run", "scripts/license-check.ts"] },
  { name: "typecheck", cmd: ["bun", "x", "tsc", "-p", "tsconfig.json", "--noEmit"] },
  {
    name: "G1 bitstream fuzz (1e6)",
    cmd: ["bun", "test", "packages/protocol"],
    env: { FUZZ_ITERS: "1000000" },
  },
  { name: "G3/G4/G5 transport", cmd: ["bun", "test", "packages/raknet"] },
  { name: "G2 RakNet wire oracle", cmd: ["bun", "run", "scripts/raknet-oracle.ts"] },
  { name: "G8 world/streaming", cmd: ["bun", "test", "packages/world"] },
  { name: "G6 query/RCON", cmd: ["bun", "test", "packages/samp-compat/test/query.test.ts"] },
  {
    name: "G11 SA-MP netcode vectors",
    cmd: [
      "bun",
      "test",
      "packages/samp-compat/test/wire.test.ts",
      "packages/samp-compat/test/raknet-legacy.test.ts",
      "packages/samp-compat/test/rpc.test.ts",
      "packages/samp-compat/test/sync.test.ts",
    ],
  },
  { name: "G7 server over UDP", cmd: ["bun", "test", "packages/server"] },
  { name: "G9 AMX header", cmd: ["bun", "test", "packages/amx"] },
  { name: "G9 native C ABI", cmd: ["bun", "run", "native/build.ts"] },
];

let failed = 0;

for (const step of steps) {
  process.stdout.write(`\n=== ${step.name} ===\n`);
  const proc = Bun.spawn(step.cmd, {
    cwd: new URL("..", import.meta.url).pathname,
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, ...step.env },
  });
  const code = await proc.exited;
  if (code !== 0) {
    console.error(`\n✗ ${step.name} failed (exit ${code})`);
    failed = code;
    break;
  }
  console.log(`✓ ${step.name}`);
}

process.exit(failed);
