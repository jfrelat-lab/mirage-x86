// threads.js — MIRAGE-WIN64's threads (docs/notes/win64.md, stage 3): CreateThread's on cpu64.
//
// linux.js keeps the threads -- its queue, a switch when a call waits or a quantum is spent, ExitThread,
// WaitForSingleObject on a thread's end -- and snapshots the running one's registers through lx.x64Save /
// lx.x64Restore. Win64 has one CPU64 for all of them: a switch puts the registers of the thread that runs
// next into it (its decoded and translated blocks are everyone's: the same code at the same addresses).
//
// A thread's own: its TEB (two pages, below the first thread's), GS based there; its stack (1 MB, from
// THREAD_STACKS, as MIRAGE-WIN32's); its static TLS blocks, each module's template copied, in an array at
// TEB+58h. It starts as RtlUserThreadStart starts one: RCX its parameter, RSP 8 below a 16-byte boundary,
// its return address a stub that calls ExitThread with what it returned (RAX into RCX).

import { stub64, THREAD_ATTACH, THREAD_DETACH } from '../win32/threadcalls.js';

const PAGE = 0x1000, TWO32 = 4294967296;
const THREAD_STACKS = 0x02000000, STACK_RESERVE = 0x100000;
const TEB_SIZE = 0x2000;                                              // TEB64 is 1838h bytes

/** CPU64's architectural state: what a switch saves and loads (src/cpu64/linux64.js's list). */
const ARCH = ['rl', 'rh', 'fpr', 'xu8'], ARCH_N = ['rip', 'flags', 'fsBase', 'gsBase', 'mxcsr', 'fcw', 'fsw', 'ftw'];
const save = (c) => { const st = {}; for (const f of ARCH) st[f] = c[f].slice(); for (const f of ARCH_N) st[f] = c[f]; return st; };
const load = (c, st) => { for (const f of ARCH) c[f].set(st[f]); for (const f of ARCH_N) c[f] = st[f]; };

/**
 * Threads for the CPU64 `c` of a Win64 process on `lx`. `mem` is c's LxMemory (flushed at a switch); `teb`,
 * `peb` the first thread's; `tlsMods` the modules' static TLS ({ start, end, zero }: each template); `exitThread`
 * kernel32's ExitThread; `notify()` the DLL_THREAD_ATTACH/DETACH calls to make now (src/win32/threadcalls.js).
 * Returns { createThread(start, param) -> its id, threadEnding(code) (ExitThread's: see below) }.
 */
export function win64Threads({ lx, c, mem, teb, peb, tlsMods, heapAlloc, w64, exitThread, notify }) {
  lx.x64Save = () => ({ cpu: c, st: save(c) });
  lx.x64Restore = (s) => { if (s) { load(c, s.st); mem.flush(); } };

  // The thread's return address: mov rcx, rax; sub rsp, 20h; mov rax, ExitThread; call rax.
  let exitStub = 0;
  const stub = () => {
    if (exitStub) return exitStub;
    const b = [0x48, 0x89, 0xc1, 0x48, 0x83, 0xec, 0x20, 0x48, 0xb8];
    for (let i = 0; i < 8; i++) b.push(i < 4 ? (exitThread >>> (8 * i)) & 255 : (Math.floor(exitThread / TWO32) >>> (8 * (i - 4))) & 255);
    b.push(0xff, 0xd0, 0xcc);
    exitStub = heapAlloc(b.length);
    lx.wrBytes(exitStub, Uint8Array.from(b));
    return exitStub;
  };

  let threads = 0;
  const createThread = (start, param) => {
    const n = ++threads, t = teb - n * TEB_SIZE, top = THREAD_STACKS + n * STACK_RESERVE;
    lx.mapRange(t, t + TEB_SIZE, true);
    lx.lazy.push([top - STACK_RESERVE, top]);
    w64(t + 0x08, top); w64(t + 0x10, top - STACK_RESERVE);          // NT_TIB: StackBase, StackLimit
    w64(t + 0x30, t); w64(t + 0x40, 0x100); w64(t + 0x60, peb);         // Self, ClientId's process, the PEB
    // Its static TLS: each module's template copied, its zero fill after it.
    const array = heapAlloc(8 * Math.max(2, tlsMods.length));
    tlsMods.forEach((m, i) => {
      const len = Math.max(0, m.end - m.start), b = heapAlloc(Math.max(16, len + m.zero));
      if (len) lx.wrBytes(b, lx.rdBytes(m.start, len));
      if (m.zero) lx.wrBytes(b + len, new Uint8Array(m.zero));
      w64(array + 8 * i, b);
    });
    w64(t + 0x58, array);
    const sp = top - 0x38;                                             // 8 below a 16-byte boundary: as after a call (MOVAPS to the frame)
    w64(sp, stub());
    const tid = lx.spawnThread({ eip: 0, esp: 0 });
    const q = lx.procs.find((p) => p.pid === tid);
    const st = save(c);                                                // the creator's, then the new thread's own
    st.rl.fill(0); st.rh.fill(0);
    st.rl[4] = sp; st.rl[1] = param % TWO32 >>> 0; st.rh[1] = Math.floor(param / TWO32) >>> 0;   // RSP; RCX: the parameter
    // DLL_THREAD_ATTACH (src/win32/threadcalls.js): a stub makes the calls, then jumps to the start routine.
    const calls = notify();
    let rip = start;
    if (calls.length) { const b = stub64(calls, THREAD_ATTACH, { start }); rip = heapAlloc(b.length); lx.wrBytes(rip, b); }
    st.rip = rip; st.flags = 0x202; st.gsBase = t; st.fsBase = 0;
    q.x64 = { cpu: c, st };
    w64(t + 0x48, tid);                                                // ClientId's thread
    made.add(tid);
    return tid;
  };
  // ExitThread on a thread made here: DLL_THREAD_DETACH first, by a stub ExitThread's own `ret` goes into (RSP
  // then 16-aligned, the code in RAX); the stub calls ExitThread again, the end. Returns the code, or null.
  const made = new Set(), ending = new Set();
  const threadEnding = (code) => {
    const tid = lx.pid;
    if (!made.has(tid) || ending.has(tid)) return null;
    ending.add(tid);
    const calls = notify();
    if (!calls.length) return null;
    const b = stub64(calls, THREAD_DETACH, { exitThread }), at = heapAlloc(b.length);
    lx.wrBytes(at, b);
    const sp = Math.floor((c.get64(4) - 0x200) / 16) * 16 - 8;
    w64(sp, at);
    c.set64(4, sp);
    return code >>> 0;
  };
  return { createThread, threadEnding };
}
