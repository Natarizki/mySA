/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * G9: build the native plugin host and sample with clang, then load them
 * through bun:ffi and exercise the versioned C ABI end to end.
 */
import { CString, dlopen, FFIType, suffix } from "bun:ffi";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const NATIVE = fileURLToPath(new URL(".", import.meta.url));
const OUT = join(NATIVE, "build");
mkdirSync(OUT, { recursive: true });

function compile(source: string, output: string, compiler = "clang"): void {
  const result = Bun.spawnSync(
    [
      compiler,
      "-O2",
      "-fPIC",
      "-shared",
      "-Wall",
      "-Wextra",
      "-I",
      join(NATIVE, "plugin-sdk/include"),
      "-o",
      output,
      source,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );

  if (result.exitCode !== 0) {
    throw new Error(`compile failed: ${source}\n${result.stderr.toString()}`);
  }
}

const hostPath = join(OUT, `libmysa_host.${suffix}`);
const samplePath = join(OUT, `libmysa_sample.${suffix}`);
const clientPath = join(OUT, `libmysa_client.${suffix}`);

compile(join(NATIVE, "plugin-sdk/src/host.c"), hostPath);
compile(join(NATIVE, "plugin-sdk/src/sample.c"), samplePath);
compile(join(NATIVE, "client/src/client.c"), clientPath);
console.log(`built host, sample and client stub (.${suffix})`);

const host = dlopen(hostPath, {
  mysa_host_load: { args: [FFIType.cstring], returns: FFIType.ptr },
  mysa_host_plugin_count: { args: [], returns: FFIType.i32 },
  mysa_host_set_player_count: { args: [FFIType.u32], returns: FFIType.void },
  mysa_host_tick: { args: [FFIType.u64], returns: FFIType.void },
  mysa_host_unload_all: { args: [], returns: FFIType.void },
});

const error = host.symbols.mysa_host_load(samplePath);
if (error) throw new Error(`load failed: ${new CString(error).toString()}`);
if (host.symbols.mysa_host_plugin_count() !== 1) {
  throw new Error(`expected 1 plugin, got ${host.symbols.mysa_host_plugin_count()}`);
}

host.symbols.mysa_host_set_player_count(42);
host.symbols.mysa_host_tick(BigInt(Date.now()));

const sample = dlopen(samplePath, {
  mysa_sample_add: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  mysa_sample_ticks: { args: [], returns: FFIType.u64 },
});

if (sample.symbols.mysa_sample_add(2, 5) !== 7) throw new Error("sample add failed");
if (sample.symbols.mysa_sample_ticks() !== 1n) throw new Error("sample tick was not dispatched");

host.symbols.mysa_host_unload_all();
if (host.symbols.mysa_host_plugin_count() !== 0) throw new Error("plugins not unloaded");

console.log("C ABI: load, tick, unload verified through bun:ffi");

const mingw = Bun.which("x86_64-w64-mingw32-gcc");
if (mingw) {
  compile(join(NATIVE, "client/src/client.c"), join(OUT, "mysa_client.dll"), mingw);
  console.log("windows-mingw client stub compiled");
} else {
  console.log("windows-mingw client stub SKIPPED (mingw-w64 not installed)");
}
