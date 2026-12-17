// test-x64-docker.mjs — amd64 Docker images on MIRAGE-LINUX: their own programs on cpu64, against the same image in Docker.
//
//   node tools/test-x64-docker.mjs              # the cases against tools/x64-docker/expected.json
//   node tools/test-x64-docker.mjs -v           # and print what each case printed
//   node tools/test-x64-docker.mjs --capture    # re-record stdout and exit status with `docker run` (Docker)
//   node tools/test-x64-docker.mjs -k alpine    # the cases whose name contains "alpine"
//   node tools/test-x64-docker.mjs --bench      # the speed cases too (instructions and host time), not compared
//
// The images are the local Docker's (alpine:latest, debian:bookworm-slim, golang:1.25-bookworm, linux/amd64), laid
// out as OASIS lays them (tools/oasis.mjs: an image's `dockerLocal` layer, `docker image save`, nothing fetched) in
// ~/.cache/oasis. Nothing of theirs is committed, only the expectations: an image the local Docker does not have is
// skipped, and the test says so. Each case runs as `oasis run` runs an image (tools/linux/run.mjs's machine, its
// entry or a command), the x86-64 programs on cpu64's recompiler (src/cpu64/linux64.js, enableLinux64), the script
// through the image's own shell -- busybox ash, dash, bash -- and must print what `docker run --rm --platform
// linux/amd64 <image> <argv>` prints, byte for byte, and end with its status.
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { homedir } from 'os';
import { createHash } from 'crypto';
import { spawnSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { Machine } from '../src/machine.js';
import { installLinux } from '../src/linux.js';
import { linuxRoot, hostOver } from './oasis.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'x64-docker');
const EXPECTED = join(DIR, 'expected.json');
const flag = (f) => process.argv.includes(f);
const pick = process.argv.includes('-k') ? process.argv[process.argv.indexOf('-k') + 1] : '';

const IMAGES = { alpine: 'alpine:latest', debian: 'debian:bookworm-slim', golang: 'golang:1.25-bookworm' };
// What runs the same on both sides: nothing that names the host, the container's id, a date or a process id.
const SH = [
  'uname -sm; echo $((6 * 7)); ls /usr | head -3',
  'seq 1 2000 | sha256sum; seq 5 | sort -r | tr "\\n" " "; echo',
  'mkdir -p /tmp/a/b && echo hi > /tmp/a/b/f && cat /tmp/a/b/f && chmod 640 /tmp/a/b/f && stat -c "%a %s %n" /tmp/a/b/f',
  'touch -d @1700000000 /tmp/t && stat -c %Y /tmp/t; chown 1:1 /tmp/t; echo chown $?',
  'id -u; id -g; (sleep 0.05; echo background) & wait; echo waited $?',
  'x=$(echo sub shell | wc -c); echo $x; sh -c "exit 3"; echo status $?',
  'f() { echo in f $1; return 4; }; f arg; echo $?; case abc in a*) echo matched;; esac',
  'for i in 1 2 3 4 5 6 7 8; do echo $i; done | while read n; do echo $((n * n)); done | tail -n 2',
].join('; ');
const CASES = [
  { n: 'alpine sh -c', img: 'alpine', argv: ['/bin/sh', '-c', SH + '; cat /etc/alpine-release; exit 5'] },
  { n: 'alpine busybox applets', img: 'alpine', argv: ['/bin/sh', '-c', 'echo b a c | tr " " "\\n" | sort | uniq -c; printf "%05.1f|%x\\n" 3.14159 255; '
    + 'echo "k=v" | awk -F= "{ print \\$2 \\$1 }"; echo hello | sed "s/l/L/g"; expr 7 \\* 6; basename /a/b/c.txt .txt; find /etc/apk -name "*.list" | head -2'] },
  // musl reads and prints decimals through long double, the x87 at 64 bits (src/cpu64/x87.js).
  // /proc/self/exe: a script's interpreter, where its links end (Ubuntu's env, one program of many names, reads it).
  { n: 'debian own program', img: 'debian', argv: ['/bin/sh', '-c', 'printf "#!/usr/bin/perl\nprint readlink(q(/proc/self/exe)), qq(\\n);\n" > /tmp/p; chmod +x /tmp/p; /tmp/p; stat -c "%F %N" /proc/self/exe; stat -L -c %F /proc/self/exe'] },
  { n: 'alpine floats', img: 'alpine', argv: ['/bin/sh', '-c', 'printf "%.17g %.17g %.17g %.17g %.20f\\n" 8.1 0.1 1e23 123456.789 2.675; awk \'BEGIN { printf "%.17g %.17g %.17g\\n", 8.1 * 3, exp(1), log(10) }\''] },
  { n: 'alpine apk', img: 'alpine', argv: ['/sbin/apk', 'info', '-e', 'musl'] },
  { n: 'debian bash -c', img: 'debian', argv: ['/bin/bash', '-c', SH + '; echo ${BASH_VERSINFO[0]}; declare -A m=([x]=1 [y]=2); echo ${m[y]} ${#m[@]}; '
    + 'a=(one two three); echo ${a[1]} ${#a[@]}; [[ abc =~ b(c) ]] && echo ${BASH_REMATCH[1]}; cat /etc/debian_version; exit 6'] },
  { n: 'debian dash -c', img: 'debian', argv: ['/bin/sh', '-c', SH + '; setsid true; echo setsid $?'] },
  { n: 'debian coreutils', img: 'debian', argv: ['/bin/bash', '-c', 'dpkg -l | wc -l; dpkg -s coreutils | grep -c Version; ls /usr/share/doc/bash | head -1; '
    + 'echo "b,2\na,1" | sort -t, -k2 | cut -d, -f1 | paste -sd:; od -An -tx1 -N4 /bin/bash; mawk "BEGIN { printf \\"%.3f\\n\\", atan2(1, 1) * 4 }"'] },
  { n: 'golang go version', img: 'golang', argv: ['/usr/local/go/bin/go', 'version'] },
  { n: 'golang go env', img: 'golang', argv: ['/usr/local/go/bin/go', 'env', 'GOOS', 'GOARCH', 'GOROOT', 'CGO_ENABLED'] },
  // Go programs from a shell, one after another: each its own address space beside bash's, threads and all.
  { n: 'golang go list from bash', img: 'golang', argv: ['/bin/bash', '-c', 'go list -deps fmt | wc -l; go list -f "{{.Name}} {{len .GoFiles}}" strings os; go list std | grep -c net/'] },
  { n: 'golang go mod init', img: 'golang', argv: ['/bin/bash', '-c', 'mkdir /tmp/m && cd /tmp/m && go mod init example.com/m 2>&1; cat go.mod; go mod edit -require=example.com/x@v1.0.0 && grep -c require go.mod'] },
  { n: 'golang gofmt', img: 'golang', argv: ['/bin/bash', '-c', 'printf "package main\\nimport \\"fmt\\"\\nfunc main(){fmt.Println( 1+2 )}\\n" > /tmp/x.go; gofmt /tmp/x.go; gofmt -l /tmp; echo $?'] },
];
// Speed (--bench): the same work in each image, amd64 against OASIS's i386 image of the same distribution
// (linux/docker-alpine, linux/debian-bookworm, when ~/.cache/oasis has them: nothing is fetched), each run
// in a process of its own (one machine per process), alternated, three times; instructions and host time.
const I386 = { alpine: 'docker-alpine', debian: 'debian-bookworm' };
const BENCH = [
  { n: 'loop', sh: 'i=0; while [ $i -lt 20000 ]; do i=$((i+1)); done; echo $i' },
  { n: 'sha256', sh: 'seq 1 200000 | sha256sum' },
  { n: 'spawn', sh: 'for i in $(seq 30); do /bin/true; done; echo ok' },
  { n: 'ls -R', sh: 'ls -lR /usr > /dev/null; echo ok' },
];

const have = (ref) => spawnSync('docker', ['image', 'inspect', '-f', '{{.Os}}/{{.Architecture}}', ref], { encoding: 'utf8' }).stdout.trim() === 'linux/amd64';
const roots = new Map();
/** The image's tree as OASIS builds it (cached in ~/.cache/oasis after the first time), and its environment (Config.Env, as docker run gives it). */
async function hostOf(img) {
  if (img.endsWith('/386')) {
    const m = JSON.parse(readFileSync(join(DIR, '..', '..', 'oasis', 'images', 'linux', I386[img.slice(0, -4)] + '.json'), 'utf8'));
    if (!roots.has(img)) roots.set(img, { host: hostOver(await linuxRoot(m)), env: ['PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', 'HOME=/root'] });
    return roots.get(img);
  }
  if (!roots.has(img)) {
    const ref = IMAGES[img], info = JSON.parse(spawnSync('docker', ['image', 'inspect', ref], { encoding: 'utf8' }).stdout)[0];
    const env = [...(info.Config.Env || []), ...(info.Config.Env || []).some((e) => e.startsWith('HOME=')) ? [] : ['HOME=/root']];
    roots.set(img, { host: hostOver(await linuxRoot({ world: 'linux', layers: [{ dockerLocal: ref, id: info.Id, platform: 'linux/amd64' }] })), env });
  }
  return roots.get(img);
}

/** One run, as tools/linux/run.mjs runs an OASIS image: { stdout, status, instret, secs }. */
async function run(img, argv) {
  const { enableLinux64 } = await import('../src/cpu64/linux64.js');
  const mc = new Machine({ memSize: 256 << 20, ramSize: 256 << 20, cpu: '686' });
  const out = [];
  const lx = installLinux(mc, { onOutput: (fd, b) => { if (fd !== 2) out.push(...b); } });
  const { host, env } = await hostOf(img);
  lx.host = host;
  lx.chdir('/');
  lx.epoch = 1700000000;
  lx.stdin = new Uint8Array(0);
  if (!img.endsWith('/386')) enableLinux64(lx, mc, { engine: 'rec' });
  lx.load(lx.readFile(argv[0]), argv, env);
  const t0 = performance.now();
  while (!lx.done && mc.cpu.cycles < 2e10) mc.runSlice(200000);
  const instret = lx.x64 && lx.x64.cpu ? Math.max(mc.cpu.cycles, lx.x64.cpu.instret) : mc.cpu.cycles;   // the last process's end is not ticked
  return { stdout: Buffer.from(out).toString('latin1'), status: lx.done ? lx.status : -1, instret, secs: (performance.now() - t0) / 1000 };
}

/**
 * The image's shell on the console, as the page's terminal has it (src/linuxrun.js): it waits for a key, the
 * machine gives the time back (machine.blocked, linux64's pause), lines are typed, and it goes on. Not Docker's
 * (a container's shell without a tty prints no prompt): checked by itself -- the prompt, each answer, the end.
 */
async function interactive(img, argv, lines) {
  const { enableLinux64 } = await import('../src/cpu64/linux64.js');
  const mc = new Machine({ memSize: 256 << 20, ramSize: 256 << 20, cpu: '686' });
  const lx = installLinux(mc, {});
  const { host, env } = await hostOf(img);
  lx.host = host; lx.chdir('/'); lx.epoch = 1700000000;
  lx.consoleStdio();
  let screen = '';
  lx.console = { write: (b) => { screen += Buffer.from(b).toString('latin1'); } };
  enableLinux64(lx, mc, { engine: 'rec' });
  lx.load(lx.readFile(argv[0]), argv, [...env, 'TERM=linux']);
  let waits = 0;
  const settle = () => { for (let n = 0; !lx.done && n < 20000; n++) { mc.runSlice(20000); if (mc.blocked) { waits++; return; } } };
  settle();
  for (const l of lines) { if (lx.done) break; lx.ttyInput([...l + '\r'].map((c) => c.charCodeAt(0))); mc.blocked = false; settle(); }
  return { screen, status: lx.done ? lx.status : -1, waits };
}
const INTERACTIVE = [
  { n: 'alpine interactive sh', img: 'alpine', argv: ['/bin/sh'], lines: ['echo $((6 * 7))', 'cd /etc && pwd', 'exit 7'],
    want: ['/ # ', '42', '/etc # ', 'exit 7'], status: 7 },
  { n: 'debian interactive bash', img: 'debian', argv: ['/bin/bash'], lines: ['echo ${BASH_VERSINFO[0]}$((6 * 7))', 'exit 8'],
    want: ['root@', ':/# ', '542'], status: 8 },
];

if (process.argv.includes('--bench-one')) {                            // one measurement, in this process alone
  const [img, n] = process.argv.slice(process.argv.indexOf('--bench-one') + 1);
  const r = await run(img, ['/bin/sh', '-c', BENCH.find((b) => b.n === n).sh]);
  console.log(JSON.stringify({ instret: r.instret, secs: r.secs, out: r.stdout.trim().slice(0, 40), status: r.status }));
  process.exit(0);
}
const expected = existsSync(EXPECTED) ? JSON.parse(readFileSync(EXPECTED, 'utf8')) : {};
const active = CASES.filter((c) => c.n.includes(pick));
const missing = [...new Set(active.map((c) => c.img))].filter((i) => !have(IMAGES[i]));
if (flag('--capture')) {
  for (const c of active) {
    if (missing.includes(c.img)) { console.log(`  - ${c.n}: ${IMAGES[c.img]} is not in the local Docker`); continue; }
    const r = spawnSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-w', '/', '-e', 'HOME=/root', IMAGES[c.img], ...c.argv], { encoding: 'latin1' });
    expected[c.n] = { argv: c.argv, image: IMAGES[c.img], stdout: r.stdout, status: r.status, from: 'docker run --platform linux/amd64 (OrbStack, Rosetta 2)' };
    console.log(`${c.n}: status ${r.status}, ${r.stdout.length} bytes${r.stderr ? ', stderr: ' + r.stderr.trim().slice(0, 200) : ''}`);
  }
  writeFileSync(EXPECTED, JSON.stringify(expected, null, 1) + '\n');
  process.exit(0);
}

let pass = 0, fail = 0;
const t0 = performance.now();
for (const c of active) {
  if (missing.includes(c.img)) continue;
  const e = expected[c.n];
  if (!e) { console.log(`  ? ${c.n}: no expectation (--capture)`); fail++; continue; }
  const r = await run(c.img, c.argv);
  const why = [];
  if (r.stdout !== e.stdout) {
    const a = r.stdout.split('\n'), b = e.stdout.split('\n'), i = a.findIndex((l, j) => l !== b[j]);
    why.push(`stdout differs at line ${i + 1}: got ${JSON.stringify(a[i])}, want ${JSON.stringify(b[i])}`);
  }
  if (r.status !== e.status) why.push(`status ${r.status}, want ${e.status}`);
  if (why.length) { fail++; console.log(`  x ${c.n}: ${why.join('; ')}`); } else pass++;
  if (flag('-v')) process.stdout.write(r.stdout.replace(/^/gm, `    ${c.n}| `) + '\n');
}
for (const c of INTERACTIVE.filter((x) => x.n.includes(pick) && !missing.includes(x.img) && have(IMAGES[x.img]))) {
  const r = await interactive(c.img, c.argv, c.lines);
  const why = c.want.filter((w) => !r.screen.includes(w)).map((w) => `no ${JSON.stringify(w)} on the screen`);
  if (r.status !== c.status) why.push(`status ${r.status}, want ${c.status}`);
  if (r.waits < c.lines.length) why.push(`waited for input ${r.waits} times, want ${c.lines.length} or more`);
  if (why.length) { fail++; console.log(`  x ${c.n}: ${why.join('; ')}`); } else pass++;
  if (flag('-v')) process.stdout.write(r.screen.replace(/^/gm, `    ${c.n}| `) + '\n');
}
// Keep (src/snapshot.js, as machines.html keeps a moment): alpine's shell at its prompt, a variable set and a
// directory changed, kept and packed, then taken back into a machine built afresh as the page builds it -- the
// running CPU64's registers through linuxrun.js's keepX64 hook -- and typed at: it goes on where it was.
if ('alpine keep'.includes(pick) && !missing.includes('alpine') && have(IMAGES.alpine)) {
  const { enableLinux64 } = await import('../src/cpu64/linux64.js'), snap = await import('../src/snapshot.js'), { keepX64 } = await import('../src/linuxrun.js');
  const { host, env } = await hostOf('alpine');
  const make = () => {
    const mc = new Machine({ memSize: 256 << 20, ramSize: 256 << 20, cpu: '686' }), lx = installLinux(mc, {}), o = { screen: '' };
    lx.host = host; lx.chdir('/'); lx.epoch = 1700000000; lx.consoleStdio();
    lx.console = { write: (b) => { o.screen += Buffer.from(b).toString('latin1'); } };
    enableLinux64(lx, mc, { engine: 'rec' });
    lx.load(lx.readFile('/bin/sh'), ['/bin/sh'], [...env, 'TERM=linux']);
    keepX64(lx, mc, snap.snapHook);
    return { mc, lx, o };
  };
  const settle = ({ mc, lx }) => { for (let n = 0; !lx.done && n < 20000; n++) { mc.runSlice(20000); if (mc.blocked) return; } };
  const typeIn = (m, l) => { m.lx.ttyInput([...l + '\r'].map((ch) => ch.charCodeAt(0))); m.mc.blocked = false; settle(m); };
  const a = make(); settle(a); typeIn(a, 'X=kept; cd /etc');
  const bytes = await snap.packSnapshot(snap.saveMachine(a.mc), {});
  a.mc.rec.reset();
  const b = make(), { snap: kept } = await snap.unpackSnapshot(bytes);
  snap.loadMachine(b.mc, kept); b.mc.blocked = false;
  typeIn(b, 'echo $X $((6*7)); pwd'); typeIn(b, 'exit 3');
  const got = b.o.screen.replace(/\x1b\[6n/g, '');
  if (got === 'echo $X $((6*7)); pwd\r\nkept 42\r\n/etc\r\n/etc # exit 3\r\n' && b.lx.status === 3) pass++;
  else { fail++; console.log(`  x alpine keep: after the restore ${JSON.stringify(got)}, status ${b.lx.done ? b.lx.status : 'running'}`); }
}
// The machine's instruction count (its clock) goes on through processes: three runs of /bin/true from the
// shell count about three times what one adds to the shell alone, each process's last run included.
if ('debian count'.includes(pick) && !missing.includes('debian') && have(IMAGES.debian)) {
  const n = async (sh) => (await run('debian', ['/bin/sh', '-c', sh])).instret;
  const n0 = await n('true'), n1 = await n('/bin/true'), n3 = await n('/bin/true; /bin/true; /bin/true');
  const one = n1 - n0, two = n3 - n1;
  if (one > 0 && two > 1.8 * one && two < 2.2 * one) pass++;
  else { fail++; console.log(`  x debian count: the shell ${n0}, one /bin/true adds ${one}, two more add ${two} (want about ${2 * one})`); }
}
if (flag('--bench')) {
  const cached = (d) => { const m = JSON.parse(readFileSync(join(DIR, '..', '..', 'oasis', 'images', 'linux', d + '.json'), 'utf8'));
    return m.layers.every((l) => existsSync(join(homedir(), '.cache', 'oasis', 'layers', createHash('sha256').update(JSON.stringify(l)).digest('hex').slice(0, 16), '.oasis-done'))); };
  const one = (img, n) => JSON.parse(spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--bench-one', img, n], { encoding: 'utf8' }).stdout.trim().split('\n').pop());
  const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
  for (const img of Object.keys(I386).filter((i) => !missing.includes(i))) for (const b of BENCH) {
    const sides = [img, ...(cached(I386[img]) ? [img + '/386'] : [])], runs = Object.fromEntries(sides.map((s) => [s, []]));
    for (let k = 0; k < 3; k++) for (const s of sides) runs[s].push(one(s, b.n));
    const line = sides.map((s) => { const r = runs[s], i = med(r.map((x) => x.instret)), t = med(r.map((x) => x.secs));
      return `${s.endsWith('/386') ? 'i386' : 'amd64'} ${(i / 1e6).toFixed(1)} M instr ${t.toFixed(2)} s ${(i / t / 1e6).toFixed(1)} M/s`; });
    console.log(`  bench ${img} ${b.n}: ${line.join(' | ')} (${runs[img][0].out})`);
  }
}
if (missing.length) console.log(`  skipped the cases of ${missing.map((i) => IMAGES[i]).join(', ')}: not in the local Docker (docker pull --platform linux/amd64 <image>)`);
console.log(`amd64 Docker images vs Docker: ${pass}/${pass + fail} cases passed (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
process.exitCode = fail ? 1 : 0;
