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
import { contains, readPe } from "./pe.ts";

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
  const { path: dllPath, via } = buildWindowsClient();

  // Windows code cannot run here, so verify the artifact itself: a PE32+
  // AMD64 image that actually exports the client ABI, plus the "windows"
  // platform literal the stub returns.
  const pe = readPe(dllPath);
  if (pe.machine !== 0x8664) {
    throw new Error(`expected AMD64 image, got machine 0x${pe.machine.toString(16)}`);
  }
  if (pe.magic !== 0x20b) {
    throw new Error(`expected PE32+, got optional magic 0x${pe.magic.toString(16)}`);
  }
  for (const symbol of ["mysa_client_abi", "mysa_client_platform"]) {
    if (!pe.exports.includes(symbol)) throw new Error(`dll is missing export ${symbol}`);
  }
  if (!contains(pe.bytes, "windows")) {
    throw new Error('dll is missing the "windows" platform literal');
  }

  console.log(
    `windows-mingw client stub verified (${via}): PE32+ x86-64, exports ${pe.exports.join(", ")}`,
  );
} else {
  console.log("windows-mingw client stub SKIPPED (x86_64-w64-mingw32-gcc not installed)");
}

/** Build the Windows client through the CMake toolchain when possible. */
function buildWindowsClient(): { path: string; via: string } {
  const cmake = Bun.which("cmake");
  const ninja = Bun.which("ninja");

  if (cmake && ninja) {
    const dir = join(OUT, "windows");
    run(
      [
        cmake,
        "-S",
        join(NATIVE, "client"),
        "-B",
        dir,
        "-G",
        "Ninja",
        `-DCMAKE_TOOLCHAIN_FILE=${join(NATIVE, "toolchain/windows-mingw.cmake")}`,
        "-DCMAKE_BUILD_TYPE=Release",
      ],
      "cmake configure (windows-mingw)",
    );
    run([cmake, "--build", dir], "cmake build (windows-mingw)");
    return { path: join(dir, "mysa_client.dll"), via: "cmake toolchain" };
  }

  const out = join(OUT, "mysa_client.dll");
  compile(join(NATIVE, "client/src/client.c"), out, "x86_64-w64-mingw32-gcc");
  return { path: out, via: "direct gcc" };
}

function run(cmd: string[], what: string): void {
  const result = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(`${what} failed\n${result.stdout.toString()}${result.stderr.toString()}`);
  }
}
