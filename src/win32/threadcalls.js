// threadcalls.js — DLL_THREAD_ATTACH and DLL_THREAD_DETACH, at both widths (MIRAGE-WIN32's and MIRAGE-WIN64's
// loaders, src/win32/index.js and src/win64/threads.js).
//
// Windows' loader tells each DLL of the program's own about every thread but the first: when the thread starts,
// before its start routine (LdrInitializeThunk), and when it ends (LdrShutdownThread, from ExitThread or the
// routine's return). Each module's TLS callbacks are called, then its DllMain(module, reason, NULL) -- unless it
// asked not to be (DisableThreadLibraryCalls) -- the DLLs in their initialization order, the program's own TLS
// callbacks last. The calls are made by a stub of code made here, as the process's start-up calls are.

export const THREAD_ATTACH = 2, THREAD_DETACH = 3;

/**
 * The calls a thread's start or end makes now: [fn, module] pairs. `win`: the loader's (its `loaded` DLLs, their
 * `tls` and `entry`, `quiet`: the bases DisableThreadLibraryCalls named); `exe`: the program's base, `exeTls`
 * its TLS directory's record (its callbacks) or null.
 */
export function threadCalls(win, exe, exeTls) {
  const calls = [];
  for (const m of win.loaded) {
    if (!m.file || (m.init && m.entry) || win.modules.get(m.name) !== m) continue;   // not (or no longer) initialized
    for (const cb of m.tls ? m.tls.callbacks : []) calls.push([cb, m.base]);
    if (m.entry && !win.quiet.has(m.base)) calls.push([m.entry, m.base]);
  }
  for (const cb of exeTls ? exeTls.callbacks : []) calls.push([cb, exe]);
  return calls;
}

const le = (code, v, n) => { for (let i = 0; i < n; i++) code.push(Math.floor(v / 2 ** (8 * i)) & 255); };

/**
 * i386's stub (stdcall: each call pops its three arguments). Attach (`start`): the thread's first frame left as
 * it is -- its return address and parameter -- the calls made, then a jump to the start routine. Detach (no
 * `start`, entered with the exit code in EAX): the calls made, then ExitThread(code) -- `exitThread`.
 */
export function stub32(calls, reason, { start, exitThread }) {
  const code = [];
  if (!start) code.push(0x50);                                                    // push eax: ExitThread's argument
  for (const [fn, mod] of calls) { code.push(0x6a, 0, 0x6a, reason, 0x68); le(code, mod, 4); code.push(0xb8); le(code, fn, 4); code.push(0xff, 0xd0); }
  code.push(0xb8); le(code, start || exitThread, 4); code.push(0xff, start ? 0xe0 : 0xd0);   // jmp start / call ExitThread
  return Uint8Array.from(code);
}

/**
 * x64's stub. Attach: entered as the start routine is (RCX its parameter, RSP 8 below a 16-byte boundary), RCX
 * kept across the calls, then a jump to the routine with RSP as it was. Detach: entered with RSP 16-aligned (as
 * by a routine's `ret`) and the exit code in RAX; the calls, then ExitThread(code). Each call 16-aligned, with
 * its 32 bytes of shadow space.
 */
export function stub64(calls, reason, { start, exitThread }) {
  const code = [];
  code.push(start ? 0x51 : 0x50);                                                 // push rcx (the parameter) / push rax (the code)
  code.push(0x48, 0x83, 0xec, start ? 0x20 : 0x28);
  for (const [fn, mod] of calls) {
    code.push(0x48, 0xb9); le(code, mod, 8);                                      // mov rcx, module
    code.push(0xba, reason, 0, 0, 0, 0x45, 0x31, 0xc0);                           // mov edx, reason; xor r8d, r8d
    code.push(0x48, 0xb8); le(code, fn, 8); code.push(0xff, 0xd0);                // mov rax, fn; call rax
  }
  code.push(0x48, 0x83, 0xc4, start ? 0x20 : 0x28, 0x59);                         // add rsp; pop rcx
  if (!start) code.push(0x48, 0x83, 0xec, 0x20);                                  // the shadow space for ExitThread
  code.push(0x48, 0xb8); le(code, start || exitThread, 8); code.push(0xff, start ? 0xe0 : 0xd0);
  return Uint8Array.from(code);
}
