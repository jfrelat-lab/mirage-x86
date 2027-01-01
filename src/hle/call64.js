// call64.js — calls from JavaScript into an x86-64 program, as guest.js's callThen does for i386: from the trap of a library
// function made in JavaScript (lx.hle64, src/cpu64/linux64.js), the program's function is entered with System V's
// arguments (RDI RSI RDX RCX R8 R9, XMM0 to XMM7), and `then` runs with what it returns. What `then` answers is the
// trap's own: a number, { xmm }, { xmmf }, undefined (the call's stub number left in RAX) or lx.BLOCK (the library call
// made again). No CPU run is nested: the program's own system calls, waits and threads go on as usual meanwhile.
import { HLE_BASE } from './elfso.js';

const INT = [7, 6, 2, 1, 8, 9];

/**
 * `register(name, fn)`: the id of a trap answered by `fn()` (in lx.hle64's table); `place(bytes)`: the address of code put in
 * the process. Returns callThen(fn, ints, floats, ret, then), called from a trap (a float argument `{ f32: v }`, a
 * double a number): `ret` 'void', 'i32', 'u32', 'i64'
 * (a BigInt), 'f32' or 'f64'; at most six integers and eight floating arguments.
 */
export function calls64(lx, { register, place }) {
  const calls = new Map();
  let back = 0;
  const w64 = (p, v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt.asUintN(64, BigInt(v)), true); lx.wrBytes(p, b); };
  // Where the program's function returns to: `push rax ; mov eax, id ; syscall` (RAX, what it returns, kept at [RSP]), never
  // left by falling through.
  const returned = () => {
    const c = lx.x64.cpu, sp = c.get64(4), list = calls.get(lx.pid) || [], b = lx.rdBytes(sp, 8), rax = new DataView(b.buffer, b.byteOffset, 8);
    let i = list.length - 1;
    while (i >= 0 && list[i].base !== sp) i--;
    if (i < 0) throw new Error('hle: a function called by a library returned to no call of it');
    const k = list[i], v = k.ret === 'i32' ? rax.getInt32(0, true) : k.ret === 'u32' ? rax.getUint32(0, true) : k.ret === 'i64' ? rax.getBigInt64(0, true) : k.ret === 'f64' ? c.xf64[0] : k.ret === 'f32' ? c.xf32[0] : undefined;
    list.length = i;                                          // and those a longjmp left
    if (!i) calls.delete(lx.pid);
    // Back at the library call's own trap: RSP and RIP as they were, RAX its number (what a wait makes again).
    c.set64(4, k.sp); c.rip = k.rip; c.set64(0, k.rax);
    const r = k.then(v);
    return r === undefined ? k.rax : r;
  };
  const id = register('hle callback return', returned);
  return (fn, ints = [], floats = [], ret = 'void', then = () => undefined) => {
    if (ints.length > 6 || floats.length > 8) throw new Error('hle: a call into the program with its arguments on the stack is not made yet');
    const c = lx.x64.cpu, v = (HLE_BASE + id) >>> 0;
    back ||= place([0x50, 0xb8, v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24, 0x0f, 0x05, 0xcc]);
    const sp = c.get64(4);
    let base = sp - 128;                                      // below the caller's red zone
    base -= base % 16; base -= 8;                             // as after a CALL: RSP + 8 aligned to 16
    w64(base, back);
    if (!calls.has(lx.pid)) calls.set(lx.pid, []);
    calls.get(lx.pid).push({ base, sp, rip: c.rip, rax: c.get64(0), ret, then });
    ints.forEach((a, i) => { if (typeof a !== 'bigint') { c.set64(INT[i], a); return; } const b = BigInt.asUintN(64, a); c.rl[INT[i]] = Number(b & 0xffffffffn) | 0; c.rh[INT[i]] = Number(b >> 32n) | 0; });
    floats.forEach((f, i) => { if (typeof f === 'object') { c.xf64[2 * i] = 0; c.xf32[4 * i] = f.f32; } else c.xf64[2 * i] = f; c.xf64[2 * i + 1] = 0; });
    c.set64(0, floats.length);                                // AL: the vector registers a variadic callee reads
    c.set64(4, base); c.rip = fn;
    return lx.x64.KEEP;
  };
}
