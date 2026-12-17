// cpu64/sse.js — SSE and SSE2 for the x86-64 CPU: XMM0-15, MXCSR, and the instructions compiled
// x86-64 code and libc use (moves, packed integer, scalar and packed float, conversions,
// shuffles). The MMX forms (MM registers) are mmx.js's, on the same buffer and helpers.
//
// The 16 registers live in one ArrayBuffer (plus two scratch registers: T holds a memory source, U
// a copy of a destination that is read while it is written), seen through every typed-array width.
// Float lanes are bit-exact:
//   - NaNs are handled on the bits, never through a JS number (reading a signalling NaN through a
//     Float32Array may quiet it on the host): an operand NaN is returned quieted, the first
//     operand's when both are; an invalid operation gives the "QNaN indefinite" (sign set).
//   - single precision is computed in double and rounded once with Math.fround; for + - * / and
//     sqrt that is the correctly rounded single result (53 >= 2*24 + 2).
//   - 64-bit integer to float32 goes through round-to-odd to 53 bits first, so it is rounded once.
// Rounding is to nearest-even only (ROUND*, sse4.js, aside): MXCSR.RC, FTZ and DAZ are not modelled, nor the exception
// flags (MXCSR keeps what LDMXCSR wrote). Those are known gaps (docs/notes/x86-64.md).

import { mulU32, neg64, shl64, shr64, out, CF, PF, ZF, ARITH } from './alu.js';
import { execSSE4 } from './sse4.js';

export const T = 16, U = 17, V = 26, MM0 = 18;          // temporaries; the x87 registers are slots 18-25
const TWO32 = 4294967296;
const QNAN32 = 0xffc00000 | 0, QNAN64H = 0xfff80000 | 0;

export function initXmm(cpu) {
  const b = new ArrayBuffer(27 * 16);
  cpu.x32 = new Int32Array(b); cpu.xu32 = new Uint32Array(b);
  cpu.xu8 = new Uint8Array(b); cpu.xi8 = new Int8Array(b);
  cpu.xu16 = new Uint16Array(b); cpu.xi16 = new Int16Array(b);
  cpu.xf32 = new Float32Array(b); cpu.xf64 = new Float64Array(b);
  cpu.mxcsr = 0x1f80;
  // x87 state, as far as MMX needs it: FNINIT's (TOP 0, every register empty). Register i is slot
  // MM0 + i: bytes 0-7 the significand (MMi), bytes 8-9 sign and exponent. ftw is the abridged tag
  // word (bit i set = register i not empty), as FXSAVE stores it.
  cpu.fcw = 0x37f; cpu.fsw = 0; cpu.ftw = 0;
}

export const nan32 = (b) => (b & 0x7fffffff) > 0x7f800000;
export const nan64 = (l, h) => (h & 0x7fffffff) > 0x7ff00000 || ((h & 0x7fffffff) === 0x7ff00000 && l !== 0);

// ---- operands ----

export function checkAlign(cpu, op, a) { if (op.al && a % 16 !== 0) cpu.fault(13, op, 'misaligned SSE operand'); }

/** The r/m source as an XMM index: the register, or T loaded with op.mw bytes (rest zero). */
export function src(cpu, op) {
  if (!op.mem) return op.rm;
  const a = cpu.ea(op), m = cpu.mem, x = cpu.x32, w = op.mw;
  checkAlign(cpu, op, a);
  x[64] = x[65] = x[66] = x[67] = 0;
  if (w === 16) { x[64] = m.r32(a); x[65] = m.r32(a + 4); x[66] = m.r32(a + 8); x[67] = m.r32(a + 12); }
  else if (w === 8) { x[64] = m.r32(a); x[65] = m.r32(a + 4); }
  else if (w === 4) x[64] = m.r32(a);
  else x[64] = m.r16(a);
  return T;
}
/** Store `n` bytes of XMM r at the r/m memory operand. */
export function store(cpu, op, r, n) {
  const a = cpu.ea(op), x = cpu.x32, o = r * 4;
  checkAlign(cpu, op, a);
  for (let i = 0; i < n >> 2; i++) cpu.wr(a + 4 * i, 32, x[o + i], 0);
}
export const copy = (x, d, s) => { const a = d * 4, b = s * 4; x[a] = x[b]; x[a + 1] = x[b + 1]; x[a + 2] = x[b + 2]; x[a + 3] = x[b + 3]; };

// ---- float lanes (lane indexes are into x32 for singles, xf64 for doubles) ----

export function arith32(cpu, k, di, si) {
  const x = cpu.x32, a = x[di], b = x[si];
  if (nan32(a)) { x[di] = a | 0x400000; return; }
  if (nan32(b)) { x[di] = b | 0x400000; return; }
  const f = cpu.xf32, p = f[di], q = f[si];
  let r;
  switch (k) { case 0: r = p + q; break; case 1: r = p * q; break; case 4: r = p - q; break; default: r = p / q; }
  r = Math.fround(r);
  if (r !== r) x[di] = QNAN32; else f[di] = r;
}
export function arith64(cpu, k, dn, sn) {
  const x = cpu.x32, dl = x[2 * dn], dh = x[2 * dn + 1], sl = x[2 * sn], sh = x[2 * sn + 1];
  if (nan64(dl, dh)) { x[2 * dn + 1] = dh | 0x80000; return; }
  if (nan64(sl, sh)) { x[2 * dn] = sl; x[2 * dn + 1] = sh | 0x80000; return; }
  const f = cpu.xf64, p = f[dn], q = f[sn];
  let r;
  switch (k) { case 0: r = p + q; break; case 1: r = p * q; break; case 4: r = p - q; break; default: r = p / q; }
  if (r !== r) { x[2 * dn] = 0; x[2 * dn + 1] = QNAN64H; } else f[dn] = r;
}
export function sqrt32(cpu, di, si) {
  const x = cpu.x32, b = x[si];
  if (nan32(b)) { x[di] = b | 0x400000; return; }
  const r = Math.fround(Math.sqrt(cpu.xf32[si]));
  if (r !== r) x[di] = QNAN32; else cpu.xf32[di] = r;
}
export function sqrt64(cpu, dn, sn) {
  const x = cpu.x32, sl = x[2 * sn], sh = x[2 * sn + 1];
  if (nan64(sl, sh)) { x[2 * dn] = sl; x[2 * dn + 1] = sh | 0x80000; return; }
  const r = Math.sqrt(cpu.xf64[sn]);
  if (r !== r) { x[2 * dn] = 0; x[2 * dn + 1] = QNAN64H; } else cpu.xf64[dn] = r;
}
/** RSQRT (52) and RCP (53), singles only: as QEMU and src/sse.js, the exact value rounded, within the 1.5 * 2^-12 allowed. */
function approx32(cpu, root, di, si) {
  const x = cpu.x32, b = x[si], v = cpu.xf32[si];
  if (nan32(b)) { x[di] = b | 0x400000; return; }
  const r = Math.fround(1 / (root ? Math.fround(Math.sqrt(v)) : v));
  if (r !== r) x[di] = QNAN32; else cpu.xf32[di] = r;
}
/** MIN/MAX: the destination only when strictly less (greater); NaN or equal zeros give the source. */
function minmax32(cpu, max, di, si) { const f = cpu.xf32, p = f[di], q = f[si]; if (!(max ? p > q : p < q)) cpu.x32[di] = cpu.x32[si]; }
function minmax64(cpu, max, dn, sn) {
  const f = cpu.xf64, p = f[dn], q = f[sn];
  if (!(max ? p > q : p < q)) { const x = cpu.x32; x[2 * dn] = x[2 * sn]; x[2 * dn + 1] = x[2 * sn + 1]; }
}
function pred(k, p, q) {
  switch (k & 7) {
    case 0: return p === q;
    case 1: return p < q;
    case 2: return p <= q;
    case 3: return p !== p || q !== q;
    case 4: return !(p === q);
    case 5: return !(p < q);
    case 6: return !(p <= q);
    default: return p === p && q === q;
  }
}
/** The arithmetic family 51/58-5F on one lane: single (dbl false, indexes into x32) or double. */
function lane(cpu, b, dbl, d, s) {
  if (b === 0x52 || b === 0x53) return approx32(cpu, b === 0x52, d, s);
  if (b === 0x51) return dbl ? sqrt64(cpu, d, s) : sqrt32(cpu, d, s);
  if (b === 0x5d || b === 0x5f) return dbl ? minmax64(cpu, b === 0x5f, d, s) : minmax32(cpu, b === 0x5f, d, s);
  return dbl ? arith64(cpu, b - 0x58, d, s) : arith32(cpu, b - 0x58, d, s);
}

// ---- conversions ----

/** Round to nearest, ties to even (CVTSD2SI and friends under the default MXCSR). */
export function rint(v) {
  if (!(Math.abs(v) < 4503599627370496)) return v;
  const f = Math.floor(v), d = v - f;
  return d > 0.5 || (d === 0.5 && f % 2 !== 0) ? f + 1 : f;
}
/** A double already rounded or truncated to an integer, to int32 (0x80000000 when it does not fit). */
export const toI32 = (t) => (t === t && t >= -2147483648 && t <= 2147483647 ? t | 0 : 0x80000000 | 0);
/** ... to int64 as a pair: low half returned, high in out.h; 0x8000000000000000 when it does not fit. */
function toI64(t) {
  if (!(t === t && t >= -9223372036854775808 && t < 9223372036854775808)) { out.h = 0x80000000 | 0; return 0; }
  const h = Math.floor(t / TWO32);
  out.h = h | 0;
  return (t - h * TWO32) | 0;
}
/** A signed 64-bit integer (lo, hi) to float64 (single rounding) or float32 (round-to-odd first). */
function i64ToFloat(lo, hi, single) {
  const neg = hi < 0;
  let ml = lo, mh = hi;
  if (neg) { ml = neg64(lo, hi); mh = out.h; }
  mh >>>= 0;
  if (single && mh >= 0x200000) {                             // above 2^53: keep 53 bits, sticky in the last
    const k = 11 - Math.clz32(mh), m = (1 << k) - 1;
    ml = (ml & ~m) | ((ml & m) !== 0 ? 1 << k : 0);
  }
  const v = mh * TWO32 + (ml >>> 0);
  const r = neg ? -v : v;
  return single ? Math.fround(r) : r;
}
/** float32 bits -> float64 written at double lane dn (a NaN keeps its payload, quieted). */
export function f32to64(cpu, bits, dn) {
  const x = cpu.x32;
  if (nan32(bits)) { const f = bits & 0x7fffff; x[2 * dn + 1] = (bits & 0x80000000) | 0x7ff80000 | (f >>> 3); x[2 * dn] = (f & 7) << 29; return; }
  x[2 * dn] = bits; cpu.xf64[dn] = cpu.xf32[2 * dn];          // (lane 2*dn is overwritten next: read first)
}
export function f64to32(cpu, l, h) {
  if (nan64(l, h)) return (h & 0x80000000) | 0x7fc00000 | ((h & 0xfffff) << 3) | (l >>> 29);
  I32[0] = l; I32[1] = h;
  F32[0] = F64[0];
  return I32[2];
}
const CB = new ArrayBuffer(16), I32 = new Int32Array(CB), F64 = new Float64Array(CB, 0, 1), F32 = new Float32Array(CB, 8, 1);

// ---- packed integer helpers ----

export const s8 = (v) => (v > 127 ? 127 : v < -128 ? -128 : v);
export const u8 = (v) => (v > 255 ? 255 : v < 0 ? 0 : v);
export const s16 = (v) => (v > 32767 ? 32767 : v < -32768 ? -32768 : v);
const u16 = (v) => (v > 65535 ? 65535 : v < 0 ? 0 : v);

/** Shift count from an XMM source: its low 64 bits, saturated to 255. */
export function countOf(cpu, s) { const x = cpu.x32; return x[s * 4 + 1] !== 0 || (x[s * 4] >>> 0) > 255 ? 255 : x[s * 4]; }

export function pshift(cpu, kind, size, d, c) {
  // kind: 0 logical right, 1 arithmetic right, 2 left
  const n = d * 16;
  if (size === 16) {
    const a = cpu.xu16, ai = cpu.xi16, o = n >> 1;
    for (let i = 0; i < 8; i++) {
      if (kind === 1) ai[o + i] = ai[o + i] >> (c > 15 ? 15 : c);
      else a[o + i] = c > 15 ? 0 : kind === 0 ? a[o + i] >>> c : a[o + i] << c;
    }
  } else if (size === 32) {
    const x = cpu.x32, o = n >> 2;
    for (let i = 0; i < 4; i++) {
      if (kind === 1) x[o + i] = x[o + i] >> (c > 31 ? 31 : c);
      else x[o + i] = c > 31 ? 0 : kind === 0 ? x[o + i] >>> c : x[o + i] << c;
    }
  } else {
    const x = cpu.x32, o = n >> 2;
    for (let i = 0; i < 2; i++) {
      const l = x[o + 2 * i], h = x[o + 2 * i + 1];
      if (c > 63) { x[o + 2 * i] = 0; x[o + 2 * i + 1] = 0; continue; }
      x[o + 2 * i] = kind === 0 ? shr64(l, h, c) : shl64(l, h, c); x[o + 2 * i + 1] = out.h;
    }
  }
}

/** Integer lane ops of the 66 0F D1-FE block and 60-76 that work lane by lane. */
export function pint(cpu, b, d, s) {
  const u8a = cpu.xu8, i8a = cpu.xi8, u16a = cpu.xu16, i16a = cpu.xi16, x = cpu.x32;
  const B = d * 16, SB = s * 16, W = d * 8, SW = s * 8, D = d * 4, SD = s * 4;
  switch (b) {
    case 0xdb: for (let i = 0; i < 4; i++) x[D + i] &= x[SD + i]; return true;          // PAND
    case 0xdf: for (let i = 0; i < 4; i++) x[D + i] = ~x[D + i] & x[SD + i]; return true; // PANDN
    case 0xeb: for (let i = 0; i < 4; i++) x[D + i] |= x[SD + i]; return true;          // POR
    case 0xef: for (let i = 0; i < 4; i++) x[D + i] ^= x[SD + i]; return true;          // PXOR
    case 0xfc: for (let i = 0; i < 16; i++) u8a[B + i] += u8a[SB + i]; return true;     // PADDB
    case 0xfd: for (let i = 0; i < 8; i++) u16a[W + i] += u16a[SW + i]; return true;    // PADDW
    case 0xfe: for (let i = 0; i < 4; i++) x[D + i] = (x[D + i] + x[SD + i]) | 0; return true;
    case 0xf8: for (let i = 0; i < 16; i++) u8a[B + i] -= u8a[SB + i]; return true;     // PSUBB
    case 0xf9: for (let i = 0; i < 8; i++) u16a[W + i] -= u16a[SW + i]; return true;
    case 0xfa: for (let i = 0; i < 4; i++) x[D + i] = (x[D + i] - x[SD + i]) | 0; return true;
    case 0xd4: case 0xfb: for (let i = 0; i < 2; i++) {                                 // PADDQ, PSUBQ
      const al = x[D + 2 * i] >>> 0, bl = x[SD + 2 * i] >>> 0;
      const l = b === 0xd4 ? al + bl : al - bl;
      x[D + 2 * i + 1] = (b === 0xd4 ? x[D + 2 * i + 1] + x[SD + 2 * i + 1] + (l >= TWO32 ? 1 : 0) : x[D + 2 * i + 1] - x[SD + 2 * i + 1] - (l < 0 ? 1 : 0)) | 0;
      x[D + 2 * i] = l | 0;
    } return true;
    case 0xec: for (let i = 0; i < 16; i++) i8a[B + i] = s8(i8a[B + i] + i8a[SB + i]); return true;   // PADDSB
    case 0xed: for (let i = 0; i < 8; i++) i16a[W + i] = s16(i16a[W + i] + i16a[SW + i]); return true;
    case 0xdc: for (let i = 0; i < 16; i++) u8a[B + i] = u8(u8a[B + i] + u8a[SB + i]); return true;   // PADDUSB
    case 0xdd: for (let i = 0; i < 8; i++) u16a[W + i] = u16(u16a[W + i] + u16a[SW + i]); return true;
    case 0xe8: for (let i = 0; i < 16; i++) i8a[B + i] = s8(i8a[B + i] - i8a[SB + i]); return true;   // PSUBSB
    case 0xe9: for (let i = 0; i < 8; i++) i16a[W + i] = s16(i16a[W + i] - i16a[SW + i]); return true;
    case 0xd8: for (let i = 0; i < 16; i++) u8a[B + i] = u8(u8a[B + i] - u8a[SB + i]); return true;   // PSUBUSB
    case 0xd9: for (let i = 0; i < 8; i++) u16a[W + i] = u16(u16a[W + i] - u16a[SW + i]); return true;
    case 0xda: for (let i = 0; i < 16; i++) if (u8a[SB + i] < u8a[B + i]) u8a[B + i] = u8a[SB + i]; return true;   // PMINUB
    case 0xde: for (let i = 0; i < 16; i++) if (u8a[SB + i] > u8a[B + i]) u8a[B + i] = u8a[SB + i]; return true;   // PMAXUB
    case 0xea: for (let i = 0; i < 8; i++) if (i16a[SW + i] < i16a[W + i]) i16a[W + i] = i16a[SW + i]; return true; // PMINSW
    case 0xee: for (let i = 0; i < 8; i++) if (i16a[SW + i] > i16a[W + i]) i16a[W + i] = i16a[SW + i]; return true; // PMAXSW
    case 0xe0: for (let i = 0; i < 16; i++) u8a[B + i] = (u8a[B + i] + u8a[SB + i] + 1) >> 1; return true;          // PAVGB
    case 0xe3: for (let i = 0; i < 8; i++) u16a[W + i] = (u16a[W + i] + u16a[SW + i] + 1) >> 1; return true;
    case 0xd5: for (let i = 0; i < 8; i++) i16a[W + i] = Math.imul(i16a[W + i], i16a[SW + i]); return true;          // PMULLW
    case 0xe5: for (let i = 0; i < 8; i++) i16a[W + i] = (i16a[W + i] * i16a[SW + i]) >> 16; return true;           // PMULHW
    case 0xe4: for (let i = 0; i < 8; i++) u16a[W + i] = (u16a[W + i] * u16a[SW + i]) >>> 16; return true;          // PMULHUW
    case 0xf4: for (let i = 0; i < 2; i++) {                                                                        // PMULUDQ
      x[D + 2 * i] = mulU32(x[D + 2 * i], x[SD + 2 * i]); x[D + 2 * i + 1] = out.h;   // dwords 0 and 2
    } return true;
    case 0xf5: for (let i = 0; i < 4; i++) x[D + i] = (i16a[W + 2 * i] * i16a[SW + 2 * i] + i16a[W + 2 * i + 1] * i16a[SW + 2 * i + 1]) | 0; return true;  // PMADDWD
    case 0xf6: for (let q = 0; q < 2; q++) {                                                                        // PSADBW
      let sum = 0; for (let i = 0; i < 8; i++) sum += Math.abs(u8a[B + 8 * q + i] - u8a[SB + 8 * q + i]);
      x[D + 2 * q] = sum; x[D + 2 * q + 1] = 0;
    } return true;
    case 0x74: for (let i = 0; i < 16; i++) u8a[B + i] = u8a[B + i] === u8a[SB + i] ? 0xff : 0; return true;        // PCMPEQB
    case 0x75: for (let i = 0; i < 8; i++) u16a[W + i] = u16a[W + i] === u16a[SW + i] ? 0xffff : 0; return true;
    case 0x76: for (let i = 0; i < 4; i++) x[D + i] = x[D + i] === x[SD + i] ? -1 : 0; return true;
    case 0x64: for (let i = 0; i < 16; i++) u8a[B + i] = i8a[B + i] > i8a[SB + i] ? 0xff : 0; return true;          // PCMPGTB
    case 0x65: for (let i = 0; i < 8; i++) u16a[W + i] = i16a[W + i] > i16a[SW + i] ? 0xffff : 0; return true;
    case 0x66: for (let i = 0; i < 4; i++) x[D + i] = x[D + i] > x[SD + i] ? -1 : 0; return true;
  }
  return false;
}

/** PUNPCKL/H (element `e` bytes) and PACK*: built in U, then copied to d. */
export function unpack(cpu, d, s, e, high) {
  const u = cpu.xu8, o = high ? 8 : 0, D = d * 16, S = s * 16, R = U * 16;
  for (let i = 0; i < 8 / e; i++) for (let k = 0; k < e; k++) {
    u[R + 2 * e * i + k] = u[D + o + e * i + k];
    u[R + 2 * e * i + e + k] = u[S + o + e * i + k];
  }
  copy(cpu.x32, d, U);
}
export function pack(cpu, b, d, s) {
  const R = U * 16;
  if (b === 0x6b) {                                           // PACKSSDW
    const x = cpu.x32, w = cpu.xi16;
    for (let i = 0; i < 4; i++) { w[R / 2 + i] = s16(x[d * 4 + i]); w[R / 2 + 4 + i] = s16(x[s * 4 + i]); }
  } else {
    const w = cpu.xi16, sat = b === 0x63 ? s8 : u8, u = cpu.xu8;
    for (let i = 0; i < 8; i++) { u[R + i] = sat(w[d * 8 + i]) & 0xff; u[R + 8 + i] = sat(w[s * 8 + i]) & 0xff; }
  }
  copy(cpu.x32, d, U);
}

/** MASKMOVDQU / MASKMOVQ: the bytes of slot `data` whose byte in slot `mask` has its top bit set
 *  go to [RDI] (EDI under 0x67; an FS/GS override applies), one byte at a time. */
export function maskmov(cpu, op, data, mask, n) {
  const u = cpu.xu8;
  let a = op.a32 ? cpu.rl[7] >>> 0 : cpu.get64(7);
  if (op.seg) a += op.seg === 4 ? cpu.fsBase : cpu.gsBase;
  for (let i = 0; i < n; i++) if (u[mask * 16 + i] & 0x80) cpu.wr(a + i, 8, u[data * 16 + i], 0);
}

// ---- the executor ----

export function execSSE(cpu, op) {
  const id = op.sub, b = id & 0xff, pf = id >> 8, d = op.reg, x = cpu.x32;
  switch (id) {
    // -------- moves --------
    case 0x010: case 0x110: case 0x028: case 0x128: case 0x16f: case 0x26f:            // MOVUPS/PD, MOVAPS/PD, MOVDQA/U
      copy(x, d, src(cpu, op)); return;
    case 0x011: case 0x111: case 0x029: case 0x129: case 0x17f: case 0x27f: case 0x02b: case 0x12b: case 0x1e7:
      if (op.mem) store(cpu, op, d, 16); else copy(x, op.rm, d); return;
    case 0x210: { const s = src(cpu, op); if (op.mem) copy(x, d, T); else x[d * 4] = x[s * 4]; return; }   // MOVSS
    case 0x310: { const s = src(cpu, op); if (op.mem) copy(x, d, T); else { x[d * 4] = x[s * 4]; x[d * 4 + 1] = x[s * 4 + 1]; } return; }
    case 0x211: if (op.mem) store(cpu, op, d, 4); else x[op.rm * 4] = x[d * 4]; return;
    case 0x311: if (op.mem) store(cpu, op, d, 8); else { x[op.rm * 4] = x[d * 4]; x[op.rm * 4 + 1] = x[d * 4 + 1]; } return;
    case 0x012: case 0x112: {                                                           // MOVLPS/PD m64; MOVHLPS
      const s = src(cpu, op), o = op.mem ? 0 : 2;
      x[d * 4] = x[s * 4 + o]; x[d * 4 + 1] = x[s * 4 + o + 1]; return;
    }
    case 0x016: case 0x116: {                                                           // MOVHPS/PD m64; MOVLHPS
      const s = src(cpu, op);
      x[d * 4 + 2] = x[s * 4]; x[d * 4 + 3] = x[s * 4 + 1]; return;
    }
    case 0x013: case 0x113: store(cpu, op, d, 8); return;
    case 0x017: case 0x117: { x[U * 4] = x[d * 4 + 2]; x[U * 4 + 1] = x[d * 4 + 3]; store(cpu, op, U, 8); return; }
    case 0x16e: {                                                                       // MOVD/MOVQ xmm, r/m
      let l, h = 0;
      if (op.mem) { const a = cpu.ea(op); l = cpu.mem.r32(a); if (op.sz === 64) h = cpu.mem.r32(a + 4); }
      else { l = cpu.getReg(op.rm, op.sz); h = cpu.h; }
      x[d * 4] = l; x[d * 4 + 1] = h; x[d * 4 + 2] = 0; x[d * 4 + 3] = 0; return;
    }
    case 0x17e:                                                                         // MOVD/MOVQ r/m, xmm
      if (op.mem) store(cpu, op, d, op.sz >> 3); else cpu.setReg(op.rm, op.sz, x[d * 4], x[d * 4 + 1]);
      return;
    case 0x27e: { const s = src(cpu, op); x[d * 4] = x[s * 4]; x[d * 4 + 1] = x[s * 4 + 1]; x[d * 4 + 2] = 0; x[d * 4 + 3] = 0; return; }  // MOVQ xmm, xmm/m64
    case 0x1d6:                                                                         // MOVQ xmm/m64, xmm
      if (op.mem) store(cpu, op, d, 8);
      else { const r = op.rm; x[r * 4] = x[d * 4]; x[r * 4 + 1] = x[d * 4 + 1]; x[r * 4 + 2] = 0; x[r * 4 + 3] = 0; }
      return;
    case 0x050: case 0x150: {                                                           // MOVMSKPS/PD
      const s = op.rm; let m = 0;
      if (pf === 0) for (let i = 0; i < 4; i++) m |= (x[s * 4 + i] >>> 31) << i;
      else m = (x[s * 4 + 1] >>> 31) | ((x[s * 4 + 3] >>> 31) << 1);
      cpu.setReg(d, 32, m, 0); return;
    }
    case 0x1d7: {                                                                       // PMOVMSKB
      const u = cpu.xu8, s = op.rm * 16; let m = 0;
      for (let i = 0; i < 16; i++) m |= (u[s + i] >> 7) << i;
      cpu.setReg(d, 32, m, 0); return;
    }
    case 0x0ae:                                                                         // FXSAVE, FXRSTOR, LDMXCSR, STMXCSR, fences
      if (!op.mem) return;
      if (op.ext === 0) { cpu.fxsave(op); return; }
      if (op.ext === 1) { cpu.fxrstor(op); return; }
      if (op.ext === 3) { cpu.wr(cpu.ea(op), 32, cpu.mxcsr, 0); return; }
      { const v = cpu.mem.r32(cpu.ea(op)); if (v & ~0xffff) cpu.fault(13, op, 'LDMXCSR reserved bits'); cpu.mxcsr = v; }
      return;
    case 0x1c4: {                                                                       // PINSRW
      const v = op.mem ? cpu.mem.r16(cpu.ea(op)) : cpu.rl[op.rm] & 0xffff;
      cpu.xu16[d * 8 + (op.imm & 7)] = v; return;
    }
    case 0x1c5: cpu.setReg(d, 32, cpu.xu16[op.rm * 8 + (op.imm & 7)], 0); return;     // PEXTRW
    case 0x1f7: maskmov(cpu, op, d, op.rm, 16); return;                                 // MASKMOVDQU

    // -------- float logic --------
    case 0x054: case 0x154: { const s = src(cpu, op); for (let i = 0; i < 4; i++) x[d * 4 + i] &= x[s * 4 + i]; return; }
    case 0x055: case 0x155: { const s = src(cpu, op); for (let i = 0; i < 4; i++) x[d * 4 + i] = ~x[d * 4 + i] & x[s * 4 + i]; return; }
    case 0x056: case 0x156: { const s = src(cpu, op); for (let i = 0; i < 4; i++) x[d * 4 + i] |= x[s * 4 + i]; return; }
    case 0x057: case 0x157: { const s = src(cpu, op); for (let i = 0; i < 4; i++) x[d * 4 + i] ^= x[s * 4 + i]; return; }

    // -------- shuffles --------
    case 0x0c6: {                                                                       // SHUFPS
      const s0 = src(cpu, op), i = op.imm; copy(x, U, d);
      const s = s0 === d ? U : s0;
      x[d * 4] = x[U * 4 + (i & 3)]; x[d * 4 + 1] = x[U * 4 + ((i >> 2) & 3)];
      x[d * 4 + 2] = x[s * 4 + ((i >> 4) & 3)]; x[d * 4 + 3] = x[s * 4 + ((i >> 6) & 3)];
      return;
    }
    case 0x1c6: {                                                                       // SHUFPD
      const s = src(cpu, op), i = op.imm, a = (i & 1) * 2, c = ((i >> 1) & 1) * 2;
      const l0 = x[d * 4 + a], h0 = x[d * 4 + a + 1];
      x[d * 4 + 2] = x[s * 4 + c]; x[d * 4 + 3] = x[s * 4 + c + 1]; x[d * 4] = l0; x[d * 4 + 1] = h0;
      return;
    }
    case 0x014: case 0x015: unpack(cpu, d, src(cpu, op), 4, b === 0x15); return;       // UNPCKL/HPS
    case 0x114: case 0x115: unpack(cpu, d, src(cpu, op), 8, b === 0x15); return;       // UNPCKL/HPD
    case 0x170: case 0x270: case 0x370: {                                               // PSHUFD, PSHUFHW, PSHUFLW
      const s = src(cpu, op), i = op.imm; copy(x, U, s);
      if (pf === 1) { for (let k = 0; k < 4; k++) x[d * 4 + k] = x[U * 4 + ((i >> (2 * k)) & 3)]; return; }
      const w = cpu.xu16, o = pf === 2 ? 4 : 0;
      copy(x, d, U);
      for (let k = 0; k < 4; k++) w[d * 8 + o + k] = w[U * 8 + o + ((i >> (2 * k)) & 3)];
      return;
    }
    case 0x171: case 0x172: case 0x173: {                                               // shift groups by imm8
      const r = op.rm, c = op.imm & 0xff, e = op.ext;
      if (b === 0x73 && (e === 3 || e === 7)) {                                         // PSRLDQ, PSLLDQ (bytes)
        const u = cpu.xu8, n = c > 16 ? 16 : c; copy(x, U, r);
        for (let k = 0; k < 16; k++) {
          const from = e === 3 ? k + n : k - n;
          u[r * 16 + k] = from >= 0 && from < 16 ? u[U * 16 + from] : 0;
        }
        return;
      }
      const size = b === 0x71 ? 16 : b === 0x72 ? 32 : 64;
      const kind = e === 2 ? 0 : e === 4 && size !== 64 ? 1 : e === 6 ? 2 : -1;
      if (kind < 0) cpu.fault(6, op);
      pshift(cpu, kind, size, r, c);
      return;
    }
    case 0x1d1: case 0x1d2: case 0x1d3: case 0x1e1: case 0x1e2: case 0x1f1: case 0x1f2: case 0x1f3: {
      const c = countOf(cpu, src(cpu, op)), lo = b & 0xf;
      pshift(cpu, b >= 0xf0 ? 2 : b >= 0xe0 ? 1 : 0, lo === 1 ? 16 : lo === 2 ? 32 : 64, d, c);
      return;
    }
    case 0x160: case 0x161: case 0x162: case 0x16c:                                     // PUNPCKL*
      unpack(cpu, d, src(cpu, op), b === 0x6c ? 8 : 1 << (b - 0x60), false); return;
    case 0x168: case 0x169: case 0x16a: case 0x16d:                                     // PUNPCKH*
      unpack(cpu, d, src(cpu, op), b === 0x6d ? 8 : 1 << (b - 0x68), true); return;
    case 0x163: case 0x167: case 0x16b: pack(cpu, b, d, src(cpu, op)); return;

    // -------- compares --------
    case 0x02e: case 0x02f: case 0x12e: case 0x12f: {                                   // (U)COMISS/SD
      const s = src(cpu, op);
      const p = pf === 0 ? cpu.xf32[d * 4] : cpu.xf64[d * 2], q = pf === 0 ? cpu.xf32[s * 4] : cpu.xf64[s * 2];
      const f = p !== p || q !== q ? ZF | PF | CF : p > q ? 0 : p < q ? CF : ZF;
      cpu.flags = (cpu.flags & ~ARITH) | f;
      return;
    }
    case 0x0c2: case 0x2c2: { const s = src(cpu, op), f = cpu.xf32, n = pf === 0 ? 4 : 1;
      for (let i = 0; i < n; i++) x[d * 4 + i] = pred(op.imm, f[d * 4 + i], f[s * 4 + i]) ? -1 : 0; return; }
    case 0x1c2: case 0x3c2: { const s = src(cpu, op), f = cpu.xf64, n = pf === 1 ? 2 : 1;
      for (let i = 0; i < n; i++) { const m = pred(op.imm, f[d * 2 + i], f[s * 2 + i]) ? -1 : 0; x[d * 4 + 2 * i] = m; x[d * 4 + 2 * i + 1] = m; } return; }

    // -------- conversions --------
    case 0x22a: case 0x32a: {                                                           // CVTSI2SS/SD
      let l, h;
      if (op.mem) { const a = cpu.ea(op); l = cpu.mem.r32(a); h = op.sz === 64 ? cpu.mem.r32(a + 4) : l >> 31; }
      else { l = cpu.getReg(op.rm, op.sz); h = op.sz === 64 ? cpu.h : l >> 31; }
      if (pf === 2) cpu.xf32[d * 4] = i64ToFloat(l, h, true); else cpu.xf64[d * 2] = i64ToFloat(l, h, false);
      return;
    }
    case 0x22c: case 0x32c: case 0x22d: case 0x32d: {                                   // CVT(T)SS2SI, CVT(T)SD2SI
      const s = src(cpu, op);
      let v = pf === 2 ? cpu.xf32[s * 4] : cpu.xf64[s * 2];
      if (pf === 2 && nan32(x[s * 4])) v = NaN;
      v = b === 0x2c ? Math.trunc(v) : rint(v);
      if (op.sz === 64) { const l = toI64(v); cpu.setReg(d, 64, l, out.h); }
      else cpu.setReg(d, 32, toI32(v), 0);
      return;
    }
    case 0x25a: { const s = src(cpu, op), bits = x[s * 4]; f32to64(cpu, bits, d * 2); return; }      // CVTSS2SD
    case 0x35a: { const s = src(cpu, op); x[d * 4] = f64to32(cpu, x[s * 4], x[s * 4 + 1]); return; } // CVTSD2SS
    case 0x05a: {                                                                       // CVTPS2PD
      const s = src(cpu, op), b0 = x[s * 4], b1 = x[s * 4 + 1];
      f32to64(cpu, b1, d * 2 + 1); f32to64(cpu, b0, d * 2); return;
    }
    case 0x15a: {                                                                       // CVTPD2PS
      const s = src(cpu, op), r0 = f64to32(cpu, x[s * 4], x[s * 4 + 1]), r1 = f64to32(cpu, x[s * 4 + 2], x[s * 4 + 3]);
      x[d * 4] = r0; x[d * 4 + 1] = r1; x[d * 4 + 2] = 0; x[d * 4 + 3] = 0; return;
    }
    case 0x05b: { const s = src(cpu, op); for (let i = 0; i < 4; i++) cpu.xf32[d * 4 + i] = x[s * 4 + i]; return; }   // CVTDQ2PS (fround on store)
    case 0x15b: case 0x25b: {                                                           // CVTPS2DQ, CVTTPS2DQ
      const s = src(cpu, op);
      for (let i = 0; i < 4; i++) {
        const v = nan32(x[s * 4 + i]) ? NaN : cpu.xf32[s * 4 + i];
        x[d * 4 + i] = toI32(pf === 2 ? Math.trunc(v) : rint(v));
      }
      return;
    }
    case 0x2e6: { const s = src(cpu, op), a = x[s * 4], c = x[s * 4 + 1]; cpu.xf64[d * 2] = a; cpu.xf64[d * 2 + 1] = c; return; }  // CVTDQ2PD
    case 0x1e6: case 0x3e6: {                                                           // CVTTPD2DQ, CVTPD2DQ
      const s = src(cpu, op), f = cpu.xf64, v0 = f[s * 2], v1 = f[s * 2 + 1];
      x[d * 4] = toI32(pf === 1 ? Math.trunc(v0) : rint(v0)); x[d * 4 + 1] = toI32(pf === 1 ? Math.trunc(v1) : rint(v1));
      x[d * 4 + 2] = 0; x[d * 4 + 3] = 0; return;
    }
  }
  // -------- float arithmetic: 51, 58-5F --------
  if ((b >= 0x51 && b <= 0x53) || (b >= 0x58 && b <= 0x5f && b !== 0x5a && b !== 0x5b)) {
    const s = src(cpu, op);
    if (pf === 0) for (let i = 0; i < 4; i++) lane(cpu, b, false, d * 4 + i, s * 4 + i);
    else if (pf === 1) for (let i = 0; i < 2; i++) lane(cpu, b, true, d * 2 + i, s * 2 + i);
    else if (pf === 2) lane(cpu, b, false, d * 4, s * 4);
    else lane(cpu, b, true, d * 2, s * 2);
    return;
  }
  if (pf === 1 && pint(cpu, b, d, src(cpu, op))) return;
  if (execSSE4(cpu, op)) return;                                                       // SSE3, SSSE3, SSE4.1: sse4.js
  cpu.fault(6, op, 'SSE op not implemented');
}
