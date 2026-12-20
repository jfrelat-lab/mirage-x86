// run.mjs — a 64-bit Windows .exe on MIRAGE-WIN64, headless (src/win64): its DLLs made in JavaScript, its
// console output on stdout and stderr, how it ended at the end.
//
//   node tools/win64/run.mjs <program.exe> [arguments...]
//   MIRAGE_W64ENGINE=rec            cpu64's recompiler (default: the interpreter)
//   MIRAGE_W64TRACE=1               every API call as it is made, to stderr
//   MIRAGE_W64MAX=<n>               stop after that many instructions (default 2e10)
import { readFileSync } from 'fs';
import { Machine } from '../../src/machine.js';
import { installLinux } from '../../src/linux.js';
import { installBIOS } from '../../src/bios.js';
import { win32Apis } from '../../src/win32/api.js';
import { traceBackend } from '../../src/hle/trace.js';
import { loadPE64 } from '../../src/win64/index.js';
import { loadPE } from '../../src/win32/index.js';

/** Run `exe` (bytes); returns { status, ended, out, err, instret, calls }. */
export function runWin64(exe, { path = 'C:\\hello.exe', args = '', files = {}, stdin = null, engine = 'interp', max = 2e10, trace = false, echo = false, realTime = false } = {}) {
  const mc = new Machine({ memSize: 128 << 20, cpu: '686' });
  installBIOS(mc);
  const out = [], err = [];
  const lx = installLinux(mc, { onOutput: (fd, b) => { (fd === 2 ? err : out).push(...b); if (echo) (fd === 2 ? process.stderr : process.stdout).write(Buffer.from(b)); }, realTime });
  lx.epoch = 0;
  const backend = traceBackend(), calls = new Map();
  backend.trace = (name, a) => { calls.set(name, (calls.get(name) || 0) + 1); if (trace) process.stderr.write(`${name}(${a.map((v) => (typeof v === 'number' ? '0x' + (v >>> 0).toString(16) : v)).join(', ')})\n`); };
  const p = loadPE64(lx, mc, exe, { path, args, apis: win32Apis({ files, stdin }), backend, engine });
  const ended = p.run(max);
  const dec = (b) => new TextDecoder().decode(Uint8Array.from(b));
  return { status: lx.status, ended, out: dec(out), err: dec(err), instret: p.cpu.instret, calls, modules: p.modules, cpu: p.cpu, blocked: mc.blocked };
}

/** The same for an i386 `exe` on MIRAGE-WIN32 (src/win32): the reference a 64-bit build of the same source meets. */
export function runWin32(exe, { path = 'C:\\hello.exe', args = '', files = {}, stdin = null, maxSlices = 500 } = {}) {
  const mc = new Machine({ memSize: 128 << 20, cpu: '686' });
  installBIOS(mc);
  const out = [], err = [];
  const lx = installLinux(mc, { onOutput: (fd, b) => (fd === 2 ? err : out).push(...b) });
  lx.epoch = 0;
  loadPE(lx, mc.mem, mc.cpu, exe, { path, args, apis: win32Apis({ files, stdin }), backend: traceBackend() });
  for (let i = 0; i < maxSlices && !lx.done; i++) mc.runSlice(20000);
  const dec = (b) => new TextDecoder().decode(Uint8Array.from(b));
  return { status: lx.status, ended: lx.done ? 'exit' : 'limit', out: dec(out), err: dec(err) };
}

if (process.argv[1] && import.meta.url.endsWith('/run.mjs') && process.argv[1].endsWith('run.mjs')) {
  const [prog, ...args] = process.argv.slice(2);
  if (!prog) { console.error('usage: node tools/win64/run.mjs <program.exe> [arguments...]'); process.exit(2); }
  const r = runWin64(new Uint8Array(readFileSync(prog)), { path: 'C:\\' + prog.replace(/^.*[\\/]/, ''), args: args.join(' '), engine: process.env.MIRAGE_W64ENGINE || 'interp',
    max: Number(process.env.MIRAGE_W64MAX) || 2e10, trace: !!process.env.MIRAGE_W64TRACE, echo: true });
  console.error(`\n[mirage-win64] ${r.ended}, status ${r.status}, ${r.instret} instructions; calls: ${[...r.calls].map(([k, v]) => `${k} x${v}`).join(', ')}`);
  process.exit(r.ended === 'exit' ? r.status & 255 : 124);
}
