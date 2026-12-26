// mingw.js — the Win32 a MinGW-w64 i686 program and its runtime DLLs ask for that the other tables
// (api.js, classic.js, modern.js, ucrt.js) did not: libwinpthread-1's and libgcc_s_dw2-1's kernel32 (slim
// reader/writer locks, condition variables, vectored exception handlers), msvcrt.dll's wide and 64-bit file
// calls, and what SDL 2.0.x and its codec DLLs (glib, fluidsynth...) import. Chocolate Doom 3.1.0's 32-bit
// Windows build is the first program here to need them.
//
// Waiting: a call that must wait answers x.waitUntil (src/hle/index.js) and is made again, the program's
// other threads running meanwhile; a thread's place in a wait is kept here, by its id (x.lx.pid).
import { wstr } from './modern.js';
import { resourceRVA } from './classic.js';

/** The tables, merged by api.js under the names no other table answers. */
export function mingwApis({ st, kernel32, send }) {
  const A = (t, name) => t[name][1];
  const wait = (x) => x.waitUntil(x.lx.mono() + 0.001);
  const setError = (x, e) => A(kernel32, 'SetLastError')(x, e);
  /*
   * SRWLOCK: one pointer-sized word. 0 free; FFFFFFFFh held exclusively; otherwise the number of shared
   * holders. Windows' own encoding differs, but a program only ever hands the word back to these calls
   * (SRWLOCK_INIT is 0, as here).
   */
  const EXCL = 0xffffffff;
  const tryExcl = (x, p) => { if (x.r32(p) !== 0) return false; x.w32(p, EXCL); return true; };
  const tryShared = (x, p) => { const v = x.r32(p) >>> 0; if (v === EXCL) return false; x.w32(p, v + 1); return true; };
  /*
   * CONDITION_VARIABLE: its waiters, kept here by its address, each a thread and whether it was woken. A
   * sleeping thread releases its lock, waits until woken (or its time is out), then takes the lock again --
   * three stages of one call made again and again (`cvs`: thread -> its wait).
   */
  const waiters = new Map();                                          // condition variable -> [{ tid, woken }]
  const cvs = new Map();                                              // thread -> { cv, w, end, retake }
  const sleepCv = (x, cv, ms, release, retake) => {
    const tid = x.lx.pid, now = x.lx.mono();
    let s = cvs.get(tid);
    if (!s) {
      const w = { tid, woken: false };
      if (!waiters.has(cv)) waiters.set(cv, []);
      waiters.get(cv).push(w);
      s = { cv, w, end: ms === 0xffffffff ? Infinity : now + ms / 1000, retake };
      cvs.set(tid, s); release();
    }
    if (!s.w.woken && now < s.end) return x.waitUntil(Math.min(now + 0.001, s.end));
    if (!s.w.woken) { const l = waiters.get(cv) || []; const i = l.indexOf(s.w); if (i >= 0) l.splice(i, 1); }
    if (!s.retake()) return wait(x);
    cvs.delete(tid);
    if (!s.w.woken) { setError(x, 1460); return 0; }                // ERROR_TIMEOUT
    return 1;
  };
  const wake = (cv, all) => {
    const l = waiters.get(cv); if (!l) return 0;
    for (const w of all ? l.splice(0) : l.splice(0, 1)) w.woken = true;
    return 0;
  };
  // Vectored exception handlers, called before the stack's (seh.dispatch), the first first.
  let vehNext = 0x7e0000;

  const k32 = {
    InitializeSRWLock: ['p', (x, p) => { x.w32(p, 0); return 0; }],
    AcquireSRWLockExclusive: ['p', (x, p) => (tryExcl(x, p) ? 0 : wait(x))],
    AcquireSRWLockShared: ['p', (x, p) => (tryShared(x, p) ? 0 : wait(x))],
    TryAcquireSRWLockExclusive: ['p', (x, p) => +tryExcl(x, p)],
    TryAcquireSRWLockShared: ['p', (x, p) => +tryShared(x, p)],
    ReleaseSRWLockExclusive: ['p', (x, p) => { x.w32(p, 0); return 0; }],
    ReleaseSRWLockShared: ['p', (x, p) => { const v = x.r32(p) >>> 0; x.w32(p, v && v !== EXCL ? v - 1 : 0); return 0; }],
    InitializeConditionVariable: ['p', (x, p) => { x.w32(p, 0); waiters.delete(p); return 0; }],
    WakeConditionVariable: ['p', (x, cv) => wake(cv, false)],
    WakeAllConditionVariable: ['p', (x, cv) => wake(cv, true)],
    // SleepConditionVariableSRW(cv, lock, ms, flags): CONDITION_VARIABLE_LOCKMODE_SHARED (1) a shared hold.
    SleepConditionVariableSRW: ['ppuu', (x, cv, lock, ms, flags) => sleepCv(x, cv, ms,
      () => k32[flags & 1 ? 'ReleaseSRWLockShared' : 'ReleaseSRWLockExclusive'][1](x, lock),
      () => (flags & 1 ? tryShared : tryExcl)(x, lock))],
    // SleepConditionVariableCS(cv, cs, ms): the critical section left wholly and entered again as deep.
    SleepConditionVariableCS: ['ppu', (x, cv, cs, ms) => {
      const tid = x.lx.pid, depth = cvs.has(tid) ? cvs.get(tid).depth : x.r32(cs + 8);
      const r = sleepCv(x, cv, ms, () => { x.w32(cs + 8, 0); x.w32(cs + 12, 0); },
        () => { const o = x.r32(cs + 12); if (o && o !== tid) return false; x.w32(cs + 12, tid); x.w32(cs + 8, depth); return true; });
      const s = cvs.get(tid); if (s) s.depth = depth;
      return r;
    }],
    AddVectoredExceptionHandler: ['up', (x, first, fn) => { const h = { fn, id: vehNext += 16 }, l = (st.vectored ||= []); if (first) l.unshift(h); else l.push(h); return h.id; }],
    RemoveVectoredExceptionHandler: ['p', (x, id) => { const l = st.vectored || [], i = l.findIndex((h) => h.id === id); if (i < 0) return 0; l.splice(i, 1); return 1; }],
    // No parent's console to attach to (ERROR_INVALID_HANDLE): Chocolate Doom then keeps its output.
    AttachConsole: ['u', (x) => { setError(x, 6); return 0; }],
    GetConsoleOutputCP: ['', () => 437], GetConsoleCP: ['', () => 437],
    GetNativeSystemInfo: ['p', (x, p) => A(kernel32, 'GetSystemInfo')(x, p)],
    // One processor, the process's and the system's.
    GetProcessAffinityMask: ['ppp', (x, h, a, b) => { if (a) x.abi.wr(a, 1); if (b) x.abi.wr(b, 1); return 1; }],   // DWORD_PTR masks
    WaitForMultipleObjectsEx: ['upiuu', (x, n, hs, all, ms) => A(kernel32, 'WaitForMultipleObjects')(x, n, hs, all, ms)],
    DebugBreak: ['', (x) => { x.win.say('DebugBreak'); return 0; }],
    /*
     * EnumResourceNamesW(module, type, callback, lParam): the callback (stdcall: module, type, name, lParam)
     * for each name of that type in the module's .rsrc, until it answers FALSE; a name that is a string
     * passed as UTF-16 on the heap. SDL 2.30 looks for the program's icon so. No resource of that type:
     * ERROR_RESOURCE_TYPE_NOT_FOUND (1813).
     */
    EnumResourceNamesW: ['pppp', (x, mod, type, fn, lp) => {
      const base = mod || x.win.base, rva = resourceRVA(x, base);
      const root = base + rva, key = type < 0x10000 ? type : wstr(x, type).toUpperCase();
      const nameAt = (p) => { let s = ''; for (let i = 0, n = x.r16(p); i < n; i++) s += String.fromCharCode(x.r16(p + 2 + 2 * i)); return s; };
      const entries = (dir) => Array.from({ length: x.r16(dir + 12) + x.r16(dir + 14) }, (_, i) => [x.r32(dir + 16 + 8 * i), x.r32(dir + 20 + 8 * i)]);
      const t = rva ? entries(root).find(([n]) => (typeof key === 'number' ? !(n & 0x80000000) && n === key : (n & 0x80000000) && nameAt(root + (n & 0x7fffffff)).toUpperCase() === key)) : null;
      if (!t || !(t[1] & 0x80000000)) { setError(x, 1813); return 0; }
      const names = entries(root + (t[1] & 0x7fffffff)).map(([n]) => {
        if (!(n & 0x80000000)) return n;
        const s = nameAt(root + (n & 0x7fffffff)), p = x.win.heapAlloc(2 * s.length + 2);
        for (let i = 0; i < s.length; i++) x.w16(p + 2 * i, s.charCodeAt(i)); x.w16(p + 2 * s.length, 0); return p;
      });
      const next = (i) => (i >= names.length ? 1 : send(x, [{ fn, args: [mod, type, names[i], lp] }], (r) => (r ? next(i + 1) : 1), 16));
      return next(0);
    }],
  };
  /*
   * msvcrt's _findfirst/_findnext (32-bit times): struct _finddata_t -- attrib, three times, size, name[260] --
   * from FindFirstFileA's WIN32_FIND_DATAA (attributes at 0, size at 32, name at 44).
   */
  const cd = { cdecl: true };
  const finddata = (x, fd, out) => {
    x.write(out, new Uint8Array(280)); x.w32(out, x.r32(fd)); x.w32(out + 16, x.r32(fd + 32));
    x.write(out + 20, x.bytes(fd + 44, 260));
  };
  const finddata64 = (x, fd, out) => {
    x.write(out, new Uint8Array(304)); x.w32(out, x.r32(fd)); x.w32(out + 32, x.r32(fd + 32)); x.w32(out + 36, x.r32(fd + 28));
    x.write(out + 40, x.bytes(fd + 44, 260));
  };
  const viaFind = (x, out, call, fill = finddata) => {
    const fd = x.win.heapAlloc(320);
    try { const r = call(fd); if (r && r !== 0xffffffff && r !== -1) fill(x, fd, out); return r; } finally { x.win.heapFree(fd); }
  };
  const crt = {
    _findfirst: ['pp', (x, pat, out) => { const h = viaFind(x, out, (fd) => A(kernel32, 'FindFirstFileA')(x, pat, fd)); return h === -1 || h === 0xffffffff ? -1 : h; }, cd],
    _findnext: ['ip', (x, h, out) => (viaFind(x, out, (fd) => A(kernel32, 'FindNextFileA')(x, h, fd)) ? 0 : -1), cd],
    _findclose: ['i', () => 0, cd],
    // _findfirst64/_findnext64: struct __finddata64_t -- attrib, then 8-byte times at 8, 16, 24, the size at 32,
    // name[260] at 40 (the same at both widths). The handle an intptr_t: -1 sign-extended on x64.
    _findfirst64: ['pp', (x, pat, out) => { const h = viaFind(x, out, (fd) => A(kernel32, 'FindFirstFileA')(x, pat, fd), finddata64); return h === -1 || h === 0xffffffff ? -1 : h; }, cd],
    _findnext64: ['ip', (x, h, out) => (viaFind(x, out, (fd) => A(kernel32, 'FindNextFileA')(x, h, fd), finddata64) ? 0 : -1), cd],
  };
  return { kernel32: k32, msvcrt: crt };
}
