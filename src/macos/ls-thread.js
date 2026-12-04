// macos/ls-thread.js — pthreads on linux64's threads (clone with CLONE_VM, src/cpu64/linux64.js), and the
// thread-local variables' blocks.
//
// One thread runs at a time and switches only between two calls or at the end of a quantum, so libSystem's
// own state needs no lock: a mutex is a word in the program's pthread_mutex_t (the owner's thread id), and
// a thread that must wait (a locked mutex, a condition variable, a join) answers BLOCK -- its call is tried
// again on its next turn, as a Linux call that waits is. A condition variable's waiters are kept here.
//
// pthread_create gives the new thread a stack of its own whose top holds the THREAD_START stub's address:
// clone's child comes back from the stub's SYSCALL like its parent and returns into it, which calls the
// start routine and ends the thread with its result.

const STACK = 512 << 10;
const CLONE_THREAD_FLAGS = 0x100 | 0x200 | 0x400 | 0x800 | 0x10000 | 0x40000;   // VM FS FILES SIGHAND THREAD SYSVSEM
const EBUSY = 16, EDEADLK = 11, ESRCH = 3, EPERM = 1;

export function addThread(x, L) {
  const lx = x.lx;
  const T = () => { const s = x.st(); return (s.thr ??= { byPtr: {}, byTid: {}, conds: {}, waits: {}, keys: 0, specific: {}, tlv: {} }); };
  const tid = () => lx.pid;
  /** The pthread_t of the running thread (the main thread's made on first asking). */
  const self = () => {
    const t = T();
    let p = t.byTid[tid()];
    if (!p) { p = x.malloc(256); x.fill(p, 0, 256); t.byTid[tid()] = p; t.byPtr[p] = { tid: tid(), done: false, ret: 0, detached: false }; }
    return p;
  };

  L.__mirage_thread_start = function* (A) {
    const p = x.r64(A.rsp), t = T().byPtr[p];
    const r = yield { fn: t.fn, args: [t.arg] };
    return threadExit(p, r.q);
  };
  const threadExit = (p, v) => {
    const t = T(), th = t.byPtr[p];
    if (th) { th.done = true; th.ret = v; if (th.detached) delete t.byPtr[p]; }
    delete t.byTid[tid()];
    return x.sys(60, 0);                                                     // exit: this thread
  };
  Object.assign(L, {
    pthread_create: (A) => {
      const out = A.p(0), attr = A.p(1), fn = A.p(2), arg = A.p(3);
      const stack = x.sys(9, 0, STACK, 3, 0x22, -1, 0);
      if (stack < 0) return 11;                                              // EAGAIN
      const p = x.malloc(256); x.fill(p, 0, 256);
      const sp = stack + STACK - 64;
      x.w64(sp, x.resolve('___mirage_thread_start')); x.w64(sp + 8, p);
      const detached = attr ? x.i32(attr + 8) === 2 : false;
      const t = T();
      t.byPtr[p] = { tid: 0, done: false, ret: 0, detached, fn, arg, stack };
      self();                                                                // the creator has its pthread_t before the switch
      const r = x.sys(56, CLONE_THREAD_FLAGS, sp, 0, 0, 0);
      if (r < 0) { delete t.byPtr[p]; return 11; }
      // The parent goes on here; the child, when it runs, returns from the stub into __mirage_thread_start.
      t.byPtr[p].tid = r; t.byTid[r] = p;
      x.w64(out, p);
      return 0;
    },
    pthread_join: (A) => {
      const p = A.p(0), th = T().byPtr[p];
      if (!th) return ESRCH;
      if (p === T().byTid[tid()]) return EDEADLK;
      if (!th.done) return x.BLOCK;
      if (A.p(1)) x.w64(A.p(1), th.ret);
      delete T().byPtr[p];
      return 0;
    },
    pthread_detach: (A) => { const th = T().byPtr[A.p(0)]; if (!th) return ESRCH; if (th.done) delete T().byPtr[A.p(0)]; else th.detached = true; return 0; },
    pthread_exit: (A) => threadExit(self(), A.p(0)),
    pthread_self: () => self(),
    pthread_equal: (A) => (A.p(0) === A.p(1) ? 1 : 0),
    pthread_attr_init: (A) => { x.fill(A.p(0), 0, 64); x.w32(A.p(0) + 8, 1); return 0; },
    pthread_attr_destroy: () => 0,
    pthread_attr_setdetachstate: (A) => { x.w32(A.p(0) + 8, A.i(1)); return 0; },
    pthread_attr_getdetachstate: (A) => { x.w32(A.p(1), x.i32(A.p(0) + 8) || 1); return 0; },
    pthread_attr_setstacksize: () => 0,
    pthread_attr_getstacksize: (A) => { x.w64(A.p(1), STACK); return 0; },
    sched_yield: () => x.sys(24),
    pthread_threadid_np: (A) => { const th = A.p(0) ? T().byPtr[A.p(0)] : null; x.w64(A.p(1), th ? th.tid : tid()); return 0; },
  });

  // ---- mutexes: the owner's thread id at +8, a recursion count at +12, the type at +16 ----
  const lock = (m, tryOnly) => {
    const owner = x.i32(m + 8), type = x.i32(m + 16);
    if (!owner) { x.w32(m + 8, tid()); x.w32(m + 12, 1); return 0; }
    if (owner === tid()) {
      if (type === 2) { x.w32(m + 12, x.i32(m + 12) + 1); return 0; }       // PTHREAD_MUTEX_RECURSIVE
      if (type === 1) return EDEADLK;                                        // ERRORCHECK
    }
    return tryOnly ? EBUSY : x.BLOCK;
  };
  const unlock = (m) => {
    if (x.i32(m + 8) !== tid()) return EPERM;
    const n = x.i32(m + 12) - 1;
    if (n > 0) { x.w32(m + 12, n); return 0; }
    x.w32(m + 8, 0); x.w32(m + 12, 0); return 0;
  };
  Object.assign(L, {
    pthread_mutex_init: (A) => { const m = A.p(0); x.fill(m, 0, 64); x.w32(m, 0x32AAABA7); x.w32(m + 16, A.p(1) ? x.i32(A.p(1) + 8) : 0); return 0; },
    pthread_mutex_destroy: () => 0,
    pthread_mutex_lock: (A) => lock(A.p(0), false),
    pthread_mutex_trylock: (A) => lock(A.p(0), true),
    pthread_mutex_unlock: (A) => unlock(A.p(0)),
    pthread_mutexattr_init: (A) => { x.fill(A.p(0), 0, 16); return 0; },
    pthread_mutexattr_destroy: () => 0,
    pthread_mutexattr_settype: (A) => { x.w32(A.p(0) + 8, A.i(1)); return 0; },
  });

  const realNs = () => { const b = x.scratch; x.sys(228, 0, b); return x.r64(b) * 1e9 + x.r64(b + 8); };
  // ---- condition variables: waiters by address; a waiter's own progress by thread (its call is retried) ----
  const condWait = (cv, m, deadline) => {
    const t = T(), me = tid(), w = t.waits[me];
    if (!w) {                                                                // first try: give the mutex up, queue
      const r = unlock(m); if (r) return r;
      (t.conds[cv] ??= []).push(me);
      t.waits[me] = { cv, phase: 'wait', deadline };
      return x.BLOCK;
    }
    if (w.phase === 'wait') {
      const timedOut = deadline !== undefined && realNs() >= deadline;
      if ((t.conds[cv] || []).includes(me) && !timedOut) return x.BLOCK;
      if (timedOut) { const q = t.conds[cv] || []; const i = q.indexOf(me); if (i >= 0) q.splice(i, 1); w.timedOut = true; }
      w.phase = 'lock';
    }
    const r = lock(m, false);
    if (r === x.BLOCK) return r;
    delete t.waits[me];
    return w.timedOut ? 60 : 0;                                              // ETIMEDOUT
  };
  Object.assign(L, {
    pthread_cond_init: (A) => { x.fill(A.p(0), 0, 48); x.w32(A.p(0), 0x3CB0B1BB); return 0; },
    pthread_cond_destroy: () => 0,
    pthread_cond_wait: (A) => condWait(A.p(0), A.p(1)),
    pthread_cond_timedwait: (A) => { const ts = A.p(2); return condWait(A.p(0), A.p(1), x.r64(ts) * 1e9 + x.r64(ts + 8)); },
    pthread_cond_signal: (A) => { const q = T().conds[A.p(0)]; if (q && q.length) q.shift(); return 0; },
    pthread_cond_broadcast: (A) => { delete T().conds[A.p(0)]; return 0; },
  });

  // ---- once, keys ----
  Object.assign(L, {
    pthread_once: (A) => {
      const o = A.p(0), fn = A.p(1), st = x.i32(o + 8);
      if (st === 2) return 0;
      if (st === 1) return x.BLOCK;                                          // another thread runs it
      x.w32(o + 8, 1);
      return (function* () { yield { fn, args: [] }; x.w32(o + 8, 2); return 0; })();
    },
    pthread_key_create: (A) => { const t = T(); x.w64(A.p(0), ++t.keys); return 0; },
    pthread_key_delete: () => 0,
    pthread_setspecific: (A) => { const t = T(); (t.specific[tid()] ??= {})[A.p(0)] = A.p(1); return 0; },
    pthread_getspecific: (A) => (T().specific[tid()] || {})[A.p(0)] ?? 0,
  });

  /** The address of a thread-local variable: descriptor `d` (thunk, key, offset) in this thread's block. */
  x.tlvAddr = (d) => {
    const t = T(), off = x.r64(d + 16);
    let b = t.tlv[tid()];
    if (!b) {
      const tpl = x.st().tlvTemplate || [];
      b = x.malloc(Math.max(16, tpl.length));
      x.write(b, Uint8Array.from(tpl));
      t.tlv[tid()] = b;
    }
    return b + off;
  };
}
