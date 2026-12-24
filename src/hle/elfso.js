// elfso.js — an ELF32 shared object made in JavaScript, whose functions call JavaScript (ROADMAP O9:
// libraries the environment supplies). Each exported function is a stub of eight bytes,
//
//     mov eax, HLE_BASE + id ; int 80h ; ret
//
// so a call lands in MIRAGE-LINUX's system call dispatcher with the caller's arguments on the stack
// (cdecl: the return address at [esp], the first argument at [esp+4]), and the JavaScript behind `id`
// answers in EAX. Everything else is a real library, as the dynamic linker of the time reads one:
// one PT_LOAD (read, write, execute: ld.so relocates the .dynamic in place, glibc's elf_get_dynamic_info
// on i386), a PT_DYNAMIC, a SysV DT_HASH, DT_SYMTAB, DT_STRTAB and DT_SONAME. The Linux 1K intros of
// 2009 rely on exactly that: they walk the link_map, read DT_HASH, DT_STRTAB and DT_SYMTAB from each
// library's .dynamic and find their functions by a hash of the names, with no imports of their own.

export const HLE_BASE = 0x48000000;

/** The SysV ELF hash (the System V ABI, DT_HASH). */
export const elfHash = (name) => {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = ((h << 4) + name.charCodeAt(i)) >>> 0;
    const g = h & 0xf0000000;
    if (g) h ^= g >>> 24;
    h &= ~g >>> 0;
  }
  return h >>> 0;
};

/** The bytes of a shared object named `soname` exporting `names`, the function `names[i]` calling
 *  HLE id `firstId + i`. `native`: x86 code (name -> bytes) for functions called too often to trap each time; it ends
 *  with a near jump (E9, rel32) pointed here at the function's trapping stub, for the cases it leaves to JavaScript.
 *  `imports`: { needed, code: { name: { symbol, bytes, pc, slot } } } for functions that are another library's: x86 code calling
 *  `symbol` through a slot the dynamic linker fills, whose 32-bit offset from byte `pc` goes at byte `slot`; `needed`: that library's soname. */
export function makeSharedObject(soname, names, firstId, native = {}, imports = null) {
  const n = names.length, code = imports ? Object.entries(imports.code) : [], nsym = n + 1 + code.length;
  const enc = new TextEncoder();
  // .dynstr: "\0" soname names
  const strs = [0], nameOff = [];
  const pushStr = (s) => { const off = strs.length; strs.push(...enc.encode(s), 0); return off; };
  const sonameOff = pushStr(soname);
  for (const s of names) nameOff.push(pushStr(s));
  const neededOff = imports ? pushStr(imports.needed) : 0, symbolOff = code.map(([, c]) => pushStr(c.symbol));
  const align = (x, a) => (x + a - 1) & ~(a - 1);
  // layout: header, 3 program headers, .hash, .dynsym, .dynstr, .text, .dynamic
  const EH = 52, PH = 32, nbucket = Math.max(1, n);
  const hashOff = EH + 3 * PH, hashSize = 4 * (2 + nbucket + nsym);
  const symOff = align(hashOff + hashSize, 4), symSize = 16 * nsym;
  const strOff = symOff + symSize, strSize = strs.length;
  const textOff = align(strOff + strSize, 16), STUB = 8, at = new Map();
  let textSize = STUB * n;
  names.forEach((s, i) => { if (Object.hasOwn(native, s)) { at.set(i, textOff + textSize); textSize = align(textSize + native[s].length, 16); } });
  for (const [name, c] of code) { at.set(names.indexOf(name), textOff + textSize); textSize = align(textSize + c.bytes.length, 16); }
  const slotOff = textOff + textSize, relOff = slotOff + 4 * code.length;
  const dynOff = align(relOff + 8 * code.length, 8), DYN = [...(imports ? [[1, neededOff], [17, relOff], [18, 8 * code.length], [19, 8]] : []), [4, hashOff], [5, strOff], [6, symOff], [10, strSize], [11, 16], [14, sonameOff], [0, 0]];
  const size = dynOff + DYN.length * 8;
  const b = new Uint8Array(size), dv = new DataView(b.buffer);
  const w16 = (o, v) => dv.setUint16(o, v, true), w32 = (o, v) => dv.setUint32(o, v >>> 0, true);
  // ELF header: ELFCLASS32, little-endian, ET_DYN, EM_386
  b.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1, 0]);
  w16(16, 3); w16(18, 3); w32(20, 1); w32(24, 0); w32(28, EH); w32(32, 0); w32(36, 0);
  w16(40, EH); w16(42, PH); w16(44, 3); w16(46, 40); w16(48, 0); w16(50, 0);
  // PT_LOAD: the whole file at 0, RWX; PT_DYNAMIC; PT_GNU_STACK, RW: a library that names no stack is taken
  // to need an executable one, which glibc 2.41's dlopen refuses ("cannot enable executable stack")
  const ph = (o, type, off, sz, flags, al) => { w32(o, type); w32(o + 4, off); w32(o + 8, off); w32(o + 12, off); w32(o + 16, sz); w32(o + 20, sz); w32(o + 24, flags); w32(o + 28, al); };
  ph(EH, 1, 0, size, 7, 0x1000);
  ph(EH + PH, 2, dynOff, DYN.length * 8, 6, 4);
  ph(EH + 2 * PH, 0x6474e551, 0, 0, 6, 16);
  // .hash: nbucket, nchain, buckets, chains
  w32(hashOff, nbucket); w32(hashOff + 4, nsym);
  const buckets = hashOff + 8, chains = buckets + 4 * nbucket;
  for (let i = 1; i <= n; i++) {
    const h = elfHash(names[i - 1]) % nbucket;
    w32(chains + 4 * i, dv.getUint32(buckets + 4 * h, true));      // prepend to the bucket's chain
    w32(buckets + 4 * h, i);
  }
  // .dynsym: the null symbol, then one STB_GLOBAL STT_FUNC per name, defined (a section index of 1)
  for (let i = 1; i <= n; i++) {
    const o = symOff + 16 * i;
    w32(o, nameOff[i - 1]); w32(o + 4, at.get(i - 1) ?? textOff + STUB * (i - 1)); w32(o + 8, (native[names[i - 1]] ?? imports?.code[names[i - 1]]?.bytes ?? { length: STUB }).length);
    b[o + 12] = 0x12; b[o + 13] = 0; w16(o + 14, 1);
  }
  b.set(strs, strOff);
  // .text: mov eax, imm32 (B8) ; int 80h (CD 80) ; ret (C3) ; nop
  for (let i = 0; i < n; i++) {
    const o = textOff + STUB * i;
    b[o] = 0xb8; w32(o + 1, HLE_BASE + firstId + i); b[o + 5] = 0xcd; b[o + 6] = 0x80; b[o + 7] = 0xc3;
  }
  // the imports: an undefined symbol each (not in the hash table), its slot, an R_386_GLOB_DAT, and the code
  code.forEach(([name, c], k) => {
    const i = n + 1 + k, o = at.get(names.indexOf(name)), slot = slotOff + 4 * k;
    w32(symOff + 16 * i, symbolOff[k]); b[symOff + 16 * i + 12] = 0x12;
    w32(relOff + 8 * k, slot); w32(relOff + 8 * k + 4, i << 8 | 6);
    b.set(c.bytes, o); w32(o + c.slot, slot - (o + c.pc));
  });
  for (const [i, o] of at) { const c = native[names[i]]; if (!c) continue; const end = o + c.length; b.set(c, o); w32(end - 4, textOff + STUB * i - end); }
  DYN.forEach(([tag, val], i) => { w32(dynOff + 8 * i, tag); w32(dynOff + 8 * i + 4, val); });
  return b;
}
