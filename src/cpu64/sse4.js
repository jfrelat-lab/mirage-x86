// cpu64/sse4.js — SSE3, SSSE3 and SSE4.1 for the x86-64 CPU: what clang's default macOS target (a
// Penryn) emits, and what glibc's string functions pick once CPUID claims them.
//
//   - SSE3 (0F map, with sse.js's ids): ADDSUBPS/PD, HADDPS/PD, HSUBPS/PD, MOVSLDUP, MOVSHDUP,
//     MOVDDUP, LDDQU. (FISTTP is the x87's, x87.js and x87d.js.)
//   - SSSE3 (0F 38 00-0B, 1C-1E; 0F 3A 0F), on XMM (66) and on MM (no prefix): PSHUFB, PHADDW/D/SW,
//     PHSUBW/D/SW, PMADDUBSW, PMULHRSW, PSIGNB/W/D, PABSB/W/D, PALIGNR.
//   - SSE4.1 (66 0F 38 and 66 0F 3A): the blends (immediate and XMM0-masked), PTEST, PMOVSX/ZX,
//     PMULDQ, PMULLD, PCMPEQQ, PACKUSDW, PMIN/PMAX (SB SD UW UD), PHMINPOSUW, MOVNTDQA, ROUNDPS/PD/
//     SS/SD, the inserts and extracts (PINSRB/D/Q, INSERTPS, PEXTRB/W/D/Q, EXTRACTPS), DPPS, DPPD,
//     MPSADBW.
//
// An op's `sub` (decode.js) is map << 12 | prefix << 8 | opcode: map 0 the 0F table (sse.js's ids),
// 1 the 0F 38 table, 2 the 0F 3A table; prefix 0 none (an MMX form), 1 66, 2 F3, 3 F2. execSSE
// (sse.js) hands every id it does not know here.
//
// Each op reads its destination from a copy (V) and its source from its slot (a register, or T for
// a memory operand), builds its result in U and copies U to the destination last, so a source that
// is the destination is read whole first. An MMX form works on the low 8 bytes of the same slots and
// leaves the x87 state as every MMX instruction does (mmx.js): TOP 0, every tag valid, the written
// register's exponent all ones.
//
// Floats follow sse.js: NaNs on the bits (the first operand's, quieted, when both are), single
// precision rounded once. ROUND* honours its rounding control, or MXCSR.RC when imm8 bit 2 says so
// (the only place cpu64 reads MXCSR.RC); its precision-exception bit has nothing to suppress.

import { T, U, V, MM0, src, copy, arith32, arith64, nan32, nan64, rint, s8, u8, s16 } from './sse.js';
import { ARITH, ZF, CF } from './alu.js';
import { pcmpgtq, pcmpstr } from './sse42.js';

const u16 = (v) => (v > 65535 ? 65535 : v < 0 ? 0 : v);

/** Execute an SSE3/SSSE3/SSE4.1 op; false for an id that is none of them. */
export function execSSE4(cpu, op) {
  const id = op.sub, map = id >> 12;
  if (map === 0) return sse3(cpu, op, id);
  const pf = (id >> 8) & 0xf, b = id & 0xff, mmx = pf === 0, x = cpu.x32;
  if (map === 2 && b >= 0x14 && b <= 0x17) { extract(cpu, op, b); return true; }
  if (map === 2 && (b === 0x20 || b === 0x22)) { insert(cpu, op, b); return true; }
  const d = mmx ? MM0 + (op.reg & 7) : op.reg;
  const s = op.mem ? src(cpu, op) : mmx ? MM0 + (op.rm & 7) : op.rm;
  copy(x, V, d);
  x[U * 4] = x[U * 4 + 1] = x[U * 4 + 2] = x[U * 4 + 3] = 0;
  const n = mmx ? 8 : 16;
  let ok;
  if (map === 1) ok = mmx || b <= 0x0b || b >= 0x1c && b <= 0x1e ? ssse3(cpu, b, s, n) : sse41(cpu, op, b, s);
  else ok = b === 0x0f ? palignr(cpu, s, n, op.imm) : sse41i(cpu, op, b, s);
  if (ok === false) return false;
  if (ok === 'flags') return true;                                       // PTEST: no register written
  if (mmx) {
    const o = d * 4; x[o] = x[U * 4]; x[o + 1] = x[U * 4 + 1]; x[o + 2] = 0xffff; x[o + 3] = 0;
    cpu.fsw &= ~0x3800; cpu.ftw = 0xff;
  } else copy(x, d, U);
  return true;
}

// ---- SSE3 ----

function sse3(cpu, op, id) {
  const x = cpu.x32, d = op.reg;
  switch (id) {
    case 0x3f0: copy(x, d, src(cpu, op)); return true;                                  // LDDQU
    case 0x312: { const s = src(cpu, op), l = x[s * 4], h = x[s * 4 + 1];                // MOVDDUP
      x[d * 4] = l; x[d * 4 + 1] = h; x[d * 4 + 2] = l; x[d * 4 + 3] = h; return true; }
    case 0x212: case 0x216: { const s = src(cpu, op), o = id === 0x216 ? 1 : 0;          // MOVSLDUP, MOVSHDUP
      const a = x[s * 4 + o], c = x[s * 4 + 2 + o];
      x[d * 4] = a; x[d * 4 + 1] = a; x[d * 4 + 2] = c; x[d * 4 + 3] = c; return true; }
    case 0x3d0: { const s = src(cpu, op); copy(x, U, d);                                 // ADDSUBPS
      for (let i = 0; i < 4; i++) arith32(cpu, i & 1 ? 0 : 4, U * 4 + i, s * 4 + i);
      copy(x, d, U); return true; }
    case 0x1d0: { const s = src(cpu, op); copy(x, U, d);                                 // ADDSUBPD
      arith64(cpu, 4, U * 2, s * 2); arith64(cpu, 0, U * 2 + 1, s * 2 + 1);
      copy(x, d, U); return true; }
    case 0x37c: case 0x37d: {                                                           // HADDPS, HSUBPS
      const s = src(cpu, op), k = id & 1 ? 4 : 0; copy(x, V, d);
      const pairs = [[V, 0], [V, 2], [s, 0], [s, 2]];
      for (let i = 0; i < 4; i++) { const [r, j] = pairs[i]; x[U * 4 + i] = x[r * 4 + j]; arith32(cpu, k, U * 4 + i, r * 4 + j + 1); }
      copy(x, d, U); return true;
    }
    case 0x17c: case 0x17d: {                                                           // HADDPD, HSUBPD
      const s = src(cpu, op), k = id & 1 ? 4 : 0; copy(x, V, d);
      x[U * 4] = x[V * 4]; x[U * 4 + 1] = x[V * 4 + 1]; arith64(cpu, k, U * 2, V * 2 + 1);
      x[U * 4 + 2] = x[s * 4]; x[U * 4 + 3] = x[s * 4 + 1]; arith64(cpu, k, U * 2 + 1, s * 2 + 1);
      copy(x, d, U); return true;
    }
  }
  return false;
}

// ---- SSSE3: D (the destination's copy, V), S (the source slot), R (U); n bytes ----

function ssse3(cpu, b, s, n) {
  const ub = cpu.xu8, ib = cpu.xi8, uw = cpu.xu16, iw = cpu.xi16, x = cpu.x32;
  const D = V * 16, S = s * 16, R = U * 16, Dw = D >> 1, Sw = S >> 1, Rw = R >> 1, Dd = D >> 2, Sd = S >> 2, Rd = R >> 2;
  const nw = n >> 1, nd = n >> 2;
  switch (b) {
    case 0x00: for (let i = 0; i < n; i++) { const c = ub[S + i]; ub[R + i] = c & 0x80 ? 0 : ub[D + (c & (n - 1))]; } return true;   // PSHUFB
    case 0x01: case 0x03: case 0x05: case 0x07: {                                       // PHADDW, PHADDSW, PHSUBW, PHSUBSW
      const sub = b >= 0x05, sat = b === 0x03 || b === 0x07, h = nw >> 1;
      for (let i = 0; i < nw; i++) {
        const o = i < h ? Dw + 2 * i : Sw + 2 * (i - h), v = sub ? iw[o] - iw[o + 1] : iw[o] + iw[o + 1];
        iw[Rw + i] = sat ? s16(v) : v;
      }
      return true;
    }
    case 0x02: case 0x06: {                                                             // PHADDD, PHSUBD
      const h = nd >> 1;
      for (let i = 0; i < nd; i++) { const o = i < h ? Dd + 2 * i : Sd + 2 * (i - h); x[Rd + i] = (b === 0x06 ? x[o] - x[o + 1] : x[o] + x[o + 1]) | 0; }
      return true;
    }
    case 0x04: for (let i = 0; i < nw; i++) iw[Rw + i] = s16(ub[D + 2 * i] * ib[S + 2 * i] + ub[D + 2 * i + 1] * ib[S + 2 * i + 1]); return true;   // PMADDUBSW
    case 0x0b: for (let i = 0; i < nw; i++) iw[Rw + i] = (((iw[Dw + i] * iw[Sw + i]) >> 14) + 1) >> 1; return true;   // PMULHRSW
    case 0x08: for (let i = 0; i < n; i++) { const c = ib[S + i]; ib[R + i] = c < 0 ? -ib[D + i] : c === 0 ? 0 : ib[D + i]; } return true;   // PSIGNB
    case 0x09: for (let i = 0; i < nw; i++) { const c = iw[Sw + i]; iw[Rw + i] = c < 0 ? -iw[Dw + i] : c === 0 ? 0 : iw[Dw + i]; } return true;
    case 0x0a: for (let i = 0; i < nd; i++) { const c = x[Sd + i]; x[Rd + i] = c < 0 ? -x[Dd + i] | 0 : c === 0 ? 0 : x[Dd + i]; } return true;
    case 0x1c: for (let i = 0; i < n; i++) ub[R + i] = Math.abs(ib[S + i]); return true;   // PABSB
    case 0x1d: for (let i = 0; i < nw; i++) uw[Rw + i] = Math.abs(iw[Sw + i]); return true;
    case 0x1e: for (let i = 0; i < nd; i++) cpu.xu32[Rd + i] = Math.abs(x[Sd + i]); return true;
  }
  return false;
}

/** PALIGNR: the destination above the source, shifted right by imm8 bytes; the low n bytes. */
function palignr(cpu, s, n, imm) {
  const ub = cpu.xu8, D = V * 16, S = s * 16, R = U * 16;
  for (let i = 0; i < n; i++) { const k = i + imm; ub[R + i] = k < n ? ub[S + k] : k < 2 * n ? ub[D + k - n] : 0; }
  return true;
}

// ---- SSE4.1, 66 0F 38 ----

// PMOVSX/PMOVZX by opcode & 0xf: [source element bytes, destination element bytes].
const MOVX = [[1, 2], [1, 4], [1, 8], [2, 4], [2, 8], [4, 8]];

function sse41(cpu, op, b, s) {
  const ub = cpu.xu8, ib = cpu.xi8, uw = cpu.xu16, iw = cpu.xi16, x = cpu.x32, ux = cpu.xu32;
  const D = V * 16, S = s * 16, R = U * 16, Dw = D >> 1, Sw = S >> 1, Rw = R >> 1, Dd = D >> 2, Sd = S >> 2, Rd = R >> 2;
  switch (b) {
    case 0x10: for (let i = 0; i < 16; i++) ub[R + i] = ub[i] & 0x80 ? ub[S + i] : ub[D + i]; return true;      // PBLENDVB (XMM0's bytes)
    case 0x14: for (let i = 0; i < 4; i++) x[Rd + i] = x[i] < 0 ? x[Sd + i] : x[Dd + i]; return true;            // BLENDVPS
    case 0x15: for (let i = 0; i < 4; i++) x[Rd + i] = x[(i | 1)] < 0 ? x[Sd + i] : x[Dd + i]; return true;      // BLENDVPD
    case 0x17: {                                                                        // PTEST
      let z = 0, c = 0;
      for (let i = 0; i < 4; i++) { z |= x[Dd + i] & x[Sd + i]; c |= ~x[Dd + i] & x[Sd + i]; }
      cpu.flags = (cpu.flags & ~ARITH) | (z === 0 ? ZF : 0) | (c === 0 ? CF : 0);
      return 'flags';
    }
    case 0x20: case 0x21: case 0x22: case 0x23: case 0x24: case 0x25:
    case 0x30: case 0x31: case 0x32: case 0x33: case 0x34: case 0x35: {                 // PMOVSX*, PMOVZX*
      const [from, to] = MOVX[b & 0xf], signed = b < 0x30;
      for (let i = 0; i < 16 / to; i++) {
        const v = from === 1 ? (signed ? ib[S + i] : ub[S + i]) : from === 2 ? (signed ? iw[Sw + i] : uw[Sw + i]) : (signed ? x[Sd + i] : ux[Sd + i]);
        if (to === 2) uw[Rw + i] = v;
        else if (to === 4) x[Rd + i] = v | 0;
        else { x[Rd + 2 * i] = v | 0; x[Rd + 2 * i + 1] = signed && v < 0 ? -1 : 0; }
      }
      return true;
    }
    case 0x28: for (const i of [0, 2]) {                                                // PMULDQ
      const p = BigInt(x[Dd + i]) * BigInt(x[Sd + i]);
      x[Rd + i] = Number(BigInt.asIntN(32, p)); x[Rd + i + 1] = Number(BigInt.asIntN(32, p >> 32n));
    } return true;
    case 0x37: pcmpgtq(x, Rd, Dd, Sd); return true;                                    // PCMPGTQ (SSE4.2, sse42.js)
    case 0x29: for (const i of [0, 2]) { const m = x[Dd + i] === x[Sd + i] && x[Dd + i + 1] === x[Sd + i + 1] ? -1 : 0; x[Rd + i] = m; x[Rd + i + 1] = m; } return true;   // PCMPEQQ
    case 0x2a: if (!op.mem) return false; copy(x, U, s); return true;                    // MOVNTDQA
    case 0x2b: for (let i = 0; i < 4; i++) { uw[Rw + i] = u16(x[Dd + i]); uw[Rw + 4 + i] = u16(x[Sd + i]); } return true;   // PACKUSDW
    case 0x38: for (let i = 0; i < 16; i++) ib[R + i] = Math.min(ib[D + i], ib[S + i]); return true;   // PMINSB
    case 0x39: for (let i = 0; i < 4; i++) x[Rd + i] = Math.min(x[Dd + i], x[Sd + i]); return true;    // PMINSD
    case 0x3a: for (let i = 0; i < 8; i++) uw[Rw + i] = Math.min(uw[Dw + i], uw[Sw + i]); return true;  // PMINUW
    case 0x3b: for (let i = 0; i < 4; i++) ux[Rd + i] = Math.min(ux[Dd + i], ux[Sd + i]); return true; // PMINUD
    case 0x3c: for (let i = 0; i < 16; i++) ib[R + i] = Math.max(ib[D + i], ib[S + i]); return true;   // PMAXSB
    case 0x3d: for (let i = 0; i < 4; i++) x[Rd + i] = Math.max(x[Dd + i], x[Sd + i]); return true;
    case 0x3e: for (let i = 0; i < 8; i++) uw[Rw + i] = Math.max(uw[Dw + i], uw[Sw + i]); return true;
    case 0x3f: for (let i = 0; i < 4; i++) ux[Rd + i] = Math.max(ux[Dd + i], ux[Sd + i]); return true;
    case 0x40: for (let i = 0; i < 4; i++) x[Rd + i] = Math.imul(x[Dd + i], x[Sd + i]); return true;   // PMULLD
    case 0x41: {                                                                        // PHMINPOSUW: the first smallest word, and where
      let m = uw[Sw], at = 0;
      for (let i = 1; i < 8; i++) if (uw[Sw + i] < m) { m = uw[Sw + i]; at = i; }
      uw[Rw] = m; uw[Rw + 1] = at; return true;
    }
  }
  return false;
}

// ---- SSE4.1, 66 0F 3A (imm8) ----

/** The rounding of ROUND*: imm8 bits 1:0, or MXCSR.RC when bit 2 is set. 0 nearest-even, 1 down, 2 up, 3 toward zero. */
const roundMode = (cpu, imm) => (imm & 4 ? (cpu.mxcsr >> 13) & 3 : imm & 3);
/** A finite or infinite double rounded to an integer in mode m; a zero result keeps the operand's sign. */
function roundTo(v, m) {
  const r = m === 0 ? rint(v) : m === 1 ? Math.floor(v) : m === 2 ? Math.ceil(v) : Math.trunc(v);
  return r === 0 ? (v < 0 || Object.is(v, -0) ? -0 : 0) : r;
}
function round32(cpu, m, di, si) {
  const x = cpu.x32, b = x[si];
  if (nan32(b)) x[di] = b | 0x400000; else cpu.xf32[di] = roundTo(cpu.xf32[si], m);
}
function round64(cpu, m, dn, sn) {
  const x = cpu.x32, l = x[2 * sn], h = x[2 * sn + 1];
  if (nan64(l, h)) { x[2 * dn] = l; x[2 * dn + 1] = h | 0x80000; } else cpu.xf64[dn] = roundTo(cpu.xf64[sn], m);
}

function sse41i(cpu, op, b, s) {
  const ub = cpu.xu8, uw = cpu.xu16, x = cpu.x32, imm = op.imm & 0xff;
  const D = V * 16, S = s * 16, R = U * 16, Dw = D >> 1, Sw = S >> 1, Rw = R >> 1, Dd = D >> 2, Sd = S >> 2, Rd = R >> 2;
  switch (b) {
    case 0x08: { const m = roundMode(cpu, imm); for (let i = 0; i < 4; i++) round32(cpu, m, Rd + i, Sd + i); return true; }   // ROUNDPS
    case 0x09: { const m = roundMode(cpu, imm); for (let i = 0; i < 2; i++) round64(cpu, m, (R >> 3) + i, (S >> 3) + i); return true; }
    case 0x0a: copy(x, U, V); round32(cpu, roundMode(cpu, imm), Rd, Sd); return true;  // ROUNDSS: the rest is the destination's
    case 0x0b: copy(x, U, V); round64(cpu, roundMode(cpu, imm), R >> 3, S >> 3); return true;
    case 0x60: case 0x61: case 0x62: case 0x63: pcmpstr(cpu, op, b - 0x60, D, S); return 'flags';   // PCMPxSTRx (SSE4.2): ECX or XMM0
    case 0x0c: for (let i = 0; i < 4; i++) x[Rd + i] = (imm >> i) & 1 ? x[Sd + i] : x[Dd + i]; return true;   // BLENDPS
    case 0x0d: for (let i = 0; i < 4; i++) x[Rd + i] = (imm >> (i >> 1)) & 1 ? x[Sd + i] : x[Dd + i]; return true;   // BLENDPD
    case 0x0e: for (let i = 0; i < 8; i++) uw[Rw + i] = (imm >> i) & 1 ? uw[Sw + i] : uw[Dw + i]; return true;   // PBLENDW
    case 0x21: {                                                                        // INSERTPS
      const v = op.mem ? x[Sd] : x[Sd + (imm >> 6)];
      copy(x, U, V); x[Rd + ((imm >> 4) & 3)] = v;
      for (let i = 0; i < 4; i++) if ((imm >> i) & 1) x[Rd + i] = 0;
      return true;
    }
    case 0x40: {                                                                        // DPPS: (p0 + p1) + (p2 + p3), each rounded
      for (let i = 0; i < 4; i++) { if ((imm >> (4 + i)) & 1) { x[Rd + i] = x[Dd + i]; arith32(cpu, 1, Rd + i, Sd + i); } else x[Rd + i] = 0; }
      arith32(cpu, 0, Rd, Rd + 1); arith32(cpu, 0, Rd + 2, Rd + 3); arith32(cpu, 0, Rd, Rd + 2);
      const r = x[Rd];
      for (let i = 0; i < 4; i++) x[Rd + i] = (imm >> i) & 1 ? r : 0;
      return true;
    }
    case 0x41: {                                                                        // DPPD
      const Rq = R >> 3;
      for (let i = 0; i < 2; i++) {
        if ((imm >> (4 + i)) & 1) { x[Rd + 2 * i] = x[Dd + 2 * i]; x[Rd + 2 * i + 1] = x[Dd + 2 * i + 1]; arith64(cpu, 1, Rq + i, (S >> 3) + i); }
        else { x[Rd + 2 * i] = 0; x[Rd + 2 * i + 1] = 0; }
      }
      arith64(cpu, 0, Rq, Rq + 1);
      const l = x[Rd], h = x[Rd + 1];
      for (let i = 0; i < 2; i++) { const on = (imm >> i) & 1; x[Rd + 2 * i] = on ? l : 0; x[Rd + 2 * i + 1] = on ? h : 0; }
      return true;
    }
    case 0x42: {                                                                        // MPSADBW
      const dOff = imm & 4, sOff = (imm & 3) * 4;
      for (let i = 0; i < 8; i++) {
        let t = 0; for (let k = 0; k < 4; k++) t += Math.abs(ub[D + dOff + i + k] - ub[S + sOff + k]);
        uw[Rw + i] = t;
      }
      return true;
    }
  }
  return false;
}

/** PEXTRB/W/D/Q, EXTRACTPS: an element of XMM reg to a GPR (zero-extended) or to memory (its size). */
function extract(cpu, op, b) {
  const x = cpu.x32, r = op.reg, imm = op.imm & 0xff;
  let sz, lo, hi = 0;
  if (b === 0x14) { sz = 8; lo = cpu.xu8[r * 16 + (imm & 15)]; }
  else if (b === 0x15) { sz = 16; lo = cpu.xu16[r * 8 + (imm & 7)]; }
  else if (b === 0x16 && op.sz === 64) { sz = 64; lo = x[r * 4 + 2 * (imm & 1)]; hi = x[r * 4 + 2 * (imm & 1) + 1]; }
  else { sz = 32; lo = x[r * 4 + (b === 0x16 ? imm & 3 : imm & 3)]; }
  if (op.mem) cpu.wr(cpu.ea(op), sz, lo, hi);
  else cpu.setReg(op.rm, sz === 64 ? 64 : 32, lo, hi);                       // a register: zero-extended
}
/** PINSRB, PINSRD/Q: a byte, dword or qword from a GPR or memory into an element of XMM reg. */
function insert(cpu, op, b) {
  const x = cpu.x32, r = op.reg, imm = op.imm & 0xff;
  if (b === 0x20) {
    cpu.xu8[r * 16 + (imm & 15)] = op.mem ? cpu.mem.r8(cpu.ea(op)) : cpu.rl[op.rm] & 0xff;
    return;
  }
  let lo, hi;
  if (op.mem) { const a = cpu.ea(op); lo = cpu.mem.r32(a); hi = op.sz === 64 ? cpu.mem.r32(a + 4) : 0; }
  else { lo = cpu.rl[op.rm]; hi = cpu.rh[op.rm]; }
  if (op.sz === 64) { x[r * 4 + 2 * (imm & 1)] = lo; x[r * 4 + 2 * (imm & 1) + 1] = hi; }
  else x[r * 4 + (imm & 3)] = lo;
}
