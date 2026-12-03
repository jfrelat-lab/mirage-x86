// cpu64/mmx.js — MMX (and the SSE/SSE2 instructions that name MM registers) for the x86-64 CPU.
//
// MM0-7 are the low 64 bits of the x87 registers R0-R7 (physical, not stack-relative), kept in the
// XMM buffer as slots MM0..MM0+7 (sse.js): bytes 0-7 the significand, bytes 8-9 sign and exponent.
// The x87 side effects are the architecture's (SDM vol. 1, 9.5):
//   - every MMX instruction but EMMS sets TOP to 0 and every tag to valid (abridged FTW 0xff);
//   - writing an MM register sets its sign and exponent bits (79:64) to all ones;
//   - EMMS sets every tag to empty;
//   - CVTPI2PS/CVTPI2PD with a memory source do not touch the x87 state; with an MM source they do.
// In 64-bit mode an MM register number is the ModRM field alone: REX.R and REX.B do not extend it
// (they still extend an XMM or GPR operand of the same instruction).
// The lane arithmetic is sse.js's, run on the temporaries: the destination is copied to V, the
// source is an MM slot or T (a memory operand), the result's low 64 bits go back to the MM slot.

import { T, U, V, MM0, src, store, copy, pint, pshift, countOf, rint, toI32, nan32, s8, u8, s16, maskmov } from './sse.js';

const mm = (r) => MM0 + (r & 7);

/** The x87 state an MMX instruction leaves: TOP = 0, every register valid. */
function enter(cpu) { cpu.fsw &= ~0x3800; cpu.ftw = 0xff; }
/** Write MMr = (lo, hi); its sign and exponent become all ones. */
function setMM(cpu, r, lo, hi) { const x = cpu.x32, o = mm(r) * 4; x[o] = lo; x[o + 1] = hi; x[o + 2] = 0xffff; x[o + 3] = 0; }
/** The r/m source of an MMX form: an MM slot, or T holding the 8 bytes at the memory operand. */
function msrc(cpu, op) { return op.mem ? src(cpu, op) : mm(op.rm); }
/** The low 64 bits of slot `s` into MMr. */
const fromSlot = (cpu, r, s) => setMM(cpu, r, cpu.x32[s * 4], cpu.x32[s * 4 + 1]);

/** PUNPCKL/H on 64-bit registers: the low or high 4 bytes of d and s, interleaved by `e` bytes. */
function unpackMM(cpu, d, s, e, high) {
  const u = cpu.xu8, o = high ? 4 : 0, D = V * 16, S = s * 16, R = U * 16;
  copy(cpu.x32, V, mm(d));
  for (let i = 0; i < 4 / e; i++) for (let k = 0; k < e; k++) {
    u[R + 2 * e * i + k] = u[D + o + e * i + k];
    u[R + 2 * e * i + e + k] = u[S + o + e * i + k];
  }
  fromSlot(cpu, d, U);
}
/** PACKSSWB, PACKUSWB, PACKSSDW: the destination's lanes saturated into the low half, the source's into the high. */
function packMM(cpu, b, d, s) {
  const x = cpu.x32, w = cpu.xi16, u = cpu.xu8, D = mm(d), R = U * 16;
  if (b === 0x6b) {
    for (let i = 0; i < 2; i++) { w[R / 2 + i] = s16(x[D * 4 + i]); w[R / 2 + 2 + i] = s16(x[s * 4 + i]); }
  } else {
    const sat = b === 0x63 ? s8 : u8;
    for (let i = 0; i < 4; i++) { u[R + i] = sat(w[D * 8 + i]) & 0xff; u[R + 4 + i] = sat(w[s * 8 + i]) & 0xff; }
  }
  fromSlot(cpu, d, U);
}

export function execMMX(cpu, op) {
  const id = op.sub, b = id & 0xff, pf = id >> 8, x = cpu.x32, r = op.reg;
  switch (id) {
    case 0x077: cpu.ftw = 0; return;                                                    // EMMS

    // -------- between MM and XMM --------
    case 0x02a: {                                                                       // CVTPI2PS xmm, mm/m64
      const s = msrc(cpu, op); if (!op.mem) enter(cpu);
      const a = x[s * 4], c = x[s * 4 + 1]; cpu.xf32[r * 4] = a; cpu.xf32[r * 4 + 1] = c; return;
    }
    case 0x12a: {                                                                       // CVTPI2PD xmm, mm/m64
      const s = msrc(cpu, op); if (!op.mem) enter(cpu);
      const a = x[s * 4], c = x[s * 4 + 1]; cpu.xf64[r * 2] = a; cpu.xf64[r * 2 + 1] = c; return;
    }
    case 0x02c: case 0x02d: {                                                           // CVTTPS2PI, CVTPS2PI mm, xmm/m64
      const s = src(cpu, op); enter(cpu);
      const v = [0, 1].map((i) => { const t = nan32(x[s * 4 + i]) ? NaN : cpu.xf32[s * 4 + i]; return toI32(b === 0x2c ? Math.trunc(t) : rint(t)); });
      setMM(cpu, r, v[0], v[1]); return;
    }
    case 0x12c: case 0x12d: {                                                           // CVTTPD2PI, CVTPD2PI mm, xmm/m128
      const s = src(cpu, op), f = cpu.xf64; enter(cpu);
      const v = [f[s * 2], f[s * 2 + 1]].map((t) => toI32(b === 0x2c ? Math.trunc(t) : rint(t)));
      setMM(cpu, r, v[0], v[1]); return;
    }
    case 0x2d6: enter(cpu); { const s = mm(op.rm); x[r * 4] = x[s * 4]; x[r * 4 + 1] = x[s * 4 + 1]; x[r * 4 + 2] = 0; x[r * 4 + 3] = 0; } return;  // MOVQ2DQ xmm, mm
    case 0x3d6: enter(cpu); fromSlot(cpu, r, op.rm); return;                            // MOVDQ2Q mm, xmm
  }

  enter(cpu);
  switch (b) {
    // -------- moves --------
    case 0x6e: {                                                                        // MOVD/MOVQ mm, r/m
      let l, h = 0;
      if (op.mem) { const a = cpu.ea(op); l = cpu.mem.r32(a); if (op.sz === 64) h = cpu.mem.r32(a + 4); }
      else { l = cpu.getReg(op.rm, op.sz); h = cpu.h; }                      // 0 for a 32-bit register
      setMM(cpu, r, l, h); return;
    }
    case 0x7e: {                                                                        // MOVD/MOVQ r/m, mm
      const s = mm(r);
      if (op.mem) store(cpu, op, s, op.sz >> 3); else cpu.setReg(op.rm, op.sz, x[s * 4], x[s * 4 + 1]);
      return;
    }
    case 0x6f: fromSlot(cpu, r, msrc(cpu, op)); return;                                 // MOVQ mm, mm/m64
    case 0x7f: case 0xe7:                                                               // MOVQ mm/m64, mm; MOVNTQ
      if (op.mem) store(cpu, op, mm(r), 8); else fromSlot(cpu, op.rm, mm(r));
      return;
    case 0xd7: {                                                                        // PMOVMSKB r32, mm
      const u = cpu.xu8, s = mm(op.rm) * 16; let m = 0;
      for (let i = 0; i < 8; i++) m |= (u[s + i] >> 7) << i;
      cpu.setReg(r, 32, m, 0); return;
    }
    case 0xc4: {                                                                        // PINSRW mm, r32/m16, imm8
      const v = op.mem ? cpu.mem.r16(cpu.ea(op)) : cpu.rl[op.rm] & 0xffff;
      copy(x, V, mm(r)); cpu.xu16[V * 8 + (op.imm & 3)] = v; fromSlot(cpu, r, V); return;
    }
    case 0xc5: cpu.setReg(r, 32, cpu.xu16[mm(op.rm) * 8 + (op.imm & 3)], 0); return;  // PEXTRW r32, mm, imm8
    case 0xf7: maskmov(cpu, op, mm(r), mm(op.rm), 8); return;                          // MASKMOVQ mm, mm
    case 0x70: {                                                                        // PSHUFW mm, mm/m64, imm8
      const s = msrc(cpu, op), w = cpu.xu16, i = op.imm;
      copy(x, V, s);
      for (let k = 0; k < 4; k++) w[U * 8 + k] = w[V * 8 + ((i >> (2 * k)) & 3)];
      fromSlot(cpu, r, U); return;
    }

    // -------- shifts --------
    case 0x71: case 0x72: case 0x73: {                                                  // by imm8 (no PSRLDQ/PSLLDQ here)
      const e = op.ext, size = b === 0x71 ? 16 : b === 0x72 ? 32 : 64;
      const kind = e === 2 ? 0 : e === 4 && size !== 64 ? 1 : e === 6 ? 2 : -1;
      if (kind < 0) cpu.fault(6, op, 'no such MMX shift');
      copy(x, V, mm(op.rm)); pshift(cpu, kind, size, V, op.imm & 0xff); fromSlot(cpu, op.rm, V);
      return;
    }
    case 0xd1: case 0xd2: case 0xd3: case 0xe1: case 0xe2: case 0xf1: case 0xf2: case 0xf3: {
      const c = countOf(cpu, msrc(cpu, op)), lo = b & 0xf;
      copy(x, V, mm(r)); pshift(cpu, b >= 0xf0 ? 2 : b >= 0xe0 ? 1 : 0, lo === 1 ? 16 : lo === 2 ? 32 : 64, V, c); fromSlot(cpu, r, V);
      return;
    }

    // -------- unpack, pack --------
    case 0x60: case 0x61: case 0x62: unpackMM(cpu, r, msrc(cpu, op), 1 << (b - 0x60), false); return;
    case 0x68: case 0x69: case 0x6a: unpackMM(cpu, r, msrc(cpu, op), 1 << (b - 0x68), true); return;
    case 0x63: case 0x67: case 0x6b: packMM(cpu, b, r, msrc(cpu, op)); return;
  }
  // -------- lane by lane: sse.js's, on the low 64 bits --------
  const s = msrc(cpu, op);
  copy(x, V, mm(r));
  if (pint(cpu, b, V, s)) { fromSlot(cpu, r, V); return; }
  cpu.fault(6, op, 'MMX op not implemented');
}
