/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Pawn/AMX image header. Layout from the Pawn abstract machine specification;
 * all fields little-endian.
 */
export const AMX_MAGIC = 0xf1e0;
export const AMX_HEADER_SIZE = 56;
export const AMX_SUPPORTED_VERSION = 8;

export interface AmxHeader {
  readonly size: number;
  readonly magic: number;
  readonly fileVersion: number;
  readonly amxVersion: number;
  readonly flags: number;
  readonly defSize: number;
  readonly cod: number;
  readonly dat: number;
  readonly hea: number;
  readonly stp: number;
  readonly cip: number;
  readonly publics: number;
  readonly natives: number;
  readonly libraries: number;
  readonly pubvars: number;
  readonly tags: number;
  readonly nametable: number;
}

export function parseAmxHeader(bytes: Uint8Array): AmxHeader {
  if (bytes.length < AMX_HEADER_SIZE) {
    throw new Error(`amx: image too short (${bytes.length} < ${AMX_HEADER_SIZE})`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header: AmxHeader = {
    size: view.getInt32(0, true),
    magic: view.getUint16(4, true),
    fileVersion: view.getUint8(6),
    amxVersion: view.getUint8(7),
    flags: view.getInt16(8, true),
    defSize: view.getInt16(10, true),
    cod: view.getInt32(12, true),
    dat: view.getInt32(16, true),
    hea: view.getInt32(20, true),
    stp: view.getInt32(24, true),
    cip: view.getInt32(28, true),
    publics: view.getInt32(32, true),
    natives: view.getInt32(36, true),
    libraries: view.getInt32(40, true),
    pubvars: view.getInt32(44, true),
    tags: view.getInt32(48, true),
    nametable: view.getInt32(52, true),
  };

  if (header.magic !== AMX_MAGIC) {
    throw new Error(`amx: bad magic 0x${header.magic.toString(16)} (expected 0x${AMX_MAGIC.toString(16)})`);
  }
  if (header.amxVersion !== AMX_SUPPORTED_VERSION) {
    throw new Error(`amx: unsupported amx version ${header.amxVersion}`);
  }
  if (header.size !== bytes.length) {
    throw new Error(`amx: header size ${header.size} does not match image ${bytes.length}`);
  }
  if (header.cod < AMX_HEADER_SIZE) throw new Error("amx: cod before header end");
  if (header.dat < header.cod) throw new Error("amx: dat before cod");
  if (header.hea < header.dat) throw new Error("amx: hea before dat");
  if (header.stp < header.hea) throw new Error("amx: stp before hea");
  if (header.nametable > header.size) throw new Error("amx: nametable outside image");

  return header;
}

export interface AmxSections {
  readonly header: AmxHeader;
  /** Bytecode, `cod..dat`. */
  readonly code: Uint8Array;
  /** Initialised data, `dat..hea`. */
  readonly data: Uint8Array;
  /** Name table, `nametable..size`. */
  readonly names: Uint8Array;
}

export function amxSections(bytes: Uint8Array): AmxSections {
  const header = parseAmxHeader(bytes);
  return {
    header,
    code: bytes.subarray(header.cod, header.dat),
    data: bytes.subarray(header.dat, header.hea),
    names: bytes.subarray(header.nametable, header.size),
  };
}

/**
 * Opcode names are intentionally absent until Phase 5, when the VM is written
 * against the Pawn specification. A wrong table would be worse than none.
 */
export function opcodeName(opcode: number): string {
  return `op_0x${opcode.toString(16)}`;
}
