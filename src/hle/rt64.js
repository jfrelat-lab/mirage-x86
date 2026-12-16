// rt64.js — a C runtime's leaf functions for x86-64 programs, in JavaScript: libmirage-rt.so, put before every
// library by LD_PRELOAD (machine.hle "rt-64"; tools/linux/run.mjs: MIRAGE_LXHLE64=rt-64). Any program linked
// dynamically, musl's or glibc's, then calls these for memcpy, strlen, __divti3 or floor.
//
// What it is for: the x86-64 HLE interface held to programs whose output a real Linux gave. Each way an
// argument or a result travels is here -- integers, pointers, 128-bit integers in register pairs (RDX:RAX back),
// doubles and floats in XMM registers, a fault inside a call, code written by a call -- and tools/test-x64-elf.mjs
// runs its dynamic programs a second time through it. It is not for speed: a trap costs more than a short
// memcpy, and Node 22's start is no faster with it (measured), so nothing asks for it by default.
//
// The results are the libraries' bit for bit: only functions whose answer is exact are here (no sin or pow,
// where two libms differ in the last bit), and a NaN is SSE's (the operand's, quieted, else the negative default).
import { CpuFault } from '../cpu64/cpu.js';

const PAGE = 4096, M64 = (1n << 64n) - 1n, M128 = (1n << 128n) - 1n;

/** The library for installHLE64; `preload` asks its users to name it in LD_PRELOAD. */
export function rt64() {
  // ---- memory, through the CPU's own accessor: a page fault in here is the program's, at its call -------------
  /** fn(offset in u8, bytes) for each stretch of [a, a+n) inside one page, until it returns true. */
  const spans = (x, a, n, write, fn) => {
    const mem = x.cpu64.mem;
    while (n > 0) { const k = Math.min(n, PAGE - (a % PAGE)); if (fn(mem.p(a, write), k, a)) return; a += k; n -= k; }
  };
  const read = (x, a, n) => {
    const b = new Uint8Array(n), u8 = x.cpu64.mem.u8; let i = 0;
    spans(x, a, n, false, (o, k) => { b.set(u8.subarray(o, o + k), i); i += k; });
    return b;
  };
  const wrote = (x, a, n) => { const c = x.cpu64; if (n > 0 && a < c.codeHi && a + n > c.codeLo) c.smc(a, n); };   // a JIT copies its code so
  const write = (x, a, b) => {
    const u8 = x.cpu64.mem.u8; let i = 0;
    spans(x, a, b.length, true, (o, k) => { u8.set(b.subarray(i, i + k), o); i += k; });
    wrote(x, a, b.length);
  };
  /** Where byte `v` first is in [a, a+n), or -1; no page is read past it. */
  const find = (x, a, n, v) => {
    const u8 = x.cpu64.mem.u8; let at = -1;
    spans(x, a, n, false, (o, k, va) => { const i = u8.subarray(o, o + k).indexOf(v); if (i >= 0) at = va + i; return i >= 0; });
    return at;
  };
  const length = (x, s) => find(x, s, 4294967296 - s, 0) - s;
  const str = (x, s) => read(x, s, length(x, s) + 1);                         // its NUL included
  /** The difference of the first bytes that differ in [p, p+n) and [q, q+n), or 0; at a NUL too if `z`. */
  const compare = (x, p, q, n, z) => {
    const mem = x.cpu64.mem, u8 = mem.u8;
    while (n > 0) {
      const k = Math.min(n, PAGE - (p % PAGE), PAGE - (q % PAGE)), a = mem.p(p, false), b = mem.p(q, false);
      for (let i = 0; i < k; i++) { const d = u8[a + i] - u8[b + i]; if (d || (z && !u8[a + i])) return d; }
      p += k; q += k; n -= k;
    }
    return 0;
  };
  const copy = (x, d, s, n) => { write(x, d, read(x, s, n)); return d; };       // read whole first: memmove's overlaps

  // ---- 128-bit integers: RSI:RDI and RCX:RDX (RCX in R10, the stub's), the result in RDX:RAX --------------------
  const reg = (c, n) => (BigInt(c.rh[n] >>> 0) << 32n) | BigInt(c.rl[n] >>> 0);
  const put = (c, n, v) => { c.rl[n] = Number(v & 0xffffffffn) | 0; c.rh[n] = Number((v >> 32n) & 0xffffffffn) | 0; };
  const bytes16 = (v) => { const b = new Uint8Array(16), d = new DataView(b.buffer); d.setBigUint64(0, v & M64, true); d.setBigUint64(8, (v >> 64n) & M64, true); return b; };
  const wide = (signed, fn) => ['', (x) => {
    const c = x.cpu64, pair = (lo, hi) => { const v = (reg(c, hi) << 64n) | reg(c, lo); return signed ? BigInt.asIntN(128, v) : v; };
    const r = fn(pair(7, 6), pair(2, 10), x) & M128;
    put(c, 0, r & M64); put(c, 2, r >> 64n);
    return x.k.KEEP;
  }];
  const by = (b, x) => { if (b === 0n) throw new CpuFault(0, x.cpu64.rip, 'a 128-bit division by zero'); return b; };   // libgcc's DIV: SIGFPE
  const divmod = (a, b, x) => { const q = a / by(b, x), p = x.cpu64.rl[8] >>> 0; if (p) write(x, p, bytes16(a % b)); return q; };   // the remainder at R8

  // ---- doubles and floats: exact functions, SSE's NaNs --------------------------------------------------------
  const real = (sig, fn) => [sig, (x, ...a) => {
    const v = fn(...a), c = x.cpu64, f = sig[0] === 'f';
    if (v === v) return f ? { xmmf: v } : { xmm: v };
    const i = a.findIndex((t) => t !== t);                                     // the first NaN operand's bits, quieted
    if (f) c.x32[0] = i < 0 ? 0xffc00000 | 0 : c.x32[4 * i] | 0x400000;
    else { c.x32[0] = i < 0 ? 0 : c.x32[4 * i]; c.x32[1] = i < 0 ? 0xfff80000 | 0 : c.x32[4 * i + 1] | 0x80000; }
    return x.k.KEEP;
  }];
  const both = (name, n, fn) => ({ [name]: real('d'.repeat(n), fn), [name + 'f']: real('f'.repeat(n), fn) });

  const fns = {
    memcpy: ['ppu', copy], memmove: ['ppu', copy],
    mempcpy: ['ppu', (x, d, s, n) => copy(x, d, s, n) + n],
    memset: ['piu', (x, d, v, n) => {
      const u8 = x.cpu64.mem.u8;
      spans(x, d, n, true, (o, k) => { u8.fill(v, o, o + k); }); wrote(x, d, n);
      return d;
    }],
    memcmp: ['ppu', (x, p, q, n) => compare(x, p, q, n, false)], bcmp: ['ppu', (x, p, q, n) => compare(x, p, q, n, false)],
    memchr: ['piu', (x, p, v, n) => Math.max(0, find(x, p, n, v & 255))],
    strlen: ['p', length],
    strnlen: ['pu', (x, s, n) => { const e = find(x, s, n, 0); return e < 0 ? n : e - s; }],
    strcmp: ['pp', (x, p, q) => compare(x, p, q, 4294967296, true)],
    strncmp: ['ppu', (x, p, q, n) => compare(x, p, q, n, true)],
    strchr: ['pi', (x, s, v) => { const i = str(x, s).indexOf(v & 255); return i < 0 ? 0 : s + i; }],
    strchrnul: ['pi', (x, s, v) => { const b = str(x, s), i = b.indexOf(v & 255); return s + (i < 0 ? b.length - 1 : i); }],
    strrchr: ['pi', (x, s, v) => { const i = str(x, s).lastIndexOf(v & 255); return i < 0 ? 0 : s + i; }],
    strcpy: ['pp', (x, d, s) => { write(x, d, str(x, s)); return d; }],
    stpcpy: ['pp', (x, d, s) => { const b = str(x, s); write(x, d, b); return d + b.length - 1; }],
    strcat: ['pp', (x, d, s) => { const b = str(x, s); write(x, d + length(x, d), b); return d; }],

    __multi3: wide(true, (a, b) => a * b),
    __divti3: wide(true, (a, b, x) => a / by(b, x)), __modti3: wide(true, (a, b, x) => a % by(b, x)),
    __udivti3: wide(false, (a, b, x) => a / by(b, x)), __umodti3: wide(false, (a, b, x) => a % by(b, x)),
    __divmodti4: wide(true, divmod), __udivmodti4: wide(false, divmod),

    ...both('sqrt', 1, Math.sqrt), ...both('floor', 1, Math.floor), ...both('ceil', 1, Math.ceil), ...both('trunc', 1, Math.trunc),
    ...both('fmod', 2, (a, b) => a % b),
  };
  return { soname: 'libmirage-rt.so', links: [], fns, preload: true };
}

/** The x86-64 libraries of `libs` that ask to come first, as LD_PRELOAD names them ('' if none), installed in `dir`. */
export const preloads = (libs, dir) => libs.filter((l) => l.preload).map((l) => `${dir}/${l.soname}`).join(':');
