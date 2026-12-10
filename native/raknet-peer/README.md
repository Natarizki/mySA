# RakNet peer — wire-format oracle

`oracle.cpp` is not a second implementation of the transport. It drives the
**vendored RakNet's own `BitStream`** through the exact call sequences used by:

- `ReliabilityLayer::WriteToBitStreamFromInternalPacket` (encapsulated packets)
- `DatagramHeaderFormat::Serialize` (data / ACK / NAK headers)
- `DataStructures::RangeList<DatagramSequenceNumberType>::Serialize` (ACK bodies)

and prints the resulting bytes. `@mysa/raknet` must reproduce them exactly.

## Setup

```sh
./fetch.sh                 # clones RakNet 4.081 at the pinned commit
bun run scripts/raknet-oracle.ts
```

The oracle builds with any C++11 compiler (`clang++`, `g++`). If the vendor
tree or a compiler is missing, the script skips and the gate still passes: the
recorded vectors in `packages/raknet/test/wire.test.ts` keep guarding the
format on every `bun test` run.

## What the oracle settled

- Sub-byte fields are written **MSB-first** (`Write1` sets `0x80 >> n`).
- `WriteAlignedVar16/32` (payload bit length, split fields) swap to
  **big-endian** on a little-endian host.
- `Write(uint24_t)` (message/ordering/sequencing numbers, datagram number)
  writes native **little-endian** bytes.
- Generic `Write(uint32_t)` (datagram timestamp) is **big-endian**.
- ACK range-list count is `Write(uint16_t)` → **big-endian**; range bounds are
  `uint24_t` → **little-endian**.

## Licensing

RakNet is BSD-3-Clause, © 2014 Facebook, Inc. The vendor tree is fetched, not
committed. See the repository `NOTICE`.
