// arch.js — what MIRAGE-ANDROID's start (index.js) asks of the processor an application's libraries are built for:
// lib/x86's i386, in the MIRAGE-LINUX process the page made, or lib/x86_64's, in an x86-64 process of linux64
// (src/cpu64) made here. Each gives the library functions made in JavaScript their stubs and their traps, loads a
// library, calls into the program (guest.callThen, and `call` with arguments typed as JNI types them), starts a thread,
// and enters the main loop, a stub that traps into index.js's turn again and again.
import { loadSo, loadSo64 } from './elf.js';
import { together } from './heap.js';
import { hleDispatch, installHLE64 } from '../hle/index.js';
import { HLE_BASE } from '../hle/elfso.js';
import { pagedGuest } from '../hle/guest.js';
import { calls64 } from '../hle/call64.js';
import { ABI32, ABI64 } from './abi.js';
import { enableLinux64 } from '../cpu64/linux64.js';

const STACK_TOP = 0x30000000, STACK = 1 << 20, TLS_SEL = 0x3b;
const le = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
const f64 = (v) => [...new Uint32Array(new Float64Array([v]).buffer)], f32 = (v) => [new Uint32Array(new Float32Array([v]).buffer)[0]];
const FLOATING = new Set(['F', 'D']);

/** Whether `so` (a library's bytes) is an ELF64 one: lib/x86_64's. */
export const isElf64 = (so) => !!so && so.length > 4 && so[0] === 0x7f && so[1] === 0x45 && so[4] === 2;

/**
 * i386: the page's process as it is; a stub is `mov eax, id ; int 80h ; ret`, the arguments on the stack (hleDispatch);
 * a thread's TLS the descriptor GS selects, its word at 14h the stack protector's.
 */
export function arch32(lx, mc, backend) {
  const mem = mc.mem, cpu = mc.cpu;
  lx.prepareSpace();
  const table = [], x = hleDispatch(lx, mem, cpu, table, backend), guest = together(pagedGuest(lx, mem), lx);
  lx.lazy.push([STACK_TOP - STACK, STACK_TOP]); lx.mapRange(STACK_TOP - 0x4000, STACK_TOP, true);
  let at = 0, end = 0;
  const stub = (name, sig, fn) => {
    if (at + 8 > end) { at = lx.alloc(0x1000); end = at + 0x1000; }
    const v = (HLE_BASE + table.push({ name, sig, fn, lib: null }) - 1) >>> 0, p = at; at += 8;
    lx.wrBytes(p, Uint8Array.of(0xb8, ...le(v), 0xcd, 0x80, 0xc3)); return p;
  };
  return {
    abi: ABI32, word: 4, libDir: '/lib/x86', x, table, guest, stub,
    loadSo: (bytes, base, resolve) => loadSo(lx, bytes, base, resolve),
    /** `fn` called with `args`, each [JNI type, value] (a reference already a number); `ret` the JNI type it answers. */
    call: (fn, args, ret, then) => guest.callThen(fn, args.flatMap(([t, v]) => (t === 'D' ? f64(v) : t === 'F' ? f32(v) : t === 'J' ? [Number(BigInt.asUintN(32, v)), Number(BigInt.asUintN(32, v >> 32n))] : [v >>> 0])),
      FLOATING.has(ret) ? 'f64' : ret === 'J' ? 'i64' : ret === 'V' ? 'void' : 'i32', then),
    /** Code that calls fn(k) until it answers nonzero, then pthread_exit(0). */
    loopCode: (k, fn, exit) => Uint8Array.of(0x68, ...le(k), 0xb8, ...le(fn), 0xff, 0xd0, 0x83, 0xc4, 0x04, 0x85, 0xc0, 0x74, 0xed, 0x6a, 0x00, 0xb8, ...le(exit), 0xff, 0xd0),
    spawn: null,                                              // bionic's own (i386 code, lx.spawnThread)
    /** The main loop entered, `turn(x)` its step. */
    enter(turn, name) {
      const t = stub('android turn', '', turn), loop = lx.alloc(64); lx.wrBytes(loop, Uint8Array.of(0xb8, ...le(t), 0xff, 0xd0, 0xeb, 0xf7));   // mov eax, turn ; call eax ; jmp
      const tls = lx.alloc(0x1000); x.w32(tls, tls); x.w32(tls + 0x14, 0x5bd1e995);
      lx.setDesc(TLS_SEL >> 3, tls, 0xfff, 0xf2, 0x40);
      lx.enterUser(loop, STACK_TOP - 0x100, {});
      cpu.setSeg(5, TLS_SEL);
      lx.exe = name;
    },
  };
}

/**
 * x86-64: a process of its own, a small ELF64 program whose code is the main loop (`mov eax, turn ; syscall ; jmp`),
 * loaded first so that what follows is in its address space; stubs are elfso64's (installHLE64's table, System V's
 * registers), calls into the program call64's, a thread's TLS its FS base (bionic's: itself at 0, the stack protector's
 * word at 28h). `turn` is given at `enter`.
 */
export function arch64(lx, mc, backend) {
  const mem = mc.mem;
  if (!lx.x64) enableLinux64(lx, mc, { engine: 'rec' });
  const { x, table } = installHLE64(lx, mem, [], backend);
  let turned = () => 0;
  const id = table.push({ name: 'android turn', sig: '', fn: (y) => turned(y), lib: null }) - 1;
  const ENTRY = 0x400078, code = [0xb8, ...le((HLE_BASE + id) >>> 0), 0x0f, 0x05, 0xeb, 0xf7];
  const b = new Uint8Array(0x78 + code.length), dv = new DataView(b.buffer), u = (o, v) => dv.setUint32(o, v, true);
  b.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]); dv.setUint16(16, 2, true); dv.setUint16(18, 62, true); u(20, 1); u(24, ENTRY); u(32, 64);
  dv.setUint16(52, 64, true); dv.setUint16(54, 56, true); dv.setUint16(56, 1, true);
  u(64, 1); u(68, 5); u(80, 0x400000); u(88, 0x400000); u(96, b.length); u(104, b.length); u(112, 0x1000); b.set(code, 0x78);
  lx.load(b, ['app_process64'], []);
  const guest = { ...together(pagedGuest(lx, mem), lx), layout: 'lp64' };
  const place = (bytes) => { const p = guest.malloc(bytes.length); lx.wrBytes(p, Uint8Array.from(bytes)); return p; };
  const into = calls64(lx, { register: (name, fn) => table.push({ name, sig: '', fn: () => fn(), lib: null }) - 1, place });
  guest.callThen = (fn, args, ret, then) => into(fn, args, [], ret, then);
  const stub = (name, sig, fn) => x.entries(table.push({ name, sig, fn, lib: null }) - 1);
  const tlsOf = () => { const t = guest.malloc(0x100); guest.set32(t, t); guest.set32(t + 0x28, 0x5bd1e995); guest.set32(t + 0x2c, 0x1f2e3d4c); return t; };
  return {
    abi: ABI64, word: 8, libDir: '/lib/x86_64', x, table, guest, stub,
    loadSo: (bytes, base, resolve) => loadSo64(lx, bytes, base, resolve),
    call: (fn, args, ret, then) => into(fn, args.filter(([t]) => !FLOATING.has(t)).map(([t, v]) => (t === 'J' ? BigInt(v) : t === 'L' ? v >>> 0 : Number(v) | 0)),
      args.filter(([t]) => FLOATING.has(t)).map(([t, v]) => (t === 'F' ? { f32: v } : v)),
      ret === 'F' ? 'f32' : ret === 'D' ? 'f64' : ret === 'J' ? 'i64' : ret === 'V' ? 'void' : 'i32', then),
    // again: mov edi, k ; mov eax, fn ; call rax ; test eax, eax ; jz again ; xor edi, edi ; mov eax, exit ; call rax
    loopCode: (k, fn, exit) => Uint8Array.of(0xbf, ...le(k), 0xb8, ...le(fn), 0xff, 0xd0, 0x85, 0xc0, 0x74, 0xf0, 0x31, 0xff, 0xb8, ...le(exit), 0xff, 0xd0),
    /** pthread_create's thread: fn(arg) on a stack of `size`, then pthread_exit with what it answers; its tid. */
    spawn: (fn, arg, stack, size, exit) => {
      // mov edi, arg ; mov eax, fn ; call rax ; mov rdi, rax ; mov eax, exit ; call rax
      const at = place([0xbf, ...le(arg), 0xb8, ...le(fn), 0xff, 0xd0, 0x48, 0x89, 0xc7, 0xb8, ...le(exit), 0xff, 0xd0]);
      let sp = stack + size - 64; sp -= sp % 16;
      return lx.x64.spawnThread({ rip: at, rsp: sp, fsBase: tlsOf() });
    },
    enter(turn, name) { turned = turn; lx.x64.cpu.fsBase = tlsOf(); lx.exe = name; },
  };
}
