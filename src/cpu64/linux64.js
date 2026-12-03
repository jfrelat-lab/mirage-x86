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
const EFAULT = 14, ENOSYS = 38, EINVAL = 22;

/** cpu64's memory interface on lx's pages: virtual address -> mem.u8 offset, through a TLB. */
export class LxMemory {
  constructor(lx, u8) {
    this.lx = lx; this.u8 = u8;
    this.tlb = new Int32Array(1 << 20);      // frame + 1 per virtual page; 0 = ask lx
    this.tlbW = new Uint8Array(1 << 20);
    this.filled = [];
  }
  flush() { for (const v of this.filled) { this.tlb[v] = 0; this.tlbW[v] = 0; } this.filled.length = 0; }
  miss(v, w, a) {
    const lx = this.lx, va = v * PAGE;
    let p = lx.phys(va) >= 0 ? lx.pages.get(v) : null;
    if (!p && va < STACK_TOP && va >= STACK_TOP - STACK_MAX) { lx.mapRange(va, va + PAGE, true); p = lx.pages.get(v); }
    if (!p || p.none || (w && !p.write)) throw new PageFault(a, w);
    if (!this.tlb[v]) this.filled.push(v);
    this.tlb[v] = p.frame + 1; this.tlbW[v] = p.write ? 1 : 0;
    return p.frame + 1;
  }
  p(a, w) {
    if (!(a >= 0 && a < TWO32)) throw new PageFault(a, w);
    const v = a >>> 12;
    let f = this.tlb[v];
    if (f === 0 || (w && !this.tlbW[v])) f = this.miss(v, w, a);
    return f - 1 + (a & 0xfff);
  }
  r8(a) { return this.u8[this.p(a, false)]; }
  r16(a) {
    if ((a & 0xfff) > 0xffe) return this.r8(a) | (this.r8(a + 1) << 8);
    const o = this.p(a, false), u = this.u8; return u[o] | (u[o + 1] << 8);
  }
  r32(a) {
    if ((a & 0xfff) > 0xffc) return this.r16(a) | (this.r16(a + 2) << 16);
    const o = this.p(a, false), u = this.u8; return u[o] | (u[o + 1] << 8) | (u[o + 2] << 16) | (u[o + 3] << 24);
  }
  w8(a, v) { this.u8[this.p(a, true)] = v; }
  w16(a, v) {
    if ((a & 0xfff) > 0xffe) { this.w8(a, v); this.w8(a + 1, v >> 8); return; }
    const o = this.p(a, true), u = this.u8; u[o] = v; u[o + 1] = v >> 8;
  }
  w32(a, v) {
    if ((a & 0xfff) > 0xffc) { this.w16(a, v); this.w16(a + 2, v >> 16); return; }
    const o = this.p(a, true), u = this.u8; u[o] = v; u[o + 1] = v >> 8; u[o + 2] = v >> 16; u[o + 3] = v >> 24;
  }
}

/** The x86-64 system call names, for the trace (the ones a static musl program meets, and their kin). */
export const SYSCALL_NAMES = {
  0: 'read', 1: 'write', 2: 'open', 3: 'close', 4: 'stat', 5: 'fstat', 6: 'lstat', 7: 'poll', 8: 'lseek', 9: 'mmap',
  10: 'mprotect', 11: 'munmap', 12: 'brk', 13: 'rt_sigaction', 14: 'rt_sigprocmask', 16: 'ioctl', 17: 'pread64',
  18: 'pwrite64', 19: 'readv', 20: 'writev', 21: 'access', 22: 'pipe', 24: 'sched_yield', 25: 'mremap', 28: 'madvise',
  32: 'dup', 33: 'dup2', 35: 'nanosleep', 39: 'getpid', 40: 'sendfile', 60: 'exit', 62: 'kill', 63: 'uname', 72: 'fcntl', 74: 'fsync',
  75: 'fdatasync', 76: 'truncate', 77: 'ftruncate', 79: 'getcwd', 80: 'chdir', 82: 'rename', 83: 'mkdir', 84: 'rmdir',
  85: 'creat', 86: 'link', 87: 'unlink', 88: 'symlink', 89: 'readlink', 90: 'chmod', 95: 'umask', 96: 'gettimeofday',
  97: 'getrlimit', 102: 'getuid', 104: 'getgid', 107: 'geteuid', 108: 'getegid', 110: 'getppid', 131: 'sigaltstack',
  158: 'arch_prctl', 186: 'gettid', 201: 'time', 202: 'futex', 217: 'getdents64', 218: 'set_tid_address',
  228: 'clock_gettime', 230: 'clock_nanosleep', 231: 'exit_group', 257: 'openat', 258: 'mkdirat', 262: 'newfstatat',
  263: 'unlinkat', 264: 'renameat', 267: 'readlinkat', 269: 'faccessat', 273: 'set_robust_list', 292: 'dup3',
  293: 'pipe2', 302: 'prlimit64', 318: 'getrandom', 332: 'statx', 334: 'rseq', 439: 'faccessat2',
};

/**
 * A static x86-64 program on MIRAGE-LINUX `lx` (installLinux's) over `machine`'s RAM.
 * Returns { load(elf, argv, envp), run(max) -> 'exit' | 'limit', cpu, trace }.
 */
/** `opts.x87`: the CPU's x87 model, 'double' (the default) or 'exact'; `opts.engine`: 'interp' or 'rec' (CPU64's options). */
export function installLinux64(lx, machine, opts = {}) {
  const SYS = lx.SYS, u8 = machine.mem.u8;
  const mem = new LxMemory(lx, u8);
  const k = { cpu: null, mem, trace: null, unimplemented: new Map() };

  const dv = () => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const rd32 = (a) => { const p = lx.phys(a); if (p < 0) throw EFAULT; return dv().getUint32(p, true); };
  const rd64 = (a) => rd32(a) + rd32(a + 4) * TWO32;
  const wr = (a, bytes) => lx.wrBytes(a, bytes);
  const le = (n, words) => { const b = new Uint8Array(n * words.length), d = new DataView(b.buffer); words.forEach((w, i) => { if (n === 8) { d.setUint32(i * 8, w % TWO32 >>> 0, true); d.setInt32(i * 8 + 4, Math.floor(w / TWO32), true); } else d.setUint32(i * 4, w >>> 0, true); }); return b; };
  const scratchWords = (n) => { const b = lx.rdBytes(SCRATCH, n * 4), d = new DataView(b.buffer); return Array.from({ length: n }, (_, i) => d.getUint32(i * 4, true)); };

  /** An i386 call by number, errors (thrown errno numbers) as -errno. */
  const call = (n, ...a) => {
    const f = SYS[n]; if (!f) return -ENOSYS;
    try { const r = f(...a.map((x) => x >>> 0)); return r === undefined ? 0 : r; } catch (e) { if (typeof e === 'number') return -e; throw e; }
  };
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
  /** An x86-64 iovec array (16-byte entries) as an i386 one (8-byte) at SCRATCH. */
  const iovIn = (iov, cnt) => {
    if (cnt > 1024) return -EINVAL;
    const words = []; for (let i = 0; i < cnt; i++) { words.push(rd32(iov + 16 * i)); words.push(rd32(iov + 16 * i + 8)); }
    wr(SCRATCH, le(4, words)); return 0;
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
      return call(192, a[0], a[1], a[2], a[3], a[4], off / PAGE);
    },
    10: (a) => call(125, a[0], a[1], a[2]),                                     // mprotect
    11: (a) => call(91, a[0], a[1]),                                            // munmap
    12: (a) => call(45, a[0]),                                                  // brk
    13: (a) => {                                                                // rt_sigaction: { handler, flags, restorer, mask } of 8 bytes each
      const [sig, act, oact] = a;
      if (act) wr(SCRATCH + 32, le(4, [rd32(act), rd32(act + 8), rd32(act + 16), rd32(act + 24), rd32(act + 28)]));
      const r = call(174, sig, act ? SCRATCH + 32 : 0, oact ? SCRATCH + 64 : 0);
      if (r < 0 || !oact) return r;
      const [h, fl, rest, m0, m1] = new Uint32Array(lx.rdBytes(SCRATCH + 64, 20).buffer.slice(0));
      wr(oact, le(4, [h, 0, fl, 0, rest, 0, m0, m1])); return 0;
    },
    14: (a) => call(175, a[0], a[1], a[2]),                                     // rt_sigprocmask: the same 8-byte set
    16: (a) => call(54, a[0], a[1], a[2]),                                      // ioctl (TIOCGWINSZ, TCGETS: same structs)
    17: (a, s64) => { const o = s64(3); return call(180, a[0], a[1], a[2], o % TWO32 >>> 0, Math.floor(o / TWO32)); },   // pread64
    18: (a, s64) => { const o = s64(3); return call(181, a[0], a[1], a[2], o % TWO32 >>> 0, Math.floor(o / TWO32)); },   // pwrite64
    19: (a) => iovIn(a[1], a[2]) || call(145, a[0], SCRATCH, a[2]),            // readv
    20: (a) => iovIn(a[1], a[2]) || call(146, a[0], SCRATCH, a[2]),            // writev
    21: (a) => call(33, a[0], a[1]),                                            // access
    22: (a) => call(42, a[0]),                                                  // pipe: int[2], the same
    24: () => 0,                                                                // sched_yield
    28: () => 0,                                                                // madvise
    32: (a) => call(41, a[0]), 33: (a) => call(63, a[0], a[1]),                // dup, dup2
    40: (a) => {                                                                // sendfile: read then write, through the scratch page
      const [out, inp, offp, cnt] = a, buf = SCRATCH + 0x1000, n = Math.min(cnt, SCRATCH_SIZE - 0x1000);
      const off = offp ? rd64(offp) : 0;
      const r = offp ? call(180, inp, buf, n, off % TWO32 >>> 0, Math.floor(off / TWO32)) : call(3, inp, buf, n);
      if (r <= 0) return r;
      const w = call(4, out, buf, r);
      if (offp && w > 0) wr(offp, le(8, [off + w]));
      return w;
    },
    35: (a) => call(407, 1, 0, a[0], a[1]),                                     // nanosleep: a timespec64 already
    39: () => call(20), 110: () => call(64), 186: () => call(224),             // getpid, getppid, gettid
    60: (a) => call(1, a[0]),                                                   // exit
    62: (a) => call(37, a[0], a[1]),                                            // kill
    63: (a) => {                                                                // uname: the same six 65-byte fields; this machine is x86_64
      const r = call(122, a[0]); if (r < 0) return r;
      const m = new TextEncoder().encode('x86_64\0'); wr(a[0] + 4 * 65, m); return 0;
    },
    72: (a) => call(221, a[0], a[1], a[2]),                                     // fcntl
    74: (a) => call(118, a[0]), 75: (a) => call(148, a[0]),                    // fsync, fdatasync
    77: (a) => call(93, a[0], a[1]),                                            // ftruncate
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
    131: () => 0,                                                               // sigaltstack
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
    202: (a) => call(240, a[0], a[1], a[2], 0, a[4], a[5]),                     // futex (no timeout: one thread)
    217: (a) => call(220, a[0], a[1], a[2]),                                    // getdents64: struct linux_dirent64, the same
    218: (a) => call(258, a[0]),                                                // set_tid_address
    228: (a) => call(403, a[0], a[1]),                                          // clock_gettime: timespec64
    230: (a) => call(407, a[0], a[1], a[2], a[3]),                              // clock_nanosleep
    231: (a) => call(252, a[0]),                                                // exit_group
    257: (a) => call(295, a[0], a[1], a[2], a[3]),                             // openat
    258: (a) => call(296, a[0], a[1], a[2]),                                    // mkdirat
    262: (a) => statOut(call(300, a[0], a[1], SCRATCH, a[3]), a[2]),           // newfstatat
    263: (a) => call(301, a[0], a[1], a[2]),                                    // unlinkat
    264: (a) => call(302, a[0], a[1], a[2], a[3]),                             // renameat
    267: (a) => call(305, a[0], a[1], a[2], a[3]),                             // readlinkat
    269: (a) => call(307, a[0], a[1], a[2]), 439: (a) => call(307, a[0], a[1], a[2]),   // faccessat, faccessat2
    273: () => 0,                                                               // set_robust_list
    292: (a) => call(330, a[0], a[1], a[2]), 293: (a) => call(331, a[0], a[1]),   // dup3, pipe2
    302: (a) => call(340, a[0], a[1], a[2], a[3]),                             // prlimit64: struct rlimit64, the same
    318: (a) => call(355, a[0], a[1], a[2]),                                    // getrandom
  };

  /** SYSCALL: RAX the number, RDI RSI RDX R10 R8 R9 the arguments; RCX and R11 were set by the CPU. */
  const syscall = (c) => {
    const n = c.get64(0), regs = [7, 6, 2, 10, 8, 9];
    const a = regs.map((r) => c.rl[r] >>> 0), s64 = (i) => c.get64(regs[i]);
    const name = SYSCALL_NAMES[n] || `sys_${n}`;
    if (k.trace) k.trace.push(name);
    machine.cpu.cycles = c.instret;                                             // the guest's clock (lx.now, lx.mono)
    const f = X[n];
    let r;
    if (!f) { k.unimplemented.set(n, (k.unimplemented.get(n) || 0) + 1); r = -ENOSYS; } else r = f(a, s64);
    if (r === lx.BLOCK) throw new Error(`linux64: ${name} would wait; one process, nothing to wait for`);
    mem.flush();
    if (lx.done) c.rip = STOP;                                                  // the run loop stops there
    else c.set64(0, r);
  };

  /** Map an ELF64 x86-64 static program and build its initial stack (System V ABI, 3.4.1). */
  k.load = (elf, argv = ['a.out'], envp = []) => {
    const d = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
    if (elf.length < 64 || d.getUint32(0, false) !== 0x7f454c46) throw new Error('linux64: not an ELF file');
    if (elf[4] !== 2 || d.getUint16(18, true) !== 62) throw new Error('linux64: not an ELF64 x86-64 program');
    const type = d.getUint16(16, true);
    if (type !== 2 && type !== 3) throw new Error('linux64: neither an executable nor a PIE');
    const u64 = (o) => d.getUint32(o, true) + d.getUint32(o + 4, true) * TWO32;
    const entry0 = u64(24), phoff = u64(32), phentsize = d.getUint16(54, true), phnum = d.getUint16(56, true);
    const ph = [];
    for (let i = 0; i < phnum; i++) {
      const o = phoff + i * phentsize;
      ph.push({ type: d.getUint32(o, true), flags: d.getUint32(o + 4, true), off: u64(o + 8), va: u64(o + 16), filesz: u64(o + 32), memsz: u64(o + 40) });
    }
    if (ph.some((p) => p.type === 3)) throw new Error('linux64: a dynamic program (PT_INTERP); static ones only so far');
    const bias = type === 3 ? PIE_BASE : 0;
    lx.prepareSpace();
    let top = 0, phdr = 0;
    for (const p of ph) {
      if (p.type === 6) phdr = p.va + bias;                                     // PT_PHDR
      if (p.type !== 1) continue;                                               // PT_LOAD
      const va = p.va + bias, w = (p.flags & 2) !== 0;
      if (va + p.memsz > SCRATCH) throw new Error('linux64: a segment above 0x3ff00000');
      // As fs/binfmt_elf.c maps it: the file by whole pages from p_offset - pageoff(p_vaddr); past
      // p_filesz the rest of the page is cleared; the bss beyond it is fresh zero pages.
      const po = va & 0xfff, end = va + p.memsz, fileEnd = va + p.filesz;
      lx.mapRange(va - po, end, w);
      const pageEnd = Math.min(Math.ceil(end / PAGE) * PAGE, Math.ceil(fileEnd / PAGE) * PAGE);
      for (let x = va - po, o = p.off - po; x < pageEnd; x++, o++) u8[lx.phys(x)] = x < fileEnd && o < elf.length ? elf[o] : 0;
      if (!phdr && p.off <= phoff && phoff < p.off + p.filesz) phdr = va + (phoff - p.off);
      top = Math.max(top, end);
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
    const auxv = [[3, phdr], [4, phentsize], [5, phnum], [6, PAGE], [7, 0], [8, 0], [9, entry0 + bias], [11, 0], [12, 0],
      [13, 0], [14, 0], [16, CPUID1_EDX], [17, 100], [23, 0], [25, random], [26, 0], [31, execfn], [15, platform], [0, 0]];
    const words = [argv.length, ...argAddrs, 0, ...envAddrs, 0, ...auxv.flat()];
    sp -= words.length * 8; sp -= sp & 15;                                      // RSP 16-aligned at argc
    put(sp, le(8, words));

    const c = k.cpu = new CPU64(mem, { x87: opts.x87, engine: opts.engine });
    c.set64(4, sp);
    c.rip = entry0 + bias;
    c.onSyscall = syscall;
    mem.flush();
    lx.done = false; lx.status = 0; lx.signal = 0;
  };

  /** Run until the program exits or `max` instructions retire. A fault ends it with its signal. */
  k.run = (max = 1e10) => {
    const c = k.cpu, end = c.instret + max;
    while (!lx.done && c.instret < end) {
      try { c.run(STOP, Math.min(1e6, end - c.instret)); } catch (e) {
        const sig = e instanceof PageFault ? 11 : e instanceof CpuFault ? (e.vector === 0 ? 8 : e.vector === 6 ? 4 : 11) : 0;
        if (!sig) throw e;
        k.fault = { sig, rip: c.rip, what: e.message };
        lx.done = true; lx.signal = sig; lx.status = 128 + sig;
      }
    }
    return lx.done ? 'exit' : 'limit';
  };
  return k;
}
