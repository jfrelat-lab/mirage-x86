// test-x64-uc.mjs — check src/cpu64 (the x86-64 user-mode CPU) against Unicorn in UC_MODE_64.
//
//   node tools/test-x64-uc.mjs                 # gate: replay the committed expectations
//   node tools/test-x64-uc.mjs --stage 3       # only stages 1..3 (see x64-cases.mjs)
//   node tools/test-x64-uc.mjs -k LEA -v       # cases whose name contains LEA, with every failure
//   node tools/test-x64-uc.mjs --capture       # regenerate (needs python3 + `pip install unicorn`)
//
// Each case runs from the same state on both sides (registers, RFLAGS, a patterned scratch area and
// stack window, FS/GS bases) and both stop when RIP reaches the end of the case's bytes. Compared:
// the 16 GPRs, the arithmetic flags and DF (minus the case's architecturally undefined ones), the
// scratch area, the stack window and the end RIP. A case the oracle could not finish (an exception:
// #DE, #UD) must fault in MIRAGE too. The expectations are committed, like the 32-bit gate's
// (test-x86-uc.mjs), so this needs neither Python nor Unicorn.

import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'fs';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { CPU64, CpuFault, REG_NAMES } from '../src/cpu64/cpu.js';
import { FlatMemory, PageFault } from '../src/cpu64/memory.js';
import { CASES as HAND, LAYOUT, SCRATCH_PATTERN, STACK_PATTERN } from './x64-cases.mjs';
import { generateCases, hex64 } from './x64-gen.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const EXPECTED = join(HERE, 'x64-uc-expected.json');
const L = LAYOUT;
const args = process.argv.slice(2);
const argv = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const verbose = args.includes('-v');

/** Normalise a case's register values to 16-digit hex strings (numbers may be negative). */
const hexN = (v) => (typeof v === 'number' ? hex64(v) : '0x' + v.replace(/^0x/, '').padStart(16, '0'));
const norm = (c) => {
  const regs = {};
  for (const [k, v] of Object.entries(c.regs || {})) regs[k] = hexN(v);
  const hw = c.hw && Object.fromEntries(Object.entries(c.hw).map(([k, v]) => [k, hexN(v).slice(2)]));
  return { ...c, regs, ...(hw ? { hw } : {}) };
};
const CASES = [...HAND, ...generateCases()].map(norm);

// The expectations are stored as differences from each case's initial state (registers that
// changed, runs of scratch and stack bytes that changed), which keeps the committed file small.
const hexPattern = (f, n) => Array.from({ length: n }, (_, i) => f(i).toString(16).padStart(2, '0')).join('');
const SCRATCH0 = hexPattern(SCRATCH_PATTERN, L.SCRATCH_LEN), STACK0 = hexPattern(STACK_PATTERN, L.STACK_LEN);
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
  if (g.error) return g;
  const r0 = initRegs(c), regs = {};
  for (const r of REG_NAMES) if (g.regs[r] !== r0[r]) regs[r] = g.regs[r];
  return { regs, flags: g.flags, mem: runs(g.mem, SCRATCH0), stack: runs(g.stack, STACK0) };
}
function unpack(c, w) {
  if (w.error) return w;
  return { regs: { ...initRegs(c), ...w.regs }, flags: w.flags, mem: unruns(w.mem, SCRATCH0), stack: unruns(w.stack, STACK0) };
}

if (args.includes('--capture')) {
  const dir = mkdtempSync(join(tmpdir(), 'x64-uc-'));
  const inFile = join(dir, 'cases.json'), outFile = join(dir, 'expected.json'), layout = join(dir, 'layout.json');
  writeFileSync(inFile, JSON.stringify(CASES.map(({ code, regs, flags }) => ({ code, regs, flags }))));
  writeFileSync(layout, JSON.stringify(L));
  console.log(execFileSync('python3', [join(HERE, 'uc-capture64.py'), inFile, outFile, layout]).toString().trim());
  const got = JSON.parse(readFileSync(outFile, 'utf8'));
  writeFileSync(EXPECTED, '[\n' + got.map((g, i) => JSON.stringify({ n: CASES[i].n, ...pack(CASES[i], g) })).join(',\n') + '\n]\n');
  console.log(`wrote ${got.length} expectations -> ${EXPECTED}`);
  process.exit(0);
}

// ---- the MIRAGE side ----

const mem = new FlatMemory(L.MEM_BASE, L.MEM_SIZE);
const hexBytes = (u8, a, n) => Buffer.from(u8.subarray(a - L.MEM_BASE, a - L.MEM_BASE + n)).toString('hex');

function runMirage(c) {
  for (let i = 0; i < L.SCRATCH_LEN; i++) mem.w8(L.SCRATCH + i, SCRATCH_PATTERN(i));
  for (let i = 0; i < L.STACK_LEN; i++) mem.w8(L.STACK_LO + i, STACK_PATTERN(i));
  mem.u8.fill(0, L.CODE - L.MEM_BASE, L.CODE - L.MEM_BASE + 256);
  mem.write(L.CODE, c.code);
  const cpu = new CPU64(mem);
  for (let n = 0; n < 16; n++) {
    const s = c.regs[REG_NAMES[n]];
    if (s) { cpu.rl[n] = parseInt(s.slice(-8), 16) | 0; cpu.rh[n] = parseInt(s.slice(-16, -8), 16) | 0; }
  }
  if (!c.regs.rsp) cpu.set64(4, L.RSP0);
  cpu.fsBase = L.FS_BASE; cpu.gsBase = L.GS_BASE;
  cpu.flags = 0x202 | (c.flags || 0);
  cpu.rip = L.CODE;
  const end = L.CODE + c.code.length;
  let fault = null;
  try { cpu.run(end, L.MAX_STEPS); }
  catch (e) { if (e instanceof CpuFault || e instanceof PageFault) fault = e; else throw e; }
  const regs = {};
  for (let n = 0; n < 16; n++) regs[REG_NAMES[n]] = (cpu.rh[n] >>> 0).toString(16).padStart(8, '0') + (cpu.rl[n] >>> 0).toString(16).padStart(8, '0');
  return { fault, regs, flags: cpu.flags & L.FLAGMASK, rip: cpu.rip, end,
    mem: hexBytes(mem.u8, L.SCRATCH, L.SCRATCH_LEN), stack: hexBytes(mem.u8, L.STACK_LO, L.STACK_LEN) };
}

if (!existsSync(EXPECTED)) { console.error('no expectations yet: node tools/test-x64-uc.mjs --capture'); process.exit(2); }
const want = JSON.parse(readFileSync(EXPECTED, 'utf8'));
if (want.length !== CASES.length) { console.error(`case count changed (${CASES.length} vs ${want.length}): re-run --capture`); process.exit(2); }

const stageMax = Number(argv('--stage') || 99), filter = argv('-k');
const firstDiff = (a, b) => { for (let i = 0; i < a.length; i += 2) if (a.slice(i, i + 2) !== b.slice(i, i + 2)) return i / 2; return -1; };
let pass = 0, faults = 0, ran = 0, hwOverrides = 0;
const fails = [], perStage = {};
for (let i = 0; i < CASES.length; i++) {
  const c = CASES[i], w = { n: want[i].n, ...unpack(c, want[i]) };
  if (w.n !== c.n) { console.error(`case ${i} renamed (${c.n} vs ${w.n}): re-run --capture`); process.exit(2); }
  if ((c.s || 1) > stageMax || (filter && !c.n.includes(filter))) continue;
  ran++;
  const st = (perStage[c.s] ||= { pass: 0, fail: 0 });
  const g = runMirage(c);
  const diffs = [];
  if (w.error) {
    // Unicorn names the exception only by class: INSN_INVALID is #UD; EXCEPTION is the rest (#DE here).
    const vec = /INSN_INVALID/.test(w.error) ? 6 : /EXCEPTION/.test(w.error) ? 0 : -1;
    if (!g.fault) diffs.push(`oracle faulted (${w.error}), mirage did not`);
    else if (vec >= 0 && g.fault.vector !== vec) diffs.push(`mirage raised ${g.fault.message}, oracle ${w.error}`);
    else faults++;
    if (c.fault === false) diffs.push('declared not to fault');
  } else if (g.fault) diffs.push(`mirage faulted: ${g.fault.message}`);
  else {
    if (c.fault) diffs.push('declared to fault, oracle did not');
    const wr = { ...w.regs, ...(c.hw || {}) };
    if (c.hw) hwOverrides++;
    for (const r of REG_NAMES) if (g.regs[r] !== wr[r]) diffs.push(`${r}=${g.regs[r]} want ${wr[r]}`);
    const mask = L.FLAGMASK & ~(c.undef || 0);
    if ((g.flags & mask) !== (w.flags & mask)) diffs.push(`flags=${(g.flags & mask).toString(16)} want ${(w.flags & mask).toString(16)}`);
    let k = firstDiff(g.mem, w.mem); if (k >= 0) diffs.push(`scratch[+0x${k.toString(16)}]=${g.mem.slice(2 * k, 2 * k + 2)} want ${w.mem.slice(2 * k, 2 * k + 2)}`);
    k = firstDiff(g.stack, w.stack); if (k >= 0) diffs.push(`stack[RSP0-0x${(0x200 - k).toString(16)}]=${g.stack.slice(2 * k, 2 * k + 2)} want ${w.stack.slice(2 * k, 2 * k + 2)}`);
    if (g.rip !== g.end) diffs.push(`rip=${g.rip.toString(16)} want ${g.end.toString(16)}`);
  }
  if (diffs.length) { st.fail++; fails.push(`${c.n} [${c.code.map((b) => b.toString(16).padStart(2, '0')).join(' ')}]: ${diffs.join(', ')}`); }
  else { st.pass++; pass++; }
}

console.log(`\ncpu64 vs unicorn (x86-64): ${pass}/${ran} passed, ${fails.length} failed (${faults} faults matched on both sides)`);
if (hwOverrides) console.log(`  ${hwOverrides} cases where silicon overrides the oracle (\`hw\`, see x64-cases.mjs): ${CASES.filter((c) => c.hw).map((c) => c.n).join('; ')}`);
for (const [s, v] of Object.entries(perStage)) console.log(`  stage ${s}: ${v.pass} passed${v.fail ? `, ${v.fail} failed` : ''}`);
if (fails.length) {
  console.log('\nFailures:');
  for (const f of verbose ? fails : fails.slice(0, 40)) console.log('  x ' + f);
  if (!verbose && fails.length > 40) console.log(`  ... ${fails.length - 40} more (-v)`);
  process.exit(1);
}
console.log('all green');
