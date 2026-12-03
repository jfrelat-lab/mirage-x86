// f80.js — x87 80-bit extended-precision arithmetic in soft-float, without BigInt. No CPU state:
// every operation takes an FPU environment `env` — an object with `fcw` (the control word: PC in
// bits 8-9, RC in 10-11) and `fsw` (the status word: the exception flags IE DE ZE OE UE PE and C1
// are set in it) — and values { s, e (biased 0..0x7fff), hi, lo } (the 64-bit significand as
// uint32 halves, its integer bit explicit). An x87 executor passes itself as `env` (cpu64's x87.js;
// src/fpu.js in its exact mode, through the same executor).
//
// Arithmetic works on the unpacked form: a sign, an unbiased exponent and the significand as two
// uint32 halves `hi:lo` (hi bit 31 the integer bit), plus a third word `x` below them for the guard
// bits, with everything shifted out ORed into its bit 0 (sticky). Sums and differences align on
// those 96 bits; products go through 16-bit limbs, each partial product exact in a double; quotients,
// remainders and square roots are restoring, a bit at a time. One rounding routine (`round`) rounds
// to 24, 53 or 64 bits in the four modes, over the extended exponent range (results) or a float's or
// a double's (FST to memory), with gradual underflow and overflow to ∞ or the largest finite.
//
// NaNs follow the x87 rules (SDM vol. 1, 4.8.3.5 and table 4-7), which are not SSE's: a QNaN wins
// over an SNaN, and of two of the same kind the larger significand wins. An invalid operation
// (∞−∞, 0·∞, 0/0, ∞/∞, √−x) gives the real indefinite, −QNaN 0xC000000000000000.
// Checked against Berkeley SoftFloat 3e through TestFloat (tools/f80-vectors.mjs) and, through
// cpu64, against Unicorn and Rosetta (tools/test-x64-uc.mjs).

export const TWO32 = 4294967296, BIAS = 16383, EMIN = -16382, EMAX = 16383;
export const IE = 1, DE = 2, ZE = 4, OE = 8, UE = 16, PE = 32, SF = 64;
export const C0 = 0x100, C1 = 0x200, C2 = 0x400, C3 = 0x4000;

// ---- 96-bit helpers on [hi, lo, x] ----
/** Shift right by n with the bits shifted out ORed into bit 0 of x. */
export function shr(hi, lo, x, n) {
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
export function norm(hi, lo, x) {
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
export function round(s, E, hi, lo, x, prec, rc, emin, emax) {
  let den = false;
  // Tininess is detected after rounding (SDM vol. 1, 4.9.1.5: "the result of rounding with unbounded
  // exponent"): just below 2^emin, a value that rounds up to it at `prec` bits is not tiny.
  const edge = E === emin - 1 ? [hi, lo, x] : null;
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
  const unf = den && inex && !(edge && round(s, emin - 1, edge[0], edge[1], edge[2], prec, rc, -Infinity, emax).E === emin);
  if (E > emax) {
    const toInf = rc === 0 || (rc === 1 && s) || (rc === 2 && !s);
    if (toInf) return { E: emax + 1, hi: 0x80000000, lo: 0, inex: true, up: true, ovf: true, unf: false };
    return { E: emax, hi: prec === 24 ? 0xffffff00 : 0xffffffff, lo: prec === 64 ? 0xffffffff : prec === 53 ? 0xfffff800 : 0, inex: true, up: false, ovf: true, unf: false };
  }
  return { E, hi: hi >>> 0, lo: lo >>> 0, inex, up, ovf: false, unf };
}

// ---- values: { s, e (biased, 0..0x7fff), hi, lo } as stored ----
export const isNaN80 = (v) => v.e === 0x7fff && !(v.hi === 0x80000000 && v.lo === 0);
export const isInf = (v) => v.e === 0x7fff && v.hi === 0x80000000 && v.lo === 0;
export const isZero = (v) => v.e === 0 && !v.hi && !v.lo;
/** An unnormal or a pseudo-NaN/∞ (exponent set, integer bit clear): an invalid operand on a 387+. */
export const isBad = (v) => v.e !== 0 && !(v.hi & 0x80000000);
export const INDEF = () => ({ s: 1, e: 0x7fff, hi: 0xc0000000, lo: 0 });
export const ZERO = (s) => ({ s, e: 0, hi: 0, lo: 0 });
export const INF = (s) => ({ s, e: 0x7fff, hi: 0x80000000, lo: 0 });

/** A finite nonzero value as { s, E (unbiased), hi, lo } with hi bit 31 set (denormals normalized). */
export function unpack(v) {
  if (v.e !== 0) return { s: v.s, E: v.e - BIAS, hi: v.hi, lo: v.lo };
  const [hi, lo, , n] = norm(v.hi, v.lo, 0);
  return { s: v.s, E: EMIN - n, hi, lo };                  // a (pseudo-)denormal's exponent is 1 - BIAS
}

export const PREC = [24, 64, 53, 64];
/**
 * A result from an exact or rounded unpacked magnitude, in the control word's mode and at its
 * precision; `full` at 64 bits whatever PC says (PC governs only FADD FSUB FMUL FDIV and their kin).
 */
export function fin(c, s, E, hi, lo, x, full) {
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
export const quiet = (v) => ({ s: v.s, e: v.e, hi: (v.hi | 0x40000000) >>> 0, lo: v.lo });
/** The NaN an operation on a and b (at least one a NaN) returns, x87's way. */
export function nanOf(c, a, b) {
  const an = isNaN80(a), bn = b && isNaN80(b);
  if ((an && !(a.hi & 0x40000000)) || (bn && !(b.hi & 0x40000000))) c.fsw |= IE;   // an SNaN
  if (an && bn) {
    const aq = a.hi & 0x40000000, bq = b.hi & 0x40000000;
    if (aq && !bq) return a;
    if (bq && !aq) return b;
    // the larger significand; of two equal ones the positive (Rosetta, QEMU and SoftFloat agree)
    const ah = (a.hi | 0x40000000) >>> 0, bh = (b.hi | 0x40000000) >>> 0;
    const big = ah > bh || (ah === bh && (a.lo > b.lo || (a.lo === b.lo && !a.s))) ? a : b;
    return quiet(big);
  }
  return quiet(an ? a : b);
}
export const invalid = (c) => { c.fsw |= IE; return INDEF(); };
/** DE for a denormal operand, raised only once no NaN operand has decided the result (SDM vol. 1, 8.7). */
export const denIn = (c, ...vs) => { for (const v of vs) if (v.den || (v.e === 0 && (v.hi || v.lo))) c.fsw |= DE; };

// ---- arithmetic ----
export function add(c, a, b, negB) {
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
export function mul128(ah, al, bh, bl) {
  const a = [al & 0xffff, al >>> 16, ah & 0xffff, ah >>> 16], b = [bl & 0xffff, bl >>> 16, bh & 0xffff, bh >>> 16];
  const r = new Array(8).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) r[i + j] += a[i] * b[j];
  for (let i = 0; i < 7; i++) { const carry = Math.floor(r[i] / 65536); r[i] -= carry * 65536; r[i + 1] += carry; }
  return [r[7] * 65536 + r[6], r[5] * 65536 + r[4], r[3] * 65536 + r[2], r[1] * 65536 + r[0]];
}
export function mul(c, a, b) {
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
export function divBits(ah, al, bh, bl, bits) {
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
export function div(c, a, b) {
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
export function cmp(c, a, b, quietOnly) {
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
// ---- conversions ----
/** An integer (two's complement halves, `bits` wide) as an extended value: exact. */
export function fromInt(lo, hi) {
  let s = 0; lo >>>= 0; hi >>>= 0;
  if (hi & 0x80000000) { s = 1; lo = (TWO32 - lo) % TWO32; hi = (~hi + (lo === 0 ? 1 : 0)) >>> 0; }
  if (!hi && !lo) return ZERO(0);
  const [nh, nl, , n] = norm(hi, lo, 0);
  return { s, e: BIAS + 63 - n, hi: nh, lo: nl };
}
/** Round to an integer by `rc`: { neg, hi, lo, inex } the magnitude, or null past 2^64. */
export function toIntMag(v, rc) {
  const u = unpack(v);
  if (u.E >= 64) return null;
  let [hi, lo, x] = u.E >= 63 ? [u.hi, u.lo, 0] : shr(u.hi, u.lo, 0, 63 - u.E);
  const half = x >>> 31, rest = x & 0x7fffffff, inex = !!x;
  const up = rc === 0 ? !!(half && (rest || (lo & 1))) : rc === 1 ? u.s && inex : rc === 2 ? !u.s && inex : false;
  if (up) { lo += 1; if (lo >= TWO32) { lo = 0; hi += 1; if (hi >= TWO32) return null; } }
  return { neg: u.s, hi, lo, inex, up };
}
/** FIST/FISTP: `bits` 16, 32 or 64; the integer indefinite (0x8000...) when out of range or NaN. */
export function toInt(c, v, bits, rc) {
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
export function fromFloat(c, lo, hi, bits) {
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
export function toFloat(c, v, bits) {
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
export const KONST = {
  pi: [1, 0xc90fdaa2, 0x2168c234, 0xc4c6628b], l2e: [0, 0xb8aa3b29, 0x5c17f0bb, 0xbe87fed0],
  l2t: [1, 0xd49a784b, 0xcd1b8afe, 0x492b6f6d], lg2: [-2, 0x9a209a84, 0xfbcff798, 0x8f8959ac], ln2: [-1, 0xb17217f7, 0xd1cf79ab, 0xc9e3b398],
};
export const konst = (c, k) => { const [E, hi, lo, x] = KONST[k]; const r = round(0, E, hi, lo, x, 64, (c.fcw >> 10) & 3, EMIN, EMAX); return { s: 0, e: r.E + BIAS, hi: r.hi, lo: r.lo }; };

/** FRNDINT: to an integer by RC, at full precision. */
export function rndint(c, v) {
  if (isNaN80(v)) return nanOf(c, v, null);
  if (isBad(v)) return invalid(c);
  denIn(c, v);
  if (isInf(v) || isZero(v) || v.e - BIAS >= 63) return v;
  const m = toIntMag(v, (c.fcw >> 10) & 3);
  c.fsw &= ~C1; if (m.inex) c.fsw |= PE | (m.up ? C1 : 0);
  if (!m.hi && !m.lo) return ZERO(v.s);
  const r = fromInt(m.lo, m.hi); r.s = v.s; return r;
}
/**
 * FSQRT: the square root, rounded at PC (SDM vol. 1, 8.1.5.2: FSQRT is one of the operations PC
 * governs). Restoring, two radicand bits a step: the radicand is the significand shifted to 131 or
 * 132 bits, so the root has 66 (64 and two guard bits), the remainder the sticky bit. Limbs of
 * 24 bits in doubles keep every step exact.
 */
export function sqrt(c, a) {
  if (isNaN80(a)) return nanOf(c, a, null);
  if (isBad(a) || (a.s && !isZero(a))) return invalid(c);
  denIn(c, a);
  if (isZero(a) || isInf(a)) return a;
  const u = unpack(a), s = (u.E - 63) & 1 ? 67 : 68;        // E - 63 - s even
  const bit = (n) => (n < 0 || n > 63 ? 0 : n >= 32 ? (u.hi >>> (n - 32)) & 1 : (u.lo >>> n) & 1);
  const L = 24, B = 1 << L;
  const shl = (x, k, add) => {                                // x * 2^k + add, k <= 2, 4 limbs
    let carry = add;
    for (let i = 0; i < 4; i++) { const v = x[i] * (1 << k) + carry; carry = Math.floor(v / B); x[i] = v - carry * B; }
  };
  const ge = (x, y) => { for (let i = 3; i >= 0; i--) if (x[i] !== y[i]) return x[i] > y[i]; return true; };
  const sub = (x, y) => { let bw = 0; for (let i = 0; i < 4; i++) { let v = x[i] - y[i] - bw; bw = v < 0 ? 1 : 0; if (bw) v += B; x[i] = v; } };
  const rem = [0, 0, 0, 0], q = [0, 0, 0, 0], t = [0, 0, 0, 0];
  for (let j = 65; j >= 0; j--) {
    shl(rem, 2, bit(2 * j + 1 - s) * 2 + bit(2 * j - s));
    t[0] = q[0]; t[1] = q[1]; t[2] = q[2]; t[3] = q[3]; shl(t, 2, 1);
    if (ge(rem, t)) { sub(rem, t); shl(q, 1, 1); } else shl(q, 1, 0);
  }
  // q: 66 bits in limbs of 24 -> hi (bits 65..34), lo (33..2), x (1..0 at its top, then sticky)
  const qb = (n) => (Math.floor(q[Math.floor(n / L)] / (1 << (n % L))) & 1);
  let hi = 0, lo = 0;
  for (let n = 65; n >= 34; n--) hi = hi * 2 + qb(n);
  for (let n = 33; n >= 2; n--) lo = lo * 2 + qb(n);
  const sticky = rem[0] || rem[1] || rem[2] || rem[3];
  const x = ((qb(1) << 31) | (qb(0) << 30) | (sticky ? 1 : 0)) >>> 0;
  return fin(c, 0, 65 + (u.E - 63 - s) / 2, hi, lo, x);
}
/** FSCALE: ST0 · 2^trunc(ST1). */
export function scale(c, a, b) {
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
export function prem(c, a, b, ieee) {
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
        // q - r, exact (r is at least q/2), subtracted K binades up where both are normal even when
        // q or r is below the normal range, then packed back down (a denormal result stays exact)
        const K = q.E < EMIN + 130 ? 200 : 0;
        const diff = add({ fcw: 0x37f, fsw: 0 }, { s: 0, e: q.E + K + BIAS, hi: q.hi, lo: q.lo }, { s: 0, e: E2 + K + BIAS, hi: nh, lo: nl }, true);
        qlo += 1; s ^= 1;
        let v;
        if (isZero(diff)) v = ZERO(p.s);
        else { const d = unpack(diff); v = fin(c, s, d.E - K, d.hi, d.lo, 0, true); }
        quotientCC(c, qlo);
        return v;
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
export const quotientCC = (c, q) => { c.fsw = (c.fsw & ~(C0 | C1 | C3)) | ((q >> 2) & 1 ? C0 : 0) | ((q >> 1) & 1 ? C3 : 0) | (q & 1 ? C1 : 0); };


// ---- doubles: the double x87 model's registers and src/fpu.js's, to and from 80 bits ----
const dsc = new ArrayBuffer(8), d64 = new Float64Array(dsc), w32 = new Uint32Array(dsc);
/** v * 2^n for any integer n, by factors a double holds (2^±1000), so none is 0 or ∞ itself. */
export function ldexp(v, n) {
  if (v === 0 || !Number.isFinite(v)) return v;
  while (n > 1000) { v *= 2 ** 1000; n -= 1000; }
  while (n < -1000) { v *= 2 ** -1000; n += 1000; }
  return v * 2 ** n;
}

/** An 80-bit value (sign, biased exponent, significand halves) as the nearest double. */
export function f80ToNumber(s, e, hi, lo) {
  if (e === 0x7fff) {
    if (!(hi & 0x7fffffff) && !lo) return s ? -Infinity : Infinity;
    w32[1] = (s << 31) | 0x7ff00000 | ((hi >>> 11) & 0xfffff); w32[0] = ((hi << 21) | (lo >>> 11)) >>> 0;
    if (!(w32[1] & 0xfffff) && !w32[0]) w32[1] |= 0x80000;   // a payload all in the low bits: still a NaN
    return d64[0];
  }
  const m = hi * TWO32 + lo;                                  // rounded once to 53 bits, nearest-even
  const v = ldexp(m, (e || 1) - 16383 - 63);
  return s ? -v : v;
}
/** A double as the 80-bit value it is exactly: [s, e, hi, lo]. */
export function numberToF80(v) {
  d64[0] = v;
  const h = w32[1], l = w32[0], s = h >>> 31, ex = (h >>> 20) & 0x7ff;
  if (ex === 0x7ff) return [s, 0x7fff, (0x80000000 | ((h & 0xfffff) << 11) | (l >>> 21)) >>> 0, (l << 11) >>> 0];
  if (ex === 0) {
    if (!(h & 0xfffff) && !l) return [s, 0, 0, 0];
    const r = numberToF80(v * 2 ** 64); r[1] -= 64; return r;   // a double denormal is an 80-bit normal
  }
  return [s, ex - 1023 + 16383, (0x80000000 | ((h & 0xfffff) << 11) | (l >>> 21)) >>> 0, (l << 11) >>> 0];
}

