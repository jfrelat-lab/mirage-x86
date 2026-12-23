// crt-x86.js — the C runtime's smallest functions in x86 code (dll.js's `x86`): run as the program's own, with no
// trap. SOTA 2004 calls abs a million times a second, and spent a quarter of its time on the way to the JavaScript.
// Only those whose result is exact: sqrt or sin would follow the precision the program set, which these DLLs do not.
const code = (hex) => Uint8Array.from(hex.replace(/\s/g, '').match(/../g), (h) => parseInt(h, 16));

/** abs, labs: mov eax, [esp+4] ; cdq ; xor eax, edx ; sub eax, edx ; ret. */
export const ABS = { cdecl: true, x86: () => code('8b442404 99 33c2 2bc2 c3') };
/** fabs: fld qword [esp+4] ; fabs ; ret. */
export const FABS = { cdecl: true, x86: () => code('dd442404 d9e1 c3') };
/** _ftol: ST(0) stored as a dword, rounding toward zero, then popped and extended into EDX:EAX. What does not fit a dword
 *  (stored as 80000000h) is left on the stack and goes to the JavaScript. */
export const FTOL = { cdecl: true, x86: (at, stub) => {
  // sub esp, 8 ; the control word kept, and one that rounds toward zero ; fist dword ; the first one back ; eax ; jz the stub
  const b = code('83ec08 d93c24 668b0424 80cc0c 6689442402 d96c2402 db542404 d92c24 8b442404 83c408 3d00000080 0f8400000000 ddd8 99 c3');
  new DataView(b.buffer).setInt32(b.length - 8, stub - (at + b.length - 4), true);
  return b;
} };
