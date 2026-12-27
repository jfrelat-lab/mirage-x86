// guest.js — the guest interface of PRISM's environment modules (vendor/prism docs/ARCHITECTURE.md,
// "Environment modules written once") over a Linux process of MIRAGE: PRISM's counterpart over its flat
// memory is vendor/prism/src/runtime/guest.js. A module given this one (M.guest, src/hle/prism-gl.js
// prismM) reads and writes the program's pages directly, not through a Proxy a byte at a time.
//
//  - a write tells the recompiler when it reaches a page it holds translated code for;
//  - view() is the program's own bytes when their frames follow each other, else null;
//  - malloc() is an arena in the process's address space, one per page map (execve and fork make another);
//  - callThen() enters the program's function and runs `then` when it returns: no CPU run is nested, so
//    signals, the scheduler and the callee's own system calls go on as usual.
import { HLE_BASE } from './elfso.js';
import { guestMemory } from './memory.js';

const PAGE = 0x1000;
/** What a module's call answers when it waits: the call is made again from its start (lx.BLOCK) once input comes. */
export const WAIT = -0x424c4b;
/** A module's answer as a trap's: WAIT is lx.BLOCK, a number EAX, anything else a void function's. */
export const answer = (lx, r) => (r === WAIT ? lx.BLOCK : typeof r === 'number' ? r >>> 0 : undefined);

const le32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];

export function pagedGuest(lx, mem) {
  const m = guestMemory(lx, mem), u8 = mem.u8, dv = mem.dv || new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tmp = new DataView(new ArrayBuffer(8));
  const touched = (p, n) => { if (mem.codePage[p >>> 12]) mem._dirty(p, n); };
  const set8 = (p, v) => { p >>>= 0; const a = lx.phys(p); if (a >= 0) { u8[a] = v; touched(p, 1); } };
  const set16 = (p, v) => {
    p >>>= 0;
    if ((p & 0xfff) === 0xfff) { set8(p, v); set8(p + 1, v >>> 8); return; }
    const a = lx.phys(p); if (a >= 0) { dv.setUint16(a, v, true); touched(p, 2); }
  };
  const set32 = (p, v) => {
    p >>>= 0;
    if ((p & 0xfff) > 0xffc) { for (let i = 0; i < 4; i++) set8(p + i, v >>> (8 * i)); return; }
    const a = lx.phys(p); if (a >= 0) { dv.setUint32(a, v >>> 0, true); touched(p, 4); }
  };
  /** Each page's part of [p, p + n): f(physical address or -1, linear address, offset, length). */
  const pages = (p, n, f) => {
    for (let i = 0; i < n;) {
      const q = (p + i) >>> 0, take = Math.min(n - i, PAGE - (q & 0xfff));
      f(lx.phys(q), q, i, take); i += take;
    }
  };
  const copyOut = (p, b) => pages(p, b.length, (a, q, i, n) => { if (a >= 0) { u8.set(n === b.length ? b : b.subarray(i, i + n), a); touched(q, n); } });
  const fill = (p, n, v) => pages(p, n, (a, q, i, k) => { if (a >= 0) { u8.fill(v, a, a + k); touched(q, k); } });

  // ---- memory for what a library hands its caller ----
  const spaces = new WeakMap();                               // page map -> { at, end, size: address -> bytes, free: bytes -> addresses, big: large blocks freed, kept, code }
  const space = () => { let s = spaces.get(lx.pages); if (!s) spaces.set(lx.pages, s = { at: 0, end: 0, size: new Map(), free: new Map(), big: [], kept: 0, code: new Map() }); return s; };
  // A large block has pages of its own (lx.alloc). Freed, the last few megabytes are kept, for a caller that asks for
  // the same size at each frame; older ones go back to the machine. Kept by exact size for ever, the vertex buffers of
  // Craft's terrain, no two alike, filled the machine's memory in 42 seconds.
  const BIG = 0x10000, KEEP = 4 << 20;
  const malloc = (n) => {
    n = (Math.max(1, n) + 15) & ~15;
    const s = space(), back = s.free.get(n), i = n >= BIG ? s.big.findIndex((b) => b.n === n) : -1;
    let p;
    if (i >= 0) { p = s.big.splice(i, 1)[0].p; s.kept -= n; fill(p, n, 0); }
    else if (back && back.length) { p = back.pop(); fill(p, n, 0); }
    else if (n >= BIG) p = lx.alloc(n);
    else { if (s.at + n > s.end) { s.at = lx.alloc(0x10000); s.end = s.at + 0x10000; } p = s.at; s.at += n; }
    s.size.set(p, n);
    return p;
  };
  // An address malloc did not give (the program's own, another library's) is left alone.
  const free = (p) => {
    const s = space(), n = s.size.get(p);
    if (n === undefined) return;
    s.size.delete(p);
    if (n >= BIG) {
      s.big.push({ p, n }); s.kept += n;
      while (s.kept > KEEP) { const b = s.big.shift(); s.kept -= b.n; lx.release(b.p, b.p + b.n); }
      return;
    }
    const l = s.free.get(n); if (l) l.push(p); else s.free.set(n, [p]);
  };
  /** Code made in the process once per address space: `key`'s, its bytes `make()`'s. */
  const code = (key, make) => { const s = space(); if (!s.code.has(key)) { const b = Uint8Array.from(make()), p = malloc(b.length); copyOut(p, b); s.code.set(key, p); } return s.code.get(key); };
  const strings = new WeakMap();

  // ---- calls into the program ----
  const ids = new Map();
  const idOf = (key, name, sig, fn) => { if (!ids.has(key)) ids.set(key, lx.hleTable.push({ name, sig, fn, lib: null }) - 1); return ids.get(key); };
  // The calls under way, by process: { base (the arguments' address), sp, eip, id, ret, then }.
  const calls = new Map();
  // `push eax ; mov eax, id ; int 80h`: where the program's function returns to; never left by falling through.
  const returned = () => {
    const cpu = mem.cpu, sp = cpu.reg[4] >>> 0, list = calls.get(lx.pid) || [];
    let i = list.length - 1;
    while (i >= 0 && list[i].base !== sp + 4) i--;
    if (i < 0) throw new Error('hle: a function called by a library returned to no call of it');
    const c = list[i], v = c.ret === 'i32' ? m.r32(sp) | 0 : c.ret === 'i64' ? (BigInt(cpu.reg[2] | 0) << 32n) | BigInt(m.r32(sp)) : c.ret === 'f64' ? cpu.fst[cpu.ftop] : undefined;
    if (c.ret === 'f64') { cpu.focc[cpu.ftop] = 0; cpu.ftop = (cpu.ftop + 1) & 7; }
    list.length = i;                                          // and those a longjmp left
    if (!i) calls.delete(lx.pid);
    // As at the library call's own trap: what `then` answers is that call's, a wait makes it again.
    cpu.reg[4] = c.sp; cpu.eip = c.eip; cpu.reg[0] = c.id;
    const r = c.then(v); return r && typeof r === 'object' ? r : answer(lx, r);   // { st0 }, { eax, edx }: as the library's own call
  };
  const callThen = (fn, args, ret, then) => {
    if (!lx.hleTable) throw new Error('hle: a library calls the program back: i386 programs only');
    const cpu = mem.cpu, id = idOf('returned', 'hle callback return', '', returned);
    const back = code('returned', () => [0x50, 0xb8, ...le32((HLE_BASE + id) >>> 0), 0xcd, 0x80]);
    const sp = cpu.reg[4] >>> 0, base = ((sp - 4 * args.length) & ~15) >>> 0;
    args.forEach((v, i) => set32(base + 4 * i, v));
    set32(base - 4, back);
    if (!calls.has(lx.pid)) calls.set(lx.pid, []);
    calls.get(lx.pid).push({ base, sp, eip: cpu.eip, id: cpu.reg[0], ret, then });
    cpu.reg[4] = base - 4; cpu.eip = fn >>> 0;
    return undefined;
  };

  const g = {
    layout: 'i386', flat: null,
    // The running address space: the process's page map, new at fork and execve (what a module keeps for it: PRISM's perSpace).
    space: () => lx.pages,
    get8: m.r8, get16: m.r16, get32: m.r32,
    gets8: (p) => (m.r8(p) << 24) >> 24, gets16: (p) => (m.r16(p) << 16) >> 16, gets32: (p) => m.r32(p) | 0,
    getf32: m.f32, getf64: m.f64,
    get64: (p) => BigInt(m.r32(p)) | (BigInt(m.r32(p + 4)) << 32n),
    set8, set16, set32,
    setf32: (p, v) => { tmp.setFloat32(0, v, true); set32(p, tmp.getUint32(0, true)); },
    setf64: (p, v) => { tmp.setFloat64(0, v, true); const hi = tmp.getUint32(4, true); set32(p, tmp.getUint32(0, true)); set32(p + 4, hi); },
    set64: (p, v) => { const b = BigInt.asUintN(64, BigInt(v)); set32(p, Number(b & 0xffffffffn)); set32(p + 4, Number(b >> 32n)); },
    cstr: (p, max = 1 << 20) => m.str(p, max),
    copyIn: m.bytes, copyOut, fill,
    move: (to, from, n) => copyOut(to, m.bytes(from, n)),
    view(p, n) {
      const a = lx.phys(p >>> 0);
      if (a < 0) return null;
      for (let i = PAGE - (p & 0xfff); i < n; i += PAGE) if (lx.phys((p + i) >>> 0) !== a + i) return null;
      return u8.subarray(a, a + n);
    },
    malloc, calloc: (n, size) => malloc(n * size), free,
    string(text) {
      let s = strings.get(lx.pages); if (!s) strings.set(lx.pages, s = new Map());
      if (!s.has(text)) { const b = new TextEncoder().encode(`${text}\0`), p = malloc(b.length); copyOut(p, b); s.set(text, p); }
      return s.get(text);
    },
    callThen,
    /** Code the program can call that runs `impl` with its integer arguments: `mov eax, id ; int 80h ; ret`. */
    entry(name, impl) {
      const id = idOf(`entry ${name}`, name, 'u'.repeat(12), (x, ...a) => answer(lx, impl(...a)));
      return code(`entry ${name}`, () => [0xb8, ...le32((HLE_BASE + id) >>> 0), 0xcd, 0x80, 0xc3]);
    },
    now: () => lx.mono() * 1000,
    wait: () => WAIT,
  };
  return g;
}
