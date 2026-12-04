// dll64.js — a 64-bit Windows DLL made for MIRAGE-WIN64 (docs/notes/win64.md): src/win32/dll.js's idea in
// PE32+. A real image as it lies in memory once mapped (headers at its base, one section), whose export
// directory names its functions and whose functions are 16-byte stubs that trap into the JavaScript
// answering them:
//     mov r10, rcx ; mov eax, HLE_BASE + id ; syscall ; ret       (49 89 CA, B8 imm32, 0F 05, C3, CC padding)
// SYSCALL is the trap because no Windows program makes one itself (ntdll does, and there is no ntdll here):
// it overwrites RCX (the first argument, kept in R10 first) and R11, both volatile in the x64 convention.
// The x64 convention has one calling convention, so no stub pops anything: the caller owns its frame.
// A DATA export is an 8-byte variable in its stub's place, its value set by the loader.
import { HLE_BASE } from '../hle/elfso.js';

export const STUB64 = 16;

/** The 16 bytes of the stub that traps with `id`. `keepEax`: `push rax` first instead of keeping RCX -- user32's
 *  return stub (api.js's mirageReturn), entered by a `ret` with what the program's procedure returned in RAX. */
export function stub64(id, keepEax = false) {
  const v = (HLE_BASE + id) >>> 0, imm = [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  if (keepEax) return [0x50, 0xb8, ...imm, 0x0f, 0x05, 0xc3, 0xcc, 0xcc, 0xcc, 0xcc, 0xcc, 0xcc, 0xcc];
  return [0x49, 0x89, 0xca, 0xb8, ...imm, 0x0f, 0x05, 0xc3, 0xcc, 0xcc, 0xcc, 0xcc, 0xcc];
}

/**
 * The image of `name` at `base` (below 4 GB): `fns` is [{ name, ordinal?, id, data? }]. Names are sorted, as
 * GetProcAddress's binary search wants them; ordinals are the given ones, the others numbered after them.
 * Returns { bytes (SizeOfImage long), exports: Map name -> address, byOrdinal: Map ordinal -> address }.
 */
export function makeDll64(name, fns, base) {
  const used = new Set(fns.filter((f) => f.ordinal).map((f) => f.ordinal));
  let next = 1;
  const withOrd = fns.map((f) => { if (f.ordinal) return f; while (used.has(next)) next++; used.add(next); return { ...f, ordinal: next }; });
  const ordBase = withOrd.length ? Math.min(...withOrd.map((f) => f.ordinal)) : 1;
  const nFuncs = withOrd.length ? Math.max(...withOrd.map((f) => f.ordinal)) - ordBase + 1 : 0;
  const named = withOrd.filter((f) => f.name).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const text = 0x1000, stubs = text, dir = stubs + withOrd.length * STUB64;
  const funcs = dir + 40, names = funcs + nFuncs * 4, ords = names + named.length * 4;
  let strs = ords + named.length * 2;
  const strAt = new Map(), nameRva = strs; strs += name.length + 1;
  for (const f of named) { strAt.set(f.name, strs); strs += f.name.length + 1; }
  // A DATA export bigger than its stub (`size`: msvcrt's _iob) lies after the names, zeroed, the loader's to fill.
  const sized = new Map();
  for (const [i, f] of withOrd.entries()) if (f.data && f.size) { strs = (strs + 15) & ~15; sized.set(i, strs); strs += f.size; }
  const size = Math.ceil(strs / 0x1000) * 0x1000;
  const b = new Uint8Array(size), dv = new DataView(b.buffer);
  const put = (at, s) => { for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i); b[at + s.length] = 0; };
  // The headers: MZ, PE at 40h, a PE32+ optional header (F0h bytes).
  b[0] = 0x4d; b[1] = 0x5a; dv.setUint32(0x3c, 0x40, true);
  const pe = 0x40, opt = pe + 24;
  dv.setUint32(pe, 0x4550, true);
  dv.setUint16(pe + 4, 0x8664, true); dv.setUint16(pe + 6, 1, true); dv.setUint16(pe + 20, 0xf0, true);
  dv.setUint16(pe + 22, 0x2022, true);                     // executable, large address aware, DLL
  dv.setUint16(opt, 0x20b, true);                          // PE32+
  dv.setUint32(opt + 4, size - text, true); dv.setUint32(opt + 20, text, true);
  dv.setUint32(opt + 24, base >>> 0, true); dv.setUint32(opt + 28, 0, true);       // ImageBase, 64 bits
  dv.setUint32(opt + 32, 0x1000, true); dv.setUint32(opt + 36, 0x200, true);
  dv.setUint16(opt + 40, 6, true); dv.setUint16(opt + 48, 6, true);
  dv.setUint32(opt + 56, size, true); dv.setUint32(opt + 60, 0x1000, true);
  dv.setUint16(opt + 68, 3, true);
  dv.setUint32(opt + 108, 16, true);                       // NumberOfRvaAndSizes
  dv.setUint32(opt + 112, dir, true); dv.setUint32(opt + 116, strs - dir, true);   // the export directory
  const sec = opt + 0xf0;
  put(sec, '.text');
  dv.setUint32(sec + 8, size - text, true); dv.setUint32(sec + 12, text, true);
  dv.setUint32(sec + 16, size - text, true); dv.setUint32(sec + 20, 0x400, true);
  dv.setUint32(sec + 36, 0xe0000020, true);                // code, execute, read, write (data exports)
  const exports = new Map(), byOrdinal = new Map();
  withOrd.forEach((f, i) => {
    const o = sized.has(i) ? sized.get(i) : stubs + i * STUB64, va = (base + o) >>> 0;
    dv.setUint32(funcs + (f.ordinal - ordBase) * 4, o, true);
    if (f.name) exports.set(f.name, va);
    byOrdinal.set(f.ordinal, va);
    if (!f.data) b.set(stub64(f.id, f.keepEax), o);                   // a variable: 0 until the loader sets it
  });
  dv.setUint32(dir + 12, nameRva, true); dv.setUint32(dir + 16, ordBase, true);
  dv.setUint32(dir + 20, nFuncs, true); dv.setUint32(dir + 24, named.length, true);
  dv.setUint32(dir + 28, funcs, true); dv.setUint32(dir + 32, names, true); dv.setUint32(dir + 36, ords, true);
  put(nameRva, name);
  named.forEach((f, i) => {
    dv.setUint32(names + i * 4, strAt.get(f.name), true);
    dv.setUint16(ords + i * 2, f.ordinal - ordBase, true);
    put(strAt.get(f.name), f.name);
  });
  return { bytes: b, exports, byOrdinal };
}
