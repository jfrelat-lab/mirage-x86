// test-x64-elf.mjs — static x86-64 Linux programs on cpu64 + MIRAGE-LINUX, against a real Linux.
//
//   node tools/test-x64-elf.mjs              # the gate: tools/x64-elf/bin/* against expected.json
//   node tools/test-x64-elf.mjs -v           # and print each program's output
//   node tools/test-x64-elf.mjs --build      # rebuild the binaries from tools/x64-elf/src (Docker)
//   node tools/test-x64-elf.mjs --capture    # re-record stdout and exit codes on the oracle (Docker)
//   node tools/test-x64-elf.mjs --lock       # re-record the system call sequences (MIRAGE's, see below)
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
import { runElf64 } from './x64-elf/harness.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'x64-elf');
const EXPECTED = join(DIR, 'expected.json');
const IMAGE = 'mirage-oracle-x64';
const ENV = ['PATH=/usr/local/bin:/usr/bin:/bin', 'HOME=/root', 'MIRAGE_TEST=yes'];

/**
 * The programs and how they are run. `hw`: where the oracle is wrong, [what it printed, what silicon
 * prints] and the evidence (`hwWhy`); the gate fails if the oracle's output no longer has it.
 */
const CASES = [
  { name: 'hello' },
  { name: 'args', args: ['one', 'two words', ''] },
  {
    name: 'floats', hw: ['inf -inf nan ', 'inf -inf -nan '],
    hwWhy: 'DIVSD 0/0 is the default NaN fff8000000000000 (SDM vol. 1, 4.8.3.7), so musl prints "-nan". Rosetta for Linux '
      + '(OrbStack) returns ARM\'s default NaN 7ff8000000000000; macOS Rosetta and Unicorn return fff8 (tools/x64-cases.mjs "DIVSS 0/0").',
  },
  { name: 'malloc' },
  { name: 'files' },
  { name: 'sort' },
  { name: 'sha256' },
  { name: 'jmp' },
  { name: 'auxv', args: ['x'] },
];

const argvOf = (c) => ['/w/' + c.name, ...(c.args || [])];
const flag = (f) => process.argv.includes(f);

if (flag('--build')) {
  const sh = 'for f in src/*.c; do gcc -static -no-pie -O2 -s -o bin/$(basename $f .c) $f -lm || exit 1; done';
  execFileSync('docker', ['build', '--platform', 'linux/amd64', '-q', '-t', IMAGE, DIR], { stdio: 'inherit' });
  execFileSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${DIR}:/w`, '-w', '/w', IMAGE, 'sh', '-c', sh], { stdio: 'inherit' });
  console.log('built', readdirSync(join(DIR, 'bin')).join(' '));
  process.exit(0);
}

const expected = (() => { try { return JSON.parse(readFileSync(EXPECTED, 'utf8')); } catch { return {}; } })();

if (flag('--capture')) {
  // A fresh /w per program, the binary copied in, as MIRAGE runs it: /w the working directory.
  const sh = 'mkdir -p /w && cp "/src/$0" /w/ && cd /w && exec env -i ' + ENV.map((e) => `'${e}'`).join(' ') + ' "/w/$0" "$@"';
  for (const c of CASES) {
    const r = spawnSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${join(DIR, 'bin')}:/src:ro`, IMAGE, 'sh', '-c', sh, c.name, ...(c.args || [])]);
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
for (const c of CASES) {
  const elf = new Uint8Array(readFileSync(join(DIR, 'bin', c.name)));
  const r = runElf64(elf, argvOf(c), { env: ENV });
  const out = Buffer.from(r.stdout).toString('latin1');
  if (flag('--lock')) { const e = expected[c.name] || (expected[c.name] = {}); e.syscalls = r.trace; e.syscallsFrom = 'mirage, reviewed by hand'; }
  const e = expected[c.name];
  if (!e) { console.log(`  ? ${c.name}: no expectation (--capture)`); fail++; continue; }
  const why = [];
  let want = e.stdout;
  if (c.hw) {
    if (!want.includes(c.hw[0])) why.push(`stale hw override: the oracle no longer prints ${JSON.stringify(c.hw[0])}`);
    want = want.replace(c.hw[0], c.hw[1]); hwUsed++;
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
  if (why.length) { fail++; console.log(`  x ${c.name}: ${why.join('; ')}`); } else pass++;
  if (flag('-v')) process.stdout.write(out.replace(/^/gm, `    ${c.name}| `) + '\n');
}
if (flag('--lock')) writeFileSync(EXPECTED, JSON.stringify(expected, null, 1) + '\n');
if (hwUsed) for (const c of CASES.filter((k) => k.hw)) console.log(`  hw override (${c.name}): ${c.hwWhy}`);
console.log(`x86-64 ELF programs vs Linux: ${pass}/${pass + fail} passed (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
process.exitCode = fail ? 1 : 0;
