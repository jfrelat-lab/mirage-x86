// x64-gen-mmx.mjs — GENERATED MMX cases for the x86-64 CPU (stage 11): the packed-integer block on
// MM registers, MOVD/MOVQ with MM, PSHUFW, PEXTRW/PINSRW/PMOVMSKB with MM, MASKMOVQ and
// MASKMOVDQU, and the conversions between MM and XMM with the float pools of x64-gen-sse.mjs (NaNs,
// ±0, ±inf, denormals, the int32 limits). Checked against Unicorn and Rosetta like the rest.
//
// REX.R and REX.B are set at random on MM operands: in 64-bit mode they do not extend an MM
// register number (they still extend the XMM or GPR operand of the same instruction).
//
// Seeded: X64_MMX_SEED / X64_MMX_COUNT change the set (and need a re-capture of both oracles).

import { LAYOUT } from './x64-cases.mjs';
import { rng, NAMES, pairHex, val, hex64, memOperand } from './x64-gen.mjs';
import { GPR_POOL, h8, dw4, memHex, lanes } from './x64-gen-sse.mjs';

const MMX_SEED = Number(process.env.X64_MMX_SEED || 0x3d4d58) >>> 0;
const MMX_COUNT = Number(process.env.X64_MMX_COUNT || 1500);
const { SCRATCH, SCRATCH_LEN, CODE, RSP0 } = LAYOUT;

// int32 pairs for CVTPI2PS/PD: the limits, and values that float32 must round (2^24 + 1, ...).
const I32_POOL = [0, 1, -1, 0x7fffffff, 0x80000000, 0x01000001, 0x01000003, 0xfeffffff, 0x00ffffff, 0x7fffffc0, 0x7fffff80, 12345678, -16777217];

const COUNT_OPS = [0xd1, 0xd2, 0xd3, 0xe1, 0xe2, 0xf1, 0xf2, 0xf3];
// [name, prefix, opcode, form, lane kind, extra]
// forms: mm = mm, mm/m64; mst = mm/m64 <- mm; mg = mm <- r/m; gm = r32 <- mm (register only);
// gmst = r/m <- mm; msh = 0F 71-73 /digit on an mm; xm = xmm <- mm/m64; mx = mm <- xmm/m;
// mask = MASKMOVQ / MASKMOVDQU (register only, to [RDI]).
const MMX_T = [
  ...[[0xfc, 'PADDB'], [0xfd, 'PADDW'], [0xfe, 'PADDD'], [0xd4, 'PADDQ'], [0xf8, 'PSUBB'], [0xf9, 'PSUBW'], [0xfa, 'PSUBD'], [0xfb, 'PSUBQ'],
    [0xec, 'PADDSB'], [0xed, 'PADDSW'], [0xdc, 'PADDUSB'], [0xdd, 'PADDUSW'], [0xe8, 'PSUBSB'], [0xe9, 'PSUBSW'], [0xd8, 'PSUBUSB'], [0xd9, 'PSUBUSW'],
    [0xd5, 'PMULLW'], [0xe5, 'PMULHW'], [0xe4, 'PMULHUW'], [0xf4, 'PMULUDQ'], [0xf5, 'PMADDWD'], [0xe0, 'PAVGB'], [0xe3, 'PAVGW'], [0xf6, 'PSADBW'],
    [0xda, 'PMINUB'], [0xde, 'PMAXUB'], [0xea, 'PMINSW'], [0xee, 'PMAXSW'], [0xdb, 'PAND'], [0xdf, 'PANDN'], [0xeb, 'POR'], [0xef, 'PXOR'],
    [0x74, 'PCMPEQB'], [0x75, 'PCMPEQW'], [0x76, 'PCMPEQD'], [0x64, 'PCMPGTB'], [0x65, 'PCMPGTW'], [0x66, 'PCMPGTD'],
    [0x60, 'PUNPCKLBW'], [0x61, 'PUNPCKLWD'], [0x62, 'PUNPCKLDQ'], [0x68, 'PUNPCKHBW'], [0x69, 'PUNPCKHWD'], [0x6a, 'PUNPCKHDQ'],
    [0x63, 'PACKSSWB'], [0x67, 'PACKUSWB'], [0x6b, 'PACKSSDW'],
    [0xd1, 'PSRLW'], [0xd2, 'PSRLD'], [0xd3, 'PSRLQ'], [0xe1, 'PSRAW'], [0xe2, 'PSRAD'], [0xf1, 'PSLLW'], [0xf2, 'PSLLD'], [0xf3, 'PSLLQ'],
  ].map(([op, n]) => [n, 0, op, 'mm', 'int', COUNT_OPS.includes(op) ? { count: true } : {}]),
  ['PSRLW/PSRAW/PSLLW imm', 0, 0x71, 'msh', 'int', { digits: [2, 4, 6] }], ['PSRLD/PSRAD/PSLLD imm', 0, 0x72, 'msh', 'int', { digits: [2, 4, 6] }],
  ['PSRLQ/PSLLQ imm', 0, 0x73, 'msh', 'int', { digits: [2, 6] }],
  ['MOVQ mm,mm/m64', 0, 0x6f, 'mm', 'int'], ['MOVQ mm/m64,mm', 0, 0x7f, 'mst', 'int'], ['MOVNTQ', 0, 0xe7, 'mst', 'int', { mem: true }],
  ['MOVD/MOVQ mm,r/m', 0, 0x6e, 'mg', 'gpr'], ['MOVD/MOVQ r/m,mm', 0, 0x7e, 'gmst', 'int'],
  ['PSHUFW', 0, 0x70, 'mm', 'int', { imm: true }],
  ['PINSRW mm', 0, 0xc4, 'mg', 'gpr', { imm: true, noW: true }], ['PEXTRW mm', 0, 0xc5, 'gm', 'int', { imm: true }],
  ['PMOVMSKB mm', 0, 0xd7, 'gm', 'int'],
  ['MASKMOVQ', 0, 0xf7, 'mask', 'int'], ['MASKMOVDQU', 0x66, 0xf7, 'mask', 'int', { xmm: true }],
  ['CVTPI2PS', 0, 0x2a, 'xm', 'i32'], ['CVTPI2PD', 0x66, 0x2a, 'xm', 'i32'],
  ['CVTPS2PI', 0, 0x2d, 'mx', 'f32'], ['CVTTPS2PI', 0, 0x2c, 'mx', 'f32'],
  ['CVTPD2PI', 0x66, 0x2d, 'mx', 'f64'], ['CVTTPD2PI', 0x66, 0x2c, 'mx', 'f64'],
  ['MOVQ2DQ', 0xf3, 0xd6, 'xm', 'int', { reg: true }], ['MOVDQ2Q', 0xf2, 0xd6, 'mx', 'int', { reg: true }],
];
// Memory widths where they are not 8 bytes.
const MW = { 0x00c4: 2, 0x662d: 16, 0x662c: 16 };

function mmLanes(r, kind) {
  if (kind === 'i32') { const a = I32_POOL[r() % I32_POOL.length], b = r() % 3 === 0 ? r() : I32_POOL[r() % I32_POOL.length]; return [a, b]; }
  const d = lanes(r, kind === 'gpr' ? 'int' : kind);
  return [d[0], d[1]];
}
const mmHex = (d) => '0x' + h8(d[1]) + h8(d[0]);

export function generateMmxCases(seed = MMX_SEED, count = MMX_COUNT) {
  const r = rng(seed);
  const out = [];
  for (let i = 0; i < count; i++) {
    const c = buildMmx(r, MMX_T[r() % MMX_T.length]);
    c.n = `mmx#${i} ${c.n}`;
    out.push(c);
  }
  return out;
}

function buildMmx(r, [name, pfx, opc, form, kind, x = {}]) {
  const regs = {};
  for (const n of NAMES) regs[n] = r() % 3 === 0 ? pairHex(...GPR_POOL[r() % GPR_POOL.length]) : val(r);
  regs.rsp = hex64(RSP0);
  const mm = {}, xmm = {};
  for (let i = 0; i < 8; i++) mm[i] = mmHex(mmLanes(r, kind));
  const xkind = kind === 'f32' || kind === 'f64' ? kind : 'int';
  for (let i = 0; i < 16; i++) xmm[i] = dw4(lanes(r, xkind));
  const flags = r() & 0x8d5;
  // Which ModRM fields name what: 'm' an MM (REX ignored), 'x' an XMM, 'g' a GPR (REX extends both).
  const [regKind, rmKind] = { mm: 'mm', mst: 'mm', mg: 'mg', gm: 'gm', gmst: 'mg', msh: '-m', xm: 'xm', mx: 'mx', mask: x.xmm ? 'xx' : 'mm' }[form];
  const W = (form === 'mg' || form === 'gmst') && !x.noW && r() % 2 ? 8 : 0;
  let rex = W | (r() % 3 === 0 ? 0x40 : 0);
  if (form === 'mm' && r() % 6 === 0) rex |= 8;                  // REX.W on a plain MMX op: ignored
  const regField = form === 'msh' ? x.digits[r() % x.digits.length] : r() % (regKind === 'm' ? 8 : 16);
  if (regField >= 8) rex |= 4;
  if (regKind === 'm' && r() % 3 === 0) rex |= 4;                // REX.R on an MM: ignored
  const wantMem = form === 'msh' || form === 'gm' || form === 'mask' || x.reg ? false : x.mem ? true : r() % 2 === 0;
  const code = [];
  if (pfx) code.push(pfx);
  let modrm, fix = null, init, rmReg = -1;
  if (!wantMem) {
    rmReg = r() % (rmKind === 'm' ? 8 : 16);
    if (rmReg >= 8 || (rmKind === 'm' && r() % 3 === 0)) rex |= 1;   // REX.B on an MM: ignored
    modrm = [0xc0 | ((regField & 7) << 3) | (rmReg & 7)];
  } else {
    const mw = MW[(pfx << 8) | opc] || (form === 'mg' || form === 'gmst' ? (W ? 8 : 4) : 8);
    const aligned = mw === 16 ? true : r() % 2 === 0;           // a misaligned m128 is a hand case (both oracles miss the #GP)
    const target = ((r() % ((SCRATCH_LEN - 32) >> 4)) << 4) + (aligned ? 0 : 1 + (r() % 15));
    const m = memOperand(r, regField, rex, false, [], target);
    modrm = m.bytes; fix = m.fix; rex |= m.rex & 7;
    Object.assign(regs, m.set);
    const d = mw === 16 || kind === 'f32' || kind === 'f64' ? lanes(r, xkind) : [...mmLanes(r, kind), r(), r()];
    init = [[target, memHex(d)]];
  }
  if (form === 'mask') {                                         // the store goes to [RDI], in the scratch area
    const off = r() % (SCRATCH_LEN - 16);
    regs.rdi = hex64(SCRATCH + off);
  }
  if (rex) code.push(0x40 | (rex & 0xf));
  code.push(0x0f, opc);
  const opAt = code.length;
  code.push(...modrm);
  let imm;
  if (x.imm || form === 'msh') imm = form === 'msh' ? (r() % 3 === 0 ? r() & 0xff : r() % 70) : r() & 0xff;
  if (imm !== undefined) code.push(imm);
  if (x.count) {                                                 // a shift count: mostly small, sometimes huge
    const cnt = [r() % 3 === 0 ? r() : r() % 70, r() % 8 === 0 ? 1 : 0];
    if (wantMem) init = [[init[0][0], memHex(cnt)]]; else mm[rmReg & 7] = mmHex(cnt);
  }
  if (fix) {
    const d = (fix.target - (CODE + code.length)) | 0, at = opAt + fix.at;
    code[at] = d & 0xff; code[at + 1] = (d >>> 8) & 0xff; code[at + 2] = (d >>> 16) & 0xff; code[at + 3] = (d >>> 24) & 0xff;
  }
  return {
    s: 11, n: `${name}${W ? ' W' : ''}${imm !== undefined ? ' imm=' + imm : ''} ${wantMem ? 'mem' : 'reg'} /${regField} rex=${rex.toString(16)}`,
    code, regs, mm, xmm, flags, ...(init ? { init } : {}),
  };
}
