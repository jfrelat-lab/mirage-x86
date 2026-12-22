// elfso64.js — an ELF64 x86-64 shared object made in JavaScript, whose functions call JavaScript: elfso.js's
// idea for 64-bit programs (src/cpu64/linux64.js). Each exported function is a stub of sixteen bytes,
//
//     mov r10, rcx ; mov eax, HLE_BASE + id ; syscall ; ret      (49 89 CA, B8 imm32, 0F 05, C3, CC padding)
//
// so a call lands in linux64's SYSCALL with the caller's arguments where the System V AMD64 convention
// puts them: the integers and pointers in RDI RSI RDX RCX R8 R9 (RCX kept in R10 first, as SYSCALL
// overwrites it, as the kernel's own convention has it), the floats and doubles in XMM0-7, the rest on the
// stack above the return address. src/hle/index.js's hleDispatch64 reads them by the function's signature.
//
// The rest is a real library as ld.so (glibc's and musl's) reads one: one PT_LOAD (read, write, execute:
// ld.so relocates nothing here, but the .dynamic is written in place by glibc's l_info setup), a PT_DYNAMIC,
// DT_HASH and DT_GNU_HASH (glibc since 2.36 builds its own libraries with DT_GNU_HASH alone, and the
// packers of the 4K intros -- smol, its x86-64 loader -- walk a library's symbols by whichever one is
// there; both are given), DT_SYMTAB, DT_STRTAB, DT_STRSZ, DT_SYMENT and DT_SONAME. No symbol versions: a
// program linked against Mesa's or glvnd's libGL.so.1, libX11.so.6 or libSDL2-2.0.so.0 asks for none.
import { HLE_BASE, elfHash } from './elfso.js';

export const STUB64 = 16;

/** The GNU hash of a name (dl-hash.h's _dl_new_hash: h = h * 33 + c from 5381). */
export const gnuHash = (name) => {
  let h = 5381;
  for (let i = 0; i < name.length; i++) h = (Math.imul(h, 33) + name.charCodeAt(i)) >>> 0;
  return h >>> 0;
};

/** The sixteen bytes of the stub that traps with `id`. */
export function stub64(id) {
  const v = (HLE_BASE + id) >>> 0;
  return [0x49, 0x89, 0xca, 0xb8, v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24, 0x0f, 0x05, 0xc3, 0xcc, 0xcc, 0xcc, 0xcc, 0xcc];
}

/** The bytes of an ELF64 shared object named `soname` exporting `names`, `names[i]` trapping with id `firstId + i`. */
export function makeSharedObject64(soname, names, firstId) {
  const n = names.length, nsym = n + 1;
  const enc = new TextEncoder();
  const strs = [0], nameOff = [];
  const pushStr = (s) => { const off = strs.length; strs.push(...enc.encode(s), 0); return off; };
  const sonameOff = pushStr(soname);
  for (const s of names) nameOff.push(pushStr(s));
  const align = (x, a) => Math.ceil(x / a) * a;
  // DT_GNU_HASH orders the symbols by bucket: the order of .dynsym is that one, and DT_HASH's chains follow it.
  const nbucket = Math.max(1, n), gbuckets = Math.max(1, Math.ceil(n / 4));
  const order = names.map((name, i) => ({ name, i, h: gnuHash(name) })).sort((a, b) => (a.h % gbuckets) - (b.h % gbuckets) || a.i - b.i);
  const EH = 64, PH = 56;
  const hashOff = EH + 3 * PH, hashSize = 4 * (2 + nbucket + nsym);
  // GNU hash: nbuckets, symoffset (1: the null symbol is not hashed), bloom_size (1), bloom_shift (6), the bloom
  // word (all ones: every name may be here), the buckets, the chain values (hash with bit 0 the chain's end).
  const ghashOff = align(hashOff + hashSize, 8), ghashSize = 16 + 8 + 4 * gbuckets + 4 * n;
  const symOff = align(ghashOff + ghashSize, 8), symSize = 24 * nsym;
  const strOff = symOff + symSize, strSize = strs.length;
  const textOff = align(strOff + strSize, 16), textSize = STUB64 * n;
  const DYN = [[4, hashOff], [0x6ffffef5, ghashOff], [5, strOff], [6, symOff], [10, strSize], [11, 24], [14, sonameOff], [0, 0]];
  const dynOff = align(textOff + textSize, 8), size = dynOff + DYN.length * 16;
  const b = new Uint8Array(size), dv = new DataView(b.buffer);
  const w16 = (o, v) => dv.setUint16(o, v, true), w32 = (o, v) => dv.setUint32(o, v >>> 0, true);
  const w64 = (o, v) => { dv.setUint32(o, v % 4294967296 >>> 0, true); dv.setUint32(o + 4, Math.floor(v / 4294967296) >>> 0, true); };
  // ELF header: ELFCLASS64, little-endian, ET_DYN, EM_X86_64
  b.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]);
  w16(16, 3); w16(18, 62); w32(20, 1); w64(24, 0); w64(32, EH); w64(40, 0); w32(48, 0);
  w16(52, EH); w16(54, PH); w16(56, 3); w16(58, 64); w16(60, 0); w16(62, 0);
  const ph = (o, type, flags, off, sz, al) => { w32(o, type); w32(o + 4, flags); w64(o + 8, off); w64(o + 16, off); w64(o + 24, off); w64(o + 32, sz); w64(o + 40, sz); w64(o + 48, al); };
  ph(EH, 1, 7, 0, size, 0x1000);                                 // PT_LOAD: the whole file at 0, RWX
  ph(EH + PH, 2, 6, dynOff, DYN.length * 16, 8);                 // PT_DYNAMIC
  ph(EH + 2 * PH, 0x6474e551, 6, 0, 0, 16);                      // PT_GNU_STACK, RW: else glibc 2.41's dlopen refuses it
  // DT_HASH
  w32(hashOff, nbucket); w32(hashOff + 4, nsym);
  const buckets = hashOff + 8, chains = buckets + 4 * nbucket;
  for (let k = 1; k < nsym; k++) {
    const h = elfHash(order[k - 1].name) % nbucket;
    w32(chains + 4 * k, dv.getUint32(buckets + 4 * h, true));
    w32(buckets + 4 * h, k);
  }
  // DT_GNU_HASH
  w32(ghashOff, gbuckets); w32(ghashOff + 4, 1); w32(ghashOff + 8, 1); w32(ghashOff + 12, 6);
  w32(ghashOff + 16, 0xffffffff); w32(ghashOff + 20, 0xffffffff);
  const gb = ghashOff + 24, gc = gb + 4 * gbuckets;
  order.forEach((o, k) => {
    const bucket = o.h % gbuckets, last = k === n - 1 || order[k + 1].h % gbuckets !== bucket;
    if (!dv.getUint32(gb + 4 * bucket, true)) w32(gb + 4 * bucket, k + 1);
    w32(gc + 4 * k, last ? o.h | 1 : o.h & ~1);
  });
  // .dynsym: the null symbol, then one STB_GLOBAL STT_FUNC per name, defined (section index 1), 16 bytes long
  order.forEach((o, k) => {
    const s = symOff + 24 * (k + 1);
    w32(s, nameOff[o.i]); b[s + 4] = 0x12; b[s + 5] = 0; w16(s + 6, 1);
    w64(s + 8, textOff + STUB64 * o.i); w64(s + 16, STUB64);
  });
  b.set(strs, strOff);
  for (let i = 0; i < n; i++) b.set(stub64(firstId + i), textOff + STUB64 * i);
  DYN.forEach(([tag, val], i) => { w64(dynOff + 16 * i, tag); w64(dynOff + 16 * i + 8, val); });
  return b;
}
