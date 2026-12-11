# SA-MP netcode provenance

This document records where every SA-MP 0.3.7 / 0.3.DL packet layout in
`packages/samp-compat` comes from, so a future capture pass can be diffed
against it instead of re-deriving the protocol.

## Reference revisions

| Repository | Commit | Used for |
|---|---|---|
| `openmultiplayer/open.mp` | `2b4a69dd606dc2f93e98b0f1ffe8801cc01633f5` | `Shared/NetCode/*.hpp` RPC and sync layouts |
| `openmultiplayer/open.mp-network` | `f223fbd90e414f6c35f1d20cf916314ea5dcff6f` | `NetworkBitStream` primitives, compressed ints/floats, quats |
| `openmultiplayer/RakNet` | `b4d5d68169f235ea9ac69181ad5b57f7140dcfbb` | legacy handshake IDs, reliability framing, ACK ranges, RPC envelope |
| `openmultiplayer/open.mp-sdk` | `08cc69a32d96c0eb8fe063d26c78259e54ca853f` | `Colour`, vehicle sync structs, pool sizes |

These are reference material only. No open.mp/RakNet source is vendored into
this repository; the RakNet 4.081 oracle under `native/raknet-peer` is fetched
on demand and ignored by git.

## Transport constants

`packages/samp-compat/src/raknet-legacy.ts`

| Constant | Value |
|---|---|
| `ID_CONNECTION_REQUEST` | 11 |
| `ID_AUTH_KEY` | 12 |
| `ID_RPC` | 20 |
| `ID_OPEN_CONNECTION_REQUEST` | 24 |
| `ID_OPEN_CONNECTION_REPLY` | 25 |
| `ID_OPEN_CONNECTION_COOKIE` | 26 |
| `ID_NEW_INCOMING_CONNECTION` | 30 |
| `ID_CONNECTION_REQUEST_ACCEPTED` | 34 |
| `ID_USER_PACKET_ENUM` | 94 |

Reliability is four bits wide and offset by six, as SA-MP expects:
`UNRELIABLE=6`, `UNRELIABLE_SEQUENCED=7`, `RELIABLE=8`,
`RELIABLE_ORDERED=9`, `RELIABLE_SEQUENCED=10`.

The legacy datagram has no timestamp or datagram counter. It starts with a
`hasAcks` bit, an optional compressed ACK range list, then internal packets.
See the header comment in `raknet-legacy.ts` for the exact bit layout.

## Wire primitives

`packages/samp-compat/src/wire.ts`

- Bit order is MSB-first, matching RakNet's `BitStream`.
- Multi-byte integers are little-endian.
- Compressed integers are RakNet's byte-match scheme, **not** LEB128:
  high zero (unsigned) or `0xFF` (signed) bytes collapse to single `1` bits,
  and the final byte uses a 4-bit nibble shortcut when its high nibble matches.
- `WriteCompressed(float)` is `u16(trunc((clamp(v,-1,1)+1) * 32767.5))`.
- `WriteNormQuat` writes four sign bits then three `u16` magnitudes for x/y/z,
  omitting w (reconstructed on read).
- `writeCompressedVEC3` writes a raw magnitude float then three compressed
  floats; a zero-length vector writes only the magnitude.
- `writeCompressedPercentPair` packs two `ceil(v/7)` nibbles (0xF for >= 100)
  into one byte. `readCompressedPercentPair` reads two separate bytes. This
  asymmetry is real and direction-specific.

## Direction asymmetries

The server-to-client and client-to-server layouts are not always mirror
images. The codecs keep them separate:

| Packet | client -> server | server -> client |
|---|---|---|
| Foot sync (207) | raw quat and velocity floats, two health/armour bytes | normalised quat, compressed velocity, packed percent byte, flag-gated movement/animation |
| Vehicle sync (200) | raw quat and velocity floats, two health/armour bytes | normalised quat, compressed velocity, `u16` health, packed percent byte, flag-gated hydra/trailer |
| Aim sync (203) | no player id | packet id + `u16` player id |
| Bullet sync (206) | no player id | packet id + `u16` player id |
| Passenger sync (211) | two health/armour bytes | two health/armour bytes, plus ids |
| Stats sync (205) | two `i32` | two `i32` with no packet or player id (open.mp source) |

## RPC and packet IDs

RPC ids live in `packages/samp-compat/src/rpc.ts`; sync packet ids live in
`packages/samp-compat/src/sync.ts`. Both mirror `Shared/NetCode/core.hpp`,
`vehicle.hpp`, `class.hpp`, and `custommodels.hpp`.

Profile-specific payloads:

| RPC | 0.3.7 | 0.3.DL |
|---|---|---|
| `SetPlayerSkin` (153) | `u32` player id, `u32` skin | `u16` player id, `u32` skin, `u32` custom skin |
| `PlayerStreamIn` (32) | no custom skin | `u32` custom skin after skin |
| `PlayerRequestClassResponse` (128) | no custom model | `u32` custom model after model |
| `SetSpawnInfo` (68) | no custom model | `u32` custom model after model |

`PlayerInit` (139) carries a 212-byte vehicle-model table (`400..611`) and is
bit-packed, so its payload is not byte-aligned; the RPC envelope carries the
exact bit length rather than a padded byte count.

## Verification status

- `G11` validates the primitive golden vectors, framing vectors, RPC
  round-trips, and sync golden vectors.
- The vectors are derived from the reference algorithms, not from a captured
  SA-MP client. A later capture pass should replace or confirm the server to
  client golden vectors, especially `PlayerStatsSync` (which has no leading id
  in the open.mp source).
- The legacy transport profile is not yet wired into `@mysa/raknet`; only the
  codec layer is implemented. Real client joins still require the handshake
  state machine, cookie XOR, and SHA1 auth response.
