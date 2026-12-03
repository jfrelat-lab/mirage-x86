// f80-vectors.mjs — src/f80.js against Berkeley SoftFloat 3e (its 8086-SSE specialisation, the x87's
// NaN and tininess rules), through TestFloat 3e's testfloat_gen.
//
//   node tools/f80-vectors.mjs                 check the committed sample, tools/f80-vectors.txt (the gate)
//   node tools/f80-vectors.mjs --gen <testfloat_gen> [--level 1|2] [-n count --seed s] [--write]
//                                              run testfloat_gen for every extF80 operation in the four
//                                              rounding modes and, where it applies, precisions 32/64/80;
//                                              compare every line; --write samples tools/f80-vectors.txt
//
// SoftFloat and TestFloat are not in the tree: SoftFloat-3e.zip and TestFloat-3e.zip from
// http://www.jhauser.us/arithmetic/, built with `make -C build/Linux-x86_64-GCC` (docs/notes/x86-64.md).
//
// What is compared: the result bits and the flags SoftFloat has — inexact (PE), underflow (UE),
// overflow (OE), infinite (ZE), invalid (IE). DE has no SoftFloat counterpart and is ignored.
// The x87 forms each operation stands for:
//   add sub mul div sqrt  FADD FSUB FMUL FDIV FSQRT at PC (precision32 = PC 24 bits, 64 = 53, 80 = 64)
//   rem                   FPREM1 repeated until C2 clears (TestFloat's IEEE remainder is complete)
//   roundToInt -exact     FRNDINT (which always raises PE when inexact)
//   to_f32 to_f64         FST m32/m64; to_i32 to_i64 -exact  FIST m32/m64 (the integer indefinite)
//   eq                    FUCOM (quiet); lt le  FCOM (signaling); eq_signaling lt_quiet le_quiet likewise
//   i32/i64/f32/f64_to_extF80  FILD, FLD m32/m64 (exact)

import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as F from '../src/f80.js';

const FILE = join(dirname(fileURLToPath(import.meta.url)), 'f80-vectors.txt');
const RC = { near_even: 0, min: 1, max: 2, minMag: 3 };
const PC = { 32: 0, 64: 2, 80: 3 };
const FLAG = [[F.PE, 1], [F.UE, 2], [F.OE, 4], [F.ZE, 8], [F.IE, 16]];

const x80 = (h) => ({ s: parseInt(h[0], 16) >> 3, e: parseInt(h.slice(0, 4), 16) & 0x7fff, hi: parseInt(h.slice(4, 12), 16) >>> 0, lo: parseInt(h.slice(12), 16) >>> 0 });
const h80 = (v) => (((v.s << 15) | v.e) >>> 0).toString(16).padStart(4, '0') + (v.hi >>> 0).toString(16).padStart(8, '0') + (v.lo >>> 0).toString(16).padStart(8, '0');
const h32 = (v) => (v >>> 0).toString(16).padStart(8, '0');
const w64 = (h) => [parseInt(h.slice(8), 16) >>> 0, parseInt(h.slice(0, 8), 16) >>> 0];   // [lo, hi]

/** FPREM1 until complete. */
function rem(c, a, b) {
  let r = F.prem(c, a, b, true);
  for (let i = 0; i < 2000 && (c.fsw & F.C2); i++) r = F.prem(c, r, b, true);   // 32 bits or more a step
  return r;
}
/** The operations: [arity in, kind out, uses precision, uses rc, fn(c, ...ops) -> hex]. */
const OPS = {
  extF80_add: [2, true, (c, a, b) => h80(F.add(c, x80(a), x80(b), false))],
  extF80_sub: [2, true, (c, a, b) => h80(F.add(c, x80(a), x80(b), true))],
  extF80_mul: [2, true, (c, a, b) => h80(F.mul(c, x80(a), x80(b)))],
  extF80_div: [2, true, (c, a, b) => h80(F.div(c, x80(a), x80(b)))],
  extF80_sqrt: [1, true, (c, a) => h80(F.sqrt(c, x80(a)))],
  extF80_rem: [2, false, (c, a, b) => h80(rem(c, x80(a), x80(b))), 'rcOnce'],
  extF80_roundToInt: [1, false, (c, a) => h80(F.rndint(c, x80(a)))],
  extF80_to_f32: [1, false, (c, a) => h32(F.toFloat(c, x80(a), 32)[0])],
  extF80_to_f64: [1, false, (c, a) => { const [lo, hi] = F.toFloat(c, x80(a), 64); return h32(hi) + h32(lo); }],
  extF80_to_i32: [1, false, (c, a) => h32(F.toInt(c, x80(a), 32, (c.fcw >> 10) & 3)[0])],
  extF80_to_i64: [1, false, (c, a) => { const [lo, hi] = F.toInt(c, x80(a), 64, (c.fcw >> 10) & 3); return h32(hi) + h32(lo); }],
  extF80_eq: [2, false, (c, a, b) => (F.cmp(c, x80(a), x80(b), true) === 0 ? '1' : '0'), 'rcOnce'],
  extF80_le: [2, false, (c, a, b) => { const r = F.cmp(c, x80(a), x80(b), false); return r === 0 || r === -1 ? '1' : '0'; }, 'rcOnce'],
  extF80_lt: [2, false, (c, a, b) => (F.cmp(c, x80(a), x80(b), false) === -1 ? '1' : '0'), 'rcOnce'],
  extF80_eq_signaling: [2, false, (c, a, b) => (F.cmp(c, x80(a), x80(b), false) === 0 ? '1' : '0'), 'rcOnce'],
  extF80_le_quiet: [2, false, (c, a, b) => { const r = F.cmp(c, x80(a), x80(b), true); return r === 0 || r === -1 ? '1' : '0'; }, 'rcOnce'],
  extF80_lt_quiet: [2, false, (c, a, b) => (F.cmp(c, x80(a), x80(b), true) === -1 ? '1' : '0'), 'rcOnce'],
  i32_to_extF80: [1, false, (c, a) => h80(F.fromInt(parseInt(a, 16) | 0, parseInt(a, 16) & 0x80000000 ? -1 : 0)), 'rcOnce'],
  i64_to_extF80: [1, false, (c, a) => { const [lo, hi] = w64(a); return h80(F.fromInt(lo, hi)); }, 'rcOnce'],
  f32_to_extF80: [1, false, (c, a) => { const v = F.fromFloat(c, parseInt(a, 16), 0, 32); return h80(F.isNaN80(v) ? F.quiet(v) : v); }, 'rcOnce', 'snan'],
  f64_to_extF80: [1, false, (c, a) => { const [lo, hi] = w64(a); const v = F.fromFloat(c, lo, hi, 64); return h80(F.isNaN80(v) ? F.quiet(v) : v); }, 'rcOnce', 'snan'],
};

/** Run one vector line: [fn, rc, prec, ...inputs, result, flags] -> null or a mismatch string. */
function check(fn, rc, prec, ins, want, wantFlags) {
  const [, , run, , snan] = OPS[fn];
  const c = { fcw: (RC[rc] << 10) | (PC[prec] << 8) | 0x7f, fsw: 0 };
  let got;
  try { got = run(c, ...ins); } catch (e) { return `threw ${e.message}`; }
  let flags = 0;
  for (const [m, b] of FLAG) if (c.fsw & m) flags |= b;
  // FLD m32/m64 of an SNaN: x87 raises IE when it loads it; fromFloat leaves that to the load.
  if (snan) { const n = F.fromFloat({ fcw: 0, fsw: 0 }, ...(ins[0].length === 8 ? [parseInt(ins[0], 16), 0, 32] : [...w64(ins[0]), 64])); if (F.isNaN80(n) && !(n.hi & 0x40000000)) flags |= 16; }
  const wf = parseInt(wantFlags, 16);
  if (got.toLowerCase() === want.toLowerCase() && flags === wf) return null;
  return `got ${got} ${flags.toString(16).padStart(2, '0')} want ${want.toLowerCase()} ${wantFlags}`;
}

/**
 * A line's class, for the sample: the result's kind (NaN or ∞, zero, denormal, the smallest normal
 * binade, which tininess after rounding reaches), two NaN operands of one significand, a remainder
 * by a divisor in the lowest binades, a conversion to an integer at the edge of its range.
 */
function cls(fn, ins, want) {
  const ex = (h) => parseInt(h.slice(0, 4), 16) & 0x7fff;
  if (/_to_i(32|64)$/.test(fn)) { const d = ex(ins[0]) - 16383 - (fn.endsWith('32') ? 31 : 63); return d === 0 || d === -1 ? 'b' : ''; }
  // a remainder rounded to nearest past half the divisor (q - r: its sign is not the dividend's)
  if (fn === 'extF80_rem' && ex(want) === 0 && (parseInt(want[0], 16) >> 3) !== (parseInt(ins[0][0], 16) >> 3)) return 'Rn';
  if (fn === 'extF80_rem' && ex(ins[1]) <= 1) return ex(want) === 0 ? 'Rd' : 'R';
  const [eb, fb] = { 20: [15, 64], 16: [11, 52], 8: [8, 23] }[want.length] || [0, 0];
  if (!eb) return '';
  const w = parseInt(want.slice(0, 8), 16) >>> 0, top = want.length === 20 ? parseInt(want.slice(0, 4), 16) : w >>> (31 - eb);
  const e = top & ((1 << eb) - 1), rest = want.slice(want.length === 20 ? 4 : 0).replace(/^./, (d) => (parseInt(d, 16) & (want.length === 20 ? 0xf : 0x7)).toString(16));
  let k = e === (1 << eb) - 1 ? 'n' : e === 0 ? (/^0*$/.test(rest) ? 'z' : 'd') : e === 1 ? 'm' : '';
  const nan = (h) => h.length === 20 && (parseInt(h.slice(0, 4), 16) & 0x7fff) === 0x7fff && !/^80{15}$/i.test(h.slice(4));
  if (ins.length === 2 && nan(ins[0]) && nan(ins[1]) && ins[0].slice(4).toLowerCase() === ins[1].slice(4).toLowerCase()) k += 't';
  void fb;
  return k;
}
/** The (fn, rc, prec) runs of a full sweep. */
function runs() {
  const out = [];
  for (const [fn, [, usesPrec, , once]] of Object.entries(OPS)) {
    for (const rc of once ? ['near_even'] : Object.keys(RC)) for (const prec of usesPrec ? [32, 64, 80] : [80]) out.push({ fn, rc, prec });
  }
  return out;
}

function gen(bin, level, count, seed) {
  const sample = [], tally = [];
  let total = 0, bad = 0;
  for (const { fn, rc, prec } of runs()) {
    const args = ['-level', String(level), ...(count ? ['-n', String(count), '-seed', String(seed)] : []), '-tininessafter', '-exact', `-r${rc}`, `-precision${prec}`, fn];
    const text = execFileSync(bin, args, { maxBuffer: 1 << 30 }).toString();
    const lines = text.split('\n').filter(Boolean);
    let n = 0, f = 0; const byFlags = new Map(), first = [];
    for (const line of lines) {
      const t = line.split(' '), wantFlags = t.pop(), want = t.pop();
      const why = check(fn, rc, prec, t, want, wantFlags);
      n++;
      if (why) { f++; if (first.length < 5) first.push(`${line}  ${why}`); }
      const k = wantFlags + cls(fn, t, want) + (why ? '!' : '');
      if (!byFlags.has(k)) byFlags.set(k, []);
      byFlags.get(k).push(line);
    }
    total += n; bad += f;
    tally.push(`${fn} -r${rc} -precision${prec}: ${n - f}/${n}`);
    if (f) { console.log(`  x ${fn} -r${rc} -precision${prec}: ${f} of ${n} differ`); for (const l of first) console.log(`      ${l}`); }
    // the sample: up to 4 lines of each flags value and class (every mismatch kind among them), then a stride to 24
    const pick = new Set();
    for (const ls of byFlags.values()) for (let i = 0; i < Math.min(4, ls.length); i++) pick.add(ls[Math.floor((i * ls.length) / Math.min(4, ls.length))]);
    for (let i = 0; pick.size < 24 && i < lines.length; i += Math.max(1, Math.floor(lines.length / 24))) pick.add(lines[i]);
    for (const l of pick) sample.push(`${fn} ${rc} ${prec} ${l}`);
  }
  console.log(`f80.js vs SoftFloat 3e (testfloat_gen -level ${level}): ${total - bad}/${total} agree over ${tally.length} runs`);
  return { sample, bad };
}

const argv = process.argv.slice(2), at = argv.indexOf('--gen');
if (at >= 0) {
  const li = argv.indexOf('--level');
  const ni = argv.indexOf('-n'), si = argv.indexOf('--seed');
  const { sample, bad } = gen(argv[at + 1], li >= 0 ? +argv[li + 1] : 1, ni >= 0 ? +argv[ni + 1] : 0, si >= 0 ? +argv[si + 1] : 1);
  if (argv.includes('--write')) {
    writeFileSync(FILE, '# f80.js vs Berkeley SoftFloat 3e (8086-SSE): a sample of testfloat_gen -level 1 -tininessafter -exact\n'
      + '# function rounding precision inputs... result flags (1 inexact 2 underflow 4 overflow 8 infinite 16 invalid)\n'
      + '# regenerate: node tools/f80-vectors.mjs --gen <testfloat_gen> --write\n' + sample.join('\n') + '\n');
    console.log(`wrote ${sample.length} vectors to ${FILE}`);
  }
  process.exitCode = bad ? 1 : 0;
} else {
  const lines = readFileSync(FILE, 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
  let pass = 0; const fails = [];
  for (const line of lines) {
    const t = line.split(' '), [fn, rc, prec] = t, wantFlags = t.pop(), want = t.pop();
    const why = check(fn, rc, +prec, t.slice(3), want, wantFlags);
    if (why) fails.push(`${line}  ${why}`); else pass++;
  }
  console.log(`f80.js vs SoftFloat 3e vectors (tools/f80-vectors.txt): ${pass}/${lines.length} agree`);
  for (const f of fails.slice(0, 20)) console.log('  x ' + f);
  process.exitCode = fails.length ? 1 : 0;
}
