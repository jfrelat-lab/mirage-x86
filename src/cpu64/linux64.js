// cpu64/linux64.js — x86-64 Linux user space: a static ELF64 program on the cpu64 interpreter, its
// system calls answered by MIRAGE-LINUX (src/linux.js).
//
// No second kernel. The 64-bit process lives in an ordinary MIRAGE-LINUX address space, kept below
// 4 GB: the program where its ELF says (a static non-PIE binary links at 0x400000, a static PIE goes
// at PIE_BASE), the stack below 0xc0000000, mmap from 0x40000000 up, as for an i386 process. So every
// pointer the program hands the kernel is one src/linux.js can follow, and a SYSCALL is mostly a
// renumbering onto linux.js's i386 table (lx.SYS) with the arguments in RDI RSI RDX R10 R8 R9. Where
// the two ABIs lay a structure out differently (stat, iovec, sigaction, timeval, rlimit, lseek's
// 64-bit offset), the call goes through the i386 one into a scratch page and the result is laid out
// again; where they agree (timespec64, dirent64, winsize, termios, pollfd) the pointer goes straight
// through. What only x86-64 has (arch_prctl's FS base) is answered here.
//
// Memory: LxMemory gives cpu64 its six accessors on top of lx's page map (virtual page -> frame of
// the machine's RAM), through a small TLB emptied after every system call, the only place mappings
// change. A page fault in the stack's 8 MiB maps the page, as a kernel grows a stack.

import { CPU64, CpuFault, CPUID1_EDX } from './cpu.js';
import { PageFault } from './memory.js';

const PAGE = 0x1000, TWO32 = 4294967296;
const STACK_TOP = 0xc0000000, STACK_SIZE = 0x40000, STACK_MAX = 8 << 20;
const PIE_BASE = 0x10000000;                 // a static PIE: below the scratch page and mmap's start
const SCRATCH = 0x3ff00000, SCRATCH_SIZE = 0x10000;   // the kernel side's own page, below mmap's start
export const STOP = -1;                      // a RIP no instruction has: cpu.run's end
/**
 * CPUID's vendor for Linux programs. glibc reads leaf 1's features only for a vendor it knows (cpu_features.c:
 * an unknown one goes through get_common_indices with no family, so leaf 1 is never read), then refuses its
 * own libc.so.6, built for the x86-64 baseline ("CPU ISA level is lower than required"). AMD's path asks the
 * least of the other leaves: no cache leaf 2 or 4 (handle_amd reads 0x80000005-6 only when they exist), no
 * model quirks for family 6. MIRAGE's own string stays the CPU64 default (src/cpu.js's rule).
 */
const VENDOR = 'AuthenticAMD';
const EFAULT = 14, ENOSYS = 38, EINVAL = 22, EINTR = 4, ENOMEM = 12;
const HLE_TRAP = 0x48000000;                 // src/hle/elfso.js's HLE_BASE: RAX of an HLE library's stub (elfso64.js)
const VFORK_WAIT = 0x7f00;                 // no system call: a CLONE_VFORK parent's wait for its child (cloneProcess)
const QUANTUM_CHECK = 1e5;                   // instructions between two looks at the quantum (linux.js's: 20 ms of guest time)

/** cpu64's memory interface on lx's pages: virtual address -> mem.u8 offset, through a TLB. */
export class LxMemory {
  constructor(lx, u8) {
    this.lx = lx; this.u8 = u8;
    // Aligned dwords in one access (frames are page-aligned in the machine's RAM; the host is little-endian).
    this.i32 = new Int32Array(u8.buffer, u8.byteOffset, u8.byteLength >> 2);
    this.tlb = new Int32Array(1 << 20);      // frame + 1 per virtual page, for reads; 0 = ask lx
    this.tlbW = new Int32Array(1 << 20);     // the same for writes: 0 also for a read-only page
    this.filled = [];
    this.code = null;                        // the running CPU64's codePages: no slot in tlbW, a store there is cpu.wr's
  }
  flush() { for (const v of this.filled) { this.tlb[v] = 0; this.tlbW[v] = 0; } this.filled.length = 0; }
  /** Page v holds decoded code from now on. */
  noWrite(v) { if (v < 1 << 20) this.tlbW[v] = 0; }
  miss(v, w, a) {
    const lx = this.lx, va = v * PAGE;
    let p = lx.phys(va) >= 0 ? lx.pages.get(v) : null;
    if (!p && va < STACK_TOP && va >= STACK_TOP - STACK_MAX) { lx.mapRange(va, va + PAGE, true); p = lx.pages.get(v); }
    if (!p || p.none || (w && !p.write)) throw new PageFault(a, w);
    if (v < 16 || v >= 0xffff0) return p.frame + 1;              // never kept: an address that wrapped lands here (rec.js eaC)
    if (!this.tlb[v]) this.filled.push(v);
    this.tlb[v] = p.frame + 1; this.tlbW[v] = p.write && !(this.code !== null && this.code.has(v)) ? p.frame + 1 : 0;
    return p.frame + 1;
  }
  p(a, w) {
    if (!(a >= 0 && a < TWO32)) throw new PageFault(a, w);
    const v = a >>> 12;
    let f = w ? this.tlbW[v] : this.tlb[v];
    if (f === 0) f = this.miss(v, w, a);
    return f - 1 + (a & 0xfff);
  }
  r8(a) { return this.u8[this.p(a, false)]; }
  r16(a) {
    if ((a & 0xfff) > 0xffe) return this.r8(a) | (this.r8(a + 1) << 8);
    const o = this.p(a, false), u = this.u8; return u[o] | (u[o + 1] << 8);
  }
  r32(a) {
    // The fast path: a mapped page, a dword-aligned address, no miss.
    if ((a & 3) === 0 && a >= 0 && a < TWO32) { const f = this.tlb[a >>> 12]; if (f !== 0) return this.i32[(f - 1 + (a & 0xfff)) >> 2]; }
    if ((a & 0xfff) > 0xffc) return this.r16(a) | (this.r16(a + 2) << 16);
    const o = this.p(a, false), u = this.u8; return u[o] | (u[o + 1] << 8) | (u[o + 2] << 16) | (u[o + 3] << 24);
  }
  w8(a, v) { this.u8[this.p(a, true)] = v; }
  w16(a, v) {
    if ((a & 0xfff) > 0xffe) { this.w8(a, v); this.w8(a + 1, v >> 8); return; }
    const o = this.p(a, true), u = this.u8; u[o] = v; u[o + 1] = v >> 8;
  }
  w32(a, v) {
    if ((a & 3) === 0 && a >= 0 && a < TWO32) { const f = this.tlbW[a >>> 12]; if (f !== 0) { this.i32[(f - 1 + (a & 0xfff)) >> 2] = v; return; } }
    if ((a & 0xfff) > 0xffc) { this.w16(a, v); this.w16(a + 2, v >> 16); return; }
    const o = this.p(a, true), u = this.u8; u[o] = v; u[o + 1] = v >> 8; u[o + 2] = v >> 16; u[o + 3] = v >> 24;
  }
}

/** The x86-64 system call names, for the trace (the ones a static musl program meets, and their kin). */
export const SYSCALL_NAMES = {
  0: 'read', 1: 'write', 2: 'open', 3: 'close', 4: 'stat', 5: 'fstat', 6: 'lstat', 7: 'poll', 8: 'lseek', 9: 'mmap', 26: 'msync', 76: 'truncate',
  10: 'mprotect', 11: 'munmap', 12: 'brk', 13: 'rt_sigaction', 14: 'rt_sigprocmask', 16: 'ioctl', 17: 'pread64',
  18: 'pwrite64', 19: 'readv', 20: 'writev', 295: 'preadv', 296: 'pwritev', 327: 'preadv2', 328: 'pwritev2', 21: 'access', 22: 'pipe', 24: 'sched_yield', 25: 'mremap', 28: 'madvise', 34: 'pause', 127: 'rt_sigpending', 130: 'rt_sigsuspend',
  32: 'dup', 33: 'dup2', 35: 'nanosleep', 36: 'getitimer', 37: 'alarm', 38: 'setitimer', 15: 'rt_sigreturn', 39: 'getpid', 40: 'sendfile', 56: 'clone', 57: 'fork', 58: 'vfork', 59: 'execve', 61: 'wait4', 60: 'exit', 62: 'kill', 63: 'uname', 72: 'fcntl', 73: 'flock', 74: 'fsync',
  75: 'fdatasync', 76: 'truncate', 77: 'ftruncate', 285: 'fallocate', 253: 'inotify_init', 254: 'inotify_add_watch', 255: 'inotify_rm_watch', 294: 'inotify_init1', 79: 'getcwd', 80: 'chdir', 82: 'rename', 83: 'mkdir', 84: 'rmdir',
  85: 'creat', 86: 'link', 87: 'unlink', 88: 'symlink', 89: 'readlink', 90: 'chmod', 95: 'umask', 96: 'gettimeofday',
  97: 'getrlimit', 102: 'getuid', 104: 'getgid', 107: 'geteuid', 108: 'getegid', 110: 'getppid', 131: 'sigaltstack',
  128: 'rt_sigtimedwait', 158: 'arch_prctl', 186: 'gettid', 200: 'tkill', 201: 'time', 202: 'futex', 217: 'getdents64', 218: 'set_tid_address',
  228: 'clock_gettime', 229: 'clock_getres', 309: 'getcpu', 230: 'clock_nanosleep', 231: 'exit_group', 234: 'tgkill', 257: 'openat', 258: 'mkdirat', 262: 'newfstatat',
  263: 'unlinkat', 264: 'renameat', 267: 'readlinkat', 269: 'faccessat', 273: 'set_robust_list', 292: 'dup3',
  293: 'pipe2', 302: 'prlimit64', 318: 'getrandom', 319: 'memfd_create', 322: 'execveat', 324: 'membarrier', 332: 'statx', 334: 'rseq', 247: 'waitid', 434: 'pidfd_open', 439: 'faccessat2', 157: 'prctl',
  213: 'epoll_create', 291: 'epoll_create1', 233: 'epoll_ctl', 232: 'epoll_wait', 281: 'epoll_pwait', 284: 'eventfd', 290: 'eventfd2',
  41: 'socket', 53: 'socketpair', 49: 'bind', 42: 'connect', 50: 'listen', 43: 'accept', 288: 'accept4', 51: 'getsockname', 52: 'getpeername',
  54: 'setsockopt', 55: 'getsockopt', 44: 'sendto', 45: 'recvfrom', 48: 'shutdown', 46: 'sendmsg', 307: 'sendmmsg', 47: 'recvmsg',
  109: 'setpgid', 111: 'getpgrp', 112: 'setsid', 121: 'getpgid', 124: 'getsid', 105: 'setuid', 106: 'setgid', 113: 'setreuid', 114: 'setregid',
  115: 'getgroups', 116: 'setgroups', 117: 'setresuid', 118: 'getresuid', 119: 'setresgid', 120: 'getresgid', 91: 'fchmod', 268: 'fchmodat',
  92: 'chown', 93: 'fchown', 94: 'lchown', 260: 'fchownat', 280: 'utimensat', 98: 'getrusage', 271: 'ppoll', 23: 'select', 270: 'pselect6',
  99: 'sysinfo', 221: 'fadvise64', 435: 'clone3', 27: 'mincore', 81: 'fchdir', 137: 'statfs', 138: 'fstatfs', 203: 'sched_setaffinity', 204: 'sched_getaffinity', 326: 'copy_file_range',
};

/**
 * A static x86-64 program on MIRAGE-LINUX `lx` (installLinux's) over `machine`'s RAM.
 * Returns { load(elf, argv, envp), run(max) -> 'exit' | 'limit', cpu, trace }.
 */
/** `opts.x87`: the CPU's x87 model, 'exact' (the default) or 'double'; `opts.engine`: 'interp' or 'rec' (CPU64's options). */
export function installLinux64(lx, machine, opts = {}) {
  const SYS = lx.SYS, u8 = machine.mem.u8;
  const mem = new LxMemory(lx, u8);
  const k = { cpu: null, mem, trace: null, unimplemented: new Map(), blockRun: 0, skew: 0, waiting: new Map(), active: false, pausable: false, paused: null };
  lx.x64 = k;
  /*
   * The guest's clock is the retired-instruction count (lx.now and lx.mono read machine.cpu.cycles), plus
   * `k.skew`: the time the clock was moved on while every process waited for a deadline (a sleep, a
   * futex's timeout), as linux.js moves cpu.cycles for i386. Kept apart from instret, which run's budget counts.
   */
  const tick = (c) => { machine.cpu.cycles = c.instret + k.skew; };

  const dv = () => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const rd32 = (a) => { const p = lx.phys(a); if (p < 0) throw EFAULT; return dv().getUint32(p, true); };
  const rd64 = (a) => rd32(a) + rd32(a + 4) * TWO32;
  const wr = (a, bytes) => lx.wrBytes(a, bytes);
  const le = (n, words) => { const b = new Uint8Array(n * words.length), d = new DataView(b.buffer); words.forEach((w, i) => { if (n === 8) { d.setUint32(i * 8, w % TWO32 >>> 0, true); d.setInt32(i * 8 + 4, Math.floor(w / TWO32), true); } else d.setUint32(i * 4, w >>> 0, true); }); return b; };
  const scratchWords = (n) => { const b = lx.rdBytes(SCRATCH, n * 4), d = new DataView(b.buffer); return Array.from({ length: n }, (_, i) => d.getUint32(i * 4, true)); };

  /**
   * Processes: src/linux.js's own (fork, execve, wait, exit, a call that waits giving way). A process's
   * CPU64 and its registers ride in linux.js's snapshot (x64Save/x64Restore): a fork's child shares its
   * parent's CPU64 -- the same code at the same addresses, so the same decoded and translated blocks --
   * and each switch puts the registers of the one that runs next into it; execve makes a new one.
   * The retired-instruction count is the machine's: it goes on from one CPU64 to the next.
   */
  const ARCH = ['rl', 'rh', 'fpr', 'xu8'], ARCH_N = ['rip', 'flags', 'fsBase', 'gsBase', 'mxcsr', 'fcw', 'fsw', 'ftw'];
  const save = (c) => { const st = {}; for (const f of ARCH) st[f] = c[f].slice(); for (const f of ARCH_N) st[f] = c[f]; return st; };
  const load = (c, st) => { for (const f of ARCH) c[f].set(st[f]); for (const f of ARCH_N) c[f] = st[f]; };
  // Each CPU64 goes by a token, a plain object its processes and threads share: a kept machine (src/snapshot.js)
  // holds data only, and one taken back makes the CPU64s of its waiting threads again (k.adopt: the running one's).
  const cpus = new WeakMap();
  // Code decoded by one process, for those that start after it (cpu.js sharedPage): from the second on, so
  // that a program alone keeps nothing twice. MIRAGE_NOSHARE=1 turns it off.
  const NOSHARE = typeof process !== 'undefined' && process.env && process.env.MIRAGE_NOSHARE === '1';
  let share = null;
  const sharing = () => { const s = share; if (!NOSHARE) share ??= new Map(); return s; };
  const newCpu = () => { const c = new CPU64(mem, { share: sharing(), x87: opts.x87, engine: opts.engine, hot: opts.hot, region: opts.region, code: opts.code, vendor: VENDOR }); c.onSyscall = syscall; return c; };
  const cpuOf = (tok) => { let c = cpus.get(tok); if (!c) cpus.set(tok, c = newCpu()); return c; };
  k.adopt = () => { cpus.set(k.token, k.cpu); };
  /** A new program's CPU64 (load's here, src/macos's) runs from now on. */
  k.setCpu = (c) => { k.cpu = c; mem.code = c.codePages; k.token = {}; k.adopt(); k.active = true; };
  lx.x64Save = () => (k.cpu ? { token: k.token, st: save(k.cpu) } : null);
  lx.x64Restore = (x) => {
    k.active = !!x;                                                             // an i386 process runs next, or an x86-64 one
    // An i386 one: the CPU64 that ran leaves its loop (an x86-64 child's exit back to its i386 parent: vondehi's
    // xzcat), or it ran on in the parent's memory.
    if (!x) { if (k.cpu) k.cpu.rip = STOP; return; }
    const c = cpuOf(x.token);
    if (k.cpu && c !== k.cpu) { c.instret = k.cpu.instret; k.cpu.rip = STOP; }   // the one that ran leaves its loop
    load(c, x.st); k.cpu = c; mem.code = c.codePages; k.token = x.token; mem.flush();
  };
  /** A fork made by `make`: the thread that asked (waiting in the queue; not its process's first one, which is the
   *  child's getppid) returns the child's id, the child (running) 0. */
  const forked = (make) => {
    const caller = lx.pid, r = make();
    if (r !== 0) return r;
    const parent = lx.procs.find((q) => q.pid === caller);
    if (parent && parent.x64) { parent.x64.st.rl[0] = lx.pid; parent.x64.st.rh[0] = 0; }
    return 0;
  };
  /*
   * clone as a process (no CLONE_VM, or CLONE_VM | CLONE_VFORK without CLONE_THREAD): linux.js's fork, the
   * child on the stack the call names if it names one (glibc's clone wrapper pops its function from there).
   * With CLONE_VM the child borrows its parent's pages (linux.js's fork); with CLONE_VFORK the parent is
   * put back on its SYSCALL with VFORK_WAIT in RAX, which answers the child's id once the child has
   * execve'd or ended: posix_spawn's parent unmaps the child's stack as soon as clone returns, and reads
   * the error word the child writes there if its execve fails.
   */
  k.vfork = new Map(); k.vforkDone = new Set();                                 // parent -> child; children that have execve'd
  const cloneProcess = (a, s64) => {
    const flags = a[0], vfork = (flags & 0x4000) !== 0, caller = lx.pid;
    const r = forked(() => lx.fork(flags, a[3]));                                   // i386 clone's fork, CLONE_VM included
    if (r !== 0) return r;
    const sp = s64(1);
    if (sp) k.cpu.set64(4, sp);
    const parent = vfork && lx.procs.find((q) => q.pid === caller);
    if (parent && parent.x64) {
      const st = parent.x64.st;
      k.vfork.set(parent.pid, lx.pid); st.rip -= 2; st.rl[0] = VFORK_WAIT; st.rh[0] = 0;
    } else lx.forkedBy = caller;
    return 0;
  };
  /** VFORK_WAIT: the parent of a CLONE_VFORK child waits until the child's execve or end, then has its id. */
  const vforkWait = () => {
    const child = k.vfork.get(lx.pid);
    if (child === undefined) return -ENOSYS;
    if (!k.vforkDone.has(child) && lx.procs.some((q) => q.pid === child)) return lx.BLOCK;
    k.vfork.delete(lx.pid); k.vforkDone.delete(child);
    return child;
  };
  /*
   * Signals: linux.js's (pending, blocked, the handlers rt_sigaction gave it as i386's), taken after a
   * system call as linux.js takes them -- an x86-64 rt_sigframe (arch/x86/kernel/signal_64.c): the return
   * address (sa_restorer, which musl always gives), a ucontext (flags, link, stack, the 256-byte
   * sigcontext, the mask), a siginfo (SI_TKILL and its sender after tkill and tgkill, else SI_USER). RSP 8 below a 16-byte boundary, under the red zone. The
   * x87 and SSE state is kept beside, in linux.js's per-process lx.fpuFrames, not in the frame: the
   * sigcontext's fpstate pointer is 0.
   */
  const SIG_IGNORED = new Set([17, 18, 19, 20, 21, 22, 23, 28]);             // as linux.js: CHLD CONT, the stops, URG WINCH
  const RESTARTS = new Set([0, 1, 2, 16, 17, 18, 19, 20, 61, 202, 257]);     // read write open ioctl pread pwrite readv writev wait4 futex openat
  const SA_RESTORER = 0x04000000, SA_RESTART = 0x10000000, SA_NODEFER = 0x40000000, SA_RESETHAND = 0x80000000;
  const KEEP = Symbol('keep RAX');                                            // rt_sigreturn: RAX is the frame's
  // Who sent a pending signal, for its siginfo: (thread id : signal) -> [si_code, si_pid, si_uid]. tkill and tgkill
  // say SI_TKILL (glibc's cancellation handler acts on nothing else); the rest SI_USER (0) from nobody named.
  const SI_TKILL = -6;
  k.sigFrom = new Map();
  const blocked = (s) => s !== 9 && s !== 19 && (((s <= 32 ? lx.sigBlocked[0] >>> (s - 1) : lx.sigBlocked[1] >>> (s - 33)) & 1) === 1);
  const mcRegs = [8, 9, 10, 11, 12, 13, 14, 15, 7, 6, 5, 3, 2, 0, 1, 4];      // sigcontext's order: r8-r15 rdi rsi rbp rbx rdx rax rcx rsp
  /*
   * The alternate signal stack (sigaltstack), per thread: { sp, size } or none. A handler with SA_ONSTACK runs
   * there unless the thread is on it already (arch/x86/kernel/signal.c get_sigframe). Go's handler checks that
   * it runs on the stack its thread gave (adjustSignalStack), and throws otherwise.
   */
  k.alt = new Map();
  const SA_ONSTACK = 0x08000000, SS_ONSTACK = 1, SS_DISABLE = 2;
  const onAlt = (sp) => { const s = k.alt.get(lx.pid); return !!s && sp > s.sp && sp <= s.sp + s.size; };
  const sigaltstack = (ss, old, s64) => {
    const cur = k.alt.get(lx.pid), sp = k.cpu.get64(4), on = onAlt(sp);
    if (ss) {
      const flags = rd32(ss + 8), size = rd64(ss + 16);
      if (on) return -1;                                                        // EPERM: not while on it
      if (flags & SS_DISABLE) k.alt.delete(lx.pid);
      else if (flags & ~0x80000000) return -EINVAL;                             // SS_AUTODISARM alone is allowed
      else if (size < 2048) return -ENOMEM;                                     // MINSIGSTKSZ
      else k.alt.set(lx.pid, { sp: rd64(ss), size });
    }
    if (old) wr(old, le(8, cur ? [cur.sp, on ? SS_ONSTACK : 0, cur.size] : [0, SS_DISABLE, 0]));
    return 0;
  };
  /** `fault`: [si_code, si_addr] of a signal the CPU raised (SIGSEGV, SIGFPE, SIGILL), else the sender's (kill, tkill). */
  const sigFrame = (c, sig, h, fault = null) => {
    const info = lx.sigInfo[sig] || { flags: 0, mask: [0, 0], restorer: 0 };
    const old = lx.sigSaved || lx.sigBlocked; lx.sigSaved = null;
    const rsp = c.get64(4), alt = k.alt.get(lx.pid), toAlt = (info.flags & SA_ONSTACK) && alt && !onAlt(rsp);
    const f = Math.floor(((toAlt ? alt.sp + alt.size : rsp - 128) - 440) / 16) * 16 - 8;
    const ss = alt ? [alt.sp % TWO32 >>> 0, Math.floor(alt.sp / TWO32), toAlt || onAlt(rsp) ? SS_ONSTACK : 0, 0, alt.size >>> 0, 0] : [0, 0, SS_DISABLE, 0, 0, 0];
    const w = [info.flags & SA_RESTORER ? info.restorer : 0, 0, 0, 0, 0, 0, ...ss];   // pretcode; uc_flags, uc_link; uc_stack
    for (const r of mcRegs) w.push(c.rl[r] >>> 0, c.rh[r] >>> 0);
    const cr2 = fault ? fault[1] : 0;
    w.push(c.rip % TWO32 >>> 0, Math.floor(c.rip / TWO32), c.flags >>> 0, 0, 0x33, 0x2b << 16, 0, 0, 0, 0, old[0], 0, cr2 % TWO32 >>> 0, Math.floor(cr2 / TWO32), 0, 0);   // rip flags; cs gs fs ss; err trapno oldmask cr2 fpstate
    for (let i = 0; i < 16; i++) w.push(0);                                   // reserved
    const from = fault ? [fault[0], fault[1] % TWO32 >>> 0, Math.floor(fault[1] / TWO32)] : k.sigFrom.get(lx.pid + ':' + sig) || [0, 0, 0];
    if (!fault) k.sigFrom.delete(lx.pid + ':' + sig);
    w.push(old[0], old[1], sig, 0, from[0], 0, from[1], from[2]);              // uc_sigmask; siginfo: signo errno code, si_pid si_uid (or si_addr)
    while (w.length < 110) w.push(0);
    wr(f, le(4, w));
    lx.fpuFrames.set(f, { fpr: c.fpr.slice(), xu8: c.xu8.slice(), mxcsr: c.mxcsr, fcw: c.fcw, fsw: c.fsw, ftw: c.ftw });   // x87 and SSE only
    c.set64(7, sig); c.set64(6, f + 312); c.set64(2, f + 8); c.set64(0, 0); c.set64(4, f);
    c.rip = h; c.flags &= ~0x500;                                             // DF and TF off
    const add = info.flags & SA_NODEFER ? [0, 0] : sig <= 32 ? [(1 << (sig - 1)) >>> 0, 0] : [0, (1 << (sig - 33)) >>> 0];
    lx.sigBlocked = [((lx.sigBlocked[0] | info.mask[0] | add[0]) & ~((1 << 8) | (1 << 18))) >>> 0, (lx.sigBlocked[1] | info.mask[1] | add[1]) >>> 0];
    if (info.flags & SA_RESETHAND) { lx.sigHandlers[sig] = 0; lx.sigInfo[sig] = undefined; }
  };
  const sigreturn = (c) => {
    const f = c.get64(4) - 8, v = (i) => rd32(f + 48 + i * 4) >>> 0;
    const fp = lx.fpuFrames.get(f);
    if (fp) { c.fpr.set(fp.fpr); c.xu8.set(fp.xu8); c.mxcsr = fp.mxcsr; c.fcw = fp.fcw; c.fsw = fp.fsw; c.ftw = fp.ftw; lx.fpuFrames.delete(f); }
    mcRegs.forEach((r, i) => { c.rl[r] = v(2 * i); c.rh[r] = v(2 * i + 1); });
    c.rip = v(32) + v(33) * TWO32;
    c.flags = (c.flags & ~0x50dd5) | (v(34) & 0x50dd5);
    lx.sigBlocked = [(rd32(f + 304) & ~((1 << 8) | (1 << 18))) >>> 0, rd32(f + 308) >>> 0];
    return KEEP;
  };
  /** The signals that can be taken now; `waiting`: the number of a call that waits (its SYSCALL rewound).
   *  True when a handler was entered or the process ended. */
  const takeSignals = (c, waiting) => {
    for (;;) {
      let s = 0; for (const x of lx.sigPend) if (!blocked(x) && (!s || x < s)) s = x;
      if (!s) return false;
      lx.sigPend.delete(s);
      const h = lx.sigHandlers[s] || 0;
      if (h === 1 || (h === 0 && SIG_IGNORED.has(s))) continue;
      if (h === 0) { lx.exit(0, s); return true; }
      if (waiting !== undefined) {
        k.sigwaits.delete(lx.pid);
        if (waiting === 35 || waiting === 230) lx.leftOver(407, 0, waiting === 230 ? c.get64(6) & 1 : 0, 0, Number(waiting === 35 ? c.get64(6) : c.get64(10)) >>> 0);
        lx.wake = null;                                                         // the next wait's deadline is its own
        if (waiting === 202) endFutexWait();                                    // a restart is a new wait: the word read again
        if (!((lx.sigInfo[s] || { flags: 0 }).flags & SA_RESTART && RESTARTS.has(waiting))) { c.rip += 2; c.set64(0, -EINTR); }
      }
      sigFrame(c, s, h);
      return true;
    }
  };
  /*
   * Threads: clone with CLONE_VM is linux.js's i386 cloneThread (its queue entry, tgid, CLONE_PARENT_SETTID,
   * CLONE_CHILD_SETTID and CLONE_CHILD_CLEARTID: the word its exit clears and wakes), without CLONE_SETTLS,
   * which for x86-64 is no descriptor but the new FS base. Its x86-64 registers are the caller's (it starts
   * after the SYSCALL, as the caller returns), with RAX 0, RSP the new stack and FS its own; the CPU64 is
   * the process's, shared, as a fork's child shares it: one runs at a time.
   */
  const thread = (a, s64) => {
    const flags = a[0], tid = call(120, flags & ~0x80000, a[1], a[2], 0, a[3]);
    if (typeof tid !== 'number' || tid < 0) return tid;
    const st = lx.procs.find((q) => q.pid === tid).x64.st;                     // the caller's registers, saved for it alone
    st.rl[0] = 0; st.rh[0] = 0;
    const sp = s64(1);
    if (sp) { st.rl[4] = sp % TWO32 >>> 0; st.rh[4] = Math.floor(sp / TWO32); }
    if (flags & 0x80000) st.fsBase = s64(4);                                    // CLONE_SETTLS
    return tid;
  };
  /**
   * A thread a library made in JavaScript starts (MIRAGE-ANDROID's pthread_create, from its trap): a clone of the caller
   * as pthread_create's is (CLONE_VM, FS, FILES, SIGHAND, THREAD, SYSVSEM), entered at `rip` with RSP `rsp`, RDI `arg`
   * and FS `fsBase`. Its tid.
   */
  k.spawnThread = ({ rip, rsp, arg = 0, fsBase = null }) => {
    const tid = call(120, 0x50f00, 0, 0, 0, 0);
    if (typeof tid !== 'number' || tid < 0) return tid;
    const st = lx.procs.find((q) => q.pid === tid).x64.st, set = (r, v) => { st.rl[r] = v % TWO32 >>> 0; st.rh[r] = Math.floor(v / TWO32); };
    set(0, 0); set(4, rsp); set(7, arg); st.rip = rip;
    if (fsBase !== null) st.fsBase = fsBase;
    return tid;
  };
  const inSet = (m, s) => (((s <= 32 ? m[0] >>> (s - 1) : m[1] >>> (s - 33)) & 1) === 1);
  /**
   * A signal to another thread of this process (`q`, in the queue). Ignored, it goes; blocked (or awaited
   * in sigwait), or with a handler, it waits in that thread's pending set; unblocked with a default that
   * ends, it ends the whole process (linux.js's kill would end that thread alone).
   */
  const postThread = (q, sig, code = SI_TKILL) => {
    const h = q.sig[sig] || 0;
    if (h === 1 || (h === 0 && SIG_IGNORED.has(sig) && !k.sigwaits.has(q.pid))) return 0;
    if (h === 0 && !inSet(q.sigBlocked, sig) && !(k.sigwaits.has(q.pid) && inSet(k.sigwaits.get(q.pid), sig))) { lx.exit(0, sig); return 0; }
    k.sigFrom.set(q.pid + ':' + sig, [code, lx.tgid ?? lx.pid, lx.cred.ruid]);
    q.sigPend.add(sig); return 0;
  };
  /** tkill, tgkill: one thread -- this one (raise), or another of this process. ESRCH: no such thread here. */
  const tkill = (tid, sig) => {
    if (tid === lx.pid) { if (sig) k.sigFrom.set(tid + ':' + sig, [SI_TKILL, lx.tgid ?? lx.pid, lx.cred.ruid]); return call(238, tid, sig); }
    const q = lx.procs.find((x) => x.pid === tid && x.vm === lx.vm);
    return !q ? -3 : sig ? postThread(q, sig) : 0;
  };
  /**
   * kill: to the process. One that names this process (its thread group) goes, as Linux sends it, to a
   * thread that does not block it -- or that waits for it in sigwait -- this one first.
   */
  const kill = (pid, sig) => {
    const me = lx.tgid ?? lx.pid;
    if (pid !== me || !sig || !blocked(sig)) return call(37, pid === me ? lx.pid : pid, sig);
    const q = lx.procs.find((x) => x.vm === lx.vm && (k.sigwaits.has(x.pid) ? inSet(k.sigwaits.get(x.pid), sig) : !inSet(x.sigBlocked, sig)));
    return q ? postThread(q, sig, 0) : call(238, lx.pid, sig);
  };
  /** rt_sigtimedwait without a timeout (sigwait): a signal of `set` pending, taken without its handler; else wait. */
  k.sigwaits = new Map();
  const sigwait = (set, info) => {
    const m = [rd32(set) >>> 0, rd32(set + 4) >>> 0];
    let s = 0; for (const x of lx.sigPend) if (inSet(m, x) && (!s || x < s)) s = x;
    if (!s) { k.sigwaits.set(lx.pid, m); return lx.BLOCK; }
    k.sigwaits.delete(lx.pid); lx.sigPend.delete(s);
    if (info) wr(info, le(4, [s, 0, 0, ...new Array(29).fill(0)]));          // siginfo: signo errno code (SI_USER)
    return s;
  };
  /**
   * A futex wait that a signal ends: out of linux.js's queue (lx.fwait), or the thread's next wait, on any
   * word, would be taken for this one. (A wake that came first never gets here: the retried call takes it.)
   */
  const endFutexWait = () => {
    const w = lx.fwait; if (!w) return;
    lx.fwait = null;
    const q = lx.futexWaiters.get(w.addr);
    if (q) { const i = q.indexOf(lx.pid); if (i >= 0) q.splice(i, 1); if (!q.length) lx.futexWaiters.delete(w.addr); }
  };
  /** Mapped or unmapped behind the CPU's back (a library's code, MAP_FIXED over code run before): its decoded and translated blocks go. */
  // A call that looks for free addresses: for an x86-64 process those above the stack too, to 4 GiB. A JVM reserves
  // 1 GiB for its classes, 240 MiB for its code and its heap: in the 2 GiB below the stack, each malloc of its
  // threads looked for 128 MiB in vain.
  const MMAP_TOP = 0xfff00000;
  const wide = (...args) => { lx.mmapTop = MMAP_TOP; try { return call(...args); } finally { lx.mmapTop = 0; } };
  const dropCode = (a, n) => { const c = k.cpu; if (n > 0 && a < c.codeHi && a + n > c.codeLo) c.smc(a, n); };
  /**
   * waitid (Go's os.Process.Wait asks it first, WNOWAIT, then reaps with wait4): P_ALL or P_PID, WEXITED, with
   * WNOHANG and WNOWAIT; the child's end as a siginfo (SIGCHLD; CLD_EXITED and the status, or CLD_KILLED and the
   * signal). linux.js's zombies: the process's, every thread's.
   */
  const waitid = (idtype, id, info, options) => {
    if ((idtype !== 0 && idtype !== 1) || !(options & 4)) return -EINVAL;       // P_ALL, P_PID; WEXITED
    let key = null;
    for (const z of lx.zombies.keys()) if (idtype === 0 || z === id) { key = z; break; }
    if (key === null) {
      const me = lx.tgid ?? lx.pid;
      if (!lx.procs.some((q) => q.ppid === me && q.tgid !== me && (idtype === 0 || q.pid === id))) return -10;   // ECHILD
      if (!(options & 1)) return lx.BLOCK;                                      // WNOHANG: none yet, si_pid 0
      if (info) wr(info, new Uint8Array(128));
      return 0;
    }
    const st = lx.zombies.get(key);
    if (!(options & 0x01000000)) lx.zombies.delete(key);                        // WNOWAIT: it stays to be reaped
    if (info) wr(info, le(4, [17, 0, st & 0x7f ? 2 : 1, 0, key, 0, st & 0x7f ? st & 0x7f : (st >> 8) & 0xff, ...new Array(25).fill(0)]));
    return 0;
  };
  /** A NULL-ended array of 8-byte pointers (all below 4 GB here) as an i386 one of 4-byte pointers at `at`. */
  const ptrs32 = (p, at) => {
    if (!p) return 0;
    const w = []; for (let a; (a = rd64(p)) && w.length < 0x1f00; p += 8) w.push(a);
    wr(at, le(4, [...w, 0])); return at;
  };
  const load32 = lx.load;
  lx.load = (elf, argv, envp) => {
    lx.args = argv;
    if (elf.length > 18 && elf[0] === 0x7f && elf[1] === 0x45 && elf[18] === 62 && elf[19] === 0) return k.load(elf, argv, envp);
    k.active = false; return load32(elf, argv, envp);
  };

  /** An i386 call by number, errors (thrown errno numbers) as -errno. */
  const call = (n, ...a) => {
    const f = SYS[n]; if (!f) return -ENOSYS;
    try { const r = f(...a.map((x) => x >>> 0)); return r === undefined ? 0 : r; } catch (e) { if (typeof e === 'number') return -e; throw e; }
  };
  /** An i386 struct itimerval at `from` -> x86-64's at `to`. */
  const timerOut = (to, from) => { for (let i = 0; i < 4; i++) wr(to + 8 * i, le(8, [rd32(from + 4 * i) >>> 0])); };
  /** i386 struct stat64 (96 bytes, at SCRATCH) -> x86-64 struct stat (144 bytes) at `buf`. */
  const statOut = (r, buf) => {
    if (r < 0) return r;
    const s = new DataView(lx.rdBytes(SCRATCH, 96).buffer), b = new Uint8Array(144), d = new DataView(b.buffer);
    d.setUint32(0, s.getUint32(0, true), true);                  // st_dev
    d.setUint32(8, s.getUint32(88, true), true); d.setUint32(12, s.getUint32(92, true), true);   // st_ino
    d.setUint32(16, s.getUint32(20, true), true);                // st_nlink (64-bit here)
    d.setUint32(24, s.getUint32(16, true), true);                // st_mode
    d.setUint32(28, s.getUint32(24, true), true); d.setUint32(32, s.getUint32(28, true), true);   // uid, gid
    d.setUint32(40, s.getUint32(32, true), true);                // st_rdev
    d.setUint32(48, s.getUint32(44, true), true); d.setUint32(52, s.getUint32(48, true), true);   // st_size
    d.setUint32(56, s.getUint32(52, true), true);                // st_blksize
    d.setUint32(64, s.getUint32(56, true), true); d.setUint32(68, s.getUint32(60, true), true);   // st_blocks
    for (let i = 0; i < 3; i++) { d.setUint32(72 + 16 * i, s.getUint32(64 + 8 * i, true), true); d.setUint32(80 + 16 * i, s.getUint32(68 + 8 * i, true), true); }
    wr(buf, b); return 0;
  };
  /** The same stat64 -> struct statx (256 bytes, every architecture's): STATX_BASIC_STATS, no birth time. */
  const statxOut = (r, buf) => {
    if (r < 0) return r;
    const s = new DataView(lx.rdBytes(SCRATCH, 96).buffer), b = new Uint8Array(256), d = new DataView(b.buffer);
    const dev = (v) => [(v >>> 8) & 0xfff, (v & 0xff) | ((v >>> 12) & 0xfff00)];   // the old encoding: major, minor
    d.setUint32(0, 0x7ff, true); d.setUint32(4, s.getUint32(52, true), true);          // stx_mask, stx_blksize
    d.setUint32(16, s.getUint32(20, true), true);                                      // stx_nlink
    d.setUint32(20, s.getUint32(24, true), true); d.setUint32(24, s.getUint32(28, true), true);   // uid, gid
    d.setUint16(28, s.getUint32(16, true), true);                                      // stx_mode
    d.setUint32(32, s.getUint32(88, true), true); d.setUint32(36, s.getUint32(92, true), true);   // stx_ino
    d.setUint32(40, s.getUint32(44, true), true); d.setUint32(44, s.getUint32(48, true), true);   // stx_size
    d.setUint32(48, s.getUint32(56, true), true); d.setUint32(52, s.getUint32(60, true), true);   // stx_blocks
    // atime 64, ctime 96, mtime 112 ({ i64 sec, u32 nsec, pad }); stat64 has atime, mtime, ctime.
    for (const [o, i] of [[64, 0], [112, 1], [96, 2]]) { d.setUint32(o, s.getUint32(64 + 8 * i, true), true); d.setUint32(o + 8, s.getUint32(68 + 8 * i, true), true); }
    const rdev = dev(s.getUint32(32, true)), sdev = dev(s.getUint32(0, true));
    d.setUint32(128, rdev[0], true); d.setUint32(132, rdev[1], true); d.setUint32(136, sdev[0], true); d.setUint32(140, sdev[1], true);
    wr(buf, b); return 0;
  };
  /** statfs, fstatfs (once stat64 found the file): struct statfs (120 bytes) of a RAM file system, tmpfs's magic. */
  const statfsOut = (r, buf) => {
    if (r < 0) return r;
    const b = new Uint8Array(120), d = new DataView(b.buffer), { total, free } = lx.memKiB();
    d.setUint32(0, 0x01021994, true); d.setUint32(8, PAGE, true);                      // f_type TMPFS_MAGIC, f_bsize
    d.setUint32(16, total >>> 2, true); d.setUint32(24, free >>> 2, true); d.setUint32(32, free >>> 2, true);   // blocks, free, available
    d.setUint32(40, 65536, true); d.setUint32(48, 65536 - 1024, true);                // f_files, f_ffree
    d.setUint32(64, 255, true); d.setUint32(72, PAGE, true);                           // f_namelen, f_frsize
    wr(buf, b); return 0;
  };
  /** An x86-64 iovec array (16-byte entries) as an i386 one (8-byte) at SCRATCH. */
  const iovIn = (iov, cnt) => {
    if (cnt > 1024) return -EINVAL;
    const words = []; for (let i = 0; i < cnt; i++) { words.push(rd32(iov + 16 * i)); words.push(rd32(iov + 16 * i + 8)); }
    wr(SCRATCH, le(4, words)); return 0;
  };

  /**
   * preadv, pwritev (n 180, 181: pread64's and pwrite64's numbers) and their -2 forms, whose offset -1 is the file's own
   * and whose flags ask for speed or durability (1, 2, 4), or RWF_NOAPPEND (32), which musl's pwrite asks: at the offset
   * even with O_APPEND. Another flag is EOPNOTSUPP.
   */
  const vecAt = (n, a, off, flags = 0) => {
    if (flags & ~0x27) return -95;
    if (a[2] > 1024) return -EINVAL;
    if (off === -1) return iovIn(a[1], a[2]) || call(n === 180 ? 145 : 146, a[0], SCRATCH, a[2]);
    if (off < 0) return -EINVAL;
    const f = lx.fds[a[0]], keep = f && f.flags;
    if (f && (flags & 32)) f.flags &= ~0x400;
    let done = 0;
    try {
      for (let i = 0; i < a[2]; i++) {
        const len = rd32(a[1] + 16 * i + 8), o = off + done;
        if (!len) continue;
        const r = call(n, a[0], rd32(a[1] + 16 * i), len, o % TWO32, Math.floor(o / TWO32));
        if (typeof r !== 'number' || r < 0) return done || r;
        done += r; if (r < len) break;
      }
    } finally { if (f) f.flags = keep; }
    return done;
  };
  /** An x86-64 timespec or timeval (two longs) at `p` as an i386 one (two ints) in the scratch page; 0 stays 0. */
  const ts32 = (p) => { if (!p) return 0; wr(SCRATCH + 0x90, le(4, [rd32(p), rd32(p + 8)])); return SCRATCH + 0x90; };
  /** An x86-64 struct msghdr (name 8, namelen 4+4, iov 8, iovlen 8, control 8, controllen 8, flags) as an i386 one at SCRATCH + 0x200, its iovecs at SCRATCH. */
  const msg = (m) => {
    const cnt = rd32(m + 24), r = iovIn(rd32(m + 16), cnt);
    if (r) return r;
    wr(SCRATCH + 0x200, le(4, [rd32(m), rd32(m + 8), SCRATCH, cnt, 0, 0, 0])); return 0;
  };

  // The x86-64 calls: (args as [lo, hi] pairs read from the registers) -> result (a number, -errno).
  // `a[i]` is argument i's low 32 bits, `s64(i)` the whole signed value.
  const X = {
    0: (a) => call(3, a[0], a[1], a[2]),                                        // read
    1: (a) => call(4, a[0], a[1], a[2]),                                        // write
    2: (a) => call(5, a[0], a[1], a[2]),                                        // open (same O_ flags as i386)
    3: (a) => call(6, a[0]),                                                    // close
    4: (a) => statOut(call(195, a[0], SCRATCH), a[1]),                          // stat
    5: (a) => statOut(call(197, a[0], SCRATCH), a[1]),                          // fstat
    6: (a) => statOut(call(196, a[0], SCRATCH), a[1]),                          // lstat
    7: (a) => call(168, a[0], a[1], a[2]),                                      // poll: struct pollfd is the same
    8: (a, s64) => {                                                            // lseek: a 64-bit offset, via _llseek
      const off = s64(1), r = call(140, a[0], Math.floor(off / TWO32), off % TWO32 >>> 0, SCRATCH, a[2]);
      if (r < 0) return r;
      const [lo, hi] = scratchWords(2); return hi * TWO32 + lo;
    },
    9: (a, s64) => {                                                            // mmap: a byte offset; mmap2 takes pages
      const off = s64(5);
      if (off % PAGE) return -EINVAL;
      const r = wide(192, a[0] < TWO32 || (a[3] & 0x10) ? a[0] : 0, a[1], a[2], a[3], a[4], off / PAGE);
      if (r > 0) dropCode(r, a[1]);
      // linux.js maps every page writable; without PROT_WRITE a write must fault (SEGV_ACCERR), as mprotect makes it.
      if (r > 0 && !(a[2] & 2)) call(125, r, a[1], a[2]);
      return r;
    },
    10: (a) => call(125, a[0], a[1], a[2]),                                     // mprotect
    25: (a) => { dropCode(a[0], a[1]); return wide(163, a[0], a[1], a[2], a[3]); },   // mremap
    11: (a) => {                                                                // munmap
      dropCode(a[0], a[1]);
      const r = call(91, a[0], a[1]);
      // The mapping last made, unmapped: its addresses are free again. Go reserves 64 MiB at a hint, unmaps it
      // when the kernel put it elsewhere, and tries the next of 128 hints; never given back, they would fill
      // the 2 GiB between 0x40000000 and the stack (a kernel's allocator reuses every hole; this, the top one).
      const end = a[0] + Math.ceil(a[1] / PAGE) * PAGE;
      if (r === 0 && end === lx.mmapNext && a[0] >= 0x40000000) lx.mmapNext = a[0];
      return r;
    },
    157: () => -EINVAL,                                                         // prctl: PR_SET_VMA (Go names its mappings) and the rest
    12: (a) => call(45, a[0]),                                                  // brk
    13: (a) => {                                                                // rt_sigaction: { handler, flags, restorer, mask } of 8 bytes each
      const [sig, act, oact] = a;
      if (act) wr(SCRATCH + 32, le(4, [rd32(act), rd32(act + 8), rd32(act + 16), rd32(act + 24), rd32(act + 28)]));
      const r = call(174, sig, act ? SCRATCH + 32 : 0, oact ? SCRATCH + 64 : 0);
      // CLONE_SIGHAND: the threads of a process share one table. linux.js keeps a copy per thread; the
      // others' copies follow this one.
      if (act && r === 0) for (const q of lx.procs) if (q.vm === lx.vm) { q.sig = lx.sigHandlers.slice(); q.sigInfo = lx.sigInfo.slice(); }
      if (r < 0 || !oact) return r;
      const [h, fl, rest, m0, m1] = new Uint32Array(lx.rdBytes(SCRATCH + 64, 20).buffer.slice(0));
      wr(oact, le(4, [h, 0, fl, 0, rest, 0, m0, m1])); return 0;
    },
    14: (a) => call(175, a[0], a[1], a[2]),                                     // rt_sigprocmask: the same 8-byte set
    15: () => sigreturn(k.cpu),                                                 // rt_sigreturn
    16: (a) => call(54, a[0], a[1], a[2]),                                      // ioctl (TIOCGWINSZ, TCGETS: same structs)
    17: (a, s64) => { const o = s64(3); return call(180, a[0], a[1], a[2], o % TWO32 >>> 0, Math.floor(o / TWO32)); },   // pread64
    18: (a, s64) => { const o = s64(3); return call(181, a[0], a[1], a[2], o % TWO32 >>> 0, Math.floor(o / TWO32)); },   // pwrite64
    295: (a, s64) => vecAt(180, a, s64(3)), 296: (a, s64) => vecAt(181, a, s64(3)),   // preadv, pwritev
    327: (a, s64) => vecAt(180, a, s64(3), a[5]), 328: (a, s64) => vecAt(181, a, s64(3), a[5]),   // preadv2, pwritev2
    19: (a) => iovIn(a[1], a[2]) || call(145, a[0], SCRATCH, a[2]),            // readv
    20: (a) => iovIn(a[1], a[2]) || call(146, a[0], SCRATCH, a[2]),            // writev
    21: (a) => call(33, a[0], a[1]),                                            // access
    22: (a) => call(42, a[0]),                                                  // pipe: int[2], the same
    24: () => { lx.yieldAfter = true; return 0; },                             // sched_yield: the next one runs
    34: () => call(29),                                                         // pause
    127: (a) => call(176, a[0]),                                                // rt_sigpending: the same 8-byte set
    130: (a) => call(179, a[0]),                                                // rt_sigsuspend
    28: (a) => {                                                                // madvise
      // MADV_DONTNEED: a private page reads as zeros afterwards (a kernel drops it; the next touch maps a
      // zero page). Go's scavenger and glibc's free give memory back this way and count on it. A shared
      // page keeps its contents (it comes back from what backs it). The rest is advice.
      if (a[2] === 4) dropCode(a[0], a[1]);
      if (a[2] === 4) for (const p of lx.pagesIn(Math.floor(a[0] / PAGE), Math.ceil((a[0] + a[1]) / PAGE))) {
        const pg = lx.pages.get(p);
        if (!pg.phys) u8.fill(0, pg.frame, pg.frame + PAGE);
      }
      return 0;
    },
    32: (a) => call(41, a[0]), 33: (a) => call(63, a[0], a[1]),                // dup, dup2
    40: (a) => {                                                                // sendfile: read then write, through the scratch page
      const [out, inp, offp, cnt] = a, buf = SCRATCH + 0x1000, n = Math.min(cnt, SCRATCH_SIZE - 0x1000);
      const off = offp ? rd64(offp) : 0;
      const r = offp ? call(180, inp, buf, n, off % TWO32 >>> 0, Math.floor(off / TWO32)) : call(3, inp, buf, n);
      if (typeof r !== 'number' || r <= 0) return r;
      const w = call(4, out, buf, r);
      if (w === lx.BLOCK) { if (!offp) call(19, inp, -r >>> 0, 1); return w; }   // a full pipe: the input back where it was, the call again later
      if (offp && w > 0) wr(offp, le(8, [off + w]));
      return w;
    },
    326: (a) => {                                                               // copy_file_range: as sendfile, both sides with or without an offset
      const [inp, offIn, out, offOut, cnt] = a, buf = SCRATCH + 0x1000, n = Math.min(cnt, SCRATCH_SIZE - 0x1000);
      if (a[5]) return -EINVAL;                                                 // flags: none defined
      const oi = offIn ? rd64(offIn) : 0, oo = offOut ? rd64(offOut) : 0;
      const r = offIn ? call(180, inp, buf, n, oi % TWO32 >>> 0, Math.floor(oi / TWO32)) : call(3, inp, buf, n);
      if (typeof r !== 'number' || r <= 0) return r;
      const w = offOut ? call(181, out, buf, r, oo % TWO32 >>> 0, Math.floor(oo / TWO32)) : call(4, out, buf, r);
      if (typeof w !== 'number' || w < 0) { if (!offIn) call(19, inp, -r >>> 0, 1); return w; }
      if (offIn) wr(offIn, le(8, [oi + w])); else if (w < r) call(19, inp, (w - r) >>> 0, 1);
      if (offOut) wr(offOut, le(8, [oo + w]));
      return w;
    },
    // getitimer, alarm, setitimer: struct itimerval in 64-bit words here, 32-bit ones in linux.js's.
    36: (a) => { const r = call(105, a[0], SCRATCH); if (r === 0) timerOut(a[1], SCRATCH); return r; },
    37: (a) => call(27, a[0]),
    38: (a) => {
      if (a[1]) for (let i = 0; i < 4; i++) wr(SCRATCH + 4 * i, lx.rdBytes(a[1] + 8 * i, 4));
      const r = call(104, a[0], a[1] ? SCRATCH : 0, a[2] ? SCRATCH + 16 : 0);
      if (r === 0 && a[2]) timerOut(a[2], SCRATCH + 16);
      return r;
    },
    35: (a) => call(407, 1, 0, a[0], a[1]),                                     // nanosleep: a timespec64 already
    39: () => call(20), 110: () => call(64), 186: () => call(224),             // getpid, getppid, gettid
    60: (a) => call(1, a[0]),                                                   // exit
    // clone: a thread (CLONE_VM), or a process (CLONE_VM with CLONE_VFORK and without CLONE_THREAD is one)
    56: (a, s64) => ((a[0] & 0x100) && (a[0] & 0x14000) !== 0x4000 ? thread(a, s64) : cloneProcess(a, s64)),
    435: () => -ENOSYS,                                                         // clone3: glibc falls back to clone
    434: () => -ENOSYS,                                                         // pidfd_open: Go's os/exec goes on with wait4
    221: () => 0,                                                               // fadvise64: advice, taken as read
    99: (a) => {                                                                // sysinfo: i386's 64 bytes (4-byte longs) re-laid as 112
      const r = call(116, SCRATCH); if (r < 0) return r;
      const w = scratchWords(14), b = new Uint8Array(112), d = new DataView(b.buffer);
      for (let i = 0; i < 10; i++) d.setUint32(i * 8, w[i], true);            // uptime, loads[3], total, free, shared, buffer, swap, free swap
      d.setUint16(80, w[10] & 0xffff, true);                                   // procs
      d.setUint32(88, w[11], true); d.setUint32(96, w[12], true); d.setUint32(104, w[13], true);   // totalhigh, freehigh, mem_unit
      wr(a[0], b); return 0;
    },
    [VFORK_WAIT]: vforkWait,
    57: () => forked(() => call(2)), 58: () => forked(() => call(190)),                     // fork, vfork (a fork, as for i386)
    59: (a) => {                                                                // execve: the 8-byte pointer arrays as i386's
      const pid = lx.pid, r = call(11, a[0], ptrs32(a[1], SCRATCH + 0x100), ptrs32(a[2], SCRATCH + 0x8100));
      if (typeof r !== 'number' || r >= 0) k.vforkDone.add(pid);              // a CLONE_VFORK parent may go on
      return r;
    },
    322: (a) => {                                                               // execveat: as execve's
      const pid = lx.pid, r = call(358, a[0], a[1], ptrs32(a[2], SCRATCH + 0x100), ptrs32(a[3], SCRATCH + 0x8100), a[4]);
      if (typeof r !== 'number' || r >= 0) k.vforkDone.add(pid);
      return r;
    },
    319: (a) => call(356, a[0], a[1]),                                          // memfd_create
    61: (a) => { const r = call(114, a[0], a[1], a[2], 0); if (a[3] && typeof r === 'number' && r > 0) wr(a[3], new Uint8Array(144)); return r; },   // wait4: struct rusage zeroed, as for i386
    247: (a) => waitid(a[0], a[1] | 0, a[2], a[3]),                             // waitid
    62: (a) => kill(a[0] | 0, a[1]),                                            // kill
    200: (a) => tkill(a[0], a[1]), 234: (a) => (a[0] === (lx.tgid ?? lx.pid) ? tkill(a[1], a[2]) : -3),   // tkill, tgkill: one thread (ESRCH: not ours)
    128: (a) => sigwait(a[0], a[1]),                                           // rt_sigtimedwait (a timeout: not yet)
    63: (a) => {                                                                // uname: the same six 65-byte fields; this machine is x86_64
      const r = call(122, a[0]); if (r < 0) return r;
      const m = new TextEncoder().encode('x86_64\0'); wr(a[0] + 4 * 65, m); return 0;
    },
    72: (a) => {                                                                // fcntl: x86-64's struct flock has its offsets at 8
      let r; try { r = lx.fcntlLock(a[0], a[1], a[2], true, 8); } catch (e) { if (typeof e === 'number') return -e; throw e; }
      return r ?? call(221, a[0], a[1], a[2]);
    },
    26: () => 0,                                                                // msync: what reads the file reads its mapped pages
    73: () => 0,                                                                // flock: granted (linux.js keeps no locks; go's lockedfile takes them)
    74: (a) => call(118, a[0]), 75: (a) => call(148, a[0]),                    // fsync, fdatasync
    77: (a, s64) => { const n = s64(1); return n < 0 ? -EINVAL : call(194, a[0], n % TWO32, Math.floor(n / TWO32)); },   // ftruncate
    253: () => call(291), 294: (a) => call(332, a[0]), 254: (a) => call(292, a[0], a[1], a[2]), 255: (a) => call(293, a[0], a[1]),   // inotify
    285: (a, s64) => { const o = s64(2), n = s64(3); return o < 0 || n <= 0 ? -EINVAL : call(324, a[0], a[1], o % TWO32, Math.floor(o / TWO32), n % TWO32, Math.floor(n / TWO32)); },   // fallocate
    76: (a, s64) => { const n = s64(1); return n < 0 ? -EINVAL : call(193, a[0], n % TWO32, Math.floor(n / TWO32)); },   // truncate
    79: (a) => call(183, a[0], a[1]),                                           // getcwd
    80: (a) => call(12, a[0]),                                                  // chdir
    82: (a) => call(38, a[0], a[1]),                                            // rename
    83: (a) => call(39, a[0], a[1]),                                            // mkdir
    84: (a) => call(40, a[0]),                                                  // rmdir
    85: (a) => call(8, a[0], a[1]),                                             // creat
    86: (a) => call(9, a[0], a[1]),                                             // link
    87: (a) => call(10, a[0]),                                                  // unlink
    88: (a) => call(83, a[0], a[1]),                                            // symlink
    89: (a) => call(85, a[0], a[1], a[2]),                                      // readlink
    90: (a) => call(15, a[0], a[1]),                                            // chmod
    95: (a) => call(60, a[0]),                                                  // umask
    96: (a) => {                                                                // gettimeofday: two longs
      const r = call(78, SCRATCH); if (r < 0 || !a[0]) return r;
      const [s, us] = scratchWords(2); wr(a[0], le(8, [s, us])); return 0;
    },
    97: (a) => {                                                                // getrlimit: two unsigned longs, RLIM_INFINITY all ones
      const r = call(191, a[0], SCRATCH); if (r < 0) return r;
      const w = scratchWords(2).map((v) => (v === 0xffffffff ? [0xffffffff, 0xffffffff] : [v, 0])).flat();
      wr(a[1], le(4, w)); return 0;
    },
    102: () => call(199), 104: () => call(200), 107: () => call(201), 108: () => call(202),   // getuid, getgid, geteuid, getegid
    131: (a) => sigaltstack(a[0], a[1]),                                        // sigaltstack
    158: (a, s64) => {                                                          // arch_prctl
      const c = k.cpu;
      switch (a[0]) {
        case 0x1002: c.fsBase = s64(1); return 0;                               // ARCH_SET_FS
        case 0x1001: c.gsBase = s64(1); return 0;                               // ARCH_SET_GS
        case 0x1003: wr(a[1], le(8, [c.fsBase])); return 0;                     // ARCH_GET_FS
        case 0x1004: wr(a[1], le(8, [c.gsBase])); return 0;                     // ARCH_GET_GS
        default: return -EINVAL;
      }
    },
    201: (a) => call(13, a[0]),                                                 // time (a 32-bit time_t is enough until 2106)
    202: (a) => {                                                               // futex: linux.js's i386 one; a WAIT's timeout as an i386 timespec
      const cmd = a[1] & 0x7f; let t = a[3];
      if ((cmd === 0 || cmd === 9) && t) { wr(SCRATCH + 0x80, le(4, [rd32(t), rd32(t + 8)])); t = SCRATCH + 0x80; }
      return call(240, a[0], a[1], a[2], t, a[4], a[5]);
    },
    217: (a) => call(220, a[0], a[1], a[2]),                                    // getdents64: struct linux_dirent64, the same
    218: (a) => call(258, a[0]),                                                // set_tid_address
    228: (a) => call(403, a[0], a[1]),                                          // clock_gettime: timespec64
    229: (a) => { if (a[1]) wr(a[1], le(4, [0, 1, 0, 0])); return 0; },        // clock_getres: 1 ns, as Linux with high resolution timers
    230: (a) => call(407, a[0], a[1], a[2], a[3]),                              // clock_nanosleep
    309: (a) => { for (const p of [a[0], a[1]]) if (p) wr(p, le(4, [0])); return 0; },   // getcpu: the one CPU, on the one node
    231: (a) => call(252, a[0]),                                                // exit_group
    257: (a) => call(295, a[0], a[1], a[2], a[3]),                             // openat
    258: (a) => call(296, a[0], a[1], a[2]),                                    // mkdirat
    262: (a) => statOut(call(300, a[0], a[1], SCRATCH, a[3]), a[2]),           // newfstatat
    332: (a) => statxOut(call(300, a[0], a[1], SCRATCH, a[2] & 0x1100), a[4]),   // statx: fstatat64's answer as a struct statx (AT_SYMLINK_NOFOLLOW, AT_EMPTY_PATH)
    137: (a) => statfsOut(call(300, -100 >>> 0, a[0], SCRATCH, 0), a[1]),       // statfs: the path must exist; the file system is RAM
    138: (a) => statfsOut(call(197, a[0], SCRATCH), a[1]),                      // fstatfs
    81: (a) => call(133, a[0]),                                                 // fchdir
    203: (a) => (a[1] && (rd32(a[2]) & 1) ? 0 : -EINVAL),                        // sched_setaffinity: the one CPU
    204: (a) => {                                                               // sched_getaffinity: one CPU, an 8-byte mask
      if (a[1] < 8) return -EINVAL;
      const b = new Uint8Array(a[1]); b[0] = 1; wr(a[2], b); return 8;
    },
    27: (a) => {                                                                // mincore: every mapped page is in memory
      const n = Math.ceil(a[1] / PAGE);
      for (let i = 0; i < n; i++) if (lx.phys(a[0] + i * PAGE) < 0 && !lx.lazy.some(([s, e]) => a[0] + i * PAGE >= s && a[0] + i * PAGE < e)) return -12;   // ENOMEM
      wr(a[2], new Uint8Array(n).fill(1)); return 0;
    },
    263: (a) => call(301, a[0], a[1], a[2]),                                    // unlinkat
    264: (a) => call(302, a[0], a[1], a[2], a[3]),                             // renameat
    267: (a) => call(305, a[0], a[1], a[2], a[3]),                             // readlinkat
    269: (a) => call(307, a[0], a[1], a[2]), 439: (a) => call(307, a[0], a[1], a[2]),   // faccessat, faccessat2
    273: () => 0,                                                               // set_robust_list
    292: (a) => call(330, a[0], a[1], a[2]), 293: (a) => call(331, a[0], a[1]),   // dup3, pipe2
    302: (a) => {                                                               // prlimit64: struct rlimit64, the same
      const r = call(340, a[0], a[1], a[2], a[3]);
      if (r === 0 && a[1] === 9 && a[3]) wr(a[3], le(4, [0xa0000000, 0]));   // RLIMIT_AS, about what there is: .NET reserves a fifth of it for code, half for its heap
      return r;
    },
    318: (a) => call(355, a[0], a[1], a[2]),                                    // getrandom
    334: () => -ENOSYS,                                                         // rseq: glibc goes on without it
    // epoll and eventfd (Go's netpoller, its timers' sleeps): struct epoll_event is packed on x86-64, 12 bytes as on i386.
    213: (a) => call(254, a[0]), 291: (a) => call(329, a[0]),                 // epoll_create, epoll_create1
    233: (a) => call(255, a[0], a[1], a[2], a[3]),                             // epoll_ctl
    232: (a) => call(256, a[0], a[1], a[2], a[3]),                             // epoll_wait
    281: (a) => call(319, a[0], a[1], a[2], a[3]),                             // epoll_pwait (its signal mask left, as i386's)
    284: (a) => call(323, a[0]), 290: (a) => call(328, a[0], a[1]),            // eventfd, eventfd2
    // Sockets: linux.js's (AF_UNIX, and AF_INET streams on the loopback), the i386 socket calls one by one.
    41: (a) => call(359, a[0], a[1], a[2]), 53: (a) => call(360, a[0], a[1], a[2], a[3]),   // socket, socketpair
    49: (a) => call(361, a[0], a[1], a[2]), 42: (a) => call(362, a[0], a[1], a[2]),        // bind, connect
    50: (a) => call(363, a[0], a[1]), 43: (a) => call(364, a[0], a[1], a[2], 0),           // listen, accept
    288: (a) => call(364, a[0], a[1], a[2], a[3]),                                          // accept4
    51: (a) => call(367, a[0], a[1], a[2]), 52: (a) => call(368, a[0], a[1], a[2]),        // getsockname, getpeername
    54: () => 0, 55: (a) => call(365, a[0], a[1], a[2], a[3], a[4]),                       // setsockopt, getsockopt
    44: (a) => call(369, a[0], a[1], a[2], a[3], a[4], a[5]),                              // sendto
    45: (a) => call(371, a[0], a[1], a[2], a[3], a[4], a[5]),                              // recvfrom
    48: (a) => call(373, a[0], a[1]),                                                       // shutdown
    46: (a) => msg(a[1], false) || call(370, a[0], SCRATCH + 0x200, a[2]),                 // sendmsg
    47: (a) => {                                                                // recvmsg: no ancillary data
      const r = msg(a[1], true) || call(372, a[0], SCRATCH + 0x200, a[2]);
      if (typeof r === 'number' && r >= 0) { wr(a[1] + 8, le(4, [rd32(SCRATCH + 0x204)])); wr(a[1] + 40, le(4, [0, 0])); wr(a[1] + 48, le(4, [rd32(SCRATCH + 0x218)])); }
      return r;
    },
    307: (a) => {                                                               // sendmmsg: struct mmsghdr is 64 bytes
      let n = 0;
      for (; n < a[2]; n++) { const m = a[1] + 64 * n, r = msg(m, false) || call(370, a[0], SCRATCH + 0x200, a[3]); if (typeof r !== 'number' || r < 0) return n || r; wr(m + 56, le(4, [r])); }
      return n;
    },
    // Process groups and sessions (a shell's job control; Go's os/exec with Setsid, its telemetry child), identities
    // (the 32-bit uid calls of i386: the same ints), owners and modes.
    109: (a) => call(57, a[0], a[1]), 111: () => call(65), 112: () => call(66),  // setpgid, getpgrp, setsid
    121: (a) => call(132, a[0]), 124: (a) => call(147, a[0]),                  // getpgid, getsid
    105: (a) => call(213, a[0]), 106: (a) => call(214, a[0]),                  // setuid, setgid
    113: (a) => call(203, a[0], a[1]), 114: (a) => call(204, a[0], a[1]),     // setreuid, setregid
    115: (a) => call(205, a[0], a[1]), 116: (a) => call(206, a[0], a[1]),     // getgroups, setgroups
    117: (a) => call(208, a[0], a[1], a[2]), 118: (a) => call(209, a[0], a[1], a[2]),   // setresuid, getresuid
    119: (a) => call(210, a[0], a[1], a[2]), 120: (a) => call(211, a[0], a[1], a[2]),   // setresgid, getresgid
    91: (a) => call(94, a[0], a[1]), 268: (a) => call(306, a[0], a[1], a[2]),  // fchmod, fchmodat
    92: (a) => call(212, a[0], a[1], a[2]), 93: (a) => call(207, a[0], a[1], a[2]), 94: (a) => call(198, a[0], a[1], a[2]),   // chown, fchown, lchown
    260: () => 0,                                                               // fchownat: owners are not kept (linux.js's chown, i386's too)
    280: (a) => call(412, a[0], a[1], a[2], a[3]),                             // utimensat: timespec64, utimensat_time64's
    98: (a) => { if (a[1]) wr(a[1], new Uint8Array(144)); return 0; },         // getrusage: nothing counted, as wait4's
    // poll's and select's timeouts: x86-64's timespec and timeval are two longs, i386's two ints.
    271: (a) => call(309, a[0], a[1], ts32(a[2], 1e9)),                        // ppoll (its signal mask left)
    23: (a) => call(142, a[0], a[1], a[2], a[3], ts32(a[4], 1e6)),            // select
    270: (a) => call(308, a[0], a[1], a[2], a[3], ts32(a[4], 1e9)),           // pselect6
    // membarrier: one thread runs at a time here, so every barrier holds already. QUERY answers GLOBAL,
    // PRIVATE_EXPEDITED and its REGISTER (musl's ld.so registers at start-up, dlopen issues one).
    324: (a) => (a[0] === 0 ? 1 | 8 | 16 : a[0] === 1 || a[0] === 8 || a[0] === 16 ? 0 : -EINVAL),
  };
  // The table and the marker for "RAX is set already", for a layer that adds calls of its own (src/macos: the HLE
  // libSystem's functions trap here by numbers no Linux call has, and come back through the same waits and signals).
  k.X = X; k.KEEP = KEEP; k.syscall = (c) => syscall(c);

  /** SYSCALL: RAX the number, RDI RSI RDX R10 R8 R9 the arguments; RCX and R11 were set by the CPU. */
  const syscall = (c) => {
    const n = c.get64(0), regs = [7, 6, 2, 10, 8, 9];
    const a = regs.map((r) => c.rl[r] >>> 0), s64 = (i) => c.get64(regs[i]);
    // From HLE_TRAP: no system call, a function of a library made in JavaScript (src/hle/index.js installHLE64)
    // trapping with its id; answered as a call is, its waits and signals the same. Not traced: a library call.
    const hle = n >= HLE_TRAP && n < HLE_TRAP + 0x1000000 && !X[n] && lx.hle64;
    const name = hle ? 'hle' : SYSCALL_NAMES[n] || `sys_${n}`, sw = lx.switches;
    if (k.trace && !hle && n !== VFORK_WAIT && k.waiting.get(lx.pid) !== c.rip - 2) k.trace.push(name);   // a call that waits is traced once, not at each try
    tick(c);                                                                    // the guest's clock (lx.now, lx.mono)
    const f = hle ? () => lx.hle64(n - HLE_TRAP) : X[n];
    let r;
    if (!f) { k.unimplemented.set(n, (k.unimplemented.get(n) || 0) + 1); r = -ENOSYS; } else r = f(a, s64);
    mem.flush();
    if (lx.done) { k.cpu.rip = STOP; if (c !== k.cpu) c.rip = STOP; return; }   // the run loop stops there
    if (lx.switches !== sw) { k.blockRun = 0; return; }                         // it ended this process: the next one's registers are in
    if (r === lx.BLOCK) {                                                       // SYSCALL again on its next turn; another runs meanwhile
      c.rip -= 2;                                                               // RAX still holds the number
      k.waiting.set(lx.pid, c.rip);
      // A signal ends the wait: EINTR, or the call again after the handler (SA_RESTART) -- as linux.js's lx.syscall.
      if (lx.sigPend.size && takeSignals(c, n)) { k.blockRun = 0; k.waiting.delete(lx.pid); if (lx.done) { k.cpu.rip = STOP; c.rip = STOP; } return; }
      if (lx.procs.length && ++k.blockRun <= lx.procs.length) { lx.yieldTo(); return; }
      k.blockRun = 0;                                                           // every process waits
      const net = k.pausable && lx.netWait((d) => { k.skew += d; machine.cpu.cycles += d; });
      if (net) { k.paused = c.rip; c.rip = STOP; machine.pending = net; return; }   // the host's network: awaited, as linux.js's
      const w = lx.firstWake();
      if (w === Infinity || lx.realTime) {
        // Input, or the wall clock: the machine's loop gives the time back and runs again later (the page's, run.mjs's),
        // as linux.js's lx.syscall does for i386 (machine.blocked). The run stops at the SYSCALL, retried then.
        if (!k.pausable) throw new Error(`linux64: ${name} would wait, and nobody else can run`);
        k.paused = c.rip; c.rip = STOP; machine.blocked = true;
        return;
      }
      const cps = machine.cyclesPerSecond || 1e8;
      let at = Math.ceil(w * cps);                                              // a deadline: the guest's clock goes to it,
      if (at / cps < w) at++;                                                   // where lx.mono() sees it passed (1.4 * 1e8 is not exact)
      if (machine.cpu.cycles < at) { k.skew += at - machine.cpu.cycles; machine.cpu.cycles = at; }
      if (lx.mono() < w) throw new Error(`linux64: the clock moved to ${lx.mono()}, short of the deadline ${w}`);   // else they would all wait for ever
      return;
    }
    k.blockRun = 0; lx.wake = null; k.waiting.delete(lx.pid);                  // a wait's deadline is its own
    if (c !== k.cpu) c.rip = STOP;                                              // execve: a new CPU64 runs from here
    if (r !== KEEP) k.cpu.set64(0, r ?? 0);
    if (lx.sigPend.size && takeSignals(k.cpu) && lx.done) { k.cpu.rip = STOP; c.rip = STOP; return; }   // a signal's default: the end
    // A sleep of 0 or sched_yield gives way once its result is in (the quantum is k.run's business).
    if (lx.yieldAfter) { lx.yieldAfter = false; if (lx.procs.length && !lx.done) lx.yieldTo(); }
    if (lx.forkedBy !== null) lx.runParent();
  };

  /** An ELF64 x86-64 file's header and program headers. */
  const parseElf = (elf) => {
    const d = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
    if (elf.length < 64 || d.getUint32(0, false) !== 0x7f454c46) throw new Error('linux64: not an ELF file');
    // What the kernel checks (fs/binfmt_elf.c: the magic, e_type, elf_check_arch's EM_X86_64, program headers
    // of 56 bytes) -- not e_ident's class or byte order: 4k intros lay their header over them (TECHNOMANCER's
    // class is 1, its byte order C0h).
    if (d.getUint16(18, true) !== 62) throw new Error('linux64: not an x86-64 program');
    if (d.getUint16(54, true) !== 56) throw new Error('linux64: not ELF64 (program headers of 56 bytes)');
    const type = d.getUint16(16, true);
    if (type !== 2 && type !== 3) throw new Error('linux64: neither an executable nor a PIE');
    const u64 = (o) => d.getUint32(o, true) + d.getUint32(o + 4, true) * TWO32;
    const h = { type, entry: u64(24), phoff: u64(32), phentsize: d.getUint16(54, true), phnum: d.getUint16(56, true), ph: [] };
    for (let i = 0; i < h.phnum; i++) {
      const o = h.phoff + i * h.phentsize;
      h.ph.push({ type: d.getUint32(o, true), flags: d.getUint32(o + 4, true), off: u64(o + 8), va: u64(o + 16), filesz: u64(o + 32), memsz: u64(o + 40) });
    }
    return h;
  };
  /** The page-aligned span of an image's PT_LOAD segments: [lowest, end). */
  const spanOf = (h) => {
    const loads = h.ph.filter((p) => p.type === 1);
    return [Math.floor(Math.min(...loads.map((p) => p.va)) / PAGE) * PAGE, Math.ceil(Math.max(...loads.map((p) => p.va + p.memsz)) / PAGE) * PAGE];
  };
  /**
   * Map an image's PT_LOAD segments at `bias`, as fs/binfmt_elf.c maps them: the file by whole pages from
   * p_offset - pageoff(p_vaddr); past p_filesz the rest of the page is cleared; the bss beyond it is fresh
   * zero pages. Returns { phdr (where its program headers are mapped), top (its end) }.
   */
  const mapImage = (elf, h, bias) => {
    let top = 0, phdr = 0;
    for (const p of h.ph) {
      if (p.type === 6) phdr = p.va + bias;                                     // PT_PHDR
      if (p.type !== 1) continue;                                               // PT_LOAD
      const va = p.va + bias, w = (p.flags & 2) !== 0, end = va + p.memsz;
      if ((va < SCRATCH + SCRATCH_SIZE && end > SCRATCH) || end > STACK_TOP - STACK_MAX) throw new Error(`linux64: a segment at 0x${va.toString(16)} over the scratch page or the stack`);
      const po = va & 0xfff, fileEnd = va + p.filesz;
      lx.mapRange(va - po, end, w);
      const pageEnd = Math.min(Math.ceil(end / PAGE) * PAGE, Math.ceil(fileEnd / PAGE) * PAGE);
      // A page at a time: Node's 113 MB, a byte and a walk of the page map each, were two seconds of its start.
      for (let x = va - po, o = p.off - po; x < pageEnd; x += PAGE, o += PAGE) {
        const at = lx.phys(x), from = Math.max(o, 0), to = Math.min(o + Math.min(PAGE, fileEnd - x), elf.length);
        u8.fill(0, at, at + PAGE);
        if (to > from) u8.set(elf.subarray(from, to), at + from - o);
      }
      if (!phdr && p.off <= h.phoff && h.phoff < p.off + p.filesz) phdr = va + (h.phoff - p.off);
      top = Math.max(top, end);
    }
    return { phdr, top };
  };

  /**
   * Map an ELF64 x86-64 program and build its initial stack (System V ABI, 3.4.1). A dynamic one (PT_INTERP)
   * gets its interpreter too, read from the file system and mapped where mmap starts (lx.mmapNext, which
   * then goes past it), as a kernel maps ld.so: the CPU starts at the interpreter's entry, AT_BASE says where
   * the interpreter is and AT_ENTRY where the program starts; the interpreter maps the rest itself.
   */
  k.load = (elf, argv = ['a.out'], envp = []) => {
    const h = parseElf(elf), interp = h.ph.find((p) => p.type === 3);
    const bias = h.type === 3 ? PIE_BASE : 0;
    let ib = null, ih = null, iname = '';
    if (interp) {                                                               // read before the old image goes
      iname = new TextDecoder().decode(elf.subarray(interp.off, interp.off + interp.filesz)).replace(/\0[^]*$/, '');
      ib = lx.readFile(iname);
      if (!ib) throw new Error(`linux64: the program's interpreter ${iname} is not in the file system`);
      ih = parseElf(ib);
      if (ih.type !== 3) throw new Error(`linux64: the interpreter ${iname} is not position-independent`);
    }
    lx.prepareSpace();
    // /proc/self/exe, as linux.js's load says it (execve then names the file it opened): Go finds GOROOT by it.
    const a0 = argv[0] || 'a.out';
    lx.exe = lx.resolve(a0) || a0;
    const { phdr, top } = mapImage(elf, h, bias);
    let start = h.entry + bias, base = 0;
    if (ih) {
      const [lo, hi] = spanOf(ih);
      base = lx.mmapNext - lo; lx.mmapNext += hi - lo;
      mapImage(ib, ih, base);
      start = ih.entry + base;
    }
    lx.mapRange(SCRATCH, SCRATCH + SCRATCH_SIZE, true);
    lx.brkStart = lx.brk = Math.ceil(top / PAGE) * PAGE;                        // x86-64: start_brk = ELF_PAGEALIGN(elf_brk)

    lx.mapRange(STACK_TOP - STACK_SIZE, STACK_TOP, true);
    let sp = STACK_TOP;
    const put = (at, b) => { for (let i = 0; i < b.length; i++) u8[lx.phys(at + i)] = b[i]; };
    const pushStrs = (list) => {
      const bufs = list.map((x) => new TextEncoder().encode(x + '\0'));
      sp -= bufs.reduce((n, b) => n + b.length, 0);
      const out = []; let at = sp;
      for (const b of bufs) { out.push(at); put(at, b); at += b.length; }
      return out;
    };
    const [execfn] = pushStrs([argv[0] || '']);
    const envAddrs = pushStrs(envp), argAddrs = pushStrs(argv);
    const [platform] = pushStrs(['x86_64']);
    sp -= 16; const random = sp;
    put(random, Uint8Array.from({ length: 16 }, (_, i) => (i * 73 + 41) & 0xff));   // AT_RANDOM: fixed, so runs repeat
    // AT_HWCAP is CPUID.1:EDX (cpu.js's CPUID1_EDX): what cpu64 implements.
    // AT_HWCAP2 0; AT_SECURE 0; no AT_SYSINFO_EHDR (no vDSO: glibc and musl make the system calls);
    // AT_MINSIGSTKSZ 2048, MINSIGSTKSZ of the x86 uapi headers (the frame this kernel builds takes 440 bytes).
    const auxv = [[3, phdr], [4, h.phentsize], [5, h.phnum], [6, PAGE], [7, base], [8, 0], [9, h.entry + bias], [11, 0], [12, 0],
      [13, 0], [14, 0], [16, CPUID1_EDX], [17, 100], [23, 0], [25, random], [26, 0], [31, execfn], [15, platform], [51, 2048], [0, 0]];
    const words = [argv.length, ...argAddrs, 0, ...envAddrs, 0, ...auxv.flat()];
    sp -= words.length * 8; sp -= sp & 15;                                      // RSP 16-aligned at argc
    put(sp, le(8, words));

    const c = newCpu();
    if (k.cpu) c.instret = k.cpu.instret;                                      // execve: the machine's count goes on
    k.setCpu(c);
    c.set64(4, sp);
    c.rip = start;
    mem.flush();
    lx.done = false; lx.status = 0; lx.signal = 0;
  };

  /** The clock's preemption, as linux.js's for i386: a process that computes without system calls gives
   *  way once its quantum is spent, between two instructions (here, two blocks). run calls it between
   *  slices; the lockstep harness after each block, on both machines. */
  k.preempt = () => {
    if (lx.done || k.cpu.rip === STOP) return;
    if (lx.procs.length || lx.alarmAt !== null || lx.ptimers.size) {             // its alarm and timers too; k.deliver takes the signals
      const sw = lx.switches;
      tick(k.cpu); machine.preempt();
      if (lx.switches !== sw) k.blockRun = 0;                                   // it was computing, not waiting: not everyone waits
    }
    k.deliver();
  };
  /**
   * A signal another thread sent this one (Go's sysmon preempts a goroutine with tgkill SIGURG) while it computed:
   * taken between two slices, as a kernel takes it on the way back to user mode, unless the thread waits in a
   * system call (its SYSCALL rewound), where the retried call takes it, with EINTR or a restart.
   */
  k.deliver = () => {
    const c = k.cpu;
    if (!lx.sigPend.size || lx.done || c.rip === STOP || k.waiting.get(lx.pid) === c.rip) return;
    if (takeSignals(c) && lx.done) c.rip = STOP;
  };

  /** Run until the program exits or `max` instructions retire. A fault ends it with its signal. */
  k.run = (max = 1e10) => {
    const end = k.cpu.instret + max;
    while (!lx.done && k.active && k.cpu.instret < end) {
      const c = k.cpu;                                                          // another process's after a switch or an execve
      try {
        k.deliver();
        c.run(STOP, Math.min(QUANTUM_CHECK, end - c.instret));
        if (k.paused !== null) { k.cpu.rip = k.paused; k.paused = null; tick(k.cpu); return 'wait'; }   // every process waits
        k.preempt();
      } catch (e) { if (!k.faulted(e, c)) throw e; }
      // A switch or an execve inside the run took the count as it was then: what c retired after it, up to
      // the run's end, is the machine's too (else the clock fell behind at each process's last run).
      if (k.cpu !== c && k.cpu.instret < c.instret) k.cpu.instret = c.instret;
    }
    if (k.cpu.rip !== STOP) tick(k.cpu);                                      // the machine's count, for whoever runs it
    return lx.done ? 'exit' : 'limit';
  };
  /**
   * A fault (#PF, #UD, #DE...) ends its process with the signal, as the kernel's default: a child's end
   * goes to its parent as a status, the others run on; the first process's ends the run (`k.fault` says
   * where). False for an error that is no fault.
   */
  k.faulted = (e, c) => {
    const sig = e instanceof PageFault ? 11 : e instanceof CpuFault ? (e.vector === 0 ? 8 : e.vector === 6 ? 4 : 11) : 0;
    if (!sig) return false;
    // A handler that does not block the signal runs, with RIP at the faulting instruction and si_code the
    // kernel's: SEGV_MAPERR or SEGV_ACCERR with si_addr, FPE_INTDIV, ILL_ILLOPN, SI_KERNEL for #GP. Go turns
    // a nil dereference and a division by zero into panics so. Blocked or default, the signal ends the process.
    const h = lx.sigHandlers[sig] || 0;
    if (h > 1 && !blocked(sig) && c === k.cpu) {
      const addr = e instanceof PageFault ? e.addr ?? 0 : sig === 8 || sig === 4 ? c.rip : 0;   // si_addr: the data's, or the instruction's
      const code = e instanceof PageFault ? (addr >= 0 && addr < TWO32 && (lx.phys(addr) >= 0 || lx.reservedAt(addr)) ? 2 : 1) : sig === 8 ? 1 : sig === 4 ? 2 : 0x80;
      sigFrame(c, sig, h, [code, addr]);
      return true;
    }
    const at = { sig, rip: c.rip, what: e.message };
    lx.exit(0, sig);
    if (lx.done) k.fault = at;
    return true;
  };
  k.active = true;
  return k;
}

/**
 * MIRAGE-LINUX `lx` on `machine` runs x86-64 programs too: the first ELF64 file lx.load is given (the entry, or an
 * execve's) installs installLinux64, and from then the machine's slices (machine.runSlice: the page's loop,
 * tools/linux/run.mjs's) run cpu64 while an x86-64 process holds the CPU, a slice's blocks taken as about 50
 * instructions each. When every process waits for input or the wall clock, the slice ends with machine.blocked,
 * as for i386. `opts`: installLinux64's (engine 'rec' for speed).
 */
export function enableLinux64(lx, machine, opts = {}) {
  const load = lx.load;
  lx.load = (elf, argv, envp) => {
    if (!(elf.length > 18 && elf[0] === 0x7f && elf[1] === 0x45 && elf[18] === 62 && elf[19] === 0)) return load(elf, argv, envp);
    lx.load = load;                                                             // installLinux64 wraps the i386 loader itself
    const k = installLinux64(lx, machine, opts);
    k.pausable = true;
    const slice32 = machine.runSlice.bind(machine);
    machine.runSlice = (maxBlocks = 100000) => {
      if (!k.active || !k.cpu) return slice32(maxBlocks);
      machine.blocked = false;
      return k.run(maxBlocks * 50);
    };
    return lx.load(elf, argv, envp);
  };
}
