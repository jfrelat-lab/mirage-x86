// test-x64-uc.mjs — check src/cpu64 (the x86-64 user-mode CPU) against two oracles: Unicorn in
// UC_MODE_64 (QEMU 5's TCG) and Rosetta 2 (Apple's translator, an independent lineage).
//
//   node tools/test-x64-uc.mjs                    # gate: replay both committed expectations
//   node tools/test-x64-uc.mjs --stage 3          # only stages 1..3 (see x64-cases.mjs)
//   node tools/test-x64-uc.mjs -k LEA -v          # cases whose name contains LEA, with every failure
//   node tools/test-x64-uc.mjs --three-way        # also list every case in each disagreement class
//   node tools/test-x64-uc.mjs --capture          # regenerate Unicorn's (python3 + `pip install unicorn`)
//   node tools/test-x64-uc.mjs --capture-rosetta  # regenerate Rosetta's (an Apple Silicon Mac, clang)
//
// Each case runs from the same state everywhere (registers, RFLAGS, XMM, MM, a patterned scratch
// area and stack window, FS/GS bases) and stops when RIP reaches the end of the case's bytes.
// Compared: the 16 GPRs, XMM0-15, MM0-7, the arithmetic flags and DF (minus the case's
// architecturally undefined ones), the scratch area, the stack window and the end RIP; the x87 tag
// word against Unicorn only for MMX cases (Rosetta keeps MMX apart from the x87 registers). An x87
// case (stage 12) compares R0-R7 whole, the tags, FSW and FCW with both, Rosetta's by FRSTOR and
// FNSAVE; where Unicorn's x87 is wrong (an empty register, UC_X87_RULES) Rosetta alone. A case an oracle
// could not finish must fault in MIRAGE too. Both expectations are committed, so the gate needs
// neither Python, Unicorn, a Mac nor Rosetta.
//
// Where an oracle is wrong, the case says so (x64-cases.mjs): `hw` holds silicon's values against
// Unicorn, and `hwBy` names what backs them: 'rosetta' (Rosetta agrees, and is checked) or 'sdm'
// (Rosetta is wrong too; the case then carries `rosetta`, the reason it is not compared). A
// `rosetta` note alone means Rosetta is wrong and Unicorn right. A note that no longer matches a
// disagreement fails the gate, so the lists cannot go stale.

import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'fs';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { CPU64, CpuFault, REG_NAMES } from '../src/cpu64/cpu.js';
import { FlatMemory, PageFault } from '../src/cpu64/memory.js';
import { decode } from '../src/cpu64/decode.js';
import { MM0 } from '../src/cpu64/sse.js';
import { f80ToNumber, numberToF80 } from '../src/f80.js';
import { CASES as HAND, LAYOUT, SCRATCH_PATTERN, STACK_PATTERN, ROSETTA_RULES } from './x64-cases.mjs';
import { generateCases, hex64 } from './x64-gen.mjs';
import { REC_CASES, REC_LAYOUT } from './x64-rec-cases.mjs';
import { generateSseCases } from './x64-gen-sse.mjs';
import { generateMmxCases } from './x64-gen-mmx.mjs';
import { generateX87Cases, f80Mem, UC_X87_RULES } from './x64-gen-x87.mjs';
import { generateSse4Cases, UC_SSE4_RULES } from './x64-gen-sse4.mjs';
const UC_RULES = { ...UC_X87_RULES, ...UC_SSE4_RULES };

const HERE = dirname(fileURLToPath(import.meta.url));
const EXPECTED = join(HERE, 'x64-uc-expected.json'), ROSETTA = join(HERE, 'x64-rosetta-expected.json');
const L = LAYOUT;
const args = process.argv.slice(2);
const argv = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const verbose = args.includes('-v');

/** Normalise a case's register values to 16-digit hex strings (numbers may be negative). */
const hexN = (v) => (typeof v === 'number' ? hex64(v) : '0x' + v.replace(/^0x/, '').padStart(16, '0'));
const hexX = (v) => v.replace(/^0x/, '').padStart(32, '0').toLowerCase();
const norm = (c) => {
  const regs = {};
  for (const [k, v] of Object.entries(c.regs || {})) regs[k] = hexN(v);
  const hw = c.hw && Object.fromEntries(Object.entries(c.hw).map(([k, v]) => [k, k === 'fault' || k === 'ftw' ? v : k.startsWith('xmm') ? hexX(v) : hexN(v).slice(2)]));
  const xmm = c.xmm && Object.fromEntries(Object.entries(c.xmm).map(([k, v]) => [k, hexX(v)]));
  const mm = c.mm && Object.fromEntries(Object.entries(c.mm).map(([k, v]) => [k, hexN(v).slice(2)]));
  return { ...c, regs, ...(hw ? { hw } : {}), ...(xmm ? { xmm } : {}), ...(mm ? { mm } : {}) };
};
const CASES = [...HAND, ...generateCases(), ...generateSseCases(), ...generateMmxCases(), ...generateX87Cases(), ...generateX87Cases(0x3d87, 800, true), ...generateSse4Cases()].map(norm);

// The expectations are stored as differences from each case's initial state (registers that
// changed, runs of scratch and stack bytes that changed), which keeps the committed files small.
const hexPattern = (f, n) => Array.from({ length: n }, (_, i) => f(i).toString(16).padStart(2, '0')).join('');
const SCRATCH0 = hexPattern(SCRATCH_PATTERN, L.SCRATCH_LEN), STACK0 = hexPattern(STACK_PATTERN, L.STACK_LEN);
const XMM0 = '0'.repeat(32), MMZ = '0'.repeat(16), FTW0 = 0xff;   // every side starts with MM0-7 loaded: all valid
const initXmmOf = (c) => Array.from({ length: 16 }, (_, i) => (c.xmm && c.xmm[i]) || XMM0);
const initMmOf = (c) => Array.from({ length: 8 }, (_, i) => (c.mm && c.mm[i]) || MMZ);
/**
 * An x87 case's starting state (`fpu`: { cw, top, st: [ST0..] }, x64-gen-x87.mjs): R0-R7 by physical
 * number as 20 hex digits, CW, SW (TOP alone), the full tag word (00 valid, 11 empty) and the abridged one.
 */
const F80Z = '0'.repeat(20);
function fpuState(c) {
  const f = c.fpu, r = Array(8).fill(F80Z); let tag = 0xffff, ftw = 0;
  f.st.forEach((v, i) => { const p = (f.top + i) & 7; r[p] = v; tag &= ~(3 << (2 * p)); ftw |= 1 << p; });
  return { cw: f.cw, sw: f.top << 11, tag, ftw, r };
}
/** The 108 bytes FRSTOR takes (32-bit layout, as in 64-bit mode without REX.W): the environment, then ST0-ST7. */
function frstorImage(c) {
  const s = fpuState(c), w16 = (v) => { const h = v.toString(16).padStart(4, '0'); return h.slice(2) + h.slice(0, 2) + 'ffff'; };
  let img = w16(s.cw) + w16(s.sw) + w16(s.tag) + '00'.repeat(16);
  for (let i = 0; i < 8; i++) img += f80Mem(s.r[(c.fpu.top + i) & 7]);
  return img;
}
/** FNSAVE's 108 bytes (hex) as { fp (physical), fsw, fcw, ftw }. */
function fromFnsave(h) {
  const b = (k) => parseInt(h.slice(2 * k, 2 * k + 2), 16), w = (k) => b(k) | (b(k + 1) << 8);
  const fsw = w(4), top = (fsw >> 11) & 7, tag = w(8), fp = Array(8);
  for (let i = 0; i < 8; i++) { let v = ''; for (let k = 9; k >= 0; k--) v += h.slice(2 * (28 + 10 * i + k), 2 * (28 + 10 * i + k) + 2); fp[(top + i) & 7] = v; }
  let ftw = 0; for (let p = 0; p < 8; p++) if (((tag >> (2 * p)) & 3) !== 3) ftw |= 1 << p;
  return { fp, fsw, fcw: w(0), ftw };
}
/** FSW bits compared: TOP, C3-C0, and the exception flags with SF (not ES and B, which follow from them).
 *  Unicorn (QEMU 5) sets neither the exception flags nor C1 (the rounding direction): against it, TOP, C3 C2 C0. */
const FSWMASK = 0x7f7f, FSWMASK_UC = 0x7d00;

/** The scratch area a case starts from: the pattern, with the case's `init` bytes written over it. */
const scratch0 = (c) => { let s = SCRATCH0; for (const [o, h] of c.init || []) s = s.slice(0, 2 * o) + h + s.slice(2 * o + h.length); return s; };
const initRegs = (c) => Object.fromEntries(REG_NAMES.map((r) => [r, (c.regs[r] || (r === 'rsp' ? hex64(L.RSP0) : '0x0000000000000000')).slice(2)]));
function runs(now, before) {
  const out = [];
  for (let i = 0; i < now.length; i += 2) {
    if (now.slice(i, i + 2) === before.slice(i, i + 2)) continue;
    let j = i; while (j < now.length && now.slice(j, j + 2) !== before.slice(j, j + 2)) j += 2;
    out.push(i / 2, now.slice(i, j)); i = j - 2;
  }
  return out;
}
function unruns(list, before) {
  let s = before;
  for (let k = 0; k < list.length; k += 2) s = s.slice(0, 2 * list[k]) + list[k + 1] + s.slice(2 * list[k] + list[k + 1].length);
  return s;
}
function pack(c, g) {
  if (g.error || g.skip) return g;
  const r0 = initRegs(c), regs = {};
  for (const r of REG_NAMES) if (g.regs[r] !== r0[r]) regs[r] = g.regs[r];
  const x0 = initXmmOf(c), xmm = {};
  for (let i = 0; i < 16; i++) if (g.xmm[i] !== x0[i]) xmm[i] = g.xmm[i];
  const m0 = initMmOf(c), mm = {};
  for (let i = 0; i < 8; i++) if (g.mm[i] !== m0[i]) mm[i] = g.mm[i];
  let x87 = {};
  if (c.fpu) {
    const r0 = fpuState(c).r, fp = {};
    for (let p = 0; p < 8; p++) if (g.fp[p] !== r0[p]) fp[p] = g.fp[p];
    x87 = { fp, fsw: g.fsw, fcw: g.fcw };
  }
  return { regs, ...(Object.keys(xmm).length ? { xmm } : {}), ...(Object.keys(mm).length ? { mm } : {}), ...x87,
    ...(g.ftw !== undefined && g.ftw !== FTW0 ? { ftw: g.ftw } : {}),
    flags: g.flags, mem: runs(g.mem, scratch0(c)), stack: runs(g.stack, STACK0) };
}
function unpack(c, w) {
  if (w.error || w.skip) return w;
  const xmm = initXmmOf(c); for (const [i, v] of Object.entries(w.xmm || {})) xmm[i] = v;
  const mm = initMmOf(c); for (const [i, v] of Object.entries(w.mm || {})) mm[i] = v;
  let x87 = {};
  if (c.fpu) { const fp = [...fpuState(c).r]; for (const [p, v] of Object.entries(w.fp || {})) fp[p] = v; x87 = { fp, fsw: w.fsw, fcw: w.fcw }; }
  return { regs: { ...initRegs(c), ...w.regs }, xmm, mm, ...x87, ftw: w.ftw ?? FTW0, flags: w.flags, mem: unruns(w.mem, scratch0(c)), stack: unruns(w.stack, STACK0) };
}
const save = (file, got) => writeFileSync(file, '[\n' + got.map((g, i) => JSON.stringify({ n: CASES[i].n, ...pack(CASES[i], g) })).join(',\n') + '\n]\n');

if (args.includes('--capture')) {
  const dir = mkdtempSync(join(tmpdir(), 'x64-uc-'));
  const inFile = join(dir, 'cases.json'), outFile = join(dir, 'expected.json'), layout = join(dir, 'layout.json');
  writeFileSync(inFile, JSON.stringify(CASES.map((c) => { const { code, regs, flags, xmm, mm, init } = c; return { code, regs, flags, xmm, mm, init, ...(c.fpu ? { fpu: fpuState(c) } : {}) }; })));
  writeFileSync(layout, JSON.stringify(L));
  console.log(execFileSync('python3', [join(HERE, 'uc-capture64.py'), inFile, outFile, layout]).toString().trim());
  const got = JSON.parse(readFileSync(outFile, 'utf8'));
  save(EXPECTED, got);
  console.log(`wrote ${got.length} expectations -> ${EXPECTED}`);
  process.exit(0);
}

/** A case's instructions, decoded in a line (a loop's body is all there). */
function opsOf(c) {
  const m = { r8: (a) => (a < c.code.length ? c.code[a] : 0) }, ops = [];
  for (let a = 0; a < c.code.length;) { const op = decode(m, a); ops.push(op); a += Math.max(op.len, 1); }
  return ops;
}
/** The ROSETTA_RULES a case falls under (an instruction Rosetta is known to get wrong). */
const rulesOf = (c) => ROSETTA_RULES.filter((rule) => opsOf(c).some(rule.op));
/** A case Rosetta cannot run as written: an FS or GS override (user mode cannot set their bases here). */
const usesSegment = (c) => opsOf(c).some((op) => op.seg);

if (args.includes('--capture-rosetta')) {
  const dir = mkdtempSync(join(tmpdir(), 'x64-rosetta-')), bin = join(dir, 'rosetta-capture64');
  execFileSync('clang', ['-arch', 'x86_64', '-O1', '-Wl,-pagezero_size,0x10000', '-Wl,-no_pie', '-o', bin, join(HERE, 'rosetta-capture64.c')], { stdio: ['ignore', 'ignore', 'ignore'] });
  const run = CASES.map((c) => !usesSegment(c));
  const lines = CASES.filter((_, i) => run[i]).map((c) => {
    const r0 = initRegs(c);
    return [Buffer.from(c.code).toString('hex'), (0x202 | (c.flags || 0)).toString(16), ...REG_NAMES.map((r) => r0[r]),
      ...initXmmOf(c), ...initMmOf(c), scratch0(c), c.fpu ? frstorImage(c) : '-'].join(' ');
  });
  const outLines = execFileSync('arch', ['-x86_64', bin], { input: lines.join('\n') + '\n', maxBuffer: 1 << 30 }).toString().trim().split('\n');
  if (outLines.length !== lines.length) throw new Error(`rosetta: ${outLines.length} results for ${lines.length} cases`);
  let k = 0;
  const got = CASES.map((c, i) => {
    if (!run[i]) return { skip: 'FS/GS base' };
    const t = outLines[k++].split(' ');
    if (t[0] === 'SIG') return { error: `signal ${t[1]} code ${t[2]} trap ${t[3]}`, trap: Number(t[3]) };
    if (t[0] !== 'OK') throw new Error(`rosetta: ${t.slice(0, 3).join(' ')}`);
    const regs = Object.fromEntries(REG_NAMES.map((r, n) => [r, t[3 + n]]));
    const xmm = t.slice(19, 35), mm = t.slice(38, 46);
    const x87 = c.fpu ? fromFnsave(t[48]) : {};
    return { regs, xmm, mm, ...x87, flags: parseInt(t[1], 16) & L.FLAGMASK, mem: t[46], stack: t[47] };
  });
  save(ROSETTA, got);
  console.log(`rosetta (x86-64): captured ${k} cases, ${CASES.length - k} left out (FS/GS) -> ${ROSETTA}`);
  process.exit(0);
}

// ---- the MIRAGE side ----

/** The two regions of LAYOUT as one memory: the six accessors, `write`, and a byte view by address. */
class SplitMemory {
  constructor() { this.lo = new FlatMemory(L.LOW_BASE, L.LOW_SIZE); this.hi = new FlatMemory(L.HIGH_BASE, L.HIGH_SIZE); }
  m(a) { return a >= L.HIGH_BASE ? this.hi : this.lo; }
  r8(a) { return this.m(a).r8(a); } r16(a) { return this.m(a).r16(a); } r32(a) { return this.m(a).r32(a); }
  w8(a, v) { this.m(a).w8(a, v); } w16(a, v) { this.m(a).w16(a, v); } w32(a, v) { this.m(a).w32(a, v); }
  write(a, b) { this.m(a).write(a, b); }
  bytes(a, n) { const m = this.m(a); return m.u8.subarray(a - m.base, a - m.base + n); }
}
const mem = new SplitMemory();
const hexBytes = (a, n) => Buffer.from(mem.bytes(a, n)).toString('hex');
const h32 = (v) => (v >>> 0).toString(16).padStart(8, '0');

/** A register's 20 hex digits as the 80-bit fields, and back. */
const f80Fields = (h) => [parseInt(h.slice(0, 1), 16) >> 3, parseInt(h.slice(0, 4), 16) & 0x7fff, parseInt(h.slice(4, 12), 16), parseInt(h.slice(12), 16)];
const f80Hex = ([s, e, hi, lo]) => ((s << 15) | e).toString(16).padStart(4, '0') + h32(hi) + h32(lo);

/** Run a case in cpu64; `x87` the CPU's x87 model ('exact' for the oracle gate, 'double' for its own check). */
function runMirage(c, x87 = 'exact', engine = 'interp') {
  for (let i = 0; i < L.SCRATCH_LEN; i++) mem.w8(L.SCRATCH + i, SCRATCH_PATTERN(i));
  for (const [o, h] of c.init || []) mem.write(L.SCRATCH + o, Buffer.from(h, 'hex'));
  for (let i = 0; i < L.STACK_LEN; i++) mem.w8(L.STACK_LO + i, STACK_PATTERN(i));
  mem.bytes(L.CODE, 256).fill(0);
  mem.write(L.CODE, c.code);
  const cpu = new CPU64(mem, { x87, engine, hot: 1 });                 // each case runs once: compiled at once
  for (let n = 0; n < 16; n++) {
    const s = c.regs[REG_NAMES[n]];
    if (s) { cpu.rl[n] = parseInt(s.slice(-8), 16) | 0; cpu.rh[n] = parseInt(s.slice(-16, -8), 16) | 0; }
  }
  if (!c.regs.rsp) cpu.set64(4, L.RSP0);
  cpu.fsBase = L.FS_BASE; cpu.gsBase = L.GS_BASE;
  cpu.flags = 0x202 | (c.flags || 0);
  for (const [i, h] of Object.entries(c.xmm || {})) for (let k = 0; k < 4; k++) cpu.x32[i * 4 + k] = parseInt(h.slice(24 - 8 * k, 32 - 8 * k), 16) | 0;
  // The oracles start from MM0-7 loaded by MOVQ: TOP 0, every tag valid, exponents all ones.
  const m0 = initMmOf(c);
  for (let i = 0; i < 8; i++) { const o = (MM0 + i) * 4; cpu.x32[o] = parseInt(m0[i].slice(8), 16) | 0; cpu.x32[o + 1] = parseInt(m0[i].slice(0, 8), 16) | 0; cpu.x32[o + 2] = 0xffff; }
  cpu.ftw = FTW0;
  if (c.fpu) {                                       // an x87 case: R0-R7 whole, CW, TOP, the tags
    const s = fpuState(c);
    for (let p = 0; p < 8; p++) { const o = (MM0 + p) * 4, h = s.r[p]; cpu.x32[o] = parseInt(h.slice(12), 16) | 0; cpu.x32[o + 1] = parseInt(h.slice(4, 12), 16) | 0; cpu.x32[o + 2] = parseInt(h.slice(0, 4), 16); }
    cpu.ftw = s.ftw; cpu.fsw = s.sw; cpu.fcw = s.cw;
    if (x87 === 'double') for (let p = 0; p < 8; p++) cpu.fpr[p] = f80ToNumber(...f80Fields(s.r[p]));
  }
  cpu.rip = L.CODE;
  const end = L.CODE + c.code.length;
  let fault = null;
  try { cpu.run(end, L.MAX_STEPS); }
  catch (e) { if (e instanceof CpuFault || e instanceof PageFault) fault = e; else throw e; }
  const regs = {};
  for (let n = 0; n < 16; n++) regs[REG_NAMES[n]] = h32(cpu.rh[n]) + h32(cpu.rl[n]);
  const xmm = [], mm = [], exp = [];
  for (let i = 0; i < 16; i++) { let h = ''; for (let k = 3; k >= 0; k--) h += h32(cpu.x32[i * 4 + k]); xmm.push(h); }
  for (let i = 0; i < 8; i++) { const o = (MM0 + i) * 4; mm.push(h32(cpu.x32[o + 1]) + h32(cpu.x32[o])); exp.push(cpu.x32[o + 2] & 0xffff); }
  const fp = x87 === 'double' ? [...cpu.fpr].map((v) => f80Hex(numberToF80(v))) : mm.map((m, i) => exp[i].toString(16).padStart(4, '0') + m);
  return { fault, regs, xmm, mm, exp, fp, ftw: cpu.ftw, fsw: cpu.fsw, fcw: cpu.fcw, flags: cpu.flags & L.FLAGMASK, rip: cpu.rip, end,
    mem: hexBytes(L.SCRATCH, L.SCRATCH_LEN), stack: hexBytes(L.STACK_LO, L.STACK_LEN) };
}

for (const f of [EXPECTED, ROSETTA]) if (!existsSync(f)) { console.error(`no ${f}: re-run --capture / --capture-rosetta`); process.exit(2); }
const want = JSON.parse(readFileSync(EXPECTED, 'utf8')), wantR = JSON.parse(readFileSync(ROSETTA, 'utf8'));
for (const [w, how] of [[want, '--capture'], [wantR, '--capture-rosetta']]) {
  if (w.length !== CASES.length) { console.error(`case count changed (${CASES.length} vs ${w.length}): re-run ${how}`); process.exit(2); }
  for (let i = 0; i < w.length; i++) if (w[i].n !== CASES[i].n) { console.error(`case ${i} renamed (${CASES[i].n} vs ${w[i].n}): re-run ${how}`); process.exit(2); }
}

const faultVector = (f) => (f instanceof PageFault ? 14 : f.vector);
/** Unicorn names an exception only by class: INSN_INVALID is #UD; EXCEPTION is the rest. Rosetta gives the trap number. */
const oracleVector = (w) => (w.trap !== undefined ? w.trap : /INSN_INVALID/.test(w.error) ? 6 : -1);
const firstDiff = (a, b) => { for (let i = 0; i < a.length; i += 2) if (a.slice(i, i + 2) !== b.slice(i, i + 2)) return i / 2; return -1; };

/** Differences between MIRAGE's end state `g` and an oracle's `w`, with silicon's `hw` values (or none) over it. */
function compare(c, g, w, hw, ftw, ignore = []) {
  const diffs = [];
  if (w.error && hw && hw.fault === undefined) {
    // The oracle raised where silicon does not (CMPPS with imm8 >= 8: QEMU 5's #UD); only the
    // silicon values given in `hw` can be checked.
    if (g.fault) diffs.push(`mirage faulted: ${g.fault.message}`);
    for (const [k, v] of Object.entries(hw)) {
      const got = k.startsWith('xmm') ? g.xmm[Number(k.slice(3))] : k.startsWith('mm') ? g.mm[Number(k.slice(2))] : k.startsWith('fp') ? g.fp[Number(k.slice(2))]
        : k === 'ftw' ? g.ftw : k === 'fsw' ? g.fsw & FSWMASK : g.regs[k];
      if (got !== v) diffs.push(`${k}=${got} want ${v} (silicon)`);
    }
  } else if (w.error) {
    const vec = oracleVector(w);
    if (!g.fault) diffs.push(`oracle faulted (${w.error}), mirage did not`);
    else if (vec >= 0 && faultVector(g.fault) !== vec) diffs.push(`mirage raised ${g.fault.message}, oracle ${w.error}`);
    if (c.fault === false) diffs.push('declared not to fault');
  } else if (hw && hw.fault !== undefined) {
    // Silicon faults where the oracle does not (a misaligned MOVDQA: QEMU 5 never checks): the
    // oracle's end state is not wanted, the fault is.
    if (!g.fault || faultVector(g.fault) !== hw.fault) diffs.push(`silicon raises vector ${hw.fault}, mirage ${g.fault ? g.fault.message : 'did not'}`);
  } else if (g.fault) diffs.push(`mirage faulted: ${g.fault.message}`);
  else {
    if (c.fault) diffs.push('declared to fault, oracle did not');
    if (!ignore.includes('regs')) for (const r of REG_NAMES) { const v = (hw && hw[r]) || w.regs[r]; if (g.regs[r] !== v) diffs.push(`${r}=${g.regs[r]} want ${v}`); }
    for (let x = 0; x < 16; x++) { const v = (hw && hw['xmm' + x]) || w.xmm[x]; if (g.xmm[x] !== v) diffs.push(`xmm${x}=${g.xmm[x]} want ${v}`); }
    // An x87 case is compared on R0-R7 whole; Rosetta's MM registers are not the x87 ones (they are not aliased there).
    if (!c.fpu || ftw) for (let x = 0; x < 8; x++) { const v = (hw && hw['mm' + x]) || w.mm[x]; if (g.mm[x] !== v) diffs.push(`mm${x}=${g.mm[x]} want ${v}`); }
    if (ftw || c.fpu) { const v = hw && hw.ftw !== undefined ? hw.ftw : w.ftw; if (g.ftw !== v) diffs.push(`ftw=${g.ftw.toString(16)} want ${v.toString(16)}`); }
    if (c.fpu) {
      // Rosetta's FNSAVE writes the indefinite for an empty register, whatever it held: only the tags are compared there.
      for (let p = 0; p < 8; p++) {
        if (!ftw && !((w.ftw >> p) & 1)) continue;
        const v = (hw && hw['fp' + p]) || w.fp[p]; if (g.fp[p] !== v) diffs.push(`R${p}=${g.fp[p]} want ${v}`);
      }
      const m = ftw ? FSWMASK_UC : FSWMASK, sw = hw && hw.fsw !== undefined ? hw.fsw & m : w.fsw & m;   // ftw: the Unicorn side
      if ((g.fsw & m) !== sw) diffs.push(`fsw=${(g.fsw & m).toString(16)} want ${sw.toString(16)}`);
      if (g.fcw !== w.fcw) diffs.push(`fcw=${g.fcw.toString(16)} want ${w.fcw.toString(16)}`);
    }
    const mask = L.FLAGMASK & ~(c.undef || 0);
    if (!ignore.includes('flags') && (g.flags & mask) !== (w.flags & mask)) diffs.push(`flags=${(g.flags & mask).toString(16)} want ${(w.flags & mask).toString(16)}`);
    let k = firstDiff(g.mem, w.mem); if (k >= 0) diffs.push(`scratch[+0x${k.toString(16)}]=${g.mem.slice(2 * k, 2 * k + 2)} want ${w.mem.slice(2 * k, 2 * k + 2)}`);
    k = firstDiff(g.stack, w.stack); if (k >= 0) diffs.push(`stack[RSP0-0x${(0x200 - k).toString(16)}]=${g.stack.slice(2 * k, 2 * k + 2)} want ${w.stack.slice(2 * k, 2 * k + 2)}`);
    if (g.rip !== g.end) diffs.push(`rip=${g.rip.toString(16)} want ${g.end.toString(16)}`);
  }
  return diffs;
}

/** A case's end state as one comparable string, for the three-way table (no overrides applied). */
function keyOf(c, s, isMirage) {
  if (isMirage ? s.fault : s.error) return 'fault';
  if (isMirage && s.rip !== s.end) return 'stray';
  const x87 = c.fpu ? [s.fp.map((v, p) => ((s.ftw >> p) & 1 ? v : 'empty')).join(), s.fsw & FSWMASK_UC, s.ftw, s.fcw] : [s.mm.join()];
  return [REG_NAMES.map((r) => s.regs[r]).join(), s.xmm.join(), ...x87, s.flags & L.FLAGMASK & ~(c.undef || 0), s.mem, s.stack].join('|');
}

const stageMax = Number(argv('--stage') || 99), filter = argv('-k');
let pass = 0, ran = 0, faults = 0, ucTagCases = 0;
const ucRuleCases = new Map(), ucRuleHits = new Map();   // UC_X87_RULES: cases under each, and those where Unicorn does differ
const fails = [], perStage = {}, ruleHits = new Map();
const CLASSES = ['all three agree', 'Unicorn alone differs', 'Rosetta alone differs', 'cpu64 alone differs', 'all three differ', 'Rosetta cannot run it (FS/GS)'];
const three = Object.fromEntries(CLASSES.map((k) => [k, []]));
for (let i = 0; i < CASES.length; i++) {
  const c = CASES[i];
  if ((c.s || 1) > stageMax || (filter && !c.n.includes(filter))) continue;
  ran++;
  const st = (perStage[c.s] ||= { pass: 0, fail: 0 });
  const w = unpack(c, want[i]), r = unpack(c, wantR[i]), g = runMirage(c);
  // An x87 case on an empty register (x64-gen-x87.mjs emptyRegs): Unicorn ignores the tag word (no
  // stack underflow or overflow, no tag set by a write); Rosetta, which checks them, is the oracle there.
  if (c.emptyRegs) ucTagCases++;
  // A case under UC_X87_RULES (an x87 helper QEMU 5.0 gets wrong): Rosetta is the oracle there too.
  if (c.ucWrong) {
    ucRuleCases.set(c.ucWrong, (ucRuleCases.get(c.ucWrong) || 0) + 1);
    if (compare(c, g, w, null, true).length) ucRuleHits.set(c.ucWrong, (ucRuleHits.get(c.ucWrong) || 0) + 1);
  }
  const diffs = c.emptyRegs || c.ucWrong ? [] : compare(c, g, w, c.hw, true).map((d) => 'unicorn: ' + d);
  if (w.error && g.fault) faults++;

  // Rosetta: compared unless the case records why it is wrong there.
  if (c.hw && !['rosetta', 'sdm'].includes(c.hwBy)) diffs.push(`hw override without hwBy ('rosetta' or 'sdm')`);
  // An 'sdm' override needs to say why Rosetta is not the evidence: `rosetta` (it is wrong) or
  // `rosettaBlind` (it agrees, but cannot tell; it is still compared). The x87 tag
  // word needs neither: Rosetta does not model it (it keeps MMX apart from the x87 registers).
  const rosettaBlind = c.rosettaBlind || (c.hw && Object.keys(c.hw).every((k) => k === 'ftw'));
  if (c.hwBy === 'sdm' && !c.rosetta && !rosettaBlind) diffs.push(`hwBy 'sdm' needs a 'rosetta' note (why Rosetta is not the evidence)`);
  if (!r.skip) {
    const rules = c.rosetta ? [] : rulesOf(c);
    for (const rule of rules) ruleHits.set(rule, (ruleHits.get(rule) || 0) + 1);
    const rd = compare(c, g, r, null, false, rules.flatMap((rule) => rule.ignore));
    if (c.rosetta) { if (!rd.length) diffs.push(`stale 'rosetta' note: Rosetta now agrees with cpu64`); }
    else diffs.push(...rd.map((d) => 'rosetta: ' + d));
  }
  if (c.hw && !compare(c, g, w, null, true).length) diffs.push(`stale 'hw' override: Unicorn agrees with cpu64`);

  // The three-way table, on the raw results.
  const km = keyOf(c, g, true), ku = keyOf(c, w, false);
  let cls;
  if (r.skip) cls = CLASSES[5];
  else {
    const kr = keyOf(c, r, false);
    cls = km === ku && ku === kr ? CLASSES[0] : km === kr ? CLASSES[1] : km === ku ? CLASSES[2] : ku === kr ? CLASSES[3] : CLASSES[4];
  }
  three[cls].push(c);

  if (diffs.length) { st.fail++; fails.push(`${c.n} [${c.code.map((b) => b.toString(16).padStart(2, '0')).join(' ')}]: ${diffs.join(', ')}`); }
  else { st.pass++; pass++; }
}

// ---- oracle-free checks ----

const selfTest = (name, ok, why) => { ran++; if (ok) pass++; else fails.push(`${name}: ${why}`); };
// Self-modifying code: the decode cache must drop an instruction whose bytes a store rewrites, and
// the store must be the CPU's own (no flushCode). The loop runs MOV EAX,1 twice and rewrites its
// immediate to 7 in between: RBX = 1 + 7. A stale cache gives 2. The same bytes are an oracle case
// too ('SMC: ...'); this one also checks that the cache was in use and was invalidated.
if (!filter || 'SMC self-test'.includes(filter)) {
  const code = [0xb8, 1, 0, 0, 0, 0x48, 0x01, 0xc3, 0xc7, 0x05, 0xef, 0xff, 0xff, 0xff, 7, 0, 0, 0, 0xff, 0xc1, 0x83, 0xf9, 0x02, 0x75, 0xe7];
  mem.bytes(L.CODE, 256).fill(0);
  mem.write(L.CODE, code);
  const cpu = new CPU64(mem);
  cpu.set64(4, L.RSP0); cpu.rip = L.CODE;
  const n = cpu.run(L.CODE + code.length, 100);
  selfTest('SMC self-test', cpu.rl[3] === 8 && n === 12 && cpu.cache.size > 0, `rbx=${cpu.rl[3]} (want 8), ${n} instructions (want 12), ${cpu.cache.size} cached`);
  // A store that lands in a decoded page but not on an instruction drops the page (re-decoded, same result).
  const cpu2 = new CPU64(mem);
  cpu2.set64(4, L.RSP0); cpu2.rip = L.CODE; cpu2.run(L.CODE + 5, 1);
  const before = cpu2.cache.size;
  cpu2.wr(L.CODE + 0x800, 32, 0, 0);
  selfTest('SMC self-test', before === 1 && cpu2.cache.size === 0, `a store into a decoded page left ${cpu2.cache.size} of ${before} ops`);
}
// The x87 side of MMX that neither oracle shows (Unicorn leaves the exponent alone, Rosetta keeps
// MMX apart from x87; SDM vol. 1, 9.5.1): writing MMi sets bits 79:64 of R_i to ones, TOP becomes 0,
// EMMS empties every tag. The CPU starts in FNINIT's state.
if (!filter || 'MMX x87 self-test'.includes(filter)) {
  const fresh = new CPU64(mem);
  selfTest('MMX x87 self-test', fresh.ftw === 0 && fresh.fsw === 0 && fresh.fcw === 0x37f, `power-on x87 state fcw=${fresh.fcw} fsw=${fresh.fsw} ftw=${fresh.ftw}, want FNINIT's`);
  const c = norm({ n: 'x87', code: [0x0f, 0xfc, 0xc1, 0x0f, 0x7f, 0xd3], regs: {}, mm: { 1: '0x0101010101010101' } });   // PADDB MM0,MM1; MOVQ MM3,MM2
  const g = runMirage({ ...c, fsw0: 0 });
  selfTest('MMX x87 self-test', g.exp[0] === 0xffff && g.exp[3] === 0xffff && g.ftw === 0xff && (g.fsw & 0x3800) === 0, `exponents ${g.exp.map((e) => e.toString(16))}, ftw ${g.ftw.toString(16)}, fsw ${g.fsw.toString(16)}`);
  const cpu = new CPU64(mem);
  mem.bytes(L.CODE, 256).fill(0); mem.write(L.CODE, [0x0f, 0x6f, 0xc1, 0x0f, 0x77]);
  cpu.fsw = 0x3800; cpu.rip = L.CODE; cpu.set64(4, L.RSP0); cpu.run(L.CODE + 3, 10);
  const afterMovq = [cpu.ftw, cpu.fsw];
  cpu.run(L.CODE + 5, 10);
  selfTest('MMX x87 self-test', afterMovq[0] === 0xff && afterMovq[1] === 0 && cpu.ftw === 0, `MOVQ left ftw=${afterMovq[0].toString(16)} fsw=${afterMovq[1].toString(16)}, EMMS left ftw=${cpu.ftw.toString(16)}`);
}

// ---- the double x87 model (cpu64's default, x87d.js) against Rosetta ----
// The x87 cases whose operands are all doubles (every stack value and an m80 operand exactly
// representable, nothing empty) run again in the double model and are compared with Rosetta's end
// state, as doubles: a register within one double ulp of the oracle's value rounded to the nearest
// double; TOP, the tags, C0 C2 C3, ZE and EFLAGS exactly; the scratch area and the other registers
// byte for byte. A difference beyond that must fall under one of DBL_DEVIATIONS, the deviations the
// double model accepts (docs/notes/x86-64.md), or the gate fails; each must still be seen.
const isDouble80 = (h) => {
  const [, e, hi, lo] = f80Fields(h);
  if (e === 0x7fff) return true;
  if (e === 0) return !hi && !lo;
  return e - 16383 >= -1022 && e - 16383 <= 1023 && (hi & 0x80000000) !== 0 && (lo & 0x7ff) === 0;
};
const DBL_DEVIATIONS = {
  range: 'an intermediate beyond double\'s exponent range, which 80 bits still hold (∞ or 0 where silicon gets the value back)',
  rc: 'RC is not applied to arithmetic or FST: round to nearest (the sign of an exact zero, a float store)',
  nan: 'a NaN keeps the host\'s sign and payload (stored to memory)',
};
const dbl = { cases: 0, exact: 0, ulp: 0, dev: new Map() }, dblFails = [];
if (!filter || 'x87 double'.includes(filter)) {
  const dv = new DataView(new ArrayBuffer(8));
  /** Distance in double ulps (same sign, finite), Infinity otherwise. */
  const ulps = (a, b) => {
    if (Math.sign(a) !== Math.sign(b) || !Number.isFinite(a) || !Number.isFinite(b)) return Infinity;
    dv.setFloat64(0, Math.abs(a)); const ah = dv.getUint32(0), al = dv.getUint32(4);
    dv.setFloat64(0, Math.abs(b)); return Math.abs((ah - dv.getUint32(0)) * 4294967296 + (al - dv.getUint32(4)));
  };
  const outOfRange = (h) => { const [, e, hi, lo] = f80Fields(h); return e !== 0x7fff && (e || hi || lo) && (e - 16383 < -1022 || e - 16383 > 1023); };
  for (let i = 0; i < CASES.length; i++) {
    const c = CASES[i];
    if (c.s !== 12 || !c.fpu || c.emptyRegs || !c.fpu.st.every(isDouble80)) continue;
    if (/^FLD m80/.test(c.n) && c.init && !isDouble80(c.init[0][1].match(/../g).reverse().join(''))) continue;
    const r = unpack(c, wantR[i]);
    if (r.skip || r.error) continue;
    dbl.cases++;
    const g = runMirage(c, 'double');
    const diffs = [], kinds = new Set();
    const rc = ((c.fpu.cw >> 10) & 3) !== 0, pc24 = ((c.fpu.cw >> 8) & 3) === 0;
    let ulp = false;
    for (let p = 0; p < 8; p++) {
      if (!((r.ftw >> p) & 1)) continue;
      const want = f80ToNumber(...f80Fields(r.fp[p])), got = g.fp[p] && f80ToNumber(...f80Fields(g.fp[p]));
      if (Object.is(want, got) || (want !== want && got !== got)) continue;
      if (outOfRange(r.fp[p]) || ((got === 0 || !Number.isFinite(got)) && got === got && want !== 0 && Number.isFinite(want))) { kinds.add('range'); diffs.push(`R${p}=${got} want ${want} (range)`); continue; }
      else if (ulps(want, got) <= 1) { ulp = true; continue; }
      if (rc && ((want === 0 && got === 0) || ulps(want, got) <= (pc24 ? 2 ** 29 : 1))) diffs.push(`~R${p}=${got} want ${want}`);   // a zero's sign, an ulp at PC
      else diffs.push(`R${p}=${got} want ${want}`);
    }
    if (g.ftw !== r.ftw) diffs.push(`ftw=${g.ftw.toString(16)} want ${r.ftw.toString(16)}`);
    if ((g.fsw & 0x7d04) !== (r.fsw & 0x7d04)) diffs.push(`fsw=${(g.fsw & 0x7d04).toString(16)} want ${(r.fsw & 0x7d04).toString(16)}`);
    if (g.fcw !== r.fcw) diffs.push(`fcw=${g.fcw.toString(16)} want ${r.fcw.toString(16)}`);
    if ((g.flags & L.FLAGMASK) !== (r.flags & L.FLAGMASK)) diffs.push(`flags=${g.flags.toString(16)} want ${r.flags.toString(16)}`);
    for (const n of REG_NAMES) if (g.regs[n] !== r.regs[n]) { diffs.push(`${n}=${g.regs[n]} want ${r.regs[n]}`); kinds.add('regs'); }
    const k = firstDiff(g.mem, r.mem);
    if (k >= 0) { diffs.push(`scratch[+0x${k.toString(16)}]=${g.mem.slice(2 * k, 2 * k + 2)} want ${r.mem.slice(2 * k, 2 * k + 2)}`); kinds.add('mem'); }
    if (!diffs.length && !kinds.size) { if (ulp) dbl.ulp++; else dbl.exact++; continue; }
    // Which accepted deviation explains it (narrowly: a deviation excuses only what it causes).
    const st0nan = f80Fields(c.fpu.st[0] || F80Z)[1] === 0x7fff && !/^(7fff|ffff)80000000000{8}$/.test(c.fpu.st[0]);
    let dev = null;
    if (kinds.has('range') || r.fp.some((h, p) => ((r.ftw >> p) & 1) && outOfRange(h))) dev = 'range';
    else if (rc && diffs.every((d) => /^(scratch|~R)/.test(d))) dev = 'rc';
    else if (st0nan && diffs.every((d) => /^scratch/.test(d))) dev = 'nan';
    if (dev) dbl.dev.set(dev, (dbl.dev.get(dev) || 0) + 1);
    else dblFails.push(`${c.n} [${c.code.map((b) => b.toString(16).padStart(2, '0')).join(' ')}] (double): ${diffs.join(', ')}`);
  }
  ran++;
  if (!dblFails.length) pass++;
  fails.push(...dblFails);
  if (!filter && stageMax >= 12) for (const k of Object.keys(DBL_DEVIATIONS)) if (!dbl.dev.get(k)) fails.push(`stale DBL_DEVIATIONS.${k}: no case needs it`);
}

// ---- the recompiler (src/cpu64/rec.js) against the interpreter, on every case ----
// Each case again with engine 'rec': its end state must be the interpreter's, field for field (the
// interpreter's is the one checked against the oracles above), a fault included (kind, message, RIP).
// Then each case once more on both engines with TEST R11,R11 after it: the case's own flags are dead
// there, so the recompiler takes its flag-free paths, which a case alone (flags live at its end) does not.
const rec = { cases: 0, same: 0 }, recFails = [];
const KILL = [0x4d, 0x85, 0xdb];                                 // TEST R11,R11: writes every arithmetic flag, reads none
{
  const key = (g) => JSON.stringify({ ...g, fault: g.fault && `${g.fault.constructor.name}: ${g.fault.message}` });
  for (const c of CASES) {
    if ((c.s || 1) > stageMax || (filter && !c.n.includes(filter))) continue;
    for (const [cc, tag] of [[c, 'rec'], [{ ...c, code: [...c.code, ...KILL] }, 'rec, flags dead']]) {
      rec.cases++;
      const a = key(runMirage(cc)), b = key(runMirage(cc, 'exact', 'rec'));
      if (a === b) { rec.same++; continue; }
      const ga = JSON.parse(a), gb = JSON.parse(b), d = Object.keys(ga).filter((k) => JSON.stringify(ga[k]) !== JSON.stringify(gb[k]));
      recFails.push(`${c.n} [${c.code.map((x) => x.toString(16).padStart(2, '0')).join(' ')}] (${tag}): ${d.map((k) => `${k}=${JSON.stringify(gb[k]).slice(0, 80)} want ${JSON.stringify(ga[k]).slice(0, 80)}`).join(', ')}`);
    }
  }
  // Oracle-free: a block that chains to a block on the next page and rewrites it there, three turns
  // (the chained exit must not reach the dropped block). EDX ends 3 + 2 + 1.
  {
    const le = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
    const code = new Array(0x100f).fill(0);
    [0xb9, 3, 0, 0, 0, 0x88, 0x0d, ...le(0x1001 - 11), 0xe9, ...le(0x1000 - 16)].forEach((b, i) => { code[i] = b; });
    [0xb8, 0x10, 0, 0, 0, 0x01, 0xc2, 0xff, 0xc9, 0x0f, 0x85, ...le(5 - 0x100f)].forEach((b, i) => { code[0x1000 + i] = b; });
    const c = { n: 'rec: a chained exit into a block a store on another page dropped', code, regs: {} };
    rec.cases++;
    const a = runMirage(c), b = runMirage(c, 'exact', 'rec');
    if (key(a) === key(b) && a.regs.rdx === '0000000000000006') rec.same++;
    else recFails.push(`${c.n}: rdx ${b.regs.rdx} want ${a.regs.rdx} (6)`);
  }
  // Oracle-free: the recompiler's REP MOVS/STOS fast path (rec.js strOp), which needs a memory that
  // gives its bytes (u8, p) as LxMemory does; SplitMemory does not, so these run on one FlatMemory,
  // on both engines, and end in the same registers, flags, fault and memory, byte for byte.
  {
    const { BASE, SIZE } = REC_LAYOUT;
    const runRep = (t, engine) => {
      const size = t.size || SIZE, fm = new FlatMemory(BASE, size);
      for (let i = 0; i < size; i++) fm.u8[i] = (i * 7 + (i >> 8)) & 0xff;
      fm.write(BASE, t.code);
      const cpu = new CPU64(fm, { engine, hot: 1 });
      for (const [n, v] of Object.entries(t.regs)) { const [l, h] = Array.isArray(v) ? v : [v % 4294967296, Math.floor(v / 4294967296)]; cpu.rl[n] = l | 0; cpu.rh[n] = h | 0; }
      cpu.flags = 0x202; cpu.fsBase = BASE + 0x1000; cpu.rip = BASE; if (t.x0) t.x0.forEach((v, i) => { cpu.x32[i] = v; }); if (t.x1) t.x1.forEach((v, i) => { cpu.x32[4 + i] = v; });
      let fault = null;
      try { cpu.run(BASE + t.code.length, 1e6); } catch (e) { if (e instanceof CpuFault || e instanceof PageFault) fault = e.message; else throw e; }
      return { rip: cpu.rip, rl: [...cpu.rl], rh: [...cpu.rh], flags: cpu.flags, xmm: [...cpu.x32.slice(0, 64)], fault, mem: Buffer.from(fm.u8).toString('base64') };
    };
    for (const t of REC_CASES) {
      rec.cases++;
      const a = runRep(t, 'interp'), b = runRep(t, 'rec');
      const d = Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
      for (const [r, lo, hi] of t.wants || (t.want ? [t.want] : [])) if (a.rl[r] !== lo || (hi !== undefined && a.rh[r] !== hi)) d.push(`r${r} ${a.rh[r]}:${a.rl[r]} (interpreter) want ${hi ?? '*'}:${lo}`);
      if (!d.length) rec.same++;
      else recFails.push(`rec hand: ${t.n}: ${d.map((k) => (k === 'mem' ? 'memory differs' : !(k in a) ? k : `${k}=${JSON.stringify(b[k]).slice(0, 80)} want ${JSON.stringify(a[k]).slice(0, 80)}`)).join(', ')}`);
    }
  }
  ran++;
  if (!recFails.length) pass++;
  fails.push(...recFails);
}

// A Unicorn rule that no longer catches a disagreement is stale (only checked on a full stage-12 run).
if (!filter && stageMax >= 13) for (const k of Object.keys(UC_RULES)) if (!ucRuleHits.get(k)) fails.push(`stale UC rule ${k}: Unicorn agrees with cpu64 on all ${ucRuleCases.get(k) || 0} of its cases`);

console.log(`\ncpu64 vs unicorn and rosetta (x86-64): ${pass}/${ran} passed, ${fails.length} failed (${faults} faults matched)`);
for (const [s, v] of Object.entries(perStage)) console.log(`  stage ${s}: ${v.pass} passed${v.fail ? `, ${v.fail} failed` : ''}`);
console.log('\nThree-way agreement (raw results, before any override):');
for (const k of CLASSES) console.log(`  ${String(three[k].length).padStart(5)}  ${k}`);
console.log(`\nUnicorn not compared: ${ucTagCases} x87 cases on an empty register or a full stack (Unicorn ignores the tag word; Rosetta checked)`);
for (const [k, n] of ucRuleCases) console.log(`  ${String(n).padStart(5)}  ${UC_RULES[k].why} (Unicorn differs on ${ucRuleHits.get(k) || 0}; Rosetta checked)`);
if (dbl.cases) {
  console.log(`\nThe double x87 model (x87d.js, the default) on ${dbl.cases} x87 cases with double operands, against Rosetta: ${dbl.exact} identical, ${dbl.ulp} within one double ulp, ${dblFails.length} failed`);
  for (const [k, n] of dbl.dev) console.log(`  ${String(n).padStart(5)}  ${DBL_DEVIATIONS[k]}`);
}
console.log(`\nThe recompiler (rec.js) against the interpreter: ${rec.same}/${rec.cases} runs end in the same state (each case alone, and with its flags dead)`);
console.log('\nRosetta rules (x64-cases.mjs ROSETTA_RULES), applied:');
for (const [rule, k] of ruleHits) console.log(`  ${String(k).padStart(5)}  ${rule.why} (${rule.ignore.join(', ')} not compared with Rosetta)`);
const listAll = args.includes('--three-way');
for (const k of CLASSES.slice(1, 5)) {
  if (!three[k].length) continue;
  console.log(`\n  ${k}:`);
  for (const c of listAll ? three[k] : three[k].slice(0, 12)) {
    const rules = rulesOf(c).map((rule) => rule.why).join('; ');
    const why = c.hw ? `hw by ${c.hwBy}` + (c.rosetta ? `; rosetta: ${c.rosetta}` : c.rosettaBlind ? `; rosetta cannot tell: ${c.rosettaBlind}` : '') : c.rosetta ? `rosetta: ${c.rosetta}` : rules ? `rule: ${rules}` : 'no note';
    console.log(`    ${c.n}  (${why})`);
  }
  if (!listAll && three[k].length > 12) console.log(`    ... ${three[k].length - 12} more (--three-way)`);
}
if (fails.length) {
  console.log('\nFailures:');
  for (const f of verbose ? fails : fails.slice(0, 40)) console.log('  x ' + f);
  if (!verbose && fails.length > 40) console.log(`  ... ${fails.length - 40} more (-v)`);
  process.exit(1);
}
console.log('\nall green');
