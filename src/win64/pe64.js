// pe64.js — PE32+ images (x86-64 Windows) for MIRAGE-WIN64 (docs/notes/win64.md): the headers, the image
// mapped as Windows' loader maps it, its base relocations, its import and export directories.
// The optional header of a PE32+ differs from PE32's in its widths, not its meaning: ImageBase and the
// four stack and heap sizes are 64-bit, BaseOfData is gone, so the data directories start at 70h, not 60h.
// The import tables' entries (lookup and address) are 64-bit, the ordinal flag bit 63.

const PAGE = 0x1000, TWO32 = 4294967296;

/** The headers of a PE32+ x86-64 image, or null when `b` is not one. ImageBase as a number (exact). */
export function peHeader64(b) {
  if (b.length < 0x40 || b[0] !== 0x4d || b[1] !== 0x5a) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), lf = dv.getUint32(0x3c, true);
  if (lf + 24 > b.length || dv.getUint32(lf, true) !== 0x4550) return null;
  const machine = dv.getUint16(lf + 4, true), o = lf + 24;
  if (machine !== 0x8664 || dv.getUint16(o, true) !== 0x20b) return null;   // AMD64, PE32+
  const nsec = dv.getUint16(lf + 6, true), optsz = dv.getUint16(lf + 20, true);
  const rd = (off) => (off + 4 <= b.length ? dv.getUint32(off, true) : 0);
  const h = { machine, characteristics: dv.getUint16(lf + 22, true), entry: rd(o + 16),
    base: rd(o + 24) + rd(o + 28) * TWO32, salign: rd(o + 32), falign: rd(o + 36), sizeImage: rd(o + 56), sizeHeaders: rd(o + 60),
    subsystem: dv.getUint16(o + 68, true), dllChars: dv.getUint16(o + 70, true),
    stackReserve: rd(o + 72) + rd(o + 76) * TWO32, stackCommit: rd(o + 80) + rd(o + 84) * TWO32,
    ndirs: rd(o + 108), dirs: [], sections: [] };
  for (let i = 0; i < Math.min(h.ndirs, 16); i++) h.dirs.push({ rva: rd(o + 112 + 8 * i), size: rd(o + 116 + 8 * i) });
  const s = o + optsz;
  for (let i = 0; i < nsec; i++) {
    const a = s + 40 * i;
    let name = ''; for (let k = 0; k < 8 && b[a + k]; k++) name += String.fromCharCode(b[a + k]);
    h.sections.push({ name, vsize: rd(a + 8), va: rd(a + 12), rsize: rd(a + 16), raw: rd(a + 20), flags: rd(a + 36) });
  }
  return h;
}

/** Whether `b` is a PE32+ x86-64 image (src/win32's peHeader answers PE32 i386 ones). */
export const isPE64 = (b) => peHeader64(b) !== null;

/**
 * Map `img` (headers `h`) at `at` through `io` ({ map(va, bytes) }): the headers, then each section at its RVA,
 * its raw data from PointerToRawData rounded down to 512 as Windows rounds it.
 */
export function mapImage64(io, img, h, at) {
  if (h.salign < PAGE) { io.map(at, img.subarray(0, Math.min(img.length, h.sizeImage))); return; }
  io.map(at, img.subarray(0, Math.min(img.length, h.sizeHeaders)));
  for (const sec of h.sections) {
    const raw = sec.raw & ~0x1ff, len = Math.min(sec.rsize + (sec.raw & 0x1ff), sec.vsize || sec.rsize, Math.max(0, img.length - raw));
    if (len > 0 && sec.rsize) io.map(at + sec.va, img.subarray(raw, raw + len));
  }
}

/**
 * Apply the base relocations of an image mapped at `at`, linked for `h.base`, through `io` ({ r32, w32 }).
 * IMAGE_REL_BASED_DIR64 (10) adds the 64-bit delta; HIGHLOW (3) the low 32 bits; ABSOLUTE (0) pads.
 * Returns the number of fixups; throws when the image has none to give and must move.
 */
export function relocate64(io, h, at) {
  const delta = at - h.base, rel = h.dirs[5];
  if (!delta) return 0;
  // No relocation directory: an image that needs none (all its addresses RIP-relative) may still move, when
  // its linker says so -- relocations not stripped (IMAGE_FILE_RELOCS_STRIPPED, 1) and DYNAMIC_BASE (40h).
  if (!rel || !rel.rva || !rel.size) {
    if ((h.characteristics & 1) || !(h.dllChars & 0x40)) throw new Error(`mirage-win64: the image is linked at 0x${h.base.toString(16)} and has no relocations to move below 4 GB`);
    return 0;
  }
  let n = 0;
  for (let blk = at + rel.rva, end = blk + rel.size; blk < end;) {
    const page = io.r32(blk), bsize = io.r32(blk + 4);
    if (bsize < 8) break;
    for (let k = 8; k < bsize; k += 2) {
      const e = io.r32(blk + k) & 0xffff, a = at + page + (e & 0xfff), type = e >> 12;
      if (type === 10) {
        const v = io.r32(a) + io.r32(a + 4) * TWO32 + delta;      // exact: images live below 2^53
        io.w32(a, v % TWO32); io.w32(a + 4, Math.floor(v / TWO32)); n++;
      } else if (type === 3) { io.w32(a, (io.r32(a) + delta) % TWO32); n++; }
      else if (type !== 0) throw new Error(`mirage-win64: base relocation type ${type} not handled`);
    }
    blk += bsize;
  }
  return n;
}

/**
 * The import directory of an image at `at`: for each DLL, its name and its functions, each with the address
 * of its IAT slot. [{ dll, fns: [{ name | ordinal, slot }] }]
 */
export function readImports64(io, h, at) {
  const out = [], imp = h.dirs[1];
  if (!imp || !imp.rva) return out;
  for (let d = at + imp.rva; ; d += 20) {
    const olt = io.r32(d), nameRva = io.r32(d + 12), iat = io.r32(d + 16);
    if (!nameRva) break;
    const fns = [];
    for (let t = 0; ; t += 8) {
      const lo = io.r32(at + (olt || iat) + t), hi = io.r32(at + (olt || iat) + t + 4);
      if (!lo && !hi) break;
      if (hi & 0x80000000) fns.push({ ordinal: lo & 0xffff, slot: at + iat + t });
      else fns.push({ name: io.str(at + lo + 2), slot: at + iat + t });
    }
    out.push({ dll: io.str(at + nameRva), fns });
  }
  return out;
}

/** The export directory of an image at `at`: { exports: Map name -> address, byOrdinal }. */
export function readExports64(io, h, at) {
  const exports = new Map(), byOrdinal = new Map(), ex = h.dirs[0];
  if (ex && ex.rva) {
    const d = at + ex.rva, ordBase = io.r32(d + 16), nFuncs = io.r32(d + 20), nNames = io.r32(d + 24);
    const funcs = at + io.r32(d + 28), names = at + io.r32(d + 32), ords = at + io.r32(d + 36);
    for (let i = 0; i < nFuncs; i++) { const r = io.r32(funcs + 4 * i); if (r) byOrdinal.set(ordBase + i, at + r); }
    for (let i = 0; i < nNames; i++) {
      const o = io.r32(ords + 2 * i) & 0xffff, r = io.r32(funcs + 4 * o);
      if (r) exports.set(io.str(at + io.r32(names + 4 * i)), at + r);
    }
  }
  return { exports, byOrdinal };
}
