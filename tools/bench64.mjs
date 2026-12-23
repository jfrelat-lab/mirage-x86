// bench64.mjs — the speed of real 64-bit programs on cpu64, the working tree against a commit: a gate, in about three minutes.
//
//   node tools/bench64.mjs                 # against HEAD; exit status 1 when a case, or all together, is slower
//   node tools/bench64.mjs --base=<ref>    # against another commit
//   node tools/bench64.mjs --runs=3        # pairs of runs per case (2): the fastest of each side counts
//   node tools/bench64.mjs -k python       # the cases whose name contains "python"
//   node tools/bench64.mjs --capture       # re-record what the programs print, with `docker run` (Docker)
//
// What tunes the recompiler for one interpreter may slow another, so each case is another runtime: a shell, a script that starts 200 processes, Perl,
// Python, Ruby, PHP, Node, Go, Rust, .NET, and C on macOS. Each is timed in two parts: until the program prints its first line (cold code: the
// loader, the runtime's start) and from there on (its work, hot code). The two sides alternate, one run at a time and
// each in a process of its own (one machine per process), so that a warming laptop slows both alike.
//
// The programs are written here. The images are read where they already are and nothing is fetched: the local Docker's
// (linux/amd64), or a Docker Hub image OASIS has in ~/.cache/oasis. A case without its image is skipped, and said so.
// Rust's programs are Ubuntu's coreutils (uutils), in Tomcat's image. .NET's is built here, by tools/bench64-dotnet/Dockerfile. The C program is ours, a macOS binary committed
// with test-macos.mjs's (tools/macos/src/bench.c, on src/macos's libSystem), recorded by this Mac running it.
// What a program prints must be what Docker printed (tools/bench64.json), on both sides.
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, symlinkSync } from 'fs';
import { spawnSync, execFileSync } from 'child_process';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { linuxRoot, hostOver, cacheDir } from './oasis.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), EXPECTED = join(ROOT, 'tools', 'bench64.json');
const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const flag = (f) => process.argv.includes(f), pick = flag('-k') ? process.argv[process.argv.indexOf('-k') + 1] : '';
// Slower by more than this fails: one part of one case (noise is 3 % with two runs), and the mean of them all.
const ONE = 1.10, ALL = 1.03;

const PATHS = 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const hub = (ref) => ({ docker: ref, platform: 'linux/amd64' });
const CASES = [
  { n: 'shell', image: 'alpine:latest', argv: ['/bin/sh', '-c', `echo up
i=0; while [ $i -lt 15000 ]; do i=$((i+3)); case $i in *99) j=$((j+1));; esac; done; echo $i $j
seq 1 15000 | sort -r | awk '{ s += $1 * 1.5; n[$1 % 97]++ } END { print s, length(n) }'; seq 1 60000 | sha256sum`] },
  { n: 'procs', image: 'alpine:latest', argv: ['/bin/sh', '-c', `echo up
i=0; while [ $i -lt 100 ]; do i=$((i+1)); ls / > /dev/null; echo a | sed s/a/b/ > /dev/null; done; echo $i`] },
  { n: 'perl', image: 'debian:bookworm-slim', argv: ['/usr/bin/perl', '-e', `$| = 1; print "up\\n";
my (%h, $n); for my $i (1 .. 60000) { my $w = "word" . ($i * 7919 % 5003); $h{$w} += length $w; $n++ if $w =~ /^w(or)d(\\d)\\2/; }
my @k = sort { $h{$b} <=> $h{$a} || $a cmp $b } keys %h; my $s = join ",", @k[0 .. 5]; $s =~ s/word(\\d+)/<$1>/g; printf "%d %d %s %.6f\\n", scalar @k, $n, $s, sqrt($n);`] },
  { n: 'python', image: 'python:3-alpine', argv: ['/usr/local/bin/python3', '-c', `import json, re   # compiled from source: the image has no .pyc
print("up", flush=True)
class P:
    def __init__(self, x): self.x = x
    def step(self, k): self.x = (self.x * 31 + k) % 100003; return self.x
p = P(7); d = {}
for i in range(20000): k = p.step(i); d[k % 997] = d.get(k % 997, 0) + 1
t = json.dumps({str(k): [v, v / 3] for k, v in sorted(d.items())}); u = json.loads(t)
print(p.x, len(u), len(t), len(re.findall(r"\\d+\\.\\d{3}", t)), sum(x * x for x in range(15000)))`] },
  { n: 'ruby', image: 'ruby:3.4-alpine', argv: ['/usr/local/bin/ruby', '-e', `$stdout.sync = true; puts "up"
require "json"
def fib(n) = n < 2 ? n : fib(n - 1) + fib(n - 2)
h = Hash.new(0); 40000.times { |i| h["k#{i % 499}"] += i.to_s.size }
a = (1..30000).map { |x| (x * 7919) % 10007 }.sort.uniq.map(&:to_s).join(",")
puts fib(21), h.size, a.size, JSON.parse(JSON.generate(h)).sum { |k, v| v }, a.gsub(/(\\d)\\1/) { |m| "<#{m}>" }.size`] },
  { n: 'php', image: 'php:8.4-cli-alpine', argv: ['/usr/local/bin/php', '-r', `echo "up\\n";
class P { public $x = 7; function step($k) { return $this->x = ($this->x * 31 + $k) % 100003; } }
$p = new P; $d = []; for ($i = 0; $i < 150000; $i++) { $k = $p->step($i) % 997; $d[$k] = ($d[$k] ?? 0) + 1; }
ksort($d); $t = json_encode($d); $u = json_decode($t, true); $s = ''; foreach ($u as $k => $v) $s .= md5("$k:$v");
echo $p->x, ' ', count($u), ' ', strlen($t), ' ', preg_match_all('/([a-f])\\\\1/', $s), ' ', md5($s), "\\n";`] },
  { n: 'node', image: hub('library/node@sha256:ffa7e4953a77541cb9a9fc153ef4a55087b4d2c6af82fe8395b95beff5465f91'), argv: ['/usr/local/bin/node', '-e', `console.log('up');
class P { constructor() { this.x = 7; } step(k) { return this.x = (this.x * 31 + k) % 100003; } }
const p = new P(), m = new Map(); for (let i = 0; i < 300000; i++) { const k = p.step(i) % 997; m.set(k, (m.get(k) || 0) + 1); }
const t = JSON.stringify([...m].sort((a, b) => a[0] - b[0])), u = JSON.parse(t);
console.log(p.x, u.length, t.length, t.replace(/(\\d)\\1/g, '<$1>').length, u.reduce((s, [k, v]) => s + Math.sqrt(k * v), 0).toFixed(6));`] },
  { n: 'go', image: 'golang:1.25-bookworm', argv: ['/bin/bash', '-c', 'echo up; gofmt -l /usr/local/go/src/fmt; gofmt /usr/local/go/src/fmt/print.go | sha256sum'] },
  { n: 'rust', image: 'tomcat:11-jre21', argv: ['/bin/bash', '-c', `echo up; export LC_ALL=C; seq 1 40000 | sort -r | sha256sum; seq 1 40000 | sort -n | wc; seq 1 3000 | shuf --random-source=/bin/true | sort -R --random-source=/bin/true | md5sum
for i in 1 2 3; do seq 99990 100100 | factor | tr ' ' '\\n' | sort | uniq -c | sort -rn | head -3; done; head -c 300000 /dev/zero | base64 | cksum`] },
  { n: 'dotnet', image: 'mirage-bench-dotnet', argv: ['/usr/bin/dotnet', '/app/bench.dll'] },
  { n: 'mac c', mac: 'tools/macos/bin/bench', argv: ['./bench'] },
];

/** The case's image as linuxRoot's layer, with its environment, or null when it is not on this machine. */
function layerOf(c) {
  if (c.mac) return existsSync(join(ROOT, c.mac)) ? {} : null;
  if (typeof c.image === 'object') return existsSync(join(cacheDir(c.image), '.oasis-done')) ? { layer: c.image, env: [PATHS] } : null;
  const r = spawnSync('docker', ['image', 'inspect', c.image], { encoding: 'utf8' }), info = r.status === 0 && JSON.parse(r.stdout)[0];
  return info && info.Architecture === 'amd64' ? { layer: { dockerLocal: c.image, id: info.Id, platform: 'linux/amd64' }, env: info.Config.Env || [PATHS] } : null;
}

/** One run in this process with the engine of `root`/src: { start, work (seconds), instr (millions), out, status }. */
async function one(c, root) {
  const load = (f) => import(join(root, 'src', f));
  const { Machine } = await load('machine.js'), { installLinux } = await load('linux.js'), { enableLinux64, installLinux64 } = await load('cpu64/linux64.js');
  const mem = 512 << 20, mc = new Machine({ memSize: mem, ramSize: mem, cpu: '686' }), out = [];
  let up = 0;
  const lx = installLinux(mc, { onOutput: (fd, b) => { if (!up) up = performance.now(); out.push(...b); } });
  const { layer, env } = layerOf(c);
  lx.epoch = 1700000000; lx.stdin = new Uint8Array(0);
  let t0;
  if (c.mac) {
    const k = installLinux64(lx, mc, { engine: 'rec' }), mac = (await load('macos/darwin.js')).installMacOS(lx, mc, k, { engine: 'rec' });
    const file = new Uint8Array(readFileSync(join(ROOT, c.mac)));
    t0 = performance.now(); mac.load(file, c.argv, ['PATH=/usr/bin:/bin', 'HOME=/']); k.run(5e9);
  } else {
    lx.host = hostOver(await linuxRoot({ world: 'linux', layers: [layer] })); lx.chdir('/');
    enableLinux64(lx, mc, { engine: 'rec' });
    t0 = performance.now(); lx.load(lx.readFile(c.argv[0]), c.argv, [...env, 'HOME=/root']);
    while (!lx.done && performance.now() - t0 < 120000) { mc.runSlice(200000); if (mc.pending) await lx.settle(); }
  }
  const t1 = performance.now(), n = Math.max(mc.cpu.cycles, lx.x64 && lx.x64.cpu ? lx.x64.cpu.instret : 0);
  return { start: (up - t0) / 1000, work: (t1 - up) / 1000, instr: Math.round(n / 1e6), out: Buffer.from(out).toString('utf8'), status: lx.done ? lx.status : 'no end in 120 s' };
}

if (flag('--one')) {
  const [n, root] = process.argv.slice(process.argv.indexOf('--one') + 1);
  process.stdout.write(JSON.stringify(await one(CASES.find((c) => c.n === n), root)));
  process.exit(0);
}
const expected = existsSync(EXPECTED) ? JSON.parse(readFileSync(EXPECTED, 'utf8')) : {};
const active = CASES.filter((c) => c.n.includes(pick));
if (flag('--capture')) {
  for (const c of active) {
    if (c.mac) { const out = execFileSync(join(ROOT, c.mac), { encoding: 'utf8' }); expected[c.n] = { out, from: 'this Mac, the same binary' }; console.log(`${c.n}: ${JSON.stringify(out)}`); continue; }
    const ref = typeof c.image === 'object' ? c.image.docker.replace('library/', '') : c.image;
    const r = spawnSync('docker', ['run', '--rm', '--pull=never', '--platform', 'linux/amd64', ref, ...c.argv], { encoding: 'utf8' });
    if (r.status !== 0) { console.log(`${c.n}: not recorded: ${r.stderr.trim().split('\n')[0]}`); continue; }
    expected[c.n] = { out: r.stdout, from: `docker run ${ref} (linux/amd64)` };
    console.log(`${c.n}: ${JSON.stringify(r.stdout)}`);
  }
  writeFileSync(EXPECTED, JSON.stringify(expected, null, 1) + '\n');
  process.exit(0);
}

const ref = arg('base', 'HEAD'), runs = Number(arg('runs', 2)), base = mkdtempSync(join(tmpdir(), 'bench64-'));
let bad = 0;
try {
  execFileSync('sh', ['-c', `git -C "${ROOT}" archive "${ref}" src | tar x -C "${base}"`]);
  writeFileSync(join(base, 'package.json'), '{"type":"module"}'); symlinkSync(join(ROOT, 'vendor'), join(base, 'vendor'));
  const t0 = performance.now(), ratios = [];
  const run = (c, root) => {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--one', c.n, root], { encoding: 'utf8', timeout: 150000, killSignal: 'SIGKILL', maxBuffer: 1 << 26 });
    try { return JSON.parse(r.stdout); } catch { return { out: '', status: (r.stderr || 'killed').trim().split('\n').slice(-1)[0], start: NaN, work: NaN, instr: 0 }; }
  };
  console.log(`${'seconds'.padEnd(8)}${'start'.padStart(8)}${ref.slice(0, 7).padStart(9)}${''.padStart(8)}${'work'.padStart(8)}${ref.slice(0, 7).padStart(9)}`);
  for (const c of active) {
    if (layerOf(c) === null) { console.log(`${c.n.padEnd(8)}  skipped: ${c.mac ?? c.image.docker ?? c.image} is not on this machine`); continue; }
    const now = { start: Infinity, work: Infinity }, was = { start: Infinity, work: Infinity }; let why = '', first = false;
    for (let i = 0; i < runs; i++) for (const side of i & 1 ? [now, was] : [was, now]) {
      const r = run(c, side === now ? ROOT : base);
      if (side === was && typeof expected[c.n] === 'object' && r.out !== expected[c.n].out) { first = true; continue; }   // what the commit cannot run is news, not a failure
      if (r.status !== 0 || r.out !== (expected[c.n] ? expected[c.n].out : r.out)) why = `${side === now ? 'the working tree' : ref}: status ${r.status}, printed ${JSON.stringify(r.out.slice(0, 200))}`;
      side.start = Math.min(side.start, r.start); side.work = Math.min(side.work, r.work); side.instr = r.instr;
    }
    if (why) { bad++; console.log(`${c.n.padEnd(8)}  WRONG ${why}`); continue; }
    if (first) { console.log(`${c.n.padEnd(8)}${now.start.toFixed(2).padStart(8)}${'-'.padStart(9)}${now.work.toFixed(2).padStart(16)}${'-'.padStart(9)}${''.padStart(8)}   ${now.instr} M instructions (${ref} does not run it)`); continue; }
    const cols = ['start', 'work'].map((k) => {
      const q = now[k] / was[k]; ratios.push(q); if (q > ONE) bad++;
      return `${now[k].toFixed(2).padStart(8)}${was[k].toFixed(2).padStart(9)}${((q - 1) * 100).toFixed(0).padStart(6)}%${q > ONE ? '!' : ' '}`;
    });
    console.log(`${c.n.padEnd(8)}${cols.join('')}   ${now.instr} M instructions${expected[c.n] ? '' : ' (nothing recorded to compare with)'}`);
  }
  if (ratios.length) {
    const all = Math.exp(ratios.reduce((s, q) => s + Math.log(q), 0) / ratios.length);
    if (all > ALL) bad++;
    console.log(`bench64: ${((all - 1) * 100).toFixed(1)} % time against ${ref} over all${all > ALL ? ' (slower)' : ''}, ${((performance.now() - t0) / 1000).toFixed(0)} s: ${bad ? 'FAILED' : 'ok'}`);
  }
} finally { rmSync(base, { recursive: true, force: true }); }
process.exit(bad ? 1 : 0);
