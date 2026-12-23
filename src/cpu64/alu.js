// cpu64/alu.js — x86 arithmetic on 8/16/32/64-bit operands, with no BigInt.
//
// A 64-bit value is a pair of int32 halves (lo, hi). Every function here is pure: it takes the
// operands as numbers, returns the low half of the result and leaves the high half in `out.h` and
// the six arithmetic flags (CF PF AF ZF SF OF, in their RFLAGS positions) in `out.f`. Nothing
// allocates. The interpreter calls these; a recompiler can call the same functions from the code it
// generates, or inline them, without a CPU object in hand.
//
// Carries: a 32-bit half is added as unsigned doubles ((a >>> 0) + (b >>> 0) + c) — exact below
// 2^53 — and the carry is the comparison with 2^32. A product's high half comes from the double one (mulHi), so
// every partial product is exact; 128/64 division is shift-and-subtract on 32-bit limbs, with a
// double fast path when the operands are below 2^53.

export const CF = 0x1, PF = 0x4, AF = 0x10, ZF = 0x40, SF = 0x80, DF = 0x400, OF = 0x800;
export const ARITH = CF | PF | AF | ZF | SF | OF;
const TWO32 = 4294967296;

/** Result side channel: high half and flags of the last operation. */
export const out = { h: 0, f: 0, q: 0, qh: 0, r: 0, rh: 0, w2: 0, w3: 0 };

export const PARITY = new Uint8Array(256);
for (let i = 0; i < 256; i++) { let p = 1; for (let b = i; b; b >>= 1) p ^= b & 1; PARITY[i] = p ? PF : 0; }

export const MASK = { 8: 0xff, 16: 0xffff, 32: 0xffffffff };
const SIGN = { 8: 0x80, 16: 0x8000, 32: 0x80000000 };

/** SF ZF PF of a result already reduced to its size (hi used only for 64). */
export function szp(sz, lo, hi) {
  if (sz === 64) return PARITY[lo & 0xff] | ((lo | hi) === 0 ? ZF : 0) | (hi < 0 ? SF : 0);
  return PARITY[lo & 0xff] | ((lo & MASK[sz]) === 0 ? ZF : 0) | ((lo & SIGN[sz]) !== 0 ? SF : 0);
}

// ---- ADD / ADC / SUB / SBB / logic ------------------------------------------------------------

export function add(sz, al, ah, bl, bh, c) {
  if (sz === 64) {
    const l = (al >>> 0) + (bl >>> 0) + c, rl = l | 0;
    const h = (ah >>> 0) + (bh >>> 0) + (l >= TWO32 ? 1 : 0), rh = h | 0;
    out.h = rh;
    out.f = szp(64, rl, rh) | (h >= TWO32 ? CF : 0) | ((al ^ bl ^ rl) & AF) | (((ah ^ rh) & (bh ^ rh)) < 0 ? OF : 0);
    return rl;
  }
  const M = MASK[sz], a = (al & M) >>> 0, b = (bl & M) >>> 0, r = a + b + c, res = (r & M) >>> 0;
  out.h = 0;
  out.f = szp(sz, res, 0) | (r > M ? CF : 0) | ((a ^ b ^ res) & AF) | (((a ^ res) & (b ^ res) & SIGN[sz]) !== 0 ? OF : 0);
  return res | 0;
}

export function sub(sz, al, ah, bl, bh, c) {
  if (sz === 64) {
    const l = (al >>> 0) - (bl >>> 0) - c, rl = l | 0;
    const h = (ah >>> 0) - (bh >>> 0) - (l < 0 ? 1 : 0), rh = h | 0;
    out.h = rh;
    out.f = szp(64, rl, rh) | (h < 0 ? CF : 0) | ((al ^ bl ^ rl) & AF) | (((ah ^ bh) & (ah ^ rh)) < 0 ? OF : 0);
    return rl;
  }
  const M = MASK[sz], a = (al & M) >>> 0, b = (bl & M) >>> 0, r = a - b - c, res = (r & M) >>> 0;
  out.h = 0;
  out.f = szp(sz, res, 0) | (r < 0 ? CF : 0) | ((a ^ b ^ res) & AF) | (((a ^ b) & (a ^ res) & SIGN[sz]) !== 0 ? OF : 0);
  return res | 0;
}

/** The eight group-1 operations, by their ModRM reg field: ADD OR ADC SBB AND SUB XOR CMP. */
export function alu(op, sz, al, ah, bl, bh, cf) {
  switch (op) {
    case 0: return add(sz, al, ah, bl, bh, 0);
    case 2: return add(sz, al, ah, bl, bh, cf);
    case 3: return sub(sz, al, ah, bl, bh, cf);
    case 5: case 7: return sub(sz, al, ah, bl, bh, 0);
    default: {
      let l, h;
      if (op === 1) { l = al | bl; h = ah | bh; } else if (op === 4) { l = al & bl; h = ah & bh; } else { l = al ^ bl; h = ah ^ bh; }
      if (sz !== 64) { l = (l & MASK[sz]) | 0; h = 0; }
      out.h = h; out.f = szp(sz, l, h);       // CF = OF = 0; AF undefined, left 0
      return l;
    }
  }
}

// ---- shifts on a 64-bit pair (no flags) -------------------------------------------------------

/** (lo,hi) << c for 0 <= c <= 63. */
export function shl64(l, h, c) {
  if (c === 0) { out.h = h; return l; }
  if (c < 32) { out.h = (h << c) | (l >>> (32 - c)); return l << c; }
  out.h = l << (c - 32); return 0;
}
/** (lo,hi) >>> c (logical) for 0 <= c <= 63. */
export function shr64(l, h, c) {
  if (c === 0) { out.h = h; return l; }
  if (c < 32) { out.h = h >>> c | 0; return (l >>> c) | (h << (32 - c)); }
  out.h = 0; return (h >>> (c - 32)) | 0;
}
/** (lo,hi) >> c (arithmetic) for 0 <= c <= 63. */
export function sar64(l, h, c) {
  if (c === 0) { out.h = h; return l; }
  if (c < 32) { out.h = h >> c; return (l >>> c) | (h << (32 - c)); }
  out.h = h >> 31; return h >> (c - 32);
}
/** Bit n (0..63) of a pair. */
export const bit64 = (l, h, n) => (n < 32 ? l >>> n : h >>> (n - 32)) & 1;

const msbOf = (sz, lo, hi) => sz === 64 ? hi >>> 31 : (lo >>> (sz - 1)) & 1;

/**
 * Group-2 shifts and rotates: op = ModRM reg field (ROL ROR RCL RCR SHL SHR SAL SAR), `c` the count
 * already masked to 5 bits (6 for 64-bit). `flags` is the current RFLAGS; the new RFLAGS is left in
 * out.f (the whole word, since rotates keep SF/ZF/PF and a zero count changes nothing).
 */
export function shift(op, sz, l, h, c, flags) {
  out.f = flags;
  if (sz !== 64) { l = (l & MASK[sz]) >>> 0; h = 0; }
  if (c === 0) { out.h = h; return sz === 64 ? l : l | 0; }
  const top = sz - 1;
  let rl, rh = 0, cf, of;
  switch (op) {
    case 0: case 1: {                                         // ROL, ROR
      const n = c % sz;
      if (sz === 64) {
        const s = op === 0 ? n : (64 - n) & 63;
        const al = shl64(l, h, s), ah = out.h;
        const bl = shr64(l, h, (64 - s) & 63), bh = out.h;
        rl = s === 0 ? l : al | bl; rh = s === 0 ? h : ah | bh;
      } else {
        const s = op === 0 ? n : (sz - n) % sz;
        rl = s === 0 ? l : (((l << s) | (l >>> (sz - s))) & MASK[sz]) >>> 0;
      }
      if (op === 0) { cf = rl & 1; of = msbOf(sz, rl, rh) ^ cf; }
      else { cf = msbOf(sz, rl, rh); of = cf ^ (sz === 64 ? (rh >>> 30) & 1 : (rl >>> (top - 1)) & 1); }
      out.f = (flags & ~(CF | OF)) | cf | (of ? OF : 0);
      break;
    }
    case 2: case 3: {                                         // RCL, RCR: rotate through CF, a bit at a time
      let n = sz === 8 ? c % 9 : sz === 16 ? c % 17 : c;
      cf = flags & 1; rl = l; rh = h;
      while (n-- > 0) {
        if (op === 2) {
          const o = msbOf(sz, rl, rh);
          if (sz === 64) { rh = (rh << 1) | (rl >>> 31); rl = (rl << 1) | cf; }
          else rl = (((rl << 1) | cf) & MASK[sz]) >>> 0;
          cf = o;
        } else {
          const o = rl & 1;
          if (sz === 64) { rl = (rl >>> 1) | (rh << 31); rh = (rh >>> 1) | (cf << 31); }
          else rl = ((rl >>> 1) | (cf << top)) >>> 0;
          cf = o;
        }
      }
      of = op === 2 ? msbOf(sz, rl, rh) ^ cf : msbOf(sz, rl, rh) ^ (sz === 64 ? (rh >>> 30) & 1 : (rl >>> (top - 1)) & 1);
      out.f = (flags & ~(CF | OF)) | cf | (of ? OF : 0);
      break;
    }
    case 4: case 6: {                                         // SHL/SAL
      if (sz === 64) { rl = shl64(l, h, c); rh = out.h; cf = bit64(l, h, 64 - c); }
      else { rl = c < 32 ? ((l << c) & MASK[sz]) >>> 0 : 0; cf = c <= sz ? (l >>> (sz - c)) & 1 : 0; }
      of = msbOf(sz, rl, rh) ^ cf;
      out.f = (flags & ~ARITH) | szp(sz, rl | 0, rh) | cf | (of ? OF : 0);
      break;
    }
    case 5: {                                                 // SHR
      if (sz === 64) { rl = shr64(l, h, c); rh = out.h; cf = bit64(l, h, c - 1); }
      else { rl = l >>> c; cf = (l >>> (c - 1)) & 1; }
      of = msbOf(sz, l, h);
      out.f = (flags & ~ARITH) | szp(sz, rl | 0, rh) | cf | (of ? OF : 0);
      break;
    }
    case 7: {                                                 // SAR
      if (sz === 64) { rl = sar64(l, h, c); rh = out.h; cf = c === 32 ? l >>> 31 : c < 32 ? (l >>> (c - 1)) & 1 : (h >> (c - 33)) & 1; }
      else {
        const sl = (l << (32 - sz)) >> (32 - sz);
        rl = ((sl >> Math.min(c, 31)) & MASK[sz]) >>> 0; cf = (sl >> Math.min(c - 1, 31)) & 1;
      }
      out.f = (flags & ~ARITH) | szp(sz, rl | 0, rh) | cf;
      break;
    }
  }
  out.h = rh;
  return rl | 0;
}

/** SHLD (left=true) / SHRD: dst shifted by c (1..sz-1 meaningful), filled from src. */
export function shiftd(left, sz, dl, dh, sl, sh, c, flags) {
  out.f = flags;
  if (c === 0) { out.h = dh; return dl; }
  let rl, rh = 0, cf;
  if (sz === 64) {
    if (left) {
      const al = shl64(dl, dh, c), ah = out.h, bl = shr64(sl, sh, 64 - c), bh = out.h;
      rl = al | bl; rh = ah | bh; cf = bit64(dl, dh, 64 - c);
    } else {
      const al = shr64(dl, dh, c), ah = out.h, bl = shl64(sl, sh, 64 - c), bh = out.h;
      rl = al | bl; rh = ah | bh; cf = bit64(dl, dh, c - 1);
    }
  } else {
    const M = MASK[sz], d = (dl & M) >>> 0, s = (sl & M) >>> 0;
    // (16-bit with c > 16 is architecturally undefined; the generator does not ask for it)
    if (left) { rl = (((d << c) | (c === sz ? s : s >>> (sz - c))) & M) >>> 0; cf = (d >>> (sz - c)) & 1; }
    else { rl = (((d >>> c) | (c === sz ? s : s << (sz - c))) & M) >>> 0; cf = (d >>> (c - 1)) & 1; }
  }
  const top = sz === 64 ? rh >>> 31 : ((rl >>> (sz - 1)) & 1);
  const dtop = sz === 64 ? dh >>> 31 : (((dl & MASK[sz]) >>> (sz - 1)) & 1);
  out.f = (flags & ~ARITH) | szp(sz, rl | 0, rh) | cf | ((top ^ dtop) ? OF : 0);
  out.h = rh;
  return rl | 0;
}
// ---- multiplication ----------------------------------------------------------------------------

/**
 * The high half (int32) of the unsigned 32x32 -> 64 product. The double product is off by at most 2^10; less the low half
 * (Math.imul's) the exact one is a multiple of 2^32, so the nearest is it. The 0.5 is needed: 0xfffffffd * 0x200001 comes
 * out just below 2^53.
 */
export const mulHi = (a, b) => ((a >>> 0) * (b >>> 0) - (Math.imul(a, b) >>> 0)) / TWO32 + 0.5 | 0;

/** Unsigned 32x32 -> 64: low half returned (int32), high half in out.h (int32). */
export function mulU32(a, b) {
  out.h = mulHi(a, b);
  return Math.imul(a, b);
}

/** Unsigned 64x64 -> 128: limb 0 returned; limbs 1..3 in out.h, out.w2, out.w3 (all int32). */
export function mulU64(al, ah, bl, bh) {
  const p0l = Math.imul(al, bl), p0h = mulHi(al, bl) >>> 0;
  const p1l = Math.imul(al, bh) >>> 0, p1h = mulHi(al, bh) >>> 0;
  const p2l = Math.imul(ah, bl) >>> 0, p2h = mulHi(ah, bl) >>> 0;
  const p3l = Math.imul(ah, bh) >>> 0, p3h = mulHi(ah, bh) >>> 0;
  const s1 = p0h + p1l + p2l, c1 = Math.floor(s1 / TWO32);
  const s2 = p1h + p2h + p3l + c1, c2 = Math.floor(s2 / TWO32);
  out.h = s1 | 0; out.w2 = s2 | 0; out.w3 = (p3h + c2) | 0;
  return p0l;
}

/**
 * Signed 64x64 -> 128 (IMUL): the unsigned product, with the high 64 bits corrected by
 * subtracting b when a < 0 and a when b < 0. Limbs as mulU64.
 */
export function mulS64(al, ah, bl, bh) {
  const r0 = mulU64(al, ah, bl, bh);
  let r1 = out.h, r2 = out.w2, r3 = out.w3;
  if (ah < 0) { const l = (r2 >>> 0) - (bl >>> 0); r2 = l | 0; r3 = ((r3 >>> 0) - (bh >>> 0) - (l < 0 ? 1 : 0)) | 0; }
  if (bh < 0) { const l = (r2 >>> 0) - (al >>> 0); r2 = l | 0; r3 = ((r3 >>> 0) - (ah >>> 0) - (l < 0 ? 1 : 0)) | 0; }
  out.h = r1; out.w2 = r2; out.w3 = r3;
  return r0;
}

/** Signed 32x32 -> 64: low half returned, high half in out.h. */
export function mulS32(a, b) {
  const lo = mulU32(a, b);
  let hi = out.h;
  if (a < 0) hi = (hi - b) | 0;
  if (b < 0) hi = (hi - a) | 0;
  out.h = hi;
  return lo;
}

// ---- division ----------------------------------------------------------------------------------

/**
 * Unsigned (n3:n2:n1:n0) / (dh:dl) where the 128-bit dividend's high 64 bits are below the divisor
 * (the caller checks that, it is #DE otherwise), so the quotient fits in 64 bits. Quotient in
 * out.q/out.qh, remainder in out.r/out.rh (all int32).
 */
export function divU128(n0, n1, n2, n3, dl, dh) {
  // Fast path: everything below 2^52 (so q*d stays exact) and no high half — plain doubles, then corrected.
  if (n2 === 0 && n3 === 0 && (n1 >>> 0) < 0x100000 && (dh >>> 0) < 0x100000) {
    const n = (n1 >>> 0) * TWO32 + (n0 >>> 0), d = (dh >>> 0) * TWO32 + (dl >>> 0);
    let q = Math.floor(n / d), r = n - q * d;
    if (r < 0) { q--; r += d; } else if (r >= d) { q++; r -= d; }
    out.q = q | 0; out.qh = Math.floor(q / TWO32) | 0;
    out.r = r | 0; out.rh = Math.floor(r / TWO32) | 0;
    return;
  }
  // Restoring division, one bit of the low 64 at a time; the remainder needs 65 bits mid-step.
  let rl = n2 >>> 0, rh = n3 >>> 0, ql = 0, qh = 0;
  const DL = dl >>> 0, DH = dh >>> 0;
  for (let i = 63; i >= 0; i--) {
    const bit = (i >= 32 ? n1 >>> (i - 32) : n0 >>> i) & 1;
    const over = rh >>> 31;                                   // the 65th bit after the shift
    rh = ((rh << 1) | (rl >>> 31)) >>> 0; rl = ((rl << 1) | bit) >>> 0;
    if (over || rh > DH || (rh === DH && rl >= DL)) {
      const l = rl - DL; rl = l >>> 0; rh = (rh - DH - (l < 0 ? 1 : 0)) >>> 0;
      if (i >= 32) qh |= 1 << (i - 32); else ql |= 1 << i;
    }
  }
  out.q = ql | 0; out.qh = qh | 0; out.r = rl | 0; out.rh = rh | 0;
}

/**
 * DIV (IDIV when `signed`) of size sz: the dividend is AX, DX:AX, EDX:EAX or RDX:RAX, given as the
 * halves of RAX (a0, a1) and RDX (d0, d1); the divisor (vl, vh). Returns false for #DE (a zero
 * divisor, a quotient that does not fit); otherwise the quotient is in out.q/out.qh and the
 * remainder in out.r/out.rh (int32 halves; below 64, in out.q and out.r). The interpreter and the
 * recompiler both call it.
 */
export function divide(sz, signed, a0, a1, d0, d1, vl, vh) {
  if (sz === 8 || sz === 16) {
    const M = MASK[sz];
    let n, d;
    if (sz === 8) n = a0 & 0xffff; else n = ((d0 & 0xffff) * 65536 + (a0 & 0xffff));
    d = vl & M;
    if (signed) { n = sz === 8 ? (n << 16) >> 16 : n | 0; d = sz === 8 ? (d << 24) >> 24 : (d << 16) >> 16; }
    if (d === 0) return false;
    const q = Math.trunc(n / d), r = n - q * d;
    if (signed ? (q > (M >> 1) || q < -((M >> 1) + 1)) : q > M) return false;
    out.q = q; out.qh = 0; out.r = r; out.rh = 0;
    return true;
  }
  // 32: EDX:EAX / r32 — 64: RDX:RAX / r64, as 128/64 on limbs.
  let n0, n1, n2, n3;
  if (sz === 32) { n0 = a0; n1 = d0; n2 = 0; n3 = 0; vh = 0; }
  else { n0 = a0; n1 = a1; n2 = d0; n3 = d1; }
  if ((vl | vh) === 0) return false;
  let nneg = false, dneg = false;
  if (signed) {
    if (sz === 32) {
      if (n1 < 0) { nneg = true; n0 = neg64(n0, n1); n1 = out.h; }
      if (vl < 0) { dneg = true; vl = -vl | 0; }
    } else {
      if (n3 < 0) {                                         // negate the 128-bit dividend
        nneg = true;
        n0 = ~n0; n1 = ~n1; n2 = ~n2; n3 = ~n3;
        let c = 1, t;
        t = (n0 >>> 0) + c; n0 = t | 0; c = t >= TWO32 ? 1 : 0;
        t = (n1 >>> 0) + c; n1 = t | 0; c = t >= TWO32 ? 1 : 0;
        t = (n2 >>> 0) + c; n2 = t | 0; c = t >= TWO32 ? 1 : 0;
        n3 = (n3 + c) | 0;
      }
      if (vh < 0) { dneg = true; vl = neg64(vl, vh); vh = out.h; }
    }
  }
  // The quotient must fit: high half of the dividend below the divisor (unsigned).
  if (sz === 32 ? !((n1 >>> 0) < (vl >>> 0) || signed) : !ltU64(n2, n3, vl, vh)) return false;
  divU128(n0, n1, n2, n3, vl, vh);
  let ql = out.q, qh = out.qh, rl = out.r, rh = out.rh;
  if (signed) {
    const qneg = nneg !== dneg;
    if (sz === 32) {
      // q must fit in a signed 32: |q| <= 2^31 if negative, < 2^31 if positive
      if (qh !== 0 || (qneg ? (ql >>> 0) > 0x80000000 : (ql >>> 0) > 0x7fffffff)) return false;
      if (qneg) ql = -ql | 0;
      if (nneg) rl = -rl | 0;
    } else {
      if (qneg ? ((qh >>> 0) > 0x80000000 || (qh === (0x80000000 | 0) && ql !== 0)) : qh < 0) return false;
      if (qneg) { ql = neg64(ql, qh); qh = out.h; }
      if (nneg) { rl = neg64(rl, rh); rh = out.h; }
    }
  }
  out.q = ql; out.qh = qh; out.r = rl; out.rh = rh;
  return true;
}

/** Unsigned compare of two pairs: a < b. */
export const ltU64 = (al, ah, bl, bh) => (ah >>> 0) < (bh >>> 0) || (ah === bh && (al >>> 0) < (bl >>> 0));

/** Negate a pair: low half returned, high in out.h. */
export function neg64(l, h) {
  const nl = (-(l >>> 0)) | 0;
  out.h = (~h + (l === 0 ? 1 : 0)) | 0;
  return nl;
}

// ---- bit scans ----------------------------------------------------------------------------------

export const bsf32 = (x) => 31 - Math.clz32(x & -x);
export const bsr32 = (x) => 31 - Math.clz32(x);

export function bswap32(x) {
  return ((x & 0xff) << 24) | ((x & 0xff00) << 8) | ((x >>> 8) & 0xff00) | (x >>> 24);
}
