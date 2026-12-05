// bench.mjs — Ruby's speed: the same scripts on MIRAGE (CRuby 3.4 for i386, docker-ruby-3.4-alpine, emulated),
// in Docker on the host (the same image, linux/386: the host's own emulation of i386), and on ruby.wasm (CRuby 3.4
// built for WASI, @ruby/3.4-wasm-wasi, under the host's Node), each run in a process of its own, the sides
// alternated, three times; medians.
//
//   node tools/ruby/bench.mjs [name...]           RUBY_WASM=<dir with node_modules/@ruby/3.4-wasm-wasi and
//                                                 @ruby/wasm-wasi> adds ruby.wasm; -n N rounds (default 3)
//
// MIRAGE: the instructions it ran (the same on any host) and the host time of the whole run, start included.
// Docker: `docker run` once per round, the script timed inside by a driver (the Ruby process from spawn to exit,
// so the container's own start is not counted). ruby.wasm: Node's whole process -- the module compiled, the VM
// initialised, the script run -- and the script alone.
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir, loadavg } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

// A 1 MB JSON document, the same bytes every time.
const doc = () => {
  const rows = []; let x = 12345;
  const rnd = () => (x = (x * 1103515245 + 12345) & 0x7fffffff);
  for (let i = 0; rows.join(',').length < 1 << 20; i++) rows.push(JSON.stringify({ id: i, name: `item-${rnd().toString(36)}`, score: (rnd() % 100000) / 1000, tags: ['a', 'bb', 'ccc'].slice(rnd() % 3), ok: (rnd() & 1) === 1, nested: { k: rnd() % 1000, v: [rnd() % 10, null] } }));
  return '[' + rows.join(',') + ']';
};
export const BENCH = {
  startup: { files: { 'main.rb': '1\n' } },
  fib27: { files: { 'main.rb': 'def fib(n) = n < 2 ? n : fib(n - 1) + fib(n - 2)\np fib(27)\n' } },
  'string-hash': { files: { 'main.rb': `counts = Hash.new(0); s = +''
200_000.times { |i| w = "w#{i % 5000}"; counts[w] += 1; s << w[-1] }
keys = counts.keys.sort_by { |k| [-counts[k], k] }; p counts.size, keys.first(3), s.size, s.count('7'), keys.map(&:upcase).join.length\n` } },
  'json-1mb': { files: { 'main.rb': "require 'json'\nd = JSON.parse(File.read('data.json'))\np d.size, d.sum { _1['score'] }.round(3), d.count { _1['ok'] }\n", 'data.json': doc } },
};
const filesOf = (b) => Object.fromEntries(Object.entries(b.files).map(([k, v]) => [k, typeof v === 'function' ? v() : v]));
const ME = fileURLToPath(import.meta.url);

if (process.argv[1] === ME) {                          // run, not imported (tools/ruby/profile.mjs takes BENCH)
if (process.argv[2] === '--one') {                     // MIRAGE, one run in this process alone
  const { runRuby } = await import('./mirage.mjs');
  const t0 = performance.now(), r = await runRuby(['ruby', 'main.rb'], { files: filesOf(BENCH[process.argv[3]]) });
  console.log(JSON.stringify({ instr: r.instr, secs: (performance.now() - t0) / 1000, out: r.out.trim().slice(0, 60), status: r.status }));
  process.exit(0);
}
const argv = process.argv.slice(2), ni = argv.indexOf('-n'), N = ni >= 0 ? Number(argv.splice(ni, 2)[1]) : 3;
const names = argv.length ? argv : Object.keys(BENCH);
const { dockerRef, ENV, cached } = await import('./mirage.mjs');
const WASM = process.env.RUBY_WASM;
const DRIVER = `t = Process.clock_gettime(Process::CLOCK_MONOTONIC); pid = spawn('ruby', 'main.rb', out: 'out.txt'); Process.wait(pid)
puts({ secs: Process.clock_gettime(Process::CLOCK_MONOTONIC) - t, out: File.read('out.txt').strip[0, 60], status: $?.exitstatus }.to_a.map { |k, v| "#{k}=#{v}" }.join(' '))`;
const side = {
  mirage: (n) => JSON.parse(spawnSync(process.execPath, [ME, '--one', n], { encoding: 'utf8', timeout: 3600e3 }).stdout.trim().split('\n').pop()),
  docker: (n, w) => {
    const x = spawnSync('docker', ['run', '--rm', '--platform', 'linux/386', '-v', `${w}:/w`, '-w', '/w', ...ENV().flatMap((e) => ['-e', e]), dockerRef(), 'ruby', '-e', DRIVER], { encoding: 'utf8' });
    const m = /secs=(\S+) out=([\s\S]*) status=(\d+)/.exec(x.stdout);
    return m ? { secs: Number(m[1]), out: m[2], status: Number(m[3]) } : { secs: NaN, out: x.stderr.slice(0, 200) };
  },
  wasm: (n, w) => {
    const t0 = performance.now();
    const x = spawnSync(process.execPath, [join(WASM, 'run.mjs'), w, 'main.rb'], { encoding: 'utf8', env: { ...process.env, RWASM_TIME: '1' } });
    const t = JSON.parse(x.stderr.trim().split('\n').pop());
    return { secs: (performance.now() - t0) / 1000, run: t.run, out: x.stdout.trim().slice(0, 60) };
  },
};
if (!cached()) { console.log('ruby bench: the image is not in the cache'); process.exit(0); }
const sides = ['mirage', 'docker', ...(WASM && existsSync(join(WASM, 'run.mjs')) ? ['wasm'] : [])];
const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
console.log(`load average at the start: ${loadavg().map((l) => l.toFixed(1)).join(' ')}`);
for (const n of names) {
  const w = mkdtempSync(join(tmpdir(), 'mirage-rbench-'));
  for (const [f, c] of Object.entries(filesOf(BENCH[n]))) writeFileSync(join(w, f), c);
  const runs = Object.fromEntries(sides.map((s) => [s, []]));
  for (let k = 0; k < N; k++) for (const s of sides) runs[s].push(side[s](n, w));
  rmSync(w, { recursive: true, force: true });
  const r = (s, f) => med(runs[s].map((x) => x[f]));
  console.log(`${n}: mirage ${(r('mirage', 'instr') / 1e6).toFixed(0)} M instructions ${r('mirage', 'secs').toFixed(2)} s | docker linux/386 ${r('docker', 'secs').toFixed(3)} s`
    + (runs.wasm ? ` | ruby.wasm ${r('wasm', 'secs').toFixed(3)} s (script ${r('wasm', 'run').toFixed(3)} s)` : '')
    + ` | out ${JSON.stringify(runs.mirage[0].out)}${sides.some((s) => runs[s][0].out !== runs.mirage[0].out) ? ' (outputs differ: ' + sides.map((s) => runs[s][0].out).join(' / ') + ')' : ''}`);
  console.log(`  all: ${sides.map((s) => s + ' ' + runs[s].map((x) => x.secs.toFixed(2)).join(',')).join('; ')}; load ${loadavg()[0].toFixed(1)}`);
}
}
