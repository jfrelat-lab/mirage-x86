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
import { generateSseCases } from './x64-gen-sse.mjs';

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
  const hw = c.hw && Object.fromEntries(Object.entries(c.hw).map(([k, v]) => [k, k === 'fault' ? v : k.startsWith('xmm') ? v.replace(/^0x/, '').padStart(32, '0').toLowerCase() : hexN(v).slice(2)]));
  const xmm = c.xmm && Object.fromEntries(Object.entries(c.xmm).map(([k, v]) => [k, v.replace(/^0x/, '').padStart(32, '0').toLowerCase()]));
  return { ...c, regs, ...(hw ? { hw } : {}), ...(xmm ? { xmm } : {}) };
};
const CASES = [...HAND, ...generateCases(), ...generateSseCases()].map(norm);

// The expectations are stored as differences from each case's initial state (registers that
// changed, runs of scratch and stack bytes that changed), which keeps the committed file small.
const hexPattern = (f, n) => Array.from({ length: n }, (_, i) => f(i).toString(16).padStart(2, '0')).join('');
const SCRATCH0 = hexPattern(SCRATCH_PATTERN, L.SCRATCH_LEN), STACK0 = hexPattern(STACK_PATTERN, L.STACK_LEN);
const XMM0 = '0'.repeat(32);
const initXmmOf = (c) => Array.from({ length: 16 }, (_, i) => (c.xmm && c.xmm[i]) || XMM0);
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
  if (g.error) return g;
  const r0 = initRegs(c), regs = {};
  for (const r of REG_NAMES) if (g.regs[r] !== r0[r]) regs[r] = g.regs[r];
  const x0 = initXmmOf(c), xmm = {};
  for (let i = 0; i < 16; i++) if (g.xmm[i] !== x0[i]) xmm[i] = g.xmm[i];
  return { regs, ...(Object.keys(xmm).length ? { xmm } : {}), flags: g.flags, mem: runs(g.mem, scratch0(c)), stack: runs(g.stack, STACK0) };
}
function unpack(c, w) {
  if (w.error) return w;
  const xmm = initXmmOf(c); for (const [i, v] of Object.entries(w.xmm || {})) xmm[i] = v;
  return { regs: { ...initRegs(c), ...w.regs }, xmm, flags: w.flags, mem: unruns(w.mem, scratch0(c)), stack: unruns(w.stack, STACK0) };
}

if (args.includes('--capture')) {
  const dir = mkdtempSync(join(tmpdir(), 'x64-uc-'));
  const inFile = join(dir, 'cases.json'), outFile = join(dir, 'expected.json'), layout = join(dir, 'layout.json');
  writeFileSync(inFile, JSON.stringify(CASES.map(({ code, regs, flags, xmm, init }) => ({ code, regs, flags, xmm, init }))));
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
  for (const [o, h] of c.init || []) mem.write(L.SCRATCH + o, Buffer.from(h, 'hex'));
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
  for (const [i, h] of Object.entries(c.xmm || {})) for (let k = 0; k < 4; k++) cpu.x32[i * 4 + k] = parseInt(h.slice(24 - 8 * k, 32 - 8 * k), 16) | 0;
  cpu.rip = L.CODE;
  const end = L.CODE + c.code.length;
  let fault = null;
  try { cpu.run(end, L.MAX_STEPS); }
  catch (e) { if (e instanceof CpuFault || e instanceof PageFault) fault = e; else throw e; }
  const regs = {};
  for (let n = 0; n < 16; n++) regs[REG_NAMES[n]] = (cpu.rh[n] >>> 0).toString(16).padStart(8, '0') + (cpu.rl[n] >>> 0).toString(16).padStart(8, '0');
  const xmm = [];
  for (let i = 0; i < 16; i++) { let h = ''; for (let k = 3; k >= 0; k--) h += (cpu.x32[i * 4 + k] >>> 0).toString(16).padStart(8, '0'); xmm.push(h); }
  return { fault, regs, xmm, flags: cpu.flags & L.FLAGMASK, rip: cpu.rip, end,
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
  if (w.error && c.hw && c.hw.fault === undefined) {
    // The oracle raised where silicon does not (CMPPS with imm8 >= 8: QEMU 5's #UD); only the
    // silicon values given in `hw` can be checked.
    hwOverrides++;
    if (g.fault) diffs.push(`mirage faulted: ${g.fault.message}`);
    for (const [k, v] of Object.entries(c.hw)) {
      const got = k.startsWith('xmm') ? g.xmm[Number(k.slice(3))] : g.regs[k];
      if (got !== v) diffs.push(`${k}=${got} want ${v} (silicon)`);
    }
  } else if (w.error) {
    // Unicorn names the exception only by class: INSN_INVALID is #UD; EXCEPTION is the rest (#DE here).
    const vec = /INSN_INVALID/.test(w.error) ? 6 : /EXCEPTION/.test(w.error) ? 0 : -1;
    if (!g.fault) diffs.push(`oracle faulted (${w.error}), mirage did not`);
    else if (vec >= 0 && g.fault.vector !== vec) diffs.push(`mirage raised ${g.fault.message}, oracle ${w.error}`);
    else faults++;
    if (c.fault === false) diffs.push('declared not to fault');
  } else if (c.hw && c.hw.fault !== undefined) {
    // Silicon faults where Unicorn does not (a misaligned MOVDQA: QEMU 5 never checks): the
    // oracle's end state is not wanted, the fault is.
    hwOverrides++;
    if (!g.fault || g.fault.vector !== c.hw.fault) diffs.push(`silicon raises vector ${c.hw.fault}, mirage ${g.fault ? g.fault.message : 'did not'}`);
  } else if (g.fault) diffs.push(`mirage faulted: ${g.fault.message}`);
  else {
    if (c.fault) diffs.push('declared to fault, oracle did not');
    const wr = { ...w.regs };
    for (const r of REG_NAMES) if (c.hw && c.hw[r]) wr[r] = c.hw[r];
    if (c.hw) hwOverrides++;
    for (const r of REG_NAMES) if (g.regs[r] !== wr[r]) diffs.push(`${r}=${g.regs[r]} want ${wr[r]}`);
    for (let x = 0; x < 16; x++) { const want = (c.hw && c.hw['xmm' + x]) || w.xmm[x]; if (g.xmm[x] !== want) diffs.push(`xmm${x}=${g.xmm[x]} want ${want}`); }
    const mask = L.FLAGMASK & ~(c.undef || 0);
    if ((g.flags & mask) !== (w.flags & mask)) diffs.push(`flags=${(g.flags & mask).toString(16)} want ${(w.flags & mask).toString(16)}`);
    let k = firstDiff(g.mem, w.mem); if (k >= 0) diffs.push(`scratch[+0x${k.toString(16)}]=${g.mem.slice(2 * k, 2 * k + 2)} want ${w.mem.slice(2 * k, 2 * k + 2)}`);
    k = firstDiff(g.stack, w.stack); if (k >= 0) diffs.push(`stack[RSP0-0x${(0x200 - k).toString(16)}]=${g.stack.slice(2 * k, 2 * k + 2)} want ${w.stack.slice(2 * k, 2 * k + 2)}`);
    if (g.rip !== g.end) diffs.push(`rip=${g.rip.toString(16)} want ${g.end.toString(16)}`);
  }
  if (diffs.length) { st.fail++; fails.push(`${c.n} [${c.code.map((b) => b.toString(16).padStart(2, '0')).join(' ')}]: ${diffs.join(', ')}`); }
  else { st.pass++; pass++; }
}

// ---- oracle-free checks ----

// Self-modifying code: the decode cache must drop an instruction whose bytes a store rewrites, and
// the store must be the CPU's own (no flushCode). The loop runs MOV EAX,1 twice and rewrites its
// immediate to 7 in between: RBX = 1 + 7. A stale cache gives 2. The same bytes are an oracle case
// too ('SMC: ...'); this one also checks that the cache was in use and was invalidated.
{
  const code = [0xb8, 1, 0, 0, 0, 0x48, 0x01, 0xc3, 0xc7, 0x05, 0xef, 0xff, 0xff, 0xff, 7, 0, 0, 0, 0xff, 0xc1, 0x83, 0xf9, 0x02, 0x75, 0xe7];
  mem.u8.fill(0, L.CODE - L.MEM_BASE, L.CODE - L.MEM_BASE + 256);
  mem.write(L.CODE, code);
  const cpu = new CPU64(mem);
  cpu.set64(4, L.RSP0); cpu.rip = L.CODE;
  const n = cpu.run(L.CODE + code.length, 100);
  ran++;
  const ok = cpu.rl[3] === 8 && n === 12 && cpu.cache.size > 0;
  if (ok) pass++; else fails.push(`SMC self-test: rbx=${cpu.rl[3]} (want 8), ${n} instructions (want 12), ${cpu.cache.size} cached`);
  // A store that lands in a decoded page but not on an instruction drops the page (re-decoded, same result).
  const cpu2 = new CPU64(mem);
  cpu2.set64(4, L.RSP0); cpu2.rip = L.CODE; cpu2.run(L.CODE + 5, 1);
  const before = cpu2.cache.size;
  cpu2.wr(L.CODE + 0x800, 32, 0, 0);
  ran++;
  if (before === 1 && cpu2.cache.size === 0) pass++; else fails.push(`SMC self-test: a store into a decoded page left ${cpu2.cache.size} of ${before} ops`);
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
