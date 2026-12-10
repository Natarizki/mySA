/*
 * SPDX-License-Identifier: MPL-2.0
 *
 * Minimal link stubs for the oracle.
 *
 * BitStream.cpp pulls in a couple of RakNetTypes/RakString symbols that the
 * oracle never executes. Linking the whole library (sockets, threads, Huffman
 * tables) would add nothing to a byte-layout check, so we satisfy the linker
 * here and keep the oracle small.
 */
#include "BitStream.h"
#include "RakNetTypes.h"
#include "RakString.h"

#include <cstring>

namespace RakNet {

SystemAddress::SystemAddress() {
    address.addr4.sin_family = AF_INET;
    memset(&address, 0, sizeof(address));
    address.addr4.sin_family = AF_INET;
    systemIndex = (SystemIndex)-1;
    debugPort = 0;
}

bool RakString::Deserialize(char *str, BitStream *bs) {
    (void)str;
    (void)bs;
    return false;
}

} // namespace RakNet
