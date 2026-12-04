// macos/ls-proc.js — errno, the process (exit, atexit, abort, the environment, ids), setjmp/longjmp, and the
// file system calls (open, read, write, stat, directories) over linux64's x86-64 Linux calls.
//
// Darwin's numbers are not Linux's: errno values above 34 (and 11), open's flags, AT_FDCWD, struct stat (the
// 64-bit-inode one, 144 bytes) and struct dirent are translated here; a call's -errno becomes -1 and errno.

const TWO32 = 4294967296;
// Linux errno -> Darwin errno, where they differ (<sys/errno.h> of each).
const ERRNO = { 11: 35, 35: 11, 36: 63, 37: 77, 38: 78, 39: 66, 40: 62, 42: 91, 43: 90, 61: 96, 71: 100, 75: 84, 84: 92, 88: 38, 89: 39, 90: 40,
  91: 41, 92: 42, 93: 43, 94: 44, 95: 45, 96: 46, 97: 47, 98: 48, 99: 49, 100: 50, 101: 51, 102: 52, 103: 53, 104: 54, 105: 55, 106: 56, 107: 57,
  108: 58, 109: 59, 110: 60, 111: 61, 112: 64, 113: 65, 114: 37, 115: 36, 116: 70, 122: 69, 125: 89 };
// Darwin open(2) flags -> Linux's.
const OFLAGS = [[0x8, 0x400], [0x4, 0x800], [0x200, 0x40], [0x400, 0x200], [0x800, 0x80], [0x20000, 0x100], [0x100000, 0x10000], [0x100, 0x20000], [0x1000000, 0x80000]];
const AT_FDCWD = -2;

export function addProc(x, L) {
  const lx = x.lx;
  // ---- errno: one int per thread, in libSystem's data ----
  const errnoAt = () => {
    const s = x.st(); s.errno ??= {};
    return (s.errno[lx.pid] ??= x.data(16));
  };
  x.errno = (e) => { x.w32(errnoAt(), e); return -1; };
  x.errnoLinux = (e) => x.errno(ERRNO[e] ?? e);
  x.errnoValue = () => x.i32(errnoAt());
  /** A Linux call's result as libSystem returns it: the value, or -1 with errno. BLOCK passes. */
  const sys = x.sysc = (n, ...a) => { const r = x.sys(n, ...a); return r === x.BLOCK || r >= 0 ? r : x.errnoLinux(-r); };

  x.writeAll = (fd, b) => {
    for (let i = 0; i < b.length;) {
      const n = Math.min(b.length - i, 0x10000);
      x.write(x.scratch, b.subarray(i, i + n));
      const r = x.sys(1, fd, x.scratch, n);
      if (r === x.BLOCK) continue;                                            // linux.js's pipes do not fill; a guard
      if (r < 0) return x.errnoLinux(-r);
      i += r;
    }
    return b.length;
  };
  x.writeFd = (fd, s) => x.writeAll(fd, x.bytesOf(s));
  x.isatty = (fd) => x.sys(16, fd, 0x5401, x.scratch) === 0;               // TCGETS
  x.blksize = (fd) => (x.sys(5, fd, x.scratch) === 0 ? x.r32(x.scratch + 56) : 0);
  x.progname = () => x.str(x.r64(x.prognameVar));

  // ---- the end: atexit's handlers (last first), stdio flushed, then _exit ----
  x.abort = () => x.sys(62, lx.tgid ?? lx.pid, 6);
  function* exit(status) {
    const s = x.st();
    while (s.atexit.length) {
      const h = s.atexit.pop();
      yield h.arg === null ? { fn: h.fn, args: [] } : { fn: h.fn, args: [h.arg] };
    }
    x.flushAll();
    return x.sys(231, status);
  }
  Object.assign(L, {
    exit: (A) => exit(A.i(0)),
    _exit: (A) => x.sys(231, A.i(0)), _Exit: (A) => x.sys(231, A.i(0)),
    atexit: (A) => { x.st().atexit.push({ fn: A.p(0), arg: null }); return 0; },
    __cxa_atexit: (A) => { x.st().atexit.push({ fn: A.p(0), arg: A.p(1) }); return 0; },
    abort: () => { x.flushAll(); return x.abort(); },             // Darwin's abort flushes stdio first
    __stack_chk_fail: () => { x.writeFd(2, 'stack smashing detected\n'); return x.abort(); },
    __assert_rtn: (A) => {
      x.flushAll();
      const fn = A.p(0) ? x.str(A.p(0)) : '', file = x.str(A.p(1)), line = A.i(2), e = x.str(A.p(3));
      x.writeFd(2, `Assertion failed: (${e}), function ${fn}, file ${file}, line ${line}.\n`);
      return x.abort();
    },
    __error: () => errnoAt(),
    getpid: () => x.sys(39), getppid: () => x.sys(110),
    getuid: () => x.sys(102), geteuid: () => x.sys(107), getgid: () => x.sys(104), getegid: () => x.sys(108),
    _NSGetArgc: () => x.argcVar, _NSGetArgv: () => x.argvVar, _NSGetEnviron: () => x.environVar, _NSGetProgname: () => x.prognameVar,
    getprogname: () => x.r64(x.prognameVar),
    setprogname: (A) => { const s = x.str(A.p(0)); x.w64(x.prognameVar, x.dup(s.replace(/^.*\//, ''))); return 0; },
    getpagesize: () => 4096,
    sysconf: (A) => ({ 29: 4096, 58: 1, 57: 1, 3: 100, 5: 256, 2: 4096 * 64 }[A.i(0)] ?? x.errno(22)),
  });

  // ---- the environment: the array environ points to, "name=value" strings ----
  const envList = () => { const out = []; for (let a = x.r64(x.environVar), p; a && (p = x.r64(a)); a += 8) out.push(p); return out; };
  const nameOf = (p) => { const s = x.str(p), i = s.indexOf('='); return i < 0 ? s : s.slice(0, i); };
  const setList = (ptrs) => {
    const a = x.malloc(8 * (ptrs.length + 1));
    ptrs.forEach((p, i) => x.w64(a + 8 * i, p)); x.w64(a + 8 * ptrs.length, 0);
    x.w64(x.environVar, a);
  };
  const find = (name) => envList().findIndex((p) => nameOf(p) === name);
  const badName = (n) => !n || n.includes('=');
  Object.assign(L, {
    getenv: (A) => { const n = x.str(A.p(0)), l = envList(), i = l.findIndex((p) => nameOf(p) === n); return i < 0 ? 0 : l[i] + n.length + 1; },
    setenv: (A) => {
      const n = x.str(A.p(0)), v = x.str(A.p(1)), over = A.i(2);
      if (badName(n)) return x.errno(22);
      const l = envList(), i = find(n);
      if (i >= 0 && !over) return 0;
      const s = x.dup(n + '=' + v);
      if (i >= 0) l[i] = s; else l.push(s);
      setList(l); return 0;
    },
    unsetenv: (A) => { const n = x.str(A.p(0)); if (badName(n)) return x.errno(22); setList(envList().filter((p) => nameOf(p) !== n)); return 0; },
    putenv: (A) => {
      const p = A.p(0), n = nameOf(p), l = envList(), i = find(n);
      if (!x.str(p).includes('=')) return x.errno(22);
      if (i >= 0) l[i] = p; else l.push(p);
      setList(l); return 0;
    },
  });

  // ---- setjmp/longjmp: rbx rbp rsp r12 r13 r14 r15 rip, as Libc's x86_64 _setjmp.s lays the jmp_buf out ----
  const JB = [3, 5, 4, 12, 13, 14, 15];
  const setjmp = (A) => {
    const c = A.cpu, jb = A.p(0);
    JB.forEach((r, i) => x.w64(jb + 8 * i, r === 4 ? A.rsp + 8 : c.get64(r)));
    x.w64(jb + 56, x.r64(A.rsp));
    x.w32(jb + 64, c.mxcsr); x.w16(jb + 68, c.fcw);
    return 0;
  };
  const longjmp = (A) => {
    const c = A.cpu, jb = A.p(0), v = A.i(1);
    JB.forEach((r, i) => { c.rl[r] = x.r32(jb + 8 * i) | 0; c.rh[r] = x.r32(jb + 8 * i + 4) | 0; });
    c.rip = x.r64(jb + 56);
    return v || 1;
  };
  Object.assign(L, { setjmp, _setjmp: setjmp, sigsetjmp: setjmp, longjmp, _longjmp: longjmp, siglongjmp: longjmp });

  // ---- files ----
  const oflags = (f) => { let r = f & 3; for (const [d, l] of OFLAGS) if (f & d) r |= l; return r; };
  const dirfd = (fd) => (fd === AT_FDCWD ? -100 : fd);
  /** Linux's struct stat at x.scratch -> Darwin's (64-bit inode, 144 bytes) at `buf`. */
  const statOut = (r, buf) => {
    if (r === x.BLOCK || r < 0) return r < 0 ? x.errnoLinux(-r) : r;
    const s = x.bytes(x.scratch, 144), d = new DataView(s.buffer), b = new Uint8Array(144), o = new DataView(b.buffer);
    o.setInt32(0, d.getUint32(0, true), true);                              // st_dev
    o.setUint16(4, d.getUint32(24, true), true);                            // st_mode
    o.setUint16(6, d.getUint32(16, true), true);                            // st_nlink
    o.setUint32(8, d.getUint32(8, true), true); o.setUint32(12, d.getUint32(12, true), true);   // st_ino
    o.setUint32(16, d.getUint32(28, true), true); o.setUint32(20, d.getUint32(32, true), true); // uid, gid
    o.setInt32(24, d.getUint32(40, true), true);                            // st_rdev
    for (const [to, from] of [[32, 72], [48, 88], [64, 104], [80, 104]]) {  // atime mtime ctime birthtime (ctime's)
      o.setUint32(to, d.getUint32(from, true), true); o.setUint32(to + 4, d.getUint32(from + 4, true), true);
      o.setUint32(to + 8, d.getUint32(from + 8, true), true);
    }
    o.setUint32(96, d.getUint32(48, true), true); o.setUint32(100, d.getUint32(52, true), true);   // st_size
    o.setUint32(104, d.getUint32(64, true), true); o.setUint32(108, d.getUint32(68, true), true);  // st_blocks
    o.setInt32(112, d.getUint32(56, true), true);                           // st_blksize
    x.write(buf, b); return 0;
  };
  Object.assign(L, {
    open: (A) => sys(2, A.p(0), oflags(A.i(1)), A.i(2)),
    openat: (A) => sys(257, dirfd(A.i(0)), A.p(1), oflags(A.i(2)), A.i(3)),
    creat: (A) => sys(2, A.p(0), 0x241, A.i(1)),
    close: (A) => sys(3, A.i(0)),
    read: (A) => sys(0, A.i(0), A.p(1), A.p(2)),
    write: (A) => sys(1, A.i(0), A.p(1), A.p(2)),
    pread: (A) => sys(17, A.i(0), A.p(1), A.p(2), A.p(3)),
    pwrite: (A) => sys(18, A.i(0), A.p(1), A.p(2), A.p(3)),
    lseek: (A) => sys(8, A.i(0), A.p(1), A.i(2)),
    stat: (A) => statOut(x.sys(4, A.p(0), x.scratch), A.p(1)),
    lstat: (A) => statOut(x.sys(6, A.p(0), x.scratch), A.p(1)),
    fstat: (A) => statOut(x.sys(5, A.i(0), x.scratch), A.p(1)),
    fstatat: (A) => statOut(x.sys(262, dirfd(A.i(0)), A.p(1), x.scratch, A.i(3) & 0x20 ? 0x100 : 0), A.p(2)),
    access: (A) => sys(21, A.p(0), A.i(1)),
    mkdir: (A) => sys(83, A.p(0), A.i(1)), rmdir: (A) => sys(84, A.p(0)),
    unlink: (A) => sys(87, A.p(0)), rename: (A) => sys(82, A.p(0), A.p(1)),
    remove: (A) => { const r = x.sys(87, A.p(0)); return r === -21 ? sys(84, A.p(0)) : r < 0 ? x.errnoLinux(-r) : 0; },
    chdir: (A) => sys(80, A.p(0)), fchdir: (A) => sys(81, A.i(0)),
    getcwd: (A) => {
      let buf = A.p(0), n = A.p(1);
      if (!buf) { n = n || 1024; buf = x.malloc(n); }
      const r = x.sys(79, buf, n);
      return r < 0 ? (x.errnoLinux(-r), 0) : buf;
    },
    dup: (A) => sys(32, A.i(0)), dup2: (A) => sys(33, A.i(0), A.i(1)),
    pipe: (A) => sys(22, A.p(0)),
    fcntl: (A) => { const cmd = A.i(1); return cmd <= 4 ? sys(72, A.i(0), cmd, cmd === 4 ? oflags(A.i(2)) : A.i(2)) : x.errno(22); },
    ftruncate: (A) => sys(77, A.i(0), A.p(1)), truncate: (A) => sys(76, A.p(0), A.p(1)),
    chmod: (A) => sys(90, A.p(0), A.i(1)), fchmod: (A) => sys(91, A.i(0), A.i(1)),
    umask: (A) => x.sys(95, A.i(0)),
    readlink: (A) => sys(89, A.p(0), A.p(1), A.p(2)),
    symlink: (A) => sys(88, A.p(0), A.p(1)), link: (A) => sys(86, A.p(0), A.p(1)),
    isatty: (A) => (x.isatty(A.i(0)) ? 1 : (x.errno(25), 0)),
    fsync: (A) => sys(74, A.i(0)),
  });

  // ---- directories: a DIR (fd at 0) and its struct dirent (64-bit inode: ino 8, seekoff 8, reclen 2, namlen 2, type 1, name 1024) ----
  const dirs = () => (x.st().dirs ??= {});
  Object.assign(L, {
    opendir: (A) => {
      const fd = x.sys(2, A.p(0), 0x10000 | 0x80000, 0);                     // O_DIRECTORY | O_CLOEXEC
      if (fd < 0) { x.errnoLinux(-fd); return 0; }
      const d = x.malloc(32 + 1048);
      x.fill(d, 0, 32); x.w32(d, fd);
      dirs()[d] = { fd, list: null, at: 0 };
      return d;
    },
    fdopendir: (A) => { const d = x.malloc(32 + 1048); x.fill(d, 0, 32); x.w32(d, A.i(0)); dirs()[d] = { fd: A.i(0), list: null, at: 0 }; return d; },
    readdir: (A) => {
      const d = A.p(0), s = dirs()[d];
      if (!s.list) {
        s.list = [];
        for (;;) {
          const n = x.sys(217, s.fd, x.scratch, 0x8000);
          if (n <= 0) break;
          const b = x.bytes(x.scratch, n), v = new DataView(b.buffer);
          for (let o = 0; o < n;) {
            const rl = v.getUint16(o + 16, true), nm = b.subarray(o + 19, o + rl), z = nm.indexOf(0);
            s.list.push({ ino: v.getUint32(o, true), type: b[o + 18], name: x.latin1(nm.subarray(0, z < 0 ? nm.length : z)) });
            o += rl;
          }
        }
      }
      const e = s.list[s.at];
      if (!e) return 0;
      s.at++;
      const de = d + 32;
      x.fill(de, 0, 24); x.w32(de, e.ino); x.w64(de + 8, s.at);
      x.w16(de + 16, (21 + e.name.length + 1 + 7) & ~7); x.w16(de + 18, e.name.length); x.w8(de + 20, e.type);
      x.putStr(de + 21, e.name);
      return de;
    },
    rewinddir: (A) => { dirs()[A.p(0)].at = 0; return 0; },
    closedir: (A) => { const d = A.p(0), s = dirs()[d]; delete dirs()[d]; const r = sys(3, s.fd); x.free(d); return r; },
    dirfd: (A) => dirs()[A.p(0)].fd,
  });
  x.TWO32 = TWO32;
}
