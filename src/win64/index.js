// index.js — MIRAGE-WIN64 (docs/notes/win64.md): a 64-bit Windows program (PE32+, x86-64) on cpu64, every
// DLL it imports made here (dll64.js) and answered by MIRAGE-WIN32's JavaScript (src/win32/api.js): none of
// Microsoft's code, none of Wine's.
//
// Stage 1: one thread, a console program. The process lives in a MIRAGE-LINUX address space (src/linux.js's
// page map, as linux64.js's programs do), below 2 GB, so every pointer the program hands an API is one the
// Win32 HLE's 32-bit accessors (x.r32, x.str, x.write) can follow unchanged:
//   - the image at its own base when that is below 2 GB, else moved to 400000h by its base relocations
//     (an x64 linker's default base is 140000000h, above 4 GB; /DYNAMICBASE images carry the relocations);
//   - the DLLs made here at Windows XP's bases (src/win32's BASES), their stubs `mov r10, rcx; mov eax, id;
//     syscall; ret`;
//   - the TEB at GS (gs:[30h] its own address, gs:[60h] the PEB), the PEB with its loader lists in their
//     64-bit layout (LDR_DATA_TABLE_ENTRY's DllBase at 30h), the process parameters;
//   - the stack below 130000h, RSP at the entry 8 below a 16-byte boundary (a return address into
//     kernel32's ExitThread, as BaseThreadInitThunk's call leaves it).
// A call into a stub: the x64 convention's arguments -- RCX (in R10 at the trap), RDX, R8, R9, then the stack
// above the 32-byte shadow space ([RSP+28h] at the trap: the stub's return address is at [RSP]); floats and
// doubles in XMM0-3 by position -- decoded by the function's own signature (i u p f d, as for Win32), and
// its result in RAX (or XMM0 for a double).
import { CPU64 } from '../cpu64/cpu.js';
import { LxMemory } from '../cpu64/linux64.js';
import { PageFault } from '../cpu64/memory.js';
import { HLE_BASE } from '../hle/elfso.js';
import { hleDispatch } from '../hle/index.js';
import { BASES } from '../win32/index.js';
import { makeDll64 } from './dll64.js';
import { peHeader64, mapImage64, relocate64, readImports64, readExports64 } from './pe64.js';
import { adapt64, abi64, with64 } from './abi.js';
import { makeHeap, HEAP_BASE } from '../win32/heap.js';
import { win64Threads } from './threads.js';
import { threadCalls } from '../win32/threadcalls.js';
import { captureCpu, KI_REC, REC } from './seh.js';

const PAGE = 0x1000, TWO32 = 4294967296;
export const STOP = -1;                                            // a RIP no instruction has: the run's end
const LOW_LIMIT = 0x7fff0000;                                       // what a pointer of the process stays below
const REBASE = 0x00400000;                                          // where an image linked above that goes
const TEB = 0x7ffdc000, PEB = 0x7ffdf000;                           // TEB64 is 1838h bytes: two pages
const STACK_TOP = 0x130000, STACK_RESERVE = 0x100000;

/** Whether `b` is a 64-bit Windows program. */
export const isWin64 = (b) => peHeader64(b) !== null;

/**
 * Load the PE32+ `exe` into `lx` (installLinux's, on `machine`) with the API tables `apis` (win32Apis()'s, or
 * [{ dll, fns: { name: [sig, fn, opts?] } }]). `opts`: path, args, backend, engine ('interp' | 'rec'), x87.
 * Returns { cpu, x, win, modules, run(max) }: run executes until the process ends or `max` instructions retire,
 * and answers 'exit' or 'limit' -- or 'wait' on the wall clock (lx.realTime) when every thread waits.
 */
export function loadPE64(lx, machine, exe, { path = 'C:\\hello.exe', args = '', apis = [], backend = {}, engine = 'interp', x87, readFile = null } = {}) {
  const h = peHeader64(exe);
  if (!h) throw new Error('mirage-win64: not a PE32+ x86-64 executable');
  lx.prepareSpace();
  const enc = new TextEncoder();
  const say = (t) => { if (lx.onOutput) lx.onOutput(2, enc.encode(`mirage-win64: ${t}\n`)); };
  readFile = readFile || apis.readFile || null;                    // the program's own DLLs, from its disk
  const rdU32 = (va) => { const b = lx.rdBytes(va, 4); return (b[0] | b[1] << 8 | b[2] << 16 | b[3] << 24) >>> 0; };
  const w32 = (va, v) => lx.wrBytes(va, Uint8Array.of(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255));
  const w64 = (va, v) => { w32(va, v % TWO32); w32(va + 4, Math.floor(v / TWO32)); };
  const w16 = (va, v) => lx.wrBytes(va, Uint8Array.of(v & 255, (v >>> 8) & 255));
  const io = {
    map: (va, bytes) => { lx.mapRange(va & ~0xfff, va + Math.max(bytes.length, 1), true); lx.wrBytes(va, bytes); },
    r32: rdU32, w32, str: (va) => lx.rdStr(va),
  };

  // ---- the image: at its base below 2 GB, else moved there --------------------------------------------
  const fits = (a) => a >= 0x10000 && a + h.sizeImage <= LOW_LIMIT;
  const base = fits(h.base) ? h.base : REBASE;
  lx.lazy.push([base, base + h.sizeImage]);
  mapImage64(io, exe, h, base);
  relocate64(io, h, base);

  // ---- the heap: Win32's (src/win32/heap.js), its blocks 16-byte aligned as x64's HeapAlloc gives them ----
  const { heapAlloc, heapFree, heapSize } = makeHeap(lx, base, h.sizeImage, { unit: 16, who: 'mirage-win64' });
  const ustr = (s) => { const p = heapAlloc(2 * s.length + 2); const b = new Uint8Array(2 * s.length + 2); for (let i = 0; i < s.length; i++) b[2 * i] = s.charCodeAt(i) & 255, b[2 * i + 1] = s.charCodeAt(i) >> 8; lx.wrBytes(p, b); return { p, len: 2 * s.length }; };
  const unicodeString = (at, s) => { const u = ustr(s); w16(at, u.len); w16(at + 2, u.len + 2); w64(at + 8, u.p); };   // UNICODE_STRING64

  // ---- the stack, the TEB and the PEB -------------------------------------------------------------------
  lx.lazy.push([STACK_TOP - STACK_RESERVE, STACK_TOP]);
  lx.mapRange(STACK_TOP - 0x4000, STACK_TOP, true);
  lx.mapRange(TEB, PEB + PAGE, true);
  w64(TEB + 0x00, 0); w64(TEB + 0x08, STACK_TOP); w64(TEB + 0x10, STACK_TOP - STACK_RESERVE);   // NT_TIB: no SEH chain on x64; StackBase, StackLimit
  w64(TEB + 0x30, TEB);                                               // NtTib.Self
  w64(TEB + 0x40, 0x100); w64(TEB + 0x48, 0x104);                     // ClientId: process, thread
  w64(TEB + 0x60, PEB);                                               // ProcessEnvironmentBlock
  w64(PEB + 0x10, base);                                              // ImageBaseAddress
  const ldr = heapAlloc(0x58);                                        // PEB_LDR_DATA64
  w32(ldr, 0x58); w32(ldr + 4, 1);
  w64(PEB + 0x18, ldr);
  const heads = [ldr + 0x10, ldr + 0x20, ldr + 0x30];                 // load, memory, initialisation order
  for (const hd of heads) { w64(hd, hd); w64(hd + 8, hd); }
  const link = (head, e) => { const lastA = rdU32(head + 8); w64(e, head); w64(e + 8, lastA); w64(lastA, e); w64(head + 8, e); };
  const params = heapAlloc(0x400);                                    // RTL_USER_PROCESS_PARAMETERS64
  w32(params, 0x400); w32(params + 4, 0x400); w32(params + 8, 1);     // MaximumLength, Length, NORMALIZED
  unicodeString(params + 0x60, path);                                 // ImagePathName
  unicodeString(params + 0x70, `"${path}"${args ? ' ' + args : ''}`); // CommandLine
  w64(PEB + 0x20, params);
  w64(PEB + 0x30, HEAP_BASE);                                         // ProcessHeap
  w32(PEB + 0x118, 5); w32(PEB + 0x11c, 1); w16(PEB + 0x120, 2600);   // OSMajorVersion 5.1 (XP's, Win32's), build 2600
  w32(PEB + 0x124, 2);                                                // OSPlatformId: VER_PLATFORM_WIN32_NT

  const modules = new Map();
  const addEntry = (mod, full, short, { init = true } = {}) => {     // LDR_DATA_TABLE_ENTRY64
    const e = heapAlloc(0x100);
    w64(e + 0x30, mod.base); w64(e + 0x38, mod.entry || 0); w32(e + 0x40, mod.size);
    unicodeString(e + 0x48, full); unicodeString(e + 0x58, short);
    w32(e + 0x68, init ? 0x80004 : 0x4000); w16(e + 0x6c, 0xffff);   // Flags, LoadCount
    link(heads[0], e); link(heads[1], e + 0x10);
    if (init) link(heads[2], e + 0x20);
    mod.ldrEntry = e;
  };

  // ---- the DLLs made here: their functions, by id -------------------------------------------------------
  const table = [], images = new Map(), dataInits = [];
  for (const api of apis) {
    const fns = Object.entries(with64(api.dll, api.fns)).map(([name, [sig, fn, opt = {}]]) => {
      const [s64, f64] = adapt64(name, sig, fn);                       // its x64 argument list, where it differs (abi.js)
      table.push({ name: `${api.dll}!${name}`, sig: s64, fn: f64 });
      return { name: opt.noName ? null : name, ordinal: opt.ordinal, id: table.length - 1, data: !!opt.data, size: opt.size || 0, keepEax: !!opt.keepEax };
    });
    images.set(api.dll.toLowerCase(), { name: api.dll, fns });
  }
  let dllNext = 0x60000000;
  const load = (name) => {
    let key = name.toLowerCase().replace(/^.*[\\/]/, '');
    if (!/\.[a-z0-9]+$/.test(key)) key += '.dll';
    if (modules.has(key)) return modules.get(key);
    const img = images.get(key);
    if (!img) return loadFile(key, /^[a-z]:\\/i.test(name) ? name : null);   // a DLL of the program's own, from its disk
    const mb = BASES[key] || (dllNext += 0x100000);
    const d = makeDll64(img.name, img.fns, mb);
    io.map(mb, d.bytes);
    img.fns.forEach((f, i) => { if (f.data) dataInits.push(f.size ? { at: d.exports.get(f.name), fn: table[f.id].fn, inPlace: true } : { at: mb + 0x1000 + i * 16, fn: table[f.id].fn }); });
    const mod = { name: img.name, base: mb, size: d.bytes.length, exports: d.exports, byOrdinal: d.byOrdinal };
    modules.set(key, mod);
    addEntry(mod, `C:\\WINDOWS\\system32\\${img.name}`, img.name);
    return mod;
  };
  const exeMod = { name: path.replace(/^.*\\/, ''), base, size: h.sizeImage, entry: base + h.entry, ...readExports64(io, h, base) };
  addEntry(exeMod, path, exeMod.name, { init: false });
  load('ntdll.dll'); load('kernel32.dll');

  // ---- the imports: each IAT slot bound to its stub, or to a stub that names a function not made yet ----
  let missingAt = 0, missingEnd = 0;
  const missing = (what) => {
    if (missingAt + 16 > missingEnd) { missingAt = missingEnd || 0x5ff00000; missingEnd = missingAt + PAGE; lx.mapRange(missingAt, missingEnd, true); }
    table.push({ name: what, sig: '', fn: () => { throw new Error(`mirage-win64: ${what} is called and not made yet`); } });
    const at = missingAt; missingAt += 16;
    const v = (HLE_BASE + table.length - 1) >>> 0;
    lx.wrBytes(at, Uint8Array.of(0x49, 0x89, 0xca, 0xb8, v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24, 0x0f, 0x05, 0xc3));
    return at;
  };
  /** Bind the imports of the image at `at` (headers `ih`): each DLL loaded (made here, or the program's own). */
  const bindImports = (at, ih) => {
    const unresolved = [];
    for (const { dll, fns } of readImports64(io, ih, at)) {
      const mod = load(dll);
      if (!mod) { unresolved.push(`${dll} (the whole DLL)`); continue; }
      for (const f of fns) {
        const what = `${dll}!${f.name ?? '#' + f.ordinal}`;
        const to = (f.name !== undefined ? mod.exports.get(f.name) : mod.byOrdinal.get(f.ordinal)) || missing(what);
        w64(f.slot, to);
      }
    }
    if (unresolved.length) throw new Error(`mirage-win64: not made here: ${unresolved.join(', ')}`);
  };
  /*
   * A DLL of the program's own, from its disk (`readFile`): mapped below 2 GB from 50000000h (moved there by its
   * base relocations), its exports read, its imports bound -- its own DLLs loaded first, so `loaded` holds them
   * in the order their DllMains must run. A DLL whose imports are not all here does not load (null), as on
   * Windows. Its TLS directory, if any, gets the next TLS index.
   */
  let ownNext = 0x50000000;
  const loaded = [];
  const loadFile = (key, full) => {
    const img = readFile && readFile(key), ih = img && peHeader64(img);
    if (!ih) return null;
    const size = (ih.sizeImage + 0xffff) & ~0xffff, at = ownNext; ownNext += size;
    lx.lazy.push([at, at + size]);
    mapImage64(io, img, ih, at);
    relocate64(io, ih, at);
    const mod = { name: key, path: full || `C:\\${key}`, base: at, size, entry: ih.entry ? at + ih.entry : 0, ...readExports64(io, ih, at), file: true, init: !!ih.entry };
    modules.set(key, mod);
    addEntry(mod, mod.path, key);
    try { bindImports(at, ih); } catch (e) {
      modules.delete(key);
      say(`${key} not loaded: ${e.message.replace(/^mirage-win64: /, '')}`);
      return null;
    }
    mod.tls = addTls(at, ih);
    loaded.push(mod);
    return mod;
  };
  /*
   * Static TLS (__declspec(thread)): IMAGE_TLS_DIRECTORY64 -- StartAddressOfRawData, EndAddressOfRawData,
   * AddressOfIndex, AddressOfCallBacks (VAs, 8 bytes each), SizeOfZeroFill. Each module with one gets the next
   * index (the program 0), written where its directory says, and the thread a copy of its template, whose
   * address goes in the array at TEB+58h (ThreadLocalStoragePointer) by index. Its callbacks,
   * void cb(PVOID module, DWORD reason, PVOID), run before the entry point (below).
   */
  const tlsMods = [];
  const r64 = (a) => rdU32(a) + rdU32(a + 4) * TWO32;
  function addTls(at, ih) {
    const d = ih.dirs[9];
    if (!d || !d.rva || d.size < 40) return null;
    const t = at + d.rva, start = r64(t), end = r64(t + 8), index = r64(t + 16), cbs = r64(t + 24), zero = rdU32(t + 32);
    if (index) w32(index, tlsMods.length);
    const block = heapAlloc(Math.max(16, end - start + zero));
    if (end > start) lx.wrBytes(block, lx.rdBytes(start, end - start));
    if (zero) lx.wrBytes(block + (end - start), new Uint8Array(zero));
    const callbacks = [];
    for (let a = cbs; a && r64(a); a += 8) callbacks.push(r64(a));
    const m = { base: at, block, callbacks, start, end, zero };          // the template, for the threads made later
    tlsMods.push(m);
    return m;
  }
  const exeTls = addTls(base, h);
  bindImports(base, h);
  modules.set(exeMod.name.toLowerCase(), exeMod);

  // ---- the CPU, and the calls into JavaScript ------------------------------------------------------------
  const mem = new LxMemory(lx, machine.mem.u8);
  const c = new CPU64(mem, { engine, x87 });
  c.gsBase = TEB;
  const win = {
    base, path, args, modules, load, heapAlloc, heapFree, heapSize, peb: PEB, teb: TEB, x64: true, loaded,
    made: (name) => images.has(name.toLowerCase().replace(/^.*[\\/]/, '')),
    proc: (mod, name) => (typeof name === 'number' ? mod.byOrdinal.get(name) : mod.exports.get(name)) || 0,
    moduleAt: (b) => [...modules.values()].find((m) => m.base === b) || null,
    moduleHolding: (a) => [...modules.values()].find((m) => a >= m.base && a < m.base + m.size) || null,
    stackHolding: (a) => (a >= STACK_TOP - STACK_RESERVE && a < STACK_TOP ? { base: STACK_TOP - STACK_RESERVE, top: STACK_TOP } : null),
    say,
  };
  // Threads (src/win64/threads.js): CreateThread's, each with its TEB, stack and TLS; linux.js switches them.
  const k32 = modules.get('kernel32.dll').exports;
  win.quiet = new Set();                                               // DisableThreadLibraryCalls' modules
  const threads = win64Threads({ lx, c, mem, teb: TEB, peb: PEB, tlsMods, heapAlloc, w64, exitThread: k32.get('ExitThread') || 0,
    notify: () => threadCalls(win, base, exeTls) });
  win.createThread = threads.createThread; win.threadEnding = threads.threadEnding;
  const x = hleDispatch(lx, machine.mem, machine.cpu, table, backend);
  x.win = win; x.cpu64 = c;
  x.abi = abi64(x, c);
  for (const d of dataInits) { if (d.inPlace) { d.fn(x, d.at); continue; } const v = d.fn(x); w64(d.at, typeof v === 'number' ? v >>> 0 : 0); }   // sized ones filled in place

  let skew = 0;                                                        // guest time moved on while the thread waited
  let blockRun = 0;                                                    // waits in a row: all the threads wait when it passes their count
  let paused = null;                                                   // the SYSCALL a wait on the wall clock stopped the run at
  const tick = () => { machine.cpu.cycles = c.instret + skew; };
  const ARG_REGS = [10, 2, 8, 9];                                     // RCX (moved to R10 by the stub), RDX, R8, R9
  c.onSyscall = (cpu) => {
    const id = (cpu.rl[0] >>> 0) - HLE_BASE, f = table[id];
    if (!f) throw new Error(`mirage-win64: SYSCALL ${cpu.rl[0] >>> 0} at ${(cpu.rip - 2).toString(16)}, not a stub's`);
    const sig = f.sig, rsp = cpu.get64(4), args = [];
    // The four register arguments into the shadow space the caller left for them: a variadic function's
    // arguments (printf's) then lie in memory one slot each, as x.abi.argAt reads them.
    for (let i = 0; i < 4; i++) { x.w32(rsp + 8 + 8 * i, cpu.rl[ARG_REGS[i]]); x.w32(rsp + 12 + 8 * i, cpu.rh[ARG_REGS[i]]); }
    for (let i = 0; i < sig.length; i++) {
      const t = sig[i];
      if (i < 4) {
        if (t === 'f') args.push(cpu.xf32[4 * i]);
        else if (t === 'd') args.push(cpu.xf64[2 * i]);
        else if (t === 'L') args.push(cpu.get64(ARG_REGS[i]));        // a 64-bit integer by value (LARGE_INTEGER, SIZE_T)
        else args.push(t === 'i' ? cpu.rl[ARG_REGS[i]] : cpu.rl[ARG_REGS[i]] >>> 0);
      } else {
        const at = rsp + 0x28 + 8 * (i - 4);
        if (t === 'f') args.push(x.f32(at));
        else if (t === 'd') args.push(x.f64(at));
        else if (t === 'L') args.push(x.r32(at) + (x.r32(at + 4) | 0) * TWO32);
        else args.push(t === 'i' ? x.r32(at) | 0 : x.r32(at));
      }
    }
    tick();
    if (backend.trace) backend.trace(f.name, args);
    const sw = lx.switches;
    lx.waitOn = null;
    const r = f.fn(x, ...args);
    mem.flush();                                                       // the call may have mapped or released pages
    if (lx.done) { cpu.rip = STOP; return; }
    if (lx.switches !== sw) { blockRun = 0; return; }                  // ExitThread: the next thread's registers are in
    if (r === lx.BLOCK) {                                              // it waits: the SYSCALL again on its next turn
      cpu.rip -= 2;
      if (lx.procs.length && ++blockRun <= lx.procs.length && lx.yieldTo()) return;   // another thread runs meanwhile
      blockRun = 0;                                                    // every thread waits
      // On the wall clock (the page's): the run stops at the SYSCALL and the machine's loop gives the time back
      // (machine.blocked), as linux64.js does -- SwapBuffers' wait for the next frame retried the call without
      // end, reading the clock each time, and Bunker Era 64k drew one frame a second.
      if (lx.realTime) { paused = cpu.rip; cpu.rip = STOP; machine.blocked = true; return; }
      const w = lx.firstWake();                                        // else the clock on to the first deadline
      if (w !== Infinity && w > lx.mono()) skew += Math.ceil((w - lx.mono()) * (machine.cyclesPerSecond || 1e8));
      return;
    }
    blockRun = 0; lx.wake = null;                                      // a wait's deadline is its own
    if (lx.yieldAfter) { lx.yieldAfter = false; if (lx.procs.length) { setResult(cpu, r); lx.yieldTo(); return; } }   // Sleep(0)
    setResult(cpu, r);
  };
  /** An API's result into RAX (a double into XMM0; { eax, edx } a 64-bit one; undefined: RAX as it is). */
  const setResult = (cpu, r) => {
    if (r && typeof r === 'object') {
      if ('st0' in r && r.f32) { cpu.xf32[0] = r.st0; cpu.xf32[1] = 0; cpu.xf64[1] = 0; }   // a float: XMM0's low 32 bits
      else if ('st0' in r) { cpu.xf64[0] = r.st0; cpu.xf64[1] = 0; }  // a double: XMM0
      if ('edx' in r) { cpu.rl[0] = r.eax | 0; cpu.rh[0] = r.edx | 0; }
      return;
    }
    if (r === undefined) return;                                       // void: RAX as the stub left it
    if (r < 0) { cpu.rl[0] = r | 0; cpu.rh[0] = -1; }                  // INVALID_HANDLE_VALUE, -1: sign-extended
    else if (r >= TWO32) cpu.set64(0, r);
    else { cpu.rl[0] = r | 0; cpu.rh[0] = 0; }
  };

  // ---- the entry point: RSP 8 below a 16-byte boundary, on a return into ExitThread ------------------------
  const exitT = modules.get('kernel32.dll').exports.get('ExitThread') || modules.get('kernel32.dll').exports.get('ExitProcess') || 0;
  let sp = STACK_TOP - 0x100;
  sp -= 8; w64(sp, exitT);
  c.set64(4, sp);
  c.set64(3, PEB); c.set64(1, PEB);                                    // RCX, RBX: the PEB, as RtlUserThreadStart's
  c.set64(2, base + h.entry);                                          // RDX: the entry point
  c.rip = base + h.entry;
  // Before the entry point, as Windows' loader: each DLL of the program's own, in `loaded`'s order, its TLS
  // callbacks then its DllMain(module, DLL_PROCESS_ATTACH, non-null: loaded with the program); then the
  // program's own TLS callbacks. A stub of code made here makes the calls, then jumps to the entry point.
  const tlsArray = heapAlloc(8 * Math.max(2, tlsMods.length));
  tlsMods.forEach((m, i) => w64(tlsArray + 8 * i, m.block));
  w64(TEB + 0x58, tlsArray);
  const calls = [];
  for (const m of loaded) {
    for (const cb of m.tls ? m.tls.callbacks : []) calls.push([cb, m.base, 0]);
    if (m.entry) calls.push([m.entry, m.base, 1]);
    m.init = false;
  }
  for (const cb of exeTls ? exeTls.callbacks : []) calls.push([cb, base, 0]);
  if (calls.length) {
    const code = [0x48, 0x83, 0xec, 0x28];                                       // sub rsp, 28h: the shadow space, RSP 16-aligned
    const imm64 = (v) => { for (let i = 0; i < 8; i++) code.push(Math.floor(v / 2 ** (8 * i)) & 255); };
    for (const [fn, mod, reserved] of calls) {
      code.push(0x48, 0xb9); imm64(mod);                                          // mov rcx, module
      code.push(0xba, 1, 0, 0, 0, 0x41, 0xb8, reserved, 0, 0, 0);                 // mov edx, DLL_PROCESS_ATTACH; mov r8d, reserved
      code.push(0x48, 0xb8); imm64(fn); code.push(0xff, 0xd0);                    // mov rax, fn; call rax
    }
    code.push(0x48, 0x83, 0xc4, 0x28, 0x48, 0xb8); imm64(base + h.entry); code.push(0xff, 0xe0);   // add rsp, 28h; jmp entry
    const at = heapAlloc(code.length);
    lx.wrBytes(at, Uint8Array.from(code));
    c.rip = at;
  }
  lx.done = false; lx.status = 0; lx.signal = 0;
  lx.exe = path;

  /*
   * A fault (#PF, #DE, #UD, #GP, INT3) becomes an exception, as Windows makes it: the CONTEXT of the faulting
   * instruction and its EXCEPTION_RECORD on the stack below RSP, RSP at the CONTEXT, and ntdll's
   * KiUserExceptionDispatcher entered (src/win64/seh.js). A fault while one is being dispatched again and again
   * (the stack gone, a handler faulting itself) ends the process as before.
   */
  let faults = 0, faultAt = -1;
  const ki = modules.get('ntdll.dll').exports.get('KiUserExceptionDispatcher') || 0;
  const raiseFault = (e) => {
    const rsp = c.get64(4), rip = c.rip;
    faults = rip === faultAt ? faults + 1 : 0; faultAt = rip;
    const top = r64(c.gsBase + 8), low = r64(c.gsBase + 0x10);         // the thread's stack, by its TEB
    if (!ki || faults > 64 || !(rsp - 0x800 >= low && rsp <= top)) return false;
    const pf = e instanceof PageFault;
    const code = pf ? 0xc0000005 : e.vector === 0 ? 0xc0000094 : e.vector === 6 ? 0xc000001d : e.vector === 3 ? 0x80000003 : 0xc0000005;
    const params = pf ? [e.code & 0x10 ? 8 : e.write ? 1 : 0, e.addr ?? 0] : code === 0xc0000005 ? [0, 0xffffffff] : [];
    const at = Math.floor((rsp - KI_REC - REC - 0x40) / 16) * 16;
    captureCpu(x, c, at, rip, rsp);
    const rec = at + KI_REC;
    x.write(rec, new Uint8Array(REC)); w32(rec, code); w64(rec + 0x10, rip); w32(rec + 0x18, params.length);
    params.forEach((v, i) => w64(rec + 0x20 + 8 * i, v));
    c.set64(4, at); c.rip = ki;
    return true;
  };
  const run = (max = 1e10) => {
    const end = c.instret + max;
    while (!lx.done && c.rip !== STOP && c.instret < end) {
      try { c.run(STOP, Math.min(lx.procs.length ? 1e5 : 1e6, end - c.instret)); } catch (e) {
        if ((e instanceof PageFault || (e && e.vector !== undefined)) && raiseFault(e)) continue;
        if (e instanceof PageFault || (e && e.vector !== undefined)) { win.say(`fault at ${c.rip.toString(16)}: ${e.message}`); lx.exitProcess(0xc0000005); break; }
        throw e;
      }
      tick();
      if (paused !== null) { c.rip = paused; paused = null; return 'wait'; }   // every thread waits on the wall clock: run again later
      // The clock's preemption (linux.js's): a thread that computes without waiting gives way after its quantum.
      if (lx.procs.length && !lx.done && c.rip !== STOP) { const s = lx.switches; machine.preempt(); if (lx.switches !== s) blockRun = 0; }
    }
    return lx.done ? 'exit' : 'limit';
  };
  return { cpu: c, x, win, modules, run, base };
}
