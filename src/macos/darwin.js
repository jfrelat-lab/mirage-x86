// macos/darwin.js — x86-64 macOS command-line programs (Mach-O) on cpu64, their libSystem made in JavaScript.
//
// As Win32 is done (src/win32): no Apple code is loaded. dyld, libSystem and the shared cache stay on the
// Mac; the program's own image is mapped, its rebases applied, and every symbol it imports from a dylib is
// bound to a 16-byte stub that traps into JavaScript:
//
//   mov r10, rcx        ; SYSCALL overwrites RCX, the fourth argument
//   mov eax, MAGIC + id ; the function's id (src/macos/libsystem.js has the functions by name)
//   syscall
//   ret
//
// The trap goes through linux64's system call path (src/cpu64/linux64.js: k.X gets one entry per id, numbers no
// Linux call has), so a function that waits (read on a pipe, waitpid) answers BLOCK and is retried as a
// Linux call is, and the process model under it -- MIRAGE-LINUX's file system, fds, pipes, processes, the
// clock -- is src/linux.js's. The address space is lx's too, below 4 GB: the image (PIE; every x86-64 macOS
// executable since 10.7) slid from 0x100000000 to PIE_BASE, libSystem's stubs and data at LIB, the heap from
// mmap.
//
// A function that calls back into the program (qsort's comparison, atexit's handlers, the initializers and
// main itself) is a generator: it yields { fn, args } and the dispatcher sets the call up -- arguments in
// registers, a return address into the CONT stub -- and runs the program; the CONT stub traps, the
// generator goes on with the result. Its frames are kept per thread.
//
// Per address space (lx.vm), libSystem's own state (the heap's lists, stdio's buffers, atexit's handlers) is a
// plain object (`x.st()`), copied for a fork's child so that each process goes on with its own.

import { CPU64 } from '../cpu64/cpu.js';
import { SYSCALL_NAMES } from '../cpu64/linux64.js';
import { PageFault } from '../cpu64/memory.js';
import { parseMachO, isMachO64, sectionsOfType } from './macho.js';
import { makeLibSystem } from './libsystem.js';

const PAGE = 0x1000, TWO32 = 4294967296;
const PIE_BASE = 0x10000000;                         // where the image's __TEXT goes (linux64's static PIE base)
export const LIB = 0x3f000000;                       // libSystem: stubs, then data (below linux64's scratch page)
const STUBS = LIB, STUB_MAX = 0x1000;                 // 16 bytes per id
const SPECIAL = LIB + 0x10000;                        // CONT, TLV, START, MAIN_RET, native stubs
const DATA = LIB + 0x20000, DATA_END = LIB + 0x800000;
const STACK_TOP = 0xc0000000, STACK_SIZE = 0x40000;
const LX_SCRATCH = 0x3ff00000;                       // linux64.js's SCRATCH
export const MAGIC = 0x4d430000;                      // RAX of a libSystem trap: MAGIC + id

/** Ids by name, the same in every machine of this module (traces name them in SYSCALL_NAMES). */
const IDS = new Map();
const idOf = (name) => {
  let id = IDS.get(name);
  if (id === undefined) {
    id = IDS.size;
    if (id >= STUB_MAX) throw new Error('macos: too many libSystem functions');
    IDS.set(name, id); SYSCALL_NAMES[MAGIC + id] = name;
  }
  return id;
};
const CONT = idOf('(cont)'), TLV = idOf('(tlv)'), START = idOf('(start)'), MAIN_RET = idOf('(main returned)');

/** The special stubs' addresses. */
const SP = { cont: SPECIAL, tlv: SPECIAL + 0x10, start: SPECIAL + 0x20, mainRet: SPECIAL + 0x30, ret: SPECIAL + 0x40 };

const stubBytes = (id) => [0x49, 0x89, 0xca, 0xb8, ...le32(MAGIC + id), 0x0f, 0x05, 0xc3];
/** Bytes as a byte string, one char per byte (TextDecoder's 'latin1' is windows-1252). */
const latin1 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 0x2000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x2000)); return s; };
function le32(v) { return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]; }

/**
 * MIRAGE-LINUX `lx` with linux64's `k` (installLinux64's) runs Mach-O programs too: lx.load (the first program,
 * an execve's) loads a Mach-O here, anything else as before. Returns { load(bytes, argv, envp), x }.
 * `opts`: { x87, engine } as linux64's.
 */
export function installMacOS(lx, machine, k, opts = {}) {
  const u8 = machine.mem.u8, mem = k.mem, X = k.X, KEEP = k.KEEP, BLOCK = lx.BLOCK;
  if (!X || !k.syscall) throw new Error('macos: linux64 does not expose its call table');

  // ---- guest memory, as libSystem's functions see it; a bad pointer faults (SIGSEGV), as it would in libSystem ----
  const phys = (a, w) => { const p = lx.phys(a); if (p < 0 || !(a >= 0 && a < TWO32)) throw new PageFault(a, w); return p; };
  const x = {
    lx, k, machine, KEEP, BLOCK, u8, LIB,
    r8: (a) => mem.r8(a), r16: (a) => mem.r16(a), r32: (a) => mem.r32(a) >>> 0, i32: (a) => mem.r32(a) | 0,
    r64: (a) => (mem.r32(a) >>> 0) + mem.r32(a + 4) * TWO32,                 // as a number (exact below 2^53; negative above 2^63)
    r64u: (a) => (mem.r32(a) >>> 0) + (mem.r32(a + 4) >>> 0) * TWO32,
    w8: (a, v) => mem.w8(a, v), w16: (a, v) => mem.w16(a, v), w32: (a, v) => mem.w32(a, v | 0),
    w64: (a, v) => {
      if (typeof v === 'bigint') { mem.w32(a, Number(BigInt.asUintN(32, v)) | 0); mem.w32(a + 4, Number(BigInt.asUintN(32, v >> 32n)) | 0); return; }
      mem.w32(a, v % TWO32 | 0); mem.w32(a + 4, Math.floor(v / TWO32) | 0);
    },
    f64: (a) => { const t = new DataView(new ArrayBuffer(8)); t.setInt32(0, mem.r32(a), true); t.setInt32(4, mem.r32(a + 4), true); return t.getFloat64(0, true); },
    wf64: (a, d) => { const t = new DataView(new ArrayBuffer(8)); t.setFloat64(0, d, true); mem.w32(a, t.getInt32(0, true)); mem.w32(a + 4, t.getInt32(4, true)); },
    /** `n` bytes at `a`, a copy. */
    bytes: (a, n) => {
      const out = new Uint8Array(n);
      for (let i = 0; i < n;) { const take = Math.min(n - i, PAGE - ((a + i) & 0xfff)), p = phys(a + i, false); out.set(u8.subarray(p, p + take), i); i += take; }
      return out;
    },
    write: (a, b) => {
      for (let i = 0; i < b.length;) {
        const take = Math.min(b.length - i, PAGE - ((a + i) & 0xfff)), v = (a + i) >>> 12;
        const pg = lx.pages.get(v); if (pg && !pg.write) throw new PageFault(a + i, true);
        const p = phys(a + i, true); u8.set(b.subarray(i, i + take), p); i += take;
      }
      dropCode(a, b.length);
    },
    fill: (a, v, n) => {
      for (let i = 0; i < n;) { const take = Math.min(n - i, PAGE - ((a + i) & 0xfff)), p = phys(a + i, true); u8.fill(v, p, p + take); i += take; }
      dropCode(a, n);
    },
    /** memmove: through a copy, so overlap is right either way. */
    copy: (d, s, n) => { if (n > 0) x.write(d, x.bytes(s, n)); },
    strlen: (a) => {
      let n = 0;
      for (;;) {
        const p = phys(a + n, false), end = p + (PAGE - ((a + n) & 0xfff)), z = u8.subarray(p, end).indexOf(0);   // this page only: a search from p goes on through the RAM
        if (z >= 0) return n + z;
        n += end - p;
      }
    },
    /** Where the byte c is in the C string at `a`, read no further; -1 when the string ends first. */
    strchr: (a, c) => {
      for (let at = a; ;) {
        const p = phys(at, false), b = u8.subarray(p, p + PAGE - (at & 0xfff)), i = b.indexOf(c), z = b.subarray(0, i < 0 ? b.length : i).indexOf(0);
        if (z >= 0) return -1;
        if (i >= 0) return at + i;
        at += b.length;
      }
    },
    /** The C string at `a` as a byte string (one char per byte); at most `max` bytes. */
    str: (a, max = Infinity) => {
      let n = 0; if (max === Infinity) n = x.strlen(a); else while (n < max && mem.r8(a + n)) n++;
      return latin1(x.bytes(a, n));
    },
    putStr: (a, s, nul = true) => { const b = new Uint8Array(s.length + (nul ? 1 : 0)); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); x.write(a, b); },
    bytesOf: (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; },
    latin1: (b) => latin1(b),
  };
  const dropCode = (a, n) => { const c = k.cpu; if (c && n > 0 && a < c.codeHi && a + n > c.codeLo) c.smc(a, n); };

  // ---- the kernel: linux64's x86-64 calls by number ----
  /** A Linux x86-64 call (`n`, arguments as numbers, negative ones too): the result, -errno, or BLOCK. */
  x.sys = (n, ...v) => {
    const a = v.map((y) => (typeof y === 'bigint' ? Number(BigInt.asUintN(32, y)) : y % TWO32 >>> 0));
    const r = X[n](a, (i) => (typeof v[i] === 'bigint' ? Number(v[i]) : v[i]));
    k.mem.flush();
    return r;
  };

  // ---- libSystem's data: a bump allocator in LIB's data pages (never freed: statics), per address space ----
  x.data = (n, align = 16) => {
    const s = x.st(), a = Math.ceil(s.dataNext / align) * align;
    s.dataNext = a + n; if (s.dataNext > DATA_END) throw new Error('macos: libSystem data full');
    return a;
  };
  x.scratch = 0;                                     // set at load: a 64 KiB buffer for the kernel calls' bytes

  // ---- per address space state ----
  const states = new Map();
  x.st = () => states.get(lx.vm);
  x.forkState = (fromVm) => { const s = states.get(fromVm); if (s) states.set(lx.vm, structuredClone(s)); };

  // ---- the functions ----
  const lib = makeLibSystem(x);
  const unimplemented = (name) => (A) => {
    k.unimplemented.set(name, (k.unimplemented.get(name) || 0) + 1);
    x.writeFd(2, `mirage: libSystem's ${name} is not implemented\n`);
    return x.sys(62, lx.tgid ?? lx.pid, 6);                                  // SIGABRT, as an unresolved symbol would end it
  };

  /** Per thread: the generators waiting for a call into the program to return, [{ gen, rsp }]. */
  const frames = new Map();
  const framesOf = () => { let f = frames.get(lx.pid); if (!f) frames.set(lx.pid, f = []); return f; };

  /** The arguments of the call being answered (SysV x86-64): integer i, double j, the stack beyond. */
  const argsOf = (c) => {
    const regs = [7, 6, 2, 10, 8, 9], rsp = c.get64(4);
    const raw = (i) => (i < 6 ? [c.rl[regs[i]], c.rh[regs[i]]] : [mem.r32(rsp + 8 + 8 * (i - 6)), mem.r32(rsp + 12 + 8 * (i - 6))]);
    const A = {
      cpu: c, rsp,
      i: (n) => raw(n)[0] | 0,                                              // int
      u: (n) => raw(n)[0] >>> 0,                                            // unsigned int
      p: (n) => { const [lo, hi] = raw(n); return hi * TWO32 + (lo >>> 0); },   // a pointer or long, as a number
      L: (n) => { const [lo, hi] = raw(n); return (BigInt(hi) << 32n) | BigInt(lo >>> 0); },   // long long, exact
      d: (j) => c.xf64[2 * j],                                          // double in XMM j (lane 0)
      /** A variadic argument reader after `ni` integer and `nf` double fixed arguments. */
      va: (ni, nf) => {
        let gi = ni, fi = nf, stack = rsp + 8 + 8 * Math.max(0, ni - 6);
        const slot = () => { const lo = mem.r32(stack), hi = mem.r32(stack + 4); stack += 8; return [lo, hi]; };
        return vaReader(() => (gi < 6 ? raw(gi++) : slot()), () => (fi < 8 ? c.xf64[2 * fi++] : x.f64((stack += 8) - 8)));
      },
      /** A va_list at `ap`: { gp_offset, fp_offset, overflow_arg_area, reg_save_area }. */
      vaList: (ap) => {
        let gp = x.r32(ap), fp = x.r32(ap + 4), over = x.r64(ap + 8);
        const save = x.r64(ap + 16);
        const gpNext = () => { if (gp < 48) { const a = save + gp; gp += 8; return [mem.r32(a), mem.r32(a + 4)]; } const a = over; over += 8; return [mem.r32(a), mem.r32(a + 4)]; };
        const fpNext = () => { if (fp < 176) { const a = save + fp; fp += 16; return x.f64(a); } const a = over; over += 8; return x.f64(a); };
        return vaReader(gpNext, fpNext);
      },
    };
    return A;
  };
  const vaReader = (gpNext, fpNext) => ({
    int: (size, signed) => {
      const [lo, hi] = gpNext();
      const v = (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);
      const bits = size * 8;
      return signed ? BigInt.asIntN(bits, v) : BigInt.asUintN(bits, v);
    },
    ptr: () => { const [lo, hi] = gpNext(); return (hi >>> 0) * TWO32 + (lo >>> 0); },
    dbl: () => fpNext(),
    str: (p, max) => x.str(p, max === undefined ? Infinity : max),
    store: (p, size, n) => { if (size === 1) x.w8(p, n); else if (size === 2) x.w16(p, n); else if (size === 4) x.w32(p, n); else x.w64(p, n); },
  });

  /** A result into RAX (a number or BigInt), XMM0 (`{ d }`), RAX:RDX (`{ q, q2 }`), or KEEP. */
  const result = (c, r) => {
    if (r === undefined) return 0;
    if (typeof r === 'number' || r === KEEP || r === BLOCK) return r;
    if (typeof r === 'bigint') { c.rl[0] = Number(BigInt.asIntN(32, r)); c.rh[0] = Number(BigInt.asIntN(32, r >> 32n)); return KEEP; }
    if (typeof r === 'object' && 'd' in r) { c.xf64[0] = r.d; c.x32[2] = 0; c.x32[3] = 0; return KEEP; }
    throw new Error('macos: a function returned ' + String(r));
  };

  /** Step generator `gen` with `v`: done, its result; a call request, set up (RIP the function, return to CONT). */
  const drive = (c, gen, v, rsp) => {
    const res = gen.next(v);
    if (res.done) return res.value === BLOCK ? (() => { throw new Error('macos: a generator answered BLOCK'); })() : result(c, res.value);
    const q = res.value;
    framesOf().push({ gen, rsp });
    const regs = [7, 6, 2, 1, 8, 9];
    (q.args || []).forEach((v2, i) => c.set64(regs[i], typeof v2 === 'bigint' ? Number(v2) : v2));
    (q.fargs || []).forEach((d, i) => { c.xf64[2 * i] = d; });
    c.rl[0] = (q.fargs || []).length; c.rh[0] = 0;
    const sp = Math.floor(rsp / 16) * 16 - 8;
    x.w64(sp, SP.cont);
    c.set64(4, sp);
    c.rip = q.fn;
    return KEEP;
  };
  x.call = (fn, ...args) => ({ fn, args });

  /** The X entry for function `id`: its arguments, its answer (BLOCK, KEEP, a value; a generator driven). */
  const entry = (id, fn) => () => {
    const c = k.cpu, A = argsOf(c);
    const r = fn(A);
    if (r && typeof r.next === 'function') return drive(c, r, undefined, A.rsp);
    return result(c, r);
  };
  X[MAGIC + CONT] = () => {
    const c = k.cpu, f = framesOf().pop();
    if (!f) throw new Error('macos: a return into libSystem that nothing waits for');
    const ret = { i: c.rl[10] | 0, q: c.get64(10), d: c.xf64[0] };          // the CONT stub moved RAX to R10
    c.set64(4, f.rsp);
    return drive(c, f.gen, ret, f.rsp);
  };
  X[MAGIC + TLV] = () => x.tlvAddr(k.cpu.get64(7));
  X[MAGIC + MAIN_RET] = entry(MAIN_RET, (A) => lib.exit(A));                // its stub moved main's EAX to EDI

  /** The address a bind of `name` gets: a function's stub, a datum's address. */
  const resolve = (name) => {
    const n = name.startsWith('_') ? name.slice(1) : name;
    const base = n.replace(/\$.*$/, '');
    if (lib.$data[n] !== undefined || lib.$data[base] !== undefined) return lib.$data[n] ?? lib.$data[base];
    if (n === '_tlv_bootstrap') return SP.tlv;
    if (n === '___chkstk_darwin' || n === 'dyld_stub_binder') return SP.ret;   // the stack grows on demand: nothing to probe
    const fn = lib[n] || lib[base] || unimplemented(n);
    const id = idOf(n);
    if (!X[MAGIC + id] || X[MAGIC + id].fn !== fn) { const e = entry(id, fn); e.fn = fn; X[MAGIC + id] = e; }
    return STUBS + 16 * id;
  };
  x.resolve = resolve;

  /** Load Mach-O `b` as the running process's program (an execve's or the first). */
  const load = (b, argv = ['a.out'], envp = []) => {
    const m = parseMachO(b);
    if (m.entryoff === null) throw new Error('macos: no LC_MAIN (an LC_UNIXTHREAD program needs crt1, not supported)');
    if (!m.pie) throw new Error('macos: not a PIE (MH_PIE): it cannot move below 4 GB');
    const text = m.segments.find((s) => s.name === '__TEXT');
    const slide = PIE_BASE - text.vmaddr;
    lx.prepareSpace();
    const a0 = argv[0] || 'a.out';
    lx.exe = a0.startsWith('/') ? a0 : lx.cwd.replace(/\/$/, '') + '/' + a0;
    let top = 0;
    for (const s of m.segments) {
      if (s.name === '__PAGEZERO' || s.name === '__LINKEDIT' || !s.vmsize) continue;
      const va = s.vmaddr + slide, end = va + s.vmsize;
      lx.mapRange(va, end, true);
      const n = Math.min(s.filesize, s.vmsize);
      for (let i = 0; i < n;) { const take = Math.min(n - i, PAGE - ((va + i) & 0xfff)); u8.set(b.subarray(s.fileoff + i, s.fileoff + i + take), lx.phys(va + i)); i += take; }
      top = Math.max(top, end);
    }
    lx.mapRange(LIB, DATA_END, true);
    lx.mapRange(LX_SCRATCH, LX_SCRATCH + 0x10000, true);                       // linux64's page for re-laid structs
    mem.flush();                                                             // execve: no translation of the old program's pages kept
    lx.brkStart = lx.brk = Math.ceil(top / PAGE) * PAGE;
    // The stubs: every id known so far (more come as binds name them; their pages are LIB's, mapped whole).
    const code = new Uint8Array(0x10000).fill(0xcc);
    for (let id = 0; id < STUB_MAX; id++) code.set(stubBytes(id), 16 * id);
    u8w(STUBS, code);
    u8w(SP.cont, [0x49, 0x89, 0xc2, ...stubBytes(CONT).slice(3)]);          // mov r10, rax: the result, kept from the trap's number
    u8w(SP.tlv, [0x51, 0x41, 0x53, 0xb8, ...le32(MAGIC + TLV), 0x0f, 0x05, 0x41, 0x5b, 0x59, 0xc3]);   // push rcx; push r11; trap; pop r11; pop rcx; ret
    u8w(SP.start, stubBytes(START));
    u8w(SP.mainRet, [0x89, 0xc7, ...stubBytes(MAIN_RET)]);                  // mov edi, eax: exit(main's result)
    u8w(SP.ret, [0xc3]);
    states.set(lx.vm, { dataNext: DATA });
    x.scratch = x.data(0x10000, PAGE);
    lib.$init(m, { argv, envp, slide });                                     // libSystem's data, its state for this process
    // Fixups: rebases slid, binds to the stubs and data.
    const w64 = (a, v) => { const p = lx.phys(a); u8w(a, le32(v % TWO32 >>> 0).concat(le32(Math.floor(v / TWO32)))); return p; };
    for (const [at, target] of m.fixups.rebases) w64(at + slide, target + slide);
    for (const bd of m.fixups.binds) w64(bd.at + slide, resolve(bd.name) + bd.addend);
    // Thread-local variables: each descriptor's key says "this image"; the template is __thread_data + __thread_bss.
    const tlvSects = [...sectionsOfType(m, 0x11), ...sectionsOfType(m, 0x12)];
    if (tlvSects.length) {
      const lo = Math.min(...tlvSects.map((s) => s.addr)), hi = Math.max(...tlvSects.map((s) => s.addr + s.size));
      x.st().tlvTemplate = Array.from(x.bytes(lo + slide, hi - lo));
      for (const s of sectionsOfType(m, 0x13)) for (let d = s.addr + slide; d < s.addr + slide + s.size; d += 24) x.w64(d + 8, 1);
    }
    // Initializers: __mod_init_func's pointers (rebased above), __init_offsets' 32-bit offsets from the image.
    const inits = [];
    for (const s of m.segments.flatMap((g) => g.sections)) {
      if (s.type === 0x9) for (let a = s.addr + slide; a < s.addr + slide + s.size; a += 8) inits.push(x.r64(a));
      if (s.type === 0x16) for (let a = s.addr + slide; a < s.addr + slide + s.size; a += 4) inits.push(text.vmaddr + slide + x.r32(a));
    }
    // The stack: argc, argv, envp, then the "apple" strings (executable_path=), as the kernel leaves it for dyld.
    lx.mapRange(STACK_TOP - STACK_SIZE, STACK_TOP, true); mem.flush();
    let sp = STACK_TOP;
    const pushStrs = (list) => {
      const out = [];
      for (const s of list) { const bb = new TextEncoder().encode(s + '\0'); sp -= bb.length; u8w(sp, bb); out.push(sp); }
      return out;
    };
    const [apple0] = pushStrs(['executable_path=' + lx.exe]);
    const envAddrs = pushStrs([...envp].reverse()).reverse(), argAddrs = pushStrs([...argv].reverse()).reverse();
    const words = [argv.length, ...argAddrs, 0, ...envAddrs, 0, apple0, 0];
    sp = Math.floor((sp - 8 * words.length) / 16) * 16;
    words.forEach((w, i) => x.w64(sp + 8 * i, w));
    const argvAt = sp + 8, envAt = argvAt + 8 * (argv.length + 1), appleAt = envAt + 8 * (envp.length + 1);
    lib.$start({ argc: argv.length, argv: argvAt, envp: envAt, apple: appleAt, progname: a0.replace(/^.*\//, '') });

    const c = new CPU64(mem, { x87: opts.x87, engine: opts.engine });
    if (k.cpu) c.instret = k.cpu.instret;                                    // execve: the machine's count goes on
    k.setCpu(c);
    c.set64(4, sp);
    c.rip = SP.start;
    c.onSyscall = k.syscall;
    mem.flush();
    lx.done = false; lx.status = 0; lx.signal = 0;
    x.startup = { inits, main: text.vmaddr + slide + m.entryoff, argc: argv.length, argv: argvAt, envp: envAt, apple: appleAt };
    return c;
  };
  const u8w = (a, bytes) => { for (let i = 0; i < bytes.length; i++) u8[lx.phys(a + i)] = bytes[i]; };

  // START: the initializers (argc, argv, envp, apple, &ProgramVars as dyld passes them), then main, returning to MAIN_RET.
  X[MAGIC + START] = entry(START, function* (A) {
    const s = x.startup, c = A.cpu, rsp = A.rsp;
    for (const f of s.inits) yield { fn: f, args: [s.argc, s.argv, s.envp, s.apple, 0] };
    c.set64(4, rsp - 8); x.w64(rsp - 8, SP.mainRet);
    c.set64(7, s.argc); c.set64(6, s.argv); c.set64(2, s.envp); c.set64(1, s.apple);
    c.rip = s.main;
    return KEEP;
  });

  // lx.load: a Mach-O here, anything else as before (linux64's ELF64, linux.js's i386).
  const load0 = lx.load;
  lx.load = (b, argv, envp) => (isMachO64(b) ? load(b, argv, envp) : load0(b, argv, envp));
  lx.otherFormat = (b) => isMachO64(b);                                     // execve's format check: a Mach-O runs too
  return { load, x, lib };
}
