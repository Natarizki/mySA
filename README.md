# mySA!

A multiplayer framework for Grand Theft Auto: San Andreas, built from scratch —
RakNet transport, a TypeScript authoritative server, SA-MP 0.3.7 / 0.3.DL
compatibility, native clients for Windows / Android / Linux, CEF-based UI, and
a plugin system with a C ABI plus AMX/Pawn support.

> Independent project. Not affiliated with, endorsed by, or containing assets
> from Rockstar Games or Take-Two Interactive. "Grand Theft Auto" and "San
> Andreas" are trademarks of their respective owners.

## Quick start

```sh
bun install
bun run dev -- --port 7777 --rcon secret
```

The server answers legacy SA-MP queries on the same UDP port, so it can be
listed in a server browser. `bun run gate` runs the whole Phase 0 gate.

## Status

| Phase | Scope | State |
|---|---|---|
| 0 | Repo, RakNet transport, query/RCON, AMX, C ABI | **verified** |
| 1 | Server core: sessions, streaming, deltas | **core verified** |
| 2 | SA-MP compat: handshake + RPC/sync codecs | **codecs verified, transport pending** |
| 3 | Scripting: natives, callbacks, gamemodes | planned |
| 4 | CEF resources + UI bridge + browser preview | planned |
| 5 | Plugin SDK: TS host, AMX/Pawn VM | C ABI done |
| 6 | Client: Win32 ASI, Android, Linux | spec + stub |

### Phase 0 gate (measured on Termux, aarch64)

| Gate | Result |
|---|---|
| G1 bitstream | 1,000,000 round-trips, 0 failures, ~6 s |
| G2 RakNet wire | 13 vectors byte-identical to RakNet 4.081's own BitStream |
| G3 reliability | 200 ordered messages under 5% loss + 2% dup, exact order |
| G4 fragmentation | 200 KB payload reassembled byte-identically |
| G5 MTU | ladder falls back to 1200 on a clamped path |
| G6 query/RCON | byte-exact 0.3.7/DL info, players, rules, ping, RCON |
| G7 server | real UDP round trip against `@mysa/server` |
| G8 world | entity versions, spatial grid, hysteresis, delta masks, byte budget |
| G8 session | native client joins over UDP: Hello → Welcome → spawn, update, removal |
| G9 AMX | header parsed, sections sliced, malformed images rejected |
| G9 C ABI | host + sample built with clang, loaded via `bun:ffi`, tick dispatched |
| G9 Windows | client DLL via the `windows-mingw` CMake toolchain, PE32+ x86-64 exports verified |
| G10 license | SPDX on every source file |
| G11 netcode | legacy framing, wire primitives, RPC/sync golden vectors |

Phase 0 is complete. The G2 oracle is fetched on demand by
`native/raknet-peer/fetch.sh` and never committed; `bun run gate` diffs live
against it when present and falls back to the recorded vectors otherwise.

## Toolchain

Required: Bun and a C/C++ compiler (`clang`). Optional, used by the gate when
present:

| Tool | Gate step |
|---|---|
| `cmake` + `ninja` + `x86_64-w64-mingw32-gcc` (Termux: `llvm-mingw-w64`) | Windows cross-build, PE export check |
| `clang++` | live RakNet wire oracle |

A missing optional tool skips its check instead of failing the gate.

## Layout

```
packages/protocol     bitstream, varints, packet schemas, native protocol
packages/world        entities, spatial grid, interest management, deltas
packages/raknet       RakNet transport: handshake, reliability, splits, MTU
packages/samp-compat  SA-MP 0.3.7 / 0.3.DL profiles, query, RCON
packages/server       UDP host, query/RCON, tick loop, player registry
packages/amx          Pawn/AMX image header + section parser
packages/plugin-sdk   TypeScript plugin host (scaffold)
packages/persistence  SQLite accounts, bans, vehicles (scaffold)
native/plugin-sdk     versioned C ABI, dlopen host, sample plugin
native/raknet-peer    RakNet 4.081 wire oracle (source fetched, not committed)
native/client         client module stub for the compile matrix
native/toolchain      CMake toolchains: android-aarch64, linux, windows-mingw
apps/server           runnable server with CLI flags
scripts               gate + license enforcement
```

## Design notes

- **One wire.** RakNet carries both legacy SA-MP clients and our own client;
  no dual stack, no second handshake to debug.
- **Sim first.** Reliability, ordering and fragmentation are proved against a
  deterministic in-memory network with loss, duplication, jitter and a path-MTU
  clamp, before touching a socket.
- **Streaming with hysteresis.** Entities enter a viewer's interest set in a
  3×3 cell ring and leave only at 5×5, so a player pacing a cell boundary does
  not see objects pop in and out. Each client owns a per-field generation
  baseline; the server sends only fields that changed, under a byte budget, and
  deferred entities keep their baseline for the next tick.
- **Quantized wire.** Native positions are 1/8 m, velocities 1/100 m/s and
  angles 1/65536 turn, so a position-only update is 11 bytes and a full spawn
  around 31.
- **Bit order.** RakNet packs bits most-significant-first inside each byte, and
  its aligned/`uint24_t`/generic integer writes mix endianness. `BitWriter` /
  `BitReader` reproduce that exactly — verified byte for byte against RakNet
  4.081's own `BitStream` — so SA-MP's bit-packed RPCs can be layered on
  without a second codec.

## License

MPL-2.0. Every source file carries an SPDX header; `bun run gate` fails if one
is missing.

MPL is file-level copyleft: changes to files in this repository must be
published under MPL-2.0. **Your gamemodes, CEF resources and plugins are
separate works** and may be licensed however you like.

`native/plugin-sdk/include/mysa/plugin.h` is intended to be consumed as part of
a Larger Work (MPL-2.0 §3.2), so compiling against it does not by itself place
your plugin under MPL-2.0. Consult `LICENSE` for the exact terms; this README is
not legal advice.
