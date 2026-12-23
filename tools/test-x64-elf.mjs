// test-x64-elf.mjs — static x86-64 Linux programs on cpu64 + MIRAGE-LINUX, against a real Linux.
//
//   node tools/test-x64-elf.mjs              # the gate: tools/x64-elf/bin/* against expected.json
//   node tools/test-x64-elf.mjs -v           # and print each program's output
//   node tools/test-x64-elf.mjs --build      # rebuild the binaries from tools/x64-elf/src (Docker)
//   node tools/test-x64-elf.mjs --capture    # re-record stdout and exit codes on the oracle (Docker)
//   node tools/test-x64-elf.mjs --lock       # re-record the system call sequences (MIRAGE's, see below)
//   node tools/test-x64-elf.mjs --no-lockstep  # skip the recompiler/interpreter lockstep runs
//   node tools/test-x64-elf.mjs --build-glibc  # build the glibc programs, copy Debian's files (Docker; local only)
//   node tools/test-x64-elf.mjs --build-go     # build the Go programs of tools/x64-go/src (Docker; local only)
//   node tools/test-x64-elf.mjs --only=glibc   # the cases whose name starts so (with --capture too)
//
// Every program runs on both of cpu64's engines, the interpreter and the recompiler (rec.js), each
// against the oracle; then in lockstep, the two compared state for state after every block.
//
// The programs are ours (tools/x64-elf/src/*.c), built with Alpine's gcc + musl as
// `gcc -static -no-pie -O2 -s` in the image tools/x64-elf/Dockerfile makes (mirage-oracle-x64).
// The binaries are committed beside their sources, so the gate needs no Docker.
// The glibc cases (stage 8) are the exception: Debian's glibc, libraries and programs are not committed,
// only their expectations; --build-glibc makes tools/x64-glibc/bin and root (gitignored), and without
// them the gate skips those cases and says so. So are the Go ones (stage 9): tools/x64-go/src is ours, standard
// library only, built static by the official golang image (--build-go) into x64-go/bin, gitignored.
//
// Compared, per program: stdout byte for byte, the exit status, and the sequence of system call
// names. stdout and the status are the oracle's: the same binary run in the amd64 container. The
// container runs under Rosetta 2 on this Mac (OrbStack; /proc/cpuinfo says "VirtualApple"), whose
// ptrace shows the ARM64 calls Rosetta makes, not the program's x86-64 ones, so strace cannot record
// the sequence there (docs/notes/x86-64.md). The sequences in expected.json are MIRAGE's, read by
// hand against musl's source and the program, and locked: a change to them is a change to review,
// not an oracle's verdict. Each entry says which (`syscallsFrom`).
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'fs';
import { execFileSync, spawnSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { runElf64, lockstepElf64 } from './x64-elf/harness.mjs';
import { rt64 } from '../src/hle/rt64.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'x64-elf');
const EXPECTED = join(DIR, 'expected.json');
const IMAGE = 'mirage-oracle-x64';
const ENV = ['PATH=/usr/local/bin:/usr/bin:/bin', 'HOME=/root', 'MIRAGE_TEST=yes'];

/**
 * The programs and how they are run. `hw`: where the oracle is wrong, [what it printed, what silicon
 * prints] and the evidence (`hwWhy`); the gate fails if the oracle's output no longer has it.
 */
const THREADS = ['thr_join', 'thr_cond', 'thr_atomic', 'thr_tls', 'thr_cancel', 'thr_signal', 'thr_futex', 'thr_spawn'];
// glibc (below): x64-dyn's two, x64-elf's static programs built again against glibc, x64-glibc/src's own.
const GLIBC_FROM_ELF = ['args', 'floats', 'malloc', 'files', 'sort', 'sha256', 'jmp', 'signals', 'clock', 'auxv', 'mapcode'];
const GLIBC_PROGS = ['hello', 'dl', ...GLIBC_FROM_ELF, 'stdio', 'strings', 'locale', 'spawn', 'libm', 'faults', 'waitid', 'epoll', 'mman'];
const GLIBC_ARGS = { hello: ['a'], args: ['one', 'two words', ''], auxv: ['x'] };
const GLIBC_HW = {
  floats: { x87exact: true, hw: ['inf -inf nan ', 'inf -inf -nan '], hwWhy: 'as floats (musl)' },
  spawn: {
    hw: [['vfork child wrote 0 ', 'vfork child wrote 1 '], ['posix_spawn missing: 0\n  its status 127\n', 'posix_spawn missing: No such file or directory\n']],
    hwWhy: 'a CLONE_VM | CLONE_VFORK child shares its parent\'s memory, and the parent waits until it execs or ends (clone(2)): the parent '
      + 'sees what the child wrote, and posix_spawn of a missing program returns ENOENT (glibc 2.36 spawni.c: the child writes its execve '
      + 'error into args.err). Under Rosetta for Linux the child does not share the memory: the parent reads 0, posix_spawn returns 0 and '
      + 'the child exits 127 (SPAWN_ERROR).',
  },
  faults: {
    hw: [0, 1].flatMap((alt) => [[`write read-only: sig 11 code 1 addr right alt ${alt}`, `write read-only: sig 11 code 2 addr right alt ${alt}`],
      [`ud2: sig 4 code 1 addr right alt ${alt}`, `ud2: sig 4 code 2 addr right alt ${alt}`]]),
    hwWhy: 'a write to a present read-only page is SEGV_ACCERR (2) and #UD is ILL_ILLOPN (2) on Linux (arch/x86/mm/fault.c '
      + 'bad_area_access_error; arch/x86/kernel/traps.c do_error_trap for X86_TRAP_UD). Rosetta for Linux reports SEGV_MAPERR and ILL_ILLOPC (1).',
  },
};
const GLIBC_LIBS = ['libc.so.6', 'libm.so.6', 'libgcc_s.so.1', 'libselinux.so.1', 'libpcre2-8.so.0', 'libacl.so.1', 'libattr.so.1', 'libgmp.so.10'];
// Programs of the image, run as the image has them (/bin/sh is dash, as Debian's).
const DEBIAN_BINS = ['dash', 'ls', 'cat', 'env', 'sort', 'sed', 'grep', 'echo', 'head', 'tail', 'wc', 'tr', 'cut', 'uniq', 'seq', 'expr', 'printf',
  'md5sum', 'sha256sum', 'basename', 'uname', 'mkdir', 'rm', 'cp', 'stat'];
const DEBIAN = [
  ['echo', '/bin/echo', 'hello', 'from', 'coreutils'],
  ['env', '/bin/env'],
  ['ls', '/bin/ls', '-1a', '/w'],
  ['uname', '/bin/uname', '-m', '-s'],
  ['seq', '/bin/seq', '-s', ',', '1', '3', '30'],
  ['expr', '/bin/expr', '123456789', '*', '987654321'],
  ['printf', '/bin/printf', '%s=%05.1f|%x\\n', 'pi', '3.14159', '255'],
  ['sha256sum', '/bin/sha256sum', '/bin/dash'],
  ['stat', '/bin/stat', '-c', '%s %F %n', '/bin/dash', '/w/plug.so'],
  ['sort', '/bin/sh', '-c', 'printf "3\\n10\\n2\\nb\\na\\n" | sort -n | cat -n; env -i A=1 B=2 /bin/env; seq 5 | sed -n "2,4p" | tr "\\n" +; echo; '
    + 'grep -c ELF /bin/dash; echo $?'],
  ['dash', '/bin/dash', '-c', 'echo $((6 * 7)); for i in 3 1 2; do echo $i; done | sort -r | tr "\\n" " "; echo; x=$(echo sub shell); echo "$x" | wc -c; '
    + 'f() { return $1; }; f 5; echo status $?; case abc in a*) echo matched;; esac; exit 4'],
  ['pipes', '/bin/sh', '-c', 'seq 1 200 | grep 7 | sed -e "s/7/seven/" | head -n 5 | cut -c1-6 | sort | uniq -c | md5sum; '
    + 'echo b a c | tr " " "\\n" | sort > /tmp/s; cat /tmp/s | tail -n 2; mkdir -p /tmp/d/e; cp /tmp/s /tmp/d/e/t; ls /tmp/d/e; rm -r /tmp/d; ls /tmp; basename /a/b/c.txt .txt'],
];
// Go (stage 9): static, CGO_ENABLED=0, built by golang:1.25-bookworm (amd64). Each its own program in /w (exec runs
// itself again as its child). goroutines, timers, exec and http run several threads; signals needs preemption by
// SIGURG on the signal stack and faults turned into panics.
const GO_PROGS = [['hello', ['a', 'b c']], ['goroutines'], ['timers'], ['signals'], ['maps'], ['exec'], ['http'], ['gc']];
const CASES = [
  { name: 'hello' },
  { name: 'args', args: ['one', 'two words', ''] },
  {
    name: 'floats', hw: ['inf -inf nan ', 'inf -inf -nan '],
    // musl formats and parses through long double, the x87 at 64 bits: its printf rounds with
    // `2/LDBL_EPSILON` (2^64) + small, its digit loop multiplies by 1e9 at 64 bits, strtod scales at
    // 64 bits. The double model (an option) does those at 53, so the output differs. Run in the
    // exact model it must print what Linux prints; in the double model, what expected.json's
    // `stdoutDouble` locks (--lock), which must still differ from Linux.
    x87exact: true,
    hwWhy: 'DIVSD 0/0 is the default NaN fff8000000000000 (SDM vol. 1, 4.8.3.7), so musl prints "-nan". Rosetta for Linux '
      + '(OrbStack) returns ARM\'s default NaN 7ff8000000000000; macOS Rosetta and Unicorn return fff8 (tools/x64-cases.mjs "DIVSS 0/0").',
  },
  { name: 'malloc' },
  { name: 'files' },
  { name: 'hop' },
  { name: 'events' },
  { name: 'napsig' },
  { name: 'mapspace', untraced: true },   // 96 times the same three calls
  { name: 'maplock', untraced: true },   // two processes whose calls interleave
  { name: 'sort' },
  { name: 'sha256' },
  { name: 'jmp' },
  { name: 'auxv', args: ['x'] },
  { name: 'signals' },
  { name: 'clock' },
  { name: 'mapcode' },
  // Threads (stage 7): clone(CLONE_VM), futex, TLS by FS base, signals to threads. Each prints only after its
  // joins. `untraced`: their system calls interleave where a quantum ends, which is an instruction for the
  // interpreter and a block for the recompiler, so the sequence is not the same on both engines and is not
  // locked (the lockstep runs them with the same switches on both).
  ...THREADS.map((name) => ({ name, untraced: true, self: name === 'thr_spawn' })),
  // Dynamic (stage 7): tools/x64-dyn, built without -static. PT_INTERP names musl's ld.so,
  // /lib/ld-musl-x86_64.so.1 (musl 1.2.6, MIT; its libc too), copied from the image into x64-dyn/lib.
  // The container runs each with every file of x64-dyn/bin beside it, as MIRAGE does (dl opens plug.so).
  { name: 'dyn hello', file: 'hello', dyn: true, args: ['a'] },
  { name: 'dyn dl', file: 'dl', dyn: true },
  { name: 'dyn rt', file: 'rt', dyn: true },   // the C runtime's leaf functions: libc's here, src/hle/rt64.js's below
  ...THREADS.map((name) => ({ name: 'dyn ' + name, file: name, dyn: true, untraced: true })),
  // glibc (stage 8): Debian bookworm's glibc 2.36 and gcc 12 (tools/x64-glibc/Dockerfile, mirage-oracle-glibc).
  // Nothing of Debian's is committed: `--build-glibc` compiles the programs into x64-glibc/bin and copies
  // ld-linux-x86-64.so.2, the libraries, the C.UTF-8 locale and a few of the image's own programs into
  // x64-glibc/root, the guest's file system (both gitignored); without them these cases are skipped.
  // The programs: x64-dyn's and most of x64-elf's again, and x64-glibc/src's (stdio, string functions,
  // locales, posix_spawn/system/popen, libm). Then programs of the image itself, as Debian built them.
  // floats: the same Rosetta NaN as musl's, and long double printed: both x87 models, as musl's (above).
  ...GLIBC_PROGS.map((file) => ({ name: 'glibc ' + file, file, glibc: true, untraced: true, args: GLIBC_ARGS[file], ...GLIBC_HW[file] })),
  ...THREADS.map((name) => ({ name: 'glibc ' + name, file: name, glibc: true, untraced: true })),
  ...DEBIAN.map(([name, path, ...args]) => ({ name: 'debian ' + name, path, args, glibc: true, untraced: true })),
  ...GO_PROGS.map(([file, args]) => ({ name: 'go ' + file, file, go: true, untraced: true, args })),
];

const DYN = join(dirname(fileURLToPath(import.meta.url)), 'x64-dyn'), LDSO = '/lib/ld-musl-x86_64.so.1';
const GLIBC = join(dirname(fileURLToPath(import.meta.url)), 'x64-glibc'), GIMAGE = 'mirage-oracle-glibc';
const ROOT = join(GLIBC, 'root');
const haveGlibc = existsSync(join(ROOT, 'lib64', 'ld-linux-x86-64.so.2')) && existsSync(join(GLIBC, 'bin'));
const GO = join(dirname(fileURLToPath(import.meta.url)), 'x64-go'), GOIMAGE = 'golang:1.25-bookworm';
const haveGo = GO_PROGS.every(([f]) => existsSync(join(GO, 'bin', f)));
const fileOf = (c) => c.file || c.name;
const binOf = (c) => join(c.go ? GO : c.glibc ? GLIBC : c.dyn ? DYN : DIR, 'bin');
const progOf = (c) => c.path || '/w/' + fileOf(c);
const argvOf = (c) => [progOf(c), ...(c.args || [])];
const bytes = (p) => new Uint8Array(readFileSync(p));
/** Every file under `dir`, as [its path below dir, beginning with /, the full path]. */
const walk = (dir, at = '') => readdirSync(join(dir, at), { withFileTypes: true })
  .flatMap((d) => (d.isDirectory() ? walk(dir, at + '/' + d.name) : [[at + '/' + d.name, join(dir, at, d.name)]]));
/**
 * What the guest's file system holds besides the program: for a musl one, ld.so in /lib and every file of
 * x64-dyn/bin in /w; for a glibc one, x64-glibc/root at / and every file of x64-glibc/bin in /w.
 */
const filesOf = (c) => {
  if (c.go) return new Map([[fileOf(c), bytes(join(GO, 'bin', fileOf(c)))]]);
  if (c.glibc) return new Map([...walk(ROOT).map(([p, f]) => [p, bytes(f)]), ...readdirSync(join(GLIBC, 'bin')).map((f) => [f, bytes(join(GLIBC, 'bin', f))])]);
  if (c.dyn) return new Map([[LDSO, bytes(join(DYN, 'lib', 'ld-musl-x86_64.so.1'))], ...readdirSync(join(DYN, 'bin')).map((f) => [f, bytes(join(DYN, 'bin', f))])]);
  return new Map(c.self ? [[fileOf(c), elfOf(c)]] : []);                    // one that starts itself
};
const flag = (f) => process.argv.includes(f);
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7);   // a name prefix: those cases alone

if (flag('--build-glibc')) {
  execFileSync('docker', ['build', '--platform', 'linux/amd64', '-q', '-t', GIMAGE, GLIBC], { stdio: 'inherit' });
  const sh = ['set -e', 'rm -rf bin root', 'mkdir -p bin root/lib64 root/lib/x86_64-linux-gnu root/usr/lib/locale root/bin',
    'for f in hello dl; do gcc -O2 -s -rdynamic -o bin/$f ../x64-dyn/src/$f.c; done', 'gcc -O2 -s -shared -fPIC -o bin/plug.so ../x64-dyn/src/plug.c',
    `for f in ${[...GLIBC_FROM_ELF, ...THREADS].join(' ')}; do gcc -O2 -s -o bin/$f ../x64-elf/src/$f.c -lm; done`,
    'for f in src/*.c; do gcc -O2 -s -o bin/$(basename $f .c) $f -lm; done',
    'cp -L /lib64/ld-linux-x86-64.so.2 root/lib64/',
    `for l in ${GLIBC_LIBS.join(' ')}; do cp -L /lib/x86_64-linux-gnu/$l root/lib/x86_64-linux-gnu/; done`,
    'cp -r /usr/lib/locale/C.utf8 root/usr/lib/locale/',
    `for b in ${DEBIAN_BINS.join(' ')}; do cp -L /bin/$b root/bin/; done`, 'ln -s dash root/bin/sh'].join('; ');
  execFileSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${join(GLIBC, '..')}:/t`, '-w', '/t/x64-glibc', GIMAGE, 'sh', '-c', sh], { stdio: 'inherit' });
  console.log('built', readdirSync(join(GLIBC, 'bin')).join(' '), '| root:', walk(ROOT).length, 'files');
  process.exit(0);
}

if (flag('--build-go')) {
  const progs = GO_PROGS.map(([f]) => f).join(' ');
  const sh = `set -e; mkdir -p ../bin; for p in ${progs}; do go build -trimpath -ldflags="-s -w" -o ../bin/$p ./$p; done`;
  execFileSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${GO}:/t`, '-w', '/t/src', '-e', 'CGO_ENABLED=0', '-e', 'GOCACHE=/t/.cache',
    '-e', 'GOTOOLCHAIN=local', '-e', 'GOFLAGS=-buildvcs=false', GOIMAGE, 'sh', '-c', sh], { stdio: 'inherit' });
  console.log('built', readdirSync(join(GO, 'bin')).join(' '));
  process.exit(0);
}

if (flag('--build')) {
  const sh = 'for f in src/*.c; do gcc -static -no-pie -O2 -s -o bin/$(basename $f .c) $f -lm || exit 1; done';
  execFileSync('docker', ['build', '--platform', 'linux/amd64', '-q', '-t', IMAGE, DIR], { stdio: 'inherit' });
  execFileSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${DIR}:/w`, '-w', '/w', IMAGE, 'sh', '-c', sh], { stdio: 'inherit' });
  // The dynamic ones: PIEs against musl's ld.so, plug.so for dl, the thread programs again; ld.so itself copied out.
  const dyn = 'set -e; gcc -O2 -s -o bin/hello src/hello.c; gcc -O2 -s -shared -fPIC -o bin/plug.so src/plug.c; gcc -O2 -s -rdynamic -o bin/dl src/dl.c; gcc -O2 -s -fno-builtin -o bin/rt src/rt.c -lm; '
    + `for f in ${THREADS.join(' ')}; do gcc -O2 -s -o bin/$f ../x64-elf/src/$f.c; done; cp ${LDSO} lib/`;
  execFileSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${join(DIR, '..')}:/t`, '-w', '/t/x64-dyn', IMAGE, 'sh', '-c', dyn], { stdio: 'inherit' });
  console.log('built', readdirSync(join(DIR, 'bin')).join(' '), '|', readdirSync(join(DYN, 'bin')).join(' '));
  process.exit(0);
}

const expected = (() => { try { return JSON.parse(readFileSync(EXPECTED, 'utf8')); } catch { return {}; } })();

const elfOf = (c) => bytes(c.path ? join(ROOT, c.path) : join(binOf(c), fileOf(c)));
/** The cases this run has: --only's, and the glibc ones only when x64-glibc has been built. */
const ACTIVE = CASES.filter((c) => c.name.startsWith(only) && (!c.glibc || haveGlibc || flag('--capture')) && (!c.go || haveGo || flag('--capture')));
const skipped = CASES.filter((c) => c.name.startsWith(only) && !ACTIVE.includes(c));

if (flag('--capture')) {
  // A fresh /w per program, the binary copied in (a dynamic one's neighbours too), as MIRAGE runs it: /w the working directory.
  const run = (copy, prog) => `mkdir -p /w && cp ${copy} /w/ && cd /w && exec env -i ` + ENV.map((e) => `'${e}'`).join(' ') + ` "${prog}" "$@"`;
  for (const c of ACTIVE) {
    const cmd = run(c.dyn || c.glibc ? '/src/*' : '"/src/$0"', c.path || '/w/$0');
    const r = spawnSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${binOf(c)}:/src:ro`, c.go ? GOIMAGE : c.glibc ? GIMAGE : IMAGE, 'sh', '-c', cmd, fileOf(c), ...(c.args || [])]);
    const e = expected[c.name] || (expected[c.name] = {});
    e.argv = argvOf(c); e.stdout = r.stdout.toString('latin1'); e.status = r.status;
    e.stdoutFrom = c.go ? `linux/amd64 ${GOIMAGE} (OrbStack, Rosetta 2)` : c.glibc ? 'linux/amd64 debian:bookworm-slim (OrbStack, Rosetta 2)' : 'linux/amd64 alpine (OrbStack, Rosetta 2)';
    console.log(`${c.name}: status ${r.status}, ${r.stdout.length} bytes${r.stderr.length ? ', stderr: ' + r.stderr.toString().trim() : ''}`);
  }
  writeFileSync(EXPECTED, JSON.stringify(expected, null, 1) + '\n');
  process.exit(0);
}

let pass = 0, fail = 0, hwUsed = 0;
const t0 = performance.now();
// The double model is run as CPU64's default (no option), so the gate also holds the default to 'double'.
const RUNS = ACTIVE.flatMap((c) => (c.x87exact ? [{ c, x87: 'double' }, { c, x87: 'exact' }] : [{ c, x87: 'double' }]))
  .flatMap((r) => [{ ...r, engine: 'interp' }, { ...r, engine: 'rec' }]);
for (const { c, x87, engine } of RUNS) {
  const elf = elfOf(c);
  const r = runElf64(elf, argvOf(c), { env: ENV, x87, engine, files: filesOf(c) });
  const out = Buffer.from(r.stdout).toString('latin1');
  const label = (c.x87exact ? `${c.name} (${x87})` : c.name) + ` [${engine}]`;
  if (flag('--lock') && engine === 'interp') {
    const e = expected[c.name] || (expected[c.name] = {});
    if (x87 === 'double' && c.untraced) { delete e.syscalls; delete e.syscallsFrom; }
    else if (x87 === 'double') { e.syscalls = r.trace; e.syscallsFrom = 'mirage, reviewed by hand'; }
    if (c.x87exact && x87 === 'double') { e.stdoutDouble = out; e.stdoutDoubleFrom = 'mirage, the double x87 model; reviewed by hand'; }
  }
  const e = expected[c.name];
  if (!e) { console.log(`  ? ${c.name}: no expectation (--capture)`); fail++; continue; }
  const why = [];
  let want = e.stdout;
  if (c.hw) {
    for (const [was, is] of Array.isArray(c.hw[0]) ? c.hw : [c.hw]) {           // one [oracle, silicon] pair, or a list of them
      if (!want.includes(was)) why.push(`stale hw override: the oracle no longer prints ${JSON.stringify(was)}`);
      want = want.replace(was, is);
    }
    hwUsed++;
  }
  if (c.x87exact && x87 === 'double') {
    if (e.stdoutDouble === want) why.push('stale: the double model now prints what Linux prints');
    want = e.stdoutDouble;
  }
  if (out !== want) {
    const a = out.split('\n'), b = want.split('\n'), i = a.findIndex((l, j) => l !== b[j]);
    why.push(`stdout differs at line ${i + 1}: got ${JSON.stringify(a[i])}, want ${JSON.stringify(b[i])}`);
  }
  if (r.status !== e.status) why.push(`status ${r.status}, want ${e.status}` + (r.fault ? ` (${r.fault.what})` : ''));
  if (e.syscalls && r.trace.join(' ') !== e.syscalls.join(' ')) {
    const i = r.trace.findIndex((s, j) => s !== e.syscalls[j]);
    why.push(`syscall ${i + 1} is ${r.trace[i] || '(end)'}, want ${e.syscalls[i] || '(end)'} (${r.trace.length} calls, want ${e.syscalls.length})`);
  }
  if (r.unimplemented.size) why.push('unanswered: ' + [...r.unimplemented].map(([n, k]) => `${n}x${k}`).join(' '));
  if (why.length) { fail++; console.log(`  x ${label}: ${why.join('; ')}`); } else pass++;
  if (flag('-v')) process.stdout.write(out.replace(/^/gm, `    ${label}| `) + '\n');
}
if (flag('--lock')) writeFileSync(EXPECTED, JSON.stringify(expected, null, 1) + '\n');
// Lockstep: the recompiler and the interpreter compared after every block the recompiler runs,
// then after runs of up to 400 instructions, which go through the regions (rec.js) block to block.
// The last two with code interpreted first, so that traces are made: after each block of a trace, then by runs, with room
// for little code (60,000 characters), so that blocks are given up and made again.
let lsBlocks = 0, lsRegions = 0, lsTraces = 0, lsAged = 0;
if (!flag('--no-lockstep')) {
  for (const c of ACTIVE) for (const x87 of c.x87exact ? ['double', 'exact'] : ['double']) {
    const elf = elfOf(c);
    for (const [stride, hot, code] of x87 === 'exact' ? [[0, 1]] : [[0, 1], [400, 1], [0, 60], [400, 60, 60000]]) {
      const r = lockstepElf64(elf, argvOf(c), { env: ENV, x87, files: filesOf(c), stride, hot, code });
      lsBlocks += r.blocks; if (stride) lsRegions += r.regions; lsTraces += r.traces; lsAged += r.aged;
      if (r.diff) { fail++; console.log(`  x ${c.name} (${x87}${stride ? ', by runs' : ''}${hot > 1 ? ', traces' : ''}) lockstep: ${r.diff}`); } else pass++;
    }
  }
  console.log(`  lockstep: ${lsBlocks} block exits compared, recompiler against interpreter; ${lsRegions} regions, ${lsTraces} traces, ${lsAged} blocks given up`);
  if ((!lsRegions || !lsTraces) && ACTIVE.length > 20) { fail++; console.log('  x lockstep: no region or no trace was made'); }
}
// The dynamic programs again with the C runtime's leaf functions in JavaScript before their libraries (src/hle/rt64.js):
// the x86-64 HLE interface held to Linux's outputs. args, auxv and env print their environment or the stack it moves.
const HLE_NOT = new Set(['args', 'auxv', 'debian env']), calls = new Map(); let hleRuns = 0;
for (const c of ACTIVE.filter((k) => (k.dyn || k.glibc) && !HLE_NOT.has(k.file || k.name) && expected[k.name])) {
  const r = runElf64(elfOf(c), argvOf(c), { env: ENV, engine: 'rec', files: filesOf(c), libs: [rt64()], calls });
  const out = Buffer.from(r.stdout).toString('latin1'), e = expected[c.name], pairs = c.hw ? (Array.isArray(c.hw[0]) ? c.hw : [c.hw]) : [];
  const want = pairs.reduce((s, [was, is]) => s.replace(was, is), e.stdout), a = out.split('\n'), b = want.split('\n');
  hleRuns++;
  if (out === want && r.status === e.status) pass++;
  else { fail++; const i = a.findIndex((l, j) => l !== b[j]); console.log(`  x ${c.name} [rt-64]: status ${r.status}, want ${e.status}${r.fault ? ` (${r.fault.what})` : ''}; line ${i + 1}: got ${JSON.stringify(a[i])}, want ${JSON.stringify(b[i])}; stderr ${JSON.stringify(Buffer.from(r.stderr).toString('latin1').slice(0, 200))}`); }
}
if (hleRuns) console.log(`  rt-64: ${hleRuns} dynamic programs with ${calls.size} of their functions in JavaScript, ${[...calls.values()].reduce((a, n) => a + n, 0)} calls`);
if (flag('-v')) console.log('  ' + [...calls].sort((a, b) => b[1] - a[1]).map(([n, k]) => `${n} ${k}`).join(', '));
const skippedGlibc = skipped.filter((c) => c.glibc).length, skippedGo = skipped.filter((c) => c.go).length;
if (skippedGlibc) console.log(`  skipped ${skippedGlibc} glibc cases: tools/x64-glibc is not built (node tools/test-x64-elf.mjs --build-glibc, Docker)`);
if (skippedGo) console.log(`  skipped ${skippedGo} Go cases: tools/x64-go is not built (node tools/test-x64-elf.mjs --build-go, Docker)`);
if (hwUsed) for (const c of CASES.filter((k) => k.hw)) console.log(`  hw override (${c.name}): ${c.hwWhy}`);
if (CASES.some((k) => k.x87exact)) console.log(`  floats in the double x87 model: long double formatting (musl's, glibc's) differs from Linux (expected.json stdoutDouble); in the exact model it matches`);
console.log(`x86-64 ELF programs vs Linux: ${pass}/${pass + fail} runs passed (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
process.exitCode = fail ? 1 : 0;
