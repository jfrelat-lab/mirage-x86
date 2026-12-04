// test-x64-busybox.mjs — a static x86-64 busybox on cpu64 + MIRAGE-LINUX, applet by applet, against
// the same binary in the amd64 Alpine container (tools/x64-elf/Dockerfile's mirage-oracle-x64).
//
//   node tools/test-x64-busybox.mjs              # the gate: tools/x64-busybox/busybox against expected.json
//   node tools/test-x64-busybox.mjs -v           # and print what each case printed
//   node tools/test-x64-busybox.mjs --capture    # re-record stdout and exit status in the container (Docker)
//   node tools/test-x64-busybox.mjs -k sort      # the cases whose name contains "sort"
//
// The binary is busybox 1.36.1 (busybox.net/downloads/busybox-1.36.1.tar.bz2, sha256 b8cc24c9...de314),
// `make defconfig` with CONFIG_STATIC=y and CONFIG_TC off (it does not build against Linux 7.0's
// headers), built with Alpine's gcc 15.2 and musl: tools/x64-busybox/build.sh, which also writes the
// .config beside it. busybox is GPL-2.0; its source is at that URL. A static PIE.
//
// Each case runs in /w with the same files on both sides (FILES below), on both of cpu64's engines,
// and must print the container's stdout byte for byte and exit with its status. `ls -l` dates are
// normalised (the files' times differ between the two), and it lists files only: a directory's size
// and link count are the container's overlay filesystem's, not Linux's. Each case's stdin is empty unless
// it says. x87 in the exact model: musl formats through long double (printf's %.3f rounds there).
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'fs';
import { spawnSync } from 'child_process';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { runElf64 } from './x64-elf/harness.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'x64-busybox');
const EXPECTED = join(DIR, 'expected.json'), BB = join(DIR, 'busybox');
const IMAGE = 'mirage-oracle-x64';
const ENV = ['PATH=/usr/local/bin:/usr/bin:/bin', 'HOME=/root'];
const enc = (s) => new TextEncoder().encode(s);

const DATA = 'banana 3 yellow\napple 10 red\ncherry 7 dark red\ndate 1 brown\nelderberry 22 purple\nfig 5 green\n';
const FILES = { 'data.txt': DATA, 'sub/notes.txt': 'one note\n', 'sub/deeper/x.log': 'log line\n' };
/** MIRAGE-LINUX has no /etc/passwd of its own: uid and gid 0 named as the container's Alpine names them, for ls -l. */
const ETC = { '/etc/passwd': 'root:x:0:0:root:/root:/bin/sh\n', '/etc/group': 'root:x:0:root\n' };

/** name, argv (after busybox), optional stdin. */
export const CASES = [
  { n: 'echo', a: ['echo', 'hello', 'world'] },
  { n: 'echo -n -e', a: ['echo', '-ne', 'a\\tb\\n\\x41'] },
  { n: 'cat', a: ['cat', 'data.txt', 'sub/notes.txt'] },
  { n: 'ls -l', a: ['ls', '-l', 'data.txt', 'sub/notes.txt'] },
  { n: 'ls', a: ['ls', '-1', '-a', 'sub'] },
  { n: 'wc', a: ['wc', 'data.txt'] },
  { n: 'sort', a: ['sort', 'data.txt'] },
  { n: 'sort -n -k2', a: ['sort', '-n', '-k2', 'data.txt'] },
  { n: 'sort -r (stdin)', a: ['sort', '-r'], stdin: DATA },
  { n: 'sed', a: ['sed', '-e', 's/e/E/g', '-e', '3d', 'data.txt'] },
  { n: 'awk', a: ['awk', '{ n += $2; print NR ": " $1 " " length($0) } END { print "sum", n, n / NR }', 'data.txt'] },
  { n: 'grep', a: ['grep', '-n', 'an', 'data.txt'] },
  { n: 'grep -c (no match: status 1)', a: ['grep', '-c', 'zzz', 'data.txt'] },
  { n: 'grep -E', a: ['grep', '-E', '^[a-c].* [0-9]{2} ', 'data.txt'] },
  { n: 'sha256sum', a: ['sha256sum', 'data.txt', 'sub/notes.txt'] },
  { n: 'md5sum', a: ['md5sum', 'data.txt'] },
  { n: 'tr', a: ['tr', 'a-z', 'A-Z'], stdin: DATA },
  { n: 'tr -d -s', a: ['tr', '-s', ' ', '-d', 'aeiou'], stdin: 'a  lot   of    spaces\n' },
  { n: 'head', a: ['head', '-n', '2', 'data.txt'] },
  { n: 'tail', a: ['tail', '-n', '2', 'data.txt'] },
  { n: 'tail -c', a: ['tail', '-c', '12', 'data.txt'] },
  { n: 'expr', a: ['expr', '6', '*', '7', '+', '1'] },
  { n: 'expr (false)', a: ['expr', '3', '<', '2'] },
  { n: 'printf', a: ['printf', '%05d|%-4s|%x|%.3f|%c\\n', '42', 'ab', '255', '3.14159', 'z'] },
  { n: 'seq', a: ['seq', '3', '4', '19'] },
  { n: 'seq -s', a: ['seq', '-s', ',', '-w', '8', '11'] },
  { n: 'cut', a: ['cut', '-d', ' ', '-f', '1,3', 'data.txt'] },
  { n: 'cut -c', a: ['cut', '-c', '2-4', 'data.txt'] },
  { n: 'find', a: ['find', 'sub', '-name', '*.log'] },
  { n: 'find -type d', a: ['find', 'sub', '-type', 'd'] },
  { n: 'basename', a: ['basename', '/a/b/c.txt', '.txt'] },
  { n: 'dirname', a: ['dirname', '/a/b/c.txt'] },
  { n: 'true', a: ['true'] },
  { n: 'false', a: ['false'] },
  // sh -c: fork (vfork), execve, wait4, pipe, dup2, signals -- the applets it runs are /w/bin's copies of busybox.
  ...[
    ['execve', '/w/bin/echo hi'],
    ['exec', 'exec /w/bin/echo replaced; echo not reached'],
    ['fork, wait4, status', '/w/bin/echo a; /w/bin/false; echo st=$?; (exit 7); echo $?'],
    ['pipe', '/w/bin/echo hello | /w/bin/tr a-z A-Z'],
    ['three-stage pipe', '/w/bin/sort data.txt | /w/bin/head -n 4 | /w/bin/wc -l'],
    ['pipe of a loop', 'for i in 1 2 3; do /w/bin/echo $i; done | /w/bin/cat'],
    ['a big file through a pipe', '/w/bin/cat busybox | /w/bin/wc -c'],
    ['pipe into a subshell', 'echo a | (read x; echo "r=$x")'],
    ['command substitution', 'x=$(/w/bin/echo sub); echo "[$x] $(/w/bin/cat data.txt | /w/bin/wc -l)"'],
    ['redirection, dup2', '/w/bin/echo out > f.txt; /w/bin/cat f.txt; { /w/bin/echo e1 1>&2; } 2>&1 | /w/bin/cat'],
    ['pipeline status', '/w/bin/cat data.txt | /w/bin/cut -d " " -f1 | /w/bin/sort -r; /w/bin/false | /w/bin/true; echo $?'],
    ['trap a signal', 'trap "echo got" USR1; kill -USR1 $$; echo after'],
    ['the same signal twice', 'trap "echo got" USR1; kill -USR1 $$; kill -USR1 $$; echo after'],
    ['trap SIGCHLD', 'trap "echo chld" CHLD; /w/bin/true; echo done'],
    ['a signal ends it', 'kill -TERM $$; echo not reached'],
    ['trap EXIT', 'trap "echo bye" EXIT; /w/bin/echo x | /w/bin/tr x y'],
    ['kill a child', '/w/bin/sleep 5 & kill $!; wait $!; echo st=$?'],
    // Stage 7: a signal ends a wait (EINTR), the clock goes to the next deadline when everyone waits, a
    // process that makes no system call is preempted, a signal's default from another process ends the shell.
    ['a signal from a child ends the shell', '(kill -USR1 $$) & wait'],
    ['a trapped signal interrupts wait', 'trap "echo got" USR1; (/w/bin/sleep 1; kill -USR1 $$) & wait; echo st=$?'],
    ['everyone waits on the clock', '/w/bin/sleep 2 & /w/bin/sleep 1; echo one; wait; echo two'],
    ['a loop without system calls is preempted', 'while :; do :; done & /w/bin/sleep 0; kill $!; wait $!; echo st=$?'],
  ].map(([n, script]) => ({ n: 'sh: ' + n, a: ['sh', '-c', script] })),
];
/** sh's commands: busybox under their own names in /w/bin. */
const BIN = ['echo', 'cat', 'tr', 'wc', 'sort', 'head', 'cut', 'true', 'false', 'sleep'];

/** ls -l's dates ("Dec  3 21:57", "Dec  3  2025") and times are the files' own: one placeholder. */
const normalise = (c, s) => (c.a[0] === 'ls' && c.a.includes('-l') ? s.replace(/[A-Z][a-z]{2} [ \d]\d (?: \d{4}|\d\d:\d\d)/g, 'DATE') : s);
const dec = (b) => new TextDecoder().decode(b);

function runMirage(c, engine) {
  const bb = new Uint8Array(readFileSync(BB));
  const files = new Map([['busybox', bb], ...BIN.map((n) => ['bin/' + n, bb]), ...Object.entries({ ...FILES, ...ETC }).map(([k, v]) => [k, enc(v)])]);
  const r = runElf64(bb, ['/w/busybox', ...c.a], { env: ENV, files, engine, x87: 'exact', stdin: c.stdin ? enc(c.stdin) : undefined, max: 5e8 });
  return { stdout: normalise(c, dec(r.stdout)), status: r.status, fault: r.fault, unimplemented: r.unimplemented };
}

function capture() {
  const host = mkdtempSync(join(tmpdir(), 'bb-'));
  for (const [k, v] of Object.entries(FILES)) { mkdirSync(dirname(join(host, k)), { recursive: true }); writeFileSync(join(host, k), v); }
  writeFileSync(join(host, 'busybox'), readFileSync(BB), { mode: 0o755 });
  mkdirSync(join(host, 'bin'));
  for (const n of BIN) writeFileSync(join(host, 'bin', n), readFileSync(BB), { mode: 0o755 });
  const out = {};
  for (const c of CASES) {
    // Copied into the container's own /w (not run on the bind mount), the stdin from a file there. Not
    // exec'd, and not the script's last command (sh would exec it): as PID 1 a signal's default would
    // not end it -- the kernel spares init.
    const sh = 'cp -a /in/. /w/ && cd /w && /w/busybox "$@"' + (c.stdin ? ' < /w/.stdin' : ' < /dev/null') + '; exit $?';
    if (c.stdin) writeFileSync(join(host, '.stdin'), c.stdin); 
    const r = spawnSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', host + ':/in:ro', ...ENV.flatMap((e) => ['-e', e]), IMAGE, 'sh', '-c', sh, 'sh', ...c.a], { encoding: 'buffer' });
    if (r.error) throw r.error;
    out[c.n] = { stdout: normalise(c, dec(r.stdout)), status: r.status };
    console.log(`${c.n}: status ${r.status}, ${r.stdout.length} bytes`);
  }
  writeFileSync(EXPECTED, JSON.stringify(out, null, 1) + '\n');
}

const args = process.argv.slice(2);
if (args.includes('--capture')) { capture(); process.exit(0); }
const verbose = args.includes('-v'), k = args.includes('-k') ? args[args.indexOf('-k') + 1] : null;
const want = JSON.parse(readFileSync(EXPECTED, 'utf8'));
let pass = 0, runs = 0;
const fails = [];
for (const c of CASES) {
  if (k && !c.n.includes(k)) continue;
  for (const engine of ['interp', 'rec']) {
    runs++;
    const g = runMirage(c, engine), w = want[c.n];
    const d = [];
    if (g.stdout !== w.stdout) d.push(`stdout ${JSON.stringify(g.stdout.slice(0, 160))} want ${JSON.stringify(w.stdout.slice(0, 160))}`);
    if (g.status !== w.status) d.push(`status ${g.status} want ${w.status}`);
    if (g.fault) d.push(`fault ${g.fault.what} at ${g.fault.rip.toString(16)}`);
    if (g.unimplemented.size) d.push(`unanswered system calls ${[...g.unimplemented.keys()].join(' ')}`);
    if (verbose) console.log(`--- ${c.n} [${engine}] status ${g.status}\n${g.stdout}`);
    if (d.length) fails.push(`  x ${c.n} [${engine}]: ${d.join('; ')}`); else pass++;
  }
}
for (const f of fails) console.log(f);
console.log(`busybox applets vs Linux: ${pass}/${runs} runs passed`);
process.exitCode = fails.length ? 1 : 0;
