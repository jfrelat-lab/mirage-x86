// cpu64/x87d.js — the x87 FPU in JavaScript doubles: cpu64's default (CPU64 option x87: 'double').
// x87.js is the exact 80-bit model (x87: 'exact'), which the oracle gate runs.
//
// As the 32-bit core's FPU does it (src/fpu.js): each register is a float64, so a result is rounded
// to 53 bits in round-to-nearest whatever the control word asks, except that PC = single rounds the
// significand to 24 bits (sig24, as src/fpu.js). RC is honoured where an integer is made (FIST,
// FISTP, FRNDINT); FISTTP truncates. The registers are their own Float64Array (`fpr`, physical
// order); TOP (FSW 11-13), the abridged tag word `ftw` and FCW are the exact model's, so MMX's tag
// and TOP rules hold, but an MMX write does not reach the double a register holds, nor the reverse.
//
// Accepted deviations from silicon (docs/notes/x86-64.md lists them with the cases that show them):
// 53-bit results, so the low 11 bits of a 64-bit significand are lost and a tie at 64 bits is
// rounded twice; double's exponent range (an 80-bit value past ~1.8e308 or below ~4.9e-324 becomes
// ∞ or 0 when loaded); RC ignored by arithmetic and by FST; no stack underflow or overflow (an empty
// register reads what it held, a push onto a full stack overwrites); only IE (an integer store out
// of range) and ZE (division by zero) of the exception flags; C1 never set but by FXAM and FPREM;
// NaNs are the host's (their sign and payload); FLD m80 of an unnormal or pseudo-NaN reads as its
// value. In return: FSIN FCOS FSINCOS FPTAN FPATAN F2XM1 FYL2X FYL2XP1 FSQRT FXTRACT, as src/fpu.js.

const TWO32 = 4294967296;
const IE = 1, ZE = 4, C0 = 0x100, C1 = 0x200, C2 = 0x400, C3 = 0x4000;

import { ldexp, f80ToNumber, numberToF80 } from '../f80.js';

const sc = new ArrayBuffer(8), f64 = new Float64Array(sc), f32 = new Float32Array(sc), u32 = new Uint32Array(sc);

/** PC = single: the significand to 24 bits, the exponent kept (src/fpu.js sig24, which see). */
function sig24(v) {
  const a = Math.abs(v);
  if (a === 0 || !(a < Infinity) || (a >= 1.1754943508222875e-38 && a < 3.4e38)) return Math.fround(v);
  const k = Math.floor(Math.log2(a)), h = k >> 1;
  return Math.fround(v * 2 ** -h * 2 ** -(k - h)) * 2 ** h * 2 ** (k - h);
}
const top = (c) => (c.fsw >> 11) & 7;
const ST = (c, i) => c.fpr[(top(c) + i) & 7];
const setST = (c, i, v) => { const p = (top(c) + i) & 7; c.fpr[p] = v; c.ftw |= 1 << p; };
function push(c, v) { const t = (top(c) - 1) & 7; c.fsw = (c.fsw & ~0x3800) | (t << 11); c.fpr[t] = v; c.ftw |= 1 << t; }
function pop(c) { const t = top(c); c.ftw &= ~(1 << t); c.fsw = (c.fsw & ~0x3800) | (((t + 1) & 7) << 11); }
const prec = (c, v) => ((c.fcw & 0x300) === 0 ? sig24(v) : v);

/** To an integer by RC (FCW bits 10-11), as src/fpu.js toInt. */
function toInt(c, x, rc = (c.fcw >> 10) & 3) {
  switch (rc) {
    case 1: return Math.floor(x);
    case 2: return Math.ceil(x);
    case 3: return Math.trunc(x);
    default: { const fl = Math.floor(x), d = x - fl; return d < 0.5 ? fl : d > 0.5 ? fl + 1 : (fl % 2 === 0 ? fl : fl + 1); }
  }
}
/** FIST/FISTP/FISTTP: the integer, or the integer indefinite (-lim) with IE when it does not fit. */
function toIntN(c, x, lim, rc) {
  const r = toInt(c, x, rc);
  if (r >= -lim && r < lim) return r;                         // false for NaN
  c.fsw |= IE;
  return -lim;
}
const setcc = (c, a, b) => {
  c.fsw &= ~(C0 | C1 | C2 | C3);
  if (a !== a || b !== b) c.fsw |= C0 | C2 | C3;
  else if (a < b) c.fsw |= C0;
  else if (a === b) c.fsw |= C3;
};
const cmpi = (c, a, b) => {
  c.flags &= ~(0x1 | 0x4 | 0x10 | 0x40 | 0x80 | 0x800);
  c.flags |= a !== a || b !== b ? 0x45 : a < b ? 0x1 : a === b ? 0x40 : 0;
};
function fdiv(c, x, y) { if (y === 0 && x !== 0 && Number.isFinite(x)) c.fsw |= ZE; return prec(c, x / y); }   // ∞/0 is ∞ without ZE
function arith(c, reg, x, y) {
  switch (reg) {
    case 0: return prec(c, x + y); case 1: return prec(c, x * y);
    case 4: return prec(c, x - y); case 5: return prec(c, y - x);
    case 6: return fdiv(c, x, y); default: return fdiv(c, y, x);
  }
}
const expo = (x) => { f64[0] = x; const e = (u32[1] >>> 20) & 0x7ff; return e ? e - 1023 : Math.floor(Math.log2(Math.abs(x))); };
/** FPREM (truncating) and FPREM1 (nearest): exact (JS % is), Q2 Q1 Q0 in C0 C3 C1, partial past 2^64. */
function prem(c, a, b, ieee) {
  c.fsw &= ~(C0 | C1 | C2 | C3);
  if (b === 0 || a !== a || b !== b || !Number.isFinite(a)) { c.fsw |= IE; return NaN; }
  if (a === 0 || !Number.isFinite(b)) return a;
  const d = expo(a) - expo(b);
  if (d >= 64) { const s = 2 ** (d - (32 + d % 32)); c.fsw |= C2; return a % (b * s); }
  let r = a % b;
  const ab = Math.abs(b);
  // The quotient's low bits: a whole number, so its division is good to half of one below 2^50.
  let q = (d < 50 ? Math.round((Math.abs(a) - Math.abs(r)) / ab) % 8 : Math.round((Math.abs(a) % (8 * ab) - Math.abs(r)) / ab)) & 7;
  if (ieee) {
    const t = Math.abs(r) * 2;
    if (t > ab || (t === ab && (q & 1))) { r -= Math.sign(r) * ab; q = (q + 1) & 7; }
  }
  c.fsw |= (q & 4 ? C0 : 0) | (q & 2 ? C3 : 0) | (q & 1 ? C1 : 0);
  return r === 0 ? (a < 0 || Object.is(a, -0) ? -0 : 0) : r;
}
function xam(c) {
  const p = top(c), v = c.fpr[p];
  let cc;
  if (!((c.ftw >> p) & 1)) cc = C3 | C0;
  else if (v !== v) cc = C0;
  else if (!Number.isFinite(v)) cc = C2 | C0;
  else if (v === 0) cc = C3;
  else if (Math.abs(v) < 2.2250738585072014e-308) cc = C3 | C2;   // a double denormal: an 80-bit normal, but say so
  else cc = C2;
  c.fsw = (c.fsw & ~(C0 | C1 | C2 | C3)) | cc | (v < 0 || Object.is(v, -0) ? C1 : 0);
}
function fullTags(c) {
  let t = 0;
  for (let p = 0; p < 8; p++) {
    const v = c.fpr[p];
    t |= (!((c.ftw >> p) & 1) ? 3 : v === 0 ? 1 : Number.isFinite(v) ? 0 : 2) << (2 * p);
  }
  return t;
}
function storeEnv(c, a) {
  c.wr(a, 32, c.fcw | 0xffff0000, 0); c.wr(a + 4, 32, c.fsw | 0xffff0000, 0); c.wr(a + 8, 32, fullTags(c) | 0xffff0000, 0);
  for (let k = 12; k < 28; k += 4) c.wr(a + k, 32, 0, 0);
}
function loadEnv(c, a) {
  c.fcw = c.mem.r16(a) & 0x1f7f | 0x40; c.fsw = c.mem.r16(a + 4);
  const t = c.mem.r16(a + 8); c.ftw = 0;
  for (let p = 0; p < 8; p++) if (((t >> (2 * p)) & 3) !== 3) c.ftw |= 1 << p;
}
const readF80 = (c, a) => f80ToNumber((c.mem.r16(a + 8) >> 15) & 1, c.mem.r16(a + 8) & 0x7fff, c.mem.r32(a + 4) >>> 0, c.mem.r32(a) >>> 0);
const writeF80 = (c, a, v) => { const [s, e, hi, lo] = numberToF80(v); c.wr(a, 64, lo | 0, hi | 0); c.wr(a + 8, 16, (s << 15) | e, 0); };
const m32 = (c, a) => { u32[0] = c.mem.r32(a); return f32[0]; };
const m64 = (c, a) => { u32[0] = c.mem.r32(a); u32[1] = c.mem.r32(a + 4); return f64[0]; };
const w32f = (c, a, v) => { f32[0] = v; c.wr(a, 32, u32[0] | 0, 0); };
const w64f = (c, a, v) => { f64[0] = v; c.wr(a, 64, u32[0] | 0, u32[1] | 0); };
/** A 64-bit integer store: [lo, hi] of a whole double in [-2^63, 2^63). */
const w64i = (c, a, v) => { const hi = Math.floor(v / TWO32); c.wr(a, 64, (v - hi * TWO32) | 0, hi | 0); };
const fcc = (c, k) => { const f = c.flags; return k === 0 ? f & 1 : k === 1 ? f & 0x40 : k === 2 ? f & 0x41 : f & 4; };

/** One x87 instruction, op.sub = (opcode & 7) << 3 | ModRM.reg (as x87.js). */
export function execX87Double(c, op) {
  const sub = op.sub, esc = sub >> 3, reg = sub & 7;
  if (op.mem) {
    const a = c.ea(op);
    switch (esc) {
      case 0: case 2: case 4: case 6: {                         // D8 m32fp, DA m32int, DC m64fp, DE m16int
        const v = esc === 0 ? m32(c, a) : esc === 2 ? c.mem.r32(a) | 0 : esc === 4 ? m64(c, a) : (c.mem.r16(a) << 16) >> 16;
        if (reg === 2 || reg === 3) { setcc(c, ST(c, 0), v); if (reg === 3) pop(c); return; }
        setST(c, 0, arith(c, reg, ST(c, 0), v)); return;
      }
      case 1:                                                   // D9
        switch (reg) {
          case 0: push(c, m32(c, a)); return;                   // FLD m32
          case 2: w32f(c, a, ST(c, 0)); return;                 // FST m32
          case 3: w32f(c, a, ST(c, 0)); pop(c); return;         // FSTP m32
          case 4: loadEnv(c, a); return;                        // FLDENV
          case 5: c.fcw = c.mem.r16(a) & 0x1f7f | 0x40; return; // FLDCW
          case 6: storeEnv(c, a); c.fcw |= 0x3f; return;        // FNSTENV
          case 7: c.wr(a, 16, c.fcw, 0); return;                // FNSTCW
        }
        break;
      case 3:                                                   // DB
        switch (reg) {
          case 0: push(c, c.mem.r32(a) | 0); return;            // FILD m32
          case 1: case 2: case 3:                               // FISTTP, FIST, FISTP m32
            c.wr(a, 32, toIntN(c, ST(c, 0), 2147483648, reg === 1 ? 3 : (c.fcw >> 10) & 3) | 0, 0); if (reg !== 2) pop(c); return;
          case 5: push(c, readF80(c, a)); return;               // FLD m80
          case 7: writeF80(c, a, ST(c, 0)); pop(c); return;     // FSTP m80
        }
        break;
      case 5:                                                   // DD
        switch (reg) {
          case 0: push(c, m64(c, a)); return;                   // FLD m64
          case 1: w64i(c, a, toIntN(c, ST(c, 0), 9223372036854775808, 3)); pop(c); return;   // FISTTP m64
          case 2: w64f(c, a, ST(c, 0)); return;                 // FST m64
          case 3: w64f(c, a, ST(c, 0)); pop(c); return;         // FSTP m64
          case 4: loadEnv(c, a); for (let i = 0; i < 8; i++) c.fpr[(top(c) + i) & 7] = readF80(c, a + 28 + 10 * i); return;   // FRSTOR
          case 6: storeEnv(c, a); for (let i = 0; i < 8; i++) writeF80(c, a + 28 + 10 * i, c.fpr[(top(c) + i) & 7]);   // FNSAVE, then FNINIT
            c.fcw = 0x37f; c.fsw = 0; c.ftw = 0; return;
          case 7: c.wr(a, 16, c.fsw, 0); return;                // FNSTSW m16
        }
        break;
      case 7:                                                   // DF
        switch (reg) {
          case 0: push(c, (c.mem.r16(a) << 16) >> 16); return;  // FILD m16
          case 1: case 2: case 3:                               // FISTTP, FIST, FISTP m16
            c.wr(a, 16, toIntN(c, ST(c, 0), 32768, reg === 1 ? 3 : (c.fcw >> 10) & 3) & 0xffff, 0); if (reg !== 2) pop(c); return;
          case 5: push(c, (c.mem.r32(a + 4) | 0) * TWO32 + (c.mem.r32(a) >>> 0)); return;   // FILD m64: rounded to 53 bits
          case 7: w64i(c, a, toIntN(c, ST(c, 0), 9223372036854775808, (c.fcw >> 10) & 3)); pop(c); return;   // FISTP m64
        }
        break;
    }
    c.fault(6, op, 'x87 form not modelled');
  }

  const i = op.rm & 7;
  switch (esc) {
    case 0:                                                     // D8: ST0 = ST0 op ST(i)
      if (reg === 2 || reg === 3) { setcc(c, ST(c, 0), ST(c, i)); if (reg === 3) pop(c); return; }
      setST(c, 0, arith(c, reg, ST(c, 0), ST(c, i))); return;
    case 4:                                                     // DC: ST(i) = ST(i) op ST0, sub/div reversed in name
      if (reg === 2 || reg === 3) { setcc(c, ST(c, 0), ST(c, i)); if (reg === 3) pop(c); return; }
      setST(c, i, arith(c, reg ^ (reg >= 4 ? 1 : 0), ST(c, i), ST(c, 0))); return;
    case 6:                                                     // DE: the same, then pop
      if (reg === 3 && i === 1) { setcc(c, ST(c, 0), ST(c, 1)); pop(c); pop(c); return; }   // FCOMPP
      if (reg === 2 || reg === 3) break;
      setST(c, i, arith(c, reg ^ (reg >= 4 ? 1 : 0), ST(c, i), ST(c, 0))); pop(c); return;
    case 1:                                                     // D9
      switch (reg) {
        case 0: push(c, ST(c, i)); return;                      // FLD ST(i)
        case 1: { const x = ST(c, 0); setST(c, 0, ST(c, i)); setST(c, i, x); c.fsw &= ~C1; return; }   // FXCH
        case 2: if (i === 0) return; break;                     // FNOP
        case 4:
          switch (i) {
            case 0: setST(c, 0, -ST(c, 0)); c.fsw &= ~C1; return;           // FCHS
            case 1: setST(c, 0, Math.abs(ST(c, 0))); c.fsw &= ~C1; return;  // FABS
            case 4: setcc(c, ST(c, 0), 0); return;                          // FTST
            case 5: xam(c); return;                                         // FXAM
          }
          break;
        case 5: {                                               // FLD1, FLDL2T, FLDL2E, FLDPI, FLDLG2, FLDLN2, FLDZ
          if (i === 7) break;
          push(c, [1, Math.log2(10), Math.LOG2E, Math.PI, Math.log10(2), Math.LN2, 0][i]); c.fsw &= ~C1; return;
        }
        case 6:
          switch (i) {
            case 0: setST(c, 0, Math.expm1(ST(c, 0) * Math.LN2)); return;                   // F2XM1
            case 1: setST(c, 1, ST(c, 1) * Math.log2(ST(c, 0))); pop(c); return;           // FYL2X
            case 2: { const x = ST(c, 0); c.fsw &= ~(C1 | C2); setST(c, 0, Math.tan(x)); push(c, 1); return; }   // FPTAN
            case 3: setST(c, 1, Math.atan2(ST(c, 1), ST(c, 0))); pop(c); return;           // FPATAN
            case 4: {                                                                       // FXTRACT
              const x = ST(c, 0);
              if (x === 0) { c.fsw |= ZE; setST(c, 0, -Infinity); push(c, x); return; }
              if (!Number.isFinite(x)) { setST(c, 0, x === x ? Infinity : x); push(c, x); return; }
              const e = expo(x); setST(c, 0, e); push(c, ldexp(x, -e)); return;
            }
            case 5: setST(c, 0, prem(c, ST(c, 0), ST(c, 1), true)); return;               // FPREM1
            case 6: c.fsw = (c.fsw & ~0x3800) | (((top(c) - 1) & 7) << 11); c.fsw &= ~C1; return;   // FDECSTP
            case 7: c.fsw = (c.fsw & ~0x3800) | (((top(c) + 1) & 7) << 11); c.fsw &= ~C1; return;   // FINCSTP
          }
          break;
        case 7:
          switch (i) {
            case 0: setST(c, 0, prem(c, ST(c, 0), ST(c, 1), false)); return;              // FPREM
            case 1: setST(c, 1, ST(c, 1) * (Math.log1p(ST(c, 0)) / Math.LN2)); pop(c); return;   // FYL2XP1
            case 2: setST(c, 0, prec(c, Math.sqrt(ST(c, 0)))); return;                     // FSQRT
            case 3: { const x = ST(c, 0); c.fsw &= ~(C1 | C2); setST(c, 0, Math.sin(x)); push(c, Math.cos(x)); return; }   // FSINCOS
            case 4: setST(c, 0, toInt(c, ST(c, 0))); return;                               // FRNDINT
            case 5: { const n = Math.trunc(ST(c, 1)), x = ST(c, 0);                         // FSCALE
              if (n !== n || x !== x) { setST(c, 0, x !== x ? x : n); return; }
              if ((x === 0 && n === Infinity) || (!Number.isFinite(x) && n === -Infinity)) { c.fsw |= IE; setST(c, 0, NaN); return; }
              setST(c, 0, ldexp(x, Math.max(-40000, Math.min(40000, n)))); return; }
            case 6: c.fsw &= ~(C1 | C2); setST(c, 0, Math.sin(ST(c, 0))); return;          // FSIN
            case 7: c.fsw &= ~(C1 | C2); setST(c, 0, Math.cos(ST(c, 0))); return;          // FCOS
          }
          break;
      }
      break;
    case 2:                                                     // DA: FCMOVB/E/BE/U, FUCOMPP
      if (reg < 4) { if (fcc(c, reg)) setST(c, 0, ST(c, i)); return; }
      if (reg === 5 && i === 1) { setcc(c, ST(c, 0), ST(c, 1)); pop(c); pop(c); return; }
      break;
    case 3:                                                     // DB: FCMOVNB/NE/NBE/NU, FNCLEX, FNINIT, FUCOMI, FCOMI
      if (reg < 4) { if (!fcc(c, reg)) setST(c, 0, ST(c, i)); return; }
      if (reg === 4 && i === 2) { c.fsw &= 0x7f00; return; }    // FNCLEX
      if (reg === 4 && i === 3) { c.fcw = 0x37f; c.fsw = 0; c.ftw = 0; return; }   // FNINIT
      if (reg === 5 || reg === 6) { c.fsw &= ~C1; cmpi(c, ST(c, 0), ST(c, i)); return; }
      break;
    case 5:                                                     // DD: FFREE, FST, FSTP, FUCOM, FUCOMP
      switch (reg) {
        case 0: c.ftw &= ~(1 << ((top(c) + i) & 7)); return;
        case 2: setST(c, i, ST(c, 0)); return;
        case 3: setST(c, i, ST(c, 0)); pop(c); return;
        case 4: case 5: setcc(c, ST(c, 0), ST(c, i)); if (reg === 5) pop(c); return;
      }
      break;
    case 7:                                                     // DF: FFREEP, FNSTSW AX, FUCOMIP, FCOMIP
      if (reg === 0) { c.ftw &= ~(1 << ((top(c) + i) & 7)); pop(c); return; }
      if (reg === 4 && i === 0) { c.setReg(0, 16, c.fsw, 0); return; }
      if (reg === 5 || reg === 6) { c.fsw &= ~C1; cmpi(c, ST(c, 0), ST(c, i)); pop(c); return; }
      break;
  }
  c.fault(6, op, 'x87 form not modelled');
}

/** ST(i) to and from 80 bits at `a`, for FXSAVE and FXRSTOR (cpu.js): the double rounded to 80 bits and back. */
export const x87Regs = {
  store: (c, i, a) => writeF80(c, a, c.fpr[(top(c) + i) & 7]),
  load: (c, i, a) => { c.fpr[(top(c) + i) & 7] = readF80(c, a); },
};
