// link.mjs — a small COFF linker for x86-64 Windows programs of our own (MIRAGE-WIN64's tests): the objects
// Apple's clang makes with -target x86_64-pc-windows-msvc -c, linked into a PE32+ .exe with no C runtime,
// no Microsoft linker and no import library. What it does is what a test program needs, and no more:
//
//   - sections grouped by name before '$' (".text$mn" into .text), in name order, as link.exe groups them;
//     .bss at the end of .data; .pdata kept apart (the exception directory) and .xdata in .rdata;
//     .drectve, .llvm_addrsig, .debug$* and IMAGE_SCN_LNK_REMOVE sections dropped;
//   - COMDAT: the first definition of a name kept, a later section defining it again dropped;
//   - imports: every `__imp_Name` an object refers to is an 8-byte slot of the IAT, in the DLL --dll names
//     for it (kernel32.dll else); a call to `Name` itself gets a thunk `jmp [rip+__imp_Name]` in .text;
//   - relocations ADDR64 (a base relocation DIR64 with it), ADDR32NB (RVA), REL32 to REL32_5; ADDR32 is
//     refused at a base above 4 GB, as link.exe refuses it (/LARGEADDRESSAWARE);
//   - the PE32+ headers: file alignment 200h, sections 1000h, base 140000000h by default (x64's), the import,
//     IAT, exception and base relocation directories.
//
//   node tools/win64/link.mjs -o out.exe [--entry start] [--base 0x140000000] [--subsystem console|windows]
//                             [--dll user32.dll=MessageBoxA,GetDC] a.obj b.obj ...
import { readFileSync, writeFileSync } from 'fs';

const ALIGN_F = 0x200, ALIGN_S = 0x1000;
const up = (v, a) => Math.ceil(v / a) * a;
// The width being linked: 8 for x86-64 objects (PE32+), 4 for i386 ones (PE32: the same sources built for
// MIRAGE-WIN32, the 64-bit build's reference). Set by link() from the objects' machine.
let W = 8;

/** One COFF object: its sections (with bytes and relocations) and its symbols (aux records skipped, indexes kept). */
export function parseCoff(buf, name = 'obj') {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const machine = dv.getUint16(0, true);
  if (machine !== 0x8664 && machine !== 0x14c) throw new Error(`${name}: not an x86-64 or i386 COFF object`);
  const nsec = dv.getUint16(2, true), symPtr = dv.getUint32(8, true), nsym = dv.getUint32(12, true), optSize = dv.getUint16(16, true);
  const strTab = symPtr + nsym * 18;
  const cstr = (at, max) => { let s = ''; for (let i = 0; i < max && b[at + i]; i++) s += String.fromCharCode(b[at + i]); return s; };
  const longName = (raw8) => {                                       // a name of 8 bytes, or /offset into the string table
    if (raw8.startsWith('/')) return cstr(strTab + Number(raw8.slice(1)), 1e4);
    return raw8;
  };
  const sections = [];
  for (let i = 0; i < nsec; i++) {
    const h = 20 + optSize + i * 40;
    const sname = longName(cstr(h, 8)), size = dv.getUint32(h + 16, true), raw = dv.getUint32(h + 20, true);
    const rel = dv.getUint32(h + 24, true), nrel = dv.getUint16(h + 32, true), flags = dv.getUint32(h + 36, true);
    const relocs = [];
    for (let r = 0; r < nrel; r++) { const o = rel + r * 10; relocs.push({ off: dv.getUint32(o, true), sym: dv.getUint32(o + 4, true), type: dv.getUint16(o + 8, true) }); }
    const bss = (flags & 0x80) !== 0;
    sections.push({ name: sname, size, flags, relocs, bytes: bss ? null : b.slice(raw, raw + size), obj: name, index: i + 1 });
  }
  const symbols = [];
  for (let i = 0; i < nsym; i++) {
    const o = symPtr + i * 18;
    const sname = dv.getUint32(o, true) === 0 ? cstr(strTab + dv.getUint32(o + 4, true), 1e4) : cstr(o, 8);
    const s = { name: sname, value: dv.getUint32(o + 8, true), sec: dv.getInt16(o + 12, true), cls: b[o + 16], naux: b[o + 17] };
    symbols[i] = s;
    if (s.naux && s.cls === 3 && s.sec > 0) s.comdat = b[o + 18 + 14];   // a section definition's aux: its COMDAT selection
    i += s.naux;
  }
  return { name, machine, sections, symbols };
}

/** Link `objs` (parseCoff's) into PE32+ bytes. */
export function link(objs, { entry = 'start', base, subsystem = 3, dlls = {} } = {}) {
  W = objs[0].machine === 0x14c ? 4 : 8;
  if (base === undefined) base = W === 8 ? 0x140000000 : 0x400000;
  // i386's C names: _name, stdcall's _name@bytes; the DLL's export is the bare name.
  const undec = (n) => (W === 8 ? n : n.replace(/^_/, '').replace(/@\d+$/, ''));
  const IMP = W === 8 ? '__imp_' : '__imp__';
  if (W === 4) entry = '_' + entry;
  const dllOf = (fn) => { for (const [d, list] of Object.entries(dlls)) if (list.includes(fn)) return d; return 'kernel32.dll'; };
  const keep = (s) => !(s.flags & 0x800) && !s.name.startsWith('.debug') && s.name !== '.drectve' && s.name !== '.llvm_addrsig';
  const groupOf = (s) => {
    const n = s.name.replace(/\$.*/, '');
    if (n === '.bss' || (s.flags & 0x80)) return '.data';
    if (n === '.xdata' || n === '.CRT') return '.rdata';               // .CRT$XL*: the TLS callbacks' array
    return n;
  };
  // Definitions: the first of each external name; a COMDAT section defining one already defined is dropped.
  const defs = new Map(), dropped = new Set();
  for (const o of objs) {
    for (const s of o.symbols) {
      if (!s || s.cls !== 2 || s.sec <= 0) continue;
      const sec = o.sections[s.sec - 1];
      if (defs.has(s.name)) { if (o.symbols.some((t) => t && t.cls === 3 && t.sec === s.sec && t.comdat)) dropped.add(sec); else throw new Error(`duplicate symbol ${s.name}`); continue; }
      defs.set(s.name, { o, s });
    }
  }
  // Output sections, in order; the input sections of each sorted by full name (grouped sections).
  const order = ['.text', '.rdata', '.data', '.pdata'];
  const groups = new Map(order.map((n) => [n, []]));
  for (const o of objs) for (const s of o.sections) {
    if (!keep(s) || dropped.has(s)) continue;
    const g = groupOf(s);
    if (!groups.has(g)) { groups.set(g, []); order.push(g); }
    groups.get(g).push(s);
  }
  // Static TLS: the .tls$ sections, and what the C runtime's tlssup would bring -- _tls_index, the TLS
  // directory, the callbacks' array from .CRT$XLA to a null pointer in .CRT$XLZ (the objects' .CRT$XLB..XLY between).
  const syn = (name, size, g, align = W) => { const sec = { name, size, flags: 0, align, relocs: [], bytes: new Uint8Array(size), obj: null }; groups.get(g).push(sec); return sec; };
  const tls = groups.has('.tls') && groups.get('.tls').length ? {
    xla: syn('.CRT$XLA', 0, '.rdata'), xlz: syn('.CRT$XLZ', W, '.rdata'), index: syn('.data$tls_index', 8, '.data'), dir: syn('.rdata$tls_used', 4 * W + 8, '.rdata'),
  } : null;
  for (const list of groups.values()) list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  // Imports: __imp_ names, and plain names no object defines that an import can stand for (a thunk each).
  const imports = new Map();                                          // fn -> { dll, iat (rva), thunk (rva) }
  const wantThunk = new Set();
  for (const o of objs) for (const s of o.sections) for (const r of s.relocs) {
    const t = o.symbols[r.sym];
    if (t.sec !== 0 || t.cls !== 2) continue;
    if (t.name.startsWith(IMP)) imports.set(undec(t.name.slice(IMP.length - (W === 4 ? 1 : 0))), null);
    else if (!defs.has(t.name) && t.name !== (W === 8 ? '_tls_index' : '__tls_index') && t.name !== '__tls_array') { imports.set(undec(t.name), null); wantThunk.add(undec(t.name)); }
  }
  // Lay out: each input section at its offset in its group (16-byte aligned), thunks at the end of .text,
  // the import tables at the end of .rdata.
  const place = new Map(), headerSize = 0x400;
  let rva = ALIGN_S;
  const out = [];
  const thunkSize = 8;                                                // FF 25 rel32, padded
  for (const g of order) {
    const list = groups.get(g);
    let off = 0;
    // Each input section at its own alignment (IMAGE_SCN_ALIGN_*: bits 20-23), 16 bytes when it names none: the
    // .CRT$XL* arrays of pointers must follow one another with no gap, or the callbacks end at the gap.
    const alignOf = (s) => s.align || (((s.flags >>> 20) & 15) ? 1 << (((s.flags >>> 20) & 15) - 1) : 16);
    for (const s of list) { off = up(off, alignOf(s)); place.set(s, { g, off }); off += s.size; }
    const sec = { name: g, rva, off: 0, size: off, list, extra: null };
    if (g === '.text' && wantThunk.size) { off = up(off, 16); sec.thunks = off; off += wantThunk.size * thunkSize; }
    if (g === '.rdata' && imports.size) { off = up(off, 16); sec.imports = off; off += importSize(imports, dllOf); }
    sec.size = off;
    if (!off) continue;
    out.push(sec);
    rva = up(rva + off, ALIGN_S);
  }
  for (const sec of out) for (const s of sec.list) place.get(s).rva = sec.rva + place.get(s).off;
  // The import directory: descriptors, then per DLL its lookup table, its address table, its name; the
  // hint/name entries after.
  const text = out.find((s) => s.name === '.text'), rdata = out.find((s) => s.name === '.rdata');
  const imp = imports.size ? buildImports(imports, dllOf, rdata.rva + rdata.imports) : null;
  if (wantThunk.size) [...wantThunk].forEach((fn, i) => { imports.get(fn).thunk = text.rva + text.thunks + i * thunkSize; });
  // Symbol addresses.
  const symRva = (o, t) => {
    if (t.sec > 0) { const s = o.sections[t.sec - 1], p = place.get(s); if (!p) throw new Error(`${t.name}: in a dropped section`); return p.rva + t.value; }
    if (t.name.startsWith(IMP)) return imports.get(undec(t.name.slice(IMP.length - (W === 4 ? 1 : 0)))).iat;
    if (t.name === (W === 8 ? '_tls_index' : '__tls_index') && tls && !defs.has(t.name)) return place.get(tls.index).rva;
    const d = defs.get(t.name);
    if (d) return symRva(d.o, d.s);
    if (imports.has(undec(t.name))) return imports.get(undec(t.name)).thunk;
    throw new Error(`undefined symbol ${t.name}`);
  };
  // The image.
  const relocEnd = rva;
  const fixups = [];                                                  // RVAs of DIR64 fixups
  const image = new Uint8Array(relocEnd + 0x10000), dv = new DataView(image.buffer);
  for (const sec of out) for (const s of sec.list) {
    const at = place.get(s).rva;
    if (s.bytes) image.set(s.bytes, at);
    for (const r of s.relocs) {
      const t = s.obj && objs.find((o) => o.name === s.obj).symbols[r.sym], S = t.name === "__tls_array" ? 0 : symRva(objs.find((o) => o.name === s.obj), t), P = at + r.off;
      if (W === 4 && t.name === '__tls_array') { dv.setUint32(P, dv.getUint32(P, true) + 0x2c, true); continue; }   // an absolute symbol: fs:[2Ch]
      if (W === 4) {                                                  // i386: DIR32, DIR32NB, REL32, SECREL
        if (r.type === 6) { dv.setUint32(P, dv.getUint32(P, true) + base + S, true); fixups.push(P); continue; }
        if (r.type === 7) { dv.setUint32(P, dv.getUint32(P, true) + S, true); continue; }
        if (r.type === 0x14) { dv.setInt32(P, dv.getInt32(P, true) + S - (P + 4), true); continue; }
        if (r.type !== 11) throw new Error(`i386 relocation type ${r.type} (${t.name}) not handled`);
      }
      switch (r.type) {
        case 1: { const v = dv.getUint32(P, true) + dv.getUint32(P + 4, true) * 2 ** 32 + base + S; dv.setUint32(P, v % 2 ** 32, true); dv.setUint32(P + 4, Math.floor(v / 2 ** 32), true); fixups.push(P); break; }
        case 2: if (base + S >= 2 ** 32) throw new Error(`ADDR32 to ${t.name} at a base above 4 GB`); dv.setUint32(P, dv.getUint32(P, true) + base + S, true); break;
        case 3: dv.setUint32(P, dv.getUint32(P, true) + S, true); break;
        case 4: case 5: case 6: case 7: case 8: case 9: dv.setInt32(P, dv.getInt32(P, true) + S - (P + 4 + (r.type - 4)), true); break;
        case 11: {                                                    // SECREL: from the start of the target's output section
          const sec = out.find((q) => S >= q.rva && S < q.rva + Math.max(q.size, 1));
          dv.setUint32(P, dv.getUint32(P, true) + S - sec.rva, true); break;
        }
        default: throw new Error(`relocation type ${r.type} (${t.name}) not handled`);
      }
    }
  }
  // A thunk: jmp [rip+IAT] (x64), jmp [IAT] (i386, an absolute address: a fixup).
  if (text && text.thunks !== undefined) for (const fn of wantThunk) {
    const a = imports.get(fn).thunk; image[a] = 0xff; image[a + 1] = 0x25; image[a + 6] = 0xcc; image[a + 7] = 0xcc;
    if (W === 8) dv.setInt32(a + 2, imports.get(fn).iat - (a + 6), true); else { dv.setUint32(a + 2, base + imports.get(fn).iat, true); fixups.push(a + 2); }
  }
  if (imp) image.set(imp.bytes, rdata.rva + rdata.imports);
  // IMAGE_TLS_DIRECTORY64: StartAddressOfRawData, EndAddressOfRawData, AddressOfIndex, AddressOfCallBacks (VAs,
  // fixed up when the image moves), SizeOfZeroFill 0, Characteristics 0.
  if (tls) {
    const tsec = out.find((q) => q.name === '.tls'), d = place.get(tls.dir).rva;
    [tsec.rva, tsec.rva + tsec.size, place.get(tls.index).rva, place.get(tls.xla).rva].forEach((r, i) => {
      const v = base + r; dv.setUint32(d + W * i, v % 2 ** 32, true); if (W === 8) dv.setUint32(d + 8 * i + 4, Math.floor(v / 2 ** 32), true); fixups.push(d + W * i);
    });
  }
  // .reloc: blocks by page, DIR64 (type 10) entries, padded to 4 bytes.
  const pages = new Map();
  for (const f of fixups.sort((a, b) => a - b)) { const p = f & ~0xfff; if (!pages.has(p)) pages.set(p, []); pages.get(p).push(f & 0xfff); }
  const relocBytes = [];
  for (const [p, list] of pages) {
    const n = list.length + (list.length & 1), blk = new DataView(new ArrayBuffer(8 + n * 2));
    blk.setUint32(0, p, true); blk.setUint32(4, 8 + n * 2, true);
    list.forEach((o, i) => blk.setUint16(8 + i * 2, (W === 8 ? 0xa000 : 0x3000) | o, true));   // DIR64, or HIGHLOW
    relocBytes.push(...new Uint8Array(blk.buffer));
  }
  if (relocBytes.length) { out.push({ name: '.reloc', rva: relocEnd, size: relocBytes.length, list: [] }); image.set(relocBytes, relocEnd); }
  const d = defs.get(entry);
  if (!d) throw new Error(`no entry point ${entry}`);
  return writePE(image, out, { base, entry: symRva(d.o, d.s), subsystem, imp, pdata: out.find((s) => s.name === '.pdata'), headerSize,
    tls: tls ? { rva: place.get(tls.dir).rva, size: 4 * W + 8 } : null });
}

function importSize(imports, dllOf) {
  const byDll = groupImports(imports, dllOf);
  let n = (byDll.size + 1) * 20;
  for (const [dll, fns] of byDll) n += 2 * (fns.length + 1) * W + up(dll.length + 1, 2) + fns.reduce((k, f) => k + up(2 + f.length + 1, 2), 0);
  return n;
}
function groupImports(imports, dllOf) {
  const byDll = new Map();
  for (const fn of imports.keys()) { const dll = dllOf(fn); if (!byDll.has(dll)) byDll.set(dll, []); byDll.get(dll).push(fn); }
  return byDll;
}
/** The import tables at RVA `at`; fills imports' iat RVAs. Returns { bytes, rva, size, iat, iatSize }. */
function buildImports(imports, dllOf, at) {
  const byDll = groupImports(imports, dllOf);
  const b = new Uint8Array(importSize(imports, dllOf)), dv = new DataView(b.buffer);
  let o = (byDll.size + 1) * 20;
  const ilt = new Map(), iat = new Map();
  for (const [dll, fns] of byDll) { ilt.set(dll, o); o += (fns.length + 1) * W; }
  const iatStart = o;
  for (const [dll, fns] of byDll) { iat.set(dll, o); fns.forEach((fn, i) => { imports.set(fn, { iat: at + o + i * W }); }); o += (fns.length + 1) * W; }
  const iatEnd = o;
  let i = 0;
  for (const [dll, fns] of byDll) {
    const name = o; for (let k = 0; k < dll.length; k++) b[o + k] = dll.charCodeAt(k); o = up(o + dll.length + 1, 2);
    fns.forEach((fn, j) => {
      const hn = o; for (let k = 0; k < fn.length; k++) b[o + 2 + k] = fn.charCodeAt(k); o = up(o + 2 + fn.length + 1, 2);
      for (const t of [ilt.get(dll), iat.get(dll)]) dv.setUint32(t + j * W, at + hn, true);
    });
    dv.setUint32(i * 20, at + ilt.get(dll), true); dv.setUint32(i * 20 + 12, at + name, true); dv.setUint32(i * 20 + 16, at + iat.get(dll), true);
    i++;
  }
  return { bytes: b, rva: at, size: (byDll.size + 1) * 20, iat: at + iatStart, iatSize: iatEnd - iatStart };
}

function writePE(image, secs, { base, entry, subsystem, imp, pdata, headerSize, tls }) {
  let fileOff = headerSize;
  for (const s of secs) { s.raw = fileOff; s.rawSize = up(s.size, ALIGN_F); fileOff += s.rawSize; }
  const sizeImage = up(secs[secs.length - 1].rva + secs[secs.length - 1].size, ALIGN_S);
  const f = new Uint8Array(fileOff), dv = new DataView(f.buffer);
  f[0] = 0x4d; f[1] = 0x5a; dv.setUint32(0x3c, 0x40, true);
  const pe = 0x40, opt = pe + 24;
  dv.setUint32(pe, 0x4550, true);
  const optSize = W === 8 ? 0xf0 : 0xe0, D = W === 8 ? 112 : 96;                // the data directories' offset
  dv.setUint16(pe + 4, W === 8 ? 0x8664 : 0x14c, true); dv.setUint16(pe + 6, secs.length, true);
  dv.setUint16(pe + 20, optSize, true); dv.setUint16(pe + 22, W === 8 ? 0x22 : 0x102, true);   // executable; large address aware, or 32-bit
  dv.setUint16(opt, W === 8 ? 0x20b : 0x10b, true);                                // PE32+ or PE32
  const sizeOf = (n) => secs.filter((s) => s.name === n).reduce((k, s) => k + s.rawSize, 0);
  dv.setUint32(opt + 4, sizeOf('.text'), true);
  dv.setUint32(opt + 16, entry, true);
  dv.setUint32(opt + 20, (secs.find((s) => s.name === '.text') || secs[0]).rva, true);
  if (W === 8) { dv.setUint32(opt + 24, base % 2 ** 32, true); dv.setUint32(opt + 28, Math.floor(base / 2 ** 32), true); }
  else { dv.setUint32(opt + 24, (secs.find((s) => s.name !== '.text') || secs[0]).rva, true); dv.setUint32(opt + 28, base, true); }   // BaseOfData, ImageBase
  dv.setUint32(opt + 32, ALIGN_S, true); dv.setUint32(opt + 36, ALIGN_F, true);
  dv.setUint16(opt + 40, W === 8 ? 6 : 4, true); dv.setUint16(opt + 48, W === 8 ? 6 : 4, true);   // OS and subsystem: 6.0 (x64's least), 4.0
  dv.setUint32(opt + 56, sizeImage, true); dv.setUint32(opt + 60, headerSize, true);
  dv.setUint16(opt + 68, subsystem, true); dv.setUint16(opt + 70, W === 8 ? 0x8160 : 0x8140, true);   // (high-entropy VA,) dynamic base, NX, TS aware
  // Stack and heap reserve and commit: 64-bit fields in PE32+, 32-bit in PE32; then LoaderFlags, NumberOfRvaAndSizes.
  [0x100000, 0x1000, 0x100000, 0x1000].forEach((v, i) => dv.setUint32(opt + 72 + i * W, v, true));
  dv.setUint32(opt + D - 4, 16, true);
  const dir = (i, r, n) => { dv.setUint32(opt + D + i * 8, r, true); dv.setUint32(opt + D + 4 + i * 8, n, true); };
  if (imp) { dir(1, imp.rva, imp.size); dir(12, imp.iat, imp.iatSize); }
  if (pdata) dir(3, pdata.rva, pdata.size);
  if (tls) dir(9, tls.rva, tls.size);
  const reloc = secs.find((s) => s.name === '.reloc');
  if (reloc) dir(5, reloc.rva, reloc.size);
  const FLAGS = { '.text': 0x60000020, '.rdata': 0x40000040, '.data': 0xc0000040, '.pdata': 0x40000040, '.reloc': 0x42000040, '.tls': 0xc0000040 };
  secs.forEach((s, i) => {
    const h = opt + optSize + i * 40;
    for (let k = 0; k < Math.min(8, s.name.length); k++) f[h + k] = s.name.charCodeAt(k);
    dv.setUint32(h + 8, s.size, true); dv.setUint32(h + 12, s.rva, true);
    // .data's .bss tail is not in the file: its raw size stops at the last initialized byte's alignment.
    dv.setUint32(h + 16, s.rawSize, true); dv.setUint32(h + 20, s.raw, true);
    dv.setUint32(h + 36, FLAGS[s.name] ?? 0x40000040, true);
    f.set(image.subarray(s.rva, s.rva + s.size), s.raw);
  });
  return f;
}

// The command line.
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*\//, '/'))) {
  const a = process.argv.slice(2), opts = { dlls: {} }, files = [];
  let outPath = 'a.exe';
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '-o') outPath = a[++i];
    else if (a[i] === '--entry') opts.entry = a[++i];
    else if (a[i] === '--base') opts.base = Number(a[++i]);
    else if (a[i] === '--subsystem') opts.subsystem = a[++i] === 'windows' ? 2 : 3;
    else if (a[i] === '--dll') { const [d, list] = a[++i].split('='); opts.dlls[d.toLowerCase()] = list.split(','); }
    else files.push(a[i]);
  }
  const objs = files.map((p) => parseCoff(readFileSync(p), p));
  writeFileSync(outPath, link(objs, opts));
}
