// cpu64/x87.js — the x87 FPU in 80-bit extended precision: cpu64's default (CPU64 option x87:
// 'exact'; x87d.js is the double model). x86-64 code computes in SSE and keeps the x87 for long
// double, so what reaches it needs its 64 bits: musl reads and prints every float through them.
// The arithmetic is src/f80.js; this is the register stack, the tags, the condition codes and the
// instruction forms.
//
// The registers are the physical R0-R7 that MMX aliases (sse.js slots MM0..MM0+7): bytes 0-7 the
// 64-bit significand with its explicit integer bit, bytes 8-9 sign and exponent. TOP is FSW bits
// 11-13, the tags the abridged FTW (bit i = Ri holds a value), FCW's PC (bits 8-9) and RC (10-11)
// are honoured by every arithmetic result.
//
// The executor needs of `c` only: fcw, fsw, ftw, flags, x32 (the register slots), mem.r16/r32,
// wr(a, bits, lo, hi), ea(op), setReg(0, 16, v) and fault(); src/fpu.js's exact mode gives it an
// adapter with those over the 32-bit CPU. The exception masks are never cleared by the programs
// this runs, so an unmasked exception (#MF) is not modelled, nor are FBLD/FBSTP (#UD). The
// transcendentals are execX87Full's, to a double's precision: the 32-bit adapter has its own.

import { MM0 } from './sse.js';
import {
  BIAS, EMIN, IE, DE, ZE, SF, C0, C1, C2, C3, isNaN80, isInf, isZero, isBad, INDEF, ZERO, quiet, denIn, add, mul, div, cmp, fromInt, toInt, fromFloat, toFloat, konst, rndint, scale, prem, sqrt,
  norm, INF, invalid, nanOf, f80ToNumber, numberToF80,
} from '../f80.js';

export function initX87(cpu) { cpu.fcw = 0x37f; cpu.fsw = 0; cpu.ftw = 0; }

/** Exec state for one instruction: the register file and the control word's fields. */
const top = (c) => (c.fsw >> 11) & 7;
const phys = (c, i) => (top(c) + i) & 7;
function getR(c, p) {
  const x = c.x32, o = (MM0 + p) * 4, w = x[o + 2];
  return { s: (w >> 15) & 1, e: w & 0x7fff, hi: x[o + 1] >>> 0, lo: x[o] >>> 0 };
}
function putR(c, p, v) {
  const x = c.x32, o = (MM0 + p) * 4;
  x[o] = v.lo | 0; x[o + 1] = v.hi | 0; x[o + 2] = (v.s << 15) | v.e; x[o + 3] = 0;
}
const flag = (c, f) => { c.fsw |= f; };
/** ST(i); an empty register is a stack underflow: IE and SF, C1 0, the indefinite. */
function st(c, i) {
  const p = phys(c, i);
  if (!((c.ftw >> p) & 1)) { c.fsw = (c.fsw | IE | SF) & ~C1; return INDEF(); }
  return getR(c, p);
}
const setST = (c, i, v) => { const p = phys(c, i); putR(c, p, v); c.ftw |= 1 << p; };
function push(c, v) {
  const t = (top(c) - 1) & 7;
  c.fsw = (c.fsw & ~0x3800) | (t << 11);
  if ((c.ftw >> t) & 1) { c.fsw |= IE | SF | C1; v = INDEF(); }   // stack overflow
  putR(c, t, v); c.ftw |= 1 << t;
}
function pop(c) { const t = top(c); c.ftw &= ~(1 << t); c.fsw = (c.fsw & ~0x3800) | (((t + 1) & 7) << 11); }

const setCC = (c, r) => { c.fsw = (c.fsw & ~(C0 | C1 | C2 | C3)) | (r === -1 ? C0 : r === 0 ? C3 : r === 2 ? C0 | C2 | C3 : 0); };
function setEflags(c, r) {
  c.flags &= ~(0x1 | 0x4 | 0x10 | 0x40 | 0x80 | 0x800);   // CF PF AF ZF SF OF
  c.flags |= r === -1 ? 0x1 : r === 0 ? 0x40 : r === 2 ? 0x45 : 0;
}


/** FXAM's class in C3 C2 C0, the sign in C1. */
function xam(c) {
  const p = phys(c, 0);
  let cc;
  const v = getR(c, p);
  if (!((c.ftw >> p) & 1)) cc = C3 | C0;
  else if (isBad(v)) cc = 0;
  else if (isNaN80(v)) cc = C0;
  else if (isInf(v)) cc = C2 | C0;
  else if (isZero(v)) cc = C3;
  else if (v.e === 0) cc = C3 | C2;
  else cc = C2;
  c.fsw = (c.fsw & ~(C0 | C1 | C2 | C3)) | cc | (v.s ? C1 : 0);
}

/** The full tag word FNSTENV/FNSAVE store: 00 valid, 01 zero, 10 special, 11 empty, per physical register. */
function fullTags(c) {
  let t = 0;
  for (let p = 0; p < 8; p++) {
    let tag = 3;
    if ((c.ftw >> p) & 1) { const v = getR(c, p); tag = isZero(v) ? 1 : v.e === 0x7fff || v.e === 0 || isBad(v) ? 2 : 0; }
    t |= tag << (2 * p);
  }
  return t;
}
function storeEnv(c, a) {
  c.wr(a, 32, c.fcw | 0xffff0000, 0); c.wr(a + 4, 32, c.fsw | 0xffff0000, 0); c.wr(a + 8, 32, fullTags(c) | 0xffff0000, 0);
  for (let k = 12; k < 28; k += 4) c.wr(a + k, 32, 0, 0);   // FIP, FCS/FOP, FDP, FDS: not kept
}
function loadEnv(c, a) {
  c.fcw = c.mem.r16(a) & 0x1f7f | 0x40; c.fsw = c.mem.r16(a + 4);
  const t = c.mem.r16(a + 8); c.ftw = 0;
  for (let p = 0; p < 8; p++) if (((t >> (2 * p)) & 3) !== 3) c.ftw |= 1 << p;
}
const readF80 = (c, a) => { const lo = c.mem.r32(a) >>> 0, hi = c.mem.r32(a + 4) >>> 0, w = c.mem.r16(a + 8); return { s: (w >> 15) & 1, e: w & 0x7fff, hi, lo }; };
const writeF80 = (c, a, v) => { c.wr(a, 64, v.lo | 0, v.hi | 0); c.wr(a + 8, 16, (v.s << 15) | v.e, 0); };

const ARITH = [
  (c, a, b) => add(c, a, b, false), (c, a, b) => mul(c, a, b), null, null,
  (c, a, b) => add(c, a, b, true), (c, a, b) => add(c, b, a, true), (c, a, b) => div(c, a, b), (c, a, b) => div(c, b, a),
];
/** FCMOVcc: an empty ST0 or ST(i) underflows whether or not the condition holds, ST0 the indefinite. */
function fcmov(c, i, cond) {
  const empty = (k) => !((c.ftw >> phys(c, k)) & 1);
  if (empty(0) || empty(i)) { c.fsw = (c.fsw | IE | SF) & ~C1; setST(c, 0, INDEF()); return; }
  if (cond) setST(c, 0, st(c, i));
}
/** The cmov conditions of DA/DB C0-DF: B, E, BE, U on EFLAGS. */
const fcc = (c, k) => { const f = c.flags; return k === 0 ? f & 1 : k === 1 ? f & 0x40 : k === 2 ? f & 0x41 : f & 4; };

/**
 * One x87 instruction: op.sub = (opcode & 7) << 3 | ModRM.reg, op.mem a memory form, op.rm & 7 the
 * ST(i) of a register form.
 */
export function execX87(c, op) {
  const sub = op.sub, esc = sub >> 3, reg = sub & 7;
  if (op.mem) {
    const a = c.ea(op);
    const m32 = () => fromFloat(c, c.mem.r32(a), 0, 32), m64 = () => fromFloat(c, c.mem.r32(a), c.mem.r32(a + 4), 64);
    /** FLD of a float or double: an SNaN is quieted, with IE. */
    const load = (v) => { if (isNaN80(v) && !(v.hi & 0x40000000)) { c.fsw |= IE; return quiet(v); } denIn(c, v); return v; };
    const i16 = () => { const v = (c.mem.r16(a) << 16) >> 16; return fromInt(v, v < 0 ? -1 : 0); };
    const i32 = () => { const v = c.mem.r32(a); return fromInt(v, v < 0 ? -1 : 0); };
    switch (esc) {
      case 0: case 2: case 4: case 6: {                         // D8 m32fp, DA m32int, DC m64fp, DE m16int
        const src = esc === 0 ? m32() : esc === 2 ? i32() : esc === 4 ? m64() : i16();
        if (reg === 2 || reg === 3) { setCC(c, cmp(c, st(c, 0), src, false)); if (reg === 3) pop(c); return; }   // FCOM, FCOMP
        setST(c, 0, ARITH[reg](c, st(c, 0), src)); return;
      }
      case 1:                                                   // D9
        switch (reg) {
          case 0: push(c, load(m32())); return;                       // FLD m32
          case 2: case 3: { const [l] = toFloat(c, st(c, 0), 32); c.wr(a, 32, l | 0, 0); if (reg === 3) pop(c); return; }   // FST(P) m32
          case 4: loadEnv(c, a); return;                        // FLDENV
          case 5: c.fcw = c.mem.r16(a) & 0x1f7f | 0x40; return; // FLDCW (bit 6 reads as 1)
          case 6: storeEnv(c, a); c.fcw |= 0x3f; return;        // FNSTENV: then every exception masked
          case 7: c.wr(a, 16, c.fcw, 0); return;                // FNSTCW
        }
        break;
      case 3:                                                   // DB
        switch (reg) {
          case 0: push(c, i32()); return;                       // FILD m32
          case 1: case 2: case 3: {                             // FISTTP, FIST, FISTP m32
            const [l] = toInt(c, st(c, 0), 32, reg === 1 ? 3 : (c.fcw >> 10) & 3); c.wr(a, 32, l | 0, 0); if (reg !== 2) pop(c); return;
          }
          case 5: push(c, readF80(c, a)); return;               // FLD m80
          case 7: writeF80(c, a, st(c, 0)); pop(c); return;     // FSTP m80
        }
        break;
      case 5:                                                   // DD
        switch (reg) {
          case 0: push(c, load(m64())); return;                       // FLD m64
          case 1: { const [l, h] = toInt(c, st(c, 0), 64, 3); c.wr(a, 64, l | 0, h | 0); pop(c); return; }   // FISTTP m64
          case 2: case 3: { const [l, h] = toFloat(c, st(c, 0), 64); c.wr(a, 64, l | 0, h | 0); if (reg === 3) pop(c); return; }   // FST(P) m64
          case 4: {                                             // FRSTOR
            loadEnv(c, a);
            for (let i = 0; i < 8; i++) putR(c, phys(c, i), readF80(c, a + 28 + 10 * i));
            return;
          }
          case 6: {                                             // FNSAVE, then FNINIT
            storeEnv(c, a);
            for (let i = 0; i < 8; i++) writeF80(c, a + 28 + 10 * i, getR(c, phys(c, i)));
            initX87(c); return;
          }
          case 7: c.wr(a, 16, c.fsw, 0); return;                // FNSTSW m16
        }
        break;
      case 7:                                                   // DF
        switch (reg) {
          case 0: push(c, i16()); return;                       // FILD m16
          case 1: case 2: case 3: {                             // FISTTP, FIST, FISTP m16
            const [l] = toInt(c, st(c, 0), 16, reg === 1 ? 3 : (c.fcw >> 10) & 3); c.wr(a, 16, l, 0); if (reg !== 2) pop(c); return;
          }
          case 5: push(c, fromInt(c.mem.r32(a), c.mem.r32(a + 4))); return;   // FILD m64
          case 7: { const [l, h] = toInt(c, st(c, 0), 64, (c.fcw >> 10) & 3); c.wr(a, 64, l | 0, h | 0); pop(c); return; }   // FISTP m64
        }
        break;
    }
    c.fault(6, op, 'x87 form not modelled');
  }

  const i = op.rm & 7;
  switch (esc) {
    case 0:                                                     // D8: ST0 = ST0 op ST(i)
      if (reg === 2 || reg === 3) { setCC(c, cmp(c, st(c, 0), st(c, i), false)); if (reg === 3) pop(c); return; }
      setST(c, 0, ARITH[reg](c, st(c, 0), st(c, i))); return;
    case 4:                                                     // DC: ST(i) = ST(i) op ST0 (sub/div reversed in name)
      if (reg === 2 || reg === 3) { setCC(c, cmp(c, st(c, 0), st(c, i), false)); if (reg === 3) pop(c); return; }
      setST(c, i, ARITH[reg ^ (reg >= 4 ? 1 : 0)](c, st(c, i), st(c, 0))); return;
    case 6:                                                     // DE: the same, then pop
      if (reg === 3 && i === 1) { setCC(c, cmp(c, st(c, 0), st(c, 1), false)); pop(c); pop(c); return; }   // FCOMPP
      if (reg === 2 || reg === 3) break;
      setST(c, i, ARITH[reg ^ (reg >= 4 ? 1 : 0)](c, st(c, i), st(c, 0))); pop(c); return;
    case 1:                                                     // D9
      switch (reg) {
        case 0: push(c, st(c, i)); return;                      // FLD ST(i)
        case 1: { const a = st(c, 0), b = st(c, i); setST(c, 0, b); setST(c, i, a); c.fsw &= ~C1; return; }   // FXCH
        case 2: if (i === 0) return; break;                     // FNOP
        case 4:
          switch (i) {
            case 0: { const v = st(c, 0); c.fsw &= ~C1; setST(c, 0, { ...v, s: v.s ^ 1 }); return; }   // FCHS
            case 1: { const v = st(c, 0); c.fsw &= ~C1; setST(c, 0, { ...v, s: 0 }); return; }         // FABS
            case 4: setCC(c, cmp(c, st(c, 0), ZERO(0), false)); return;                                // FTST
            case 5: xam(c); return;                                                                     // FXAM
          }
          break;
        case 5: {                                               // FLD1, FLDL2T, FLDL2E, FLDPI, FLDLG2, FLDLN2, FLDZ
          const v = [{ s: 0, e: BIAS, hi: 0x80000000, lo: 0 }, 'l2t', 'l2e', 'pi', 'lg2', 'ln2', ZERO(0)][i];
          if (v === undefined) break;
          c.fsw &= ~C1; push(c, typeof v === 'string' ? konst(c, v) : v); return;   // C1 before: an overflow sets it
        }
        case 6:
          if (i === 6) { c.fsw = (c.fsw & ~0x3800) | (((top(c) - 1) & 7) << 11); c.fsw &= ~C1; return; }   // FDECSTP
          if (i === 7) { c.fsw = (c.fsw & ~0x3800) | (((top(c) + 1) & 7) << 11); c.fsw &= ~C1; return; }   // FINCSTP
          if (i === 5) { setST(c, 0, prem(c, st(c, 0), st(c, 1), true)); return; }                       // FPREM1
          break;
        case 7:
          switch (i) {
            case 0: setST(c, 0, prem(c, st(c, 0), st(c, 1), false)); return;                              // FPREM
            case 2: setST(c, 0, sqrt(c, st(c, 0))); return;                                               // FSQRT
            case 4: setST(c, 0, rndint(c, st(c, 0))); return;                                             // FRNDINT
            case 5: setST(c, 0, scale(c, st(c, 0), st(c, 1))); return;                                    // FSCALE
          }
          break;
      }
      break;
    case 2:                                                     // DA: FCMOVB/E/BE/U, FUCOMPP
      if (reg < 4) { fcmov(c, i, fcc(c, reg)); return; }
      if (reg === 5 && i === 1) { setCC(c, cmp(c, st(c, 0), st(c, 1), true)); pop(c); pop(c); return; }
      break;
    case 3:                                                     // DB: FCMOVNB/NE/NBE/NU, FNCLEX, FNINIT, FUCOMI, FCOMI
      if (reg < 4) { fcmov(c, i, !fcc(c, reg)); return; }
      if (reg === 4 && i === 2) { c.fsw &= 0x7f00; return; }    // FNCLEX
      if (reg === 4 && i === 3) { initX87(c); return; }         // FNINIT
      if (reg === 5 || reg === 6) { c.fsw &= ~C1; setEflags(c, cmp(c, st(c, 0), st(c, i), reg === 5)); return; }
      break;
    case 5:                                                     // DD: FFREE, FST, FSTP, FUCOM, FUCOMP
      switch (reg) {
        case 0: c.ftw &= ~(1 << phys(c, i)); return;
        case 2: setST(c, i, st(c, 0)); return;
        case 3: setST(c, i, st(c, 0)); pop(c); return;
        case 4: case 5: setCC(c, cmp(c, st(c, 0), st(c, i), true)); if (reg === 5) pop(c); return;
      }
      break;
    case 7:                                                     // DF: FNSTSW AX, FUCOMIP, FCOMIP
      if (reg === 4 && i === 0) { c.setReg(0, 16, c.fsw, 0); return; }
      if (reg === 5 || reg === 6) { c.fsw &= ~C1; setEflags(c, cmp(c, st(c, 0), st(c, i), reg === 5)); pop(c); return; }
      break;
  }
  c.fault(6, op, 'x87 form not modelled');
}

const num = (v) => f80ToNumber(v.s, v.e, v.hi, v.lo);
const f80 = (x) => { const [s, e, hi, lo] = numberToF80(x); return { s, e, hi, lo }; };
const ONE = { s: 0, e: BIAS, hi: 0x80000000, lo: 0 };
/** v = m * 2^E with 1 <= |m| < 2: { m, E }; v finite and not 0. */
function split(v) {
  if (v.e) return { m: { ...v, e: BIAS }, E: v.e - BIAS };
  const [hi, lo, , n] = norm(v.hi, v.lo, 0);
  return { m: { s: v.s, e: BIAS, hi, lo }, E: EMIN - n };
}
/** log2 of a finite v > 0: its exponent whole, its significand (in [0.7, 1.4]) by log1p of an exact difference. */
function log2(c, v) {
  let { m, E } = split(v);
  if (m.hi >= 0xb504f334) { m = { ...m, e: BIAS - 1 }; E++; }
  return add(c, fromInt(E, E >> 31), f80(Math.log1p(num(add(c, m, ONE, true))) / Math.LN2), false);
}
/** D9 F0-FF's transcendentals and FXTRACT; false if the form is another. Results to 53 bits or better, PE not told. */
function transcendental(c, n) {
  if (!((0xca1f >> n) & 1)) return false;
  const x = st(c, 0);
  switch (n) {
    case 0: c.fsw &= ~C1; setST(c, 0, isNaN80(x) ? quiet(x) : isZero(x) ? x : f80(Math.expm1(num(x) * Math.LN2))); return true;   // F2XM1
    case 1: case 9: {                                           // FYL2X, FYL2XP1
      const y = st(c, 1);
      let r;
      c.fsw &= ~C1;
      if (isNaN80(x) || isNaN80(y)) r = nanOf(c, y, x);
      else if (n === 9) r = isZero(x) ? mul(c, y, x) : mul(c, y, f80(Math.log1p(num(x)) / Math.LN2));
      else if (isZero(x)) { if (!isZero(y) && !isInf(y)) c.fsw |= ZE; r = mul(c, y, INF(1)); }
      else if (x.s) r = invalid(c);
      else r = mul(c, y, isInf(x) ? x : log2(c, x));
      setST(c, 1, r); pop(c); return true;
    }
    case 2: case 11: case 14: case 15: {                        // FPTAN, FSINCOS, FSIN, FCOS
      c.fsw &= ~(C1 | C2);
      if (!isNaN80(x) && !isInf(x) && x.e >= BIAS + 63) { c.fsw |= C2; return true; }   // out of range: the operand stays
      const bad = isNaN80(x) ? quiet(x) : isInf(x) ? invalid(c) : null, a = bad ? 0 : num(x);
      setST(c, 0, bad || (n !== 15 && isZero(x) ? x : f80(n === 2 ? Math.tan(a) : n === 15 ? Math.cos(a) : Math.sin(a))));
      if (n === 2) push(c, bad || ONE); else if (n === 11) push(c, bad || f80(Math.cos(a)));
      return true;
    }
    case 3: {                                                   // FPATAN
      const y = st(c, 1);
      c.fsw &= ~C1;
      setST(c, 1, isNaN80(x) || isNaN80(y) ? nanOf(c, y, x) : f80(Math.atan2(num(y), num(x)))); pop(c); return true;
    }
    case 4: {                                                   // FXTRACT: exact
      c.fsw &= ~C1;
      if (isNaN80(x)) { setST(c, 0, quiet(x)); push(c, quiet(x)); } else if (isInf(x)) { setST(c, 0, INF(0)); push(c, x); }
      else if (isZero(x)) { c.fsw |= ZE; setST(c, 0, INF(1)); push(c, x); }
      else { const { m, E } = split(x); setST(c, 0, fromInt(E, E >> 31)); push(c, m); }
      return true;
    }
  }
  return false;
}
/** execX87 with the transcendentals: cpu64's. */
export function execX87Full(c, op) {
  if (!op.mem && op.sub >= 14 && op.sub < 16 && transcendental(c, ((op.sub & 1) << 3) | (op.rm & 7))) return;
  execX87(c, op);
}

/** ST(i) to and from 80 bits at `a`, for FXSAVE and FXRSTOR (cpu.js): the register as it is, empty or not. */
export const x87Regs = {
  store: (c, i, a) => writeF80(c, a, getR(c, phys(c, i))),
  load: (c, i, a) => putR(c, phys(c, i), readF80(c, a)),
};
