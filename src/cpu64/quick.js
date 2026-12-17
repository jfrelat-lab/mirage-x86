// cpu64/quick.js — the commonest instruction shapes as a function each, for code rec.js has not compiled yet.
//
// The interpreter (cpu.js exec) is one switch over every instruction, with the operand's kind and size tested again at
// each step: 40 ns an instruction. While a program starts, code too cold to compile is a quarter of the time, and some
// forty shapes are nine tenths of it: a register or [base + disp], 32 or 64 bits. quick(op) picks the function of an
// op's shape when it is first run (op.f), the interpreter for any other. Each does what exec does, flags included, over
// linux64.js's LxMemory, whose TLB is looked at here; a fault leaves the registers as they were. test-x64-elf.mjs's
// lockstep holds them to exec's results.

import { K } from './decode.js';
import { PARITY, ARITH, CF, ZF, SF, OF, PF } from './alu.js';

const TWO32 = 4294967296, KEEP = ~ARITH;

// ---- addresses and memory ----

/** Is op's operand [base + disp]? */
const near = (op) => op.base >= 0 && op.idx < 0 && op.seg === 0 && !op.a32;
/** [base + disp], its high half 0 and no carry; else the interpreter's. */
function at(cpu, op) {
  const b = op.base;
  if (cpu.rh[b] === 0) { const s = (cpu.rl[b] >>> 0) + op.disp; if (s >= 0 && s < TWO32) return s; }
  return cpu.ea(op);
}
/** The qword at a: its low half returned, the high one in cpu.h. */
function load64(cpu, a) {
  const m = cpu.mem;
  if ((a & 7) === 0 && a >= 0 && a < TWO32) {
    const f = m.tlb[a >>> 12];
    if (f !== 0) { const i = (f - 1 + (a & 0xfff)) >> 2; cpu.h = m.i32[i + 1]; return m.i32[i]; }
  }
  return cpu.rd(a, 64);
}
/** A page with decoded code has no slot in tlbW: a store there is cpu.wr's, which drops the code. */
function store64(cpu, a, l, h) {
  const m = cpu.mem;
  if ((a & 7) === 0 && a >= 0 && a < TWO32) {
    const f = m.tlbW[a >>> 12];
    if (f !== 0) { const i = (f - 1 + (a & 0xfff)) >> 2; m.i32[i] = l; m.i32[i + 1] = h; return; }
  }
  cpu.wr(a, 64, l, h);
}
function store32(cpu, a, l) {
  const m = cpu.mem;
  if ((a & 3) === 0 && a >= 0 && a < TWO32) { const f = m.tlbW[a >>> 12]; if (f !== 0) { m.i32[(f - 1 + (a & 0xfff)) >> 2] = l; return; } }
  cpu.wr(a, 32, l, 0);
}
function push(cpu, l, h) {
  const rl = cpu.rl, rh = cpu.rh;
  if (rh[4] === 0) { const s = (rl[4] >>> 0) - 8; if (s >= 0) { store64(cpu, s, l, h); rl[4] = s; return; } }
  cpu.push(64, l, h);
}
function pop(cpu) {
  const rl = cpu.rl, rh = cpu.rh;
  if (rh[4] === 0) { const s = rl[4] >>> 0; if (s < TWO32 - 8) { const l = load64(cpu, s); rl[4] = s + 8; return l; } }
  return cpu.pop(64);
}

// ---- arithmetic: the result and the flags, as alu.js's ----

const szp32 = (r) => PARITY[r & 0xff] | (r === 0 ? ZF : 0) | (r < 0 ? SF : 0);
const szp64 = (l, h) => PARITY[l & 0xff] | ((l | h) === 0 ? ZF : 0) | (h < 0 ? SF : 0);

/** Group 1 without ADC and SBB, 64 bits, into register d (CMP: nowhere). */
function alu64(cpu, sub, d, al, ah, bl, bh) {
  let l, h, f;
  switch (sub) {
    case 0: {
      l = (al + bl) | 0; const c = (l >>> 0) < (al >>> 0) ? 1 : 0; h = (ah + bh + c) | 0;
      f = ((h >>> 0) < (ah >>> 0) || (c === 1 && h === ah) ? CF : 0) | ((al ^ bl ^ l) & 0x10) | (((ah ^ h) & (bh ^ h)) < 0 ? OF : 0);
      break;
    }
    case 5: case 7: {
      l = (al - bl) | 0; const c = (al >>> 0) < (bl >>> 0) ? 1 : 0; h = (ah - bh - c) | 0;
      f = ((ah >>> 0) < (bh >>> 0) || (c === 1 && ah === bh) ? CF : 0) | ((al ^ bl ^ l) & 0x10) | (((ah ^ bh) & (ah ^ h)) < 0 ? OF : 0);
      break;
    }
    case 1: l = al | bl; h = ah | bh; f = 0; break;
    case 4: l = al & bl; h = ah & bh; f = 0; break;
    default: l = al ^ bl; h = ah ^ bh; f = 0;
  }
  cpu.flags = (cpu.flags & KEEP) | f | szp64(l, h);
  if (sub !== 7) { cpu.rl[d] = l; cpu.rh[d] = h; }
}
function alu32(cpu, sub, d, a, b) {
  let r, f;
  switch (sub) {
    case 0: r = (a + b) | 0; f = ((r >>> 0) < (a >>> 0) ? CF : 0) | ((a ^ b ^ r) & 0x10) | (((a ^ r) & (b ^ r)) < 0 ? OF : 0); break;
    case 5: case 7: r = (a - b) | 0; f = ((a >>> 0) < (b >>> 0) ? CF : 0) | ((a ^ b ^ r) & 0x10) | (((a ^ b) & (a ^ r)) < 0 ? OF : 0); break;
    case 1: r = a | b; f = 0; break;
    case 4: r = a & b; f = 0; break;
    default: r = a ^ b; f = 0;
  }
  cpu.flags = (cpu.flags & KEEP) | f | szp32(r);
  if (sub !== 7) { cpu.rl[d] = r; cpu.rh[d] = 0; }
}
function cmp8(cpu, a, b) {
  const r = (a - b) & 0xff;
  cpu.flags = (cpu.flags & KEEP) | (a < b ? CF : 0) | ((a ^ b ^ r) & 0x10) | (((a ^ b) & (a ^ r) & 0x80) !== 0 ? OF : 0) | PARITY[r] | (r === 0 ? ZF : 0) | (r & SF);
}
function test8(cpu, r) { cpu.flags = (cpu.flags & KEEP) | PARITY[r] | (r === 0 ? ZF : 0) | (r & SF); }
const reg8 = (cpu, n) => (n < 16 ? cpu.rl[n] & 0xff : (cpu.rl[n - 16] >> 8) & 0xff);

// ---- the shapes: (cpu, op), and the next RIP from those that end a block ----
// The others return nothing: op.next is known, and a number above 2^31 (2^30 in Chrome) returned is an object made.

const other = (cpu, op) => cpu.exec(op);

const JCC = [
  (c, o) => ((c.flags & OF) !== 0 ? o.target : o.next), (c, o) => ((c.flags & OF) === 0 ? o.target : o.next),
  (c, o) => ((c.flags & CF) !== 0 ? o.target : o.next), (c, o) => ((c.flags & CF) === 0 ? o.target : o.next),
  (c, o) => ((c.flags & ZF) !== 0 ? o.target : o.next), (c, o) => ((c.flags & ZF) === 0 ? o.target : o.next),
  (c, o) => ((c.flags & (CF | ZF)) !== 0 ? o.target : o.next), (c, o) => ((c.flags & (CF | ZF)) === 0 ? o.target : o.next),
  (c, o) => ((c.flags & SF) !== 0 ? o.target : o.next), (c, o) => ((c.flags & SF) === 0 ? o.target : o.next),
  (c, o) => ((c.flags & PF) !== 0 ? o.target : o.next), (c, o) => ((c.flags & PF) === 0 ? o.target : o.next),
  // SF (bit 7) against OF (bit 11)
  (c, o) => (((c.flags << 4 ^ c.flags) & OF) !== 0 ? o.target : o.next), (c, o) => (((c.flags << 4 ^ c.flags) & OF) === 0 ? o.target : o.next),
  (c, o) => (((c.flags << 4 ^ c.flags) & OF) !== 0 || (c.flags & ZF) !== 0 ? o.target : o.next), (c, o) => (((c.flags << 4 ^ c.flags) & OF) === 0 && (c.flags & ZF) === 0 ? o.target : o.next),
];
const jmp = (cpu, op) => op.target;
function call(cpu, op) { push(cpu, op.next | 0, Math.floor(op.next / TWO32)); return op.target; }
function ret(cpu, op) { const l = pop(cpu); return cpu.h * TWO32 + (l >>> 0); }
function jmpR(cpu, op) { return cpu.rh[op.rm] * TWO32 + (cpu.rl[op.rm] >>> 0); }
function jmpM(cpu, op) { const l = load64(cpu, cpu.ea(op)); return cpu.h * TWO32 + (l >>> 0); }

function pushR(cpu, op) { push(cpu, cpu.rl[op.rm], cpu.rh[op.rm]); }
function popR(cpu, op) { const l = pop(cpu); cpu.rl[op.rm] = l; cpu.rh[op.rm] = cpu.h; }

function mov64EG(cpu, op) { cpu.rl[op.rm] = cpu.rl[op.reg]; cpu.rh[op.rm] = cpu.rh[op.reg]; }
function mov64GE(cpu, op) { cpu.rl[op.reg] = cpu.rl[op.rm]; cpu.rh[op.reg] = cpu.rh[op.rm]; }
function mov32EG(cpu, op) { cpu.rl[op.rm] = cpu.rl[op.reg]; cpu.rh[op.rm] = 0; }
function mov32GE(cpu, op) { cpu.rl[op.reg] = cpu.rl[op.rm]; cpu.rh[op.reg] = 0; }
function movI(cpu, op) { cpu.rl[op.rm] = op.imm; cpu.rh[op.rm] = op.sz === 64 ? op.immHi : 0; }
function load64B(cpu, op) { const l = load64(cpu, at(cpu, op)); cpu.rl[op.reg] = l; cpu.rh[op.reg] = cpu.h; }
function load64X(cpu, op) { const l = load64(cpu, cpu.ea(op)); cpu.rl[op.reg] = l; cpu.rh[op.reg] = cpu.h; }
function load32B(cpu, op) { const l = cpu.mem.r32(at(cpu, op)); cpu.rl[op.reg] = l; cpu.rh[op.reg] = 0; }
function load32X(cpu, op) { const l = cpu.mem.r32(cpu.ea(op)); cpu.rl[op.reg] = l; cpu.rh[op.reg] = 0; }
function store64B(cpu, op) { store64(cpu, at(cpu, op), cpu.rl[op.reg], cpu.rh[op.reg]); }
function store64X(cpu, op) { store64(cpu, cpu.ea(op), cpu.rl[op.reg], cpu.rh[op.reg]); }
function store32B(cpu, op) { store32(cpu, at(cpu, op), cpu.rl[op.reg]); }
function store32X(cpu, op) { store32(cpu, cpu.ea(op), cpu.rl[op.reg]); }
function storeI(cpu, op) { const a = near(op) ? at(cpu, op) : cpu.ea(op); if (op.sz === 64) store64(cpu, a, op.imm, op.immHi); else store32(cpu, a, op.imm); }

function lea64B(cpu, op) {
  const s = (cpu.rl[op.base] >>> 0) + (op.disp >>> 0), h = cpu.rh[op.base] + (op.disp >> 31) + (s >= TWO32 ? 1 : 0);
  cpu.rl[op.reg] = s; cpu.rh[op.reg] = h;
}
function lea(cpu, op) { const l = cpu.eaPair(op); cpu.rl[op.reg] = l; cpu.rh[op.reg] = op.sz === 64 ? cpu.h : 0; }

function movzx8(cpu, op) { const v = cpu.mem.r8(near(op) ? at(cpu, op) : cpu.ea(op)); cpu.rl[op.reg] = v; cpu.rh[op.reg] = 0; }
function movzx8R(cpu, op) { const v = reg8(cpu, op.rm); cpu.rl[op.reg] = v; cpu.rh[op.reg] = 0; }
function movsxdR(cpu, op) { const v = cpu.rl[op.rm]; cpu.rl[op.reg] = v; cpu.rh[op.reg] = v >> 31; }
function movsxdM(cpu, op) { const v = cpu.mem.r32(cpu.ea(op)); cpu.rl[op.reg] = v; cpu.rh[op.reg] = v >> 31; }

function test64(cpu, op) { const l = cpu.rl[op.rm] & cpu.rl[op.reg], h = cpu.rh[op.rm] & cpu.rh[op.reg]; cpu.flags = (cpu.flags & KEEP) | szp64(l, h); }
function test32(cpu, op) { cpu.flags = (cpu.flags & KEEP) | szp32(cpu.rl[op.rm] & cpu.rl[op.reg]); }
function test32I(cpu, op) { cpu.flags = (cpu.flags & KEEP) | szp32(cpu.rl[op.rm] & op.imm); }
function test8R(cpu, op) { test8(cpu, reg8(cpu, op.rm) & reg8(cpu, op.reg)); }
function test8I(cpu, op) { test8(cpu, reg8(cpu, op.rm) & op.imm & 0xff); }
function test8M(cpu, op) { test8(cpu, cpu.mem.r8(cpu.ea(op)) & op.imm & 0xff); }

function alu64EG(cpu, op) { const d = op.rm, s = op.reg; alu64(cpu, op.sub, d, cpu.rl[d], cpu.rh[d], cpu.rl[s], cpu.rh[s]); }
function alu64GE(cpu, op) { const d = op.reg, s = op.rm; alu64(cpu, op.sub, d, cpu.rl[d], cpu.rh[d], cpu.rl[s], cpu.rh[s]); }
function alu64EI(cpu, op) { const d = op.rm; alu64(cpu, op.sub, d, cpu.rl[d], cpu.rh[d], op.imm, op.immHi); }
function alu64GM(cpu, op) { const d = op.reg, l = load64(cpu, cpu.ea(op)); alu64(cpu, op.sub, d, cpu.rl[d], cpu.rh[d], l, cpu.h); }
function cmp64MG(cpu, op) { const l = load64(cpu, cpu.ea(op)); alu64(cpu, 7, 0, l, cpu.h, cpu.rl[op.reg], cpu.rh[op.reg]); }
function cmp64MI(cpu, op) { const l = load64(cpu, cpu.ea(op)); alu64(cpu, 7, 0, l, cpu.h, op.imm, op.immHi); }
function alu32EG(cpu, op) { const d = op.rm; alu32(cpu, op.sub, d, cpu.rl[d], cpu.rl[op.reg]); }
function alu32GE(cpu, op) { const d = op.reg; alu32(cpu, op.sub, d, cpu.rl[d], cpu.rl[op.rm]); }
function alu32EI(cpu, op) { const d = op.rm; alu32(cpu, op.sub, d, cpu.rl[d], op.imm); }
function alu32GM(cpu, op) { const d = op.reg, l = cpu.mem.r32(cpu.ea(op)); alu32(cpu, op.sub, d, cpu.rl[d], l); }
function cmp32MG(cpu, op) { alu32(cpu, 7, 0, cpu.mem.r32(cpu.ea(op)), cpu.rl[op.reg]); }
function cmp32MI(cpu, op) { alu32(cpu, 7, 0, cpu.mem.r32(cpu.ea(op)), op.imm); }
function cmp8RI(cpu, op) { cmp8(cpu, reg8(cpu, op.rm), op.imm & 0xff); }
function cmp8MI(cpu, op) { cmp8(cpu, cpu.mem.r8(cpu.ea(op)), op.imm & 0xff); }

/** The function of op's shape. Only over LxMemory (rec.js `fast`). */
export function quick(op) {
  const { k, sz, mem, sub } = op, w = sz === 64, wide = w || sz === 32;
  const nr = mem && near(op);
  switch (k) {
    case K.JCC: return JCC[op.cc];
    case K.JMP: return jmp;
    case K.CALL: return call;
    case K.RET: return w && op.imm === 0 ? ret : other;
    case K.JMP_E: return mem ? jmpM : jmpR;
    case K.PUSH_E: return w && !mem ? pushR : other;
    case K.POP_E: return w && !mem ? popR : other;
    case K.MOV_EG: return !wide ? other : !mem ? (w ? mov64EG : mov32EG) : w ? (nr ? store64B : store64X) : nr ? store32B : store32X;
    case K.MOV_GE: return !wide ? other : !mem ? (w ? mov64GE : mov32GE) : w ? (nr ? load64B : load64X) : nr ? load32B : load32X;
    case K.MOV_EI: return !wide ? other : mem ? storeI : movI;
    case K.LEA: return !wide ? other : w && nr ? lea64B : lea;
    case K.MOVZX: return wide && op.ssz === 8 ? (mem ? movzx8 : movzx8R) : other;
    case K.MOVSXD: return w ? (mem ? movsxdM : movsxdR) : other;
    case K.TEST_EG: return mem ? other : w ? test64 : sz === 32 ? test32 : sz === 8 ? test8R : other;
    case K.TEST_EI: return sz === 8 ? (mem ? test8M : test8I) : sz === 32 && !mem ? test32I : other;
    case K.ALU_EG: case K.ALU_GE: case K.ALU_EI: {
      if (sub === 2 || sub === 3) return other;
      if (sz === 8) return k === K.ALU_EI && sub === 7 ? (mem ? cmp8MI : cmp8RI) : other;
      if (!wide) return other;
      if (k === K.ALU_GE) return mem ? (w ? alu64GM : alu32GM) : w ? alu64GE : alu32GE;
      if (mem) return sub !== 7 ? other : k === K.ALU_EG ? (w ? cmp64MG : cmp32MG) : w ? cmp64MI : cmp32MI;
      return k === K.ALU_EG ? (w ? alu64EG : alu32EG) : w ? alu64EI : alu32EI;
    }
    default: return other;
  }
}
