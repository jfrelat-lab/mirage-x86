// apic.js — the local APIC (FEE00000h) and one 82093AA I/O APIC (FEC00000h) of a uniprocessor PC,
// with the MADT that tells the OS where they are (src/acpi.js builds it when machine.lapic exists).
//
// Optional: `installBIOS(machine, { apic: true })`, MIRAGE_APIC=1 in the tools, `?apic=1` on boot.html.
// It brings ACPI (the MADT is how an OS finds the APICs) and the PCI bus with it, as QEMU's -M pc has
// all three. Off, nothing here exists: CPUID says no APIC, MSR 1Bh reads zero, FEE00000h is not there.
//
// The state at hand-off is what SeaBIOS leaves: the local APIC enabled (SVR 1FFh), LINT0 ExtINT and
// LINT1 NMI — "virtual wire", the 8259's INTR passing through LINT0 — and every I/O APIC entry masked.
// An OS that never touches the APICs therefore runs on the 8259 as before. One that does masks LINT0
// (machine.picCut: the 8259 no longer reaches the CPU) and routes its IRQs through the I/O APIC
// instead: ISA IRQ n on pin n, except the PIT's IRQ 0 on pin 2, as the MADT's override says.
//
// Reached through paging only (src/memory.js `mmio`): every OS that programs an APIC maps it first.
// The local APIC's timer counts one bus clock per guest cycle, divided by its divide register; TSC
// deadline mode is not offered (CPUID leaf 1 ECX bit 24 stays clear). One CPU, so an IPI can only be a
// self-IPI; INIT and STARTUP to others are accepted and go nowhere, and the ICR is always idle.
//
// References: Intel SDM vol. 3A ch. 10 (the local APIC's registers and their reset values); the
// 82093AA datasheet (the I/O APIC); QEMU 11.1 with SeaBIOS as the oracle for both and for the MADT.

import { snapHook } from './snapshot.js';

export const LAPIC_BASE = 0xfee00000, IOAPIC_BASE = 0xfec00000;
const MASKED = 0x10000;
// The local APIC's registers (offset >> 4).
const ID = 0x2, VER = 0x3, TPR = 0x8, APR = 0x9, PPR = 0xa, EOI = 0xb, RRD = 0xc, LDR = 0xd, DFR = 0xe, SVR = 0xf;
const ISR0 = 0x10, TMR0 = 0x18, IRR0 = 0x20, ESR = 0x28, CMCI = 0x2f, ICRLO = 0x30, ICRHI = 0x31;
const LVT_TIMER = 0x32, LVT_THERMAL = 0x33, LVT_PERF = 0x34, LVT_LINT0 = 0x35, LVT_LINT1 = 0x36, LVT_ERROR = 0x37;
const TIMER_INIT = 0x38, TIMER_CUR = 0x39, TIMER_DIV = 0x3e;
const PINS = 24;

/** ISA IRQ -> I/O APIC pin: identity, but the PIT's IRQ 0 is on pin 2 (the MADT's override). */
export const isaPin = (irq) => (irq === 0 ? 2 : irq);

export function installAPIC(machine) {
  const cpu = machine.cpu, mem = machine.mem;

  // ---- the local APIC ----
  const irr = new Uint32Array(8), isr = new Uint32Array(8), tmr = new Uint32Array(8);
  const lvt = new Uint32Array(7);               // timer, thermal, perf, LINT0, LINT1, error, CMCI
  let tpr = 0, svr = 0x1ff, ldr = 0, dfr = 0xffffffff, esr = 0, icrLo = 0, icrHi = 0;
  let timerInit = 0, timerDiv = 0, timerStart = 0, timerFire = Infinity;
  let enabled = true;                           // IA32_APIC_BASE bit 11 (global enable)
  lvt.fill(MASKED);
  lvt[3] = 0x700;                               // LINT0: ExtINT, unmasked — virtual wire, as SeaBIOS leaves it
  lvt[4] = 0x400;                               // LINT1: NMI

  const swOn = () => enabled && (svr & 0x100) !== 0;
  const top = (v) => { for (let i = 7; i >= 0; i--) if (v[i]) return i * 32 + 31 - Math.clz32(v[i]); return -1; };
  const ppr = () => { const s = top(isr), sc = s < 0 ? 0 : s & 0xf0; return (tpr & 0xf0) >= sc ? tpr & 0xff : sc; };
  const divisor = () => { const d = (timerDiv & 3) | ((timerDiv & 8) >> 1); return d === 7 ? 1 : 2 << d; };
  // The 8259 reaches the CPU only through LINT0 in ExtINT mode, unmasked, while the APIC is enabled
  // (with the APIC globally disabled LINT0 is the INTR pin itself).
  const updateCut = () => {
    machine.picCut = enabled && (!swOn() || (lvt[3] & MASKED) !== 0 || ((lvt[3] >> 8) & 7) !== 7);
  };

  /** A fixed interrupt arrives at the local APIC: into IRR, delivered at the next boundary with IF. */
  const accept = (vec, level) => {
    vec &= 0xff;
    if (vec < 16) { esr |= 0x40; return; }       // "received illegal vector"
    if (!swOn()) return;
    irr[vec >> 5] |= 1 << (vec & 31);
    if (level) tmr[vec >> 5] |= 1 << (vec & 31); else tmr[vec >> 5] &= ~(1 << (vec & 31));
    machine.hwIrqPending = true;
  };

  const lapic = {
    accept,
    /** The run loop, at a block boundary with IF set: the highest pending vector above the
     *  processor priority goes in service and through the IDT. */
    deliver() {
      if (!(cpu.flags & 0x200)) return false;
      const v = lapic.claim();
      if (v < 0) return false;
      cpu.halted = false;
      machine.protInt(v);
      if (top(irr) >= 0) machine.hwIrqPending = true;
      return true;
    },
    /** The highest pending vector above the processor priority, moved from IRR to ISR, or -1; the
     *  caller has checked IF and delivers it (src/cpu64/pclong.js in long mode). */
    claim() {
      if (!swOn()) return -1;
      const v = top(irr);
      if (v < 0 || (v & 0xf0) <= (ppr() & 0xf0)) return -1;
      irr[v >> 5] &= ~(1 << (v & 31));
      isr[v >> 5] |= 1 << (v & 31);
      return v;
    },
    pendingVector: () => top(irr),
  };

  const timerArm = () => {
    if (!timerInit) { timerFire = Infinity; return; }
    timerFire = timerStart + timerInit * divisor();
    machine.armDevice(timerFire);
  };
  const timerCount = () => {
    if (!timerInit) return 0;
    const el = Math.floor((cpu.cycles - timerStart) / divisor());
    if (el < timerInit) return timerInit - el;
    return ((lvt[0] >> 17) & 3) === 1 ? timerInit - (el % timerInit) : 0;
  };
  /** From serviceDevices: the timer's count reached zero. */
  const timerPoll = () => {
    if (cpu.cycles < timerFire) { if (timerFire !== Infinity) machine.armDevice(timerFire); return; }
    if (!(lvt[0] & MASKED)) accept(lvt[0] & 0xff, false);
    if (((lvt[0] >> 17) & 3) === 1 && timerInit) {
      const per = timerInit * divisor();
      timerStart = timerFire + Math.floor((cpu.cycles - timerFire) / per) * per;   // missed periods are one
      timerFire = timerStart + per;
      machine.armDevice(timerFire);
    } else timerFire = Infinity;
  };

  const eoi = () => {
    const v = top(isr);
    if (v < 0) return;
    isr[v >> 5] &= ~(1 << (v & 31));
    if (tmr[v >> 5] & (1 << (v & 31))) ioapic.eoi(v);
    if (top(irr) >= 0) machine.hwIrqPending = true;
  };

  const lread = (r) => {
    switch (r) {
      case ID: return 0;                         // APIC ID 0, the MADT's
      case VER: return 0x00050014;               // version 14h, six LVT entries (QEMU's)
      case TPR: return tpr;
      case APR: return 0;
      case PPR: return ppr();
      case LDR: return ldr;
      case DFR: return dfr;
      case SVR: return svr;
      case ESR: return esr;
      case ICRLO: return icrLo & ~0x1000;        // delivery status: always idle
      case ICRHI: return icrHi;
      case TIMER_INIT: return timerInit;
      case TIMER_CUR: return timerCount() >>> 0;
      case TIMER_DIV: return timerDiv;
      case CMCI: return lvt[6];
      default:
        if (r >= ISR0 && r < ISR0 + 8) return isr[r - ISR0];
        if (r >= TMR0 && r < TMR0 + 8) return tmr[r - TMR0];
        if (r >= IRR0 && r < IRR0 + 8) return irr[r - IRR0];
        if (r >= LVT_TIMER && r <= LVT_ERROR) return lvt[r - LVT_TIMER];
        return 0;
    }
  };
  const lwrite = (r, v) => {
    v >>>= 0;
    switch (r) {
      case TPR: tpr = v & 0xff; if (top(irr) >= 0) machine.hwIrqPending = true; break;
      case EOI: eoi(); break;
      case LDR: ldr = v & 0xff000000; break;
      case DFR: dfr = v | 0x0fffffff; break;
      case SVR: {
        svr = v & 0x13ff;
        if (!(svr & 0x100)) for (let i = 0; i < 6; i++) lvt[i] |= MASKED;   // software-disabled: all masked
        updateCut();
        break;
      }
      case ESR: esr = 0; break;
      case ICRHI: icrHi = v & 0xff000000; break;
      case ICRLO: {
        icrLo = v & 0x000ccfff;
        const mode = (v >> 8) & 7, short = (v >> 18) & 3, dest = icrHi >>> 24;
        // A fixed IPI to ourselves: shorthand "self" or "all including self", or our ID / broadcast.
        const self = short === 1 || short === 2 || (short === 0 && (dest === 0 || dest === 0xff));
        if (mode === 0 && self) accept(v & 0xff, false);
        break;
      }
      case TIMER_INIT: timerInit = v; timerStart = cpu.cycles; timerArm(); break;
      case TIMER_DIV: timerDiv = v & 0xb; break;
      case CMCI: lvt[6] = v & 0x117ff; break;
      default:
        if (r >= LVT_TIMER && r <= LVT_ERROR) {
          const i = r - LVT_TIMER;
          // Writable bits: the vector, delivery mode (not for the timer and error), polarity and trigger
          // (LINT only), the mask, and the timer's mode.
          const keep = i === 0 ? 0x700ff : (i === 3 || i === 4) ? 0x1a7ff : 0x107ff;
          lvt[i] = (v & keep) | (swOn() ? 0 : MASKED);
          if (i === 3) updateCut();
          if (i === 0) timerArm();
        }
    }
  };

  // ---- the I/O APIC ----
  const red = new Uint32Array(PINS * 2);        // [low, high] per pin
  for (let p = 0; p < PINS; p++) red[2 * p] = MASKED;
  let ioSel = 0, ioId = 0;
  const ioapic = {
    /** A device's ISA IRQ: if its pin is unmasked, to the local APIC instead of the 8259. Returns
     *  whether the I/O APIC took it (the caller then does not offer it to the 8259). */
    take(irq) {
      const p = isaPin(irq), lo = red[2 * p];
      if (lo & MASKED) return false;
      const level = (lo & 0x8000) !== 0;
      if (level) { if (lo & 0x4000) return true; red[2 * p] = lo | 0x4000; }   // remote IRR: one in flight
      const mode = (lo >> 8) & 7;
      if (mode === 0 || mode === 1) accept(lo & 0xff, level);   // fixed, lowest priority (one CPU)
      return true;
    },
    /** The local APIC's EOI for a level-triggered vector clears the remote IRR of its pins. */
    eoi(vec) { for (let p = 0; p < PINS; p++) if ((red[2 * p] & 0xff) === vec) red[2 * p] &= ~0x4000; },
    routed: (irq) => !(red[2 * isaPin(irq)] & MASKED),
  };
  const ioRead = (o) => {
    if (o === 0x00) return ioSel;
    if (o !== 0x10) return 0;
    if (ioSel === 0) return ioId << 24;
    if (ioSel === 1) return 0x00170020;          // 24 entries, version 20h (QEMU's)
    if (ioSel === 2) return ioId << 24;          // arbitration ID
    if (ioSel >= 0x10 && ioSel < 0x10 + PINS * 2) return red[ioSel - 0x10];
    return 0;
  };
  const ioWrite = (o, v) => {
    if (o === 0x00) { ioSel = v & 0xff; return; }
    if (o === 0x40) { ioapic.eoi(v & 0xff); return; }   // the EOI register of later versions
    if (o !== 0x10) return;
    if (ioSel === 0) ioId = (v >>> 24) & 0x0f;
    else if (ioSel >= 0x10 && ioSel < 0x10 + PINS * 2) {
      const i = ioSel - 0x10;
      if (i & 1) red[i] = v & 0xff000000;
      else {
        red[i] = (red[i] & 0x5000) | (v & 0x1afff);   // delivery status and remote IRR are read-only
        // Unmasking a pin whose line is up: a level request the 8259 still holds is the I/O APIC's now.
        if (!(v & MASKED) && machine.irqPendingMask) machine.hwIrqPending = true;
      }
    }
  };

  // ---- the window: physical FEE00000h-FEE00FFFh and FEC00000h-FEC000FFh ----
  const at = (a, size, rd) => {
    const page = (a & ~0xfff) >>> 0;
    if (page === LAPIC_BASE) return rd ? lread((a & 0xff0) >> 4) : null;
    if (((a & ~0xff) >>> 0) === IOAPIC_BASE) return rd ? ioRead(a & 0xf0) : null;
    return rd ? 0xffffffff : null;
  };
  mem.mmio = {
    has: (a) => { const p = (a & ~0xfff) >>> 0; return p === LAPIC_BASE || p === IOAPIC_BASE; },
    read(a, size) {
      const v = at((a & ~3) >>> 0, 4, true) >>> 0, sh = (a & 3) * 8;
      return size === 4 ? v : (v >>> sh) & (size === 1 ? 0xff : 0xffff);
    },
    write(a, size, v) {
      const al = (a & ~3) >>> 0;
      if (size !== 4) {                          // a narrow write: merged into the register's dword
        const sh = (a & 3) * 8, m = (size === 1 ? 0xff : 0xffff) << sh;
        v = ((this.read(al, 4) & ~m) | ((v << sh) & m)) >>> 0;
      }
      if (((al & ~0xfff) >>> 0) === LAPIC_BASE) lwrite((al & 0xff0) >> 4, v);
      else if (((al & ~0xff) >>> 0) === IOAPIC_BASE) ioWrite(al & 0xf0, v);
    },
  };

  // ---- IA32_APIC_BASE (MSR 1Bh): BSP, enabled, at FEE00000h; bit 11 turns the APIC off ----
  cpu.lapic = {
    msr: () => (LAPIC_BASE | 0x100 | (enabled ? 0x800 : 0)) >>> 0,
    setMsr: (lo) => { enabled = (lo & 0x800) !== 0; updateCut(); },
  };

  const prevPoll = machine.lapicPoll;
  machine.lapicPoll = prevPoll ? () => { prevPoll(); timerPoll(); } : timerPoll;
  updateCut();

  snapHook(machine, 'apic', () => ({
    irr: [...irr], isr: [...isr], tmr: [...tmr], lvt: [...lvt], red: [...red],
    tpr, svr, ldr, dfr, esr, icrLo, icrHi, timerInit, timerDiv, timerStart, timerFire: timerFire === Infinity ? -1 : timerFire,
    enabled, ioSel, ioId,
  }), (o) => {
    irr.set(o.irr); isr.set(o.isr); tmr.set(o.tmr); lvt.set(o.lvt); red.set(o.red);
    ({ tpr, svr, ldr, dfr, esr, icrLo, icrHi, timerInit, timerDiv, timerStart, enabled, ioSel, ioId } = o);
    timerFire = o.timerFire < 0 ? Infinity : o.timerFire;
    updateCut();
    if (timerFire !== Infinity) machine.armDevice(timerFire);
  });

  lapic.regs = () => ({ tpr, svr, lvt: [...lvt], irr: top(irr), isr: top(isr), timerInit, timerDiv, enabled, cut: machine.picCut });
  ioapic.entry = (p) => [red[2 * p], red[2 * p + 1]];
  machine.lapic = lapic;
  machine.ioapic = ioapic;
  machine.apicPages = [LAPIC_BASE, IOAPIC_BASE];   // the two windows, for the long-mode memory (src/cpu64/pclong.js)
  return { lapic, ioapic };
}
