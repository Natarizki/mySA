/*
 * SPDX-License-Identifier: MPL-2.0
 *
 * RakNet wire-format oracle.
 *
 * This program is *not* a second implementation of the protocol: it drives the
 * vendored RakNet's own BitStream through the exact call sequence used by
 *   - ReliabilityLayer::WriteToBitStreamFromInternalPacket
 *   - DatagramHeaderFormat::Serialize
 *   - DataStructures::RangeList<T>::Serialize
 * and prints the resulting bytes. @mysa/raknet must reproduce them exactly.
 *
 * It is built and diffed by scripts/raknet-oracle.ts. The vendored source is
 * not committed, so the script skips when it is absent.
 */
#include "BitStream.h"
#include "RakNetTypes.h"

#include <cstdio>
#include <cstring>

using namespace RakNet;

static void printHex(const char *name, BitStream &bs) {
    const unsigned char *data = bs.GetData();
    printf("%s ", name);
    for (BitSize_t i = 0; i < BITS_TO_BYTES(bs.GetNumberOfBitsUsed()); i++) {
        printf("%02x", data[i]);
    }
    printf("\n");
}

static void reset(BitStream &bs) {
    bs.Reset();
}

/* ReliabilityLayer::WriteToBitStreamFromInternalPacket, reproduced verbatim. */
static void writeEncapsulated(BitStream &bs,
                              unsigned char reliability,
                              bool hasSplit,
                              unsigned short dataBitLength,
                              bool writeMessageNumber,
                              uint24_t reliableMessageNumber,
                              bool writeSequencingIndex,
                              uint24_t sequencingIndex,
                              bool writeOrdering,
                              uint24_t orderingIndex,
                              unsigned char orderingChannel,
                              uint32_t splitCount,
                              uint16_t splitId,
                              uint32_t splitIndex,
                              const unsigned char *payload,
                              unsigned int payloadBytes) {
    unsigned char tempChar;

    bs.AlignWriteToByteBoundary();
    tempChar = reliability;
    bs.WriteBits((const unsigned char *)&tempChar, 3, true);
    bs.Write(hasSplit);
    bs.AlignWriteToByteBoundary();

    unsigned short s = dataBitLength;
    bs.WriteAlignedVar16((const char *)&s);

    if (writeMessageNumber) bs.Write(reliableMessageNumber);
    bs.AlignWriteToByteBoundary();

    if (writeSequencingIndex) bs.Write(sequencingIndex);
    if (writeOrdering) {
        bs.Write(orderingIndex);
        tempChar = orderingChannel;
        bs.WriteAlignedVar8((const char *)&tempChar);
    }

    if (hasSplit) {
        bs.WriteAlignedVar32((const char *)&splitCount);
        bs.WriteAlignedVar16((const char *)&splitId);
        bs.WriteAlignedVar32((const char *)&splitIndex);
    }

    bs.WriteAlignedBytes(payload, payloadBytes);
}

/* DatagramHeaderFormat::Serialize, data branch (INCLUDE_TIMESTAMP==1). */
static void writeDataHeader(BitStream &bs, uint32_t sourceSystemTime, uint24_t datagramNumber,
                            bool isPacketPair, bool isContinuousSend, bool needsBAndAs) {
    bs.Write(true);
    bs.Write(false);
    bs.Write(false);
    bs.Write(isPacketPair);
    bs.Write(isContinuousSend);
    bs.Write(needsBAndAs);
    bs.AlignWriteToByteBoundary();
    bs.Write(sourceSystemTime);
    bs.Write(datagramNumber);
}

/* DatagramHeaderFormat::Serialize, ACK branch. */
static void writeAckHeader(BitStream &bs, uint32_t sourceSystemTime, bool hasBAndAS, float AS) {
    bs.Write(true);
    bs.Write(true);
    bs.Write(hasBAndAS);
    bs.AlignWriteToByteBoundary();
    bs.Write(sourceSystemTime);
    if (hasBAndAS) bs.Write(AS);
}

/* DatagramHeaderFormat::Serialize, NAK branch. */
static void writeNakHeader(BitStream &bs) {
    bs.Write(true);
    bs.Write(false);
    bs.Write(true);
}

struct Range {
    uint24_t min;
    uint24_t max;
};

/* DataStructures::RangeList<DatagramSequenceNumberType>::Serialize. */
static void writeRangeList(BitStream &bs, const Range *ranges, unsigned count) {
    BitStream tempBS;
    for (unsigned i = 0; i < count; i++) {
        unsigned char minEqualsMax = (ranges[i].min == ranges[i].max) ? 1 : 0;
        tempBS.Write(minEqualsMax);
        tempBS.Write(ranges[i].min);
        if (!(ranges[i].min == ranges[i].max)) tempBS.Write(ranges[i].max);
    }
    bs.AlignWriteToByteBoundary();
    unsigned short countWritten = (unsigned short)count;
    bs.Write(countWritten);
    bs.Write(&tempBS, tempBS.GetNumberOfBitsUsed());
}

int main() {
    BitStream bs;

    /* --- datagram headers --- */
    writeDataHeader(bs, 0xdeadbeef, uint24_t(0x010203), false, false, false);
    printHex("data_header_plain", bs);

    reset(bs);
    writeDataHeader(bs, 0x00000001, uint24_t(0x000001), true, true, true);
    printHex("data_header_flags", bs);

    reset(bs);
    writeAckHeader(bs, 0x01020304, false, 0.0f);
    printHex("ack_header", bs);

    reset(bs);
    writeNakHeader(bs);
    printHex("nak_header", bs);

    /* --- ACK/NAK range lists --- */
    {
        Range ranges[2] = {{uint24_t(5), uint24_t(5)}, {uint24_t(9), uint24_t(9)}};
        reset(bs);
        writeRangeList(bs, ranges, 2);
        printHex("range_singles", bs);
    }
    {
        Range ranges[1] = {{uint24_t(1), uint24_t(3)}};
        reset(bs);
        writeRangeList(bs, ranges, 1);
        printHex("range_multi", bs);
    }
    {
        Range ranges[2] = {{uint24_t(0x10), uint24_t(0x12)}, {uint24_t(0x20), uint24_t(0x20)}};
        reset(bs);
        writeRangeList(bs, ranges, 2);
        printHex("range_mixed", bs);
    }

    /* --- encapsulated packets --- */
    {
        unsigned char payload[] = {0xaa, 0xbb};
        reset(bs);
        writeEncapsulated(bs, 0, false, 16, false, uint24_t(0), false, uint24_t(0), false,
                          uint24_t(0), 0, 0, 0, 0, payload, sizeof(payload));
        printHex("encap_unreliable", bs);
    }
    {
        unsigned char payload[] = {0x01, 0x02, 0x03};
        reset(bs);
        writeEncapsulated(bs, 2, false, 24, true, uint24_t(0x0a0b0c), false, uint24_t(0), false,
                          uint24_t(0), 0, 0, 0, 0, payload, sizeof(payload));
        printHex("encap_reliable", bs);
    }
    {
        unsigned char payload[] = {0x86, 0x01, 0x02, 0x03};
        reset(bs);
        writeEncapsulated(bs, 3, false, 32, true, uint24_t(7), false, uint24_t(0), true,
                          uint24_t(0x020304), 5, 0, 0, 0, payload, sizeof(payload));
        printHex("encap_ordered", bs);
    }
    {
        unsigned char payload[] = {0x09};
        reset(bs);
        writeEncapsulated(bs, 4, false, 8, true, uint24_t(1), true, uint24_t(0x000102), true,
                          uint24_t(3), 0, 0, 0, 0, payload, sizeof(payload));
        printHex("encap_sequenced", bs);
    }
    {
        unsigned char payload[] = {0x07, 0x08};
        reset(bs);
        writeEncapsulated(bs, 3, true, 16, true, uint24_t(0), false, uint24_t(0), true,
                          uint24_t(0), 0, 2, 0x1234, 1, payload, sizeof(payload));
        printHex("encap_split", bs);
    }
    {
        /* RELIABLE_ORDERED with the user-packet id, the common case. */
        unsigned char payload[] = {0x86, 0xde, 0xad};
        reset(bs);
        writeEncapsulated(bs, 3, false, 24, true, uint24_t(0x000001), false, uint24_t(0), true,
                          uint24_t(0x000000), 0, 0, 0, 0, payload, sizeof(payload));
        printHex("encap_user_ordered", bs);
    }

    return 0;
}
