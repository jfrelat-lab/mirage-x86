// bench32.mjs — the speed of real 32-bit programs on the i386 recompiler, the working tree against a commit: bench64's
// counterpart for src/recompiler.js, in about four minutes.
//
//   node tools/bench32.mjs                 # against HEAD; exit status 1 when a case, or all together, is slower
//   node tools/bench32.mjs --base=<ref>    # against another commit
//   node tools/bench32.mjs --runs=3        # pairs of runs per case (2): the fastest of each side counts
//   node tools/bench32.mjs -k python       # the cases whose name contains "python"
//
// Each case is timed in two parts: until the program prints its first line (cold code: the loader, the runtime's
// start) and from there on (hot code). The sides alternate, one run at a time and each in a process of its own. A
// Windows program prints nothing: its parts are the first and the last share of a fixed number of instructions, and
// only its still running at the end is checked, not what it drew. Both sides must print the same.
//
// Nothing is fetched: the images are OASIS's (OASIS_IMAGES, its layers in ~/.cache/oasis) or the local Docker's
// (linux/386), the Windows programs OASIS's; a case without its own is skipped, and said so. The C program is
// tools/bench32.c, built by the local Docker's gcc into a temporary directory.
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, symlinkSync, readdirSync, statSync, copyFileSync } from 'fs';
import { spawnSync, execFileSync } from 'child_process';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { linuxRoot, hostOver, cacheDir } from './oasis.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), IMAGES = process.env.OASIS_IMAGES || join(ROOT, 'oasis', 'images');
const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const flag = (f) => process.argv.includes(f), pick = flag('-k') ? process.argv[process.argv.indexOf('-k') + 1] : '';
const ONE = 1.10, ALL = 1.03;                                  // as bench64: slower by more than this fails

const GCC = 'mirage-i386-gcc:latest';
const CASES = [
  { n: 'shell', docker: 'i386/alpine:3.20', argv: ['/bin/sh', '-c', `echo up
i=0; while [ $i -lt 30000 ]; do i=$((i+3)); case $i in *99) j=$((j+1));; esac; done; echo $i $j
seq 1 20000 | sort -r | awk '{ s += $1 * 1.5; n[$1 % 97]++ } END { print s, length(n) }'; seq 1 60000 | sha256sum`] },
  { n: 'perl', docker: 'i386/debian:bookworm-slim', argv: ['/usr/bin/perl', '-e', `$| = 1; print "up\\n";
my (%h, $n); for my $i (1 .. 120000) { my $w = "word" . ($i * 7919 % 5003); $h{$w} += length $w; $n++ if $w =~ /^w(or)d(\\d)\\2/; }
my @k = sort { $h{$b} <=> $h{$a} || $a cmp $b } keys %h; my $s = join ",", @k[0 .. 5]; $s =~ s/word(\\d+)/<$1>/g; printf "%d %d %s %.6f\\n", scalar @k, $n, $s, sqrt($n);`] },
  { n: 'python', oasis: 'linux/docker-python-3.12-alpine.json', argv: ['/usr/local/bin/python3', '-c', `import json, re
print("up", flush=True)
class P:
    def __init__(self, x): self.x = x
    def step(self, k): self.x = (self.x * 31 + k) % 100003; return self.x
p = P(7); d = {}
for i in range(60000): k = p.step(i); d[k % 997] = d.get(k % 997, 0) + 1
t = json.dumps({str(k): [v, v / 3] for k, v in sorted(d.items())}); u = json.loads(t)
print(p.x, len(u), len(t), len(re.findall(r"\\d+\\.\\d{3}", t)), sum(x * x for x in range(30000)))`] },
  { n: 'ruby', oasis: 'linux/docker-ruby-3.4-alpine.json', argv: ['/usr/local/bin/ruby', '-e', `$stdout.sync = true; puts "up"
def fib(n) = n < 2 ? n : fib(n - 1) + fib(n - 2)
h = Hash.new(0); 60000.times { |i| h["k#{i % 499}"] += i.to_s.size }
a = (1..30000).map { |x| (x * 7919) % 10007 }.sort.uniq.map(&:to_s).join(",")
puts fib(22), h.size, a.size, a.gsub(/(\\d)\\1/) { |m| "<#{m}>" }.size`] },
  { n: 'php', oasis: 'linux/php-8.6.json', argv: ['/usr/local/bin/php', '-r', `echo "up\\n";
class P { public $x = 7; function step($k) { return $this->x = ($this->x * 31 + $k) % 100003; } }
$p = new P; $d = []; for ($i = 0; $i < 300000; $i++) { $k = $p->step($i) % 997; $d[$k] = ($d[$k] ?? 0) + 1; }
ksort($d); $t = json_encode($d); $u = json_decode($t, true); $s = ''; foreach ($u as $k => $v) $s .= md5("$k:$v");
echo $p->x, ' ', count($u), ' ', strlen($t), ' ', preg_match_all('/([a-f])\\\\1/', $s), ' ', md5($s), "\\n";`] },
  { n: 'c', gcc: 'tools/bench32.c', argv: ['/w/bench32'] },
  { n: 'gcc', docker: GCC, cwd: '/w', argv: ['/bin/sh', '-c', 'echo up; echo "int f(int *a, int n) { int s = 0; for (int i = 0; i < n; i++) s += a[i] * i; return s; }" | gcc -S -O1 -x c - -o - | sha256sum'] },
  { n: 'quake2', win32: 'win32/quake2-1998.json', exe: 'quake2/quake2.exe', root: 'quake2', M: 2400, startM: 700, argv: '+set sw_mode 3 +set vid_fullscreen 0 +set s_initsound 0 +timedemo 1 +map q2demo1.dm2' },
  { n: 'winquake', win32: 'win32/winquake-1997.json', exe: 'quake/winquake.exe', root: 'quake', M: 2400, startM: 700, argv: '-nosound -nocdaudio -noudp +timedemo demo1' },
];

const manifest = (f) => { const p = join(IMAGES, f); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; };
const inspect = (ref) => { const r = spawnSync('docker', ['image', 'inspect', ref], { encoding: 'utf8' }), i = r.status === 0 && JSON.parse(r.stdout)[0]; return i && i.Architecture === '386' ? i : null; };
/** The case's layers, environment and machine, or null when they are not on this machine. */
function placeOf(c) {
  if (c.gcc) return existsSync(join(c.dir || '', 'bench32')) || inspect(GCC) ? { layers: null, env: [], machine: {} } : null;
  if (c.docker) { const i = inspect(c.docker); return i && { layers: [{ dockerLocal: c.docker, id: i.Id, platform: 'linux/386' }], env: i.Config.Env || [], machine: { cpu: 'pentium4' } }; }
  const m = manifest(c.oasis || c.win32); if (m === null) return null;
  const layers = m.layers.filter((l) => l.docker || l.zip);
  if (!layers.every((l) => existsSync(join(cacheDir(l), '.oasis-done')))) return null;
  return { layers, env: Object.entries((m.entry && m.entry.env) || {}).filter(([k]) => k !== 'TERM').map(([k, v]) => `${k}=${v}`), machine: m.machine || {} };
}

/** One run in this process with the engine of `root`/src: { start, work (seconds), instr (millions), out, status }. */
async function one(c, root, dir) {
  const load = (f) => import(join(root, 'src', f));
  const { Machine } = await load('machine.js'), { installLinux } = await load('linux.js');
  const { layers, env, machine } = placeOf({ ...c, dir }), out = [];
  if (c.win32) {
    const { installBIOS } = await load('bios.js'), { loadPE, win32Memory } = await load('win32/index.js'), { win32Apis } = await load('win32/api.js'), { traceBackend } = await load('hle/trace.js');
    const files = {}, walk = (d, rel) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p, rel + n + '/'); else files[rel + n] = new Uint8Array(readFileSync(p)); } };
    for (const l of layers) if (existsSync(join(cacheDir(l), c.root))) walk(join(cacheDir(l), c.root), '');
    const exe = files[c.exe.split('/').pop()], mc = new Machine({ memSize: win32Memory(exe, 0), cpu: machine.cpu || '686' });
    installBIOS(mc);
    const lx = installLinux(mc, { onOutput: (fd, b) => out.push(...b) });
    lx.epoch = 1700000000;
    loadPE(lx, mc.mem, mc.cpu, exe, { path: 'C:\\' + c.exe.split('/').pop(), args: c.argv, apis: win32Apis({ files }), backend: traceBackend() });
    const t0 = performance.now(); let up = 0;
    while (!lx.done && mc.cpu.cycles < c.M * 1e6) { mc.runSlice(20000); if (mc.pending) await lx.settle(); if (!up && mc.cpu.cycles >= c.startM * 1e6) up = performance.now(); }
    const t1 = performance.now();
    return { start: (up - t0) / 1000, work: (t1 - up) / 1000, instr: Math.round(mc.cpu.cycles / 1e6), out: `status ${lx.done ? lx.status : 'running'}\n`, status: 0 };
  }
  const exact = machine.x87 === 'exact' ? { x87: 'exact', fpuExact: (await load('fpu-exact.js')).installFPUExact } : {};
  const mc = new Machine({ memSize: 256 << 20, ramSize: 256 << 20, cpu: machine.cpu || 'pentium4', ...exact });
  let up = 0;
  const lx = installLinux(mc, { onOutput: (fd, b) => { if (!up) up = performance.now(); out.push(...b); } });
  if (layers) lx.host = hostOver(await linuxRoot({ world: 'linux', layers }));
  lx.mkdir('/w'); lx.mkdir('/tmp');
  if (c.gcc) lx.addFile('/w/bench32', new Uint8Array(readFileSync(join(dir, 'bench32'))));
  lx.chdir(c.cwd || '/'); lx.epoch = 1700000000; lx.stdin = new Uint8Array(0);
  const t0 = performance.now(); lx.load(lx.readFile(c.argv[0]), c.argv, [...env, 'HOME=/root']);
  while (!lx.done && performance.now() - t0 < 120000) { mc.runSlice(200000); if (mc.pending) await lx.settle(); }
  const t1 = performance.now();
  return { start: (up - t0) / 1000, work: (t1 - up) / 1000, instr: Math.round(mc.cpu.cycles / 1e6), out: Buffer.from(out).toString('utf8'), status: lx.done ? lx.status : 'no end in 120 s',
    stats: { compiles: mc.rec.stats.compiles, exec: mc.rec.stats.exec } };
}

if (flag('--one')) {
  const [n, root, dir] = process.argv.slice(process.argv.indexOf('--one') + 1);
  process.stdout.write(JSON.stringify(await one(CASES.find((c) => c.n === n), root === '.' ? ROOT : root, dir)));
  process.exit(0);
}
const ref = arg('base', 'HEAD'), runs = Number(arg('runs', 2)), base = mkdtempSync(join(tmpdir(), 'bench32-'));
let bad = 0;
try {
  execFileSync('sh', ['-c', `git -C "${ROOT}" archive "${ref}" src | tar x -C "${base}"`]);
  writeFileSync(join(base, 'package.json'), '{"type":"module"}'); symlinkSync(join(ROOT, 'vendor'), join(base, 'vendor'));
  const active = CASES.filter((c) => c.n.includes(pick));
  if (active.some((c) => c.gcc) && inspect(GCC)) {
    copyFileSync(join(ROOT, 'tools/bench32.c'), join(base, 'bench32.c'));
    execFileSync('docker', ['run', '--rm', '--pull=never', '--platform', 'linux/386', '-v', `${base}:/w`, '-w', '/w', GCC, 'gcc', '-O2', '-march=pentium4', '-static', 'bench32.c', '-o', 'bench32', '-lm']);
  }
  const t0 = performance.now(), ratios = [];
  const run = (c, root) => {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--one', c.n, root, base], { encoding: 'utf8', timeout: 150000, killSignal: 'SIGKILL', maxBuffer: 1 << 26 });
    try { return JSON.parse(r.stdout); } catch { return { out: '', status: (r.stderr || 'killed').trim().split('\n').slice(-1)[0], start: NaN, work: NaN, instr: 0 }; }
  };
  console.log(`${'seconds'.padEnd(9)}${'start'.padStart(8)}${ref.slice(0, 7).padStart(9)}${''.padStart(8)}${'work'.padStart(8)}${ref.slice(0, 7).padStart(9)}`);
  for (const c of active) {
    if (placeOf({ ...c, dir: base }) === null) { console.log(`${c.n.padEnd(9)}  skipped: ${c.docker || c.oasis || c.win32 || GCC} is not on this machine`); continue; }
    const now = { start: Infinity, work: Infinity }, was = { start: Infinity, work: Infinity }; let why = '', out = null;
    for (let i = 0; i < runs; i++) for (const side of i & 1 ? [now, was] : [was, now]) {
      const r = run(c, side === now ? ROOT : base);
      if (r.status !== 0 || (out !== null && r.out !== out)) why = `${side === now ? 'the working tree' : ref}: status ${r.status}, printed ${JSON.stringify(r.out.slice(0, 200))}, not ${JSON.stringify((out || '').slice(0, 200))}`;
      out = r.out;
      side.start = Math.min(side.start, r.start); side.work = Math.min(side.work, r.work); side.instr = r.instr;
    }
    if (why) { bad++; console.log(`${c.n.padEnd(9)}  WRONG ${why}`); continue; }
    const cols = ['start', 'work'].map((k) => {
      const q = now[k] / was[k]; if (was[k] > 0.3) { ratios.push(q); if (q > ONE) bad++; }          // a part of a few hundredths of a second is noise
      return `${now[k].toFixed(2).padStart(8)}${was[k].toFixed(2).padStart(9)}${((q - 1) * 100).toFixed(0).padStart(6)}%${was[k] > 0.3 && q > ONE ? '!' : ' '}`;
    });
    console.log(`${c.n.padEnd(9)}${cols.join('')}   ${now.instr} M instructions${now.instr !== was.instr ? ` (${was.instr})` : ''}`);
  }
  if (ratios.length) {
    const all = Math.exp(ratios.reduce((s, q) => s + Math.log(q), 0) / ratios.length);
    if (all > ALL) bad++;
    console.log(`bench32: ${((all - 1) * 100).toFixed(1)} % time against ${ref} over all${all > ALL ? ' (slower)' : ''}, ${((performance.now() - t0) / 1000).toFixed(0)} s: ${bad ? 'FAILED' : 'ok'}`);
  }
} finally { rmSync(base, { recursive: true, force: true }); }
process.exit(bad ? 1 : 0);
