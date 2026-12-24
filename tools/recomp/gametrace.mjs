// gametrace.mjs — trace.mjs for a game (game.mjs): where its native build first parts from MIRAGE, to
// the block. The build with RC_TRACE_ON prints, at each block head between two instruction counts, the
// count, the address and the registers; MIRAGE runs the same span one instruction at a time (the
// oracle's configuration, its ticks and keys delivered where the C takes them) and records the same.
//
//   node tools/recomp/gametrace.mjs <game> <from> <to> [--keys=<name>|none] [--with=<keys.json>]
// (--with: translated from the profile of its own keys, then given a file's, as game.mjs --with)
import { spawnSync } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import { HERE, loadKeys } from './common.mjs';
import { GAMES, prepareGame, buildGameNative, oracleIrq } from './game.mjs';
import { mirageMachine, delivery } from './oracle.mjs';

// MIRAGE as the oracle runs it (oracle.mjs childEnv): one instruction a block, so the count at an
// instruction inside a block is its own (a port read's PIT count), and no real-mode chaining.
process.env.MIRAGE_MAXOPS ??= '1';
process.env.MIRAGE_NOREALCHAIN ??= '1';
const args = process.argv.slice(2);
const [name, fromArg, toArg] = args.filter((a) => !a.startsWith('--'));
const from = +fromArg, to = +toArg;
const k = args.find((a) => a.startsWith('--keys='))?.slice(7) ?? GAMES[name]?.keys ?? '';
const keysName = k === 'none' ? '' : k;
const prep = await prepareGame(name, { keysName, keys: keysName ? loadKeys(existsSync(keysName) ? keysName : join(HERE, 'keys', `${keysName}.json`)) : null });
const withKeys = args.find((a) => a.startsWith('--with='))?.slice(7);
if (withKeys) prep.keys = loadKeys(withKeys);
const b = buildGameNative(prep, { defines: ['RC_TRACE_ON'], suffix: '_trace' });
const r = spawnSync(b.exe, ['--frames=1000000', '--key=156', '--quiet'], { encoding: 'utf8', maxBuffer: 1 << 30, timeout: 300000, env: { ...process.env, RC_TRACE: `${from},${to}` } });   // (killed if it runs on past `to` without ending)
const C = new Map();
// (Each head with its segment: the C's CS last, MIRAGE's an instruction's code key, x86c.mjs codeKey.)
const cs0 = prep.snap.seg[1], seg = (s) => (s === cs0 ? '' : `${s.toString(16)}:`);
for (const l of r.stdout.split('\n')) if (l.startsWith('T ')) { const f = l.split(' '); C.set(+f[1], `${seg(parseInt(f[12], 16))}${f.slice(2, 12).join(' ')}`); }
console.log(`C: ${C.size} block heads between ${from} and ${to}`);

const m = await mirageMachine(prep.path, { game: { dir: prep.game.dir, video: prep.game.video } });
const { mc, cpu, dos } = m, heads = new Set(b.tr.blockIps), irq = prep.irq;
const hex = (v) => (v & 0xffff).toString(16);
delivery(m, oracleIrq(irq), prep.keys ?? []);
const cs = cs0;   // (the C's code keys are the snapshot's segment's: an unpacker's entry is another)
m.runTo(from);
const M = new Map();
while (!m.fault() && !dos.programDone && cpu.cycles < to) {
  m.poll();   // a delivery due here first: the C records the handler's head at the same count, last
  const ip = cpu.eip & 0xffff;
  if (heads.has(cpu.seg[1] === cs ? ip : cpu.seg[1] * 0x10000 + ip)) M.set(cpu.cycles, `${seg(cpu.seg[1])}${hex(ip)} ${[0, 1, 2, 3, 4, 5, 6, 7].map((j) => hex(cpu.reg[j])).join(' ')} ${(cpu.flags & 0x8d5).toString(16)}`);
  m.runTo(cpu.cycles + 1);
}
const counts = [...C.keys()].filter((c) => M.has(c)).sort((a, x) => a - x);
let prev = [];
for (const c of counts) {
  const a = C.get(c).split(' '), w = M.get(c).split(' ');
  if (a.slice(0, 9).join(' ') !== w.slice(0, 9).join(' ')) {
    console.log('first difference at', c);
    for (const p of prev.slice(-8)) console.log('   ', p, '\n      C', C.get(p), '\n      M', M.get(p));
    console.log('  >', c, '\n      C', C.get(c), '\n      M', M.get(c), '\n        (ip ax cx dx bx sp bp si di flags)');
    process.exit(0);
  }
  prev.push(c);
}
const onlyC = [...C.keys()].filter((c) => !M.has(c)).sort((a, x) => a - x), onlyM = [...M.keys()].filter((c) => !C.has(c)).sort((a, x) => a - x);
console.log(`no difference in ${counts.length} block heads both recorded; only C ${onlyC.length} (first ${onlyC[0]}), only MIRAGE ${onlyM.length} (first ${onlyM[0]})`);
// (where the C stopped recording -- it ended, or runs on with no block head -- and MIRAGE went on)
if (onlyM.length) for (const c of [...counts.slice(-4).map((x) => ['C', x, C.get(x)]), ...onlyM.slice(0, 6).map((x) => ['M', x, M.get(x)])]) console.log(`  ${c[0]} ${c[1]} ${c[2]}`);
