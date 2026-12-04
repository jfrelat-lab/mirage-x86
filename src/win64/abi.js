// abi.js — the x64 calling convention as MIRAGE-WIN32's functions meet it (docs/notes/win64.md).
//
// X64: where a Win32 function's arguments are not the same list in the x64 convention. Most are: each
// argument one slot, a pointer or a handle below 4 GB read from its low half. What differs is a 64-bit value
// passed by value -- two stack words on i386, one register or slot on x64 -- and that is adapted here, the
// Win32 function (src/win32) kept as it is: { name: [x64 signature, (win32 fn) => x64 fn] }.
// 'L' in a signature: a 64-bit integer by value, as a number (exact below 2^53).

const TWO32 = 4294967296;
const lo = (v) => ((v % TWO32) + TWO32) % TWO32 | 0;
const hi = (v) => Math.floor(v / TWO32) | 0;

export const X64 = {
  // BOOL SetFilePointerEx(HANDLE, LARGE_INTEGER distance, PLARGE_INTEGER newPointer, DWORD method)
  SetFilePointerEx: ['pLpu', (f) => (x, h, dist, out, how) => f(x, h, lo(dist), hi(dist), out, how)],
  // BOOL GetFileSizeEx / LockFile & co. take pointers or DWORD pairs: the same list on both.
  // The C runtime's 64-bit offsets: _lseeki64(fd, __int64, origin), _fseeki64(FILE *, __int64, origin).
  _lseeki64: ['iLi', (f) => (x, fd, off, how) => f(x, fd, lo(off), hi(off), how)],
  _fseeki64: ['pLi', (f) => (x, F, off, how) => f(x, F, lo(off), hi(off), how)],
  // setjmp and longjmp, x64's _JUMP_BUFFER: Frame, RBX, RSP, RBP, RSI, RDI, R12-R15, RIP (8 bytes each from 0),
  // MXCSR at 58h, the x87 control word at 5Ch, XMM6-XMM15 from 60h. RSP and RIP as the caller has them after
  // the call. longjmp restores them and returns `val` (1 for 0) from the setjmp: the saved RIP put where the
  // stub's RET takes it. No unwinding through the frames between (msvcrt's does when Frame is set: C has none).
  _setjmp: ['pp', () => (x, buf, frame) => setjmp64(x, buf, frame)],
  _setjmpex: ['pp', () => (x, buf, frame) => setjmp64(x, buf, frame)],
  longjmp: ['pi', () => (x, buf, val) => {
    const c = x.cpu64, rd = (o) => x.r32(buf + o) + x.r32(buf + o + 4) * TWO32;
    JB_REGS.forEach((r, i) => { c.rl[r] = x.r32(buf + 8 + 8 * i); c.rh[r] = x.r32(buf + 12 + 8 * i); });
    c.mxcsr = x.r32(buf + 0x58);
    for (let i = 0; i < 10; i++) for (let k = 0; k < 4; k++) c.x32[4 * (6 + i) + k] = x.r32(buf + 0x60 + 16 * i + 4 * k);
    const sp = rd(16) - 8; x.w32(sp, x.r32(buf + 80)); x.w32(sp + 4, x.r32(buf + 84)); c.set64(4, sp);
    return val || 1;
  }],
};
const JB_REGS = [3, 4, 5, 6, 7, 12, 13, 14, 15];                    // RBX RSP RBP RSI RDI R12-R15: _JUMP_BUFFER from 8
function setjmp64(x, buf, frame) {
  const c = x.cpu64, sp = c.get64(4);
  x.w32(buf, frame >>> 0); x.w32(buf + 4, 0);
  JB_REGS.forEach((r, i) => { x.w32(buf + 8 + 8 * i, c.rl[r]); x.w32(buf + 12 + 8 * i, c.rh[r]); });
  const after = sp + 8; x.w32(buf + 16, after % TWO32); x.w32(buf + 20, Math.floor(after / TWO32));   // RSP after the RET
  x.w32(buf + 80, x.r32(sp)); x.w32(buf + 84, x.r32(sp + 4));                                     // RIP: the return address
  x.w32(buf + 0x58, c.mxcsr); x.w32(buf + 0x5c, c.fcw);
  for (let i = 0; i < 10; i++) for (let k = 0; k < 4; k++) x.w32(buf + 0x60 + 16 * i + 4 * k, c.x32[4 * (6 + i) + k]);
  return 0;
}
// The UCRT's printf and scanf entry points take a 64-bit options word first: two `u`s on i386, one slot here.
for (const n of ['__stdio_common_vfprintf', '__stdio_common_vsprintf', '__stdio_common_vsprintf_s', '__stdio_common_vsnprintf_s',
  '__stdio_common_vswprintf', '__stdio_common_vfwprintf', '__stdio_common_vsscanf', '__stdio_common_vswscanf', '__stdio_common_vfscanf']) {
  X64[n] = [null, (f) => (x, v, ...rest) => f(x, lo(v), hi(v), ...rest)];
}

/** The x64 signature of a Win32 function `name` (its i386 one `sig`) and the function to call: [sig, fn]. */
export function adapt64(name, sig, fn) {
  const a = X64[name];
  if (!a) return [sig, fn];
  return [a[0] || 'L' + sig.slice(2), a[1](fn)];
}

/** Functions only x64's DLLs export (their i386 ones have other names or none): made from X64 alone. */
export const ONLY64 = { 'msvcrt.dll': ['_setjmp', '_setjmpex'] };

/** `fns` of the DLL `dll` (a Win32 table) with x64's own functions added. */
export function with64(dll, fns) {
  const add = ONLY64[dll.toLowerCase()];
  if (!add) return fns;
  const out = { ...fns };
  for (const n of add) if (!out[n]) out[n] = [X64[n][0], null, { cdecl: true }];
  return out;
}

/**
 * x64's `x.abi` (src/win32/index.js's abi32 for i386): what the HLE's functions do to the program's stack and
 * registers. At a stub's trap RSP is at the API's return address; the dispatcher has spilled RCX (R10), RDX, R8
 * and R9 into the shadow space above it, so the arguments lie in memory as on i386, one 8-byte slot each.
 * A pointer of the process is below 2 GB: a slot's low half is the whole of it (rd); a value written is
 * sign-extended (wr), as a negative LRESULT or a handle of -1 must be.
 */
export function abi64(x, c) {
  const TEB_TLS = 0x1480;                                            // TEB64.TlsSlots: 64 of 8 bytes
  const high = (v) => (v < 0 ? -1 : v >= TWO32 ? Math.floor(v / TWO32) : 0);
  const wr = (a, v) => { x.w32(a, v >>> 0); x.w32(a + 4, high(v)); };
  const setArg = (i, v) => { const r = [1, 2, 8, 9][i]; c.rl[r] = v | 0; c.rh[r] = high(v); };   // RCX RDX R8 R9
  return {
    slot: 8,
    sp: () => c.get64(4), setSp: (v) => c.set64(4, v),
    rd: (a) => x.r32(a), wr,
    argAt: (i) => c.get64(4) + 8 + 8 * i,
    /**
     * Enter `fn` with `args`, returning to `ret`: below the current stack (its red zone left alone), 16-aligned,
     * the arguments from the fifth on above 32 bytes of shadow space, the return address under them; the first
     * four in RCX, RDX, R8, R9.
     */
    enter: (fn, args, ret) => {
      const n = args.length, extra = Math.max(0, n - 4) * 8;
      const frame = Math.floor((c.get64(4) - 0x80 - extra - 0x20) / 16) * 16;   // RSP + 8 at the callee's entry
      for (let i = 4; i < n; i++) wr(frame + 0x20 + 8 * (i - 4), args[i]);
      wr(frame - 8, ret);
      for (let i = 0; i < Math.min(n, 4); i++) setArg(i, args[i]);
      c.set64(4, frame - 8); c.rip = fn;
    },
    /** Return from the API whose frame is at `sp0` (x64 pops no arguments). */
    leave: (sp0) => { const ret = x.r32(sp0) + x.r32(sp0 + 4) * TWO32; c.set64(4, sp0 + 8); c.rip = ret; },
    /** The call being answered, to be made again: its trap, RAX and the four argument registers as they are now. */
    again: () => {
      const at = c.rip - 2, keep = [0, 10, 2, 8, 9].map((r) => [r, c.rl[r], c.rh[r]]);
      const f = () => { c.rip = at; for (const [r, l, h] of keep) { c.rl[r] = l; c.rh[r] = h; } };
      f.id = c.rl[0] >>> 0;
      return f;
    },
    tlsSlot: (i) => c.gsBase + TEB_TLS + 8 * i,                       // the running thread's TEB (GS)
  };
}
