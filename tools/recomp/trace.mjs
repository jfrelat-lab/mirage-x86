// trace.mjs — where a recompiled program first parts from MIRAGE, to the block. The native build with
// RC_TRACE_ON prints, at each block head between two instruction counts, the count, the address and
// the registers; MIRAGE runs the same span one instruction at a time (the oracle's configuration, its
// timer delivered where the C takes it) and records the same at the same addresses. The first count
// where both have a record and they differ is printed with the records before it.
//
//   node tools/recomp/trace.mjs <name> <from> <to>      (instruction counts; a frame's are in the
//                                                        native run's output, or native.mjs's report)
import { spawnSync } from 'child_process';
import { prepare, translate } from './common.mjs';
import { buildNative } from './native.mjs';
import { IDLE_KEY } from './native.mjs';

const [name, fromArg, toArg] = process.argv.slice(2);
const from = +fromArg, to = +toArg;
const prep = await prepare(name);
const { tr } = translate(name, prep);
const b = buildNative(name, prep, {}, { defines: ['RC_TRACE_ON'], suffix: '_trace' });
const r = spawnSync(b.exe, ['--frames=1000000', `--key=${IDLE_KEY}`, '--quiet'], { encoding: 'utf8', maxBuffer: 1 << 30, env: { ...process.env, RC_TRACE: `${from},${to}` } });
const C = new Map();
for (const l of r.stdout.split('\n')) if (l.startsWith('T ')) { const f = l.split(' '); C.set(+f[1], f.slice(2).join(' ')); }
console.log(`C: ${C.size} block heads between ${from} and ${to}`);

const { mirageMachine } = await import('./oracle.mjs');
const m = await mirageMachine(prep.path);
const { mc, cpu, dos } = m, heads = new Set(tr.blockIps), irq = tr.irq, pts = irq ? new Set(irq.points) : null, IF = 0x200;
const hex = (v) => (v & 0xffff).toString(16);
const flags = () => (cpu.flags & 0x8d5).toString(16);
const step = (n) => {             // the oracle's runTo, to n, its ticks where the C takes them
  while (!m.fault() && !dos.programDone && cpu.cycles < n) {
    if (irq && (cpu.flags & IF) && cpu.cycles >= mc.nextTimerCycle && cpu.cycles >= irq.from && cpu.seg[1] === irq.cs && pts.has(cpu.eip & 0xffff)) {
      if (cpu.cycles - mc.nextTimerCycle > 8 * mc.pitReload) mc.nextTimerCycle = cpu.cycles;
      mc.nextTimerCycle += mc.pitReload; mc.tickTimer(); continue;
    }
    const ahead = irq ? (cpu.cycles < irq.from ? irq.from - cpu.cycles : Math.min(1000, mc.nextTimerCycle - cpu.cycles)) : n - cpu.cycles;
    mc.runSlice(ahead > 1 ? Math.min(n - cpu.cycles, ahead) : 1);
  }
};
step(from);
const M = new Map();
while (!m.fault() && !dos.programDone && cpu.cycles < to) {
  const ip = cpu.eip & 0xffff;
  // The flags compared are the ones the C's record says it keeps: a flag it does not compute (dead) is not a difference.
  if (cpu.seg[1] === (irq ? irq.cs : cpu.seg[1]) && heads.has(ip)) M.set(cpu.cycles, `${hex(ip)} ${[0, 1, 2, 3, 4, 5, 6, 7].map((k) => hex(cpu.reg[k])).join(' ')} ${flags()}`);
  step(cpu.cycles + 1);
}
if (process.env.TRACE_HEAD) {     // the first records of each side, to see the alignment
  const n = +process.env.TRACE_HEAD;
  console.log('C:', [...C.keys()].sort((a, b) => a - b).slice(0, n).map((c) => `${c}:${C.get(c).split(' ')[0]}`).join(' '));
  console.log('M:', [...M.keys()].sort((a, b) => a - b).slice(0, n).map((c) => `${c}:${M.get(c).split(' ')[0]}`).join(' '));
}
const counts = [...C.keys()].filter((c) => M.has(c)).sort((a, b) => a - b);
let prev = [];
for (const c of counts) {
  const a = C.get(c).split(' '), w = M.get(c).split(' ');
  // ip and the eight registers; the flags left out (the C keeps only the live ones).
  if (a.slice(0, 9).join(' ') !== w.slice(0, 9).join(' ')) {
    console.log('first difference at', c);
    for (const p of prev.slice(-6)) console.log('   ', p, '\n      C', C.get(p), '\n      M', M.get(p));
    console.log('  >', c, '\n      C', C.get(c), '\n      M', M.get(c), '\n        (ip ax cx dx bx sp bp si di flags)');
    process.exit(0);
  }
  prev.push(c);
}
console.log(`no difference in ${counts.length} block heads both recorded`);
