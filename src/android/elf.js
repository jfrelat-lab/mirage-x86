// elf.js — an Android application's library (lib/x86/*.so, an ELF32 i386 shared object; lib/x86_64/*.so, loadSo64) put into a MIRAGE-LINUX address
// space, as bionic's dynamic linker does: its segments at `base`, its relocations applied, its undefined symbols
// looked for by `resolve`. Its constructors are the caller's to run (`init`).

const R = { 32: 1, PC32: 2, GLOB_DAT: 6, JMP_SLOT: 7, RELATIVE: 8 };

/** Returns { exports: name -> address, init: [addresses], end, needed, entry, written: [its [address, size] that may change] }. `resolve(name, isFunction)`: an address, or 0. */
export function loadSo(lx, bytes, base, resolve) {
  const f = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (f.getUint32(0, false) !== 0x7f454c46 || bytes[4] !== 1 || f.getUint16(18, true) !== 3 || f.getUint16(16, true) !== 3) throw new Error('mirage-android: not an i386 shared object');
  const phoff = f.getUint32(28, true), phnum = f.getUint16(44, true);
  const ph = Array.from({ length: phnum }, (_, i) => { const o = phoff + 32 * i, g = (k) => f.getUint32(o + 4 * k, true); return { type: g(0), off: g(1), va: g(2), filesz: g(4), memsz: g(5), flags: g(6) }; });
  let end = base;
  for (const p of ph) if (p.type === 1) {
    const a = base + p.va; end = Math.max(end, a + p.memsz);
    lx.mapRange(a & ~0xfff, a + p.memsz, true);
    lx.wrBytes(a, bytes.subarray(p.off, p.off + p.filesz));
  }
  const r32 = (va) => { const b = lx.rdBytes(va, 4); return (b[0] | b[1] << 8 | b[2] << 16 | b[3] << 24) >>> 0; };
  const w32 = (va, v) => lx.wrBytes(va, Uint8Array.of(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255));
  const dyn = new Map(), needed = [];
  const d = ph.find((p) => p.type === 2);
  if (!d) throw new Error('mirage-android: no dynamic section');
  for (let o = base + d.va; ; o += 8) { const t = r32(o), v = r32(o + 4); if (!t) break; if (t === 1) needed.push(v); else dyn.set(t, v); }
  const str = (o) => lx.rdStr(base + dyn.get(5) + o);
  const sym = (i) => {
    const o = base + dyn.get(6) + 16 * i, info = lx.rdBytes(o + 12, 4);
    return { name: str(r32(o)), value: r32(o + 4), type: info[0] & 15, weak: info[0] >> 4 === 2, undef: !(info[2] | info[3]) };
  };
  const found = new Map();
  const addressOf = (i) => {
    if (found.has(i)) return found.get(i);
    const s = sym(i), a = s.undef ? resolve(s.name, s.type !== 1, needed.map(str)) || 0 : base + s.value;
    if (!a && !s.weak) throw new Error(`mirage-android: ${s.name} is not made here`);
    found.set(i, a); return a;
  };
  const relocate = (at, size) => {
    for (let o = base + at; o < base + at + size; o += 8) {
      const p = base + r32(o), info = r32(o + 4), type = info & 255, i = info >>> 8;
      if (type === R.RELATIVE) w32(p, r32(p) + base);
      else if (type === R.GLOB_DAT || type === R.JMP_SLOT) w32(p, addressOf(i));
      else if (type === R[32]) w32(p, addressOf(i) + r32(p));
      else if (type === R.PC32) w32(p, addressOf(i) + r32(p) - p);
      else if (type) throw new Error(`mirage-android: relocation ${type}`);
    }
  };
  if (dyn.has(17)) relocate(dyn.get(17), dyn.get(18));                // DT_REL
  if (dyn.has(23)) relocate(dyn.get(23), dyn.get(2));                  // DT_JMPREL
  if (dyn.has(0x6000000f)) throw new Error('mirage-android: packed relocations are not read yet');
  const init = [];
  if (dyn.get(12)) init.push(base + dyn.get(12));                      // DT_INIT
  if (dyn.has(25)) for (let i = 0; i < dyn.get(27); i += 4) { const a = r32(base + dyn.get(25) + i); if (a && a !== 0xffffffff) init.push(a); }
  // The names it exports: from the section headers' .dynsym, whose size the dynamic section does not tell.
  const exports = new Map(), shoff = f.getUint32(32, true), shnum = f.getUint16(48, true);
  for (let i = 0; i < shnum; i++) {
    const o = shoff + 40 * i;
    if (f.getUint32(o + 4, true) !== 11) continue;
    for (let k = 1; k < f.getUint32(o + 20, true) / 16; k++) { const s = sym(k); if (!s.undef && s.value) exports.set(s.name, base + s.value); }
  }
  // Its program headers in memory, for dl_iterate_phdr (an unwinder finds .eh_frame_hdr by them): PT_PHDR's, else inside the segment that holds them.
  const own = ph.find((p) => p.type === 6), holds = ph.find((p) => p.type === 1 && p.off <= phoff && phoff + 32 * phnum <= p.off + p.filesz);
  const phdr = own ? base + own.va : holds ? base + holds.va + (phoff - holds.off) : 0;
  return { exports, init, end, base, phdr, phnum, needed: needed.map(str), entry: base + f.getUint32(24, true), written: ph.filter((p) => p.type === 1 && p.flags & 2).map((p) => [base + p.va, p.memsz]) };
}

const R64 = { 64: 1, GLOB_DAT: 6, JUMP_SLOT: 7, RELATIVE: 8 };

/**
 * An x86-64 library (lib/x86_64/*.so, an ELF64 shared object) put into the address space as bionic's linker does, as loadSo
 * does an i386 one: its RELA relocations (RELATIVE, GLOB_DAT, JUMP_SLOT, 64) applied, its undefined symbols found by
 * `resolve(name, isFunction, needed)`. Returns what loadSo does; its constructors are the caller's to run (`init`).
 */
export function loadSo64(lx, bytes, base, resolve) {
  const f = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), q = (o) => Number(f.getBigUint64(o, true));
  if (f.getUint32(0, false) !== 0x7f454c46 || bytes[4] !== 2 || f.getUint16(18, true) !== 62 || f.getUint16(16, true) !== 3) throw new Error('mirage-android: not an x86-64 shared object');
  const phoff = q(32), phnum = f.getUint16(56, true);
  const ph = Array.from({ length: phnum }, (_, i) => { const o = phoff + 56 * i; return { type: f.getUint32(o, true), flags: f.getUint32(o + 4, true), off: q(o + 8), va: q(o + 16), filesz: q(o + 32), memsz: q(o + 40) }; });
  let end = base;
  for (const p of ph) if (p.type === 1) {
    const a = base + p.va; end = Math.max(end, a + p.memsz);
    lx.mapRange(a - (a % 4096), a + p.memsz, true);
    lx.wrBytes(a, bytes.subarray(p.off, p.off + p.filesz));
  }
  // Its own tables are read from the file (where the segments that hold them put them), its words written in memory.
  const file = (va) => { const p = ph.find((s) => s.type === 1 && va >= s.va && va < s.va + s.filesz); if (!p) throw new Error(`mirage-android: 0x${va.toString(16)} is in no segment`); return va - p.va + p.off; };
  const w64 = (va, v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt.asUintN(64, BigInt(v)), true); lx.wrBytes(va, b); };
  const d = ph.find((p) => p.type === 2);
  if (!d) throw new Error('mirage-android: no dynamic section');
  const dyn = new Map(), needed = [];
  for (let o = file(d.va); ; o += 16) { const t = q(o), v = q(o + 8); if (!t) break; if (t === 1) needed.push(v); else dyn.set(t, v); }
  const strtab = file(dyn.get(5)), symtab = file(dyn.get(6));
  const str = (o) => { let s = ''; for (let i = strtab + o; bytes[i]; i++) s += String.fromCharCode(bytes[i]); return s; };
  const sym = (i) => { const o = symtab + 24 * i; return { name: str(f.getUint32(o, true)), type: bytes[o + 4] & 15, weak: bytes[o + 4] >> 4 === 2, undef: f.getUint16(o + 6, true) === 0, value: q(o + 8) }; };
  const found = new Map();
  const addressOf = (i) => {
    if (found.has(i)) return found.get(i);
    const s = sym(i), a = s.undef ? resolve(s.name, s.type !== 1, needed.map(str)) || 0 : base + s.value;
    if (!a && !s.weak) throw new Error(`mirage-android: ${s.name} is not made here`);
    found.set(i, a); return a;
  };
  const relocate = (at, size) => {
    for (let o = file(at), e = o + size; o < e; o += 24) {
      const p = base + q(o), type = f.getUint32(o + 8, true), i = f.getUint32(o + 12, true), add = Number(f.getBigInt64(o + 16, true));
      if (type === R64.RELATIVE) w64(p, base + add);
      else if (type === R64.GLOB_DAT || type === R64.JUMP_SLOT) w64(p, addressOf(i));
      else if (type === R64[64]) w64(p, addressOf(i) + add);
      else if (type) throw new Error(`mirage-android: relocation ${type}`);
    }
  };
  if (dyn.has(7)) relocate(dyn.get(7), dyn.get(8));                     // DT_RELA
  if (dyn.has(23)) relocate(dyn.get(23), dyn.get(2));                   // DT_JMPREL
  if (dyn.has(0x6000000f) || dyn.has(0x6fffe000) || dyn.has(36)) throw new Error('mirage-android: packed relocations are not read yet');
  const init = [];
  if (dyn.get(12)) init.push(base + dyn.get(12));                       // DT_INIT
  const r64 = (va) => { const b = lx.rdBytes(va, 8); return Number(new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0, true)); };
  if (dyn.has(25)) for (let k = 0; k < dyn.get(27); k += 8) { const a = r64(base + dyn.get(25) + k); if (a && a !== 2 ** 64 - 1) init.push(a); }   // DT_INIT_ARRAY, as relocated (RELA keeps its words in the addends)
  const exports = new Map(), shoff = q(40), shnum = f.getUint16(60, true);
  for (let i = 0; i < shnum; i++) {
    const o = shoff + 64 * i;
    if (f.getUint32(o + 4, true) !== 11) continue;
    for (let k = 1; k < q(o + 32) / 24; k++) { const s = sym(k); if (!s.undef && s.value) exports.set(s.name, base + s.value); }
  }
  const own = ph.find((p) => p.type === 6), holds = ph.find((p) => p.type === 1 && p.off <= phoff && phoff + 56 * phnum <= p.off + p.filesz);
  const phdr = own ? base + own.va : holds ? base + holds.va + (phoff - holds.off) : 0;
  return { exports, init, end, base, phdr, phnum, needed: needed.map(str), entry: base + q(24), written: ph.filter((p) => p.type === 1 && p.flags & 2).map((p) => [base + p.va, p.memsz]), x64: true };
}

/** Whether the file is a program under a library's name: one with a linker to ask for. */
const isElf = (b) => b.length > 52 && b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46;   // not a PRISM library's bytes (src/android/prism-lib.js)
export function isProgram(bytes) { if (!isElf(bytes)) return false; const f = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); return Array.from({ length: f.getUint16(44, true) }, (_, i) => f.getUint32(f.getUint32(28, true) + 32 * i, true)).includes(3); }

/** The names of the libraries one needs, from its file alone. */
export function needs(bytes) {
  if (!isElf(bytes)) return [];
  const f = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), g = (o) => f.getUint32(o, true), ph = Array.from({ length: f.getUint16(44, true) }, (_, i) => g(28) + 32 * i), loads = ph.filter((o) => g(o) === 1), dyn = ph.find((o) => g(o) === 2);
  if (!dyn) return []; const place = (va) => { const o = loads.find((p) => va >= g(p + 8) && va < g(p + 8) + g(p + 16)); return va - g(o + 8) + g(o + 4); }, names = []; let strings = 0;
  for (let o = place(g(dyn + 8)); g(o); o += 8) { if (g(o) === 1) names.push(g(o + 4)); else if (g(o) === 5) strings = place(g(o + 4)); }
  return names.map((n) => { let s = ''; for (let i = strings + n; bytes[i]; i++) s += String.fromCharCode(bytes[i]); return s; });
}
