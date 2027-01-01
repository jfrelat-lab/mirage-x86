// index.js — the libraries MIRAGE-LINUX makes in JavaScript (ROADMAP O9), put into a program's file
// tree and answered when they are called. A library is { soname, links, fns: { name: [signature, fn] } }:
// makeSharedObject (elfso.js) turns it into a real ELF shared object whose functions trap into
// linux.js's dispatcher with an id, and here that id finds its function, its arguments decoded from the
// caller's stack by the signature — i (int32), u (uint32), p (pointer), f (float), d (double, 8 bytes)
// — as the i386 System V calling convention lays them out. A function gets the context `x`: the guest
// memory accessors (memory.js), the backend (what draws, plays and reads keys), lx, and the waits.
//
// Which JavaScript answers a call is the library's business: today a tracer, which records the calls
// for the tests (src/hle/sdl12.js, gl.js); then PRISM's environment modules (sdl12, gl, glu), the same
// code PRISM's programs call, on MIRAGE's memory.
import { makeSharedObject, HLE_BASE } from './elfso.js';
import { makeSharedObject64, stub64, STUB64 } from './elfso64.js';
import { guestMemory } from './memory.js';

const SIZE = { i: 4, u: 4, p: 4, f: 4, d: 8 };

/**
 * Install `libs` on `lx` with `backend`; returns the files to put in the tree ({ path, bytes, links }).
 * `entries`: glXGetProcAddress and SDL_GL_GetProcAddress answer a stub of the function made in the process
 * (cdecl, as elfso.js's); left out, they answer NULL, as before -- the images that run today were checked so.
 */
export function installHLE(lx, mem, cpu, libs, backend, { dir = '/usr/lib', entries = false } = {}) {
  const table = [];                                        // id -> { name, sig, fn, lib }
  const files = [];
  for (const lib of libs) {
    const names = Object.keys(lib.fns), first = table.length;
    for (const name of names) { const [sig, fn] = lib.fns[name]; table.push({ name, sig, fn, lib }); }
    // A library's own `dir` where the dynamic linker looks for it first (libX11 in /usr/X11R6/lib, which ld.so.cache names).
    const at = lib.dir || dir;
    files.push({ path: `${at}/${lib.soname}`, bytes: makeSharedObject(lib.soname, names, first, lib.native, lib.imports), links: (lib.links || []).map((l) => `${at}/${l}`) });
  }
  const x = hleDispatch(lx, mem, cpu, table, backend);
  if (entries) x.entries = stubsIn(lx, x, STUB32, (id) => { const v = (HLE_BASE + id) >>> 0; return [0xb8, v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24, 0xcd, 0x80, 0xc3]; });
  return files;
}

const STUB32 = 8;
/** x.entries: the address of a stub trapping with `id` (`code(id)`, `size` bytes), made in the process's memory once per address space. */
function stubsIn(lx, m, size, code) {
  const made = new WeakMap();
  return (id) => {
    let s = made.get(lx.pages);
    if (!s) made.set(lx.pages, s = { at: 0, end: 0, by: new Map() });
    if (!s.by.has(id)) {
      if (s.at + size > s.end) { s.at = lx.alloc(0x1000); s.end = s.at + 0x1000; }
      m.write(s.at, Uint8Array.from(code(id)));
      s.by.set(id, s.at); s.at += size;
    }
    return s.by.get(id);
  };
}

/**
 * Answer the stubs' traps on `lx` from `table` (id -> { name, sig, fn }): lx.hle(id) decodes the
 * arguments from the caller's stack by the signature and calls fn(x, ...args). Shared by the ELF
 * libraries above and Win32's DLLs (src/win32), whose stubs trap the same way. Returns the context x.
 */
export function hleDispatch(lx, mem, cpu, table, backend) {
  const m = guestMemory(lx, mem), u8 = mem.u8, dv = mem.dv || new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const x = hleContext(lx, mem, cpu, table, backend, m);
  lx.hle = (id) => {
    const f = table[id];
    if (!f) return -38;                                       // ENOSYS
    // At the INT 80h in the stub, [ESP] is the caller's return address, the arguments follow: read where they lie
    // when they are all in one page, which they nearly always are.
    const sig = f.sig, n = sig.length, args = new Array(n);
    let p = (cpu.reg[4] >>> 0) + 4;
    if (n) {
      let a = (p & 0xfff) + 8 * n <= 0x1000 ? lx.phys(p) : -1;
      if (a >= 0) {
        for (let i = 0; i < n; i++) {
          const c = sig[i];
          if (c === 'd') { args[i] = dv.getFloat64(a, true); a += 8; continue; }
          args[i] = c === 'f' ? dv.getFloat32(a, true) : c === 'i' ? dv.getInt32(a, true) : dv.getUint32(a, true);
          a += 4;
        }
      } else {
        for (let i = 0; i < n; i++) {
          const c = sig[i];
          args[i] = c === 'f' ? m.f32(p) : c === 'd' ? m.f64(p) : c === 'i' ? m.r32(p) | 0 : m.r32(p);
          p += SIZE[c];
        }
      }
    }
    if (backend.trace) backend.trace(f.name, args);
    const fn = f.fn;
    const r = n === 0 ? fn(x) : n === 1 ? fn(x, args[0]) : n === 2 ? fn(x, args[0], args[1]) : n === 3 ? fn(x, args[0], args[1], args[2])
      : n === 4 ? fn(x, args[0], args[1], args[2], args[3]) : fn(x, ...args);
    if (r && typeof r === 'object' && 'st0' in r) {          // a double, returned on the x87 stack
      cpu.ftop = (cpu.ftop - 1) & 7; cpu.fst[cpu.ftop] = r.st0; cpu.focc[cpu.ftop] = 1;
      if ('edx' in r) cpu.reg[2] = r.edx >>> 0;
      return r.eax === undefined ? HLE_BASE + id : r.eax;
    }
    if (r && typeof r === 'object' && 'edx' in r) { cpu.reg[2] = r.edx >>> 0; return r.eax >>> 0; }   // a 64-bit result: EDX:EAX
    // A void function leaves EAX as the stub set it, nonzero as a real library's scratch value is: the
    // 1K intros read it back -- Metatunnel draws glRecti(-eax, -eax, eax, eax) after glColor4ubv.
    return r === undefined ? HLE_BASE + id : r;
  };
  lx.hleTable = table;
  return x;
}

/**
 * The context `x` a library's functions get: guest memory (`m`, guestMemory's), lx, the backend, the CPU,
 * the waits, entry points by name (x.entry: the address x.entries(id) gives, where something sets it).
 */
function hleContext(lx, mem, cpu, table, backend, m) {
  const byName = new Map(table.map((f, id) => [f.name, id]));
  // A name two libraries both define (SDL_RWclose: SDL 1.2's and SDL 2's, in one process for Frozen Bubble) is each
  // library's own when it asks for it by its soname.
  const byLib = new Map(table.map((f, id) => [`${f.lib && f.lib.soname}:${f.name}`, id]));
  const BLOCK = lx.BLOCK;
  let ctx;
  const x = {
    ...m, lx, backend, cpu,
    // The x87's top, for the functions that return a double there (cdecl's rule: sin, cos, pow) or take
    // one there (msvcrt's _CIsin, _ftol).
    st0: () => cpu.fst[cpu.ftop],
    fpop: () => { const v = cpu.fst[cpu.ftop]; cpu.focc[cpu.ftop] = 0; cpu.ftop = (cpu.ftop + 1) & 7; return v; },
    // Wait as a system call waits: until the guest's clock reaches `t` (seconds, lx.mono).
    // A deadline already passed is no longer the wait's: a call that waits again with a new one
    // (GetMessage: 10 ms at a time while nothing comes) sets it, or the clock had nowhere to go and an
    // idle window ran its wait two cycles at a time -- Minesweeper's 5 s, 500 million calls.
    waitUntil: (t) => { const now = lx.mono(); if (now >= t) return 0; if (lx.wake === null || lx.wake <= now) lx.wake = t; return BLOCK; },
    // A sleep's deadline is its thread's: two threads sleeping at once (Cave Story's main loop and its
    // multimedia timer) each wait their own time, not whichever was asked first.
    sleep: (s) => {
      const k = lx.pid; let u = ctx.until.get(k);
      if (u === undefined) ctx.until.set(k, u = lx.mono() + s);
      const r = x.waitUntil(u); if (r !== BLOCK) ctx.until.delete(k); return r;
    },
    // The entry point of a function by name, where the program can call it: glXGetProcAddress.
    entry: (name) => (byName.has(name) && x.entries ? x.entries(byName.get(name)) : 0),
    // A function's id, for code made here that traps into it (sdl-common.js's audio and thread loops); with a
    // soname, that library's function of the name.
    idOf: (name, soname) => (soname && byLib.get(`${soname}:${name}`)) ?? byName.get(name),
  };
  ctx = { until: new Map() };
  return x;
}

/**
 * The x86-64 libraries (elfso64.js) of `libs` for the x86-64 processes of `lx`: their files, as installHLE's,
 * and their traps answered through lx.hle64 (linux64's SYSCALL; lx.x64, its `k`, may come later: the page
 * enables linux64 at the first ELF64 program). The same library tables as i386's, the
 * same signature letters, read as the System V AMD64 convention passes them: i, u, p in RDI RSI RDX RCX(R10)
 * R8 R9 then the stack, f and d in XMM0-7 then the stack, each stack argument an 8-byte slot in order; q, a
 * whole 64-bit integer as a BigInt (JNI's jlong). A result: a number in RAX (a negative one sign-extended), a
 * BigInt all 64 bits of it, `{ xmm: v }` a double in XMM0, `{ xmmf: v }` a float; undefined leaves RAX as the
 * stub set it, as on i386. x.cpu64 is the running CPU64, x.k linux64's.
 * glXGetProcAddress's entry points (x.entries) are stubs made in the process's memory, one per function asked.
 */
export function installHLE64(lx, mem, libs, backend, { dir = '/usr/lib' } = {}) {
  const table = [], files = [];
  for (const lib of libs) {
    const names = Object.keys(lib.fns), first = table.length;
    for (const name of names) { const [sig, fn] = lib.fns[name]; table.push({ name, sig, fn, lib }); }
    const at = lib.dir64 || dir;
    files.push({ path: `${at}/${lib.soname}`, bytes: makeSharedObject64(lib.soname, names, first), links: (lib.links || []).map((l) => `${at}/${l}`) });
  }
  const m = guestMemory(lx, mem);
  const x = hleContext(lx, mem, null, table, backend, m);
  Object.defineProperty(x, 'k', { get: () => lx.x64 });
  Object.defineProperty(x, 'cpu64', { get: () => lx.x64.cpu });
  x.entries = stubsIn(lx, m, STUB64, stub64);                 // glXGetProcAddress's, per address space
  const INT = [7, 6, 2, 10, 8, 9];                              // RDI RSI RDX R10 (the caller's RCX) R8 R9
  lx.hle64 = (id) => {
    const k = lx.x64, f = table[id], c = k.cpu;
    if (!f) return -38;                                         // ENOSYS
    const args = [];
    let gi = 0, fi = 0, sp = c.get64(4) + 8;                    // [RSP]: the return address; the stack arguments above
    for (const t of f.sig) {
      if (t === 'f' || t === 'd') {
        if (fi < 8) { args.push(t === 'f' ? c.xf32[4 * fi] : c.xf64[2 * fi]); fi++; } else { args.push(t === 'f' ? m.f32(sp) : m.f64(sp)); sp += 8; }
      } else {
        if (t === 'q') {
          const lo = gi < 6 ? c.rl[INT[gi]] : m.r32(sp), hi = gi < 6 ? c.rh[INT[gi++]] : m.r32((sp += 8) - 4);
          args.push(BigInt.asIntN(64, (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0))); continue;
        }
        const v = gi < 6 ? c.rl[INT[gi++]] : m.r32((sp += 8) - 8);
        args.push(t === 'i' ? v | 0 : v >>> 0);
      }
    }
    if (backend.trace) backend.trace(f.name, args);
    const r = f.fn(x, ...args);
    if (r === undefined) return HLE_BASE + id;
    if (typeof r === 'bigint') { const v = BigInt.asUintN(64, r); c.rl[0] = Number(v & 0xffffffffn); c.rh[0] = Number(v >> 32n); return k.KEEP; }
    if (typeof r === 'object' && r !== null && ('xmm' in r || 'xmmf' in r)) {
      if ('xmm' in r) c.xf64[0] = r.xmm; else { c.xf32[0] = r.xmmf; c.x32[1] = 0; }
      c.x32[2] = 0; c.x32[3] = 0;
      return k.KEEP;
    }
    return r;                                                   // a number, lx.BLOCK or k.KEEP, as a system call's
  };
  return { files, x, table };
}

/** The bytes a signature's arguments take on the stack: what a stdcall function pops. */
export const argBytes = (sig) => [...sig].reduce((n, c) => n + SIZE[c], 0);
