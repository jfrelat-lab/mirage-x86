// x64-gen-sse.mjs — GENERATED SSE/SSE2 cases for the x86-64 CPU (stages 8-10), checked against
// Unicorn like the integer grid of x64-gen.mjs, whose ModRM/SIB/RIP-relative operand builder this
// reuses. Every XMM register starts with lanes drawn from pools of special values — NaNs (quiet and
// signalling, both signs, with payloads), ±0, ±inf, denormals, the integer conversion limits, the
// halfway points of rounding — and a memory operand gets the same kind of bytes written at its
// target (`init`), so both operand paths see them.
//
// Seeded: X64_SSE_SEED / X64_SSE_COUNT change the set (and need a re-capture).

import { LAYOUT } from './x64-cases.mjs';
import { rng, NAMES, pairHex, val, hex64, memOperand } from './x64-gen.mjs';

const SSE_SEED = Number(process.env.X64_SSE_SEED || 0x55e2c0de) >>> 0;
const SSE_COUNT = Number(process.env.X64_SSE_COUNT || 3000);
const { SCRATCH_LEN, CODE, RSP0 } = LAYOUT;

const F32_POOL = [0, 0x80000000, 0x3f800000, 0xbf800000, 0x7f800000, 0xff800000, 0x7fc00000, 0xffc00000,
  0x7fa00000, 0xffa12345, 0x7f800001, 0x7fc0beef, 0x00000001, 0x807fffff, 0x007fffff, 0x00800000,
  0x7f7fffff, 0xff7fffff, 0x4b000000, 0x4f000000, 0xcf000000, 0xcf000001, 0x5f000000, 0xdf000000,
  0x3f000000, 0x3fc00000, 0x40200000, 0xc0200000, 0x4effffff, 0x34000000, 0x0c000000, 0x3f800001];
const F64_POOL = [[0, 0], [0x80000000, 0], [0x3ff00000, 0], [0xbff00000, 0], [0x7ff00000, 0], [0xfff00000, 0],
  [0x7ff80000, 0], [0xfff80000, 0], [0x7ff40000, 0], [0xfff00000, 1], [0x7ff8dead, 0xbeef], [0, 1],
  [0x800fffff, 0xffffffff], [0x00100000, 0], [0x7fefffff, 0xffffffff], [0xffefffff, 0xffffffff],
  [0x43300000, 0], [0x41e00000, 0], [0xc1e00000, 0], [0xc1e00000, 0x00200000], [0x41dfffff, 0xffe00000],
  [0x43e00000, 0], [0xc3e00000, 0], [0x43dfffff, 0xffffffff], [0x3fe00000, 0], [0x3ff80000, 0],
  [0x40040000, 0], [0xc0040000, 0], [0x36a00000, 0], [0x47efffff, 0xe0000000], [0x47efffff, 0xf0000000],
  [0x380fffff, 0xffffffff], [0x36980000, 0], [0x3ff00000, 1]];
const BYTE_POOL = [0x00, 0xff, 0x80, 0x7f, 0x01, 0xfe, 0x41, 0x61, 0x0a, 0x2f];
// [hi, lo]: the corners of int<->float conversion (2^53 + 1, values that need round-to-odd to land
// in float32 correctly, INT64 limits).
export const GPR_POOL = [[0, 0], [0, 1], [0xffffffff, 0xffffffff], [0x7fffffff, 0xffffffff], [0x80000000, 0],
  [0, 0x7fffffff], [0, 0x80000000], [0xffffffff, 0x80000000], [0x00200000, 1], [0x00200000, 3],
  [0x01000000, 0x00000001], [0x7fffffff, 0xfffffe00], [0x7fffffff, 0xfffffdff], [0x00ffffff, 0xffffffff],
  [0x10000000, 0x00000201], [0xffe00000, 0xffffffff], [0, 0x01000001], [0, 0xffffff7f], [0x00800000, 0x80000001]];

export const h8 = (n) => (n >>> 0).toString(16).padStart(8, '0');
/** Four dwords (lane 0 first) as the 32 hex digits of an XMM, most significant first. */
export const dw4 = (d) => h8(d[3]) + h8(d[2]) + h8(d[1]) + h8(d[0]);
/** The same dwords as bytes in memory order. */
export const memHex = (d) => d.map((v) => { const s = h8(v); return s.slice(6, 8) + s.slice(4, 6) + s.slice(2, 4) + s.slice(0, 2); }).join('');

export function lanes(r, kind) {
  const d = [0, 0, 0, 0];
  if (kind === 'f32') for (let i = 0; i < 4; i++) d[i] = r() % 5 === 0 ? r() : F32_POOL[r() % F32_POOL.length];
  else if (kind === 'f64') for (let i = 0; i < 2; i++) {
    const [hi, lo] = r() % 5 === 0 ? [r(), r()] : F64_POOL[r() % F64_POOL.length];
    d[2 * i] = lo; d[2 * i + 1] = hi;
  } else if (kind === 'gpr') { const [hi, lo] = GPR_POOL[r() % GPR_POOL.length]; d[0] = lo; d[1] = hi; d[2] = r(); d[3] = r(); }
  else for (let i = 0; i < 4; i++) {
    if (r() % 3 === 0) d[i] = r();
    else { let v = 0; for (let k = 0; k < 4; k++) v |= BYTE_POOL[r() % BYTE_POOL.length] << (8 * k); d[i] = v; }
  }
  return d;
}

const COUNT_OPS = [0xd1, 0xd2, 0xd3, 0xe1, 0xe2, 0xf1, 0xf2, 0xf3];
// [stage, name, prefix (0 none, 0x66, 0xf3, 0xf2), opcode, form, lane kind, extra]
// forms: xx = xmm, xmm/m; st = xmm/m <- xmm (store); gx = gpr <- xmm/m; xg = xmm <- gpr/m;
// gst = gpr/m <- xmm; sh = 66 0F 71-73 /digit on an xmm with imm8.
// extra: imm, pred (CMPxx imm), digits, mem / reg (only that form), unaligned (no alignment rule).
const SSE_T = [
  // ---- stage 8: what the string and memory functions of libc use ----
  [8, 'MOVDQA', 0x66, 0x6f, 'xx', 'int'], [8, 'MOVDQU', 0xf3, 0x6f, 'xx', 'int', { unaligned: true }],
  [8, 'MOVUPS', 0, 0x10, 'xx', 'int', { unaligned: true }], [8, 'MOVAPS', 0, 0x28, 'xx', 'int'], [8, 'MOVAPD', 0x66, 0x28, 'xx', 'f64'],
  [8, 'MOVUPD', 0x66, 0x10, 'xx', 'f64', { unaligned: true }],
  [8, 'MOVDQA st', 0x66, 0x7f, 'st', 'int'], [8, 'MOVDQU st', 0xf3, 0x7f, 'st', 'int', { unaligned: true }],
  [8, 'MOVUPS st', 0, 0x11, 'st', 'int', { unaligned: true }], [8, 'MOVAPS st', 0, 0x29, 'st', 'int'],
  [8, 'MOVNTDQ', 0x66, 0xe7, 'st', 'int', { mem: true }], [8, 'MOVNTPS', 0, 0x2b, 'st', 'int', { mem: true }],
  [8, 'PCMPEQB', 0x66, 0x74, 'xx', 'int'], [8, 'PCMPEQW', 0x66, 0x75, 'xx', 'int'], [8, 'PCMPEQD', 0x66, 0x76, 'xx', 'int'],
  [8, 'PMOVMSKB', 0x66, 0xd7, 'gx', 'int', { reg: true }], [8, 'PMINUB', 0x66, 0xda, 'xx', 'int'], [8, 'PMAXUB', 0x66, 0xde, 'xx', 'int'],
  [8, 'PXOR', 0x66, 0xef, 'xx', 'int'], [8, 'POR', 0x66, 0xeb, 'xx', 'int'], [8, 'PAND', 0x66, 0xdb, 'xx', 'int'], [8, 'PANDN', 0x66, 0xdf, 'xx', 'int'],
  [8, 'PSUBB', 0x66, 0xf8, 'xx', 'int'], [8, 'PADDB', 0x66, 0xfc, 'xx', 'int'],
  [8, 'PUNPCKLBW', 0x66, 0x60, 'xx', 'int'], [8, 'PUNPCKLWD', 0x66, 0x61, 'xx', 'int'], [8, 'PUNPCKLDQ', 0x66, 0x62, 'xx', 'int'], [8, 'PUNPCKLQDQ', 0x66, 0x6c, 'xx', 'int'],
  [8, 'PUNPCKHBW', 0x66, 0x68, 'xx', 'int'], [8, 'PUNPCKHWD', 0x66, 0x69, 'xx', 'int'], [8, 'PUNPCKHDQ', 0x66, 0x6a, 'xx', 'int'], [8, 'PUNPCKHQDQ', 0x66, 0x6d, 'xx', 'int'],
  [8, 'PSHUFD', 0x66, 0x70, 'xx', 'int', { imm: true }],
  [8, 'PSRLDQ/PSLLDQ', 0x66, 0x73, 'sh', 'int', { digits: [3, 7] }],
  [8, 'MOVD/MOVQ x,r', 0x66, 0x6e, 'xg', 'gpr'], [8, 'MOVD/MOVQ r,x', 0x66, 0x7e, 'gst', 'int'],
  [8, 'MOVQ x,x/m64', 0xf3, 0x7e, 'xx', 'int'], [8, 'MOVQ x/m64,x', 0x66, 0xd6, 'st', 'int'],
  [8, 'MOVLPS/MOVHLPS', 0, 0x12, 'xx', 'int'], [8, 'MOVHPS/MOVLHPS', 0, 0x16, 'xx', 'int'], [8, 'MOVLPD', 0x66, 0x12, 'xx', 'int', { mem: true }],
  [8, 'MOVHPD', 0x66, 0x16, 'xx', 'int', { mem: true }], [8, 'MOVLPS st', 0, 0x13, 'st', 'int', { mem: true }], [8, 'MOVHPS st', 0, 0x17, 'st', 'int', { mem: true }],
  [8, 'MOVHPD st', 0x66, 0x17, 'st', 'int', { mem: true }], [8, 'MOVLPD st', 0x66, 0x13, 'st', 'int', { mem: true }],
  // ---- stage 9: the rest of packed integer ----
  ...[[0xfd, 'PADDW'], [0xfe, 'PADDD'], [0xd4, 'PADDQ'], [0xf9, 'PSUBW'], [0xfa, 'PSUBD'], [0xfb, 'PSUBQ'],
    [0xec, 'PADDSB'], [0xed, 'PADDSW'], [0xdc, 'PADDUSB'], [0xdd, 'PADDUSW'], [0xe8, 'PSUBSB'], [0xe9, 'PSUBSW'],
    [0xd8, 'PSUBUSB'], [0xd9, 'PSUBUSW'], [0xd5, 'PMULLW'], [0xe5, 'PMULHW'], [0xe4, 'PMULHUW'], [0xf4, 'PMULUDQ'],
    [0xf5, 'PMADDWD'], [0xe0, 'PAVGB'], [0xe3, 'PAVGW'], [0xf6, 'PSADBW'], [0xea, 'PMINSW'], [0xee, 'PMAXSW'],
    [0x64, 'PCMPGTB'], [0x65, 'PCMPGTW'], [0x66, 'PCMPGTD'], [0x63, 'PACKSSWB'], [0x67, 'PACKUSWB'], [0x6b, 'PACKSSDW'],
    [0xd1, 'PSRLW'], [0xd2, 'PSRLD'], [0xd3, 'PSRLQ'], [0xe1, 'PSRAW'], [0xe2, 'PSRAD'], [0xf1, 'PSLLW'], [0xf2, 'PSLLD'], [0xf3, 'PSLLQ'],
  ].map(([op, n]) => [9, n, 0x66, op, 'xx', 'int', COUNT_OPS.includes(op) ? { count: true } : {}]),
  [9, 'PSRLW/PSRAW/PSLLW imm', 0x66, 0x71, 'sh', 'int', { digits: [2, 4, 6] }], [9, 'PSRLD/PSRAD/PSLLD imm', 0x66, 0x72, 'sh', 'int', { digits: [2, 4, 6] }],
  [9, 'PSRLQ/PSLLQ imm', 0x66, 0x73, 'sh', 'int', { digits: [2, 6] }],
  [9, 'PSHUFHW', 0xf3, 0x70, 'xx', 'int', { imm: true }], [9, 'PSHUFLW', 0xf2, 0x70, 'xx', 'int', { imm: true }],
  [9, 'PINSRW', 0x66, 0xc4, 'xg', 'gpr', { imm: true }], [9, 'PEXTRW', 0x66, 0xc5, 'gx', 'int', { imm: true, reg: true }],
  // ---- stage 10: floats ----
  ...[[0x58, 'ADD'], [0x59, 'MUL'], [0x5c, 'SUB'], [0x5d, 'MIN'], [0x5e, 'DIV'], [0x5f, 'MAX'], [0x51, 'SQRT']].flatMap(([op, n]) => [
    [10, n + 'PS', 0, op, 'xx', 'f32'], [10, n + 'PD', 0x66, op, 'xx', 'f64'], [10, n + 'SS', 0xf3, op, 'xx', 'f32'], [10, n + 'SD', 0xf2, op, 'xx', 'f64']]),
  ...[[0x54, 'AND'], [0x55, 'ANDN'], [0x56, 'OR'], [0x57, 'XOR']].flatMap(([op, n]) => [[10, n + 'PS', 0, op, 'xx', 'f32'], [10, n + 'PD', 0x66, op, 'xx', 'f64']]),
  [10, 'UCOMISS', 0, 0x2e, 'xx', 'f32'], [10, 'COMISS', 0, 0x2f, 'xx', 'f32'],
  [10, 'UCOMISD', 0x66, 0x2e, 'xx', 'f64'], [10, 'COMISD', 0x66, 0x2f, 'xx', 'f64'],
  // pred: imm8 0..7 only. QEMU 5 raises #UD for 8..255 (translate.c: `if (val >= 8) goto
  // unknown_op`); legacy-SSE silicon reads imm8[2:0] and leaves 7:3 reserved (a `hw` hand case).
  [10, 'CMPPS', 0, 0xc2, 'xx', 'f32', { pred: true }], [10, 'CMPPD', 0x66, 0xc2, 'xx', 'f64', { pred: true }],
  [10, 'CMPSS', 0xf3, 0xc2, 'xx', 'f32', { pred: true }], [10, 'CMPSD', 0xf2, 0xc2, 'xx', 'f64', { pred: true }],
  [10, 'SHUFPS', 0, 0xc6, 'xx', 'f32', { imm: true }], [10, 'SHUFPD', 0x66, 0xc6, 'xx', 'f64', { imm: true }],
  [10, 'UNPCKLPS', 0, 0x14, 'xx', 'f32'], [10, 'UNPCKHPS', 0, 0x15, 'xx', 'f32'], [10, 'UNPCKLPD', 0x66, 0x14, 'xx', 'f64'], [10, 'UNPCKHPD', 0x66, 0x15, 'xx', 'f64'],
  [10, 'MOVSS', 0xf3, 0x10, 'xx', 'f32'], [10, 'MOVSD', 0xf2, 0x10, 'xx', 'f64'], [10, 'MOVSS st', 0xf3, 0x11, 'st', 'f32'], [10, 'MOVSD st', 0xf2, 0x11, 'st', 'f64'],
  [10, 'MOVMSKPS', 0, 0x50, 'gx', 'f32', { reg: true }], [10, 'MOVMSKPD', 0x66, 0x50, 'gx', 'f64', { reg: true }],
  [10, 'CVTSI2SS', 0xf3, 0x2a, 'xg', 'gpr'], [10, 'CVTSI2SD', 0xf2, 0x2a, 'xg', 'gpr'],
  [10, 'CVTTSS2SI', 0xf3, 0x2c, 'gx', 'f32'], [10, 'CVTTSD2SI', 0xf2, 0x2c, 'gx', 'f64'],
  [10, 'CVTSS2SI', 0xf3, 0x2d, 'gx', 'f32'], [10, 'CVTSD2SI', 0xf2, 0x2d, 'gx', 'f64'],
  [10, 'CVTSS2SD', 0xf3, 0x5a, 'xx', 'f32'], [10, 'CVTSD2SS', 0xf2, 0x5a, 'xx', 'f64'],
  [10, 'CVTPS2PD', 0, 0x5a, 'xx', 'f32'], [10, 'CVTPD2PS', 0x66, 0x5a, 'xx', 'f64'],
  [10, 'CVTDQ2PS', 0, 0x5b, 'xx', 'int'], [10, 'CVTPS2DQ', 0x66, 0x5b, 'xx', 'f32'], [10, 'CVTTPS2DQ', 0xf3, 0x5b, 'xx', 'f32'],
  [10, 'CVTDQ2PD', 0xf3, 0xe6, 'xx', 'int'], [10, 'CVTTPD2DQ', 0x66, 0xe6, 'xx', 'f64'], [10, 'CVTPD2DQ', 0xf2, 0xe6, 'xx', 'f64'],
];
// Memory operand widths where they are not 16 bytes (as decode.js has them).
const MW = { 0xf310: 4, 0xf210: 8, 0xf311: 4, 0xf211: 8, 0xf37e: 8, 0x66d6: 8, 0x0012: 8, 0x0016: 8, 0x6612: 8, 0x6616: 8,
  0x0013: 8, 0x0017: 8, 0x6613: 8, 0x6617: 8, 0x002e: 4, 0x002f: 4, 0x662e: 8, 0x662f: 8, 0xf3c2: 4, 0xf2c2: 8,
  0xf32c: 4, 0xf22c: 8, 0xf32d: 4, 0xf22d: 8, 0xf35a: 4, 0xf25a: 8, 0x005a: 8, 0xf3e6: 8, 0x66c4: 2,
  0xf358: 4, 0xf359: 4, 0xf35c: 4, 0xf35d: 4, 0xf35e: 4, 0xf35f: 4, 0xf351: 4,
  0xf258: 8, 0xf259: 8, 0xf25c: 8, 0xf25d: 8, 0xf25e: 8, 0xf25f: 8, 0xf251: 8 };
const NO_W = [0xc4, 0xc5, 0x50, 0xd7];

// Two NaN operands in one lane of ADD/SUB/MUL/DIV: silicon returns the first operand (quieted),
// QEMU 5 the one its softfloat prefers (a QNaN over an SNaN, then the larger significand). The
// oracle cannot judge those lanes, so the generator does not make them; hand cases with `hw` do.
const BOTH_NAN_DIFFERS = [0x58, 0x59, 0x5c, 0x5e];
const isNaN32 = (v) => (v & 0x7fffffff) > 0x7f800000;
const isNaN64 = (lo, hi) => (hi & 0x7fffffff) > 0x7ff00000 || ((hi & 0x7fffffff) === 0x7ff00000 && lo !== 0);
function avoidTwoNaNs(xmm, d, s, init, pfx) {
  const dw = (hex) => [3, 2, 1, 0].map((k) => parseInt(hex.slice(8 * k, 8 * k + 8), 16));   // lane 0 first
  const fromMem = (hex) => [0, 1, 2, 3].map((k) => parseInt(hex.slice(8 * k, 8 * k + 8).match(/../g).reverse().join(''), 16));
  const a = dw(xmm[d]), b = s === null ? fromMem(init[0][1].padEnd(32, '0')) : dw(xmm[s]);
  const dbl = pfx === 0x66 || pfx === 0xf2;
  if (dbl) { for (const i of [0, 1]) if (isNaN64(a[2 * i], a[2 * i + 1]) && isNaN64(b[2 * i], b[2 * i + 1])) { a[2 * i] = 0; a[2 * i + 1] = 0x3ff00000; } }
  else for (let i = 0; i < 4; i++) if (isNaN32(a[i]) && isNaN32(b[i])) a[i] = 0x3f800000;
  const h8 = (n) => (n >>> 0).toString(16).padStart(8, '0');
  xmm[d] = h8(a[3]) + h8(a[2]) + h8(a[1]) + h8(a[0]);
  if (s === d) xmm[s] = xmm[d];
}

export function generateSseCases(seed = SSE_SEED, count = SSE_COUNT) {
  const r = rng(seed);
  const out = [];
  for (let i = 0; i < count; i++) {
    const c = buildSse(r, SSE_T[r() % SSE_T.length]);
    c.n = `sse#${i} ${c.n}`;
    out.push(c);
  }
  return out;
}

function buildSse(r, [s, name, pfx, opc, form, kind, x = {}]) {
  const regs = {};
  for (const n of NAMES) regs[n] = r() % 3 === 0 ? pairHex(...GPR_POOL[r() % GPR_POOL.length]) : val(r);
  regs.rsp = hex64(RSP0);
  const xmm = {};
  const xkind = kind === 'gpr' ? 'f32' : kind;
  for (let i = 0; i < 16; i++) xmm[i] = dw4(lanes(r, xkind));
  const flags = r() & 0x8d5;
  const gprForm = form === 'xg' || form === 'gx' || form === 'gst';
  const W = gprForm && !NO_W.includes(opc) && r() % 2 ? 8 : 0;
  let rex = W | (r() % 4 === 0 ? 0x40 : 0);
  const regField = form === 'sh' ? x.digits[r() % x.digits.length] : r() % 16;
  if (regField >= 8) rex |= 4;
  const wantMem = form === 'sh' || x.reg ? false : x.mem ? true : r() % 2 === 0;
  const code = [];
  if (pfx) code.push(pfx);
  let modrm, fix = null, init, rmReg = -1;
  if (!wantMem) {
    rmReg = r() % 16;
    if (rmReg >= 8) rex |= 1;
    modrm = [0xc0 | ((regField & 7) << 3) | (rmReg & 7)];
  } else {
    const mw = MW[(pfx << 8) | opc] || (form === 'xg' || form === 'gst' ? (opc === 0xc4 ? 2 : W ? 8 : 4) : 16);
    const aligned = mw === 16 && !x.unaligned ? true : r() % 2 === 0;
    const target = ((r() % ((SCRATCH_LEN - 32) >> 4)) << 4) + (aligned ? 0 : 1 + (r() % 15));
    const m = memOperand(r, regField, rex, false, [], target);
    modrm = m.bytes; fix = m.fix; rex |= m.rex & 7;
    Object.assign(regs, m.set);
    const d = lanes(r, kind === 'int' && r() % 2 ? 'f32' : kind);
    init = [[target, memHex(d)]];
  }
  if (rex) code.push(0x40 | (rex & 0xf));
  code.push(0x0f, opc);
  const opAt = code.length;
  code.push(...modrm);
  let imm;
  if (x.imm || form === 'sh') imm = form === 'sh' ? (r() % 3 === 0 ? r() & 0xff : r() % 20) : r() & 0xff;
  if (x.pred) imm = r() % 8;
  if (imm !== undefined) code.push(imm);
  if (x.count) {                                                 // a shift count: mostly small, sometimes huge
    const cnt = [r() % 3 === 0 ? r() : r() % 70, r() % 8 === 0 ? 1 : 0, r(), r()];
    if (wantMem) init = [[init[0][0], memHex(cnt)]]; else xmm[rmReg] = dw4(cnt);
  }
  if (BOTH_NAN_DIFFERS.includes(opc)) avoidTwoNaNs(xmm, regField, wantMem ? null : rmReg, init, pfx);
  if (fix) {
    const d = (fix.target - (CODE + code.length)) | 0, at = opAt + fix.at;
    code[at] = d & 0xff; code[at + 1] = (d >>> 8) & 0xff; code[at + 2] = (d >>> 16) & 0xff; code[at + 3] = (d >>> 24) & 0xff;
  }
  return {
    s, n: `${name}${W ? ' W' : ''}${imm !== undefined ? ' imm=' + imm : ''} ${wantMem ? 'mem' : 'reg'} /${regField}`,
    code, regs, xmm, flags, ...(init ? { init } : {}),
  };
}
