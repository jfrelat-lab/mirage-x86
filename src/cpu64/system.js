// cpu64/system.js — cpu64 in system mode: what a 64-bit kernel needs beyond the user-mode CPU.
//
// SysCPU64 extends CPU64 (cpu.js) and runs over a PagedMemory (paging.js). The user-mode paths stay
// as they are: an instruction CPU64 knows runs CPU64's code, and only the system instructions
// (decode.js's K.SYS / K.SYSX), and the few whose meaning changes with privilege (SYSCALL, HLT,
// POPF, CPUID), come here. Either engine runs it: rec.js ends a block at K.SYS and calls exec()
// for every system instruction, the registers written back around the call.
//
// What it has:
//   - CR0 CR2 CR3 CR4 CR8, EFER, the MSRs a kernel touches (STAR/LSTAR/CSTAR/FMASK, FS/GS base,
//     KERNEL_GS_BASE, TSC, TSC_AUX, APIC base, PAT, SYSENTER); an unknown MSR is #GP, as on silicon,
//     which is what Linux's rdmsr_safe() probes for.
//   - Long mode only (CS.L = 1). The machine starts here directly, as a 64-bit boot loader leaves it:
//     no real or protected mode, no compatibility mode (a 32-bit code segment stops the machine).
//   - CPL 0 and 3 (CS.RPL), the GDT for segment loads (bases for FS and GS), the 16-byte TSS (RSP0,
//     IST1-7), a 64-bit IDT with interrupt and trap gates.
//   - Exceptions and interrupts delivered as in long mode: the stack switch on a CPL change or an IST,
//     RSP aligned to 16, SS:RSP RFLAGS CS:RIP and the error code pushed, IF cleared by an interrupt
//     gate; #PF with CR2; a fault while delivering one is #DF; a fault while delivering #DF stops.
//   - SYSCALL/SYSRET, SWAPGS, IRETQ, far RET, INT n/INT3/INT1, CLI/STI (IOPL), IN/OUT (through
//     `cpu.io`), HLT (the machine's run loop waits for an interrupt), LGDT/LIDT/LTR, INVLPG, MOV CR/DR.
//   - Decoded code by physical frame: what was decoded from a frame is dropped when anything stores
//     into it (paging.js's code marks), and on a CR3 write the lower half's code is dropped (each
//     process has its own); the upper half, the kernel's, is the same in every address space.
//
// Not here: real mode, compatibility mode, task switches, call gates, the LDT, SMEP/SMAP, PCID,
// XSAVE, debug-register breakpoints, the TSS I/O bitmap (CPL 3 needs IOPL 3 for port I/O).

import { CPU64, CpuFault } from './cpu.js';
import { sysCpuid, SYS_CPUID1_EDX } from '../cpuid.js';
import { K, SYS, decode } from './decode.js';
import { PageFault } from './memory.js';
import { CF, ZF } from './alu.js';

const TWO32 = 4294967296;
const IF = 0x200, TF = 0x100, NT = 0x4000, RF = 0x10000, VM = 0x20000, AC = 0x40000, IOPL = 0x3000;
const CR0_PE = 1, CR0_TS = 8, CR0_ET = 0x10, CR0_WP = 0x10000, CR0_PG = 0x80000000 | 0;
const EFER_SCE = 1, EFER_LME = 0x100, EFER_LMA = 0x400, EFER_NXE = 0x800;
/** Exceptions with an error code. */
const HAS_ERR = new Set([8, 10, 11, 12, 13, 14, 17, 21]);
/** Faults whose delivery failing is a double fault. */
const CONTRIBUTORY = new Set([0, 10, 11, 12, 13, 14]);

/** HLT: thrown out of the run (rec.js's blocks and the interpreter let it through like a fault). */
export class Halt { constructor(next) { this.next = next; } }

/** The machine cannot go on (triple fault, compatibility mode, HLT with interrupts off). */
export class MachineStop extends Error {}

export { SYS_CPUID1_EDX };

// The lower-half pages of decoded code kept across CR3 loads (lowOk): a few hundred processes' worth.
const LOW_PAGES = 2048;

export class SysCPU64 extends CPU64 {
  /** `opts`: CPU64's (engine, x87) and `apic` (a local APIC answers at 0xfee00000: CPUID says so). */
  constructor(mem, opts = {}) {
    super(mem, opts);
    this.sys = true;
    this.cpl = 0;
    this.cr0 = CR0_PE | CR0_ET | CR0_PG | CR0_WP; this.cr2 = 0; this.cr3 = 0; this.cr4 = 0x20 | 0x80;   // PAE, PGE
    this.cr8 = 0;
    this.efer = EFER_SCE | EFER_LME | EFER_LMA;
    this.dr = [0, 0, 0, 0, 0xffff0ff0 | 0, 0x400, 0xffff0ff0 | 0, 0x400];
    this.sreg = [0, 0x08, 0x10, 0x10, 0, 0];             // ES CS SS DS FS GS selectors
    this.gdt = { base: 0, limit: 0xffff }; this.idt = { base: 0, limit: 0xffff };
    this.tr = { sel: 0, base: 0, limit: 0 }; this.ldtSel = 0; this.ldt = { base: 0, limit: -1 };   // a null LDT: every LDT selector faults
    this.msr = new Map();                                // MSRs kept as they were written: [lo, hi]
    this.star = [0, 0]; this.lstar = 0; this.cstar = 0; this.fmask = 0; this.kernelGsBase = 0; this.tscAux = 0;
    this.apic = !!opts.apic; this.apicBase = 0xfee00000;
    this.io = { in: () => -1, out: () => {} };           // port I/O: in(port, size) -> value, out(port, size, value)
    this.onMsr = null;                                   // (id, write, lo, hi) -> [lo, hi] | null: a machine's own MSRs
    this.idle = 0;                                       // TSC ticks spent halted (added to instret)
    this.log = null;                                     // (msg) => void: unknown MSRs, #UD, odd events
    this.frames = new Map();                             // frame -> Set of the linear pages decoded from it
    this.upperFrame = new Map();                         // an upper-half page decoded -> the frame it came from
    this.upperLog = [];                                  // the upper-half pages, in the order they were decoded
    this.rootsChecked = new Map();                       // a CR3 -> how much of upperLog it was checked against
    this.lowFrame = new Map();                           // a lower-half page decoded -> { f: its frame, ep: the epoch it was last found mapped there }
    this.okPage = NaN; this.okEp = -1;                   // fetch's last lower-half page found mapped as decoded, and when
    mem.onCodeWrite = (f) => this.codeFrameWritten(f);
    this.flags = 0x2;
  }

  // ---- the address space ----

  /** Decode cache by linear address, as CPU64's, but every decoded frame is marked (paging.js) instead of
   *  keeping a linear range: a store into any mapping of the frame drops the code. */
  fetch(a) {
    if (!this.useCache) return decode(this.mem, a);
    // A lower-half page checked before its code is looked up, found or not: what is decoded now joins the page's
    // ops, which must all come from the frame lowFrame names.
    const low = a >= 0, p = low ? Math.floor(a / 4096) : 0;
    if (low && (p !== this.okPage || this.okEp !== this.epoch)) { this.lowOk(p); this.okPage = p; this.okEp = this.epoch; }
    let op = this.cache.get(a);
    if (op !== undefined && low && a - p * 4096 + op.len > 4096 && !this.lowOk(p + 1)) op = undefined;
    if (op === undefined) {
      op = decode(this.mem, a);
      if (low && a - p * 4096 + op.len > 4096) this.lowOk(p + 1);
      this.cache.set(a, op);
      const p0 = Math.floor(a / 4096), p1 = Math.floor((a + op.len - 1) / 4096);
      for (let p = p0; p <= p1; p++) {
        let list = this.codePages.get(p);
        if (list === undefined) {
          list = []; this.codePages.set(p, list);
          const f = this.mem.codePage(p === p0 ? a : p * 4096);
          if (f >= 0) { let s = this.frames.get(f); if (s === undefined) this.frames.set(f, s = new Set()); s.add(p); }
          if (p < 0) { this.upperFrame.set(p, f); this.upperLog.push(p); } else this.lowFrame.set(p, { f, ep: this.epoch });
        }
        list.push(a);
      }
    }
    return op;
  }
  codeFrameWritten(f) {
    const s = this.frames.get(f);
    if (s === undefined) return;
    this.frames.delete(f);
    for (const p of s) this.smc(p * 4096, 1);
  }
  /**
   * The lower half's decoded code is kept across CR3 loads, as src/recompiler.js keeps its blocks (_revalidate):
   * a CR3 load starts an epoch, and a page's code is checked once in each epoch it runs in, when it runs (fetch, a
   * cold block's ops, a compiled block's pages): still mapped from the frame it was decoded from, it stays; else
   * its code goes. Stores are caught by frame (codeFrameWritten), whatever the mapping. Processes forked share
   * their code's frames, and udev's start reloads CR3 some 2,000 times a second: dropping the lower half at each
   * load left every process's code cold, interpreted, CachyOS's udev at a twentieth of the speed.
   */
  lowOk(p) {
    const r = this.lowFrame.get(p);
    if (r === undefined || r.ep === this.epoch) return true;
    if (!this.codePages.has(p)) { this.lowFrame.delete(p); return true; }
    if (this.mem.peekFrame(p * 4096) === r.f) { r.ep = this.epoch; return true; }
    this.lowFrame.delete(p); this.smc(p * 4096, 1);
    return false;
  }
  /** All the lower half's code dropped: when too many pages of it are kept (processes come and go). */
  dropUserCode() {
    for (const p of [...this.codePages.keys()]) if (p >= 0) this.smc(p * 4096, 1);
    this.lowFrame.clear();
  }
  /** The upper half is kept across CR3 loads, as every kernel maps itself alike in each address space;
   *  but not always at the same frames: OpenBSD's Meltdown tables map an unpatched copy of its entry
   *  code where the kernel's tables have the patched one. Pages decoded from another frame than the
   *  new root maps are dropped; each root is checked against the pages decoded since its last check. */
  checkUpperCode(root) {
    const log = this.upperLog, m = this.mem;
    const from = this.rootsChecked.get(root) ?? 0;
    if (from === log.length) return;
    for (let i = from; i < log.length; i++) {
      const p = log[i];
      if (!this.codePages.has(p)) continue;
      const now = m.peekFrame(p * 4096);
      if (now >= 0 && now !== this.upperFrame.get(p)) this.smc(p * 4096, 1);
    }
    if (log.length >= 1 << 16) {                         // compacted: the pages still decoded, each once
      const keep = [...new Set(log)].filter((p) => this.codePages.has(p));
      log.length = 0; log.push(...keep); this.rootsChecked.clear();
      for (const p of [...this.upperFrame.keys()]) if (!this.codePages.has(p)) this.upperFrame.delete(p);
    }
    if (this.rootsChecked.size >= 4096) this.rootsChecked.clear();
    this.rootsChecked.set(root, log.length);
  }
  setCpl(c) { this.cpl = c; this.mem.setUser(c === 3); }

  // ---- time ----

  /** The TSC: retired instructions, those of the current run included, plus the ticks spent halted. */
  tsc() { return this.instret + this.ran + this.idle; }

  /** The interpreter's run, counting retired instructions even when a fault or HLT ends it. */
  run(until, max = Infinity) {
    let n = 0;
    try {
      while (this.rip !== until && n < max) {
        const op = this.fetch(this.rip);
        this.ran = n;
        this.rip = this.exec(op);
        n++;
      }
    } finally { this.instret += n; this.ran = 0; }
    return n;
  }

  // ---- execution ----

  exec(op) {
    switch (op.k) {
      case K.SYS: case K.SYSX: return this.sysExec(op);
      case K.SYSCALL: return this.syscall(op);
      case K.HLT:
        if (this.cpl) this.gp(op, 0);
        if (!(this.flags & IF)) throw new MachineStop(`HLT with interrupts disabled at 0x${op.addr.toString(16)}`);
        throw new Halt(op.next);
      case K.POPF: {
        const v = this.pop(op.sz);
        let m = 0x254dd5;                                // CF PF AF ZF SF TF DF OF NT AC ID
        if (this.cpl <= ((this.flags & IOPL) >> 12)) m |= IF;
        if (this.cpl === 0) m |= IOPL;
        if (op.sz === 16) m &= 0xffff;
        this.flags = (this.flags & ~m) | (v & m) | 2;
        return op.next;
      }
      case K.CPUID: this.sysCpuid(); return op.next;
      case K.UD:
        if (this.log) this.log(`#UD at 0x${op.addr.toString(16)}: ${[...this.mem.read(op.addr, 8)].map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);
        throw new CpuFault(6, op.addr);
      default: return super.exec(op);
    }
  }

  gp(op, err) { const f = new CpuFault(13, op.addr); f.err = err; throw f; }
  ud(op) { throw new CpuFault(6, op.addr); }
  needCpl0(op) { if (this.cpl !== 0) this.gp(op, 0); }
  iopl() { return (this.flags & IOPL) >> 12; }

  sysExec(op) {
    const next = op.next;
    switch (op.sub) {
      case SYS.CLI: if (this.cpl > this.iopl()) this.gp(op, 0); this.flags &= ~IF; return next;
      case SYS.STI: if (this.cpl > this.iopl()) this.gp(op, 0); this.flags |= IF; return next;
      case SYS.IN: {
        if (this.cpl > this.iopl()) this.gp(op, 0);
        const port = op.imm >= 0 ? op.imm : this.rl[2] & 0xffff;
        const v = this.io.in(port, op.sz >> 3);
        this.setReg(0, op.sz, op.sz === 8 ? v & 0xff : op.sz === 16 ? v & 0xffff : v, 0);
        return next;
      }
      case SYS.OUT: {
        if (this.cpl > this.iopl()) this.gp(op, 0);
        const port = op.imm >= 0 ? op.imm : this.rl[2] & 0xffff;
        const v = op.sz === 8 ? this.rl[0] & 0xff : op.sz === 16 ? this.rl[0] & 0xffff : this.rl[0];
        this.io.out(port, op.sz >> 3, v);
        return next;
      }
      case SYS.INS: case SYS.OUTS: {
        if (this.cpl > this.iopl()) this.gp(op, 0);
        const n = op.sz >> 3, port = this.rl[2] & 0xffff, step = this.flags & 0x400 ? -n : n, m = this.mem;
        let count = op.rep ? (op.a32 ? this.rl[1] >>> 0 : this.get64(1)) : 1;
        const ins = op.sub === SYS.INS, r = ins ? 7 : 6;
        const segBase = ins ? 0 : op.seg === 4 ? this.fsBase : op.seg === 5 ? this.gsBase : 0;
        let a = op.a32 ? this.rl[r] >>> 0 : this.get64(r);
        while (count > 0) {
          if (ins) { const v = this.io.in(port, n); this.wr(a, op.sz, v, 0); }
          else { const v = n === 1 ? m.r8(segBase + a) : n === 2 ? m.r16(segBase + a) : m.r32(segBase + a); this.io.out(port, n, v); }
          a += step; if (op.a32) a = a >>> 0;
          count--;
          if (op.rep) { if (op.a32) { this.rl[1] = count; this.rh[1] = 0; } else this.set64(1, count); }
          if (op.a32) { this.rl[r] = a | 0; this.rh[r] = 0; } else this.set64(r, a);
        }
        return next;
      }
      case SYS.INT:
        if (op.cnt === 0 || op.cnt === 1) this.deliver(op.imm, { soft: true, next, op });   // INT n, INT3: DPL checked
        else this.deliver(op.imm, { next, op });
        return this.rip;
      case SYS.IRET: return this.iret(op);
      case SYS.LRET: return this.lret(op);
      case SYS.LJMP: case SYS.LCALL: return this.lfar(op);
      case SYS.SYSRET: return this.sysret(op);
      case SYS.SWAPGS: {
        this.needCpl0(op);
        const g = this.gsBase; this.gsBase = this.kernelGsBase; this.kernelGsBase = g;
        return next;
      }
      case SYS.MOV_CR_R: {
        this.needCpl0(op);
        const v = this.readCr(op, op.reg);
        this.rl[op.rm] = v | 0; this.rh[op.rm] = Math.floor(v / TWO32) | 0;
        return next;
      }
      case SYS.MOV_CR_W: {
        this.needCpl0(op);
        this.writeCr(op, op.reg, this.rl[op.rm], this.rh[op.rm]);
        return next;
      }
      case SYS.MOV_DR_R: this.needCpl0(op); this.rl[op.rm] = this.dr[op.reg & 7]; this.rh[op.rm] = 0; return next;
      case SYS.MOV_DR_W: this.needCpl0(op); this.dr[op.reg & 7] = this.rl[op.rm]; return next;
      case SYS.RDMSR: {
        this.needCpl0(op);
        const [lo, hi] = this.rdmsr(op, this.rl[1] >>> 0);
        this.rl[0] = lo; this.rh[0] = 0; this.rl[2] = hi; this.rh[2] = 0;
        return next;
      }
      case SYS.WRMSR: this.needCpl0(op); this.wrmsr(op, this.rl[1] >>> 0, this.rl[0], this.rl[2]); return next;
      case SYS.RDPMC: this.gp(op, 0); break;
      case SYS.RDTSCP: this.ud(op); break;
      case SYS.CLTS: this.needCpl0(op); this.cr0 &= ~CR0_TS; return next;
      case SYS.WBINVD: this.needCpl0(op); return next;
      case SYS.INVLPG: {
        this.needCpl0(op);
        const a = this.ea(op);
        this.mem.invlpg(a);
        const p = Math.floor(a / 4096);
        if (this.codePages.has(p)) this.smc(p * 4096, 1);
        return next;
      }
      case SYS.LGDT: case SYS.LIDT: {
        this.needCpl0(op);
        const a = this.ea(op), m = this.mem;
        const t = op.sub === SYS.LGDT ? this.gdt : this.idt;
        t.limit = m.r16(a); t.base = m.r32(a + 6) * TWO32 + (m.r32(a + 2) >>> 0);
        return next;
      }
      case SYS.SGDT: case SYS.SIDT: {
        const a = this.ea(op), t = op.sub === SYS.SGDT ? this.gdt : this.idt;
        this.wr(a, 16, t.limit, 0);
        this.wr(a + 2, 64, t.base | 0, Math.floor(t.base / TWO32) | 0);
        return next;
      }
      case SYS.LTR: {
        this.needCpl0(op);
        const sel = this.getE(op, op.mem ? this.ea(op) : 0, 16) & 0xffff;
        const d = this.desc(op, sel);
        const type = (d[1] >> 8) & 0xf;
        if (type !== 9 || (sel & 4)) this.gp(op, sel & 0xfffc);
        const hi = this.mem.r32(this.gdt.base + (sel & ~7) + 8);
        this.tr = { sel, base: hi * TWO32 + (((d[1] & 0xff000000) | ((d[1] & 0xff) << 16) | (d[0] >>> 16)) >>> 0), limit: (d[0] & 0xffff) | (d[1] & 0xf0000) };
        this.wr(this.gdt.base + (sel & ~7) + 4, 32, d[1] | 0x200, 0);   // busy
        return next;
      }
      case SYS.LLDT: {
        // The LDT's 16-byte system descriptor in the GDT (type 2); NetBSD keeps its user code and data selectors there.
        this.needCpl0(op);
        const sel = this.getE(op, op.mem ? this.ea(op) : 0, 16) & 0xffff;
        if ((sel & 0xfffc) === 0) { this.ldtSel = sel; this.ldt = { base: 0, limit: -1 }; return next; }
        if (sel & 4) this.gp(op, sel & 0xfffc);
        const d = this.desc(op, sel);
        if (((d[1] >> 8) & 0x1f) !== 2) this.gp(op, sel & 0xfffc);
        if (!(d[1] & 0x8000)) { const f = new CpuFault(11, op.addr); f.err = sel & 0xfffc; throw f; }
        const hi = this.sr32(this.gdt.base + (sel & ~7) + 8);
        let limit = (d[0] & 0xffff) | (d[1] & 0xf0000);
        if (d[1] & 0x800000) limit = limit * 4096 + 0xfff;
        this.ldt = { base: hi * TWO32 + (((d[1] & 0xff000000) | ((d[1] & 0xff) << 16) | (d[0] >>> 16)) >>> 0), limit };
        this.ldtSel = sel;
        return next;
      }
      case SYS.STR: case SYS.SLDT: {
        const v = op.sub === SYS.STR ? this.tr.sel : this.ldtSel;
        this.setE(op, op.mem ? this.ea(op) : 0, op.sz, v, 0);
        return next;
      }
      case SYS.SMSW: this.setE(op, op.mem ? this.ea(op) : 0, op.sz, op.sz === 16 ? this.cr0 & 0xffff : this.cr0, 0); return next;
      case SYS.LMSW: {
        this.needCpl0(op);
        const v = this.getE(op, op.mem ? this.ea(op) : 0, 16);
        this.cr0 = (this.cr0 & ~0xe) | (v & 0xe) | (this.cr0 & 1);
        return next;
      }
      case SYS.MOV_SR_R: {
        const v = this.sreg[op.reg];
        if (v === undefined) this.ud(op);
        if (op.mem) this.wr(this.ea(op), 16, v, 0); else this.setReg(op.rm, op.sz, v, 0);
        return next;
      }
      case SYS.MOV_SR_W: {
        const n = op.reg;
        if (n === 1 || n > 5) this.ud(op);
        this.loadSeg(op, n, this.getE(op, op.mem ? this.ea(op) : 0, 16) & 0xffff);
        return next;
      }
      case SYS.VERR: case SYS.VERW: case SYS.LAR: case SYS.LSL: {
        const sel = this.getE(op, op.mem ? this.ea(op) : 0, 16) & 0xffff;
        const d = (sel & 0xfffc) && (sel | 7) <= (sel & 4 ? this.ldt : this.gdt).limit ? this.desc(op, sel) : null;
        if (!d || !(d[1] & 0x8000)) { this.flags &= ~ZF; return next; }
        this.flags |= ZF;
        if (op.sub === SYS.LAR) this.setReg(op.reg, op.sz, d[1] & 0xf0ff00, 0);
        else if (op.sub === SYS.LSL) {
          let lim = (d[0] & 0xffff) | (d[1] & 0xf0000);
          if (d[1] & 0x800000) lim = lim * 4096 + 0xfff;
          this.setReg(op.reg, op.sz, lim, 0);
        }
        return next;
      }
      case SYS.CLFLUSH: return next;
    }
    throw new CpuFault(6, op.addr, 'system instruction');
  }

  // ---- control registers and MSRs ----

  readCr(op, n) {
    switch (n) {
      case 0: return this.cr0 >>> 0;
      case 2: return this.cr2;
      case 3: return this.cr3;
      case 4: return this.cr4;
      case 8: return this.cr8;
    }
    this.ud(op);
  }
  writeCr(op, n, lo, hi) {
    const m = this.mem;
    switch (n) {
      case 0:
        if (!(lo & CR0_PG) || !(lo & CR0_PE)) throw new MachineStop('leaving long mode (CR0.PG or PE cleared)');
        this.cr0 = lo | CR0_ET;
        m.wp = (lo & CR0_WP) !== 0; m.flush();
        return;
      case 2: this.cr2 = hi * TWO32 + (lo >>> 0); return;
      case 3: {
        const v = (hi & 0xfffff) * TWO32 + ((lo & ~0xfff) >>> 0);
        this.cr3 = v; m.cr3 = v; m.flush();
        this.epoch++;
        if (this.lowFrame.size > LOW_PAGES) this.dropUserCode();
        this.checkUpperCode(v);
        return;
      }
      case 4:
        if (!(lo & 0x20)) throw new MachineStop('CR4.PAE cleared in long mode');
        this.cr4 = lo; m.flush(); this.epoch++;                      // a TLB flush too (PGE toggled): the mappings rechecked
        return;
      case 8: this.cr8 = lo & 0xf; return;
    }
    this.ud(op);
  }

  rdmsr(op, id) {
    const pair = (v) => [v | 0, Math.floor(v / TWO32) | 0];
    switch (id) {
      case 0x10: return pair(this.tsc());
      case 0x1b: return this.lapicMsr ? [this.lapicMsr.msr() | 0, 0] : [(this.apicBase | 0x900) | 0, 0];   // BSP, enabled
      case 0xc0000080: return [this.efer, 0];
      case 0xc0000081: return this.star;
      case 0xc0000082: return pair(this.lstar);
      case 0xc0000083: return pair(this.cstar);
      case 0xc0000084: return [this.fmask, 0];
      case 0xc0000100: return pair(this.fsBase);
      case 0xc0000101: return pair(this.gsBase);
      case 0xc0000102: return pair(this.kernelGsBase);
      case 0xc0000103: return [this.tscAux, 0];
      case 0x174: case 0x175: case 0x176: case 0x277: case 0x8b:
        return this.msr.get(id) || (id === 0x277 ? [0x00070406, 0x00070406] : [0, 0]);
    }
    if (this.onMsr) { const r = this.onMsr(id, false); if (r) return r; }
    if (this.log) this.log(`rdmsr 0x${id.toString(16)}: #GP`);
    this.gp(op, 0);
  }
  wrmsr(op, id, lo, hi) {
    const v = hi * TWO32 + (lo >>> 0), canon = hi * TWO32 + (lo >>> 0);
    switch (id) {
      case 0x10: return;                                                // the TSC is the instruction count
      case 0x1b: if (this.lapicMsr) { this.lapicMsr.setMsr(lo); return; } if (this.apic) return; break;
      case 0xc0000080: {
        if (!(lo & EFER_LME)) throw new MachineStop('EFER.LME cleared');
        this.efer = (lo & (EFER_SCE | EFER_LME | EFER_NXE)) | EFER_LMA;
        this.mem.nxe = (lo & EFER_NXE) !== 0; this.mem.flush();
        return;
      }
      case 0xc0000081: this.star = [lo, hi]; return;
      case 0xc0000082: this.lstar = canon; return;
      case 0xc0000083: this.cstar = canon; return;
      case 0xc0000084: this.fmask = lo; return;
      case 0xc0000100: this.fsBase = canon; return;
      case 0xc0000101: this.gsBase = canon; return;
      case 0xc0000102: this.kernelGsBase = canon; return;
      case 0xc0000103: this.tscAux = lo; return;
      case 0x174: case 0x175: case 0x176: case 0x277: case 0x8b: this.msr.set(id, [lo, hi]); return;
    }
    void v;
    if (this.onMsr && this.onMsr(id, true, lo, hi)) return;
    if (this.log) this.log(`wrmsr 0x${id.toString(16)} = 0x${(hi >>> 0).toString(16)}:${(lo >>> 0).toString(16)}: #GP`);
    this.gp(op, 0);
  }

  /** CPUID (system mode): vendor MIRAGE (or opts.vendor), family 6, the features of SYS_CPUID1_EDX. */
  sysCpuid() {
    const [a, b, c, d] = sysCpuid(this.rl[0], this.vendor, this.apic);
    this.rl[0] = a; this.rl[3] = b; this.rl[1] = c; this.rl[2] = d;
    this.rh[0] = this.rh[3] = this.rh[1] = this.rh[2] = 0;
  }

  // ---- segments ----

  /** A read of a system structure (GDT, IDT, TSS): a supervisor access whatever the CPL. */
  sr32(a) {
    const m = this.mem;
    if (!m.user) return m.r32(a);
    m.setUser(false);
    try { return m.r32(a); } finally { m.setUser(true); }
  }
  /** The GDT descriptor of `sel`, [lo, hi]; #GP(sel) past the limit or for an LDT selector. */
  desc(op, sel) {
    const t = sel & 4 ? this.ldt : this.gdt;
    if ((sel | 7) > t.limit) { const f = new CpuFault(13, op ? op.addr : this.rip); f.err = sel & 0xfffc; throw f; }
    const a = t.base + (sel & ~7);
    return [this.sr32(a), this.sr32(a + 4)];
  }
  /** MOV Sreg / POP: a data segment (SS too). FS and GS take the descriptor's base. */
  loadSeg(op, n, sel) {
    if ((sel & 0xfffc) === 0) {
      if (n === 2 && this.cpl === 3) this.gp(op, 0);
      this.sreg[n] = sel;
      return;
    }
    const d = this.desc(op, sel);
    if (!(d[1] & 0x8000)) { const f = new CpuFault(n === 2 ? 12 : 11, op.addr); f.err = sel & 0xfffc; throw f; }
    this.sreg[n] = sel;
    const base = ((d[1] & 0xff000000) | ((d[1] & 0xff) << 16) | (d[0] >>> 16)) >>> 0;
    if (n === 4) this.fsBase = base; else if (n === 5) this.gsBase = base;
  }
  /** A code segment for a far transfer: CPL from its DPL; only 64-bit code (L) is supported. */
  loadCs(op, sel) {
    const d = this.desc(op, sel);
    if (!(d[1] & 0x8000)) { const f = new CpuFault(11, op ? op.addr : this.rip); f.err = sel & 0xfffc; throw f; }
    if (!(d[1] & 0x200000)) throw new MachineStop(`a far transfer to a non-64-bit code segment (selector 0x${sel.toString(16)}): compatibility mode is not supported`);
    this.sreg[1] = sel;
    this.setCpl(sel & 3);
  }

  // ---- control transfers ----

  pop64() { const l = this.pop(64); return this.h * TWO32 + (l >>> 0); }
  push64(v) { this.push(64, v | 0, Math.floor(v / TWO32) | 0); }

  syscall(op) {
    if (!(this.efer & EFER_SCE)) this.ud(op);
    const next = op.next;
    this.set64(1, next);
    this.rl[11] = this.flags & ~RF; this.rh[11] = 0;
    this.flags = (this.flags & ~this.fmask & ~RF) | 2;
    const cs = (this.star[1] & 0xffff) & 0xfffc;
    this.sreg[1] = cs; this.sreg[2] = cs + 8;
    this.setCpl(0);
    return this.lstar;
  }
  sysret(op) {
    if (!(this.efer & EFER_SCE)) this.ud(op);
    this.needCpl0(op);
    if (op.sz !== 64) throw new MachineStop('SYSRET to compatibility mode');
    const rip = this.get64(1);
    if (!(rip >= -0x800000000000 && rip < 0x800000000000)) this.gp(op, 0);
    this.flags = (this.rl[11] & 0x3c7fd7) | 2;
    const base = (this.star[1] >>> 16) & 0xffff;
    this.sreg[1] = (base + 16) | 3; this.sreg[2] = (base + 8) | 3;
    this.setCpl(3);
    return rip;
  }
  iret(op) {
    if (op.sz !== 64) throw new MachineStop(`IRET with a ${op.sz}-bit operand`);
    const m = this.mem;
    const sp = this.get64(4);
    const rd64 = (a) => { const l = m.r32(a); return m.r32(a + 4) * TWO32 + (l >>> 0); };
    const rip = rd64(sp), cs = m.r32(sp + 8) & 0xffff, fl = m.r32(sp + 16), rsp = rd64(sp + 24), ss = m.r32(sp + 32) & 0xffff;
    const newCpl = cs & 3;
    if (newCpl < this.cpl) this.gp(op, cs & 0xfffc);
    let mask = 0x3f7fd5 & ~VM;
    if (this.cpl > 0) mask &= ~IOPL;
    if (this.cpl > this.iopl()) mask &= ~IF;
    const oldCs = this.sreg[1], oldCpl = this.cpl;
    if (newCpl === 3 || (ss & 0xfffc)) {
      if ((ss & 3) !== newCpl) this.gp(op, ss & 0xfffc);
      this.loadSeg(op, 2, ss);                   // checked (and loaded) before CS changes the CPL
    } else this.sreg[2] = ss;
    try { this.loadCs(op, cs); } catch (e) { this.sreg[1] = oldCs; this.setCpl(oldCpl); throw e; }
    this.flags = (this.flags & ~mask) | (fl & mask) | 2;
    this.set64(4, rsp);
    return rip;
  }
  /** JMP/CALL far through a memory pointer (FF /5, FF /3): offset then selector, at op.sz. */
  lfar(op) {
    const n = op.sz >> 3, m = this.mem, a = this.ea(op);
    const off = n === 8 ? m.r32(a + 4) * TWO32 + (m.r32(a) >>> 0) : n === 4 ? m.r32(a) >>> 0 : m.r16(a);
    const sel = m.r16(a + n);
    if ((sel & 3) !== this.cpl && (sel & 0xfffc)) throw new MachineStop('far transfer to another privilege level');
    const oldCs = this.sreg[1];
    this.loadCs(op, sel);
    if (op.sub === SYS.LCALL) {
      const sp = this.get64(4) - 2 * n;
      const put = (at, v) => { if (n === 8) this.wr(at, 64, v | 0, Math.floor(v / TWO32) | 0); else this.wr(at, n * 8, v, 0); };
      put(sp + n, oldCs); put(sp, op.next);
      this.set64(4, sp);
    }
    return off;
  }
  lret(op) {
    const n = op.sz >> 3, m = this.mem, sp = this.get64(4);
    const rip = n === 8 ? m.r32(sp + 4) * TWO32 + (m.r32(sp) >>> 0) : n === 4 ? m.r32(sp) >>> 0 : m.r16(sp);
    const cs = m.r16(sp + n);
    if ((cs & 3) !== this.cpl) throw new MachineStop('far RET to another privilege level');
    this.loadCs(op, cs);
    this.set64(4, sp + 2 * n + op.imm);
    return rip;
  }

  /**
   * Deliver vector `v` through the IDT. `o.err`: the error code (pushed when the vector has one);
   * `o.next`: the RIP to return to (the next instruction for INT n and for an interrupt between
   * instructions; the faulting one otherwise, this.rip); `o.soft`: INT n/INT3, whose gate DPL is
   * checked against CPL. Leaves RIP at the handler.
   */
  deliver(v, o = {}) {
    const m = this.mem;
    const saved = { cpl: this.cpl, rl4: this.rl[4], rh4: this.rh[4] };
    try {
      if (v * 16 + 15 > this.idt.limit) { const f = new CpuFault(13, this.rip); f.err = v * 8 + 2; throw f; }
      const g = this.idt.base + v * 16;
      const g0 = this.sr32(g), g1 = this.sr32(g + 4), g2 = this.sr32(g + 8);
      const type = (g1 >> 8) & 0x1f, dpl = (g1 >> 13) & 3;
      if (type !== 0xe && type !== 0xf) { const f = new CpuFault(13, this.rip); f.err = v * 8 + 2; throw f; }
      if (o.soft && dpl < this.cpl) { const f = new CpuFault(13, o.op ? o.op.addr : this.rip); f.err = v * 8 + 2; throw f; }
      if (!(g1 & 0x8000)) { const f = new CpuFault(11, this.rip); f.err = v * 8 + 2; throw f; }
      const target = g2 * TWO32 + (((g1 & 0xffff0000) | (g0 & 0xffff)) >>> 0);
      const sel = g0 >>> 16, ist = g1 & 7;
      const d = this.desc(null, sel);
      if (!(d[1] & 0x200000)) throw new MachineStop('an interrupt gate to a non-64-bit code segment');
      const newCpl = (d[1] >> 13) & 3;
      const oldCs = this.sreg[1], oldSs = this.sreg[2], oldFlags = this.flags, oldRsp = this.get64(4);
      const ret = o.next !== undefined ? o.next : this.rip;
      let rsp = oldRsp;
      if (newCpl < this.cpl) rsp = this.tssRsp(newCpl);
      if (ist) rsp = this.tssIst(ist);
      rsp = rsp - (((rsp % 16) + 16) % 16);
      this.setCpl(newCpl);
      const push = (val) => { rsp -= 8; this.wr(rsp, 64, val | 0, Math.floor(val / TWO32) | 0); };
      push(oldSs); push(oldRsp); push(oldFlags & ~RF | 0); push(oldCs); push(ret);
      if (HAS_ERR.has(v) && !o.soft && o.err !== undefined) push(o.err >>> 0);
      this.set64(4, rsp);
      if (newCpl !== saved.cpl) this.sreg[2] = newCpl;          // SS: a null selector with RPL = CPL
      this.sreg[1] = (sel & ~3) | newCpl;
      this.flags &= ~(TF | NT | RF | VM | (type === 0xe ? IF : 0));
      this.rip = target;
    } catch (e) {
      this.setCpl(saved.cpl); this.rl[4] = saved.rl4; this.rh[4] = saved.rh4;
      if (e instanceof MachineStop) throw e;
      if (e instanceof CpuFault || e instanceof PageFault) {
        if (v === 8) throw new MachineStop(`triple fault: ${e.message} while delivering a double fault`);
        if (e instanceof PageFault) this.cr2 = e.addr;
        // A fault while delivering a contributory exception (#DE #TS #NP #SS #GP) or a #PF is a #DF;
        // while delivering anything else (INT n, an interrupt, a benign exception) it is delivered
        // itself, at the instruction that was going to be interrupted.
        if (!o.soft && o.next === undefined && CONTRIBUTORY.has(v)) { this.deliver(8, { err: 0 }); return; }
        if (o.op) this.rip = o.op.addr;
        if (e instanceof PageFault) this.deliver(14, { err: e.code });
        else this.deliver(e.vector, { err: e.err !== undefined ? e.err : 0 });
        return;
      }
      throw e;
    }
  }
  tssRsp(cpl) { const a = this.tr.base + 4 + cpl * 8; return this.sr32(a + 4) * TWO32 + (this.sr32(a) >>> 0); }
  tssIst(n) { const a = this.tr.base + 0x24 + (n - 1) * 8; return this.sr32(a + 4) * TWO32 + (this.sr32(a) >>> 0); }

  /** A fault the run let through: deliver it at the faulting instruction (this.rip). */
  fault64(e) {
    if (e instanceof PageFault) { this.cr2 = e.addr; this.deliver(14, { err: e.code }); return; }
    const v = e.vector;
    this.deliver(v, { err: e.err !== undefined ? e.err : 0 });
  }
  /** An external interrupt between instructions. */
  interrupt(v) { this.deliver(v, {}); }
}

export { CF, IF };
