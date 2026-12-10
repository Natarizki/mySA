/**
 * SPDX-License-Identifier: MPL-2.0
 */
import { describe, expect, test } from "bun:test";
import { AMX_HEADER_SIZE, AMX_MAGIC, amxSections, parseAmxHeader } from "../src/header.ts";

function buildImage(size = 128): Uint8Array {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, size, true);
  view.setUint16(4, AMX_MAGIC, true);
  view.setUint8(6, 8); // file version
  view.setUint8(7, 8); // amx version
  view.setInt16(8, 0, true); // flags
  view.setInt16(10, 16, true); // defsize
  view.setInt32(12, AMX_HEADER_SIZE, true); // cod
  view.setInt32(16, 64, true); // dat
  view.setInt32(20, 72, true); // hea
  view.setInt32(24, 120, true); // stp
  view.setInt32(28, 0, true); // cip
  view.setInt32(52, 120, true); // nametable
  return bytes;
}

describe("amx header", () => {
  test("parses a well-formed image and slices sections", () => {
    const bytes = buildImage();
    const header = parseAmxHeader(bytes);
    expect(header.magic).toBe(AMX_MAGIC);
    expect(header.size).toBe(bytes.length);

    const sections = amxSections(bytes);
    expect(sections.code.length).toBe(64 - AMX_HEADER_SIZE);
    expect(sections.data.length).toBe(72 - 64);
    expect(sections.names.length).toBe(128 - 120);
  });

  test("rejects bad magic, versions and lengths", () => {
    const badMagic = buildImage();
    new DataView(badMagic.buffer).setUint16(4, 0x1234, true);
    expect(() => parseAmxHeader(badMagic)).toThrow(/bad magic/);

    const badVersion = buildImage();
    badVersion[7] = 9;
    expect(() => parseAmxHeader(badVersion)).toThrow(/unsupported amx version/);

    const truncated = buildImage().subarray(0, 40);
    expect(() => parseAmxHeader(truncated)).toThrow(/too short/);

    const badSize = buildImage();
    new DataView(badSize.buffer).setInt32(0, 64, true);
    expect(() => parseAmxHeader(badSize)).toThrow(/does not match/);
  });

  test("rejects out-of-order sections", () => {
    const bytes = buildImage();
    new DataView(bytes.buffer).setInt32(16, 10, true); // dat before cod
    expect(() => parseAmxHeader(bytes)).toThrow(/dat before cod/);
  });
});
