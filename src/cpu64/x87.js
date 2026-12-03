// cpu64/x87.js — the x87 FPU for the x86-64 CPU, in 80-bit extended precision, without BigInt.
//
// The registers are the physical R0-R7 that MMX aliases (sse.js slots MM0..MM0+7): bytes 0-7 the
// 64-bit significand with its explicit integer bit, bytes 8-9 sign and exponent. TOP is FSW bits
// 11-13, the tags the abridged FTW (bit i = Ri holds a value), FCW's PC (bits 8-9) and RC (10-11)
// are honoured by every arithmetic result.
//
// Arithmetic is soft-float on the unpacked form: a sign, an unbiased exponent and the significand as
// two uint32 halves `hi:lo` (hi bit 31 the integer bit), plus a third word `x` below them for the
// guard bits, with everything shifted out ORed into its bit 0 (sticky). Sums and differences align on
// those 96 bits; products go through 16-bit limbs, each partial product exact in a double; quotients
// and remainders are restoring division, a bit at a time. One rounding routine (`round`) rounds to
// 24, 53 or 64 bits in the four modes, over the extended exponent range (results) or a float's or a
// double's (FST to memory), with gradual underflow and overflow to ∞ or the largest finite.
//
// NaNs follow the x87 rules (SDM vol. 1, 4.8.3.5 and table 4-7), which are not SSE's: a QNaN wins
// over an SNaN, and of two of the same kind the larger significand wins. An invalid operation
// (∞−∞, 0·∞, 0/0, ∞/∞, a stack underflow) gives the real indefinite, −QNaN 0xC000000000000000.
// The exception flags IE ZE OE UE PE DE and SF are set in FSW; the masks are never cleared by the
// programs this runs, so an unmasked exception (#MF) is not modelled. FSIN/FCOS/FPTAN/FPATAN/FYL2X
// and the other transcendentals are not modelled (#UD), nor FBLD/FBSTP.

import { MM0 } from './sse.js';

const TWO32 = 4294967296, BIAS = 16383, EMIN = -16382, EMAX = 16383;
const IE = 1, DE = 2, ZE = 4, OE = 8, UE = 16, PE = 32, SF = 64;
const C0 = 0x100, C1 = 0x200, C2 = 0x400, C3 = 0x4000;

// ---- 96-bit helpers on [hi, lo, x] ----
/** Shift right by n with the bits shifted out ORed into bit 0 of x. */
function shr(hi, lo, x, n) {
  if (n <= 0) return [hi, lo, x];
  if (n >= 96) return [0, 0, (hi | lo | x) ? 1 : 0];
  let st = 0;
  while (n >= 32) { st |= x; x = lo; lo = hi; hi = 0; n -= 32; }
  if (n) {
    st |= x & ((1 << n) - 1);
    x = ((x >>> n) | (lo << (32 - n))) >>> 0;
    lo = ((lo >>> n) | (hi << (32 - n))) >>> 0;
    hi = hi >>> n;
  }
  return [hi, lo, (x | (st ? 1 : 0)) >>> 0];
}
/** Shift left until hi bit 31 is set; returns [hi, lo, x, shift]. All zero stays zero. */
function norm(hi, lo, x) {
  if (!hi && !lo && !x) return [0, 0, 0, 0];
  let n = 0;
  while (!hi) { hi = lo; lo = x; x = 0; n += 32; }
  const z = Math.clz32(hi);
  if (z) {
    hi = ((hi << z) | (lo >>> (32 - z))) >>> 0;
    lo = ((lo << z) | (x >>> (32 - z))) >>> 0;
    x = (x << z) >>> 0;
  }
  return [hi, lo, x, n + z];
}

/**
 * Round the magnitude hi:lo:x (normalized, unbiased exponent E) to `prec` bits (64, 53 or 24) in
 * mode rc (0 nearest even, 1 down, 2 up, 3 toward zero), over the exponent range [emin, emax].
 * Returns { E, hi, lo, inex, up, ovf, unf }: hi bit 31 clear means a denormal (at E = emin), all
 * zero a zero; ovf a result past emax (already ∞ or the largest finite, as rc says).
 */
function round(s, E, hi, lo, x, prec, rc, emin, emax) {
  let den = false;
  if (E < emin) { [hi, lo, x] = shr(hi, lo, x, emin - E); E = emin; den = true; }
  let half, rest, lsb;
  if (prec === 64) { half = x >>> 31; rest = x & 0x7fffffff; lsb = lo & 1; }
  else if (prec === 53) { half = (lo >>> 10) & 1; rest = (lo & 0x3ff) | x; lsb = (lo >>> 11) & 1; lo = (lo & ~0x7ff) >>> 0; }
  else { half = (hi >>> 7) & 1; rest = (hi & 0x7f) | lo | x; lsb = (hi >>> 8) & 1; hi = (hi & ~0xff) >>> 0; lo = 0; }
  const inex = !!(half || rest);
  const up = rc === 0 ? !!(half && (rest || lsb)) : rc === 1 ? s && inex : rc === 2 ? !s && inex : false;
  if (up) {
    if (prec === 24) hi += 0x100;
    else { lo += prec === 64 ? 1 : 0x800; if (lo >= TWO32) { lo -= TWO32; hi += 1; } }
    if (hi >= TWO32) { hi = 0x80000000; E += 1; }
  }
  const unf = den && inex;
  if (E > emax) {
    const toInf = rc === 0 || (rc === 1 && s) || (rc === 2 && !s);
    if (toInf) return { E: emax + 1, hi: 0x80000000, lo: 0, inex: true, up: true, ovf: true, unf: false };
    return { E: emax, hi: prec === 24 ? 0xffffff00 : 0xffffffff, lo: prec === 64 ? 0xffffffff : prec === 53 ? 0xfffff800 : 0, inex: true, up: false, ovf: true, unf: false };
  }
  return { E, hi: hi >>> 0, lo: lo >>> 0, inex, up, ovf: false, unf };
}

// ---- values: { s, e (biased, 0..0x7fff), hi, lo } as stored ----
const isNaN80 = (v) => v.e === 0x7fff && !(v.hi === 0x80000000 && v.lo === 0);
const isInf = (v) => v.e === 0x7fff && v.hi === 0x80000000 && v.lo === 0;
const isZero = (v) => v.e === 0 && !v.hi && !v.lo;
/** An unnormal or a pseudo-NaN/∞ (exponent set, integer bit clear): an invalid operand on a 387+. */
const isBad = (v) => v.e !== 0 && !(v.hi & 0x80000000);
const INDEF = () => ({ s: 1, e: 0x7fff, hi: 0xc0000000, lo: 0 });
const ZERO = (s) => ({ s, e: 0, hi: 0, lo: 0 });
const INF = (s) => ({ s, e: 0x7fff, hi: 0x80000000, lo: 0 });

/** A finite nonzero value as { s, E (unbiased), hi, lo } with hi bit 31 set (denormals normalized). */
function unpack(v) {
  if (v.e !== 0) return { s: v.s, E: v.e - BIAS, hi: v.hi, lo: v.lo };
  const [hi, lo, , n] = norm(v.hi, v.lo, 0);
  return { s: v.s, E: EMIN - n, hi, lo };                  // a (pseudo-)denormal's exponent is 1 - BIAS
}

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

const PREC = [24, 64, 53, 64];
/**
 * A result from an exact or rounded unpacked magnitude, in the control word's mode and at its
 * precision; `full` at 64 bits whatever PC says (PC governs only FADD FSUB FMUL FDIV and their kin).
 */
function fin(c, s, E, hi, lo, x, full) {
  if (!hi && !lo && !x) return ZERO(s);
  const r = round(s, E, hi, lo, x, full ? 64 : PREC[(c.fcw >> 8) & 3], (c.fcw >> 10) & 3, EMIN, EMAX);
  c.fsw &= ~C1;
  if (r.inex) { c.fsw |= PE; if (r.up) c.fsw |= C1; }
  if (r.ovf) c.fsw |= OE;
  if (r.unf) c.fsw |= UE;
  if (r.ovf && r.E > EMAX) return INF(s);
  if (!(r.hi & 0x80000000)) return { s, e: 0, hi: r.hi, lo: r.lo };
  return { s, e: r.E + BIAS, hi: r.hi, lo: r.lo };
}
const quiet = (v) => ({ s: v.s, e: v.e, hi: (v.hi | 0x40000000) >>> 0, lo: v.lo });
/** The NaN an operation on a and b (at least one a NaN) returns, x87's way. */
function nanOf(c, a, b) {
  const an = isNaN80(a), bn = b && isNaN80(b);
  if ((an && !(a.hi & 0x40000000)) || (bn && !(b.hi & 0x40000000))) c.fsw |= IE;   // an SNaN
  if (an && bn) {
    const aq = a.hi & 0x40000000, bq = b.hi & 0x40000000;
    if (aq && !bq) return a;
    if (bq && !aq) return b;
    const ah = (a.hi | 0x40000000) >>> 0, bh = (b.hi | 0x40000000) >>> 0;
    const big = ah > bh || (ah === bh && a.lo >= b.lo) ? a : b;
    return quiet(big);
  }
  return quiet(an ? a : b);
}
const invalid = (c) => { c.fsw |= IE; return INDEF(); };
/** DE for a denormal operand, raised only once no NaN operand has decided the result (SDM vol. 1, 8.7). */
const denIn = (c, ...vs) => { for (const v of vs) if (v.den || (v.e === 0 && (v.hi || v.lo))) c.fsw |= DE; };

// ---- arithmetic ----
function add(c, a, b, negB) {
  if (isNaN80(a) || isNaN80(b)) return nanOf(c, a, b);
  if (isBad(a) || isBad(b)) return invalid(c);
  const bs = b.s ^ (negB ? 1 : 0);
  denIn(c, a, b);
  if (isInf(a) || isInf(b)) {
    if (isInf(a) && isInf(b) && a.s !== bs) return invalid(c);
    return isInf(a) ? INF(a.s) : INF(bs);
  }
  const rd = ((c.fcw >> 10) & 3) === 1;
  if (isZero(a) && isZero(b)) return ZERO(a.s === bs ? a.s : rd ? 1 : 0);
  if (isZero(b)) { const u = unpack(a); return fin(c, u.s, u.E, u.hi, u.lo, 0); }
  if (isZero(a)) { const u = unpack(b); return fin(c, bs, u.E, u.hi, u.lo, 0); }
  let p = unpack(a), q = unpack(b); q.s = bs;
  if (q.E > p.E || (q.E === p.E && (q.hi > p.hi || (q.hi === p.hi && q.lo > p.lo)))) [p, q] = [q, p];
  const [qh, ql, qx] = shr(q.hi, q.lo, 0, p.E - q.E);
  let E = p.E, hi, lo, x;
  if (p.s === q.s) {
    x = qx; lo = p.lo + ql; hi = p.hi + qh;
    if (lo >= TWO32) { lo -= TWO32; hi += 1; }
    if (hi >= TWO32) { [hi, lo, x] = shr(hi - TWO32, lo, x, 1); hi = (hi | 0x80000000) >>> 0; E += 1; }
    return fin(c, p.s, E, hi, lo, x);
  }
  x = 0 - qx; let bw = x < 0 ? 1 : 0; if (bw) x += TWO32;
  lo = p.lo - ql - bw; bw = lo < 0 ? 1 : 0; if (bw) lo += TWO32;
  hi = p.hi - qh - bw;
  if (!hi && !lo && !x) return ZERO(rd ? 1 : 0);
  const [nh, nl, nx, n] = norm(hi, lo, x);
  return fin(c, p.s, E - n, nh, nl, nx);
}

/** 64x64 -> 128-bit product of two significands, as four uint32 words, most significant first. */
function mul128(ah, al, bh, bl) {
  const a = [al & 0xffff, al >>> 16, ah & 0xffff, ah >>> 16], b = [bl & 0xffff, bl >>> 16, bh & 0xffff, bh >>> 16];
  const r = new Array(8).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) r[i + j] += a[i] * b[j];
  for (let i = 0; i < 7; i++) { const carry = Math.floor(r[i] / 65536); r[i] -= carry * 65536; r[i + 1] += carry; }
  return [r[7] * 65536 + r[6], r[5] * 65536 + r[4], r[3] * 65536 + r[2], r[1] * 65536 + r[0]];
}
function mul(c, a, b) {
  if (isNaN80(a) || isNaN80(b)) return nanOf(c, a, b);
  if (isBad(a) || isBad(b)) return invalid(c);
  const s = a.s ^ b.s;
  denIn(c, a, b);
  if (isInf(a) || isInf(b)) return isZero(a) || isZero(b) ? invalid(c) : INF(s);
  if (isZero(a) || isZero(b)) return ZERO(s);
  const p = unpack(a), q = unpack(b);
  let [w3, w2, w1, w0] = mul128(p.hi, p.lo, q.hi, q.lo), E = p.E + q.E;
  if (w3 >= 0x80000000) E += 1;
  else { w3 = ((w3 << 1) | (w2 >>> 31)) >>> 0; w2 = ((w2 << 1) | (w1 >>> 31)) >>> 0; w1 = ((w1 << 1) | (w0 >>> 31)) >>> 0; w0 = (w0 << 1) >>> 0; }
  return fin(c, s, E, w3, w2, (w1 | (w0 ? 1 : 0)) >>> 0);
}
/** Restoring division of significands: `bits` quotient bits of a/b (a, b as hi:lo), and the remainder. */
function divBits(ah, al, bh, bl, bits) {
  let r2 = 0, r1 = ah, r0 = al;            // the remainder: 65 bits as r2:r1:r0 (r2 0 or 1)
  const q = [];
  for (let i = 0; i < bits; i++) {
    const ge = r2 || r1 > bh || (r1 === bh && r0 >= bl);
    if (ge) { r0 -= bl; let bw = r0 < 0 ? 1 : 0; if (bw) r0 += TWO32; r1 = r1 - bh - bw; if (r1 < 0) { r1 += TWO32; r2 = 0; } else r2 = 0; }
    q.push(ge ? 1 : 0);
    if (i < bits - 1) { r2 = r1 >>> 31; r1 = ((r1 << 1) | (r0 >>> 31)) >>> 0; r0 = (r0 << 1) >>> 0; }
  }
  return { q, rem: [r2, r1, r0] };
}
function div(c, a, b) {
  if (isNaN80(a) || isNaN80(b)) return nanOf(c, a, b);
  if (isBad(a) || isBad(b)) return invalid(c);
  const s = a.s ^ b.s;
  if (isInf(a)) { if (isInf(b)) return invalid(c); denIn(c, b); return INF(s); }
  if (isInf(b)) { denIn(c, a); return ZERO(s); }
  if (isZero(b)) { if (isZero(a)) return invalid(c); c.fsw |= ZE; return INF(s); }
  denIn(c, a, b);
  if (isZero(a)) return ZERO(s);
  const p = unpack(a), q = unpack(b);
  // 66 quotient bits: the first is the integer bit when p >= q, else the second is.
  const { q: bits, rem } = divBits(p.hi, p.lo, q.hi, q.lo, 98);
  let k = bits[0] ? 0 : 1, E = p.E - q.E - k;
  let hi = 0, lo = 0, x = 0;
  for (let i = 0; i < 96; i++) {
    const v = bits[k + i] || 0;
    if (i < 32) hi = hi * 2 + v; else if (i < 64) lo = lo * 2 + v; else x = x * 2 + v;
  }
  const sticky = bits.slice(k + 96).some((v) => v) || rem[0] || rem[1] || rem[2];
  return fin(c, s, E, hi, lo, (x | (sticky ? 1 : 0)) >>> 0);
}
/** Compare: -1 a<b, 0 equal, 1 a>b, 2 unordered. `quietOnly`: QNaNs do not raise IE (FUCOM). */
function cmp(c, a, b, quietOnly) {
  if (isNaN80(a) || isNaN80(b) || isBad(a) || isBad(b)) {
    const snan = (v) => isNaN80(v) && !(v.hi & 0x40000000);
    if (!quietOnly || snan(a) || snan(b) || isBad(a) || isBad(b)) c.fsw |= IE;
    return 2;
  }
  denIn(c, a, b);
  if (isZero(a) && isZero(b)) return 0;
  const key = (v) => (isZero(v) ? [0, 0, 0, 0] : [v.s ? -1 : 1, v.e, v.hi, v.lo]);
  const ka = key(a), kb = key(b);
  if (ka[0] !== kb[0]) return ka[0] < kb[0] ? -1 : 1;
  const sgn = ka[0] || kb[0];
  for (let i = 1; i < 4; i++) if (ka[i] !== kb[i]) return (ka[i] < kb[i] ? -1 : 1) * (sgn < 0 ? -1 : 1);
  return 0;
}
const setCC = (c, r) => { c.fsw = (c.fsw & ~(C0 | C1 | C2 | C3)) | (r === -1 ? C0 : r === 0 ? C3 : r === 2 ? C0 | C2 | C3 : 0); };
function setEflags(c, r) {
  c.flags &= ~(0x1 | 0x4 | 0x10 | 0x40 | 0x80 | 0x800);   // CF PF AF ZF SF OF
  c.flags |= r === -1 ? 0x1 : r === 0 ? 0x40 : r === 2 ? 0x45 : 0;
}

// ---- conversions ----
/** An integer (two's complement halves, `bits` wide) as an extended value: exact. */
function fromInt(lo, hi) {
  let s = 0; lo >>>= 0; hi >>>= 0;
  if (hi & 0x80000000) { s = 1; lo = (TWO32 - lo) % TWO32; hi = (~hi + (lo === 0 ? 1 : 0)) >>> 0; }
  if (!hi && !lo) return ZERO(0);
  const [nh, nl, , n] = norm(hi, lo, 0);
  return { s, e: BIAS + 63 - n, hi: nh, lo: nl };
}
/** Round to an integer by `rc`: { neg, hi, lo, inex } the magnitude, or null past 2^64. */
function toIntMag(v, rc) {
  const u = unpack(v);
  if (u.E >= 64) return null;
  let [hi, lo, x] = u.E >= 63 ? [u.hi, u.lo, 0] : shr(u.hi, u.lo, 0, 63 - u.E);
  const half = x >>> 31, rest = x & 0x7fffffff, inex = !!x;
  const up = rc === 0 ? !!(half && (rest || (lo & 1))) : rc === 1 ? u.s && inex : rc === 2 ? !u.s && inex : false;
  if (up) { lo += 1; if (lo >= TWO32) { lo = 0; hi += 1; if (hi >= TWO32) return null; } }
  return { neg: u.s, hi, lo, inex, up };
}
/** FIST/FISTP: `bits` 16, 32 or 64; the integer indefinite (0x8000...) when out of range or NaN. */
function toInt(c, v, bits, rc) {
  const indef = () => { c.fsw |= IE; return bits === 64 ? [0, 0x80000000] : [bits === 32 ? 0x80000000 : 0x8000, 0]; };
  if (isNaN80(v) || isInf(v) || isBad(v)) return indef();
  if (isZero(v)) return [0, 0];
  const m = toIntMag(v, rc);
  if (!m) return indef();
  const lim = bits === 64 ? [0x80000000, 0] : [0, bits === 32 ? 0x80000000 : 0x8000];   // 2^(bits-1) as hi, lo
  const over = m.hi > lim[0] || (m.hi === lim[0] && m.lo > lim[1]);
  const atLim = m.hi === lim[0] && m.lo === lim[1];
  if (over || (atLim && !m.neg)) return indef();
  c.fsw &= ~C1; if (m.inex) c.fsw |= PE | (m.up ? C1 : 0);
  let { hi, lo } = m;
  if (m.neg) { lo = (TWO32 - lo) % TWO32; hi = (~hi + (lo === 0 ? 1 : 0)) >>> 0; }
  if (bits === 16) return [lo & 0xffff, 0];
  if (bits === 32) return [lo >>> 0, 0];
  return [lo >>> 0, hi >>> 0];
}
/** A float (bits 32) or double (bits 64) from memory as an extended value: exact. */
function fromFloat(c, lo, hi, bits) {
  lo >>>= 0; hi >>>= 0;
  const [eb, fb, b] = bits === 32 ? [8, 23, 127] : [11, 52, 1023];
  const w = bits === 32 ? lo : hi;
  const s = w >>> 31, e = (w >>> (31 - eb)) & ((1 << eb) - 1);
  // the fraction, left-aligned below the integer bit: into hi:lo of the significand
  let fh, fl;
  if (bits === 32) { fh = (lo << 8) & 0x7fffff00; fl = 0; }
  else { fh = ((hi & 0xfffff) << 11) | (lo >>> 21); fl = (lo << 11) >>> 0; }
  fh >>>= 0;
  if (e === (1 << eb) - 1) {
    if (!fh && !fl) return INF(s);
    // An SNaN stays one: an arithmetic operand's kind decides which NaN wins (FLD quiets it, `load`).
    return { s, e: 0x7fff, hi: (fh | 0x80000000) >>> 0, lo: fl };
  }
  if (e === 0) {
    if (!fh && !fl) return ZERO(s);
    const [nh, nl, , n] = norm(fh, fl, 0);
    return { s, e: BIAS + (1 - b) - n, hi: nh, lo: nl, den: true };   // normal in 80 bits; DE when used
  }
  void fb;
  return { s, e: e - b + BIAS, hi: (fh | 0x80000000) >>> 0, lo: fl };
}
/** An extended value rounded to a float or double for memory: [lo, hi] (hi unused for a float). */
function toFloat(c, v, bits) {
  const [eb, prec, b] = bits === 32 ? [8, 24, 127] : [11, 53, 1023];
  const emax = b, emin = 1 - b, emask = (1 << eb) - 1;
  const pack = (s, ef, fh, fl) => (bits === 32
    ? [((s << 31) | (ef << 23) | ((fh >>> 8) & 0x7fffff)) >>> 0, 0]
    : [((fh << 21) | (fl >>> 11)) >>> 0, ((s << 31) | (ef << 20) | ((fh >>> 11) & 0xfffff)) >>> 0]);
  if (isNaN80(v) || isBad(v)) {
    if (isBad(v) || !(v.hi & 0x40000000)) c.fsw |= IE;
    const q = isBad(v) ? INDEF() : quiet(v);
    return pack(q.s, emask, q.hi, q.lo);
  }
  if (isInf(v)) return pack(v.s, emask, 0, 0);
  if (isZero(v)) return pack(v.s, 0, 0, 0);
  const u = unpack(v);
  const r = round(u.s, u.E, u.hi, u.lo, 0, prec, (c.fcw >> 10) & 3, emin, emax);
  c.fsw &= ~C1; if (r.inex) c.fsw |= PE | (r.up ? C1 : 0);
  if (r.ovf) { c.fsw |= OE; return r.E > emax ? pack(u.s, emask, 0, 0) : pack(u.s, emask - 1, r.hi, r.lo); }
  if (r.unf) c.fsw |= UE;
  if (!(r.hi & 0x80000000)) return pack(u.s, 0, r.hi, r.lo);
  return pack(u.s, r.E + b, r.hi, r.lo);
}

// The constants, to 66 bits: FLD1..FLDZ load them rounded by RC (SDM vol. 1, 8.3.8).
const KONST = {
  pi: [1, 0xc90fdaa2, 0x2168c234, 0xc4c6628b], l2e: [0, 0xb8aa3b29, 0x5c17f0bb, 0xbe87fed0],
  l2t: [1, 0xd49a784b, 0xcd1b8afe, 0x492b6f6d], lg2: [-2, 0x9a209a84, 0xfbcff798, 0x8f8959ac], ln2: [-1, 0xb17217f7, 0xd1cf79ab, 0xc9e3b398],
};
const konst = (c, k) => { const [E, hi, lo, x] = KONST[k]; const r = round(0, E, hi, lo, x, 64, (c.fcw >> 10) & 3, EMIN, EMAX); return { s: 0, e: r.E + BIAS, hi: r.hi, lo: r.lo }; };

/** FRNDINT: to an integer by RC, at full precision. */
function rndint(c, v) {
  if (isNaN80(v)) return nanOf(c, v, null);
  if (isBad(v)) return invalid(c);
  denIn(c, v);
  if (isInf(v) || isZero(v) || v.e - BIAS >= 63) return v;
  const m = toIntMag(v, (c.fcw >> 10) & 3);
  c.fsw &= ~C1; if (m.inex) c.fsw |= PE | (m.up ? C1 : 0);
  if (!m.hi && !m.lo) return ZERO(v.s);
  const r = fromInt(m.lo, m.hi); r.s = v.s; return r;
}
/** FSCALE: ST0 · 2^trunc(ST1). */
function scale(c, a, b) {
  if (isNaN80(a) || isNaN80(b)) return nanOf(c, a, b);
  if (isBad(a) || isBad(b)) return invalid(c);
  if (isInf(b)) {
    if (isZero(a) && !b.s) return invalid(c);
    if (isInf(a) && b.s) return invalid(c);
    return b.s ? ZERO(a.s) : isZero(a) ? a : INF(a.s);
  }
  denIn(c, a, b);
  if (isZero(a) || isInf(a)) return a;
  let n = 0;
  if (!isZero(b)) { const m = toIntMag(b, 3); n = !m || m.hi || m.lo > 0x10000 ? 0x10000 : m.lo; if (b.s) n = -n; }
  const u = unpack(a);
  return fin(c, u.s, u.E + n, u.hi, u.lo, 0, true);
}
/** FPREM (truncating, as the 8087) and FPREM1 (nearest, IEEE): partial when the exponents are 64 or more apart. */
function prem(c, a, b, ieee) {
  c.fsw &= ~(C0 | C1 | C2 | C3);
  if (isNaN80(a) || isNaN80(b)) return nanOf(c, a, b);
  if (isBad(a) || isBad(b) || isInf(a) || isZero(b)) return invalid(c);
  denIn(c, a, b);
  if (isZero(a) || isInf(b)) return a;
  const p = unpack(a), q = unpack(b), d = p.E - q.E;
  if (d < 0 && !(ieee && d === -1)) return a;
  if (d >= 64) {
    // Partial: reduce by 2^(d - n) multiples, n in 32..63 (Intel: an implementation choice).
    const n = 32 + ((d - 32) & 31), k = d - n;
    const { rem } = divBits(p.hi, p.lo, q.hi, q.lo, n + 1);
    const [h, l, x, z] = norm(rem[1], rem[2], 0);
    void rem[0];
    c.fsw |= C2;
    return fin(c, p.s, q.E + k - z + (rem[0] ? 1 : 0), h, l, x, true);
  }
  // Exact: the quotient's d+1 bits, then the remainder p - Q·q at q's exponent.
  let rh = 0, rl = 0, rx = 0, qlo = 0;
  if (d >= 0) {
    const { q: bits, rem } = divBits(p.hi, p.lo, q.hi, q.lo, d + 1);
    for (const v of bits) qlo = ((qlo << 1) | v) >>> 0;
    [rh, rl] = [rem[1], rem[2]];
    if (rem[0]) { [rh, rl, rx] = shr(rh, rl, 0, 1); rh = (rh | 0x80000000) >>> 0; }   // a 65-bit remainder (only before the last subtraction)
  } else { rh = p.hi; rl = p.lo; }
  let Er = d >= 0 ? q.E - (rx ? -1 : 0) : p.E, s = p.s;
  if (ieee) {
    // nearest: if the remainder is more than half of q (or exactly half and Q odd), take q - r.
    const r = { s: 0, e: 0, hi: rh, lo: rl }, rv = rh || rl ? { s: 0, E: Er, hi: rh, lo: rl } : null;
    if (rv) {
      const [nh, nl, , z] = norm(rv.hi, rv.lo, 0), E2 = rv.E - z;
      const cmpHalf = E2 + 1 > q.E || (E2 + 1 === q.E && (nh > q.hi || (nh === q.hi && nl > q.lo))) ? 1
        : E2 + 1 === q.E && nh === q.hi && nl === q.lo ? 0 : -1;
      if (cmpHalf > 0 || (cmpHalf === 0 && (qlo & 1))) {
        const diff = add({ fcw: 0x37f, fsw: 0 }, { s: 0, e: q.E + BIAS, hi: q.hi, lo: q.lo }, { s: 0, e: E2 + BIAS, hi: nh, lo: nl }, true);
        qlo += 1; s ^= 1;
        quotientCC(c, qlo);
        return { ...diff, s: diff.e || diff.hi || diff.lo ? s : p.s };
      }
      void r;
    }
  }
  if (!rh && !rl && !rx) { quotientCC(c, qlo); return ZERO(p.s); }
  const [h, l, x, z] = norm(rh, rl, rx);
  const v = fin(c, s, Er - z, h, l, x, true);   // exact: a remainder is never rounded
  quotientCC(c, qlo);                           // after fin, which clears C1
  return v;
}
/** FPREM/FPREM1's report of the quotient's low bits: Q2 in C0, Q1 in C3, Q0 in C1. */
const quotientCC = (c, q) => { c.fsw = (c.fsw & ~(C0 | C1 | C3)) | ((q >> 2) & 1 ? C0 : 0) | ((q >> 1) & 1 ? C3 : 0) | (q & 1 ? C1 : 0); };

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
          push(c, typeof v === 'string' ? konst(c, v) : v); c.fsw &= ~C1; return;
        }
        case 6:
          if (i === 6) { c.fsw = (c.fsw & ~0x3800) | (((top(c) - 1) & 7) << 11); c.fsw &= ~C1; return; }   // FDECSTP
          if (i === 7) { c.fsw = (c.fsw & ~0x3800) | (((top(c) + 1) & 7) << 11); c.fsw &= ~C1; return; }   // FINCSTP
          if (i === 5) { setST(c, 0, prem(c, st(c, 0), st(c, 1), true)); return; }                       // FPREM1
          break;
        case 7:
          switch (i) {
            case 0: setST(c, 0, prem(c, st(c, 0), st(c, 1), false)); return;                              // FPREM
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
