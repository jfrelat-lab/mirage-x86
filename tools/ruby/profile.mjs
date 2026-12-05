// profile.mjs — where Ruby's time goes on MIRAGE: one of tools/ruby/bench.mjs's scripts run once, in this
// process alone, with the costs measured around the parts that make them.
//
//   node tools/ruby/profile.mjs <startup|fib27|string-hash|json-1mb> [--count]
//   node --cpu-prof --cpu-prof-dir=<dir> tools/ruby/profile.mjs <name> --bare, then
//   node tools/ruby/profile.mjs --cpuprofile <dir>       (self time by function and by part)
//
// Timed (host ms, performance.now around each): translation (Recompiler._compile: decoding, emitting the
// source, the memo) and within it `new Function` (V8's parse); a block's first call (V8 compiles its body
// lazily, at its first call: that compile and one run of the block); the system calls, by number. The rest
// is the blocks running and the dispatcher. --count: each block's runs (rec.profiling), untimed -- how many
// blocks run once, how many instructions run in blocks that ran fewer than N times. --bare: no timers.
import { readFileSync, readdirSync } from 'fs';
import { BENCH } from './bench.mjs';

const argv = process.argv.slice(2);
if (argv[0] === '--cpuprofile') {
  const dir = argv[1], f = readdirSync(dir).filter((x) => x.endsWith('.cpuprofile')).sort().pop();
  const p = JSON.parse(readFileSync(dir + '/' + f, 'utf8')), byId = new Map(p.nodes.map((n) => [n.id, n]));
  const self = new Map(), part = new Map(); let tot = 0;
  const partOf = (cf) => {
    const u = cf.url.split('/').pop(), fn = cf.functionName;
    if (fn === '(garbage collector)') return 'GC';
    if (fn === '(program)' || fn === '(idle)') return 'V8 outside JS (compiling, runtime)';
    if (!u) return fn === '' || fn === 'anonymous' ? 'translated blocks' : 'V8 builtins: ' + fn;
    if (u === 'recompiler.js') return fn === 'run' ? 'dispatcher (Recompiler.run)' : 'translation (recompiler.js)';
    if (/^(fpu-exact|f80|x87)\.js$/.test(u)) return 'x87 exact';
    if (/^(linux|linux-.*)\.js$/.test(u)) return 'kernel (linux.js)';
    return u;
  };
  for (let i = 0; i < p.samples.length; i++) {
    const n = byId.get(p.samples[i]), dt = p.timeDeltas[i], cf = n.callFrame;
    const k = `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber}`;
    self.set(k, (self.get(k) || 0) + dt); part.set(partOf(cf), (part.get(partOf(cf)) || 0) + dt); tot += dt;
  }
  const show = (m, k) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([n, v]) => `${(v / 1000).toFixed(0).padStart(7)} ms ${(100 * v / tot).toFixed(1).padStart(5)}%  ${n}`).join('\n');
  console.log(`total ${(tot / 1e3).toFixed(0)} ms\n-- by part\n${show(part, 20)}\n-- by function\n${show(self, Number(argv[2]) || 25)}`);
  process.exit(0);
}

const name = argv[0], bare = argv.includes('--bare'), count = argv.includes('--count');
const { runRuby } = await import('./mirage.mjs');
const { Recompiler } = await import('../../src/recompiler.js');
const files = Object.fromEntries(Object.entries(BENCH[name].files).map(([k, v]) => [k, typeof v === 'function' ? v() : v]));
const T = { compile: 0, compiles: 0, newFunction: 0, firstCall: 0, sys: 0, syscalls: 0 }, bySys = new Map();
let rec = null;
if (!bare) {
  const OF = globalThis.Function;                                   // `new Function` as the recompiler calls it
  globalThis.Function = new Proxy(OF, { construct(t, a) { const t0 = performance.now(); const f = Reflect.construct(t, a); T.newFunction += performance.now() - t0; return f; } });
  const C = Recompiler.prototype._compile;
  Recompiler.prototype._compile = function (lin, ip0) {
    rec = this;
    const t0 = performance.now(), blk = C.call(this, lin, ip0); T.compile += performance.now() - t0; T.compiles++;
    if (!blk.timed) {                                                // its first call: V8's lazy compile of the body
      blk.timed = true; const fn = blk.fn;
      blk.fn = function (cpu, b) { blk.fn = fn; const t1 = performance.now(); try { return fn(cpu, b); } finally { T.firstCall += performance.now() - t1; } };
    }
    return blk;
  };
}
const M = (await import('../../src/machine.js')).Machine.prototype, RS = M.runSlice;
M.runSlice = function (n) {                                         // the kernel's entry, wrapped once it exists
  if (!bare && this.linux && !this.linux._timed) {
    const lx = this.linux, S = lx.syscall; lx._timed = true;
    lx.syscall = () => { const nr = this.cpu.reg[0] >>> 0, t0 = performance.now(); try { return S(); } finally { const d = performance.now() - t0; T.sys += d; T.syscalls++; const e = bySys.get(nr) || [0, 0]; e[0]++; e[1] += d; bySys.set(nr, e); } };
  }
  if (count && !this.rec.profiling) this.rec.profiling = true;
  rec = this.rec;
  return RS.call(this, n);
};
// --count: the heat map is read before runRuby resets the recompiler
let heat = null, stats = null;
{ const R = Recompiler.prototype.reset; Recompiler.prototype.reset = function (...a) { if (this === rec && !stats) stats = { ...this.stats }; if (this.heat && this.heat.size && !heat) heat = { map: new Map(this.heat) }; return R.apply(this, a); }; }
const t0 = performance.now();
const r = await runRuby(['ruby', 'main.rb'], { files });
const wall = performance.now() - t0;
const res = { name, instr: r.instr, ms: Math.round(r.secs * 1000), wall: Math.round(wall), out: r.out.trim().slice(0, 40), exec: stats.exec, compiles: stats.compiles, memoHits: stats.memoHits, flushes: stats.flushes };
if (!bare) Object.assign(res, { compileMs: Math.round(T.compile), newFunctionMs: Math.round(T.newFunction), firstCallMs: Math.round(T.firstCall), translated: T.compiles, sysMs: Math.round(T.sys), syscalls: T.syscalls,
  topSys: [...bySys].sort((a, b) => b[1][1] - a[1][1]).slice(0, 8).map(([n, [c, d]]) => `${n}:${c}x/${Math.round(d)}ms`).join(' ') });
if (heat) {
  const runs = [...heat.map.values()], once = runs.filter((v) => v === 1).length, lt = (k) => runs.filter((v) => v < k).length;
  Object.assign(res, { blocksSeen: runs.length, ranOnce: once, ranUnder10: lt(10), ranUnder100: lt(100), dispatches: runs.reduce((a, b) => a + b, 0) });
}
console.log(JSON.stringify(res));
process.exit(0);
