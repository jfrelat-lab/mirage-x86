// cpu64/decode.js — the x86-64 (long mode, 64-bit code segment) instruction decoder.
//
// decode(mem, addr) reads one instruction and returns a small, flat op record: what to do (`k`, a
// kind from K, with `sub` for the group's operation), at which size, on which operands. It carries
// everything an executor needs and nothing about how to execute it, so the interpreter
// (cpu.js) and a later recompiler can share it: the recompiler would turn the same records into
// JavaScript source instead of switching on them.
//
// Register operands are numbers: 0..15 for RAX..R15. A byte-sized register operand is 0..15 for
// AL, CL, DL, BL, SPL, BPL, SIL, DIL, R8B..R15B, or 16..19 for AH, CH, DH, BH — which of the two a
// 4..7 encoding means depends on whether the instruction has a REX prefix, and that is resolved
// here, once. A memory operand is base/index/scale/disp (base -1 = none); a RIP-relative one
// carries its absolute target in `disp` with `rip` and `abs` set, since the instruction's end is
// known (`abs` alone: MOV AL,[moffs]).

export const K = {
  UD: 0, ALU_EG: 1, ALU_GE: 2, ALU_EI: 3, TEST_EG: 4, TEST_EI: 5, MOV_EG: 6, MOV_GE: 7, MOV_EI: 8,
  LEA: 9, XCHG: 10, MOVZX: 11, MOVSX: 12, MOVSXD: 13, PUSH_E: 14, PUSH_I: 15, POP_E: 16,
  INCDEC: 17, NOT: 18, NEG: 19, MUL: 20, IMUL1: 21, DIV: 22, IDIV: 23, IMUL_GEI: 24, IMUL_GE: 25,
  SHIFT: 26, SHLD: 27, SHRD: 28, JCC: 29, JMP: 30, JMP_E: 31, CALL: 32, CALL_E: 33, RET: 34,
  LOOP: 35, SETCC: 36, CMOVCC: 37, BT: 38, BSF: 39, BSR: 40, BSWAP: 41, CBW: 42, CWD: 43,
  STR: 44, FLAG: 45, LAHF: 46, SAHF: 47, PUSHF: 48, POPF: 49, LEAVE: 50, NOP: 51, XADD: 52,
  CMPXCHG: 53, SYSCALL: 54, HLT: 55, MOV_MOFFS: 56, SSE: 57, X87: 58, CPUID: 59, RDTSC: 60, CMPXCHG8B: 61,
  SYS: 62, SYSX: 63, POPCNT: 64, CRC32: 65,
};
export const KNAME = Object.fromEntries(Object.entries(K).map(([n, v]) => [v, n]));

/**
 * System instructions (system.js executes them; in user mode they are #UD as before). K.SYS ends a
 * block: RIP, CPL or the address space may change. K.SYSX does not. `sub` is one of these.
 */
export const SYS = {
  // K.SYS
  IRET: 1, LRET: 2, INT: 3, SYSRET: 4, MOV_CR_W: 5, WRMSR: 6, INVLPG: 7, LJMP: 8, LCALL: 9,
  // K.SYSX
  CLI: 20, STI: 21, IN: 22, OUT: 23, MOV_CR_R: 24, MOV_DR_R: 25, MOV_DR_W: 26, RDMSR: 27, SWAPGS: 28,
  CLTS: 29, WBINVD: 30, LTR: 31, LLDT: 32, STR: 33, SLDT: 34, SGDT: 35, SIDT: 36, LGDT: 37, LIDT: 38,
  SMSW: 39, LMSW: 40, MOV_SR_W: 41, MOV_SR_R: 42, VERR: 43, VERW: 44, LAR: 45, LSL: 46, RDTSCP: 47,
  RDPMC: 48, CLFLUSH: 49, INS: 50, OUTS: 51,
};

/** String operations (K.STR's `sub`). */
export const STR = { MOVS: 0, CMPS: 1, STOS: 2, LODS: 3, SCAS: 4 };

class Op {
  constructor(addr) {
    // First what running an op reads most, so that it shares a cache line or two.
    this.f = null;                                          // rec.js's, for cold code: quick.js's function of this shape
    this.next = 0; this.reg = 0; this.rm = 0;               // ModRM operands
    this.base = -1; this.disp = 0;
    this.imm = 0; this.immHi = 0; this.cnt = 0;             // immediate (pair), shift count (-1 = CL)
    this.target = 0;                                        // branch target
    this.k = K.UD; this.sub = 0; this.sz = 32; this.mem = false;
    this.idx = -1; this.sc = 0; this.rip = false; this.abs = false;
    this.a32 = false; this.seg = 0;                         // 0x67; segment override: 0 none, 4 FS, 5 GS
    this.addr = addr; this.len = 0;
    this.cc = 0; this.rep = 0;                              // condition, 1 = F3, 2 = F2
    this.ssz = 0;                                           // source size (MOVZX/MOVSX)
    this.ext = 0; this.mw = 0; this.al = false;             // SSE: ModRM /digit, memory width, 16-byte alignment
    this.mmx = false;                                       // an MMX form (mmx.js): MM registers, x87 state
  }
}

// ---- SSE/SSE2: which (mandatory prefix, 0F opcode) pairs exist, and their memory operand ----
// An SSE op's `sub` is its id: prefix << 8 | opcode, prefix 0 none, 1 = 66, 2 = F3, 3 = F2 (F2/F3
// win over 66). The flags: memory width in bytes ('g' = the GPR size, 4 or 8), a = a memory
// operand must be 16-byte aligned (#GP otherwise), i = an imm8 follows, r = register form only,
// m = memory form only, x = an MMX form (MM registers, executed by mmx.js; in 64-bit mode REX.R
// and REX.B do not extend an MM register number). sse.js and mmx.js hold what each one does.
export const SSE = new Map();
{
  const put = (pf, op, spec) => {
    const m = /^(\d+|g)?(a?)(i?)(r?)(m?)(x?)$/.exec(spec);
    SSE.set((pf << 8) | op, { mw: m[1] === 'g' ? -1 : Number(m[1] || 0), al: !!m[2], imm: !!m[3], regOnly: !!m[4], memOnly: !!m[5], mmx: !!m[6] });
  };
  const N = 0, P = 1, S = 2, D = 3;
  for (const op of [0x10, 0x11]) { put(N, op, '16'); put(P, op, '16'); put(S, op, '4'); put(D, op, '8'); }
  put(N, 0x12, '8'); put(P, 0x12, '8m'); put(N, 0x13, '8m'); put(P, 0x13, '8m');
  put(N, 0x16, '8'); put(P, 0x16, '8m'); put(N, 0x17, '8m'); put(P, 0x17, '8m');
  for (const op of [0x14, 0x15, 0x28, 0x29, 0x54, 0x55, 0x56, 0x57, 0x5b]) { put(N, op, '16a'); put(P, op, '16a'); }
  put(N, 0x2b, '16am'); put(P, 0x2b, '16am');
  put(S, 0x2a, 'g'); put(D, 0x2a, 'g');
  for (const op of [0x2c, 0x2d]) { put(S, op, '4'); put(D, op, '8'); }
  for (const op of [0x2e, 0x2f]) { put(N, op, '4'); put(P, op, '8'); }
  put(N, 0x50, 'r'); put(P, 0x50, 'r');
  for (const op of [0x51, 0x58, 0x59, 0x5c, 0x5d, 0x5e, 0x5f]) { put(N, op, '16a'); put(P, op, '16a'); put(S, op, '4'); put(D, op, '8'); }
  for (const op of [0x52, 0x53]) { put(N, op, '16a'); put(S, op, '4'); }
  put(N, 0x5a, '8'); put(P, 0x5a, '16a'); put(S, 0x5a, '4'); put(D, 0x5a, '8'); put(S, 0x5b, '16a');
  for (let op = 0x60; op <= 0x6d; op++) put(P, op, '16a');
  put(P, 0x6e, 'g'); put(P, 0x6f, '16a'); put(S, 0x6f, '16');
  put(P, 0x70, '16ai'); put(S, 0x70, '16ai'); put(D, 0x70, '16ai');
  for (const op of [0x71, 0x72, 0x73]) put(P, op, 'ir');
  for (const op of [0x74, 0x75, 0x76]) put(P, op, '16a');
  put(P, 0x7e, 'g'); put(S, 0x7e, '8'); put(P, 0x7f, '16a'); put(S, 0x7f, '16');
  put(N, 0xae, '4');                                          // FXSAVE /0, FXRSTOR /1 (512 bytes: sse.js), LDMXCSR /2, STMXCSR /3, fences
  put(N, 0xc2, '16ai'); put(P, 0xc2, '16ai'); put(S, 0xc2, '4i'); put(D, 0xc2, '8i');
  put(P, 0xc4, '2i'); put(P, 0xc5, 'ir'); put(N, 0xc6, '16ai'); put(P, 0xc6, '16ai');
  for (let op = 0xd1; op <= 0xfe; op++) if (op !== 0xf7 && op !== 0xf0) put(P, op, '16a');
  put(P, 0xd6, '8'); put(P, 0xd7, 'r'); put(P, 0xe7, '16am'); put(S, 0xe6, '8'); put(D, 0xe6, '16a');
  put(P, 0xf7, 'r');                                          // MASKMOVDQU
  // MMX: the packed-integer block without a prefix (0F 77, EMMS, has no ModRM: decoded apart).
  for (let op = 0x60; op <= 0x6b; op++) put(N, op, op <= 0x62 ? '4x' : '8x');   // PUNPCKL* read m32
  put(N, 0x6e, 'gx'); put(N, 0x6f, '8x'); put(N, 0x70, '8ix');
  for (const op of [0x71, 0x72, 0x73]) put(N, op, 'irx');
  for (const op of [0x74, 0x75, 0x76]) put(N, op, '8x');
  put(N, 0x7e, 'gx'); put(N, 0x7f, '8x');
  for (let op = 0xd1; op <= 0xfe; op++) if (op !== 0xd6 && op !== 0xe6 && op !== 0xf0) put(N, op, '8x');
  put(N, 0xd7, 'rx'); put(N, 0xe7, '8mx'); put(N, 0xf7, 'rx');
  put(N, 0xc4, '2ix'); put(N, 0xc5, 'irx');
  // Conversions and moves between MM and XMM.
  put(N, 0x2a, '8x'); put(P, 0x2a, '8x');                     // CVTPI2PS, CVTPI2PD xmm, mm/m64
  for (const op of [0x2c, 0x2d]) { put(N, op, '8x'); put(P, op, '16ax'); }   // CVT(T)PS2PI mm, xmm/m64; CVT(T)PD2PI mm, xmm/m128
  put(S, 0xd6, 'rx'); put(D, 0xd6, 'rx');                     // MOVQ2DQ xmm, mm; MOVDQ2Q mm, xmm
  // SSE3, SSSE3, SSE4.1 (sse4.js). SSE3 in the 0F map: LDDQU (unaligned), MOVDDUP m64, MOVSLDUP and MOVSHDUP,
  // ADDSUBPD/PS, HADDPD/PS, HSUBPD/PS.
  put(D, 0xf0, '16m'); put(D, 0x12, '8'); put(S, 0x12, '16a'); put(S, 0x16, '16a');
  for (const op of [0xd0, 0x7c, 0x7d]) { put(P, op, '16a'); put(D, op, '16a'); }
  // 0F 38 (prefix | 0x10) and 0F 3A (prefix | 0x20). SSSE3 on XMM (66) and on MM (none, mmx.js's register rules,
  // but executed by sse4.js: op.mmx stays false).
  const M1 = 0x10, M2 = 0x20;
  for (const op of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0x1c, 0x1d, 0x1e]) { put(M1 | N, op, '8'); put(M1 | P, op, '16a'); }
  put(M2 | N, 0x0f, '8i'); put(M2 | P, 0x0f, '16ai');           // PALIGNR
  for (const op of [0x10, 0x14, 0x15, 0x17, 0x28, 0x29, 0x2b, 0x38, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f, 0x40, 0x41]) put(M1 | P, op, '16a');
  put(M1 | P, 0x2a, '16am');                                  // MOVNTDQA
  [8, 4, 2, 8, 4, 8].forEach((w, i) => { put(M1 | P, 0x20 + i, String(w)); put(M1 | P, 0x30 + i, String(w)); });   // PMOVSX*, PMOVZX*
  for (const op of [0x08, 0x09, 0x0c, 0x0d, 0x0e, 0x40, 0x41, 0x42]) put(M2 | P, op, '16ai');
  put(M2 | P, 0x0a, '4i'); put(M2 | P, 0x0b, '8i'); put(M2 | P, 0x21, '4i');   // ROUNDSS, ROUNDSD, INSERTPS
  for (const op of [0x14, 0x15, 0x16, 0x17, 0x20, 0x22]) put(M2 | P, op, 'i');   // PEXTR*, EXTRACTPS, PINSRB/D/Q: their own operand widths
  // SSE4.2 (sse42.js): PCMPGTQ; PCMPESTRM/ESTRI/ISTRM/ISTRI, whose memory operand may be unaligned.
  put(M1 | P, 0x37, '16a');
  for (const op of [0x60, 0x61, 0x62, 0x63]) put(M2 | P, op, '16i');
}

const breg = (n, rex) => (!rex && n >= 4 && n < 8 ? n + 12 : n);

/**
 * Decode the instruction at `addr`. `mem` needs only r8. Throws nothing: an encoding we do not
 * know comes back as K.UD (the executor raises #UD), so a decode can run ahead of execution.
 */
export function decode(mem, addr) {
  const op = new Op(addr);
  let p = addr;
  const f8 = () => mem.r8(p++);
  const s8 = () => (mem.r8(p++) << 24) >> 24;
  const f16 = () => { const v = mem.r8(p) | (mem.r8(p + 1) << 8); p += 2; return v; };
  const f32 = () => { const v = mem.r8(p) | (mem.r8(p + 1) << 8) | (mem.r8(p + 2) << 16) | (mem.r8(p + 3) << 24); p += 4; return v; };

  // ---- prefixes ----
  let p66 = false, rex = 0, b;
  for (;;) {
    b = f8();
    if (b === 0x66) p66 = true;
    else if (b === 0x67) op.a32 = true;
    else if (b === 0xf3) op.rep = 1;
    else if (b === 0xf2) op.rep = 2;
    else if (b === 0x64) op.seg = 4;
    else if (b === 0x65) op.seg = 5;
    else if (b === 0xf0 || b === 0x2e || b === 0x36 || b === 0x3e || b === 0x26) { /* LOCK, null segments */ }
    else if ((b & 0xf0) === 0x40) { rex = b; b = f8(); if ((b & 0xf0) === 0x40 || isLegacyPrefix(b)) { p--; rex = 0; continue; } break; }
    else break;
    if (p - addr > 14) { op.len = p - addr; op.next = p; return op; }
    rex = 0;
  }
  const W = rex & 8, R = (rex & 4) << 1, X = (rex & 2) << 2, B = (rex & 1) << 3;
  const vsz = W ? 64 : p66 ? 16 : 32;                        // operand size of a 'v' operand
  const dsz = p66 && !W ? 16 : 64;                          // default-64 operations (stack, branches)

  // ModRM: fills reg/rm or the memory operand. `byteRm`/`byteReg` resolve 8-bit register numbers.
  const modrm = (byteReg, byteRm) => {
    const m = f8(), mod = m >> 6;
    const r = ((m >> 3) & 7) | R;
    op.reg = byteReg ? breg(r, rex) : r;
    op.sub = (m >> 3) & 7;
    let rmf = m & 7;
    if (mod === 3) { op.mem = false; op.rm = byteRm ? breg(rmf | B, rex) : rmf | B; return; }
    op.mem = true;
    if (rmf === 4) {
      const sib = f8();
      op.sc = sib >> 6;
      const i = ((sib >> 3) & 7) | X; op.idx = i === 4 ? -1 : i;
      const bb = sib & 7;
      if (bb === 5 && mod === 0) { op.base = -1; op.disp = f32(); }
      else op.base = bb | B;
    } else if (rmf === 5 && mod === 0) { op.rip = true; op.disp = f32(); }
    else op.base = rmf | B;
    if (mod === 1) op.disp = s8(); else if (mod === 2) op.disp = f32();
  };
  const immZ = (sz) => { if (sz === 16) { op.imm = f16(); op.immHi = 0; } else { op.imm = f32(); op.immHi = op.imm >> 31; } };
  const immB = () => { op.imm = s8(); op.immHi = op.imm >> 31; };

  if (b !== 0x0f) {
    switch (b) {
      case 0x00: case 0x08: case 0x10: case 0x18: case 0x20: case 0x28: case 0x30: case 0x38:
        op.k = K.ALU_EG; op.sz = 8; modrm(true, true); op.sub = b >> 3; break;
      case 0x01: case 0x09: case 0x11: case 0x19: case 0x21: case 0x29: case 0x31: case 0x39:
        op.k = K.ALU_EG; op.sz = vsz; modrm(false, false); op.sub = b >> 3; break;
      case 0x02: case 0x0a: case 0x12: case 0x1a: case 0x22: case 0x2a: case 0x32: case 0x3a:
        op.k = K.ALU_GE; op.sz = 8; modrm(true, true); op.sub = b >> 3; break;
      case 0x03: case 0x0b: case 0x13: case 0x1b: case 0x23: case 0x2b: case 0x33: case 0x3b:
        op.k = K.ALU_GE; op.sz = vsz; modrm(false, false); op.sub = b >> 3; break;
      case 0x04: case 0x0c: case 0x14: case 0x1c: case 0x24: case 0x2c: case 0x34: case 0x3c:
        op.k = K.ALU_EI; op.sz = 8; op.rm = 0; immB(); op.sub = b >> 3; break;
      case 0x05: case 0x0d: case 0x15: case 0x1d: case 0x25: case 0x2d: case 0x35: case 0x3d:
        op.k = K.ALU_EI; op.sz = vsz; op.rm = 0; immZ(vsz); op.sub = b >> 3; break;
      case 0x50: case 0x51: case 0x52: case 0x53: case 0x54: case 0x55: case 0x56: case 0x57:
        op.k = K.PUSH_E; op.sz = dsz; op.rm = (b & 7) | B; break;
      case 0x58: case 0x59: case 0x5a: case 0x5b: case 0x5c: case 0x5d: case 0x5e: case 0x5f:
        op.k = K.POP_E; op.sz = dsz; op.rm = (b & 7) | B; break;
      case 0x63: op.k = K.MOVSXD; op.sz = vsz; op.ssz = 32; modrm(false, false); break;
      case 0x68: op.k = K.PUSH_I; op.sz = dsz; immZ(dsz === 16 ? 16 : 32); break;
      case 0x6a: op.k = K.PUSH_I; op.sz = dsz; immB(); break;
      case 0x69: op.k = K.IMUL_GEI; op.sz = vsz; modrm(false, false); immZ(vsz); break;
      case 0x6b: op.k = K.IMUL_GEI; op.sz = vsz; modrm(false, false); immB(); break;
      case 0x80: op.k = K.ALU_EI; op.sz = 8; modrm(true, true); immB(); break;
      case 0x81: op.k = K.ALU_EI; op.sz = vsz; modrm(false, false); immZ(vsz); break;
      case 0x83: op.k = K.ALU_EI; op.sz = vsz; modrm(false, false); immB(); break;
      case 0x84: op.k = K.TEST_EG; op.sz = 8; modrm(true, true); break;
      case 0x85: op.k = K.TEST_EG; op.sz = vsz; modrm(false, false); break;
      case 0x86: op.k = K.XCHG; op.sz = 8; modrm(true, true); break;
      case 0x87: op.k = K.XCHG; op.sz = vsz; modrm(false, false); break;
      case 0x88: op.k = K.MOV_EG; op.sz = 8; modrm(true, true); break;
      case 0x89: op.k = K.MOV_EG; op.sz = vsz; modrm(false, false); break;
      case 0x8a: op.k = K.MOV_GE; op.sz = 8; modrm(true, true); break;
      case 0x8b: op.k = K.MOV_GE; op.sz = vsz; modrm(false, false); break;
      case 0x8d: op.k = K.LEA; op.sz = vsz; modrm(false, false); if (!op.mem) op.k = K.UD; break;
      case 0x8f: op.k = K.POP_E; op.sz = dsz; modrm(false, false); if (op.sub !== 0) op.k = K.UD; break;
      case 0x90:
        if (!B) { op.k = K.NOP; break; }                     // 90 is NOP (F3 90 PAUSE); REX.B 90 is XCHG R8
        // fallthrough
      case 0x91: case 0x92: case 0x93: case 0x94: case 0x95: case 0x96: case 0x97:
        op.k = K.XCHG; op.sz = vsz; op.mem = false; op.rm = (b & 7) | B; op.reg = 0; break;
      case 0x98: op.k = K.CBW; op.sz = vsz; break;
      case 0x99: op.k = K.CWD; op.sz = vsz; break;
      case 0x9c: op.k = K.PUSHF; op.sz = dsz; break;
      case 0x9d: op.k = K.POPF; op.sz = dsz; break;
      case 0x9b: op.k = K.NOP; break;                          // FWAIT: x87 exceptions are never pending (unmasked ones are not raised)
      case 0x9e: op.k = K.SAHF; break;
      case 0x9f: op.k = K.LAHF; break;
      case 0xa0: case 0xa1: case 0xa2: case 0xa3: {
        op.k = K.MOV_MOFFS; op.sz = b & 1 ? vsz : 8; op.sub = (b >> 1) & 1;    // sub 0: load, 1: store
        op.mem = true; op.base = -1; op.reg = 0;
        op.abs = true;                                          // the address is the operand: 8 bytes, 4 with 0x67
        if (op.a32) op.disp = f32() >>> 0; else { const lo = f32(), hi = f32(); op.disp = hi * 4294967296 + (lo >>> 0); }
        break;
      }
      case 0xa4: case 0xa5: op.k = K.STR; op.sub = STR.MOVS; op.sz = b & 1 ? vsz : 8; break;
      case 0xa6: case 0xa7: op.k = K.STR; op.sub = STR.CMPS; op.sz = b & 1 ? vsz : 8; break;
      case 0xaa: case 0xab: op.k = K.STR; op.sub = STR.STOS; op.sz = b & 1 ? vsz : 8; break;
      case 0xac: case 0xad: op.k = K.STR; op.sub = STR.LODS; op.sz = b & 1 ? vsz : 8; break;
      case 0xae: case 0xaf: op.k = K.STR; op.sub = STR.SCAS; op.sz = b & 1 ? vsz : 8; break;
      case 0xa8: op.k = K.TEST_EI; op.sz = 8; op.rm = 0; immB(); break;
      case 0xa9: op.k = K.TEST_EI; op.sz = vsz; op.rm = 0; immZ(vsz); break;
      case 0xb0: case 0xb1: case 0xb2: case 0xb3: case 0xb4: case 0xb5: case 0xb6: case 0xb7:
        op.k = K.MOV_EI; op.sz = 8; op.rm = breg((b & 7) | B, rex); op.imm = f8(); break;
      case 0xb8: case 0xb9: case 0xba: case 0xbb: case 0xbc: case 0xbd: case 0xbe: case 0xbf:
        op.k = K.MOV_EI; op.sz = vsz; op.rm = (b & 7) | B;
        if (vsz === 64) { op.imm = f32(); op.immHi = f32(); } else if (vsz === 16) op.imm = f16(); else op.imm = f32();
        break;
      case 0xc0: op.k = K.SHIFT; op.sz = 8; modrm(true, true); op.cnt = f8(); break;
      case 0xc1: op.k = K.SHIFT; op.sz = vsz; modrm(false, false); op.cnt = f8(); break;
      case 0xd0: op.k = K.SHIFT; op.sz = 8; modrm(true, true); op.cnt = 1; break;
      case 0xd1: op.k = K.SHIFT; op.sz = vsz; modrm(false, false); op.cnt = 1; break;
      case 0xd2: op.k = K.SHIFT; op.sz = 8; modrm(true, true); op.cnt = -1; break;
      case 0xd3: op.k = K.SHIFT; op.sz = vsz; modrm(false, false); op.cnt = -1; break;
      case 0xc2: op.k = K.RET; op.sz = dsz; op.imm = f16(); break;
      case 0xc3: op.k = K.RET; op.sz = dsz; op.imm = 0; break;
      case 0xc6: op.k = K.MOV_EI; op.sz = 8; modrm(true, true); op.imm = f8(); if (op.sub !== 0) op.k = K.UD; break;
      case 0xc7: op.k = K.MOV_EI; op.sz = vsz; modrm(false, false); immZ(vsz); if (op.sub !== 0) op.k = K.UD; break;
      case 0xc9: op.k = K.LEAVE; op.sz = dsz; break;
      case 0xe0: case 0xe1: case 0xe2: case 0xe3: op.k = K.LOOP; op.sub = b & 3; op.target = s8(); break;
      case 0xe8: op.k = K.CALL; op.sz = 64; op.target = f32(); break;
      case 0xe9: op.k = K.JMP; op.target = f32(); break;
      case 0xeb: op.k = K.JMP; op.target = s8(); break;
      case 0xf4: op.k = K.HLT; break;
      // System instructions (system.js). IN/OUT: `imm` the port, -1 for DX.
      case 0x6c: case 0x6d: case 0x6e: case 0x6f:            // INS, OUTS (REP too): one exec runs them all
        op.k = K.SYSX; op.sub = b < 0x6e ? SYS.INS : SYS.OUTS; op.sz = b & 1 ? (p66 ? 16 : 32) : 8; break;
      case 0xfa: op.k = K.SYSX; op.sub = SYS.CLI; break;
      case 0xfb: op.k = K.SYSX; op.sub = SYS.STI; break;
      case 0xe4: case 0xe5: case 0xe6: case 0xe7:
        op.k = K.SYSX; op.sub = b & 2 ? SYS.OUT : SYS.IN; op.sz = b & 1 ? (p66 ? 16 : 32) : 8; op.imm = f8(); break;
      case 0xec: case 0xed: case 0xee: case 0xef:
        op.k = K.SYSX; op.sub = b & 2 ? SYS.OUT : SYS.IN; op.sz = b & 1 ? (p66 ? 16 : 32) : 8; op.imm = -1; break;
      case 0xcc: op.k = K.SYS; op.sub = SYS.INT; op.imm = 3; op.cnt = 1; break;     // INT3 (cnt: the one-byte form)
      case 0xcd: op.k = K.SYS; op.sub = SYS.INT; op.imm = f8(); break;
      case 0xf1: op.k = K.SYS; op.sub = SYS.INT; op.imm = 1; op.cnt = 2; break;     // INT1 (ICEBP)
      case 0xcf: op.k = K.SYS; op.sub = SYS.IRET; op.sz = W ? 64 : p66 ? 16 : 32; break;
      case 0xca: case 0xcb: op.k = K.SYS; op.sub = SYS.LRET; op.sz = W ? 64 : p66 ? 16 : 32; op.imm = b === 0xca ? f16() : 0; break;
      case 0x8c: op.k = K.SYSX; modrm(false, false); op.reg &= 7; op.sub = SYS.MOV_SR_R; op.sz = op.mem ? 16 : vsz; break;   // reg: ES CS SS DS FS GS
      case 0x8e: op.k = K.SYSX; modrm(false, false); op.reg &= 7; op.sub = SYS.MOV_SR_W; op.sz = 16; break;
      // x87 escapes: `sub` is (opcode & 7) << 3 | ModRM.reg; a register form's ST(i) is rm & 7 (REX.B ignored)
      case 0xd8: case 0xd9: case 0xda: case 0xdb: case 0xdc: case 0xdd: case 0xde: case 0xdf:
        op.k = K.X87; modrm(false, false); op.sub = ((b & 7) << 3) | op.sub; break;
      case 0xf5: op.k = K.FLAG; op.sub = 0; break;             // CMC
      case 0xf8: op.k = K.FLAG; op.sub = 1; break;             // CLC
      case 0xf9: op.k = K.FLAG; op.sub = 2; break;             // STC
      case 0xfc: op.k = K.FLAG; op.sub = 3; break;             // CLD
      case 0xfd: op.k = K.FLAG; op.sub = 4; break;             // STD
      case 0xf6: case 0xf7: {
        const sz = b === 0xf6 ? 8 : vsz;
        op.sz = sz; modrm(sz === 8, sz === 8);
        switch (op.sub) {
          case 0: case 1: op.k = K.TEST_EI; if (sz === 8) immB(); else immZ(sz); break;
          case 2: op.k = K.NOT; break;
          case 3: op.k = K.NEG; break;
          case 4: op.k = K.MUL; break;
          case 5: op.k = K.IMUL1; break;
          case 6: op.k = K.DIV; break;
          case 7: op.k = K.IDIV; break;
        }
        break;
      }
      case 0xfe: op.sz = 8; modrm(true, true); op.k = op.sub < 2 ? K.INCDEC : K.UD; break;
      case 0xff: {
        modrm(false, false);
        switch (op.sub) {
          case 0: case 1: op.k = K.INCDEC; op.sz = vsz; break;
          case 2: op.k = K.CALL_E; op.sz = 64; break;
          case 4: op.k = K.JMP_E; op.sz = 64; break;
          case 6: op.k = K.PUSH_E; op.sz = dsz; break;
          case 3: case 5:                                      // far CALL/JMP m16:16/32/64 (system mode)
            if (!op.mem) { op.k = K.UD; break; }
            op.k = K.SYS; op.sub = op.sub === 3 ? SYS.LCALL : SYS.LJMP; op.sz = W ? 64 : p66 ? 16 : 32; break;
          default: op.k = K.UD;                                // 7: invalid
        }
        break;
      }
      default:
        if (b >= 0x70 && b <= 0x7f) { op.k = K.JCC; op.cc = b & 15; op.target = s8(); }
        else op.k = K.UD;                                       // includes the opcodes long mode removed
    }
  } else {
    /** An SSE op of the table: `m` the opcode, with 0x1000 (0F 38) or 0x2000 (0F 3A) for a three-byte one; the mandatory prefix is added. */
    const sseOp = (m) => {
      const id = m | ((op.rep === 1 ? 2 : op.rep === 2 ? 3 : p66 ? 1 : 0) << 8), t = SSE.get(id);
      if (t === undefined) { op.k = K.UD; return; }
      op.k = K.SSE; op.sz = W ? 64 : 32;
      modrm(false, false);
      op.ext = op.sub; op.sub = id;
      op.mw = t.mw < 0 ? op.sz >> 3 : t.mw; op.al = t.al; op.mmx = t.mmx;
      if (t.imm) op.imm = f8();
      if ((t.regOnly && op.mem) || (t.memOnly && !op.mem)) op.k = K.UD;
      if (id === 0xae && op.mem && op.ext === 7) { op.k = K.SYSX; op.sub = SYS.CLFLUSH; }   // a user's too (cpu.js)
      else if (id === 0xae && !(op.mem ? op.ext <= 3 : op.ext >= 5)) op.k = K.UD;   // FXSAVE FXRSTOR LDMXCSR STMXCSR; fences
    };
    b = f8();
    switch (b) {
      case 0x05: op.k = K.SYSCALL; break;
      case 0x07: op.k = K.SYS; op.sub = SYS.SYSRET; op.sz = W ? 64 : 32; break;
      case 0x06: op.k = K.SYSX; op.sub = SYS.CLTS; break;
      case 0x08: case 0x09: op.k = K.SYSX; op.sub = SYS.WBINVD; break;                // INVD, WBINVD: no caches to write back
      case 0x30: op.k = K.SYS; op.sub = SYS.WRMSR; break;
      case 0x32: op.k = K.SYSX; op.sub = SYS.RDMSR; break;
      case 0x33: op.k = K.SYSX; op.sub = SYS.RDPMC; break;
      case 0x20: case 0x21: case 0x22: case 0x23: {                                 // MOV r64, CRn / DRn and back: the mod field is ignored
        const m = f8();
        op.reg = ((m >> 3) & 7) | R; op.rm = (m & 7) | B; op.mem = false; op.sz = 64;
        op.k = b === 0x22 || b === 0x23 ? K.SYS : K.SYSX;
        op.sub = b === 0x20 ? SYS.MOV_CR_R : b === 0x22 ? SYS.MOV_CR_W : b === 0x21 ? SYS.MOV_DR_R : SYS.MOV_DR_W;
        if (b === 0x23) op.k = K.SYSX;
        break;
      }
      case 0x00: {
        modrm(false, false); const r = op.sub; op.k = K.SYSX; op.sz = op.mem ? 16 : vsz;
        op.sub = [SYS.SLDT, SYS.STR, SYS.LLDT, SYS.LTR, SYS.VERR, SYS.VERW][r] || 0;
        if (!op.sub) op.k = K.UD;
        break;
      }
      case 0x01: {
        modrm(false, false); const r = op.sub; op.k = K.SYSX; op.sz = 16;
        if (op.mem) {
          op.sub = [SYS.SGDT, SYS.SIDT, SYS.LGDT, SYS.LIDT, SYS.SMSW, 0, SYS.LMSW, SYS.INVLPG][r];
          if (op.sub === SYS.INVLPG) op.k = K.SYS;
          if (!op.sub) op.k = K.UD;
        } else {
          const lo = op.rm & 7;
          if (r === 4) { op.sub = SYS.SMSW; op.sz = vsz; }
          else if (r === 6) op.sub = SYS.LMSW;
          else if (r === 7 && lo === 0) op.sub = SYS.SWAPGS;
          else if (r === 7 && lo === 1) op.sub = SYS.RDTSCP;
          else op.k = K.UD;
        }
        break;
      }
      case 0x02: op.k = K.SYSX; modrm(false, false); op.sub = SYS.LAR; op.sz = vsz; break;
      case 0x03: op.k = K.SYSX; modrm(false, false); op.sub = SYS.LSL; op.sz = vsz; break;
      case 0xc3: op.k = K.MOV_EG; op.sz = vsz; modrm(false, false); if (!op.mem || vsz === 16) op.k = K.UD; break;   // MOVNTI m, r
      case 0xa2: op.k = K.CPUID; break;
      case 0x31: op.k = K.RDTSC; break;
      case 0xc7: modrm(false, false);                           // CMPXCHG8B m64, CMPXCHG16B m128 (REX.W): /1, memory only
        if (op.sub === 1 && op.mem) { op.k = K.CMPXCHG8B; op.sz = W ? 128 : 64; } else op.k = K.UD; break;
      case 0x0b: op.k = K.UD; break;
      case 0x1f: case 0x18: case 0x0d: op.k = K.NOP; modrm(false, false); break;   // NOP r/m, PREFETCHh, PREFETCHW
      case 0x19: case 0x1a: case 0x1b: case 0x1c: case 0x1d: case 0x1e: op.k = K.NOP; modrm(false, false); break;   // hint NOPs: ENDBR64 (F3 0F 1E FA), MPX and CET forms without MPX or CET
      case 0xa3: op.k = K.BT; op.sz = vsz; modrm(false, false); op.sub = 0; op.cnt = -1; break;
      case 0xab: op.k = K.BT; op.sz = vsz; modrm(false, false); op.sub = 1; op.cnt = -1; break;
      case 0xb3: op.k = K.BT; op.sz = vsz; modrm(false, false); op.sub = 2; op.cnt = -1; break;
      case 0xbb: op.k = K.BT; op.sz = vsz; modrm(false, false); op.sub = 3; op.cnt = -1; break;
      case 0xba: op.sz = vsz; modrm(false, false); op.cnt = f8();
        if (op.sub >= 4) { op.k = K.BT; op.sub -= 4; } else op.k = K.UD; break;
      case 0xa4: op.k = K.SHLD; op.sz = vsz; modrm(false, false); op.cnt = f8(); break;
      case 0xa5: op.k = K.SHLD; op.sz = vsz; modrm(false, false); op.cnt = -1; break;
      case 0xac: op.k = K.SHRD; op.sz = vsz; modrm(false, false); op.cnt = f8(); break;
      case 0xad: op.k = K.SHRD; op.sz = vsz; modrm(false, false); op.cnt = -1; break;
      case 0xaf: op.k = K.IMUL_GE; op.sz = vsz; modrm(false, false); break;
      case 0xb0: op.k = K.CMPXCHG; op.sz = 8; modrm(true, true); break;
      case 0xb1: op.k = K.CMPXCHG; op.sz = vsz; modrm(false, false); break;
      case 0xb6: op.k = K.MOVZX; op.sz = vsz; op.ssz = 8; modrm(false, true); break;
      case 0xb7: op.k = K.MOVZX; op.sz = vsz; op.ssz = 16; modrm(false, false); break;
      case 0xbe: op.k = K.MOVSX; op.sz = vsz; op.ssz = 8; modrm(false, true); break;
      case 0xbf: op.k = K.MOVSX; op.sz = vsz; op.ssz = 16; modrm(false, false); break;
      // F3 BC (TZCNT) is BSF on a CPU without BMI1, as cpu64 is (CPUID does not claim it): gcc emits `rep bsf`
      // for __builtin_ctz, which glibc's printf has. F3 BD (LZCNT) would be BSR likewise; nothing has needed it.
      case 0xbc: op.k = K.BSF; op.sz = vsz; modrm(false, false); break;
      case 0xbd: op.k = op.rep === 1 ? K.UD : K.BSR; op.sz = vsz; modrm(false, false); break;
      case 0xc0: op.k = K.XADD; op.sz = 8; modrm(true, true); break;
      case 0xc1: op.k = K.XADD; op.sz = vsz; modrm(false, false); break;
      case 0x38: case 0x3a: {                                 // the three-byte maps: SSSE3, SSE4.1 (sse4.js), SSE4.2
        const c = f8();
        if (b === 0x38 && (c === 0xf0 || c === 0xf1) && op.rep === 2) {   // CRC32 r32/r64, r/m8/16/32/64 (sse42.js)
          op.k = K.CRC32; op.sz = W ? 64 : 32; op.ssz = c === 0xf0 ? 8 : W ? 64 : p66 ? 16 : 32;
          modrm(false, c === 0xf0); break;
        }
        sseOp((b === 0x38 ? 0x1000 : 0x2000) | c); break;
      }
      case 0xb8: if (op.rep === 1) { op.k = K.POPCNT; op.sz = vsz; modrm(false, false); } else op.k = K.UD; break;
      default:
        if (b >= 0x40 && b <= 0x4f) { op.k = K.CMOVCC; op.cc = b & 15; op.sz = vsz; modrm(false, false); }
        else if (b >= 0x80 && b <= 0x8f) { op.k = K.JCC; op.cc = b & 15; op.target = f32(); }
        else if (b >= 0x90 && b <= 0x9f) { op.k = K.SETCC; op.cc = b & 15; op.sz = 8; modrm(true, true); }
        else if (b >= 0xc8 && b <= 0xcf) { op.k = K.BSWAP; op.sz = vsz; op.rm = (b & 7) | B; }
        else if (b === 0x77) {                                // EMMS (no ModRM); VZEROUPPER is VEX only
          if (op.rep || p66) op.k = K.UD; else { op.k = K.SSE; op.sub = 0x077; op.mmx = true; }
        } else sseOp(b);
    }
  }
  op.len = p - addr;
  op.next = addr + op.len;
  // Branch displacements become absolute targets now that the instruction's end is known.
  if (op.k === K.JCC || op.k === K.JMP || op.k === K.CALL || op.k === K.LOOP) op.target = op.next + op.target;
  if (op.rip) {
    op.abs = true;
    op.disp = op.next + op.disp;
    if (op.a32) op.disp = op.disp % 4294967296;              // 0x67 with RIP-relative: EIP-relative
  }
  return op;
}

function isLegacyPrefix(b) {
  return b === 0x66 || b === 0x67 || b === 0xf2 || b === 0xf3 || b === 0xf0 || b === 0x64 || b === 0x65 ||
    b === 0x2e || b === 0x36 || b === 0x3e || b === 0x26;
}
