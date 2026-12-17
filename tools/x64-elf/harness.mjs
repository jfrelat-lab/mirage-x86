// harness.mjs — one static x86-64 program, start to end, on a fresh MIRAGE-LINUX machine.
// Shared by run.mjs (by hand) and tools/test-x64-elf.mjs (the gate).
import { Machine } from '../../src/machine.js';
import { installLinux } from '../../src/linux.js';
import { installLinux64, STOP } from '../../src/cpu64/linux64.js';
import { REG_NAMES } from '../../src/cpu64/cpu.js';
import { ARITH } from '../../src/cpu64/alu.js';
import { installHLE64 } from '../../src/hle/index.js';
import { preloads } from '../../src/hle/rt64.js';

/**
 * Run `elf` with `argv` and `env` in /w (where `files`, a Map name -> bytes, are put; a name starting
 * with / is an absolute path). `stdin`: bytes for fd 0 (left out, empty).
 * `x87`: cpu64's x87 model ('double' or 'exact'; left out, CPU64's default, which is 'double').
 * `engine`: 'interp' or 'rec' (left out, CPU64's default).
 * `loader`: (lx, machine, k, { x87, engine }) => load(bytes, argv, env), for programs that are not ELF (Mach-O).
 * `libs`: libraries made in JavaScript (src/hle), in /usr/lib, those that ask for it in LD_PRELOAD; `calls`, a Map,
 * counts the calls each function got.
 * Returns { status, signal, stdout (bytes), stderr, trace (syscall names), instret, fault, unimplemented }.
 */
export function runElf64(elf, argv, opts = {}) {
  const { k, lx, out } = boot(elf, argv, opts);
  const end = k.run(opts.max ?? 2e9);
  if (k.fault) try { k.fault.code = Array.from(lx.rdBytes(k.fault.rip, 12), (b) => b.toString(16).padStart(2, "0")).join(" "); } catch { /* not mapped */ }
  return {
    status: end === 'exit' ? lx.status : -1, signal: lx.signal, stdout: Uint8Array.from(out[1]), stderr: Uint8Array.from(out[2]),
    trace: k.trace, instret: k.cpu.instret, fault: k.fault || null, unimplemented: k.unimplemented,
  };
}

/** A fresh MIRAGE-LINUX machine with `elf` loaded, not yet run: { k, lx, out }. */
function boot(elf, argv, { env = ['PATH=/usr/local/bin:/usr/bin:/bin', 'HOME=/root'], files = new Map(), onOutput = null, x87, engine, hot, region, code, stdin = null, loader = null, libs = [], calls = null } = {}) {
  const mc = new Machine({ memSize: 256 << 20, ramSize: 256 << 20, cpu: '686' });
  const out = [[], [], []];
  const lx = installLinux(mc, { onOutput: (fd, b) => { out[fd === 2 ? 2 : 1].push(...b); if (onOutput) onOutput(fd, b); } });
  lx.mkdir('/w'); lx.mkdir('/tmp');
  for (const [name, bytes] of files) lx.addFile(name.startsWith('/') ? name : '/w/' + name, bytes);
  lx.chdir('/w');
  lx.epoch = 1700000000;
  if (stdin) { lx.stdin = stdin; lx.stdinPos = 0; }
  const k = installLinux64(lx, mc, { x87, engine, hot, region, code });
  k.trace = [];
  if (libs.length) {
    const trace = calls && ((name) => calls.set(name, (calls.get(name) || 0) + 1));
    for (const f of installHLE64(lx, mc.mem, libs, { trace }).files) lx.addFile(f.path, f.bytes);
    env = [...env, 'LD_PRELOAD=' + preloads(libs, '/usr/lib')];
  }
  if (loader) loader(lx, mc, k, { x87, engine })(elf, argv, env);           // another format's loader (tools/test-macos.mjs: Mach-O)
  else k.load(elf, argv, env);
  return { k, lx, out };
}

/**
 * Lockstep: `elf` on two machines, the recompiler's and the interpreter's. After each block the
 * recompiler runs, the interpreter runs the same number of instructions, and the two states must be
 * equal (`stride`: after up to that many instructions, a count that varies, so that a region runs through its
 * blocks; every block sampled twice looks for its region): RIP, the 16 registers, RFLAGS, XMM0-15 and MXCSR, MM/x87 (registers, TOP, tags, FCW). Returns
 * { blocks, instret, diff: null or 'what differs, where', stdout (the recompiler's) }.
 */
/** x32 lanes of sse.js's scratch slots (T 16, U 17, V 26): not architectural, each engine uses them its own way. */
const SCRATCH_LANE = (i) => (i >> 2) === 16 || (i >> 2) === 17 || (i >> 2) === 26;

export function lockstepElf64(elf, argv, opts = {}) {
  // The recompiler compiles every block at its first run (hot 1): cold code is compared too.
  const A = boot(elf, argv, { ...opts, engine: 'rec', hot: opts.hot ?? 1, region: 2 }), B = boot(elf, argv, { ...opts, engine: 'interp' });
  let a = A.k.cpu, b = B.k.cpu;
  const max = opts.max ?? 2e9;
  const hx = (v) => (v >>> 0).toString(16);
  const state = (c) => {
    const s = { rip: c.rip, flags: c.flags & mask };
    for (let n = 0; n < 16; n++) s[REG_NAMES[n]] = hx(c.rh[n]) + ':' + hx(c.rl[n]);
    s.x32 = Array.from(c.x32, (v, i) => (SCRATCH_LANE(i) ? '-' : hx(v))).join(','); s.mxcsr = c.mxcsr;
    s.fpu = [c.fsw, c.fcw, c.ftw, ...c.fpr].join(',');
    return s;
  };
  // Equal? Cheap comparisons first; the description only when they differ.
  // RFLAGS bits the code at RIP writes before reading may be stale in the recompiler's: masked.
  let mask = -1;
  const same = (x, y) => {
    if (x.rip !== y.rip || ((x.flags ^ y.flags) & mask) !== 0 || x.mxcsr !== y.mxcsr || x.fsw !== y.fsw || x.fcw !== y.fcw || x.ftw !== y.ftw) return false;
    for (let i = 0; i < 16; i++) if (x.rl[i] !== y.rl[i] || x.rh[i] !== y.rh[i]) return false;
    for (let i = 0; i < x.x32.length; i++) if (x.x32[i] !== y.x32[i] && !SCRATCH_LANE(i)) return false;
    for (let i = 0; i < 8; i++) if (!Object.is(x.fpr[i], y.fpr[i])) return false;
    return true;
  };
  let blocks = 0, diff = null, seed = 1;
  const budget = () => (opts.stride ? 1 + (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % opts.stride : 1);
  const step = (K, c, n) => { try { c.run(STOP, n); return null; } catch (e) { if (!K.k.faulted(e, c)) throw e; return e.message; } };
  while (!A.lx.done && a.instret < max && a.rip !== STOP) {
    const from = a.rip, before = a.instret;
    const ea = step(A, a, budget()), n = a.instret - before;
    const eb = step(B, b, ea ? n + 1 : n);
    blocks++;
    if (ea !== eb) { diff = `block at 0x${from.toString(16)}: fault ${ea} want ${eb}`; break; }
    // The RFLAGS bits dead where the code goes on take the interpreter's values, before a switch saves them
    // or a signal frame does (Go's asyncPreempt PUSHFQs them, POPFQs them back): what nothing reads would
    // otherwise come back later as a difference. The live ones are compared below, or when the thread resumes.
    if (a.rip !== STOP && b.rip === a.rip) { const dead = ~(~ARITH | a.rec.liveIn(a.rip, STOP)); a.flags = (a.flags & ~dead) | (b.flags & dead); }
    A.k.preempt(); B.k.preempt();                                // the same instret on both: the same switch
    a = A.k.cpu; b = B.k.cpu;                                    // an execve's new CPU64
    mask = ~ARITH | a.rec.liveIn(a.rip, STOP);
    if (same(a, b)) continue;
    const sa = state(a), sb = state(b);
    const d = Object.keys(sb).filter((k) => sa[k] !== sb[k]);
    { diff = `block at 0x${from.toString(16)} (${n} instructions): ${d.map((k) => `${k} ${String(sa[k]).slice(0, 60)} want ${String(sb[k]).slice(0, 60)}`).join('; ')}`; break; }
  }
  if (!diff && !A.lx.done) diff = `not ended after ${a.instret} instructions`;
  if (!diff && Buffer.compare(Buffer.from(A.out[1]), Buffer.from(B.out[1]))) diff = 'stdout differs';
  return { blocks, regions: A.k.cpu.rec.stats.regions, traces: A.k.cpu.rec.stats.traces, aged: A.k.cpu.rec.stats.aged, instret: a.instret, diff, stdout: Uint8Array.from(A.out[1]) };
}
