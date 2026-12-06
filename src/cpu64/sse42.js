// cpu64/sse42.js — SSE4.2 and POPCNT for the x86-64 CPU: what x86-64-v2 adds to SSE4.1 (with CX16
// and LAHF/SAHF in long mode, which cpu64 already had). A distribution built for x86-64-v2 needs the
// whole level: glibc's ld.so refuses a libc.so marked for it ("CPU ISA level is lower than required")
// unless CPUID claims every feature, and Tiny Core 17's CorePure64 is built so.
//
//   - PCMPESTRI, PCMPESTRM, PCMPISTRI, PCMPISTRM (66 0F 3A 60-63): the string compares, every
//     aggregation (equal any, ranges, equal each, equal ordered), polarity and output form.
//   - PCMPGTQ (66 0F 38 37).
//   - CRC32 (F2 0F 38 F0/F1): CRC-32C, the Castagnoli polynomial, bit-reflected.
//   - POPCNT (F3 0F B8).
// The CPUID bits are claimed in system mode only (src/cpuid.js); user mode's answer is unchanged.

import { ARITH, ZF, CF, SF, OF } from './alu.js';

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1; t[i] = c; }
  return t;
})();

/** CRC32 r, r/m: `crc` (int32) updated with the `n` low bytes of lo:hi. */
export function crc32c(crc, lo, hi, n) {
  let c = crc >>> 0;
  for (let i = 0; i < n; i++) {
    const b = i < 4 ? (lo >>> (8 * i)) & 0xff : (hi >>> (8 * (i - 4))) & 0xff;
    c = (c >>> 8) ^ CRC_TABLE[(c ^ b) & 0xff];
  }
  return c | 0;
}

const pop32 = (v) => { v = v - ((v >>> 1) & 0x55555555); v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
/** POPCNT: the count; flags ZF (source zero), the other arithmetic flags clear. */
export function popcnt(cpu, lo, hi, sz) {
  const n = sz === 16 ? pop32(lo & 0xffff) : pop32(lo) + (sz === 64 ? pop32(hi) : 0);
  cpu.flags = (cpu.flags & ~ARITH) | (n === 0 ? ZF : 0);
  return n;
}

/** PCMPGTQ: x32 slots `R` = `D` > `S`, signed, per quadword (indices in dwords). */
export function pcmpgtq(x, Rd, Dd, Sd) {
  for (const i of [0, 2]) {
    const dh = x[Dd + i + 1], sh = x[Sd + i + 1];
    const gt = dh > sh || (dh === sh && (x[Dd + i] >>> 0) > (x[Sd + i] >>> 0));
    x[Rd + i] = x[Rd + i + 1] = gt ? -1 : 0;
  }
}

/**
 * PCMPxSTRx (66 0F 3A 60 + b): b 0 ESTRM, 1 ESTRI, 2 ISTRM, 3 ISTRI. Operand 1 (the set, the ranges or
 * the needle) is XMM slot `a` (byte offset A in xu8), operand 2 (the string) slot `s`. Writes ECX
 * (the index forms) or XMM0 (the mask forms) and the flags.
 */
export function pcmpstr(cpu, op, b, A, S) {
  const imm = op.imm & 0xff, words = (imm & 1) !== 0, signed = (imm & 2) !== 0, n = words ? 8 : 16;
  const agg = (imm >> 2) & 3, pol = (imm >> 4) & 3, msb = (imm & 0x40) !== 0;
  const ub = cpu.xu8, ib = cpu.xi8, uw = cpu.xu16, iw = cpu.xi16;
  const el = (base, i) => (words ? (signed ? iw[(base >> 1) + i] : uw[(base >> 1) + i]) : (signed ? ib[base + i] : ub[base + i]));
  let l1, l2;
  if (b < 2) {                                            // explicit lengths: |EAX| and |EDX| (RAX, RDX with REX.W), saturated
    const len = (r) => {
      const v = op.sz === 64 ? cpu.get64(r) : cpu.rl[r];
      const a = Math.abs(v);
      return a > n ? n : a;
    };
    l1 = len(0); l2 = len(2);
  } else {
    const len = (base) => { let i = 0; while (i < n && el(base, i) !== 0) i++; return i; };
    l1 = len(A); l2 = len(S);
  }
  // BoolRes[j][i]: operand 1's element j against operand 2's element i, overridden by validity.
  const cmp = (j, i) => {
    const v1 = j < l1, v2 = i < l2;
    if (agg === 2) { if (!v1 && !v2) return true; if (!v1 || !v2) return false; }
    else if (agg === 3) { if (!v1) return true; if (!v2) return false; }
    else if (!v1 || !v2) return false;
    const a = el(A, j), c = el(S, i);
    if (agg === 1) return (j & 1) ? c <= a : c >= a;     // ranges: even j a lower bound, odd j an upper one
    return a === c;
  };
  let r1 = 0;
  for (let i = 0; i < n; i++) {
    let bit;
    if (agg === 0) { bit = false; for (let j = 0; j < n; j++) if (cmp(j, i)) { bit = true; break; } }
    else if (agg === 1) { bit = false; for (let j = 0; j + 1 < n; j += 2) if (cmp(j, i) && cmp(j + 1, i)) { bit = true; break; } }
    else if (agg === 2) bit = cmp(i, i);
    else { bit = true; for (let k = 0; i + k < n; k++) if (!cmp(k, i + k)) { bit = false; break; } }
    if (bit) r1 |= 1 << i;
  }
  const all = (1 << n) - 1;
  let r2 = r1;
  if (pol === 1) r2 = ~r1 & all;
  else if (pol === 3) r2 = r1 ^ ((1 << l2) - 1);
  if (b & 1) {                                            // index into ECX (RCX's upper half cleared)
    let idx = n;
    if (r2) idx = msb ? 31 - Math.clz32(r2) : 31 - Math.clz32(r2 & -r2);
    cpu.rl[1] = idx; cpu.rh[1] = 0;
  } else {                                                // mask into XMM0
    const x = cpu.x32;
    x[0] = x[1] = x[2] = x[3] = 0;
    if (!msb) x[0] = r2;
    else for (let i = 0; i < n; i++) if (r2 & (1 << i)) { if (words) uw[i] = 0xffff; else ub[i] = 0xff; }
  }
  cpu.flags = (cpu.flags & ~ARITH) | (r2 ? CF : 0) | (l2 < n ? ZF : 0) | (l1 < n ? SF : 0) | (r2 & 1 ? OF : 0);
}
