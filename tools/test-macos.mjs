// test-macos.mjs — x86-64 macOS command-line programs (Mach-O) on cpu64 with the HLE libSystem (src/macos),
// against this Mac.
//
//   node tools/test-macos.mjs              # the gate: tools/macos/bin/* against tools/macos/expected.json
//   node tools/test-macos.mjs -v           # and print each program's output
//   node tools/test-macos.mjs --build      # rebuild the binaries from tools/macos/src (the host's clang -arch x86_64)
//   node tools/test-macos.mjs --capture    # re-record stdout and exit status: the same binaries run on this Mac
//   node tools/test-macos.mjs --no-lockstep
//   node tools/test-macos.mjs --only=NAME  # the cases whose name starts so
//
// The programs are ours (tools/macos/src/*.c), built by Apple's clang for x86_64; a Mach-O executable holds
// only the program's own code (no crt1 since macOS 10.8, libSystem is bound at run time), so the binaries are
// committed and the gate needs neither a Mac nor clang. The oracle is this Mac running the same binary under
// Rosetta 2 (or natively on an Intel Mac): stdout byte for byte and the exit status (a signal as 128 + n).
// Each program runs on both engines, then in lockstep (tools/x64-elf/harness.mjs), the recompiler and the
// interpreter compared after every block.
//
// Built for clang's default macOS x86_64 target, a Penryn (SSSE3, SSE4.1: cpu64's sse4.js); vec, the loops
// clang vectorizes with them, also built for the x86-64 baseline (SSE2), the same output wanted.
import { readFileSync, writeFileSync, mkdtempSync, copyFileSync, rmSync, existsSync } from 'fs';
import { execFileSync, spawnSync } from 'child_process';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { runElf64, lockstepElf64 } from './x64-elf/harness.mjs';
import { installMacOS } from '../src/macos/darwin.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'macos');
const EXPECTED = join(DIR, 'expected.json');
const ENV = ['PATH=/usr/bin:/bin', 'HOME=/tmp', 'TZ=UTC', 'MIRAGE_TEST=yes'];
const CFLAGS = ['-arch', 'x86_64', '-O2', '-Wno-deprecated-declarations'];
/** name, source, extra flags, argv. misc-1013 is misc built for macOS 10.13: LC_DYLD_INFO's opcodes and __mod_init_func, not chained fixups. */
const CASES = [
  { name: 'hello' },
  { name: 'bench' },                                                      // bench64.mjs times it
  { name: 'args', args: ['one', 'two words', ''] },
  { name: 'printf' },
  { name: 'malloc' },
  { name: 'strings' },
  { name: 'files' },
  { name: 'misc' },
  { name: 'misc-1013', src: 'misc', flags: ['-mmacosx-version-min=10.13'] },
  { name: 'procs' },
  { name: 'threads' },
  { name: 'vec' },
  { name: 'vec-sse2', src: 'vec', flags: ['-march=x86-64'] },
];
const flag = (f) => process.argv.includes(f);
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7);
const ACTIVE = CASES.filter((c) => c.name.startsWith(only));
const binOf = (c) => join(DIR, 'bin', c.name);
const argvOf = (c) => ['./' + c.name, ...(c.args || [])];
export const macLoader = (lx, mc, k, o) => installMacOS(lx, mc, k, o).load;

if (flag('--build')) {
  for (const c of ACTIVE) {
    execFileSync('clang', [...CFLAGS, ...(c.flags || []), '-o', binOf(c), join(DIR, 'src', (c.src || c.name) + '.c')], { stdio: 'inherit' });
    execFileSync('strip', [binOf(c)]);
  }
  console.log('built', ACTIVE.map((c) => c.name).join(' '));
  process.exit(0);
}

const expected = existsSync(EXPECTED) ? JSON.parse(readFileSync(EXPECTED, 'utf8')) : {};
if (flag('--capture')) {
  // Each in a fresh directory, as MIRAGE runs it in /w: the binary alone, the same environment, nothing else.
  const arch = execFileSync('uname', ['-m']).toString().trim();
  for (const c of ACTIVE) {
    const d = mkdtempSync(join(tmpdir(), 'mirage-macos-'));
    copyFileSync(binOf(c), join(d, c.name));
    const r = spawnSync(join(d, c.name), c.args || [], { cwd: d, env: Object.fromEntries(ENV.map((e) => e.split(/=(.*)/s).slice(0, 2))), argv0: './' + c.name });
    rmSync(d, { recursive: true, force: true });
    const status = r.status ?? 128 + ({ SIGABRT: 6, SIGSEGV: 11, SIGTERM: 15, SIGKILL: 9 }[r.signal] || 0);
    expected[c.name] = { argv: argvOf(c), stdout: r.stdout.toString('latin1'), status, stdoutFrom: `macOS ${arch === 'arm64' ? 'under Rosetta 2' : 'x86_64'}` };
    console.log(`${c.name}: status ${status}, ${r.stdout.length} bytes`);
  }
  writeFileSync(EXPECTED, JSON.stringify(expected, null, 1) + '\n');
  process.exit(0);
}

let pass = 0, fail = 0;
const t0 = performance.now();
for (const c of ACTIVE) for (const engine of ['interp', 'rec']) {
  const e = expected[c.name];
  if (!e) { console.log(`  ? ${c.name}: no expectation (--capture)`); fail++; continue; }
  const bin = new Uint8Array(readFileSync(binOf(c)));
  const r = runElf64(bin, argvOf(c), { env: ENV, engine, loader: macLoader, files: new Map([[c.name, bin]]) });   // in /w, as on the Mac
  const out = Buffer.from(r.stdout).toString('latin1'), status = r.signal ? 128 + r.signal : r.status, why = [];
  if (out !== e.stdout) {
    const a = out.split('\n'), b = e.stdout.split('\n'), i = a.findIndex((l, j) => l !== b[j]);
    why.push(`stdout differs at line ${i + 1}: got ${JSON.stringify(a[i])}, want ${JSON.stringify(b[i])}`);
  }
  if (status !== e.status) why.push(`status ${status}, want ${e.status}` + (r.fault ? ` (${r.fault.what} at 0x${r.fault.rip.toString(16)})` : ''));
  if (r.unimplemented.size) why.push('not implemented: ' + [...r.unimplemented.keys()].join(' '));
  if (why.length) { fail++; console.log(`  x ${c.name} [${engine}]: ${why.join('; ')}`); } else pass++;
  if (flag('-v')) process.stdout.write(out.replace(/^/gm, `    ${c.name} [${engine}]| `) + '\n');
}
let blocks = 0;
if (!flag('--no-lockstep')) {
  for (const c of ACTIVE) if (c.name !== 'bench') {                        // its length is for the clock
    const bin = new Uint8Array(readFileSync(binOf(c)));
    const r = lockstepElf64(bin, argvOf(c), { env: ENV, loader: macLoader, files: new Map([[c.name, bin]]) });
    blocks += r.blocks;
    if (r.diff) { fail++; console.log(`  x ${c.name} lockstep: ${r.diff}`); } else pass++;
  }
  console.log(`  lockstep: ${blocks} block exits compared, recompiler against interpreter`);
}
console.log(`macOS programs vs this Mac: ${pass}/${pass + fail} runs passed (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
process.exitCode = fail ? 1 : 0;
