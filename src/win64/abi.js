// abi.js — where a Win32 function's arguments are not the same list in the x64 convention (docs/notes/win64.md).
// Most are: each argument one slot, a pointer or a handle below 4 GB read from its low half. What differs is a
// 64-bit value passed by value -- two stack words on i386, one register or slot on x64 -- and that is adapted
// here, the Win32 function (src/win32) kept as it is: { name: [x64 signature, (win32 fn) => x64 fn] }.
// 'L' in a signature: a 64-bit integer by value, as a number (exact below 2^53).

const TWO32 = 4294967296;
const lo = (v) => ((v % TWO32) + TWO32) % TWO32 | 0;
const hi = (v) => Math.floor(v / TWO32) | 0;

export const X64 = {
  // BOOL SetFilePointerEx(HANDLE, LARGE_INTEGER distance, PLARGE_INTEGER newPointer, DWORD method)
  SetFilePointerEx: ['pLpu', (f) => (x, h, dist, out, how) => f(x, h, lo(dist), hi(dist), out, how)],
  // BOOL GetFileSizeEx / LockFile & co. take pointers or DWORD pairs: the same list on both.
};
