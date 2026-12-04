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
};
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

/**
 * x64's `x.abi` (src/win32/index.js's abi32 for i386): what the HLE's functions do to the program's stack and
 * registers. At a stub's trap RSP is at the API's return address; the dispatcher has spilled RCX (R10), RDX, R8
 * and R9 into the shadow space above it, so the arguments lie in memory as on i386, one 8-byte slot each.
 * A pointer of the process is below 2 GB: a slot's low half is the whole of it (rd); a value written is
 * sign-extended (wr), as a negative LRESULT or a handle of -1 must be.
 */
export function abi64(x, c, { teb }) {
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
    tlsSlot: (i) => teb + TEB_TLS + 8 * i,
  };
}
