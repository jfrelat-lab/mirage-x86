// harness.mjs — one static x86-64 program, start to end, on a fresh MIRAGE-LINUX machine.
// Shared by run.mjs (by hand) and tools/test-x64-elf.mjs (the gate).
import { Machine } from '../../src/machine.js';
import { installLinux } from '../../src/linux.js';
import { installLinux64 } from '../../src/cpu64/linux64.js';

/**
 * Run `elf` with `argv` and `env` in /w (where `files`, a Map name -> bytes, are put).
 * `x87`: cpu64's x87 model ('double' or 'exact'; left out, CPU64's default, which is 'double').
 * Returns { status, signal, stdout (bytes), stderr, trace (syscall names), instret, fault, unimplemented }.
 */
export function runElf64(elf, argv, { env = ['PATH=/usr/local/bin:/usr/bin:/bin', 'HOME=/root'], files = new Map(), onOutput = null, max = 2e9, x87 } = {}) {
  const mc = new Machine({ memSize: 256 << 20, ramSize: 256 << 20, cpu: '686' });
  const out = [[], [], []];
  const lx = installLinux(mc, { onOutput: (fd, b) => { out[fd === 2 ? 2 : 1].push(...b); if (onOutput) onOutput(fd, b); } });
  lx.mkdir('/w'); lx.mkdir('/tmp');
  for (const [name, bytes] of files) lx.addFile('/w/' + name, bytes);
  lx.chdir('/w');
  lx.epoch = 1700000000;
  const k = installLinux64(lx, mc, { x87 });
  k.trace = [];
  k.load(elf, argv, env);
  const end = k.run(max);
  return {
    status: end === 'exit' ? lx.status : -1, signal: lx.signal, stdout: Uint8Array.from(out[1]), stderr: Uint8Array.from(out[2]),
    trace: k.trace, instret: k.cpu.instret, fault: k.fault || null, unimplemented: k.unimplemented,
  };
}
