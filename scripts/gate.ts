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
