// elf.js — an Android application's library (lib/x86/*.so, an ELF32 i386 shared object) put into a MIRAGE-LINUX address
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
