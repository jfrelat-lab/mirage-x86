// x64-gen-x87.mjs — GENERATED x87 cases for the x86-64 CPU (stage 12): the arithmetic, compare,
// load, store, constant and control forms of D8-DF on register stacks of 80-bit values drawn from
// pools of the cases that matter (±0, ±∞, quiet and signalling NaNs, the indefinite, denormals, the
// largest and smallest normals, values at double and float range edges, halfway points at 24, 53
// and 64 bits), under every precision and rounding control. Checked against Unicorn and Rosetta.
//
// A case's x87 state is `fpu`: { cw, top, st: [ST0, ST1, ...] } with each value 20 hex digits
// (sign and exponent, then the 64-bit significand); registers past the list are empty. The memory
// operand is [RBX+0x10], RBX the scratch area, its bytes in `init`.
//
// Seeded: X64_X87_SEED / X64_X87_COUNT change the set (and need a re-capture of both oracles).

import { LAYOUT } from './x64-cases.mjs';
import { rng } from './x64-gen.mjs';
import { lanes, h8 } from './x64-gen-sse.mjs';

const X87_SEED = Number(process.env.X64_X87_SEED || 0x3087) >>> 0;
const X87_COUNT = Number(process.env.X64_X87_COUNT || 2000);
const { SCRATCH } = LAYOUT;
const RBX = '0x00000000' + h8(SCRATCH);

const h4 = (n) => (n & 0xffff).toString(16).padStart(4, '0');
const f80 = (s, e, hi, lo) => h4((s << 15) | e) + h8(hi) + h8(lo);
/** The 10 bytes of an 80-bit value as memory holds them (little-endian). */
export const f80Mem = (h) => { const b = []; for (let i = 0; i < 10; i++) b.push(h.slice(18 - 2 * i, 20 - 2 * i)); return b.join(''); };

function value(r) {
  const s = r() & 1, k = r() % 20;
  switch (k) {
    case 0: return f80(s, 0, 0, 0);                                          // ±0
    case 1: return f80(s, 0x3fff, 0x80000000, 0);                            // ±1
    case 2: return f80(s, 0x7fff, 0x80000000, 0);                            // ±∞
    case 3: return f80(s, 0x7fff, (0xc0000000 | (r() & 0x3fffffff)) >>> 0, r()); // QNaN
    case 4: return f80(s, 0x7fff, (0x80000000 | (r() & 0x3fffffff) | 1) >>> 0, r());   // SNaN
    case 5: return f80(1, 0x7fff, 0xc0000000, 0);                            // the indefinite
    case 6: return f80(s, 0, r() & 0x7fffffff, r());                         // a denormal
    case 7: return f80(s, 1, (0x80000000 | r()) >>> 0, r());                 // near the smallest normal
    case 8: return f80(s, 0x7ffe, (0x80000000 | r()) >>> 0, r());            // near the largest
    case 9: return f80(s, [0x43fe, 0x43ff, 0x3c01, 0x3c00, 0x3bcd, 0x407e, 0x407f, 0x3f81, 0x3f80, 0x3f6a][r() % 10], (0x80000000 | r()) >>> 0, r());   // a double's or a float's edges
    case 10: { const hi = (0x80000000 | r()) >>> 0; return f80(s, 0x3fff + (r() % 8) - 2, hi, ((r() & ~0x7ff) | 0x400) >>> 0); }   // halfway at 53 bits
    case 11: return f80(s, 0x3fff + (r() % 8) - 2, ((0x80000000 | r()) & ~0xff | 0x80) >>> 0, 0);   // halfway at 24 bits
    case 12: return f80(s, 0x3fff + (r() % 64), (0x80000000 | (r() & 0x7fffffff)) >>> 0, r() & ~0xffff);   // an integer-ish value
    case 13: return f80(s, 0x3fff + 62 + (r() % 3), (0x80000000 | r()) >>> 0, r());   // around 2^63, 2^64
    case 14: return f80(s, 0x3fff + 30 + (r() % 3), (0x80000000 | r()) >>> 0, r() & ~0xffffff);   // around 2^31
    default: return f80(s, 0x3fff + (r() % 40) - 20, (0x80000000 | r()) >>> 0, r());   // an ordinary normal
  }
}
/**
 * A value that is exactly a double (for the double model's check, test-x64-uc.mjs): a 53-bit
 * significand, an exponent in double's normal range; ±0, ±∞ and NaNs whose payload a double holds.
 */
function valueD(r) {
  const s = r() & 1, k = r() % 14, hi53 = () => (0x80000000 | r()) >>> 0, lo53 = () => (r() & ~0x7ff) >>> 0;
  switch (k) {
    case 0: return f80(s, 0, 0, 0);
    case 1: return f80(s, 0x3fff, 0x80000000, 0);
    case 2: return f80(s, 0x7fff, 0x80000000, 0);
    case 3: return f80(s, 0x7fff, (0xc0000000 | (r() & 0x3ffff800)) >>> 0, 0);          // QNaN
    case 4: return f80(s, 0x7fff, (0x80000000 | (r() & 0x3ffff800) | 0x800) >>> 0, 0);   // SNaN
    case 5: return f80(s, 0x3fff + 1023 - (r() % 3), hi53(), lo53());                    // near double's largest
    case 6: return f80(s, 0x3fff - 1022 + (r() % 3), hi53(), lo53());                    // near its smallest normal
    case 7: return f80(s, 0x3fff + (r() % 40), hi53(), 0);                               // integer-ish, 32 bits
    case 8: return f80(s, 0x3fff + (r() % 8) - 2, ((0x80000000 | r()) & ~0xff | 0x80) >>> 0, 0);   // halfway at 24 bits
    case 9: return f80(s, 0x3fff + 52 + (r() % 12), hi53(), lo53());                     // around 2^53..2^64
    case 10: return f80(s, 0x3fff + (r() % 600) - 300, hi53(), lo53());                  // a wide one
    default: return f80(s, 0x3fff + (r() % 40) - 20, hi53(), lo53());                    // an ordinary one
  }
}
/** A control word: every exception masked, PC extended mostly, RC nearest mostly. */
function control(r) {
  const pc = [3, 3, 3, 2, 0][r() % 5], rc = r() % 4 === 0 ? r() % 4 : 0;
  return 0x7f | (pc << 8) | (rc << 10);
}
function memOperand(r, kind, val = value) {
  switch (kind) {
    case 'm32': return h8(lanes(r, 'f32')[0]).match(/../g).reverse().join('');
    case 'm64': { const d = lanes(r, 'f64'); return (h8(d[1]) + h8(d[0])).match(/../g).reverse().join(''); }
    case 'm80': return f80Mem(val(r));
    case 'i16': return h8([0, 1, 0xffff, 0x7fff, 0x8000, r()][r() % 6]).slice(4).match(/../g).reverse().join('');
    case 'i32': return h8([0, 1, 0xffffffff, 0x7fffffff, 0x80000000, r(), 0x01000001][r() % 7]).match(/../g).reverse().join('');
    case 'i64': return (h8([0, 0xffffffff, 0x7fffffff, 0x80000000, r()][r() % 5]) + h8([0, 1, 0xffffffff, 0x80000000, r()][r() % 5])).match(/../g).reverse().join('');
    default: return '';
  }
}

// [name, bytes(i), operand kind for memory forms ('' none), min stack depth]
const MEM = (op, reg, kind, depth, n) => [n, () => [op, 0x43 | (reg << 3), 0x10], kind, depth];
const REG = (op, base, depth, n) => [n, (i) => [op, base + i], '', depth, true];   // ST(i) from the ModRM
const ONE = (op, b2, depth, n) => [n, () => [op, b2], '', depth];
const T = [
  ...['FADD', 'FMUL', 'FCOM', 'FCOMP', 'FSUB', 'FSUBR', 'FDIV', 'FDIVR'].map((n, k) => REG(0xd8, 0xc0 + 8 * k, 1, n + ' ST0,ST(i)')),
  ...[[0, 'FADD'], [1, 'FMUL'], [4, 'FSUBR'], [5, 'FSUB'], [6, 'FDIVR'], [7, 'FDIV']].map(([k, n]) => REG(0xdc, 0xc0 + 8 * k, 1, n + ' ST(i),ST0')),
  ...[[0, 'FADDP'], [1, 'FMULP'], [4, 'FSUBRP'], [5, 'FSUBP'], [6, 'FDIVRP'], [7, 'FDIVP']].map(([k, n]) => REG(0xde, 0xc0 + 8 * k, 1, n + ' ST(i),ST0')),
  ONE(0xde, 0xd9, 2, 'FCOMPP'), ONE(0xda, 0xe9, 2, 'FUCOMPP'),
  ...['FADD', 'FMUL', 'FCOM', 'FCOMP', 'FSUB', 'FSUBR', 'FDIV', 'FDIVR'].map((n, k) => MEM(0xd8, k, 'm32', 1, n + ' m32')),
  ...['FADD', 'FMUL', 'FCOM', 'FCOMP', 'FSUB', 'FSUBR', 'FDIV', 'FDIVR'].map((n, k) => MEM(0xdc, k, 'm64', 1, n + ' m64')),
  ...['FIADD', 'FIMUL', 'FICOM', 'FICOMP', 'FISUB', 'FISUBR', 'FIDIV', 'FIDIVR'].map((n, k) => MEM(0xda, k, 'i32', 1, n + ' m32')),
  ...['FIADD', 'FIMUL', 'FICOM', 'FICOMP', 'FISUB', 'FISUBR', 'FIDIV', 'FIDIVR'].map((n, k) => MEM(0xde, k, 'i16', 1, n + ' m16')),
  REG(0xd9, 0xc0, 0, 'FLD ST(i)'), REG(0xd9, 0xc8, 1, 'FXCH'),
  ONE(0xd9, 0xe0, 1, 'FCHS'), ONE(0xd9, 0xe1, 1, 'FABS'), ONE(0xd9, 0xe4, 1, 'FTST'), ONE(0xd9, 0xe5, 0, 'FXAM'),
  ...['FLD1', 'FLDL2T', 'FLDL2E', 'FLDPI', 'FLDLG2', 'FLDLN2', 'FLDZ'].map((n, k) => ONE(0xd9, 0xe8 + k, 0, n)),
  ONE(0xd9, 0xf6, 0, 'FDECSTP'), ONE(0xd9, 0xf7, 0, 'FINCSTP'),
  ONE(0xd9, 0xf8, 2, 'FPREM'), ONE(0xd9, 0xf5, 2, 'FPREM1'), ONE(0xd9, 0xfc, 1, 'FRNDINT'), ONE(0xd9, 0xfd, 2, 'FSCALE'),
  REG(0xdb, 0xe8, 1, 'FUCOMI'), REG(0xdb, 0xf0, 1, 'FCOMI'), REG(0xdf, 0xe8, 1, 'FUCOMIP'), REG(0xdf, 0xf0, 1, 'FCOMIP'),
  REG(0xdd, 0xc0, 0, 'FFREE'), REG(0xdd, 0xd0, 1, 'FST ST(i)'), REG(0xdd, 0xd8, 1, 'FSTP ST(i)'), REG(0xdd, 0xe0, 1, 'FUCOM'), REG(0xdd, 0xe8, 1, 'FUCOMP'),
  ...['FCMOVB', 'FCMOVE', 'FCMOVBE', 'FCMOVU'].map((n, k) => REG(0xda, 0xc0 + 8 * k, 1, n)),
  ...['FCMOVNB', 'FCMOVNE', 'FCMOVNBE', 'FCMOVNU'].map((n, k) => REG(0xdb, 0xc0 + 8 * k, 1, n)),
  ONE(0xdf, 0xe0, 0, 'FNSTSW AX'),
  MEM(0xd9, 0, 'm32', 0, 'FLD m32'), MEM(0xdd, 0, 'm64', 0, 'FLD m64'), MEM(0xdb, 5, 'm80', 0, 'FLD m80'),
  MEM(0xdb, 0, 'i32', 0, 'FILD m32'), MEM(0xdf, 0, 'i16', 0, 'FILD m16'), MEM(0xdf, 5, 'i64', 0, 'FILD m64'),
  MEM(0xd9, 2, 'st', 1, 'FST m32'), MEM(0xd9, 3, 'st', 1, 'FSTP m32'), MEM(0xdd, 2, 'st', 1, 'FST m64'), MEM(0xdd, 3, 'st', 1, 'FSTP m64'),
  MEM(0xdb, 7, 'st', 1, 'FSTP m80'),
  MEM(0xdb, 2, 'st', 1, 'FIST m32'), MEM(0xdb, 3, 'st', 1, 'FISTP m32'), MEM(0xdf, 2, 'st', 1, 'FIST m16'), MEM(0xdf, 3, 'st', 1, 'FISTP m16'),
  MEM(0xdf, 7, 'st', 1, 'FISTP m64'), MEM(0xdb, 1, 'st', 1, 'FISTTP m32'), MEM(0xdf, 1, 'st', 1, 'FISTTP m16'), MEM(0xdd, 1, 'st', 1, 'FISTTP m64'),
  MEM(0xd9, 7, 'st', 0, 'FNSTCW'), MEM(0xdd, 7, 'st', 0, 'FNSTSW m16'),
];
// Arithmetic forms are weighted up: they are where rounding lives.
const WEIGHT = (t) => (/^(FADD|FMUL|FSUB|FDIV|FST|FIST|FPREM|FRNDINT|FSCALE)/.test(t[0]) ? 3 : 1);
const PICK = T.flatMap((t) => Array(WEIGHT(t)).fill(t));

// Where Unicorn (QEMU 5.0's x87 helpers) is wrong. A case under one of these is not compared with
// Unicorn; Rosetta still is, and must agree with cpu64. Each rule must still catch a real Unicorn
// disagreement, or the gate calls it stale. Most of these QEMU fixed in 5.1 (2020), after the 5.0
// base Unicorn 2 forked from.
const sx = (h) => parseInt(h.slice(0, 4), 16), sigHi = (h) => parseInt(h.slice(4, 12), 16);
const nan80 = (h) => h && (sx(h) & 0x7fff) === 0x7fff && !(sigHi(h) === 0x80000000 && /^0+$/.test(h.slice(12)));
const snan80 = (h) => nan80(h) && !(sigHi(h) & 0x40000000);
const memWord = (m, at) => parseInt(m.slice(at, at + 8).match(/../g).reverse().join(''), 16);   // little-endian uint32 at hex offset
export const UC_X87_RULES = {
  fprem: { why: 'FPREM/FPREM1: QEMU 5.0 computes the remainder in double precision (and its indefinite is positive)',
    when: (c) => /^FPREM/.test(c.name) },
  fisttp: { why: 'FISTTP m32/m64 of a NaN or an out-of-range value: QEMU 5.0 saturates to 0x7fff... instead of the integer indefinite',
    when: (c) => /^FISTTP m(32|64)/.test(c.name) && ((sx(c.st[0]) & 0x7fff) >= 0x3fff + (c.name.endsWith('32') ? 31 : 63)) },
  snanStore: { why: 'FST/FSTP m32/m64 of an SNaN: QEMU 5.0 stores it unquieted',
    when: (c) => /^FSTP? m(32|64)/.test(c.name) && snan80(c.st[0]) },
  snanLoad: { why: 'FLD m32/m64 of an SNaN: QEMU 5.0 loads it unquieted',
    when: (c) => (c.name === 'FLD m32' && (memWord(c.m, 0) & 0x7fc00000) === 0x7f800000 && (memWord(c.m, 0) & 0x3fffff) !== 0)
      || (c.name === 'FLD m64' && (memWord(c.m, 8) & 0x7ff80000) === 0x7ff00000 && ((memWord(c.m, 8) & 0x7ffff) || memWord(c.m, 0)) !== 0) },
  constRc: { why: 'FLDPI, FLDL2E and the other constants: QEMU 5.0 ignores RC (they are rounded to nearest)',
    when: (c) => /^FLD(PI|L2E|L2T|LG2|LN2)$/.test(c.name) && ((c.cw >> 10) & 3) !== 0 },
  fscale: { why: 'FSCALE: QEMU 5.0 rounds the result to PC, and mishandles an SNaN operand',
    when: (c) => c.name === 'FSCALE' && (((c.cw >> 8) & 3) !== 3 || nan80(c.st[0]) || nan80(c.st[1])) },
  fsqrtNeg: { why: 'FSQRT of a negative operand, -0 included: QEMU 5.0 sets C2 (undefined in the SDM; Rosetta leaves it clear)',
    when: (c) => c.name === 'FSQRT' && (sx(c.st[0]) & 0x8000) !== 0 },
};

/**
 * The x87 cases. `doubles`: the second set, every value exactly a double ('dbl#n'), which the
 * double model is also checked on.
 */
export function generateX87Cases(seed = X87_SEED, count = X87_COUNT, doubles = false) {
  const val = doubles ? valueD : value;
  const r = rng(seed), out = [];
  for (let n = 0; n < count; n++) {
    const [name, bytes, kind, depth, usesI] = PICK[r() % PICK.length];
    const d = Math.min(8, depth + (r() % (9 - depth)));
    const st = Array.from({ length: d }, () => val(r));
    // FLD/FILD and the constants push: leave room unless the case is about a full stack.
    if (/^F(I?LD|LD)/.test(name) && st.length === 8 && r() % 4) st.pop();
    const i = r() % 8, code = bytes(i);
    const c = { s: 12, n: `${doubles ? 'dbl' : 'gen'}#${n} ${name}${kind ? '' : ' ' + i}`, code, regs: { rbx: RBX }, fpu: { cw: control(r), top: r() % 8, st } };
    const m = kind && kind !== 'st' ? memOperand(r, kind, val) : '';
    if (m) c.init = [[0x10, m]];
    if (/FCMOV/.test(name)) c.flags = [0, 1, 0x40, 0x41, 4, 0x45][r() % 6];
    // An empty ST(i) read or written, or a push onto a full stack: Unicorn ignores the tags there.
    if ((usesI && name !== 'FFREE' && i >= st.length) || (/^F(I?LD|LD)/.test(name) && st.length === 8)) c.emptyRegs = true;
    const uc = Object.keys(UC_X87_RULES).find((k) => UC_X87_RULES[k].when({ name, cw: c.fpu.cw, st, m }));
    if (uc && !c.emptyRegs) c.ucWrong = uc;
    out.push(c);
  }
  return out;
}
