// x64-gen-sse4.mjs — GENERATED SSE3, SSSE3 and SSE4.1 cases for the x86-64 CPU (stage 13), checked
// against Unicorn and Rosetta like x64-gen-sse.mjs's, whose lane pools (NaNs, ±0, ±inf, denormals,
// the integer limits, bytes with the top bit set) and ModRM/SIB/RIP-relative builder they reuse;
// plus hand cases for the edges: PSHUFB's top bit, PALIGNR's shifts past 16 and 32, ROUND* in every
// mode and under MXCSR.RC, the DPPS/DPPD masks, BLENDV's implicit XMM0, PTEST's flags, the inserts and
// extracts to and from memory.
//
// Where Unicorn (QEMU 5) is known wrong, a case carries `ucWrong` (UC_SSE4_RULES) and Rosetta alone is
// its oracle; a rule no case needs any more fails the gate, as UC_X87_RULES do.
//
// Seeded: X64_SSE4_SEED / X64_SSE4_COUNT change the set (and need a re-capture of both oracles).

import { LAYOUT } from './x64-cases.mjs';
import { rng, NAMES, pairHex, val, hex64, memOperand } from './x64-gen.mjs';
import { GPR_POOL, h8, dw4, memHex, lanes } from './x64-gen-sse.mjs';
import { SSE } from '../src/cpu64/decode.js';

const SEED = Number(process.env.X64_SSE4_SEED || 0x55e4c0de) >>> 0;
const COUNT = Number(process.env.X64_SSE4_COUNT || 2500);
const { SCRATCH, SCRATCH_LEN, CODE, RSP0 } = LAYOUT;

export const UC_SSE4_RULES = {
  dpps: { why: 'DPPS: QEMU 5.0 adds the products one after the other ((p0 + p1) + p2) + p3, from the first selected one (silicon: (p0 + p1) + (p2 + p3), unselected products +0)',
    when: (c) => c.name === 'DPPS' },
  mmRex: { why: "SSSE3's MMX forms with REX.R: QEMU 5.0 extends the MM register number (in 64-bit mode REX does not)",
    when: (c) => c.mmForm && (c.rex & 4) !== 0 },
  phInPlace: { why: 'PHADD*/PHSUB* with the source the destination: QEMU 5.0 writes the low half before it reads the source',
    when: (c) => /^PH(ADD|SUB)/.test(c.name) && c.same },
};

// [name, prefix, map (0 the 0F table, 0x38, 0x3a), opcode, form, lane kind, extra]
// forms: xx = xmm, xmm/m; mm = mm, mm/m64 (SSSE3's MMX forms); gx = r/m <- xmm (extracts); xg = xmm <- r/m (inserts).
// kinds: int, f32, f64; f32n / f64n the same with at most one NaN among the operands (two NaNs in one
// operation: silicon keeps the first, QEMU 5 its own pick -- the hand cases have them, with `hw`).
// extra: imm (an imm8), mem / reg (only that form), w (REX.W chosen at random), immGen (how imm8 is drawn).
const SSSE3 = [[0x00, 'PSHUFB'], [0x01, 'PHADDW'], [0x02, 'PHADDD'], [0x03, 'PHADDSW'], [0x04, 'PMADDUBSW'], [0x05, 'PHSUBW'],
  [0x06, 'PHSUBD'], [0x07, 'PHSUBSW'], [0x08, 'PSIGNB'], [0x09, 'PSIGNW'], [0x0a, 'PSIGND'], [0x0b, 'PMULHRSW'],
  [0x1c, 'PABSB'], [0x1d, 'PABSW'], [0x1e, 'PABSD']];
const ALIGN_IMM = (r) => (r() % 3 === 0 ? r() & 0xff : r() % 40);
const T = [
  // SSE3
  ['ADDSUBPS', 0xf2, 0, 0xd0, 'xx', 'f32n'], ['ADDSUBPD', 0x66, 0, 0xd0, 'xx', 'f64n'],
  ['HADDPS', 0xf2, 0, 0x7c, 'xx', 'f32n'], ['HADDPD', 0x66, 0, 0x7c, 'xx', 'f64n'],
  ['HSUBPS', 0xf2, 0, 0x7d, 'xx', 'f32n'], ['HSUBPD', 0x66, 0, 0x7d, 'xx', 'f64n'],
  ['MOVSLDUP', 0xf3, 0, 0x12, 'xx', 'int'], ['MOVSHDUP', 0xf3, 0, 0x16, 'xx', 'int'], ['MOVDDUP', 0xf2, 0, 0x12, 'xx', 'int'],
  ['LDDQU', 0xf2, 0, 0xf0, 'xx', 'int', { mem: true }],
  // SSSE3, both forms
  ...SSSE3.flatMap(([op, n]) => [[n, 0x66, 0x38, op, 'xx', 'int'], [n + ' mm', 0, 0x38, op, 'mm', 'int']]),
  ['PALIGNR', 0x66, 0x3a, 0x0f, 'xx', 'int', { imm: true, immGen: ALIGN_IMM }], ['PALIGNR mm', 0, 0x3a, 0x0f, 'mm', 'int', { imm: true, immGen: ALIGN_IMM }],
  // SSE4.1, 0F 38
  ['PBLENDVB', 0x66, 0x38, 0x10, 'xx', 'int'], ['BLENDVPS', 0x66, 0x38, 0x14, 'xx', 'f32'], ['BLENDVPD', 0x66, 0x38, 0x15, 'xx', 'f64'],
  ['PTEST', 0x66, 0x38, 0x17, 'xx', 'int'],
  ...['BW', 'BD', 'BQ', 'WD', 'WQ', 'DQ'].flatMap((s, i) => [['PMOVSX' + s, 0x66, 0x38, 0x20 + i, 'xx', 'int'], ['PMOVZX' + s, 0x66, 0x38, 0x30 + i, 'xx', 'int']]),
  ['PMULDQ', 0x66, 0x38, 0x28, 'xx', 'int'], ['PCMPEQQ', 0x66, 0x38, 0x29, 'xx', 'int'], ['MOVNTDQA', 0x66, 0x38, 0x2a, 'xx', 'int', { mem: true }],
  ['PACKUSDW', 0x66, 0x38, 0x2b, 'xx', 'int'],
  ...[[0x38, 'PMINSB'], [0x39, 'PMINSD'], [0x3a, 'PMINUW'], [0x3b, 'PMINUD'], [0x3c, 'PMAXSB'], [0x3d, 'PMAXSD'], [0x3e, 'PMAXUW'], [0x3f, 'PMAXUD'],
    [0x40, 'PMULLD'], [0x41, 'PHMINPOSUW']].map(([op, n]) => [n, 0x66, 0x38, op, 'xx', 'int']),
  // SSE4.1, 0F 3A
  ['ROUNDPS', 0x66, 0x3a, 0x08, 'xx', 'f32', { imm: true, immGen: (r) => r() & 0xf }], ['ROUNDPD', 0x66, 0x3a, 0x09, 'xx', 'f64', { imm: true, immGen: (r) => r() & 0xf }],
  ['ROUNDSS', 0x66, 0x3a, 0x0a, 'xx', 'f32', { imm: true, immGen: (r) => r() & 0xf }], ['ROUNDSD', 0x66, 0x3a, 0x0b, 'xx', 'f64', { imm: true, immGen: (r) => r() & 0xf }],
  ['BLENDPS', 0x66, 0x3a, 0x0c, 'xx', 'f32', { imm: true }], ['BLENDPD', 0x66, 0x3a, 0x0d, 'xx', 'f64', { imm: true }], ['PBLENDW', 0x66, 0x3a, 0x0e, 'xx', 'int', { imm: true }],
  ['PEXTRB', 0x66, 0x3a, 0x14, 'gx', 'int', { imm: true, mw: 1, w: true }], ['PEXTRW m', 0x66, 0x3a, 0x15, 'gx', 'int', { imm: true, mw: 2, w: true }],
  ['PEXTRD/Q', 0x66, 0x3a, 0x16, 'gx', 'int', { imm: true, mw: 4, w: true }], ['EXTRACTPS', 0x66, 0x3a, 0x17, 'gx', 'f32', { imm: true, mw: 4, w: true }],
  ['PINSRB', 0x66, 0x3a, 0x20, 'xg', 'gpr', { imm: true, mw: 1, w: true }], ['INSERTPS', 0x66, 0x3a, 0x21, 'xx', 'f32', { imm: true }],
  ['PINSRD/Q', 0x66, 0x3a, 0x22, 'xg', 'gpr', { imm: true, mw: 4, w: true }],
  ['DPPS', 0x66, 0x3a, 0x40, 'xx', 'f32n', { imm: true }], ['DPPD', 0x66, 0x3a, 0x41, 'xx', 'f64n', { imm: true }],
  ['MPSADBW', 0x66, 0x3a, 0x42, 'xx', 'int', { imm: true }],
];

const PFX = { 0: 0, 0x66: 1, 0xf3: 2, 0xf2: 3 };
const MAPID = { 0: 0, 0x38: 0x1000, 0x3a: 0x2000 };
const isNaN32 = (v) => (v & 0x7fffffff) > 0x7f800000;
const isNaN64 = (lo, hi) => (hi & 0x7fffffff) > 0x7ff00000 || ((hi & 0x7fffffff) === 0x7ff00000 && lo !== 0);
/** Lanes of a kind, NaNs turned into ordinary numbers for the 'n' kinds (one is put back by the caller). */
function lanesOf(r, kind) {
  const base = kind.replace(/n$/, '');
  const d = lanes(r, base === 'gpr' ? 'int' : base);
  if (kind === 'f32n') for (let i = 0; i < 4; i++) if (isNaN32(d[i])) d[i] = 0x3fc00000 ^ (d[i] & 0x80000000);
  if (kind === 'f64n') for (let i = 0; i < 2; i++) if (isNaN64(d[2 * i], d[2 * i + 1])) { d[2 * i] = 0; d[2 * i + 1] = 0x40080000; }
  return d;
}

export function generateSse4Cases(seed = SEED, count = COUNT) {
  const r = rng(seed);
  const out = HAND.map((c) => ({ s: 13, ...c, n: 'sse4 ' + c.n }));
  for (let i = 0; i < count; i++) {
    const t = T[r() % T.length], c = build(r, t);
    c.n = `sse4#${i} ${c.n}`;
    const uc = Object.keys(UC_SSE4_RULES).find((k) => UC_SSE4_RULES[k].when({ name: t[0], ...c.ctx }));
    if (uc) c.ucWrong = uc;
    delete c.ctx;
    out.push(c);
  }
  return out;
}

function build(r, [name, pfx, map, opc, form, kind, x = {}]) {
  const regs = {};
  for (const n of NAMES) regs[n] = r() % 3 === 0 ? pairHex(...GPR_POOL[r() % GPR_POOL.length]) : val(r);
  regs.rsp = hex64(RSP0);
  const xkind = kind === 'gpr' ? 'int' : kind;
  const xmm = {}, mm = {}, D = [];
  for (let i = 0; i < 16; i++) { D[i] = lanesOf(r, xkind); xmm[i] = dw4(D[i]); }
  if (form === 'mm') for (let i = 0; i < 8; i++) { const d = lanesOf(r, 'int'); mm[i] = '0x' + h8(d[1]) + h8(d[0]); }
  const flags = r() & 0x8d5;
  const mmForm = form === 'mm';
  const W = x.w && r() % 2 ? 8 : 0;
  let rex = W | (r() % 4 === 0 ? 0x40 : 0);
  const regField = mmForm ? r() % 8 : r() % 16;
  if (regField >= 8 || (mmForm && r() % 3 === 0)) rex |= 4;            // REX.R on an MM: ignored
  const wantMem = x.reg ? false : x.mem ? true : r() % 2 === 0;
  const t = SSE.get(MAPID[map] | (PFX[pfx] << 8) | opc);
  if (!t) throw new Error(`x64-gen-sse4: ${name} is not in decode.js's table`);
  const code = [];
  if (pfx) code.push(pfx);
  let modrm, fix = null, init, rmReg = -1;
  if (!wantMem) {
    rmReg = mmForm ? r() % 8 : r() % 16;
    if (rmReg >= 8 || (mmForm && r() % 3 === 0)) rex |= 1;
    modrm = [0xc0 | ((regField & 7) << 3) | (rmReg & 7)];
  } else {
    const mw = x.mw ? (x.mw === 4 && W ? 8 : x.mw) : t.mw;
    const aligned = t.al ? true : r() % 2 === 0;
    const target = ((r() % ((SCRATCH_LEN - 32) >> 4)) << 4) + (aligned ? 0 : 1 + (r() % 15));
    const m = memOperand(r, regField, rex, false, [], target);
    modrm = m.bytes; fix = m.fix; rex |= m.rex & 7;
    Object.assign(regs, m.set);
    void mw;
    init = [[target, memHex(lanesOf(r, xkind))]];
  }
  // At most one NaN among the operands of an 'n' kind: sometimes in the destination's lane 0.
  // Rosetta flips the sign of a NaN that HSUBPS/HSUBPD subtracts (lanes 1 and 3 of the destination; the SDM's
  // subtraction returns that NaN as it is, as Unicorn does): those cases carry a `rosetta` note.
  let rosetta;
  if (kind === 'f32n' && r() % 3 === 0) {
    const i = r() % 4; D[regField][i] = 0x7fc00000 | (r() & 0x803fffff); xmm[regField] = dw4(D[regField]);
    if (/^HSUB/.test(name) && i & 1) rosetta = 'HSUBPS: flips the sign of a NaN subtrahend';
  }
  if (kind === 'f64n' && r() % 3 === 0) {
    const i = r() % 2; D[regField][2 * i + 1] = 0x7ff80000 | (r() & 0x8007ffff); xmm[regField] = dw4(D[regField]);
    if (/^HSUB/.test(name) && i === 1) rosetta = 'HSUBPD: flips the sign of a NaN subtrahend';
  }
  if (rex) code.push(0x40 | (rex & 0xf));
  code.push(0x0f);
  if (map) code.push(map);
  code.push(opc);
  const opAt = code.length;
  code.push(...modrm);
  let imm;
  if (x.imm) { imm = x.immGen ? x.immGen(r) : r() & 0xff; code.push(imm); }
  if (fix) {
    const d = (fix.target - (CODE + code.length)) | 0, at = opAt + fix.at;
    code[at] = d & 0xff; code[at + 1] = (d >>> 8) & 0xff; code[at + 2] = (d >>> 16) & 0xff; code[at + 3] = (d >>> 24) & 0xff;
  }
  return {
    s: 13, n: `${name}${W ? ' W' : ''}${imm !== undefined ? ' imm=' + imm : ''} ${wantMem ? 'mem' : 'reg'} /${regField}${mmForm ? ' rex=' + rex.toString(16) : ''}`,
    code, regs, xmm, ...(mmForm ? { mm } : {}), flags, ...(init ? { init } : {}), ...(rosetta ? { rosetta } : {}),
    ctx: { mmForm, rex, same: !wantMem && (mmForm ? (regField & 7) === (rmReg & 7) : regField === rmReg) },
  };
}

// ---- hand cases: the edges ----

/** An XMM value from four dwords, most significant (lane 3) first. */
const X = (d3, d2, d1, d0) => [d3, d2, d1, d0].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
const S = (off) => hex64(SCRATCH + off);
const le32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff].map((b) => b.toString(16).padStart(2, '0')).join('');
const BYTES = X(0x0f0e0d0c, 0x0b0a0908, 0x07060504, 0x03020100);
const MIXB = X(0xfedcba98, 0x76543210, 0x89abcdef, 0x01234567);
// Floats: ±0.5 ±1.5 ±2.5, -0, ±inf, a NaN, 2^23 + 0.5's neighbours, a denormal.
const F32A = X(0xbfc00000, 0x3fc00000, 0xbf000000, 0x3f000000), F32B = X(0x40200000, 0xc0200000, 0x80000000, 0x7f800000);
const F32C = X(0xff800000, 0x7fa00001, 0x4b000001, 0x00000001), F32D = X(0xbe800000, 0x3f400000, 0xcafffffe, 0x4affffff);
const F64A = X(0xbff80000, 0, 0x3fe00000, 0), F64B = X(0x80000000, 0, 0x40040000, 0), F64C = X(0x7ff00000, 1, 0x43300000, 1), F64D = X(0xc3300000, 0, 0x000fffff, 0xffffffff);
const ROUNDS = [];
for (const [n, op, vals] of [['ROUNDPS', 0x08, [F32A, F32B, F32C, F32D]], ['ROUNDPD', 0x09, [F64A, F64B, F64C, F64D]], ['ROUNDSS', 0x0a, [F32A, F32C]], ['ROUNDSD', 0x0b, [F64A, F64B, F64C]]])
  for (const v of vals) for (const imm of [0, 1, 2, 3, 8, 11]) ROUNDS.push({ n: `${n} mode ${imm & 3}${imm & 8 ? ' (no PE)' : ''} of ${v}`, code: [0x66, 0x0f, 0x3a, op, 0xc1, imm], xmm: { 0: MIXB, 1: v } });
// imm8 bit 2: MXCSR.RC decides; LDMXCSR [RBX] first (RC in bits 14:13).
const MXCSR_ROUNDS = [];
for (const rc of [0, 1, 2, 3]) for (const [n, op, v] of [['ROUNDPS', 0x08, F32A], ['ROUNDPD', 0x09, F64A], ['ROUNDSS', 0x0a, F32B], ['ROUNDSD', 0x0b, F64B]])
  MXCSR_ROUNDS.push({ n: `${n} imm=4 under MXCSR.RC=${rc}`, code: [0x0f, 0xae, 0x13, 0x66, 0x0f, 0x3a, op, 0xc1, 0x04 | (rc === 0 ? 3 : 0)], regs: { rbx: S(0x40) }, init: [[0x40, le32(0x1f80 | (rc << 13))]], xmm: { 1: v } });

const HAND = [
  { n: 'PSHUFB: a byte with its top bit set gives zero, the rest index the low 4 bits', code: [0x66, 0x0f, 0x38, 0x00, 0xc1], xmm: { 0: MIXB, 1: X(0x8f7f1080, 0x0f0e0d0c, 0xff00f1e2, 0x13243546) } },
  { n: 'PSHUFB xmm0,xmm0 (the selector is the destination)', code: [0x66, 0x0f, 0x38, 0x00, 0xc0], xmm: { 0: X(0x0f0e0d0c, 0x8b0a0908, 0x07060504, 0x03020180) } },
  { n: 'PSHUFB mm: index by the low 3 bits', code: [0x0f, 0x38, 0x00, 0xc1], mm: { 0: '0x0123456789abcdef', 1: '0x80f00e0d0c0b0a09' } },
  ...[0, 1, 8, 15, 16, 17, 24, 31, 32, 33, 200, 255].map((i) => ({ n: `PALIGNR imm=${i}`, code: [0x66, 0x0f, 0x3a, 0x0f, 0xc1, i], xmm: { 0: MIXB, 1: BYTES } })),
  ...[0, 3, 7, 8, 9, 15, 16, 17, 255].map((i) => ({ n: `PALIGNR mm imm=${i}`, code: [0x0f, 0x3a, 0x0f, 0xc1, i], mm: { 0: '0x0123456789abcdef', 1: '0x0706050403020100' } })),
  { n: 'PALIGNR xmm1,xmm1 imm=5 (a rotation)', code: [0x66, 0x0f, 0x3a, 0x0f, 0xc9, 5], xmm: { 1: BYTES } },
  ...ROUNDS, ...MXCSR_ROUNDS,
  ...[0xff, 0xf1, 0x31, 0x1f, 0x00, 0xf0, 0x8f, 0x12].map((m) => ({ n: `DPPS imm=${m.toString(16)}`, code: [0x66, 0x0f, 0x3a, 0x40, 0xc1, m], xmm: { 0: X(0x40800000, 0x40400000, 0x40000000, 0x3f800000), 1: X(0x3f000000, 0xbf800000, 0x40a00000, 0x3fc00000) } })),
  { n: 'DPPS: -0 products, one selected (silicon adds the +0 of the others)', code: [0x66, 0x0f, 0x3a, 0x40, 0xc1, 0x1f], xmm: { 0: X(1, 1, 1, 0x80000000), 1: X(2, 2, 2, 0x3f800000) }, ucWrong: 'dpps' },
  { n: 'DPPS: rounding of (p0+p1)+(p2+p3), 2^24 1 1 -2^24 (1; in order, 0)', code: [0x66, 0x0f, 0x3a, 0x40, 0xc1, 0xf1], xmm: { 0: X(0xcb800000, 0x3f800000, 0x3f800000, 0x4b800000), 1: X(0x3f800000, 0x3f800000, 0x3f800000, 0x3f800000) }, ucWrong: 'dpps' },
  ...[0x33, 0x31, 0x13, 0x10, 0x01, 0x00, 0xff].map((m) => ({ n: `DPPD imm=${m.toString(16)}`, code: [0x66, 0x0f, 0x3a, 0x41, 0xc1, m], xmm: { 0: X(0x40080000, 0, 0x3ff00000, 0), 1: X(0xc0000000, 0, 0x3fe00000, 0) } })),
  { n: 'DPPD inf*0 (indefinite) plus a product', code: [0x66, 0x0f, 0x3a, 0x41, 0xc1, 0x33], xmm: { 0: X(0x7ff00000, 0, 0x3ff00000, 0), 1: X(0, 0, 0x3ff00000, 0) } },
  { n: 'BLENDVPS xmm1,xmm2: XMM0 is the mask', code: [0x66, 0x0f, 0x38, 0x14, 0xca], xmm: { 0: X(0x80000000, 0x7fffffff, 0xffffffff, 0), 1: X(1, 2, 3, 4), 2: X(5, 6, 7, 8) } },
  { n: 'BLENDVPS xmm0,xmm2: the mask is the destination', code: [0x66, 0x0f, 0x38, 0x14, 0xc2], xmm: { 0: X(0x80000000, 0x7fffffff, 0xffffffff, 0), 2: X(5, 6, 7, 8) } },
  { n: 'BLENDVPD xmm3,xmm0: the mask is the source', code: [0x66, 0x0f, 0x38, 0x15, 0xd8], xmm: { 0: X(0x80000000, 0, 0x7fffffff, 0xffffffff), 3: X(1, 2, 3, 4) } },
  { n: 'PBLENDVB: XMM0 byte tops', code: [0x66, 0x0f, 0x38, 0x10, 0xca], xmm: { 0: X(0x80017f81, 0xff00fe01, 0x00800080, 0x7f7f8080), 1: BYTES, 2: MIXB } },
  { n: 'PTEST all zero: ZF and CF, the rest cleared', code: [0x66, 0x0f, 0x38, 0x17, 0xc1], flags: 0x8d4, xmm: { 0: X(0, 0, 0, 0), 1: X(0, 0, 0, 0) } },
  { n: 'PTEST d&s=0, ~d&s!=0: ZF only', code: [0x66, 0x0f, 0x38, 0x17, 0xc1], flags: 0x8d5, xmm: { 0: X(0xf0f0f0f0, 0, 0, 0), 1: X(0x0f0f0f0f, 0, 0, 1) } },
  { n: 'PTEST d&s!=0, ~d&s=0: CF only', code: [0x66, 0x0f, 0x38, 0x17, 0xc1], xmm: { 0: X(0xffffffff, 1, 0, 0x80000000), 1: X(0x0f0f0f0f, 1, 0, 0x80000000) } },
  { n: 'PTEST neither', code: [0x66, 0x0f, 0x38, 0x17, 0xc1], flags: 0x8d5, xmm: { 0: X(0, 0, 0, 3), 1: X(0, 0, 0, 6) } },
  { n: 'PTEST xmm0,[rbx]', code: [0x66, 0x0f, 0x38, 0x17, 0x03], regs: { rbx: S(0x20) }, xmm: { 0: X(0, 0, 0, 0xff) }, init: [[0x20, '00'.repeat(16)]] },
  { n: 'PHMINPOSUW: the first of equal minima', code: [0x66, 0x0f, 0x38, 0x41, 0xc1], xmm: { 0: MIXB, 1: X(0x00050003, 0x00070003, 0xffff0004, 0x80000009) } },
  { n: 'PMULHRSW 0x8000*0x8000 and the rounding', code: [0x66, 0x0f, 0x38, 0x0b, 0xc1], xmm: { 0: X(0x80007fff, 0x80000001, 0x4000c000, 0xffff0003), 1: X(0x80007fff, 0x7fff4000, 0x00010001, 0xffff2aaa) } },
  { n: 'PABSB/W/D of the minimum', code: [0x66, 0x0f, 0x38, 0x1c, 0xc1, 0x66, 0x0f, 0x38, 0x1d, 0xd3, 0x66, 0x0f, 0x38, 0x1e, 0xe5], xmm: { 1: X(0x80ff7f01, 0, 0, 0x80808080), 3: X(0x80008001, 0xffff7fff, 0, 0), 5: X(0x80000000, 0xffffffff, 0x7fffffff, 1) } },
  { n: 'PSIGNB/W/D: negative, zero, positive', code: [0x66, 0x0f, 0x38, 0x08, 0xc1, 0x66, 0x0f, 0x38, 0x09, 0xd3, 0x66, 0x0f, 0x38, 0x0a, 0xe5],
    xmm: { 0: MIXB, 1: X(0x80ff0001, 0x7f00ff00, 0, 0x01800102), 2: MIXB, 3: X(0x8000ffff, 0, 1, 0x7fff8000), 4: X(0x80000000, 5, 6, 7), 5: X(0xffffffff, 0, 1, 0x80000000) } },
  { n: 'PMADDUBSW saturates', code: [0x66, 0x0f, 0x38, 0x04, 0xc1], xmm: { 0: X(0xffffffff, 0xff00ff00, 0x80808080, 0x01020304), 1: X(0x7f7f8080, 0x7f7f7f7f, 0x80808080, 0xfffefdfc) } },
  { n: 'PHADDSW/PHSUBSW saturate', code: [0x66, 0x0f, 0x38, 0x03, 0xc1, 0x66, 0x0f, 0x38, 0x07, 0xd3], xmm: { 0: X(0x7fff0001, 0x80008000, 0x7fff7fff, 0x00010002), 1: X(0x80000001, 0, 0, 0), 2: X(0x7fffffff, 0x80000001, 0, 0), 3: X(0, 0, 0x80007fff, 0x7fff8000) } },
  { n: 'MPSADBW every offset', code: [0x66, 0x0f, 0x3a, 0x42, 0xc1, 0x00, 0x66, 0x0f, 0x3a, 0x42, 0xd3, 0x07, 0x66, 0x0f, 0x3a, 0x42, 0xe5, 0x05], xmm: { 0: MIXB, 1: BYTES, 2: BYTES, 3: MIXB, 4: MIXB, 5: X(0xff00ff00, 0x00ff00ff, 0x80808080, 0x7f7f7f7f) } },
  { n: 'PEXTRB/PEXTRW/PEXTRD/PEXTRQ to memory', code: [0x66, 0x0f, 0x3a, 0x14, 0x03, 0x0d, 0x66, 0x0f, 0x3a, 0x15, 0x43, 0x04, 0x07, 0x66, 0x0f, 0x3a, 0x16, 0x43, 0x08, 0x03, 0x66, 0x48, 0x0f, 0x3a, 0x16, 0x43, 0x10, 0x01],
    regs: { rbx: S(0x30) }, xmm: { 0: MIXB } },
  { n: 'PEXTRB/PEXTRW/EXTRACTPS to registers: zero-extended', code: [0x66, 0x0f, 0x3a, 0x14, 0xc0, 0x0f, 0x66, 0x0f, 0x3a, 0x15, 0xc1, 0x05, 0x66, 0x48, 0x0f, 0x3a, 0x17, 0xc2, 0x03, 0x66, 0x41, 0x0f, 0x3a, 0x16, 0xc3, 0x02],
    regs: { rax: '0xffffffffffffffff', rcx: '0xffffffffffffffff', rdx: '0xffffffffffffffff', r11: '0xffffffffffffffff' }, xmm: { 0: MIXB } },
  { n: 'PINSRB/PINSRD/PINSRQ from memory and registers', code: [0x66, 0x0f, 0x3a, 0x20, 0x03, 0x0f, 0x66, 0x0f, 0x3a, 0x20, 0xc1, 0x00, 0x66, 0x0f, 0x3a, 0x22, 0x4b, 0x04, 0x02, 0x66, 0x48, 0x0f, 0x3a, 0x22, 0xc9, 0x01],
    regs: { rbx: S(0x50), rcx: '0x1122334455667788' }, xmm: { 0: MIXB, 1: BYTES }, init: [[0x50, 'a1b2c3d4e5f60718293a4b5c6d7e8f90']] },
  { n: 'INSERTPS register: source lane, destination lane, zero mask', code: [0x66, 0x0f, 0x3a, 0x21, 0xc1, 0xd9, 0x66, 0x0f, 0x3a, 0x21, 0xd3, 0x30], xmm: { 0: MIXB, 1: X(0x44444444, 0x33333333, 0x22222222, 0x11111111), 2: BYTES, 3: X(0x3f800000, 0x40000000, 0x40400000, 0x40800000) } },
  { n: 'INSERTPS m32: the source-lane bits are ignored', code: [0x66, 0x0f, 0x3a, 0x21, 0x03, 0xe2], regs: { rbx: S(0x60) }, xmm: { 0: MIXB }, init: [[0x60, '0000803f00000040']] },
  { n: 'PMOVSXBQ/PMOVZXWD from memory', code: [0x66, 0x0f, 0x38, 0x22, 0x03, 0x66, 0x0f, 0x38, 0x33, 0x0b], regs: { rbx: S(0x70) }, init: [[0x70, '80ff7f01fffe8000']] },
  { n: 'PMULDQ and PMULLD of the extremes', code: [0x66, 0x0f, 0x38, 0x28, 0xc1, 0x66, 0x0f, 0x38, 0x40, 0xd3], xmm: { 0: X(0, 0x80000000, 0, 0x80000000), 1: X(0, 0x7fffffff, 0, 0x80000000), 2: X(0x80000000, 0x7fffffff, 0xffffffff, 0x10001), 3: X(0xffffffff, 0x7fffffff, 0xffffffff, 0x10001) } },
  { n: 'PACKUSDW saturates signed dwords', code: [0x66, 0x0f, 0x38, 0x2b, 0xc1], xmm: { 0: X(0x80000000, 0xffffffff, 0x10000, 0xffff), 1: X(0x7fffffff, 0x12345, 0, 0x8000) } },
  { n: 'HADDPS/HSUBPD with two NaNs: the first', code: [0xf2, 0x0f, 0x7c, 0xc1, 0x66, 0x0f, 0x7d, 0xd3], xmm: { 0: X(0, 0, 0x7fc0beef, 0x7f800001), 1: X(0, 0, 0, 0), 2: X(0x7ff80000, 0, 0x7ff00000, 1), 3: X(0, 0, 0, 0) },
    hw: { xmm0: X(0, 0, 0, 0x7fc00001), xmm2: X(0, 0, 0x7ff80000, 1) }, hwBy: 'rosetta' },   // QEMU 5 prefers the quiet NaN
  { n: 'ADDSUBPS and ADDSUBPD signs of zero', code: [0xf2, 0x0f, 0xd0, 0xc1, 0x66, 0x0f, 0xd0, 0xd3], xmm: { 0: X(0x80000000, 0x80000000, 0, 0), 1: X(0, 0x80000000, 0, 0), 2: X(0x80000000, 0, 0x80000000, 0), 3: X(0, 0, 0x80000000, 0) } },
  { n: 'MOVDDUP m64, MOVSHDUP, MOVSLDUP', code: [0xf2, 0x0f, 0x12, 0x03, 0xf3, 0x0f, 0x16, 0xca, 0xf3, 0x0f, 0x12, 0xda], regs: { rbx: S(0x80) }, xmm: { 2: MIXB }, init: [[0x80, '0123456789abcdef']] },
  { n: 'PCMPEQQ: equal low dwords, different high ones', code: [0x66, 0x0f, 0x38, 0x29, 0xc1], xmm: { 0: X(5, 7, 1, 7), 1: X(5, 7, 2, 7) } },
  { n: 'PABSD of the minimum and EMMS then PABSB mm: every tag valid again', code: [0x66, 0x0f, 0x38, 0x1e, 0xc1, 0x0f, 0x77, 0x0f, 0x38, 0x1c, 0xc1], xmm: { 1: X(0x80000000, 0xffffffff, 0x7fffffff, 0xfffffffe) }, mm: { 1: '0x80ff7f0102fe8001' },
    hw: { ftw: 0xff }, hwBy: 'sdm' },   // SDM vol. 1, 9.5: an MMX instruction makes every tag valid; QEMU 5's SSSE3 MMX forms do not
  { n: 'PSHUFB with a misaligned m128: #GP on silicon', code: [0x66, 0x0f, 0x38, 0x00, 0x03], regs: { rbx: S(0x44) }, hw: { fault: 13 }, hwBy: 'sdm', rosetta: 'no alignment check on a legacy-SSE m128' },
  { n: 'PMOVZXBW m64 misaligned: no alignment rule', code: [0x66, 0x0f, 0x38, 0x30, 0x03], regs: { rbx: S(0x45) } },
  { n: 'LDDQU unaligned', code: [0xf2, 0x0f, 0xf0, 0x43, 0x03], regs: { rbx: S(0x90) } },
  { n: 'MOVNTDQA aligned', code: [0x66, 0x0f, 0x38, 0x2a, 0x43, 0x10], regs: { rbx: S(0x90) } },
];
