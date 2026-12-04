// macos/ls-signal.js — processes and signals: fork, the exec family, waitpid, and Darwin's signals on
// linux64's (src/cpu64/linux64.js): its frames, masks and delivery, with the numbers translated both ways.
//
// A handler the program installs is not given to the kernel: the kernel gets libSystem's trampoline (a stub
// that traps here) with a restorer that calls rt_sigreturn, as Darwin's libc gives the kernel _sigtramp. The
// trampoline calls the program's handler with Darwin's number and a Darwin siginfo_t, then returns to the
// restorer.

// Darwin's signal numbers -> Linux's (0: none there). 7 SIGEMT and 29 SIGINFO have no Linux counterpart.
const D2L = [0, 1, 2, 3, 4, 5, 6, 0, 8, 9, 7, 11, 31, 13, 14, 15, 23, 19, 20, 18, 17, 21, 22, 29, 24, 25, 26, 27, 28, 0, 10, 12];
const L2D = []; D2L.forEach((l, d) => { if (l) L2D[l] = d; });
// Darwin sa_flags -> Linux's: ONSTACK RESTART RESETHAND NOCLDSTOP NODEFER NOCLDWAIT SIGINFO.
const SAF = [[1, 0x08000000], [2, 0x10000000], [4, 0x80000000], [8, 1], [0x10, 0x40000000], [0x20, 2], [0x40, 4]];
const SA_RESTORER = 0x04000000;

export function addSignal(x, L) {
  const lx = x.lx;
  const sigs = () => (x.st().sigs ??= {});
  const dmaskToL = (m) => { let lo = 0, hi = 0; for (let d = 1; d < 32; d++) if (m & (1 << (d - 1)) && D2L[d]) { const l = D2L[d]; if (l <= 32) lo |= 1 << (l - 1); else hi |= 1 << (l - 33); } return [lo >>> 0, hi >>> 0]; };
  const lmaskToD = (lo, hi) => { let m = 0; for (let l = 1; l <= 64; l++) if ((l <= 32 ? lo >>> (l - 1) : hi >>> (l - 33)) & 1 && L2D[l]) m |= 1 << (L2D[l] - 1); return m >>> 0; };
  /** Darwin's wait status (WTERMSIG, WSTOPSIG in Darwin's numbers) from Linux's. */
  const statusToD = (s) => {
    const low = s & 0x7f;
    if (low === 0x7f) return (s & ~0xff00) | ((L2D[(s >> 8) & 0xff] || 0) << 8);
    if (low) return (s & ~0x7f) | (L2D[low] || low);
    return s;
  };
  x.sigToD = (l) => L2D[l] || l;
  let kbuf = 0;                                                                // signalInit: 256 bytes for the kernel structs
  const buf = () => kbuf;

  /** sigaction in Darwin's terms: install `act` ({ handler, mask, flags } or null) for Darwin signal d; the old one. */
  const sigaction = (d, act) => {
    const l = D2L[d];
    if (!l || d === 9 || d === 17) return act ? null : sigs()[d] || { handler: 0, mask: 0, flags: 0 };
    const old = sigs()[d] || { handler: 0, mask: 0, flags: 0 };
    if (act) {
      const k = buf();
      let lf = SA_RESTORER; for (const [df, f] of SAF) if (act.flags & df) lf |= f;
      const [lo, hi] = dmaskToL(act.mask);
      x.w64(k, act.handler > 1 ? x.resolve('___mirage_sigtramp') : act.handler);
      x.w64(k + 8, lf); x.w64(k + 16, x.restorer); x.w32(k + 24, lo); x.w32(k + 28, hi);
      const r = x.sys(13, l, k, 0, 8);
      if (r < 0) return null;
      sigs()[d] = { ...act };
    }
    return old;
  };
  // The kernel's call: RDI Linux's number, RSI its siginfo, RDX the ucontext; the program's handler with Darwin's.
  L.__mirage_sigtramp = function* (A) {
    const l = A.i(0), d = L2D[l] || l, si = A.p(1), uc = A.p(2), h = sigs()[d];
    if (!h || h.handler <= 1) return 0;
    if (h.flags & 4) delete sigs()[d];                                       // SA_RESETHAND: the kernel reset its side
    const s = x.st(); s.siginfo ??= {};
    const info = (s.siginfo[lx.pid] ??= x.data(128, 16));                  // one per thread (a handler interrupted by another signal: the same one)
    x.fill(info, 0, 104);
    x.w32(info, d); x.w32(info + 4, x.i32(si + 4)); x.w32(info + 8, x.i32(si + 8));
    x.w32(info + 12, x.i32(si + 16)); x.w32(info + 16, x.i32(si + 20)); x.w64(info + 24, x.r64(si + 16));
    yield { fn: h.handler, args: [d, info, uc] };
    return 0;
  };
  const SIG_ERR = -1;
  Object.assign(L, {
    sigaction: (A) => {
      const d = A.i(0), a = A.p(1), o = A.p(2);
      if (d <= 0 || d >= 32) return x.errno(22);
      if (a && (d === 9 || d === 17)) return x.errno(22);
      const act = a ? { handler: x.r64(a), mask: x.r32(a + 8), flags: x.i32(a + 12) } : null;
      const old = sigaction(d, act);
      if (!old) return x.errno(22);
      if (o) { x.w64(o, old.handler); x.w32(o + 8, old.mask); x.w32(o + 12, old.flags); }
      return 0;
    },
    signal: (A) => {
      const d = A.i(0);
      if (d <= 0 || d >= 32 || d === 9 || d === 17) { x.errno(22); return SIG_ERR; }
      const old = sigaction(d, { handler: A.p(1), mask: 0, flags: 2 });   // BSD's signal: SA_RESTART
      return old ? old.handler : SIG_ERR;
    },
    raise: (A) => (D2L[A.i(0)] ? x.sysc(62, x.sys(39), D2L[A.i(0)]) : x.errno(22)),
    kill: (A) => { const d = A.i(1); return d && !D2L[d] ? x.errno(22) : x.sysc(62, A.i(0), d ? D2L[d] : 0); },
    killpg: (A) => x.sysc(62, -A.i(0), D2L[A.i(1)] || 0),
    sigprocmask: (A) => {
      const how = A.i(0), set = A.p(1), old = A.p(2), k = buf() + 64;
      let r;
      if (set) { const [lo, hi] = dmaskToL(x.r32(set)); x.w32(k, lo); x.w32(k + 4, hi); }
      if (set && (how < 1 || how > 3)) return x.errno(22);
      r = x.sys(14, set ? how - 1 : 0, set ? k : 0, k + 8, 8);
      if (r < 0) return x.errnoLinux(-r);
      if (old) x.w32(old, lmaskToD(x.r32(k + 8), x.r32(k + 12)));
      return 0;
    },
    sigpending: (A) => { const k = buf() + 80; x.sys(127, k, 8); x.w32(A.p(0), lmaskToD(x.r32(k), x.r32(k + 4))); return 0; },
    sigsuspend: (A) => { const k = buf() + 96, [lo, hi] = dmaskToL(x.r32(A.p(0))); x.w32(k, lo); x.w32(k + 4, hi); const r = x.sys(130, k, 8); return r === x.BLOCK ? r : x.errno(4); },
    pause: () => { const r = x.sys(34); return r === x.BLOCK ? r : x.errno(4); },
    sigemptyset: (A) => { x.w32(A.p(0), 0); return 0; },
    sigfillset: (A) => { x.w32(A.p(0), -1); return 0; },
    sigaddset: (A) => { const d = A.i(1); if (d <= 0 || d >= 32) return x.errno(22); x.w32(A.p(0), x.r32(A.p(0)) | (1 << (d - 1))); return 0; },
    sigdelset: (A) => { const d = A.i(1); if (d <= 0 || d >= 32) return x.errno(22); x.w32(A.p(0), x.r32(A.p(0)) & ~(1 << (d - 1))); return 0; },
    sigismember: (A) => { const d = A.i(1); if (d <= 0 || d >= 32) return x.errno(22); return (x.r32(A.p(0)) >>> (d - 1)) & 1; },
  });

  // ---- processes ----
  const fork = () => {
    const vm = lx.vm, r = x.sys(57);
    if (r === 0) x.forkState(vm);                                            // the child (running now): libSystem's state, its own copy
    return r < 0 ? x.errnoLinux(-r) : r;
  };
  const exec = (path, argv, envp) => { const r = x.sys(59, path, argv, envp); return r === x.BLOCK || r === x.KEEP ? r : r < 0 ? x.errnoLinux(-r) : r; };
  /** execvp's search: the file itself when it has a slash, else each PATH directory in turn. */
  const execvp = (file, argv) => {
    const f = x.str(file);
    if (f.includes('/')) return exec(file, argv, x.r64(x.environVar));
    const pathVar = (() => { for (let a = x.r64(x.environVar), p; a && (p = x.r64(a)); a += 8) { const s = x.str(p); if (s.startsWith('PATH=')) return s.slice(5); } return '/usr/bin:/bin'; })();
    const tmp = x.pathBuf;
    let err = 2;
    for (const dir of pathVar.split(':')) {
      x.putStr(tmp, (dir || '.') + '/' + f);
      const r = x.sys(59, tmp, argv, x.r64(x.environVar));
      if (r === x.KEEP || r === x.BLOCK || r >= 0) return r;
      if (-r !== 2) err = -r;
    }
    return x.errnoLinux(err);
  };
  Object.assign(L, {
    fork: () => fork(), vfork: () => fork(),
    execve: (A) => exec(A.p(0), A.p(1), A.p(2)),
    execv: (A) => exec(A.p(0), A.p(1), x.r64(x.environVar)),
    execvp: (A) => execvp(A.p(0), A.p(1)),
    waitpid: (A) => {
      const stp = A.p(1), k = buf() + 160, r = x.sys(61, A.i(0), k, A.i(2), 0);
      if (r === x.BLOCK) return r;
      if (r < 0) return x.errnoLinux(-r);
      if (stp && r > 0) x.w32(stp, statusToD(x.i32(k)));
      return r;
    },
    wait: (A) => {
      const stp = A.p(0), k = buf() + 160, r = x.sys(61, -1, k, 0, 0);
      if (r === x.BLOCK) return r;
      if (r < 0) return x.errnoLinux(-r);
      if (stp) x.w32(stp, statusToD(x.i32(k)));
      return r;
    },
  });
  x.signalInit = () => {
    x.restorer = x.data(16, 16); kbuf = x.data(256, 16); x.pathBuf = x.data(1024);
    x.write(x.restorer, Uint8Array.from([0xb8, 0x0f, 0, 0, 0, 0x0f, 0x05]));   // mov eax, 15 (rt_sigreturn); syscall
  };
}
