// cpu64/cpu.js — an x86-64 user-mode CPU: the register file and an interpreter over decode.js's
// op records. No BigInt: each 64-bit register is two int32 halves, rl[n] (bits 0-31) and rh[n]
// (bits 32-63), and the arithmetic is alu.js's. RIP is a plain number (user addresses are below
// 2^47). RFLAGS is computed eagerly after each instruction.
//
// It is separate from src/cpu.js on purpose: long mode changes the register width, the decoder
// (REX, RIP-relative, the removed opcodes), the stack width and the rules for partial-register
// writes (a 32-bit write zero-extends), so sharing the 32-bit core would cost both of them.
//
// Memory is anything with r8/r16/r32/w8/w16/w32 taking a number address (see memory.js).

import { decode, K, STR, SYS } from './decode.js';
import { initXmm, execSSE } from './sse.js';
import { execMMX } from './mmx.js';
import { execX87Full, x87Regs } from './x87.js';
import { execX87Double, x87Regs as x87RegsDouble } from './x87d.js';
import { Rec64 } from './rec.js';
import { CPUID1_ECX } from '../cpuid.js';
import { crc32c, popcnt } from './sse42.js';
import {
  out, alu, add, sub, shift, shiftd, szp, mulU32, mulS32, mulU64, mulS64, divide,
  bsf32, bsr32, bswap32, CF, PF, AF, ZF, SF, DF, OF, ARITH,
} from './alu.js';

const TWO32 = 4294967296;
const MXCSR_MASK = 0xffff;                  // FXSAVE's MXCSR_MASK: every bit LDMXCSR accepts (DAZ included)

/** An exception the guest raised: vector 0 #DE, 6 #UD, 13 #GP (14 #PF comes from memory). */
export class CpuFault extends Error {
  constructor(vector, rip, why) {
    super(`#${['DE', , , , , , 'UD', , , , , , , 'GP'][vector] || vector} at 0x${rip.toString(16)}${why ? ': ' + why : ''}`);
    this.vector = vector; this.rip = rip;
  }
}

export const REG_NAMES = ['rax', 'rcx', 'rdx', 'rbx', 'rsp', 'rbp', 'rsi', 'rdi',
  'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15'];

/**
 * CPUID.1:EDX, and AT_HWCAP: only what cpu64 implements, by src/cpu.js's rule -- FPU (0), TSC (4, RDTSC),
 * CX8 (8, CMPXCHG8B), CMOV (15), CLFSH (19, its line of 64 bytes in EBX), MMX (23), FXSR (24, FXSAVE/FXRSTOR), SSE (25), SSE2 (26): the x86-64
 * baseline, which glibc's ld.so checks before it loads a library marked for it ("CPU ISA level is lower
 * than required"). CMPXCHG16B is implemented but CX16 (leaf 1 ECX) not claimed.
 */
export const CPUID1_EDX = 0x07888111;
/**
 * CPUID.1:ECX: SSE3 (0), SSSE3 (9), SSE4.1 (19) -- each whole (sse4.js; SSE3's FISTTP is the x87's). Not
 * SSE4.2, POPCNT, CX16 (CMPXCHG16B is there, the bit is not claimed) or anything later.
 */
export { CPUID1_ECX } from '../cpuid.js';

// How much of other processes' code is kept (sharedPage): programs with other bytes in one page, and pages in all.
const VARIANTS = 8, SHARED = 4096;

export class CPU64 {
  /**
   * `opts.x87`: 'exact' (the default: 80-bit extended precision in soft-float, x87.js) or 'double'
   * (registers are JavaScript doubles, as the 32-bit core's FPU, x87d.js). Chosen here, once: the
   * instruction calls whichever `execX87` this CPU was given.
   * `opts.engine`: 'interp' (the default, this file) or 'rec' (rec.js: blocks compiled to JavaScript,
   * the interpreter as their fallback). Chosen here, once: `run` is the one this CPU was given.
   */
  constructor(mem, opts = {}) {
    this.mem = mem;
    this.x87 = opts.x87 === 'double' ? 'double' : 'exact';
    this.execX87 = this.x87 === 'exact' ? execX87Full : execX87Double;
    this.x87Regs = this.x87 === 'exact' ? x87Regs : x87RegsDouble;
    this.vendor = opts.vendor || 'MIRAGE      ';   // CPUID leaf 0's twelve bytes
    this.fpr = new Float64Array(8);      // the double model's registers, physical order (unused when exact)
    this.rl = new Int32Array(16);
    this.rh = new Int32Array(16);
    this.rip = 0;
    this.flags = 0x202;
    this.fsBase = 0; this.gsBase = 0;
    this.h = 0;                          // high half of the last 64-bit read (getReg/getE/rd)
    this.instret = 0;
    this.ran = 0;                        // retired in the current run, not yet in instret: system mode's RDTSC
    this.onSyscall = null;               // (cpu) => void; SYSCALL is #UD without it
    this.cache = new Map();              // decoded ops by address
    this.useCache = true;
    this.share = opts.share ?? null;     // the machine's: code decoded by one process, for the next ones (sharedPage)
    this.mine = new Map();               // page -> its record in `share`; null once a store has changed the page
    // Self-modifying code: the pages holding decoded instructions, and the range they span, so a
    // store outside it costs two comparisons; a store inside a decoded page drops that page's ops.
    this.codeGen = 0;                    // counts the times decoded ops were dropped (rec.js slow)
    this.epoch = 0;                      // system.js: bumped by each CR3 load; see lowOk
    this.codePages = new Map();          // page number -> addresses of the ops decoded in it
    this.codeLo = Infinity; this.codeHi = -Infinity;
    initXmm(this);                       // XMM0-15 and MXCSR (sse.js)
    this.engine = opts.engine === 'rec' ? 'rec' : 'interp';
    this.rec = null;
    if (this.engine === 'rec') { this.rec = new Rec64(this, { hot: opts.hot, region: opts.region, code: opts.code, heat: opts.heat }); this.run = (until, max) => this.rec.run(until, max); }
  }

  /** Raise an exception (used by sse.js). */
  fault(vector, op, why) { throw new CpuFault(vector, op.addr, why); }

  // ---- register file ----

  /** Get a whole register as a number (exact below 2^53; negative for the upper half). */
  get64(n) { return this.rh[n] * TWO32 + (this.rl[n] >>> 0); }
  /** Set a whole register from a number in [-2^63, 2^64), exact as a double. */
  set64(n, v) { this.rl[n] = v | 0; this.rh[n] = Math.floor(v / TWO32) | 0; }

  getReg(n, sz) {
    switch (sz) {
      case 64: this.h = this.rh[n]; return this.rl[n];
      case 32: this.h = 0; return this.rl[n];
      case 16: this.h = 0; return this.rl[n] & 0xffff;
      default: this.h = 0; return n < 16 ? this.rl[n] & 0xff : (this.rl[n - 16] >> 8) & 0xff;
    }
  }
  setReg(n, sz, lo, hi) {
    switch (sz) {
      case 64: this.rl[n] = lo; this.rh[n] = hi; return;
      case 32: this.rl[n] = lo; this.rh[n] = 0; return;            // a 32-bit write zero-extends
      case 16: this.rl[n] = (this.rl[n] & ~0xffff) | (lo & 0xffff); return;
      default:
        if (n < 16) this.rl[n] = (this.rl[n] & ~0xff) | (lo & 0xff);
        else this.rl[n - 16] = (this.rl[n - 16] & ~0xff00) | ((lo & 0xff) << 8);
    }
  }

  // ---- memory ----

  rd(a, sz) {
    const m = this.mem;
    switch (sz) {
      case 64: { const l = m.r32(a); this.h = m.r32(a + 4); return l; }
      case 32: this.h = 0; return m.r32(a);
      case 16: this.h = 0; return m.r16(a);
      default: this.h = 0; return m.r8(a);
    }
  }
  wr(a, sz, lo, hi) {
    const m = this.mem;
    // A page with decoded code has no slot in linux64.js's write TLB: with one, an aligned dword or qword needs no look at the code.
    if (m.tlbW !== undefined && sz >= 32 && (a & 7) === 0 && a >= 0 && a < TWO32 && m.tlbW[a >>> 12] !== 0) { m.w32(a, lo); if (sz === 64) m.w32(a + 4, hi); return; }
    if (a < this.codeHi && a + 8 > this.codeLo) this.smc(a, sz >> 3);
    switch (sz) {
      case 64: m.w32(a, lo); m.w32(a + 4, hi); return;
      case 32: m.w32(a, lo); return;
      case 16: m.w16(a, lo); return;
      default: m.w8(a, lo);
    }
  }

  /** Effective address of op's memory operand, as a number (segment base included). */
  ea(op) {
    let a;
    if (op.abs) a = op.disp;
    else {
      let s = op.disp >>> 0, h = op.disp >> 31;
      if (op.base >= 0) { s += this.rl[op.base] >>> 0; h += this.rh[op.base]; }
      if (op.idx >= 0) { const m = 1 << op.sc; s += (this.rl[op.idx] >>> 0) * m; h += this.rh[op.idx] * m; }
      const c = Math.floor(s / TWO32), l = s - c * TWO32;      // not %, which is fmod's call on doubles
      a = op.a32 ? l : ((h + c) | 0) * TWO32 + l;
    }
    if (op.seg) a += op.seg === 4 ? this.fsBase : this.gsBase;
    return a;
  }
  /** LEA: the effective address as a pair (lo returned, hi in this.h), no segment. */
  eaPair(op) {
    if (op.abs) { this.h = op.a32 ? 0 : Math.floor(op.disp / TWO32) | 0; return op.disp | 0; }
    let s = op.disp >>> 0, h = op.disp >> 31;
    if (op.base >= 0) { s += this.rl[op.base] >>> 0; h += this.rh[op.base]; }
    if (op.idx >= 0) { const m = 1 << op.sc; s += (this.rl[op.idx] >>> 0) * m; h += this.rh[op.idx] * m; }
    this.h = op.a32 ? 0 : (h + Math.floor(s / TWO32)) | 0;
    return s | 0;
  }

  /** The r/m operand: register or memory at `a` (computed once by the caller for RMW). */
  getE(op, a, sz) { return op.mem ? this.rd(a, sz) : this.getReg(op.rm, sz); }
  setE(op, a, sz, lo, hi) { if (op.mem) this.wr(a, sz, lo, hi); else this.setReg(op.rm, sz, lo, hi); }

  // ---- stack ----

  push(sz, lo, hi) {
    const n = sz >> 3;
    const sp = this.get64(4) - n;
    this.wr(sp, sz, lo, hi);
    this.set64(4, sp);
  }
  pop(sz) {
    const sp = this.get64(4);
    const v = this.rd(sp, sz);
    this.set64(4, sp + (sz >> 3));
    return v;
  }

  // ---- flags ----

  setArith(f) { this.flags = (this.flags & ~ARITH) | f; }
  cond(cc) {
    const f = this.flags;
    let r;
    switch (cc >> 1) {
      case 0: r = f & OF; break;
      case 1: r = f & CF; break;
      case 2: r = f & ZF; break;
      case 3: r = f & (CF | ZF); break;
      case 4: r = f & SF; break;
      case 5: r = f & PF; break;
      case 6: r = !(f & SF) !== !(f & OF); break;
      default: r = (f & ZF) || (!(f & SF) !== !(f & OF)); break;
    }
    return (cc & 1) ? !r : !!r;
  }

  // ---- execution ----

  /** Forget every decoded instruction (after a loader writes code behind the CPU's back: the
   *  CPU's own stores are seen by smc()). */
  /** A lower-half page's code still the code of the frame it was decoded from (system.js's); in user mode the
   *  address space never changes and `epoch` stays 0. */
  lowOk(p) { return true; }

  /**
   * What the machine's processes decoded in page p while it held the bytes it holds now: { w, ops, lists }, w the
   * bytes, ops by address, lists the whole cold blocks (rec.js adopt). Null when the page is not to be shared. A shell
   * starts the same few programs over and over, each in an address space of its own: a quarter of their time went to
   * decoding. The page is held from here on: `mine` must hear of stores.
   */
  sharedPage(p) {
    let s = this.mine.get(p);
    if (s !== undefined) return s;
    const w = this.mem.i32; let o;
    try { o = this.mem.p(p * 4096, false) >> 2; } catch { return null; }        // the fetch will fault, at its own address
    let l = this.share.get(p);
    if (l === undefined) this.share.set(p, l = []);
    s = l.find((x) => { const y = x.w; for (let i = 0; i < 1024; i++) if (y[i] !== w[o + i]) return false; return true; });
    if (s === undefined) {
      if ((this.share.kept = (this.share.kept ?? 0) + 1) > SHARED) { this.share.clear(); this.share.kept = 1; this.share.set(p, l = []); }
      s = { w: w.slice(o, o + 1024), ops: new Map(), lists: new Map() };
      l.unshift(s); if (l.length > VARIANTS) l.pop();
    }
    this.mine.set(p, s); this.hold(p);
    return s;
  }

  /** Page p holds code: a store there is to be seen. Gives the list of what was decoded in it. */
  hold(p) {
    let list = this.codePages.get(p);
    if (list !== undefined) return list;
    this.codePages.set(p, list = []); if (this.mem.code === this.codePages) this.mem.noWrite(p);
    if (p * 4096 < this.codeLo) this.codeLo = p * 4096;
    if ((p + 1) * 4096 > this.codeHi) this.codeHi = (p + 1) * 4096;
    return list;
  }

  flushCode() { this.mine.clear(); this.codeGen++; this.cache.clear(); this.codePages.clear(); this.codeLo = Infinity; this.codeHi = -Infinity; if (this.rec) this.rec.reset(); }

  /** A store of n bytes at a hit the decoded range: drop the ops of the page(s) it touches. */
  smc(a, n) {
    const p0 = Math.floor(a / 4096), p1 = Math.floor((a + n - 1) / 4096);
    for (let p = p0; p <= p1; p++) {
      const list = this.codePages.get(p);
      if (list === undefined) continue;
      for (let i = 0; i < list.length; i++) this.cache.delete(list[i]);
      this.codePages.delete(p); this.codeGen++;
      if (this.share !== null) this.mine.set(p, null);
    }
  }

  fetch(a) {
    if (!this.useCache) return decode(this.mem, a);
    let op = this.cache.get(a);
    if (op === undefined) {
      // Shared if the longest instruction there would end in its page.
      const p0 = Math.floor(a / 4096), s = this.share !== null && a - p0 * 4096 <= 4081 ? this.sharedPage(p0) : null;
      if (s !== null) op = s.ops.get(a);
      if (op === undefined) { op = decode(this.mem, a); if (s !== null) s.ops.set(a, op); }
      this.cache.set(a, op);
      const p1 = Math.floor((a + op.len - 1) / 4096);
      for (let p = p0; p <= p1; p++) this.hold(p).push(a);
    }
    return op;
  }

  step() {
    const op = this.fetch(this.rip);
    this.rip = this.exec(op);
    this.instret++;
  }

  /** Run until RIP reaches `until` or `max` instructions have retired; returns the count. (With the
   *  recompiler, `run` is rec.js's; this one stays as `interpRun`, its fallback.) */
  run(until, max = Infinity) {
    let n = 0;
    while (this.rip !== until && n < max) {
      const op = this.fetch(this.rip);
      this.ran = n;
      this.rip = this.exec(op);
      n++;
    }
    this.instret += n; this.ran = 0;
    return n;
  }

  /** Execute one decoded instruction; returns the next RIP. A fault throws with RIP unchanged. */
  exec(op) {
    const sz = op.sz;
    let next = op.next;
    switch (op.k) {
      case K.ALU_EG: {
        const a = op.mem ? this.ea(op) : 0;
        const dl = this.getE(op, a, sz), dh = this.h;
        const sl = this.getReg(op.reg, sz), sh = this.h;
        const r = alu(op.sub, sz, dl, dh, sl, sh, this.flags & CF);
        this.setArith(out.f);
        if (op.sub !== 7) this.setE(op, a, sz, r, out.h);
        break;
      }
      case K.ALU_GE: {
        const sl = this.getE(op, op.mem ? this.ea(op) : 0, sz), sh = this.h;
        const dl = this.getReg(op.reg, sz), dh = this.h;
        const r = alu(op.sub, sz, dl, dh, sl, sh, this.flags & CF);
        this.setArith(out.f);
        if (op.sub !== 7) this.setReg(op.reg, sz, r, out.h);
        break;
      }
      case K.ALU_EI: {
        const a = op.mem ? this.ea(op) : 0;
        const dl = this.getE(op, a, sz), dh = this.h;
        const r = alu(op.sub, sz, dl, dh, op.imm, op.immHi, this.flags & CF);
        this.setArith(out.f);
        if (op.sub !== 7) this.setE(op, a, sz, r, out.h);
        break;
      }
      case K.TEST_EG: {
        const dl = this.getE(op, op.mem ? this.ea(op) : 0, sz), dh = this.h;
        const sl = this.getReg(op.reg, sz), sh = this.h;
        alu(4, sz, dl, dh, sl, sh, 0);
        this.setArith(out.f);
        break;
      }
      case K.TEST_EI: {
        const dl = this.getE(op, op.mem ? this.ea(op) : 0, sz), dh = this.h;
        alu(4, sz, dl, dh, op.imm, op.immHi, 0);
        this.setArith(out.f);
        break;
      }
      case K.MOV_EG: {
        const l = this.getReg(op.reg, sz), h = this.h;
        this.setE(op, op.mem ? this.ea(op) : 0, sz, l, h);
        break;
      }
      case K.MOV_GE: {
        const l = this.getE(op, op.mem ? this.ea(op) : 0, sz);
        this.setReg(op.reg, sz, l, this.h);
        break;
      }
      case K.MOV_EI:
        this.setE(op, op.mem ? this.ea(op) : 0, sz, op.imm, op.immHi);
        break;
      case K.MOV_MOFFS: {
        const a = this.ea(op);
        if (op.sub === 0) { const l = this.rd(a, sz); this.setReg(0, sz, l, this.h); }
        else { const l = this.getReg(0, sz); this.wr(a, sz, l, this.h); }
        break;
      }
      case K.LEA: {
        const l = this.eaPair(op);
        this.setReg(op.reg, sz, l, this.h);
        break;
      }
      case K.XCHG: {
        const a = op.mem ? this.ea(op) : 0;
        const el = this.getE(op, a, sz), eh = this.h;
        const gl = this.getReg(op.reg, sz), gh = this.h;
        this.setE(op, a, sz, gl, gh);
        this.setReg(op.reg, sz, el, eh);
        break;
      }
      case K.MOVZX: case K.MOVSX: case K.MOVSXD: {
        const ss = op.k === K.MOVSXD ? Math.min(32, sz) : op.ssz;
        let v = this.getE(op, op.mem ? this.ea(op) : 0, ss);
        if (op.k !== K.MOVZX) v = ss === 8 ? (v << 24) >> 24 : ss === 16 ? (v << 16) >> 16 : v;
        this.setReg(op.reg, sz, v, v >> 31);
        break;
      }
      case K.PUSH_E: {
        const l = this.getE(op, op.mem ? this.ea(op) : 0, sz);
        this.push(sz, l, this.h);
        break;
      }
      case K.PUSH_I: this.push(sz, op.imm, op.immHi); break;
      case K.POP_E: {
        const l = this.pop(sz), h = this.h;
        this.setE(op, op.mem ? this.ea(op) : 0, sz, l, h);    // the address is computed after RSP moved
        break;
      }
      case K.INCDEC: {
        const a = op.mem ? this.ea(op) : 0;
        const l = this.getE(op, a, sz), h = this.h;
        const r = op.sub === 0 ? add(sz, l, h, 1, 0, 0) : sub(sz, l, h, 1, 0, 0);
        this.flags = (this.flags & ~ARITH) | (out.f & ~CF) | (this.flags & CF);
        this.setE(op, a, sz, r, out.h);
        break;
      }
      case K.NOT: {
        const a = op.mem ? this.ea(op) : 0;
        const l = this.getE(op, a, sz), h = this.h;
        this.setE(op, a, sz, ~l, ~h);
        break;
      }
      case K.NEG: {
        const a = op.mem ? this.ea(op) : 0;
        const l = this.getE(op, a, sz), h = this.h;
        const r = sub(sz, 0, 0, l, h, 0);
        this.setArith(out.f);
        this.setE(op, a, sz, r, out.h);
        break;
      }
      case K.MUL: case K.IMUL1: this.mul1(op, this.getE(op, op.mem ? this.ea(op) : 0, sz), this.h); break;
      case K.DIV: case K.IDIV: this.div(op, this.getE(op, op.mem ? this.ea(op) : 0, sz), this.h); break;
      case K.IMUL_GE: case K.IMUL_GEI: {
        const sl = this.getE(op, op.mem ? this.ea(op) : 0, sz), sh = this.h;
        let bl, bh;
        if (op.k === K.IMUL_GEI) { bl = op.imm; bh = op.immHi; } else { bl = this.getReg(op.reg, sz); bh = this.h; }
        this.imul2(op, sl, sh, bl, bh);
        break;
      }
      case K.SHIFT: {
        const a = op.mem ? this.ea(op) : 0;
        const l = this.getE(op, a, sz), h = this.h;
        const c = (op.cnt < 0 ? this.rl[1] : op.cnt) & (sz === 64 ? 63 : 31);
        const r = shift(op.sub, sz, l, h, c, this.flags);
        this.flags = out.f;
        this.setE(op, a, sz, r, out.h);                       // a count of 0 still writes: SHL EAX,0 zero-extends
        break;
      }
      case K.SHLD: case K.SHRD: {
        const a = op.mem ? this.ea(op) : 0;
        const dl = this.getE(op, a, sz), dh = this.h;
        const sl = this.getReg(op.reg, sz), sh = this.h;
        const c = (op.cnt < 0 ? this.rl[1] : op.cnt) & (sz === 64 ? 63 : 31);
        const r = shiftd(op.k === K.SHLD, sz, dl, dh, sl, sh, c, this.flags);
        this.flags = out.f;
        this.setE(op, a, sz, r, out.h);
        break;
      }
      case K.JCC: if (this.cond(op.cc)) next = op.target; break;
      case K.JMP: next = op.target; break;
      case K.JMP_E: { const l = this.getE(op, op.mem ? this.ea(op) : 0, 64); next = this.h * TWO32 + (l >>> 0); break; }
      case K.CALL: this.push(64, next | 0, Math.floor(next / TWO32)); next = op.target; break;
      case K.CALL_E: {
        const l = this.getE(op, op.mem ? this.ea(op) : 0, 64), t = this.h * TWO32 + (l >>> 0);
        this.push(64, next | 0, Math.floor(next / TWO32));
        next = t;
        break;
      }
      case K.RET: {
        const l = this.pop(sz);
        next = sz === 64 ? this.h * TWO32 + (l >>> 0) : l;
        if (op.imm) this.set64(4, this.get64(4) + op.imm);
        break;
      }
      case K.LOOP: {
        let taken;
        if (op.a32) {
          if (op.sub === 3) taken = this.rl[1] === 0;
          else { const c = (this.rl[1] - 1) | 0; this.rl[1] = c; this.rh[1] = 0; taken = c !== 0; }
        } else if (op.sub === 3) taken = (this.rl[1] | this.rh[1]) === 0;
        else {
          if (this.rl[1] === 0) this.rh[1] = (this.rh[1] - 1) | 0;
          this.rl[1] = (this.rl[1] - 1) | 0;
          taken = (this.rl[1] | this.rh[1]) !== 0;
        }
        if (op.sub === 0) taken = taken && !(this.flags & ZF);
        else if (op.sub === 1) taken = taken && !!(this.flags & ZF);
        if (taken) next = op.target;
        break;
      }
      case K.SETCC: this.setE(op, op.mem ? this.ea(op) : 0, 8, this.cond(op.cc) ? 1 : 0, 0); break;
      case K.CMOVCC: {
        const l = this.getE(op, op.mem ? this.ea(op) : 0, sz), h = this.h;    // the source is read either way
        if (this.cond(op.cc)) this.setReg(op.reg, sz, l, h);
        else if (sz === 32) this.rh[op.reg] = 0;              // and a 32-bit CMOV zero-extends even when false
        break;
      }
      case K.BT: this.bt(op); break;
      case K.POPCNT: {
        const l = this.getE(op, op.mem ? this.ea(op) : 0, sz), h = sz === 64 ? this.h : 0;
        this.setReg(op.reg, sz, popcnt(this, l, h, sz), 0);
        break;
      }
      case K.CRC32: {
        const l = this.getE(op, op.mem ? this.ea(op) : 0, op.ssz), h = op.ssz === 64 ? this.h : 0;
        this.setReg(op.reg, op.sz, crc32c(this.rl[op.reg], l, h, op.ssz >> 3), 0);
        break;
      }
      case K.BSF: case K.BSR: {
        const l = this.getE(op, op.mem ? this.ea(op) : 0, sz), h = sz === 64 ? this.h : 0;
        const v = sz === 16 ? l & 0xffff : l;
        if (v === 0 && h === 0) { this.flags = (this.flags & ~ARITH) | ZF; break; }
        let n;
        if (op.k === K.BSF) n = v !== 0 ? bsf32(v) : 32 + bsf32(h);
        else n = h !== 0 ? 32 + bsr32(h) : bsr32(v);
        this.flags = this.flags & ~ARITH;
        this.setReg(op.reg, sz, n, 0);
        break;
      }
      case K.BSWAP: {
        if (sz === 64) { const l = this.rl[op.rm]; this.rl[op.rm] = bswap32(this.rh[op.rm]); this.rh[op.rm] = bswap32(l); }
        else if (sz === 32) { this.rl[op.rm] = bswap32(this.rl[op.rm]); this.rh[op.rm] = 0; }
        else this.rl[op.rm] &= ~0xffff;                       // 16-bit BSWAP: undefined; zero, as silicon does
        break;
      }
      case K.CBW: {
        if (sz === 16) this.setReg(0, 16, (this.rl[0] << 24) >> 24, 0);
        else if (sz === 32) this.setReg(0, 32, (this.rl[0] << 16) >> 16, 0);
        else this.rh[0] = this.rl[0] >> 31;
        break;
      }
      case K.CWD: {
        if (sz === 16) this.setReg(2, 16, (this.rl[0] << 16) >> 31, 0);
        else if (sz === 32) this.setReg(2, 32, this.rl[0] >> 31, 0);
        else { const s = this.rh[0] >> 31; this.rl[2] = s; this.rh[2] = s; }
        break;
      }
      case K.STR: this.str(op); break;
      case K.FLAG:
        switch (op.sub) {
          case 0: this.flags ^= CF; break;
          case 1: this.flags &= ~CF; break;
          case 2: this.flags |= CF; break;
          case 3: this.flags &= ~DF; break;
          default: this.flags |= DF;
        }
        break;
      case K.LAHF: this.rl[0] = (this.rl[0] & ~0xff00) | (((this.flags & 0xd5) | 2) << 8); break;
      case K.SAHF: this.flags = (this.flags & ~0xd5) | ((this.rl[0] >> 8) & 0xd5); break;
      case K.PUSHF: this.push(sz, this.flags & 0xfcffff, 0); break;
      case K.POPF: { const v = this.pop(sz), m = sz === 16 ? 0x4dd5 : 0x254dd5; this.flags = (this.flags & ~m) | (v & m) | 2; break; }
      case K.LEAVE: {
        if (sz === 64) { this.rl[4] = this.rl[5]; this.rh[4] = this.rh[5]; }
        else this.setReg(4, 16, this.rl[5], 0);
        const l = this.pop(sz);
        this.setReg(5, sz, l, this.h);
        break;
      }
      case K.NOP: break;
      case K.XADD: {
        const a = op.mem ? this.ea(op) : 0;
        const dl = this.getE(op, a, sz), dh = this.h;
        const sl = this.getReg(op.reg, sz), sh = this.h;
        const r = add(sz, dl, dh, sl, sh, 0), rh = out.h;
        this.setArith(out.f);
        // Memory first: a write fault (a read-only or copy-on-write page) restarts the instruction
        // with the source register intact. A register destination is written last (XADD r, r).
        if (op.mem) { this.setE(op, a, sz, r, rh); this.setReg(op.reg, sz, dl, dh); }
        else { this.setReg(op.reg, sz, dl, dh); this.setE(op, a, sz, r, rh); }
        break;
      }
      case K.CMPXCHG: {
        const a = op.mem ? this.ea(op) : 0;
        const dl = this.getE(op, a, sz), dh = this.h;
        const al = this.getReg(0, sz), ah = this.h;
        sub(sz, al, ah, dl, dh, 0);
        this.setArith(out.f);
        if (out.f & ZF) { const sl = this.getReg(op.reg, sz); this.setE(op, a, sz, sl, this.h); }
        else {
          // Memory receives a write cycle either way; a register destination is left alone (no
          // zero-extension) and only the accumulator is loaded. Equal leaves RAX alone too. Unicorn
          // 2.1.4 (QEMU 5) zero-extends both; QEMU fixed it in 2023 — see x64-cases.mjs `hw`.
          if (op.mem) this.wr(a, sz, dl, dh);
          this.setReg(0, sz, dl, dh);
        }
        break;
      }
      case K.SYSCALL:
        if (!this.onSyscall) throw new CpuFault(6, op.addr, 'SYSCALL with no handler');
        this.set64(1, next); this.rl[11] = this.flags; this.rh[11] = 0;
        this.rip = next;
        this.onSyscall(this);
        next = this.rip;
        break;
      case K.SSE: if (op.mmx) execMMX(this, op); else execSSE(this, op); break;
      case K.X87: this.execX87(this, op); break;
      case K.CPUID: this.cpuid(); break;
      case K.RDTSC: { const t = this.tsc(); this.rl[0] = t | 0; this.rl[2] = Math.floor(t / TWO32) | 0; this.rh[0] = this.rh[2] = 0; break; }
      case K.CMPXCHG8B: this.cmpxchg8b(op); break;
      case K.HLT: throw new CpuFault(13, op.addr, 'HLT in user mode');
      case K.SYSX:                                           // a system instruction is #UD here, but two:
        if (op.sub === SYS.CLFLUSH) { this.mem.r8(this.ea(op)); break; }   // it reads the byte, no more
        if (op.sub === SYS.MOV_SR_R && op.reg < 6) {                       // Linux's selectors: CS 33h, SS 2Bh, the others 0
          const v = op.reg === 1 ? 0x33 : op.reg === 2 ? 0x2b : 0;
          if (op.mem) this.wr(this.ea(op), 16, v, 0); else this.setReg(op.rm, op.sz, v, 0);
          break;
        }
        throw new CpuFault(6, op.addr);
      default: throw new CpuFault(6, op.addr);
    }
    return next;
  }

  // ---- the longer instructions ----

  mul1(op, sl, sh) {
    const sz = op.sz, signed = op.k === K.IMUL1;
    let ovf;
    if (sz === 8) {
      const a = this.rl[0] & 0xff;
      const p = signed ? ((a << 24) >> 24) * ((sl << 24) >> 24) : a * sl;
      this.setReg(0, 16, p, 0);
      ovf = signed ? ((p << 24) >> 24) !== p : (p & 0xff00) !== 0;
      this.setArith(szp(8, p, 0) | (ovf ? CF | OF : 0));
    } else if (sz === 16) {
      const a = this.rl[0] & 0xffff;
      const p = signed ? ((a << 16) >> 16) * ((sl << 16) >> 16) : a * sl;
      this.setReg(0, 16, p, 0); this.setReg(2, 16, p >> 16, 0);
      ovf = signed ? ((p << 16) >> 16) !== p : (p >>> 16) !== 0;
      this.setArith(szp(16, p, 0) | (ovf ? CF | OF : 0));
    } else if (sz === 32) {
      const lo = signed ? mulS32(this.rl[0], sl) : mulU32(this.rl[0], sl), hi = out.h;
      this.setReg(0, 32, lo, 0); this.setReg(2, 32, hi, 0);
      ovf = signed ? hi !== (lo >> 31) : hi !== 0;
      this.setArith(szp(32, lo, 0) | (ovf ? CF | OF : 0));
    } else {
      const r0 = signed ? mulS64(this.rl[0], this.rh[0], sl, sh) : mulU64(this.rl[0], this.rh[0], sl, sh);
      const r1 = out.h, r2 = out.w2, r3 = out.w3;
      this.rl[0] = r0; this.rh[0] = r1; this.rl[2] = r2; this.rh[2] = r3;
      ovf = signed ? !(r2 === r1 >> 31 && r3 === r1 >> 31) : (r2 | r3) !== 0;
      this.setArith(szp(64, r0, r1) | (ovf ? CF | OF : 0));
    }
  }

  imul2(op, al, ah, bl, bh) {
    const sz = op.sz;
    let lo, hi = 0, ovf;
    if (sz === 16) {
      const p = ((al << 16) >> 16) * ((bl << 16) >> 16);
      lo = p & 0xffff; ovf = ((p << 16) >> 16) !== p;
    } else if (sz === 32) {
      lo = Math.imul(al, bl); ovf = al * bl !== lo;
    } else {
      lo = mulS64(al, ah, bl, bh); hi = out.h;
      ovf = !(out.w2 === hi >> 31 && out.w3 === hi >> 31);
    }
    this.setReg(op.reg, sz, lo, hi);
    this.setArith(szp(sz, lo, hi) | (ovf ? CF | OF : 0));
  }

  /**
   * CPUID: src/cpu.js's vendor ("MIRAGE      ", or opts.vendor: linux64.js gives glibc one it knows) and its
   * rule, a bit only for what is implemented.
   * Basic leaves 0-1 and extended 0x80000000-1 (LM 29, SYSCALL 11); every other leaf answers zeros
   * -- leaf 7 among them, so a program that probes it without checking the highest leaf (busybox's
   * sha256 looks for SHA-NI there) finds no extension. Writes zero-extend, as a 32-bit write does.
   */
  cpuid() {
    const leaf = this.rl[0] >>> 0, v = this.vendor;
    const w = (i) => v.charCodeAt(i) | (v.charCodeAt(i + 1) << 8) | (v.charCodeAt(i + 2) << 16) | (v.charCodeAt(i + 3) << 24);
    let a = 0, b = 0, c = 0, d = 0;
    if (leaf === 0) { a = 1; b = w(0); d = w(4); c = w(8); }
    else if (leaf === 1) { a = 0x0600; b = 8 << 8; c = CPUID1_ECX; d = CPUID1_EDX; }  // family 6, model 0
    else if (leaf === 0x80000000) a = 0x80000001;
    else if (leaf === 0x80000001) d = (1 << 29) | (1 << 11);
    this.rl[0] = a; this.rl[3] = b; this.rl[1] = c; this.rl[2] = d;
    this.rh[0] = this.rh[3] = this.rh[1] = this.rh[2] = 0;
  }

  /**
   * RDTSC's count: the retired instructions as of the current run's start (instret is added when a run
   * ends, by both engines), so it is deterministic and the same on both. glibc's ld.so reads it
   * unconditionally at its start (HP_TIMING). A host may replace it (linux64 adds its clock's skew).
   */
  tsc() { return this.instret; }

  /**
   * CMPXCHG8B m64 (EDX:EAX against memory; equal: ECX:EBX stored, ZF 1; else memory into EDX:EAX,
   * zero-extended, ZF 0) and CMPXCHG16B m128 (the RDX:RAX and RCX:RBX pairs; #GP unless 16-aligned).
   * Only ZF changes. Memory takes a write either way, as the locked instruction does.
   */
  cmpxchg8b(op) {
    const a = this.ea(op), m = this.mem, rl = this.rl, rh = this.rh;
    if (op.sz === 64) {
      const ml = m.r32(a), mh = m.r32(a + 4);
      if (ml === rl[0] && mh === rl[2]) { this.wr(a, 64, rl[3], rl[1]); this.flags |= ZF; return; }
      this.wr(a, 64, ml, mh); this.flags &= ~ZF;
      rl[0] = ml; rh[0] = 0; rl[2] = mh; rh[2] = 0;
      return;
    }
    if (a % 16) this.fault(13, op, 'CMPXCHG16B: unaligned operand');
    const w0 = m.r32(a), w1 = m.r32(a + 4), w2 = m.r32(a + 8), w3 = m.r32(a + 12);
    if (w0 === rl[0] && w1 === rh[0] && w2 === rl[2] && w3 === rh[2]) {
      this.wr(a, 64, rl[3], rh[3]); this.wr(a + 8, 64, rl[1], rh[1]); this.flags |= ZF; return;
    }
    this.wr(a, 64, w0, w1); this.wr(a + 8, 64, w2, w3); this.flags &= ~ZF;
    rl[0] = w0; rh[0] = w1; rl[2] = w2; rh[2] = w3;
  }

  /**
   * FXSAVE / FXRSTOR (0F AE /0 /1, either operand size: the 64-bit form's FIP/FDP are not kept, zeros
   * in both): FCW, FSW, the abridged tag byte (cpu64's `ftw` as it is), MXCSR and its mask, ST0-7 at
   * 32 + 16i (80 bits each, by the x87 model in use), XMM0-15 at 160. #GP unless 16-aligned.
   */
  fxsave(op) {
    const a = this.ea(op);
    if (a % 16) this.fault(13, op, 'FXSAVE: unaligned operand');
    this.wr(a, 32, this.fcw | (this.fsw << 16), 0);
    this.wr(a + 4, 32, this.ftw & 0xff, 0);
    this.wr(a + 8, 64, 0, 0); this.wr(a + 16, 64, 0, 0);
    this.wr(a + 24, 64, this.mxcsr, MXCSR_MASK);
    for (let i = 0; i < 8; i++) { this.x87Regs.store(this, i, a + 32 + 16 * i); this.wr(a + 42 + 16 * i, 16, 0, 0); this.wr(a + 44 + 16 * i, 32, 0, 0); }
    for (let i = 0; i < 64; i += 2) this.wr(a + 160 + i * 4, 64, this.x32[i], this.x32[i + 1]);
  }
  fxrstor(op) {
    const a = this.ea(op), m = this.mem;
    if (a % 16) this.fault(13, op, 'FXRSTOR: unaligned operand');
    const mx = m.r32(a + 24);
    if (mx & ~MXCSR_MASK) this.fault(13, op, 'FXRSTOR: MXCSR reserved bits');
    this.fcw = m.r16(a); this.fsw = m.r16(a + 2); this.ftw = m.r8(a + 4); this.mxcsr = mx;
    for (let i = 0; i < 8; i++) this.x87Regs.load(this, i, a + 32 + 16 * i);
    for (let i = 0; i < 64; i++) this.x32[i] = m.r32(a + 160 + i * 4);
  }

  div(op, dl, dh) {
    const sz = op.sz;
    if (!divide(sz, op.k === K.IDIV, this.rl[0], this.rh[0], this.rl[2], this.rh[2], dl, dh)) throw new CpuFault(0, op.addr, 'divide error');
    const q = out.q, r = out.r;
    if (sz === 8) this.setReg(0, 16, (q & 0xff) | ((r & 0xff) << 8), 0);
    else if (sz === 16) { this.setReg(0, 16, q, 0); this.setReg(2, 16, r, 0); }
    else if (sz === 32) { this.setReg(0, 32, q, 0); this.setReg(2, 32, r, 0); }
    else { this.rl[0] = q; this.rh[0] = out.qh; this.rl[2] = r; this.rh[2] = out.rh; }
  }

  bt(op) {
    const sz = op.sz;
    let a = op.mem ? this.ea(op) : 0, bit;
    if (op.cnt >= 0) bit = op.cnt & (sz - 1);
    else {
      const ol = this.getReg(op.reg, sz), oh = this.h;
      if (!op.mem) bit = ol & (sz - 1);
      else {
        // A register bit offset on memory is a signed index into a bit string, not masked.
        const off = sz === 64 ? oh * TWO32 + (ol >>> 0) : sz === 32 ? ol : (ol << 16) >> 16;
        const unit = Math.floor(off / sz);
        bit = off - unit * sz;
        a += unit * (sz >> 3);
      }
    }
    let l = this.getE(op, a, sz), h = this.h;
    const inHi = bit >= 32, m = 1 << (bit & 31);
    const cf = ((inHi ? h : l) & m) !== 0;
    this.flags = (this.flags & ~CF) | (cf ? CF : 0);
    if (op.sub === 0) return;
    if (op.sub === 1) { if (inHi) h |= m; else l |= m; }
    else if (op.sub === 2) { if (inHi) h &= ~m; else l &= ~m; }
    else { if (inHi) h ^= m; else l ^= m; }
    this.setE(op, a, sz, l, h);
  }

  /** String instructions, REP included: each iteration leaves the registers consistent, so a fault
   *  in the middle restarts where it stopped (RIP stays on the instruction until the count is 0). */
  str(op) {
    const sz = op.sz, n = sz >> 3, a32 = op.a32, kind = op.sub;
    const step = this.flags & DF ? -n : n;
    const segS = op.seg === 4 ? this.fsBase : op.seg === 5 ? this.gsBase : 0;
    const rd = (r) => a32 ? this.rl[r] >>> 0 : this.get64(r);
    const wrr = (r, v) => { if (a32) { this.rl[r] = v | 0; this.rh[r] = 0; } else this.set64(r, v); };
    const rep = op.rep;
    for (;;) {
      if (rep) { if (a32 ? this.rl[1] === 0 : (this.rl[1] | this.rh[1]) === 0) return; }
      switch (kind) {
        case STR.MOVS: {
          const s = rd(6), d = rd(7);
          const l = this.rd(segS + s, sz); this.wr(d, sz, l, this.h);
          wrr(6, s + step); wrr(7, d + step);
          break;
        }
        case STR.STOS: {
          const d = rd(7);
          this.wr(d, sz, this.rl[0], this.rh[0]);
          wrr(7, d + step);
          break;
        }
        case STR.LODS: {
          const s = rd(6);
          const l = this.rd(segS + s, sz); this.setReg(0, sz, l, this.h);
          wrr(6, s + step);
          break;
        }
        case STR.CMPS: {
          const s = rd(6), d = rd(7);
          const xl = this.rd(segS + s, sz), xh = this.h, yl = this.rd(d, sz), yh = this.h;
          sub(sz, xl, xh, yl, yh, 0); this.setArith(out.f);
          wrr(6, s + step); wrr(7, d + step);
          break;
        }
        default: {                                            // SCAS
          const d = rd(7);
          const yl = this.rd(d, sz), yh = this.h;
          const al = this.getReg(0, sz), ah = this.h;
          sub(sz, al, ah, yl, yh, 0); this.setArith(out.f);
          wrr(7, d + step);
        }
      }
      if (!rep) return;
      if (a32) { this.rl[1] = (this.rl[1] - 1) | 0; this.rh[1] = 0; }
      else { if (this.rl[1] === 0) this.rh[1] = (this.rh[1] - 1) | 0; this.rl[1] = (this.rl[1] - 1) | 0; }
      if (kind === STR.CMPS || kind === STR.SCAS) {
        const z = (this.flags & ZF) !== 0;
        if (rep === 1 ? !z : z) return;
      }
    }
  }
}
CPU64.prototype.interpRun = CPU64.prototype.run;
