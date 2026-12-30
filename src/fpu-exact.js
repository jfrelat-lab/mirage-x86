// fpu-exact.js — the 32-bit core's x87 in 80-bit extended precision, an opt-in over src/fpu.js.
//
// The default FPU (src/fpu.js) computes in doubles and imports none of this: a 32-bit machine loads
// cpu64's exact executor (cpu64/x87.js) and the soft-float (f80.js) only when exact mode is asked
// for. The caller imports this module and hands its installer to the machine:
//
//   import { installFPUExact } from './src/fpu-exact.js';
//   new Machine({ cpu: '686', x87: 'exact', fpuExact: installFPUExact });
//
// That machine's recompiler then sends every x87 instruction to cpu.fpuMem/fpuReg (cpu.x87exact), as
// MIRAGE_NOFPUINLINE=1 sends every machine's: an image's machine.x87 asks for it (a musl program: its
// round() adds 2^63 to round, its strtod and dtoa expect the 64-bit significand Linux's x87 computes in).
//
// installFPUExact(cpu) runs right after installFPU(cpu) and wraps the cpu.fpuMem/fpuReg it installed.

import { execX87 } from './cpu64/x87.js';
import { MM0 } from './cpu64/sse.js';
import { f80ToNumber, numberToF80 } from './f80.js';

/**
 * The exact mode: the 80-bit registers live in an adapter `X` that gives cpu64's executor what it
 * reads (fcw, fsw with TOP, ftw, flags, x32 register slots, mem, wr, ea, setReg, fault) over this
 * CPU. Every x87 instruction must reach cpu.fpuMem/fpuReg: the recompiler inlines x87 arithmetic on
 * cpu.fst's doubles unless told not to: cpu.x87exact, set here, tells this machine's. After each
 * instruction the CPU's own view is brought up to date -- ftop, fsw, focc, and cpu.fst holding each
 * register as the nearest double -- so what reads those (the tag word, a thread switch's save) sees
 * the state; a thread switch keeps only the doubles. The forms the exact executor does not model
 * (the transcendentals) run in the double code on cpu.fst and come back as 80-bit values of their
 * double results.
 */
export function installFPUExact(cpu) {
  cpu.x87exact = true;                 // the recompiler inlines x87 arithmetic on doubles otherwise
  const st = cpu.fst, fpuMemD = cpu.fpuMem, fpuRegD = cpu.fpuReg, mem = cpu.mem;
  const UNMODELLED = {};
  const X = {
    fcw: 0x37f, fsw: 0, ftw: 0, x32: new Int32Array((MM0 + 8) * 4),
    get flags() { return cpu.flags; }, set flags(v) { cpu.flags = v; },
    mem: { r16: (a) => mem.r16(a >>> 0), r32: (a) => mem.r32(a >>> 0) | 0 },   // int32, as cpu64's memory gives
    wr(a, bits, lo, hi) {
      a >>>= 0;
      if (bits === 16) mem.w16(a, lo & 0xffff);
      else if (bits === 32) mem.w32(a, lo >>> 0);
      else { mem.w32(a, lo >>> 0); mem.w32((a + 4) >>> 0, hi >>> 0); }
    },
    ea: (op) => op.addr,
    setReg: (n, sz, v) => { cpu.ax = v; },
    fault: () => { throw UNMODELLED; },
  };
  const regOf = (p) => { const o = (MM0 + p) * 4, w = X.x32[o + 2]; return [(w >> 15) & 1, w & 0x7fff, X.x32[o + 1] >>> 0, X.x32[o] >>> 0]; };
  const putReg = (p, [s, e, hi, lo]) => { const o = (MM0 + p) * 4; X.x32[o] = lo | 0; X.x32[o + 1] = hi | 0; X.x32[o + 2] = (s << 15) | e; };
  const pull = () => {                       // the CPU's control and status words, TOP and tags, into X
    X.fcw = cpu.fcw; X.fsw = (cpu.fsw & 0xc7ff) | ((cpu.ftop & 7) << 11);
    let t = 0; for (let p = 0; p < 8; p++) if (cpu.focc[p]) t |= 1 << p;
    X.ftw = t;
  };
  const sync = () => {                       // and back, with each register's double into cpu.fst
    const pcBefore = cpu.fcw & 0x300;
    cpu.fcw = X.fcw; cpu.fsw = X.fsw & 0xc7ff; cpu.ftop = (X.fsw >> 11) & 7;
    for (let p = 0; p < 8; p++) { cpu.focc[p] = (X.ftw >> p) & 1; st[p] = f80ToNumber(...regOf(p)); }
    if (((pcBefore ^ cpu.fcw) & 0x300) && cpu.onFcwPrecChange) cpu.onFcwPrecChange();
  };
  /** An unmodelled form: the double code on cpu.fst, then the registers it changed back to 80 bits. */
  const inDouble = (run) => {
    const before = Float64Array.from(st);
    run();
    for (let p = 0; p < 8; p++) if (!Object.is(st[p], before[p])) putReg(p, numberToF80(st[p]));
    pull();
  };
  const exec = (op, double) => {
    pull();
    try { execX87(X, op); } catch (e) { if (e !== UNMODELLED) throw e; inDouble(double); }
    sync();
  };
  // The environment's 16-bit layout (FLDENV, FNSTENV, FRSTOR, FNSAVE in 16-bit code) is the double code's: cpu64 has only the other.
  const env16 = (op, reg, wide) => !wide && (op === 0xd9 || op === 0xdd) && (reg === 4 || reg === 6);
  // Packed BCD (FBLD, FBSTP) on the 64-bit significand: through a double, an 18-digit integer past 2^53 lost its low
  // digits, and Borland C++'s printf (FRNDINT, then FBSTP of up to 18 digits) printed 1/3 as ...312e-01 for a 387's ...315e-01.
  const fbld = (a) => {
    pull();
    const top = ((X.fsw >> 11) - 1) & 7;
    if ((X.ftw >> top) & 1) return false;     // a stack overflow: the double code's answer
    let n = 0n; for (let i = 8; i >= 0; i--) { const b = mem.r8((a + i) >>> 0); n = n * 100n + BigInt((b >> 4) * 10 + (b & 15)); }
    const sign = mem.r8((a + 9) >>> 0) >> 7, L = n.toString(2).length, m = n === 0n ? 0n : n << BigInt(64 - L);
    putReg(top, [sign, n === 0n ? 0 : 16383 + L - 1, Number(m >> 32n), Number(m & 0xffffffffn)]);
    X.ftw |= 1 << top; X.fsw = (X.fsw & ~0x3800) | (top << 11); sync(); return true;
  };
  const fbstp = (a) => {
    pull();
    const top = (X.fsw >> 11) & 7;
    if (!((X.ftw >> top) & 1)) return false;  // an empty register: the double code's answer
    const [sign, e, hi, lo] = regOf(top), m = (BigInt(hi) << 32n) | BigInt(lo), sh = e - 16383 - 63;
    let n = null;
    if (e !== 0x7fff) {
      if (sh >= 0) n = sh > 64 ? 10n ** 18n : m << BigInt(sh);
      else {
        const k = BigInt(-sh), q = m >> k, rest = m & ((1n << k) - 1n), half = 1n << (k - 1n), rc = (X.fcw >> 10) & 3;
        const up = rest === 0n ? false : rc === 0 ? rest > half || (rest === half && (q & 1n) === 1n) : rc === 1 ? sign === 1 : rc === 2 ? sign === 0 : false;
        n = up ? q + 1n : q; if (rest) X.fsw |= 0x20;   // PE
      }
    }
    if (n === null || n >= 10n ** 18n) {
      X.fsw |= 0x01;                           // IE, and the BCD indefinite
      for (let i = 0; i < 7; i++) mem.w8((a + i) >>> 0, 0);
      mem.w8((a + 7) >>> 0, 0xc0); mem.w8((a + 8) >>> 0, 0xff); mem.w8((a + 9) >>> 0, 0xff);
    } else {
      for (let i = 0; i < 9; i++) { const d = Number(n % 100n); n /= 100n; mem.w8((a + i) >>> 0, (((d / 10) | 0) << 4) | (d % 10)); }
      mem.w8((a + 9) >>> 0, sign ? 0x80 : 0);
    }
    X.ftw &= ~(1 << top); X.fsw = (X.fsw & ~0x3800) | (((top + 1) & 7) << 11); sync(); return true;
  };
  const bcd = (op, reg, a, wide) => op === 0xdf && (reg === 4 ? fbld(a) : reg === 6 ? fbstp(a) : false);
  cpu.fpuMem = (op, reg, a, wide = 0) => bcd(op, reg, a, wide) ? undefined : (env16(op, reg, wide) ? (pull(), inDouble(() => fpuMemD(op, reg, a, 0)), sync()) : exec({ sub: ((op & 7) << 3) | reg, mem: true, addr: a >>> 0 }, () => fpuMemD(op, reg, a, wide)));
  cpu.fpuReg = (op, reg, rm) => exec({ sub: ((op & 7) << 3) | reg, mem: false, rm }, () => fpuRegD(op, reg, rm));
  cpu.fpuExact = X;                          // the 80-bit state, for tests
}
