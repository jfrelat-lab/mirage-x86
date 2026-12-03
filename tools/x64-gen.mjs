// x64-gen.mjs — GENERATED x86-64 cases: walk the REX (W/R/X/B), ModRM/SIB, RIP-relative, 0x66 and
// 0x67 grid mechanically and let Unicorn say what each instruction does. The 32-bit counterpart is
// tools/x86-gen.mjs; the point is the same: coverage that does not depend on what one thought of.
//
// Deterministic (seeded xorshift): the same seed yields the same cases, so the committed
// expectations stay meaningful. Changing the seed, the count or the templates needs a re-capture:
//   node tools/test-x64-uc.mjs --capture        (python3 + unicorn)
//
// Every memory operand is aimed into the scratch area: the generator picks the target first, then
// solves for the base register (index, scale and displacement chosen freely, sometimes negative or
// large, so the 64-bit address arithmetic carries between the halves). Under 0x67 the address
// registers get random high halves, which the 32-bit address must ignore.

import { LAYOUT } from './x64-cases.mjs';

const GEN_SEED = Number(process.env.X64_SEED || 0x64c0ffee) >>> 0;
const GEN_COUNT = Number(process.env.X64_COUNT || 4000);
const { SCRATCH, SCRATCH_LEN, CODE, RSP0 } = LAYOUT;
const TWO32 = 4294967296;

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
}

export const NAMES = ['rax', 'rcx', 'rdx', 'rbx', 'rsp', 'rbp', 'rsi', 'rdi', 'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15'];
const hx = (n) => (n >>> 0).toString(16).padStart(8, '0');
/** A number (possibly negative, |v| < 2^53) as a 64-bit two's-complement hex string. */
export function hex64(v) { const hi = Math.floor(v / TWO32); return '0x' + hx(hi) + hx(v - hi * TWO32); }
export const pairHex = (hi, lo) => '0x' + hx(hi) + hx(lo);

const INTERESTING = [
  [0, 0], [0, 1], [0, 2], [0, 0x7f], [0, 0x80], [0, 0xff], [0, 0x100], [0, 0x7fff], [0, 0x8000], [0, 0xffff],
  [0, 0x7fffffff], [0, 0x80000000], [0, 0xffffffff], [1, 0], [0x7fffffff, 0xffffffff], [0x80000000, 0],
  [0xffffffff, 0xffffffff], [0xffffffff, 0x80000000], [1, 0xffffffff], [0x80000000, 1], [0xdeadbeef, 0xcafebabe],
  [0x12345678, 0x9abcdef0], [0xffffffff, 0xfffffffe], [0, 0x3f], [0, 0x40], [0, 0x20], [0, 0x21],
];
export const val = (r) => (r() % 4 === 0 ? pairHex(r(), r()) : pairHex(...INTERESTING[r() % INTERESTING.length]));

// Templates. `s` = stage. `enc(size)` returns opcode bytes for that operand size (8 for the byte
// form), `sizes` the sizes it takes. `modrm`: has a ModRM; `regField`: fixed /digit choices;
// `mem`: 'only' | 'never' | undefined; `imm(size)`: immediate width in bytes.
// `undef(size, regs, imm, sub)` returns the architecturally undefined flags for that case.
const SHIFT_UNDEF = (sz, regs, imm, sub, cl) => {
  const c = Number(BigIntFree(cl ? regs.rcx : imm) & (sz === 64 ? 63 : 31));
  if (c === 0) return 0;
  if (sub < 4) return c !== 1 ? 0x800 : 0;                   // rotates: OF only for 1-bit
  let u = 0x10 | (c > 1 ? 0x800 : 0);
  if (sz < 32 && c >= sz) u |= 0x1;
  return u;
};
/** Low 32 bits of a hex string or a number, without BigInt. */
function BigIntFree(v) { return typeof v === 'string' ? parseInt(v.slice(-8), 16) : v; }

const ALU = (s, n, opBase) => [
  { s, n: `${n} E,G`, enc: (z) => [opBase + (z === 8 ? 0 : 1)], sizes: [8, 16, 32, 64], modrm: true, undef: n.match(/AND|OR|XOR/) ? () => 0x10 : null },
  { s, n: `${n} G,E`, enc: (z) => [opBase + (z === 8 ? 2 : 3)], sizes: [8, 16, 32, 64], modrm: true, undef: n.match(/AND|OR|XOR/) ? () => 0x10 : null },
  { s, n: `${n} A,imm`, enc: (z) => [opBase + (z === 8 ? 4 : 5)], sizes: [8, 16, 32, 64], imm: (z) => (z === 8 ? 1 : z === 16 ? 2 : 4), undef: n.match(/AND|OR|XOR/) ? () => 0x10 : null },
];
const LOGIC = (sub) => (sub === 1 || sub === 4 || sub === 6 ? 0x10 : 0);

const TEMPLATES = [
  // ---- stage 1 ----
  { s: 1, n: 'MOV E,G', enc: (z) => [z === 8 ? 0x88 : 0x89], sizes: [8, 16, 32, 64], modrm: true },
  { s: 1, n: 'MOV G,E', enc: (z) => [z === 8 ? 0x8a : 0x8b], sizes: [8, 16, 32, 64], modrm: true },
  { s: 1, n: 'MOV E,imm', enc: (z) => [z === 8 ? 0xc6 : 0xc7], sizes: [8, 16, 32, 64], modrm: true, regField: [0], imm: (z) => (z === 8 ? 1 : z === 16 ? 2 : 4) },
  { s: 1, n: 'MOV r,imm', regOp: (z) => (z === 8 ? 0xb0 : 0xb8), sizes: [8, 16, 32, 64], imm: (z) => z / 8 },
  { s: 1, n: 'MOVZX', enc: (z, r) => [0x0f, r() & 1 ? 0xb6 : 0xb7], sizes: [16, 32, 64], modrm: true },
  { s: 1, n: 'MOVSX', enc: (z, r) => [0x0f, r() & 1 ? 0xbe : 0xbf], sizes: [16, 32, 64], modrm: true },
  { s: 1, n: 'MOVSXD', enc: () => [0x63], sizes: [32, 64], modrm: true },
  { s: 1, n: 'LEA', enc: () => [0x8d], sizes: [16, 32, 64], modrm: true, mem: 'only' },
  { s: 1, n: 'XCHG', enc: (z) => [z === 8 ? 0x86 : 0x87], sizes: [8, 16, 32, 64], modrm: true },
  { s: 1, n: 'XCHG rAX,r', regOp: () => 0x90, sizes: [16, 32, 64], noRm0: true },
  { s: 1, n: 'PUSH r / POP r', stack: true },
  { s: 1, n: 'PUSH E', enc: () => [0xff], sizes: [16, 64], modrm: true, regField: [6], noRsp: true },
  { s: 1, n: 'POP E', enc: () => [0x8f], sizes: [16, 64], modrm: true, regField: [0], noRsp: true },
  // ---- stage 2 ----
  ...ALU(2, 'ADD', 0x00), ...ALU(2, 'OR', 0x08), ...ALU(2, 'ADC', 0x10), ...ALU(2, 'SBB', 0x18),
  ...ALU(2, 'AND', 0x20), ...ALU(2, 'SUB', 0x28), ...ALU(2, 'XOR', 0x30), ...ALU(2, 'CMP', 0x38),
  { s: 2, n: 'GRP1 E,imm', enc: (z) => [z === 8 ? 0x80 : 0x81], sizes: [8, 16, 32, 64], modrm: true, regField: [0, 1, 2, 3, 4, 5, 6, 7], imm: (z) => (z === 8 ? 1 : z === 16 ? 2 : 4), undef: (z, g, i, sub) => LOGIC(sub) },
  { s: 2, n: 'GRP1 E,imm8', enc: () => [0x83], sizes: [16, 32, 64], modrm: true, regField: [0, 1, 2, 3, 4, 5, 6, 7], imm: () => 1, undef: (z, g, i, sub) => LOGIC(sub) },
  { s: 2, n: 'TEST E,G', enc: (z) => [z === 8 ? 0x84 : 0x85], sizes: [8, 16, 32, 64], modrm: true, undef: () => 0x10 },
  { s: 2, n: 'TEST E,imm', enc: (z) => [z === 8 ? 0xf6 : 0xf7], sizes: [8, 16, 32, 64], modrm: true, regField: [0], imm: (z) => (z === 8 ? 1 : z === 16 ? 2 : 4), undef: () => 0x10 },
  { s: 2, n: 'NOT/NEG', enc: (z) => [z === 8 ? 0xf6 : 0xf7], sizes: [8, 16, 32, 64], modrm: true, regField: [2, 3] },
  { s: 2, n: 'INC/DEC', enc: (z) => [z === 8 ? 0xfe : 0xff], sizes: [8, 16, 32, 64], modrm: true, regField: [0, 1] },
  // ---- stage 3 ----
  { s: 3, n: 'SHIFT E,imm', enc: (z) => [z === 8 ? 0xc0 : 0xc1], sizes: [8, 16, 32, 64], modrm: true, regField: [0, 1, 2, 3, 4, 5, 6, 7], imm: () => 1, count: 'imm', undef: (z, g, i, sub) => SHIFT_UNDEF(z, g, i, sub, false) },
  { s: 3, n: 'SHIFT E,1', enc: (z) => [z === 8 ? 0xd0 : 0xd1], sizes: [8, 16, 32, 64], modrm: true, regField: [0, 1, 2, 3, 4, 5, 6, 7], undef: (z, g, i, sub) => SHIFT_UNDEF(z, g, 1, sub, false) },
  { s: 3, n: 'SHIFT E,CL', enc: (z) => [z === 8 ? 0xd2 : 0xd3], sizes: [8, 16, 32, 64], modrm: true, regField: [0, 1, 2, 3, 4, 5, 6, 7], count: 'cl', undef: (z, g, i, sub) => SHIFT_UNDEF(z, g, i, sub, true) },
  // noRip: Unicorn 2.1.4 (QEMU 5) forgets the imm8 when it computes a RIP-relative SHLD/SHRD address
  // (one byte short; checked by hand on 2026-12-03). The oracle cannot judge that form; see the notes.
  { s: 3, n: 'SHLD/SHRD imm', enc: (z, r) => [0x0f, r() & 1 ? 0xa4 : 0xac], sizes: [16, 32, 64], modrm: true, imm: () => 1, noRip: true, count: 'imm-d', undef: (z, g, i) => SHLD_UNDEF(z, i) },
  { s: 3, n: 'SHLD/SHRD CL', enc: (z, r) => [0x0f, r() & 1 ? 0xa5 : 0xad], sizes: [16, 32, 64], modrm: true, count: 'cl-d', undef: (z, g) => SHLD_UNDEF(z, BigIntFree(g.rcx)) },
  // ---- stage 4 ----
  { s: 4, n: 'MUL/IMUL', enc: (z) => [z === 8 ? 0xf6 : 0xf7], sizes: [8, 16, 32, 64], modrm: true, regField: [4, 5], undef: () => 0xd4 },
  { s: 4, n: 'IMUL G,E', enc: () => [0x0f, 0xaf], sizes: [16, 32, 64], modrm: true, undef: () => 0xd4 },
  { s: 4, n: 'IMUL G,E,imm', enc: () => [0x69], sizes: [16, 32, 64], modrm: true, imm: (z) => (z === 16 ? 2 : 4), undef: () => 0xd4 },
  { s: 4, n: 'IMUL G,E,imm8', enc: () => [0x6b], sizes: [16, 32, 64], modrm: true, imm: () => 1, undef: () => 0xd4 },
  { s: 4, n: 'DIV/IDIV', enc: (z) => [z === 8 ? 0xf6 : 0xf7], sizes: [8, 16, 32, 64], modrm: true, regField: [6, 7], divide: true, undef: () => 0x8d5 },
  // ---- stage 5 ----
  { s: 5, n: 'Jcc', jcc: true },
  { s: 5, n: 'SETcc', enc: (z, r, t) => [0x0f, 0x90 | t.cc], sizes: [8], modrm: true, cc: true },
  { s: 5, n: 'CMOVcc', enc: (z, r, t) => [0x0f, 0x40 | t.cc], sizes: [16, 32, 64], modrm: true, cc: true },
  // ---- stage 6 ----
  { s: 6, n: 'BT* E,G', enc: (z, r) => [0x0f, [0xa3, 0xab, 0xb3, 0xbb][r() & 3]], sizes: [16, 32, 64], modrm: true, bitIndex: true, undef: () => 0x8d4 },
  { s: 6, n: 'BT* E,imm', enc: () => [0x0f, 0xba], sizes: [16, 32, 64], modrm: true, regField: [4, 5, 6, 7], imm: () => 1, undef: () => 0x8d4 },
  { s: 6, n: 'BSF/BSR', enc: (z, r) => [0x0f, r() & 1 ? 0xbc : 0xbd], sizes: [16, 32, 64], modrm: true, undef: () => 0x895, nonZeroSrc: true },
  { s: 6, n: 'BSWAP', regOp: () => 0x0f, bswap: true, sizes: [32, 64] },
  { s: 6, n: 'CBW/CWD', conv: true, sizes: [16, 32, 64] },
  { s: 6, n: 'XADD', enc: (z) => [0x0f, z === 8 ? 0xc0 : 0xc1], sizes: [8, 16, 32, 64], modrm: true },
  // memReg32: a 32-bit register destination is where QEMU 5 is wrong (x64-cases.mjs, `hw`); memory only.
  { s: 6, n: 'CMPXCHG', enc: (z) => [0x0f, z === 8 ? 0xb0 : 0xb1], sizes: [8, 16, 32, 64], modrm: true, memReg32: true },
  // ---- stage 7 ----
  { s: 7, n: 'STRING', string: true },
];

function SHLD_UNDEF(sz, c) {
  c &= sz === 64 ? 63 : 31;
  if (c === 0) return 0;
  return 0x10 | (c > 1 ? 0x800 : 0);
}

/**
 * A memory operand aimed at SCRATCH+target. Returns { bytes, set: {reg: hex}, fix } where `fix`
 * (RIP-relative) asks the caller to patch the disp32 once the instruction's length is known.
 */
export function memOperand(r, regField, rexBits, a32, avoid, target, noRip) {
  const R = (regField & 8) ? 4 : 0;
  const t = SCRATCH + target;
  const set = {};
  const disp8 = (d) => [d & 0xff];
  const form = noRip ? 1 + r() % 7 : r() % 8;
  const pickReg = () => { for (;;) { const n = r() % 16; if (!avoid.includes(n)) return n; } };
  const garbage = () => (a32 ? r() : 0);
  const put = (n, v) => { set[NAMES[n]] = a32 ? pairHex(garbage(), ((v % TWO32) + TWO32) % TWO32) : hex64(v); };
  if (form === 0) {                                              // RIP-relative
    return { bytes: [((regField & 7) << 3) | 5, 0, 0, 0, 0], set, fix: { at: 1, target: t }, rex: R };
  }
  if (form === 1) {                                              // no base: [index*s + disp32]
    const sc = r() % 4, s = 1 << sc;
    let idx; do idx = pickReg(); while (idx === 4);                // 4 means "no index"; R12 (REX.X) is one
    let disp, iv;
    if (a32 && r() % 2) { idx = -1; disp = t; }                  // [disp32] alone: only reachable zero-extended
    else if (a32) { iv = r() % 0x40; disp = t - iv * s; }
    else { iv = TWO32 / s; disp = t - TWO32; }                   // sign-extended disp, index carries it up
    const X = idx >= 8 ? 2 : 0;
    const sib = (sc << 6) | ((idx < 0 ? 4 : idx & 7) << 3) | 5;
    if (idx >= 0) put(idx, iv);
    return { bytes: [((regField & 7) << 3) | 4, sib, disp & 0xff, (disp >>> 8) & 0xff, (disp >>> 16) & 0xff, (disp >>> 24) & 0xff], set, rex: R | X };
  }
  // base [+ index*s] + disp
  const base = pickReg();
  const useSib = (base & 7) === 4 || r() % 2 === 0;
  let idx = -1, sc = 0, iv = 0;
  if (useSib && r() % 4 !== 0) {
    for (;;) { idx = pickReg(); if (idx !== base && idx !== 4) break; }
    sc = r() % 4;
    iv = [0, 1, 3, 7, -1, -5, 0x10, -0x40, 0x100000000 / (1 << sc), -0x7fffffff][r() % 10];
  }
  const s = 1 << sc;
  let mod, disp;
  const k = r() % 3;
  if (k === 0 && (base & 7) !== 5) { mod = 0; disp = 0; }
  else if (k <= 1) { mod = 1; disp = (r() % 256) - 128; }
  else { mod = 2; disp = (r() % 2 ? -1 : 1) * (r() % 0x100000); }
  put(base, t - iv * s - disp);
  if (idx >= 0) put(idx, iv);
  const B = base >= 8 ? 1 : 0, X = idx >= 8 ? 2 : 0;
  const bytes = [];
  if (useSib) {
    bytes.push((mod << 6) | ((regField & 7) << 3) | 4, (sc << 6) | ((idx < 0 ? 4 : idx & 7) << 3) | (base & 7));
  } else bytes.push((mod << 6) | ((regField & 7) << 3) | (base & 7));
  if (mod === 1) bytes.push(...disp8(disp));
  if (mod === 2) bytes.push(disp & 0xff, (disp >>> 8) & 0xff, (disp >>> 16) & 0xff, (disp >>> 24) & 0xff);
  return { bytes, set, rex: R | X | B, addrRegs: [base, idx] };
}

export function generateCases(seed = GEN_SEED, count = GEN_COUNT) {
  const r = rng(seed);
  const out = [];
  for (let i = 0; i < count; i++) {
    const t = TEMPLATES[r() % TEMPLATES.length];
    const c = build(r, t);
    c.n = `gen#${i} ${c.n}`;
    out.push(c);
  }
  return out;
}

function randRegs(r) {
  const regs = {};
  for (const n of NAMES) regs[n] = val(r);
  regs.rsp = hex64(RSP0);
  return regs;
}
const le = (v, n) => { const b = []; for (let k = 0; k < n; k++) b.push(k < 4 ? (v >>> (8 * k)) & 0xff : 0); return b; };

function build(r, t) {
  const regs = randRegs(r);
  const flags = r() & 0x8d5;
  if (t.stack) return stackCase(r, regs, flags);
  if (t.jcc) return jccCase(r, regs);
  if (t.string) return stringCase(r, regs, flags);
  if (t.conv) {
    const sz = t.sizes[r() % 3], op = r() & 1 ? 0x98 : 0x99;
    return { s: 6, n: `${op === 0x98 ? 'CBW' : 'CWD'} o${sz}`, code: [...(sz === 16 ? [0x66] : sz === 64 ? [0x48] : []), op], regs, flags };
  }
  const sz = t.sizes[r() % t.sizes.length];
  const cc = t.cc ? r() % 16 : undefined;
  const code = [];
  if (sz === 16) code.push(0x66);
  let rexBits = sz === 64 ? 8 : 0;
  const forceRex = r() % 3 === 0;                              // an empty REX: AH..BH become SPL..DIL
  if (t.regOp) {                                                 // register in the opcode: B0+r, B8+r, 90+r, 0F C8+r
    let n = r() % 16; if (t.noRm0 && n === 0) n = 1;
    if (n >= 8) rexBits |= 1;
    if (forceRex || rexBits) code.push(0x40 | rexBits);
    if (t.bswap) code.push(0x0f, 0xc8 | (n & 7)); else code.push(t.regOp(sz) | (n & 7));
    if (t.imm) { const w = t.imm(sz); for (let k = 0; k < w; k++) code.push(r() & 0xff); }
    return { s: t.s, n: `${t.n} o${sz} ${NAMES[n]}`, code, regs, flags };
  }
  if (!t.modrm) {                                                // accumulator forms: 04/05 ... 3C/3D
    if (rexBits || forceRex) code.push(0x40 | rexBits);
    code.push(...t.enc(sz, r, { cc }));
    const w = t.imm(sz); let imm = 0;
    for (let k = 0; k < w; k++) { const b = r() & 0xff; code.push(b); imm |= b << (8 * k); }
    const undef = t.undef ? t.undef(sz, regs, imm, 0) : 0;
    return { s: t.s, n: `${t.n} o${sz}`, code, regs, flags, ...(undef ? { undef } : {}) };
  }
  const regField = t.regField ? t.regField[r() % t.regField.length] : r() % 16;
  if (regField >= 8) rexBits |= 4;
  const wantMem = t.mem === 'only' || (t.memReg32 && sz === 32) ? true : t.mem === 'never' ? false : r() % 2 === 0;
  const a32 = wantMem && r() % 5 === 0;
  if (a32) code.unshift(0x67);
  let modrmBytes, fix = null;
  if (!wantMem) {
    const rm = r() % 16;
    if (rm >= 8) rexBits |= 1;
    modrmBytes = [0xc0 | ((regField & 7) << 3) | (rm & 7)];
  } else {
    const avoid = t.noRsp ? [4] : [];
    if (t.count === 'cl' || t.count === 'cl-d') avoid.push(1);   // keep RCX free for the count
    if (t.divide || t.n === 'MUL/IMUL') avoid.push(0, 2);
    if (t.n === 'CMPXCHG') avoid.push(0);
    if (t.bitIndex) avoid.push(regField);                         // the bit index is set below
    const target = (r() % ((SCRATCH_LEN - 32) >> 3)) << 3 | (r() % 8 === 0 ? r() % 8 : 0);
    const m = memOperand(r, regField, rexBits, a32, avoid, t.bitIndex ? 0x100 + (target & 0x3f) : target, t.noRip);
    modrmBytes = m.bytes; fix = m.fix;
    rexBits |= m.rex & 7;
    Object.assign(regs, m.set);
  }
  if (rexBits || forceRex || (sz === 8 && regField >= 4 && r() % 2)) code.push(0x40 | rexBits);
  code.push(...t.enc(sz, r, { cc }));
  const opAt = code.length;
  code.push(...modrmBytes);
  let imm = 0;
  if (t.imm) {
    const w = t.imm(sz);
    imm = r();
    if (t.count === 'imm') imm = r() % (sz === 64 ? 72 : 40);
    if (t.count === 'imm-d') imm = sz === 16 ? r() % 16 : r() % (sz === 64 ? 70 : 36);
    code.push(...le(imm, w));
    if (w === 1) imm &= 0xff;
  }
  if (t.count === 'cl') regs.rcx = pairHex(r(), r() % (sz === 64 ? 80 : 40));
  if (t.count === 'cl-d') regs.rcx = pairHex(r(), sz === 16 ? r() % 16 : r() % 70);
  if (t.divide) divideRegs(r, regs, sz, wantMem);
  if (t.bitIndex && wantMem) regs[NAMES[regField]] = hex64((r() % 0x200) - 0x100);
  if (t.nonZeroSrc && r() % 8 === 0) { /* leave as is: zero sources happen through INTERESTING */ }
  if (fix) {                                                     // patch the RIP-relative disp32
    const next = CODE + code.length;
    let d = a32 ? fix.target - (next % TWO32) : fix.target - next;
    d |= 0;
    const at = opAt + fix.at;
    code[at] = d & 0xff; code[at + 1] = (d >>> 8) & 0xff; code[at + 2] = (d >>> 16) & 0xff; code[at + 3] = (d >>> 24) & 0xff;
  }
  const sub = regField & 7;
  const undef = t.undef ? t.undef(sz, regs, imm, sub) : 0;
  return {
    s: t.s, n: `${t.n}${cc !== undefined ? ' cc' + cc : ''} o${sz}${a32 ? ' a32' : ''}${fix ? ' rip' : ''} ${wantMem ? 'mem' : 'reg'} /${regField}`,
    code, regs, flags, ...(undef ? { undef } : {}),
  };
}

/** DIV/IDIV: make most divisions succeed (a high half below the divisor), some fault. */
function divideRegs(r, regs, sz, wantMem) {
  if (r() % 6 === 0) return;                                     // leave random: often #DE, checked as such
  regs.rdx = pairHex(r() % 3 === 0 ? 0xffffffff : 0, r() % 3 === 0 ? 0xffffffff : r() % 0x100);
  if (!wantMem) for (const n of NAMES) if (n !== 'rax' && n !== 'rdx' && n !== 'rsp' && r() % 2) regs[n] = pairHex(r() | 0x80000000, r());
}

function stackCase(r, regs, flags) {
  const a = r() % 16, b = r() % 16;
  const code = [];
  const o16 = r() % 4 === 0;
  if (o16) code.push(0x66);
  if (a >= 8) code.push(0x41);
  code.push(0x50 | (a & 7));
  if (o16) code.push(0x66);
  if (b >= 8) code.push(0x41);
  code.push(0x58 | (b & 7));
  return { s: 1, n: `PUSH ${NAMES[a]} / POP ${NAMES[b]}${o16 ? ' o16' : ''}`, code, regs, flags };
}

function jccCase(r, regs) {
  const cc = r() % 16, flags = r() & 0x8d5, long = r() & 1;
  const code = long ? [0x0f, 0x80 | cc, 5, 0, 0, 0] : [0x70 | cc, 5];
  code.push(0xb8, 1, 0, 0, 0);
  return { s: 5, n: `J${cc.toString(16)} ${long ? 'rel32' : 'rel8'} flags=${flags.toString(16)}`, code, regs, flags };
}

function stringCase(r, regs, flags) {
  const kinds = [[0xa4, 'MOVS'], [0xa6, 'CMPS'], [0xaa, 'STOS'], [0xac, 'LODS'], [0xae, 'SCAS']];
  const [op, name] = kinds[r() % kinds.length];
  const sz = [8, 16, 32, 64][r() % 4];
  const rep = r() % 3;                                           // 0 none, 1 F3, 2 F2
  const df = r() % 3 === 0;
  const a32 = r() % 5 === 0;
  const code = [];
  if (df) code.push(0xfd);
  if (a32) code.push(0x67);
  if (rep) code.push(rep === 1 ? 0xf3 : 0xf2);
  if (sz === 16) code.push(0x66);
  if (sz === 64) code.push(0x48);
  code.push(op | (sz === 8 ? 0 : 1));
  if (df) code.push(0xfc);
  const cnt = r() % 9;
  const off = (o) => (a32 ? pairHex(r(), SCRATCH + o) : hex64(SCRATCH + o));
  regs.rsi = off(0x80 + (r() % 0x40));
  regs.rdi = off(0x100 + (r() % 0x40));
  if (name === 'CMPS' && r() % 2) regs.rdi = regs.rsi;           // equal runs, to exercise REPE
  regs.rcx = a32 ? pairHex(r(), cnt) : hex64(cnt);
  if (name === 'SCAS' && r() % 2) regs.rax = '0x00000000000000' + ((((0x80 + 3) * 7 + 3) & 0xff).toString(16).padStart(2, '0'));
  return { s: 7, n: `${rep ? (rep === 1 ? 'REP ' : 'REPNE ') : ''}${name}${sz}${a32 ? ' a32' : ''}${df ? ' DF' : ''}`, code, regs, flags };
}
