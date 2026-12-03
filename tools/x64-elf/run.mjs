// run.mjs — run a static x86-64 Linux program on cpu64 + MIRAGE-LINUX (src/cpu64/linux64.js).
//
//   node tools/x64-elf/run.mjs <program> [args...]
//
// As tools/linux/run.mjs: the program's directory is /w and the working directory; its stdout and
// stderr are ours and its exit status becomes ours. MIRAGE_X64TRACE=1 prints the system calls it
// made on stderr, MIRAGE_LXSTATS=1 the instructions and the host time.
import { readFileSync, readdirSync, statSync } from 'fs';
import { basename, dirname, join } from 'path';
import { runElf64 } from './harness.mjs';

const [prog, ...args] = process.argv.slice(2);
if (!prog) { console.error('usage: node tools/x64-elf/run.mjs <program> [args...]'); process.exit(2); }
const files = new Map();
const dir = dirname(prog);
for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isFile() && statSync(p).size < 64 << 20) files.set(f, readFileSync(p)); }
const t0 = performance.now();
const r = runElf64(new Uint8Array(readFileSync(prog)), ['/w/' + basename(prog), ...args], {
  files, onOutput: (fd, b) => (fd === 2 ? process.stderr : process.stdout).write(Buffer.from(b)),
});
if (process.env.MIRAGE_X64TRACE) console.error('syscalls:', r.trace.join(' '));
if (process.env.MIRAGE_LXSTATS) { const s = (performance.now() - t0) / 1000; console.error(`linux64: ${(r.instret / 1e6).toFixed(1)} M instructions in ${s.toFixed(2)} s, ${(r.instret / s / 1e6).toFixed(1)} M a second`); }
if (r.fault) console.error(`linux64: signal ${r.fault.sig} at rip ${r.fault.rip.toString(16)}: ${r.fault.what}`);
if (r.unimplemented.size) console.error('linux64: unanswered system calls:', [...r.unimplemented].map(([n, c]) => `${n}x${c}`).join(' '));
process.exitCode = r.status;
