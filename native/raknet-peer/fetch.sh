#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
#
# Fetch the RakNet source used as the wire-format oracle.
#
# The vendored tree is ~140 MB of upstream BSD-3-Clause code. It is NOT
# committed; this script reproduces it at the exact revision the recorded
# vectors were captured from. See NOTICE for attribution.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="$HERE/vendor/raknet"

REPO="https://github.com/facebookarchive/RakNet.git"
COMMIT="1a169895a900c9fc4841c556e16514182b75faf8" # 4.081, 2015-02-27

if [ -e "$DEST/Source/BitStream.cpp" ]; then
  echo "raknet oracle already present at $DEST"
  exit 0
fi

if ! command -v git >/dev/null 2>&1; then
  echo "error: git is required to fetch the RakNet oracle" >&2
  exit 1
fi

mkdir -p "$HERE/vendor"
tmp="$(mktemp -d "$HERE/vendor/.raknet-XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

echo "fetching RakNet $COMMIT …"
git clone --quiet --no-checkout "$REPO" "$tmp/raknet"
git -C "$tmp/raknet" checkout --quiet "$COMMIT"
rm -rf "$tmp/raknet/.git"
mv "$tmp/raknet" "$DEST"

echo "raknet oracle ready at $DEST"
echo "verify it with: bun run scripts/raknet-oracle.ts"
