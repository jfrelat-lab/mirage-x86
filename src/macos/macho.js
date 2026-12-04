// macos/macho.js — reading an x86-64 Mach-O executable: its header, load commands, segments and sections,
// entry point (LC_MAIN), the libraries it names, its symbol table, and its fixups -- the rebases and binds
// dyld would apply, in both encodings a linker writes: the chained fixups of LC_DYLD_CHAINED_FIXUPS (ld64
// and ld-prime for macOS 12 and later) and the opcode streams of LC_DYLD_INFO(_ONLY) (older targets: rebase,
// bind, weak and lazy binds). No machine here: plain data for src/macos/darwin.js, which maps and binds.
//
// References: <mach-o/loader.h>, <mach-o/fixup-chains.h> (dyld 1042), ld64's and dyld's ImageLoader code
// as documented in those headers. Nothing of Apple's is loaded or run.

export const MH_MAGIC_64 = 0xfeedfacf, CPU_TYPE_X86_64 = 0x01000007, MH_EXECUTE = 2, MH_PIE = 0x200000;
const LC_REQ_DYLD = 0x80000000;
const LC = {
  SEGMENT_64: 0x19, SYMTAB: 0x2, DYSYMTAB: 0xb, LOAD_DYLIB: 0xc, LOAD_WEAK_DYLIB: (0x18 | LC_REQ_DYLD) >>> 0, REEXPORT_DYLIB: (0x1f | LC_REQ_DYLD) >>> 0,
  LAZY_LOAD_DYLIB: 0x20, LOAD_UPWARD_DYLIB: (0x23 | LC_REQ_DYLD) >>> 0, DYLD_INFO: 0x22, DYLD_INFO_ONLY: (0x22 | LC_REQ_DYLD) >>> 0, MAIN: (0x28 | LC_REQ_DYLD) >>> 0,
  UNIXTHREAD: 0x5, DYLD_CHAINED_FIXUPS: (0x34 | LC_REQ_DYLD) >>> 0, LOAD_DYLINKER: 0xe,
};
const TWO32 = 4294967296;
const dec = new TextDecoder('latin1');

/** True when `b` starts like an x86-64 Mach-O file. */
export function isMachO64(b) {
  return b.length >= 32 && b[0] === 0xcf && b[1] === 0xfa && b[2] === 0xed && b[3] === 0xfe && b[4] === 0x07 && b[7] === 0x01;
}

/**
 * Parse `b` (Uint8Array). Returns { type, flags, pie, segments: [{ name, vmaddr, vmsize, fileoff, filesize,
 * maxprot, initprot, sections: [{ sect, seg, addr, size, offset, flags, type }] }], entryoff (LC_MAIN) or
 * entry (LC_UNIXTHREAD's RIP), stacksize, dylibs: [path], symbols: [{ name, type, sect, value }], fixups:
 * { rebases: [vmaddr -> target vmaddr pairs], binds: [{ at, name, lib, addend, weak, lazy }] } }.
 * Addresses are the file's (unslid); a rebase's target is a vmaddr too.
 */
export function parseMachO(b) {
  if (!isMachO64(b)) throw new Error('macho: not an x86-64 Mach-O file');
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u32 = (o) => d.getUint32(o, true), u64 = (o) => d.getUint32(o, true) + d.getUint32(o + 4, true) * TWO32;
  const cstr = (o, max = 4096) => { let e = o; while (e < b.length && e < o + max && b[e]) e++; return dec.decode(b.subarray(o, e)); };
  const m = { type: u32(12), flags: u32(24), segments: [], dylibs: [], symbols: [], entryoff: null, entry: null, stacksize: 0, chained: null, dyldInfo: null };
  m.pie = (m.flags & MH_PIE) !== 0;
  if (m.type !== MH_EXECUTE) throw new Error(`macho: file type ${m.type} is not an executable (MH_EXECUTE)`);
  const ncmds = u32(16);
  let o = 32, symtab = null;
  for (let i = 0; i < ncmds; i++) {
    const cmd = u32(o), size = u32(o + 4);
    if (cmd === LC.SEGMENT_64) {
      const s = { name: cstr(o + 8, 16), vmaddr: u64(o + 24), vmsize: u64(o + 32), fileoff: u64(o + 40), filesize: u64(o + 48), maxprot: u32(o + 56), initprot: u32(o + 60), sections: [] };
      const ns = u32(o + 64);
      for (let k = 0, so = o + 72; k < ns; k++, so += 80) {
        const flags = u32(so + 64);
        s.sections.push({ sect: cstr(so, 16), seg: cstr(so + 16, 16), addr: u64(so + 32), size: u64(so + 40), offset: u32(so + 48), flags, type: flags & 0xff });
      }
      m.segments.push(s);
    } else if (cmd === LC.MAIN) { m.entryoff = u64(o + 8); m.stacksize = u64(o + 16); }
    else if (cmd === LC.UNIXTHREAD) {
      // x86_THREAD_STATE64 (flavor 4): rax rbx rcx rdx rdi rsi rbp rsp r8..r15 rip ...
      if (u32(o + 8) === 4) m.entry = u64(o + 16 + 16 * 8);
    } else if (cmd === LC.LOAD_DYLIB || cmd === LC.LOAD_WEAK_DYLIB || cmd === LC.REEXPORT_DYLIB || cmd === LC.LAZY_LOAD_DYLIB || cmd === LC.LOAD_UPWARD_DYLIB) {
      m.dylibs.push(cstr(o + u32(o + 8)));
    } else if (cmd === LC.SYMTAB) symtab = { symoff: u32(o + 8), nsyms: u32(o + 12), stroff: u32(o + 16), strsize: u32(o + 20) };
    else if (cmd === LC.DYLD_CHAINED_FIXUPS) m.chained = { off: u32(o + 8), size: u32(o + 12) };
    else if (cmd === LC.DYLD_INFO || cmd === LC.DYLD_INFO_ONLY) {
      m.dyldInfo = { rebase: [u32(o + 8), u32(o + 12)], bind: [u32(o + 16), u32(o + 20)], weak: [u32(o + 24), u32(o + 28)], lazy: [u32(o + 32), u32(o + 36)] };
    }
    o += size;
  }
  if (symtab) {
    for (let k = 0; k < symtab.nsyms; k++) {
      const e = symtab.symoff + 16 * k;
      m.symbols.push({ name: cstr(symtab.stroff + u32(e)), type: b[e + 4], sect: b[e + 5], desc: d.getUint16(e + 6, true), value: u64(e + 8) });
    }
  }
  m.fixups = m.chained ? chainedFixups(b, d, m) : m.dyldInfo ? dyldInfoFixups(b, m) : { rebases: [], binds: [] };
  return m;
}

/** A library ordinal (1-based into m.dylibs; 0 self, -1 main executable, -2 flat lookup, -3 weak) as a name. */
const libName = (m, ord) => (ord > 0 ? m.dylibs[ord - 1] || `#${ord}` : ord === 0 ? 'self' : ord === -1 ? 'main' : ord === -2 ? 'flat' : 'weak');

/**
 * LC_DYLD_CHAINED_FIXUPS: a dyld_chained_fixups_header, the starts of each segment's chains per page, the
 * imports table. Pointer formats DYLD_CHAINED_PTR_64 (2: a rebase's target is a vmaddr) and
 * DYLD_CHAINED_PTR_64_OFFSET (6: an offset from the image's base); each 8-byte slot is a rebase or a bind,
 * `next` (12 bits) the distance to the following one in 4-byte strides.
 */
function chainedFixups(b, d, m) {
  const base = m.chained.off, u32 = (o) => d.getUint32(o, true), u16 = (o) => d.getUint16(o, true);
  const h = { version: u32(base), starts: u32(base + 4), imports: u32(base + 8), symbols: u32(base + 12), count: u32(base + 16), ifmt: u32(base + 20), sfmt: u32(base + 24) };
  if (h.sfmt !== 0) throw new Error('macho: compressed chained-fixup symbol names are not supported');
  const name = (off) => { let e = base + h.symbols + off; const s = e; while (b[e]) e++; return dec.decode(b.subarray(s, e)); };
  const imports = [];
  for (let i = 0; i < h.count; i++) {
    if (h.ifmt === 1 || h.ifmt === 2) {
      const at = base + h.imports + i * (h.ifmt === 1 ? 4 : 8), v = u32(at);
      const ord = (v & 0xff) > 0xf0 ? (v & 0xff) - 0x100 : v & 0xff;
      imports.push({ lib: libName(m, ord), weak: ((v >>> 8) & 1) === 1, name: name(v >>> 9), addend: h.ifmt === 2 ? d.getInt32(at + 4, true) : 0 });
    } else if (h.ifmt === 3) {
      const at = base + h.imports + i * 16, lo = u32(at), hi = u32(at + 4);
      const o16 = lo & 0xffff, ord = o16 > 0xfff0 ? o16 - 0x10000 : o16;
      imports.push({ lib: libName(m, ord), weak: ((lo >>> 16) & 1) === 1, name: name(hi), addend: u32(at + 8) + d.getInt32(at + 12, true) * TWO32 });
    } else throw new Error(`macho: chained imports format ${h.ifmt}`);
  }
  const rebases = [], binds = [];
  const imageBase = m.segments.find((s) => s.name === '__TEXT')?.vmaddr ?? 0;
  const segCount = u32(base + h.starts);
  for (let si = 0; si < segCount; si++) {
    const off = u32(base + h.starts + 4 + 4 * si);
    if (!off) continue;
    const ss = base + h.starts + off;
    const pageSize = u16(ss + 4), fmt = u16(ss + 6), segOff = u32(ss + 8) + u32(ss + 12) * TWO32, pageCount = u16(ss + 20);
    if (fmt !== 2 && fmt !== 6) throw new Error(`macho: chained pointer format ${fmt} (not x86-64's)`);
    const seg = m.segments[si];
    for (let p = 0; p < pageCount; p++) {
      const start = u16(ss + 22 + 2 * p);
      if (start === 0xffff) continue;
      let at = segOff + p * pageSize + start;                                    // a file offset (segments map file at fileoff)
      for (;;) {
        const lo = u32(at), hi = u32(at + 4);
        const vm = seg.vmaddr + (at - seg.fileoff), next = (hi >>> 19) & 0xfff;
        if (hi >>> 31) {                                                       // bind: ordinal 24, addend 8
          const imp = imports[lo & 0xffffff];
          if (!imp) throw new Error(`macho: bind to import ${lo & 0xffffff} of ${imports.length}`);
          binds.push({ at: vm, name: imp.name, lib: imp.lib, weak: imp.weak, addend: imp.addend + ((lo >>> 24) & 0xff) });
        } else {                                                               // rebase: target 36, high8 8
          const target = lo + (hi & 0xf) * TWO32, high8 = (hi >>> 4) & 0xff;
          if (high8) throw new Error('macho: a rebase with high8 bits');
          rebases.push([vm, fmt === 6 ? imageBase + target : target]);
        }
        if (!next) break;
        at += next * 4;
      }
    }
  }
  return { rebases, binds };
}

/** LC_DYLD_INFO's opcode streams (rebase, bind, weak bind, lazy bind) -> the same { rebases, binds }. */
function dyldInfoFixups(b, m) {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const segAddr = (i) => m.segments[i].vmaddr;
  const uleb = (st) => { let v = 0, s = 1, c; do { c = b[st.p++]; v += (c & 0x7f) * s; s *= 128; } while (c & 0x80); return v; };
  const sleb = (st) => { let v = 0, s = 1, c; do { c = b[st.p++]; v += (c & 0x7f) * s; s *= 128; } while (c & 0x80); if (c & 0x40) v -= s; return v; };
  const rd64 = (vm) => {
    const seg = m.segments.find((s) => vm >= s.vmaddr && vm < s.vmaddr + s.filesize);
    if (!seg) return 0;
    const o = seg.fileoff + (vm - seg.vmaddr); return d.getUint32(o, true) + d.getUint32(o + 4, true) * TWO32;
  };
  const rebases = [], binds = [];
  {
    const [off, size] = m.dyldInfo.rebase, st = { p: off }, end = off + size;
    let addr = 0;
    while (st.p < end) {
      const byte = b[st.p++], op = byte & 0xf0, imm = byte & 0x0f;
      if (op === 0x00) break;                                                   // DONE
      else if (op === 0x10) { /* SET_TYPE_IMM: pointer */ }
      else if (op === 0x20) addr = segAddr(imm) + uleb(st);                     // SET_SEGMENT_AND_OFFSET_ULEB
      else if (op === 0x30) addr += uleb(st);                                   // ADD_ADDR_ULEB
      else if (op === 0x40) addr += imm * 8;                                    // ADD_ADDR_IMM_SCALED
      else if (op === 0x50) for (let i = 0; i < imm; i++) { rebases.push([addr, rd64(addr)]); addr += 8; }
      else if (op === 0x60) { const n = uleb(st); for (let i = 0; i < n; i++) { rebases.push([addr, rd64(addr)]); addr += 8; } }
      else if (op === 0x70) { rebases.push([addr, rd64(addr)]); addr += 8 + uleb(st); }
      else if (op === 0x80) { const n = uleb(st), skip = uleb(st); for (let i = 0; i < n; i++) { rebases.push([addr, rd64(addr)]); addr += 8 + skip; } }
      else throw new Error(`macho: rebase opcode 0x${byte.toString(16)}`);
    }
  }
  const binding = (which, lazy, weakDef) => {
    const [off, size] = m.dyldInfo[which], end = off + size, st = { p: off };
    let addr = 0, name = '', ord = 0, addend = 0, weak = false;
    const bind = () => { binds.push({ at: addr, name, lib: libName(m, ord), addend, weak, lazy, weakDef }); };
    while (st.p < end) {
      const byte = b[st.p++], op = byte & 0xf0, imm = byte & 0x0f;
      if (op === 0x00) { if (!lazy) break; continue; }                         // DONE (lazy streams hold several)
      else if (op === 0x10) ord = imm;                                          // SET_DYLIB_ORDINAL_IMM
      else if (op === 0x20) ord = uleb(st);                                     // SET_DYLIB_ORDINAL_ULEB
      else if (op === 0x30) ord = imm ? (imm | 0xf0) - 0x100 : 0;              // SET_DYLIB_SPECIAL_IMM
      else if (op === 0x40) { weak = (imm & 1) !== 0; let e = st.p; while (b[e]) e++; name = dec.decode(b.subarray(st.p, e)); st.p = e + 1; }
      else if (op === 0x50) { /* SET_TYPE_IMM */ }
      else if (op === 0x60) addend = sleb(st);
      else if (op === 0x70) addr = segAddr(imm) + uleb(st);
      else if (op === 0x80) addr += uleb(st);
      else if (op === 0x90) { bind(); addr += 8; }                              // DO_BIND
      else if (op === 0xa0) { bind(); addr += 8 + uleb(st); }
      else if (op === 0xb0) { bind(); addr += 8 + imm * 8; }
      else if (op === 0xc0) { const n = uleb(st), skip = uleb(st); for (let i = 0; i < n; i++) { bind(); addr += 8 + skip; } }
      else throw new Error(`macho: bind opcode 0x${byte.toString(16)}`);
    }
  };
  binding('bind', false, false);
  binding('lazy', true, false);
  // Weak binds coalesce weak definitions across images; with one image and HLE libraries the program's own
  // definitions stand, so nothing is done for them.
  return { rebases, binds };
}

/** The sections of `m` of section type `type` (S_MOD_INIT_FUNC_POINTERS 9, S_INIT_FUNC_OFFSETS 0x16, ...). */
export const sectionsOfType = (m, type) => m.segments.flatMap((s) => s.sections.filter((x) => x.type === type));
