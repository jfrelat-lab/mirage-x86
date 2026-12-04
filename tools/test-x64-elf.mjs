// test-x64-elf.mjs — static x86-64 Linux programs on cpu64 + MIRAGE-LINUX, against a real Linux.
//
//   node tools/test-x64-elf.mjs              # the gate: tools/x64-elf/bin/* against expected.json
//   node tools/test-x64-elf.mjs -v           # and print each program's output
//   node tools/test-x64-elf.mjs --build      # rebuild the binaries from tools/x64-elf/src (Docker)
//   node tools/test-x64-elf.mjs --capture    # re-record stdout and exit codes on the oracle (Docker)
//   node tools/test-x64-elf.mjs --lock       # re-record the system call sequences (MIRAGE's, see below)
//   node tools/test-x64-elf.mjs --no-lockstep  # skip the recompiler/interpreter lockstep runs
//
// Every program runs on both of cpu64's engines, the interpreter and the recompiler (rec.js), each
// against the oracle; then in lockstep, the two compared state for state after every block.
//
// The programs are ours (tools/x64-elf/src/*.c), built with Alpine's gcc + musl as
// `gcc -static -no-pie -O2 -s` in the image tools/x64-elf/Dockerfile makes (mirage-oracle-x64).
// The binaries are committed beside their sources, so the gate needs no Docker.
//
// Compared, per program: stdout byte for byte, the exit status, and the sequence of system call
// names. stdout and the status are the oracle's: the same binary run in the amd64 container. The
// container runs under Rosetta 2 on this Mac (OrbStack; /proc/cpuinfo says "VirtualApple"), whose
// ptrace shows the ARM64 calls Rosetta makes, not the program's x86-64 ones, so strace cannot record
// the sequence there (docs/notes/x86-64.md). The sequences in expected.json are MIRAGE's, read by
// hand against musl's source and the program, and locked: a change to them is a change to review,
// not an oracle's verdict. Each entry says which (`syscallsFrom`).
import { readFileSync, writeFileSync, readdirSync } from 'fs';
import { execFileSync, spawnSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { runElf64, lockstepElf64 } from './x64-elf/harness.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'x64-elf');
const EXPECTED = join(DIR, 'expected.json');
const IMAGE = 'mirage-oracle-x64';
const ENV = ['PATH=/usr/local/bin:/usr/bin:/bin', 'HOME=/root', 'MIRAGE_TEST=yes'];

/**
 * The programs and how they are run. `hw`: where the oracle is wrong, [what it printed, what silicon
 * prints] and the evidence (`hwWhy`); the gate fails if the oracle's output no longer has it.
 */
const THREADS = ['thr_join', 'thr_cond', 'thr_atomic', 'thr_tls', 'thr_cancel', 'thr_signal', 'thr_futex'];
const CASES = [
  { name: 'hello' },
  { name: 'args', args: ['one', 'two words', ''] },
  {
    name: 'floats', hw: ['inf -inf nan ', 'inf -inf -nan '],
    // musl formats and parses through long double, the x87 at 64 bits: its printf rounds with
    // `2/LDBL_EPSILON` (2^64) + small, its digit loop multiplies by 1e9 at 64 bits, strtod scales at
    // 64 bits. The double model (cpu64's default) does those at 53, so the output differs. Run in the
    // exact model it must print what Linux prints; in the double model, what expected.json's
    // `stdoutDouble` locks (--lock), which must still differ from Linux.
    x87exact: true,
    hwWhy: 'DIVSD 0/0 is the default NaN fff8000000000000 (SDM vol. 1, 4.8.3.7), so musl prints "-nan". Rosetta for Linux '
      + '(OrbStack) returns ARM\'s default NaN 7ff8000000000000; macOS Rosetta and Unicorn return fff8 (tools/x64-cases.mjs "DIVSS 0/0").',
  },
  { name: 'malloc' },
  { name: 'files' },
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
  ...THREADS.map((name) => ({ name, untraced: true })),
  // Dynamic (stage 7): tools/x64-dyn, built without -static. PT_INTERP names musl's ld.so,
  // /lib/ld-musl-x86_64.so.1 (musl 1.2.6, MIT; its libc too), copied from the image into x64-dyn/lib.
  // The container runs each with every file of x64-dyn/bin beside it, as MIRAGE does (dl opens plug.so).
  { name: 'dyn hello', file: 'hello', dyn: true, args: ['a'] },
  { name: 'dyn dl', file: 'dl', dyn: true },
  ...THREADS.map((name) => ({ name: 'dyn ' + name, file: name, dyn: true, untraced: true })),
];

const DYN = join(dirname(fileURLToPath(import.meta.url)), 'x64-dyn'), LDSO = '/lib/ld-musl-x86_64.so.1';
const fileOf = (c) => c.file || c.name;
const binOf = (c) => join(c.dyn ? DYN : DIR, 'bin');
const argvOf = (c) => ['/w/' + fileOf(c), ...(c.args || [])];
/** What /w holds besides the program: for a dynamic one, ld.so in /lib and every file of x64-dyn/bin. */
const filesOf = (c) => (c.dyn ? new Map([[LDSO, new Uint8Array(readFileSync(join(DYN, 'lib', 'ld-musl-x86_64.so.1')))],
  ...readdirSync(join(DYN, 'bin')).map((f) => [f, new Uint8Array(readFileSync(join(DYN, 'bin', f)))])]) : new Map());
const flag = (f) => process.argv.includes(f);

if (flag('--build')) {
  const sh = 'for f in src/*.c; do gcc -static -no-pie -O2 -s -o bin/$(basename $f .c) $f -lm || exit 1; done';
  execFileSync('docker', ['build', '--platform', 'linux/amd64', '-q', '-t', IMAGE, DIR], { stdio: 'inherit' });
  execFileSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${DIR}:/w`, '-w', '/w', IMAGE, 'sh', '-c', sh], { stdio: 'inherit' });
  // The dynamic ones: PIEs against musl's ld.so, plug.so for dl, the thread programs again; ld.so itself copied out.
  const dyn = 'set -e; gcc -O2 -s -o bin/hello src/hello.c; gcc -O2 -s -shared -fPIC -o bin/plug.so src/plug.c; gcc -O2 -s -rdynamic -o bin/dl src/dl.c; '
    + `for f in ${THREADS.join(' ')}; do gcc -O2 -s -o bin/$f ../x64-elf/src/$f.c; done; cp ${LDSO} lib/`;
  execFileSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${join(DIR, '..')}:/t`, '-w', '/t/x64-dyn', IMAGE, 'sh', '-c', dyn], { stdio: 'inherit' });
  console.log('built', readdirSync(join(DIR, 'bin')).join(' '), '|', readdirSync(join(DYN, 'bin')).join(' '));
  process.exit(0);
}

const expected = (() => { try { return JSON.parse(readFileSync(EXPECTED, 'utf8')); } catch { return {}; } })();

if (flag('--capture')) {
  // A fresh /w per program, the binary copied in, as MIRAGE runs it: /w the working directory.
  const run = (copy) => `mkdir -p /w && cp ${copy} /w/ && cd /w && exec env -i ` + ENV.map((e) => `'${e}'`).join(' ') + ' "/w/$0" "$@"';
  for (const c of CASES) {
    const r = spawnSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${binOf(c)}:/src:ro`, IMAGE, 'sh', '-c', run(c.dyn ? '/src/*' : '"/src/$0"'), fileOf(c), ...(c.args || [])]);
    const e = expected[c.name] || (expected[c.name] = {});
    e.argv = argvOf(c); e.stdout = r.stdout.toString('latin1'); e.status = r.status;
    e.stdoutFrom = 'linux/amd64 alpine (OrbStack, Rosetta 2)';
    console.log(`${c.name}: status ${r.status}, ${r.stdout.length} bytes${r.stderr.length ? ', stderr: ' + r.stderr.toString().trim() : ''}`);
  }
  writeFileSync(EXPECTED, JSON.stringify(expected, null, 1) + '\n');
  process.exit(0);
}

let pass = 0, fail = 0, hwUsed = 0;
const t0 = performance.now();
// The double model is run as CPU64's default (no option), so the gate also holds the default to 'double'.
const RUNS = CASES.flatMap((c) => (c.x87exact ? [{ c, x87: 'double' }, { c, x87: 'exact' }] : [{ c, x87: 'double' }]))
  .flatMap((r) => [{ ...r, engine: 'interp' }, { ...r, engine: 'rec' }]);
for (const { c, x87, engine } of RUNS) {
  const elf = new Uint8Array(readFileSync(join(binOf(c), fileOf(c))));
  const r = runElf64(elf, argvOf(c), { env: ENV, x87: x87 === 'exact' ? 'exact' : undefined, engine, files: filesOf(c) });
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
    if (!want.includes(c.hw[0])) why.push(`stale hw override: the oracle no longer prints ${JSON.stringify(c.hw[0])}`);
    want = want.replace(c.hw[0], c.hw[1]); hwUsed++;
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
// Lockstep: the recompiler and the interpreter compared after every block the recompiler runs.
let lsBlocks = 0;
if (!flag('--no-lockstep')) {
  for (const c of CASES) for (const x87 of c.x87exact ? ['double', 'exact'] : ['double']) {
    const elf = new Uint8Array(readFileSync(join(binOf(c), fileOf(c))));
    const r = lockstepElf64(elf, argvOf(c), { env: ENV, x87: x87 === 'exact' ? 'exact' : undefined, files: filesOf(c) });
    lsBlocks += r.blocks;
    if (r.diff) { fail++; console.log(`  x ${c.name} (${x87}) lockstep: ${r.diff}`); } else pass++;
  }
  console.log(`  lockstep: ${lsBlocks} block exits compared, recompiler against interpreter`);
}
if (hwUsed) for (const c of CASES.filter((k) => k.hw)) console.log(`  hw override (${c.name}): ${c.hwWhy}`);
if (CASES.some((k) => k.x87exact)) console.log(`  floats in the double x87 model: musl's long double formatting differs from Linux (expected.json stdoutDouble); in the exact model it matches`);
console.log(`x86-64 ELF programs vs Linux: ${pass}/${pass + fail} runs passed (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
process.exitCode = fail ? 1 : 0;
