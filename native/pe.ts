/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Minimal PE/COFF reader used to verify cross-compiled Windows artifacts when
 * we cannot execute them. Only machine type, optional-header magic and export
 * names are parsed — enough to prove a DLL is the right architecture and
 * actually exports the client ABI.
 */
import { readFileSync } from "node:fs";

export interface PeImage {
  machine: number;
  magic: number;
  exports: string[];
  bytes: Uint8Array;
}

/** True when `needle` appears as an ASCII byte substring of `haystack`. */
export function contains(haystack: Uint8Array, needle: string): boolean {
  const target = Buffer.from(needle, "utf8");
  outer: for (let i = 0; i + target.length <= haystack.length; i++) {
    for (let j = 0; j < target.length; j++) {
      if (haystack[i + j] !== target[j]) continue outer;
    }
    return true;
  }
  return false;
}

/** Parse a PE image far enough to read its machine type and export names. */
export function readPe(path: string): PeImage {
  const bytes = readFileSync(path);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => view.getUint16(o, true);
  const u32 = (o: number) => view.getUint32(o, true);

  if (u16(0) !== 0x5a4d) throw new Error("not a PE file (missing MZ)");
  const pe = u32(0x3c);
  if (u32(pe) !== 0x0000_4550) throw new Error("not a PE file (missing PE signature)");

  const coff = pe + 4;
  const machine = u16(coff);
  const sections = u16(coff + 2);
  const optionalSize = u16(coff + 16);
  const optional = coff + 20;
  const magic = u16(optional);

  // DataDirectory[0] is the export directory; its offset depends on PE32/PE32+.
  const dirBase = optional + (magic === 0x20b ? 112 : 96);
  const exportRva = u32(dirBase);
  const exportSize = u32(dirBase + 4);

  const table = optional + optionalSize;
  const rvaToOffset = (rva: number): number => {
    for (let i = 0; i < sections; i++) {
      const s = table + i * 40;
      const virtualAddress = u32(s + 12);
      const rawSize = u32(s + 16);
      const virtualSize = u32(s + 8);
      const span = Math.max(rawSize, virtualSize);
      if (rva >= virtualAddress && rva < virtualAddress + span) {
        return u32(s + 20) + (rva - virtualAddress);
      }
    }
    throw new Error(`rva 0x${rva.toString(16)} is not mapped by any section`);
  };

  const exports: string[] = [];
  if (exportRva !== 0 && exportSize !== 0) {
    const dir = rvaToOffset(exportRva);
    const nameCount = u32(dir + 24);
    const namesRva = u32(dir + 32);
    const names = rvaToOffset(namesRva);
    for (let i = 0; i < nameCount; i++) {
      const nameOffset = rvaToOffset(u32(names + i * 4));
      let end = nameOffset;
      while (bytes[end] !== 0) end++;
      exports.push(Buffer.from(bytes.subarray(nameOffset, end)).toString("utf8"));
    }
  }

  return { machine, magic, exports, bytes };
}
