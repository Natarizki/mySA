# mySA!

A multiplayer framework for Grand Theft Auto: San Andreas, built from scratch —
RakNet transport, a TypeScript authoritative server, SA-MP 0.3.7 / 0.3.DL
compatibility, native clients for Windows / Android / Linux, CEF-based UI, and
a plugin system with a C ABI plus AMX/Pawn support.

> Independent project. Not affiliated with, endorsed by, or containing assets
> from Rockstar Games or Take-Two Interactive. "Grand Theft Auto" and "San
> Andreas" are trademarks of their respective owners.

## Status

| Phase | Scope | State |
|---|---|---|
| 0 | Repo, RakNet transport, query/RCON, oracle, toolchains | in progress |
| 1 | Server core: sessions, 30 Hz tick, streaming, deltas | planned |
| 2 | SA-MP compat (L0 listing → L1 join → L2 sync) | planned |
| 3 | Scripting: natives, callbacks, gamemodes | planned |
| 4 | CEF resources + UI bridge + browser preview | planned |
| 5 | Plugin SDK: C ABI, AMX/Pawn | planned |
| 6 | Client: Win32 ASI, Android, Linux | planned |

Gate results for Phase 0 are tracked in `bun run gate`.

## Layout

```
packages/protocol     bitstream, varints, packet ids, schemas
packages/raknet       RakNet transport (handshake, reliability, splits, MTU)
packages/samp-compat  SA-MP 0.3.7 / 0.3.DL codecs, query, RCON
packages/server       UDP host, sessions, tick loop, entities, streaming
packages/amx          Pawn/AMX loader (header parse, opcodes)
packages/plugin-sdk   TypeScript plugin host
packages/persistence  SQLite accounts, bans, vehicles
native/raknet-peer    C++ RakNet oracle and UDP capture proxy
native/plugin-sdk     versioned C ABI and host loader
native/client         client stubs per target
native/toolchain      CMake toolchains: android-aarch64, linux-x86_64, windows-mingw
tools/                load bots, compat matrix reporter
```

## Commands

```sh
bun install
bun run gate        # license hygiene + typecheck + fuzz gate
bun test            # fast test run (FUZZ_ITERS=200k by default)
FUZZ_ITERS=1000000 bun test packages/protocol
```

Requires Bun ≥ 1.4. The native side needs clang, cmake and ninja.

## License

MPL-2.0. Every source file carries an SPDX header; `bun run gate` fails if one
is missing.

MPL is file-level copyleft: changes to files in this repository must be
published under MPL-2.0. **Your gamemodes, CEF resources and plugins are
separate works** and may be licensed however you like.

`native/plugin-sdk/include/mysa/plugin.h` is intended to be consumed by your
plugin as part of a Larger Work (MPL-2.0 §3.2), so compiling against it does
not by itself place your plugin under MPL-2.0. Consult `LICENSE` for the exact
terms; this README is not legal advice.
