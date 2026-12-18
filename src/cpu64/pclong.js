// cpu64/pclong.js — the 32-bit PC with an x86-64 CPU: its BIOS, devices and RAM, real and protected
// mode on the 32-bit core, long mode on SysCPU64. docs/notes/x86-64-pc.md has the design.
//
// One CPU, two engines, one hand-over. The 'x86-64' profile (src/cpu-profile.js) makes the 32-bit core
// answer CPUID as the 64-bit CPU does, keep EFER, and treat CR0.PG with EFER.LME as long-mode
// activation; the far transfer into a 64-bit code segment that follows sets cpu.longEntry, the run
// loop (Machine.runSlice) ends the slice there and calls enterLongMode(machine): the architectural
// state moves to a SysCPU64 over the SAME RAM bytes, and from then on the machine's slices run it.
// There is no way back: leaving long mode (CR0.PG or EFER.LME cleared, a far transfer to a 32-bit
// segment) stops the machine with a message, as it does on PC64.
//
// What the machine's devices see does not change: the CPU's port accesses go to the same tables
// (Machine.portRead/portWrite), the 8259 is the same, the PIT and the RTC still run off cpu.cycles,
// which this loop keeps moving. Interrupts are what changes: in long mode every line a device raises
// (IRQ0 from the PIT schedule, IRQ1/IRQ12 from the 8042, raiseIRQ's lines) goes to the I/O APIC when
// the machine has one (src/apic.js) and the OS has unmasked its pin, to the 8259 otherwise; what the
// local APIC or (unless LINT0 cuts it off) the 8259 presents is delivered through the 64-bit IDT.
// The APICs' registers are the same objects in both modes. The Machine's own delivery paths (protInt,
// the real-mode IVT, DPMI) are 32-bit and replaced on this machine instance, never patched in the
// class: the 32-bit machine's code and speed are untouched.
//
// Time. The 32-bit machine counts one cycle per instruction, 3.32 M a second of guest time (pitBase
// per 18.2 Hz tick), the rate the DOS corpus is timed by. In long mode an instruction is LONG_SCALE
// times shorter: cpu.cycles advances by one every 30 instructions, so a guest second is ~100 M
// instructions, as on PC64 (a 1000 Hz kernel tick at 3.3 M instructions a second would leave the
// kernel little else to do). The TSC is the retired-instruction count plus what HLT skipped, the
// same clock in instruction units.

import { PagedMemory } from './paging.js';
import { SysCPU64, Halt, MachineStop } from './system.js';
import { CpuFault } from './cpu.js';
import { PageFault } from './memory.js';
import { ES, CS, SS, DS, FS, GS, IF } from '../cpu.js';

import { LONG_SCALE } from '../cpuid.js';   // 64-bit instructions per cpu.cycles tick, by default
export { LONG_SCALE };

/** Long mode's instructions per cpu.cycles tick: LONG_SCALE, or 1 when the machine was given a speed
 *  (machine.mips: its pitBase is then that many instructions a guest second in every mode). */
export function longScale(machine) { return machine.mips ? 1 : LONG_SCALE; }
const SLICE = 20000, SLICE_IO = 64;

/** RAM shared with the 32-bit Memory; the planar VGA window (A0000-AFFFF, when a planar or banked VBE
 *  mode routes it) goes to vga.js and is never cached in the TLB. */
class PCMemory64 extends PagedMemory {
  constructor(mem) {
    super(mem.size, mem.u8);
    this.pcmem = mem;
  }
  fill(a, write) {
    // translate() first: the window test needs the physical address; RAM pages go through PagedMemory.
    const pa = this.translate(a, write);
    if (pa >= 0xa0000 && pa < 0xb0000) return pa;
    return super.fill(a, write);
  }
  pr(pa, n) {
    const m = this.pcmem;
    if (pa >= 0xa0000 && pa < 0xb0000 && m.planar) {
      let v = 0;
      for (let k = 0; k < n; k++) v |= m.vga.readByte(pa + k) << (8 * k);
      return n === 4 ? v : v & (n === 2 ? 0xffff : 0xff);
    }
    return super.pr(pa, n);
  }
  pw(pa, n, v) {
    const m = this.pcmem;
    if (pa >= 0xa0000 && pa < 0xb0000 && m.planar) { for (let k = 0; k < n; k++) m.vga.writeByte(pa + k, (v >> (8 * k)) & 0xff); return; }
    super.pw(pa, n, v);
  }
}

/**
 * The hand-over: `machine.cpu` (the 32-bit core, just past its far transfer into a 64-bit code
 * segment) becomes a SysCPU64 in `machine.cpu64`, and the machine's run loop and interrupt paths
 * become the long-mode ones. `opts.engine`: 'rec' (default) or 'interp'.
 */
export function enterLongMode(machine, opts = {}) {
  const c = machine.cpu, mem = new PCMemory64(machine.mem);
  const cpu = new SysCPU64(mem, { engine: opts.engine || (typeof process !== 'undefined' && process.env && process.env.MIRAGE_LONG_ENGINE) || 'rec' });
  if (c.profile && c.profile.vendor) cpu.vendor = c.profile.vendor;
  for (let i = 0; i < 8; i++) { cpu.rl[i] = c.reg[i] | 0; cpu.rh[i] = 0; }
  cpu.rip = c.eip >>> 0;
  cpu.flags = (c.flags & 0x3f7fd5) | 2;
  cpu.cr0 = c.cr0Long | 0x10; cpu.cr2 = c.cr2 >>> 0; cpu.cr3 = (c.cr3 & ~0xfff) >>> 0; cpu.cr4 = c.cr4 >>> 0;
  cpu.efer = (c.efer & 0x901) | 0x400;
  mem.cr3 = cpu.cr3; mem.paging = true; mem.wp = (cpu.cr0 & 0x10000) !== 0; mem.nxe = (cpu.efer & 0x800) !== 0; mem.flush();
  cpu.gdt = { base: c.gdtr.base >>> 0, limit: c.gdtr.limit };
  cpu.idt = { base: c.idtr.base >>> 0, limit: c.idtr.limit };
  cpu.tr = { sel: c.tr.sel, base: c.tr.base >>> 0, limit: c.tr.limit };
  if (c.pat) cpu.msr.set(0x277, c.pat);
  // Long mode cannot call INT 10h: an OS that changes the VGA's mode writes its registers, and the A000
  // window's routing follows them from now on, as with a real VGA BIOS (src/vga.js hwRoute).
  if (machine.vga && machine.vga.hwRoute) { machine.vga.hw = true; machine.vga.hwRoute(); }
  // A device read or written sees the time of that instruction, not of the slice's start: Haiku calibrates the
  // local APIC's timer against the PIT within one slice, and a count that stood still made every timeout zero.
  const now = () => { c.cycles = lm.base + Math.floor((cpu.instret + cpu.ran + cpu.idle - lm.i0) / lm.scale); };
  if (machine.lapic) {                                 // the APICs: CPUID's bit, MSR 1Bh and their two pages
    const w = machine.mem.mmio;
    cpu.apic = true; cpu.lapicMsr = c.lapic;
    for (const base of machine.apicPages) mem.map(base, 0x1000, (o, n) => { now(); return w.read(base + o, n); }, (o, n, v) => { now(); w.write(base + o, n, v); });
  }
  cpu.ldtSel = c.ldtr.sel || 0; cpu.ldt = c.ldtr.sel & 0xfffc ? { base: c.ldtr.base >>> 0, limit: c.ldtr.limit } : { base: 0, limit: -1 };
  cpu.sreg = [c.seg[ES], c.seg[CS], c.seg[SS], c.seg[DS], c.seg[FS], c.seg[GS]];
  cpu.fsBase = c.base[FS] >>> 0; cpu.gsBase = c.base[GS] >>> 0;
  cpu.setCpl(c.seg[CS] & 3);
  cpu.io = { in: (p, n) => { lm.io++; now(); return c.ioRead(p & 0xffff, n); }, out: (p, n, v) => { lm.io++; now(); c.ioWrite(p & 0xffff, n, n === 4 ? v >>> 0 : v); } };
  if (typeof process !== 'undefined' && process.env && process.env.MIRAGE_LONG_LOG) cpu.log = (m) => console.error('[long] ' + m);
  // Time anchors: cpu.cycles = base + (instret + idle - i0) / scale. The scale moves only at an anchor
  // (setScale: the auto clock), so guest time never jumps; the TSC keeps the rate it started with.
  const scale = longScale(machine);
  const lm = { cpu, base: c.cycles, i0: 0, scale, tsc0: Math.floor(c.cycles * c.tscScale), tscRate: 1, io: 0, stats: { irqs: 0, faults: 0, halts: 0, slices: 0 }, stopped: null };
  machine.cpu64 = cpu;
  machine.long = lm;
  c.halted = false;
  installLongPaths(machine, lm);
}

function installLongPaths(machine, lm) {
  const c = machine.cpu, cpu = lm.cpu, pic = machine.pic;
  // The TSC counts guest time at the starting scale's rate: the instruction count while the scale stays.
  const scale0 = lm.scale;
  cpu.tsc = () => lm.tsc0 + Math.floor((cpu.instret + cpu.ran + cpu.idle - lm.i0) * lm.tscRate);   // exact, mid-run too
  /** Re-anchor at the present moment with `s` instructions per cycle (the auto clock's rate). */
  lm.setScale = (s) => {
    sync();
    const t = cpu.tsc(), i = cpu.instret + cpu.idle;
    lm.base = c.cycles; lm.i0 = i; lm.tsc0 = t; lm.scale = s; lm.tscRate = scale0 / s;
  };
  const sync = () => {
    c.cycles = lm.base + Math.floor((cpu.instret + cpu.idle - lm.i0) / lm.scale);
    c.flags = (c.flags & ~IF) | (cpu.flags & IF);
  };
  lm.sync = sync;
  // Every device line goes to the I/O APIC's pin if the OS unmasked it, else to the 8259; what they
  // present is taken between slices (below).
  const lapic = machine.lapic || null, ioapic = machine.ioapic || null;
  const line = ioapic ? (n) => { if (!ioapic.take(n)) pic.raise(n); } : (n) => pic.raise(n);
  const latch = () => {
    machine.hwIrqPending = false;
    if (machine.kbIrqPending) { machine.kbIrqPending = false; line(1); }
    if (machine.mouseIrqPending) { machine.mouseIrqPending = false; line(12); }
    if (machine.irqPendingMask) { for (let n = 0; n < 16; n++) if (machine.irqPendingMask & (1 << n)) line(n); machine.irqPendingMask = 0; }
    if (machine.timerLatched) { machine.timerLatched = false; line(0); }
  };
  /** The vector to deliver now (IF is set): the local APIC's first, then the 8259's unless LINT0 cuts it off. */
  const pending = () => {
    const v = lapic !== null ? lapic.claim() : -1;
    if (v >= 0) return v;
    return !machine.picCut && pic.pending() >= 0 ? pic.acknowledge() : -1;
  };
  machine.tickTimer = () => { line(0); };              // the browser's wall-clock tick
  machine.raiseKeyboardIRQ = () => { line(1); return true; };
  machine.raiseMouseIRQ = () => { machine.mouseIrqPending = false; line(12); return true; };
  machine.deliverIRQ = (n) => { line(n); return true; };
  machine.serviceHwInts = latch;
  machine.drainPIC = () => {};
  machine.protInt = () => { throw new Error('protInt in long mode'); };
  machine.idtGatePresent = (n) => {
    if (n * 16 + 15 > cpu.idt.limit) return false;
    try { return (cpu.sr32(cpu.idt.base + n * 16 + 4) & 0x8000) !== 0; } catch { return false; }
  };
  const stop = (e) => {
    lm.stopped = lm.stopped || String(e.message || e);
    c.halted = true;
    if (machine.onError) machine.onError(e); else throw e;
  };
  /** A slice of `maxBlocks` x 8 instructions (the 32-bit loop's unit is a block). Returns instructions. */
  machine.runSlice = (maxBlocks = 100000) => {
    if (lm.stopped) return 0;
    machine.blocked = false;
    const budget = maxBlocks * 8, i0 = cpu.instret + cpu.idle;   // halted time counts against the slice too
    sync();
    while (cpu.instret + cpu.idle - i0 < budget) {
      // Time: the PIT's IRQ 0 schedule (headless), the RTC's periodic interrupt, device deadlines.
      if (machine.timerAuto && c.cycles >= machine.nextTimerCycle) {
        if (c.cycles - machine.nextTimerCycle > 8 * machine.pitReload) machine.nextTimerCycle = c.cycles;
        machine.nextTimerCycle += machine.pitReload;
        line(0);
      }
      if (c.cycles >= machine.devDeadline) machine.serviceDevices();
      if (machine.rtcPoll) machine.rtcPoll();
      latch();
      const v = cpu.flags & IF ? pending() : -1;
      if (v >= 0) {
        c.halted = false; lm.stats.irqs++;
        try { cpu.interrupt(v); } catch (e) { if (e instanceof MachineStop) { stop(e); return cpu.instret + cpu.idle - i0; } throw e; }
      }
      if (c.halted) {
        if (!machine.timerAuto) break;                  // the browser: the wall-clock tick wakes it
        const next = Math.min(machine.nextTimerCycle, machine.devDeadline);
        if (next === Infinity) break;
        if (next > c.cycles) { cpu.idle += Math.ceil((next - c.cycles) * lm.scale); sync(); }
        continue;
      }
      let n = lm.io ? SLICE_IO : SLICE;
      if (machine.timerAuto) n = Math.min(n, Math.max(1, Math.ceil((machine.nextTimerCycle - c.cycles) * lm.scale)));
      n = Math.max(1, Math.min(n, budget - (cpu.instret + cpu.idle - i0)));
      lm.io = 0; lm.stats.slices++;
      try { cpu.run(NaN, n); } catch (e) {
        if (e instanceof Halt) { cpu.rip = e.next; c.halted = true; lm.stats.halts++; }
        else if (e instanceof CpuFault || e instanceof PageFault) {
          lm.stats.faults++;
          try { cpu.fault64(e); } catch (e2) { if (e2 instanceof MachineStop) { sync(); stop(e2); return cpu.instret + cpu.idle - i0; } throw e2; }
        } else if (e instanceof MachineStop) { sync(); stop(e); return cpu.instret + cpu.idle - i0; }
        else throw e;
      }
      sync();
    }
    sync();
    return cpu.instret + cpu.idle - i0;
  };
}
