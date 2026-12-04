// cpu64/pc64.js — a 64-bit PC around SysCPU64: RAM, the legacy devices a kernel's console and clock
// need, a run loop that delivers interrupts, and loaders that leave the CPU as a 64-bit boot loader
// does (long mode, paging on, an identity map of the low 4 GiB).
//
// Devices: COM1 (src/uart.js, the 16550A the 32-bit machine has), the 8259 pair (src/pic.js), an
// 8254 PIT (channels 0 and 2, port 61h's gate and OUT2), a CMOS clock (ports 70h/71h), QEMU's
// isa-debug-exit at port F4h (a write stops the machine), and nothing else: a port nobody answers
// reads all ones. uart.js and pic.js are the 32-bit machine's own; they only need onPortRead/Write
// and raiseIRQ/lowerIRQ, which this machine has too.
//
// Time is virtual and deterministic: the TSC is the retired-instruction count plus the ticks skipped
// while halted (SysCPU64.tsc), at TSC_HZ ticks a second. The PIT counts 1,193,182 Hz of that time and
// the CMOS clock starts at EPOCH. HLT skips straight to the next timer event. The CPU runs in slices
// between which interrupts are delivered: long ones while the guest computes, short ones right after
// it touched a port (a guest polling the PIT reads a clock that moves by little).

import { PagedMemory } from './paging.js';
import { SysCPU64, Halt, MachineStop } from './system.js';
import { CpuFault } from './cpu.js';
import { PageFault } from './memory.js';
import { makeUart } from '../uart.js';
import { installPIC } from '../pic.js';

export const TSC_HZ = 100e6;               // virtual TSC: one retired instruction is 10 ns
const PIT_HZ = 1193182;
const EPOCH = Date.UTC(2026, 11, 4) / 1000; // the CMOS clock at TSC 0 (seconds)
const SLICE = 20000, SLICE_IO = 64;

export class PC64 {
  /** `opts.ram` bytes (default 128 MiB); `opts.engine` 'rec' (default) or 'interp'. */
  constructor(opts = {}) {
    this.mem = new PagedMemory(opts.ram || 128 << 20);
    this.cpu = new SysCPU64(this.mem, { engine: opts.engine || 'rec', hot: opts.hot });
    this.portRead = new Map(); this.portWrite = new Map();
    this.ioCount = 0;
    this.cpu.io = {
      in: (p, n) => { this.ioCount++; const h = this.portRead.get(p); return h ? h(p, n) : (n === 1 ? 0xff : n === 2 ? 0xffff : -1); },
      out: (p, n, v) => { this.ioCount++; const h = this.portWrite.get(p); if (h) h(p, n, v); },
    };
    this.pic = installPIC(this);
    this.serial = makeUart(this, 0x3f8, 4);
    this.out = '';
    this.serial.onTx = (b) => { this.out += String.fromCharCode(b); if (this.onSerial) this.onSerial(b); };
    this.onSerial = null;
    this.pit = new PIT(this);
    installCmos(this);
    this.stopped = null;                     // why the machine stopped, once it has
    this.onPortWrite(0xf4, (_p, _n, v) => { this.stopped = `debug-exit ${v & 0xff}`; });
    this.onPortRead(0x4d0, () => 0); this.onPortRead(0x4d1, () => 0);
    this.halted = false;
    this.stats = { irqs: 0, faults: 0, halts: 0, slices: 0 };
  }

  onPortRead(port, fn) { this.portRead.set(port & 0xffff, fn); }
  onPortWrite(port, fn) { this.portWrite.set(port & 0xffff, fn); }
  raiseIRQ(n) { this.pic.raise(n); }
  lowerIRQ(n) { this.pic.lower(n); }
  now() { return this.cpu.tsc(); }

  /**
   * Run until `max` more instructions have retired, `until(machine)` says so (checked between slices),
   * the machine stops (debug exit, a triple fault, HLT with interrupts off) or it waits for an
   * interrupt that no timer will bring. Returns 'limit' | 'until' | 'stop' | 'idle'.
   */
  run(max = Infinity, until = null) {
    const cpu = this.cpu, end = cpu.instret + max;
    for (;;) {
      if (this.stopped) return 'stop';
      if (until && until(this)) return 'until';
      if (cpu.instret >= end) return 'limit';
      this.pit.update();
      if ((cpu.flags & 0x200) && this.pic.pending() >= 0) {
        const v = this.pic.acknowledge();
        this.halted = false; this.stats.irqs++;
        try { cpu.interrupt(v); } catch (e) { if (e instanceof MachineStop) { this.stopped = this.stopped || e.message; return 'stop'; } throw e; }
      }
      if (this.halted) {
        const t = this.pit.nextEvent();
        if (t === Infinity) return 'idle';
        if (t > this.now()) cpu.idle += t - this.now();
        continue;
      }
      let slice = this.ioCount ? SLICE_IO : SLICE;
      slice = Math.min(slice, end - cpu.instret, Math.max(1, this.pit.nextEvent() - this.now()));
      this.ioCount = 0; this.stats.slices++;
      try { cpu.run(NaN, slice); } catch (e) {
        if (e instanceof Halt) { cpu.rip = e.next; this.halted = true; this.stats.halts++; continue; }
        if (e instanceof CpuFault || e instanceof PageFault) {
          this.stats.faults++;
          try { cpu.fault64(e); } catch (e2) { if (e2 instanceof MachineStop) { this.stopped = this.stopped || e2.message; return 'stop'; } throw e2; }
          continue;
        }
        if (e instanceof MachineStop) { this.stopped = this.stopped || e.message; return 'stop'; }
        throw e;
      }
    }
  }

  // ---- boot ----

  /**
   * The state a 64-bit boot loader leaves: the low 4 GiB identity-mapped with 2 MiB pages (tables at
   * 0x1000-0x6fff), a GDT at 0x800 with 64-bit code at 0x10 and data at 0x18 (the selectors Linux's
   * boot protocol names), interrupts off, RIP at `entry`.
   */
  bootState(entry) {
    const m = this.mem, cpu = this.cpu, w64 = (pa, lo, hi) => { m.pw32(pa, lo); m.pw32(pa + 4, hi); };
    m.u8.fill(0, 0x800, 0x7000);
    w64(0x1000, 0x2000 | 3, 0);
    for (let i = 0; i < 4; i++) {
      w64(0x2000 + i * 8, (0x3000 + i * 0x1000) | 3, 0);
      for (let j = 0; j < 512; j++) { const pa = i * 0x40000000 + j * 0x200000; w64(0x3000 + i * 0x1000 + j * 8, (pa | 0x83) | 0, 0); }
    }
    w64(0x810, 0x0000ffff, 0x00af9a00); w64(0x818, 0x0000ffff, 0x00cf9200);
    cpu.gdt = { base: 0x800, limit: 0x1f };
    cpu.idt = { base: 0, limit: 0 };
    cpu.cr3 = 0x1000; m.cr3 = 0x1000; m.paging = true; m.wp = true; m.flush();
    cpu.sreg = [0x18, 0x10, 0x18, 0x18, 0x18, 0x18];
    cpu.setCpl(0);
    cpu.flags = 2;
    cpu.rip = entry;
  }

  /** A flat image with "M64E" and its 64-bit entry at offset 0x40 (tools/x64-sys/kernel.asm), loaded at `at`. */
  loadFlat(bin, at = 0x100000) {
    this.mem.writePhys(at, bin);
    if (String.fromCharCode(...bin.slice(0x40, 0x44)) !== 'M64E') throw new Error('loadFlat: no M64E entry');
    const dv = new DataView(bin.buffer, bin.byteOffset);
    this.bootState(dv.getUint32(0x48, true) + dv.getUint32(0x4c, true) * 2 ** 32);
    this.cpu.set64(4, 0x8000);
  }

  /**
   * Linux, through its 64-bit boot protocol (Documentation/arch/x86/boot.rst): `vmlinux` (the ELF;
   * its PT_LOAD segments go to their physical addresses and RIP to its entry, startup_64, so the
   * bzImage's decompressor is not run), `setup` (optional: the bzImage, for its setup header),
   * `initrd` (bytes, placed at the top of RAM), `cmdline`. boot_params (the zero page) at 0x7000 with
   * an e820 map: RAM below 0x9fc00 and from 1 MiB, the BIOS area reserved.
   */
  loadLinux({ vmlinux, setup = null, initrd = null, cmdline = '' }) {
    const m = this.mem, u8 = m.u8;
    const dv = new DataView(vmlinux.buffer, vmlinux.byteOffset, vmlinux.byteLength);
    if (dv.getUint32(0, false) !== 0x7f454c46 || vmlinux[4] !== 2) throw new Error('loadLinux: not an ELF64');
    const phoff = Number(dv.getBigUint64(0x20, true)), phentsize = dv.getUint16(0x36, true), phnum = dv.getUint16(0x38, true);
    for (let i = 0; i < phnum; i++) {
      const p = phoff + i * phentsize;
      if (dv.getUint32(p, true) !== 1) continue;
      const off = Number(dv.getBigUint64(p + 8, true)), pa = Number(dv.getBigUint64(p + 24, true));
      const filesz = Number(dv.getBigUint64(p + 32, true)), memsz = Number(dv.getBigUint64(p + 40, true));
      u8.set(vmlinux.subarray(off, off + filesz), pa);
      u8.fill(0, pa + filesz, pa + memsz);
    }
    let entry = Number(dv.getBigUint64(0x18, true));
    if (entry < 0 || entry >= 2 ** 63) entry -= 2 ** 64;
    // The zero page.
    const BP = 0x7000, CMD = 0x20000;
    u8.fill(0, BP, BP + 4096);
    const bp = new DataView(u8.buffer, BP, 4096);
    if (setup) {
      const end = 0x202 + setup[0x201];
      u8.set(setup.subarray(0x1f1, end), BP + 0x1f1);
    } else {
      bp.setUint16(0x1fe, 0xaa55, true); bp.setUint32(0x202, 0x53726448, true); bp.setUint16(0x206, 0x020f, true);
    }
    bp.setUint8(0x210, 0xff);                                    // type_of_loader: undefined
    bp.setUint8(0x211, bp.getUint8(0x211) | 0x01);               // LOADED_HIGH
    const cmd = new TextEncoder().encode(cmdline + '\0');
    u8.set(cmd, CMD);
    bp.setUint32(0x228, CMD, true);
    if (initrd) {
      const at = Math.min(m.ramSize, 0x38000000) - Math.ceil(initrd.length / 4096) * 4096 - 0x100000;
      u8.set(initrd, at);
      bp.setUint32(0x218, at, true); bp.setUint32(0x21c, initrd.length, true);
    }
    const e820 = [[0, 0x9fc00, 1], [0x9fc00, 0x400, 2], [0xf0000, 0x10000, 2], [0x100000, m.ramSize - 0x100000, 1]];
    e820.forEach(([a, n, t], i) => {
      bp.setBigUint64(0x2d0 + i * 20, BigInt(a), true); bp.setBigUint64(0x2d0 + i * 20 + 8, BigInt(n), true); bp.setUint32(0x2d0 + i * 20 + 16, t, true);
    });
    bp.setUint8(0x1e8, e820.length);
    this.bootState(entry);
    this.cpu.set64(6, BP);                                       // RSI: boot_params
  }
}

/** The 8254: channels 0 (IRQ 0) and 2 (gated by port 61h bit 0, its OUT on bit 5), modes 0, 2 and 3. */
class PIT {
  constructor(machine) {
    this.m = machine;
    this.ch = [0, 1, 2].map((i) => ({ mode: 2, reload: 0x10000, access: 3, writeHi: false, lo: 0, readHi: false, latch: -1, start: 0, gate: i !== 2, armed: false }));
    this.next0 = Infinity;                    // TSC of channel 0's next interrupt
    this.port61 = 0; this.refresh = 0;
    for (let i = 0; i < 3; i++) {
      machine.onPortWrite(0x40 + i, (_p, _n, v) => this.write(i, v & 0xff));
      machine.onPortRead(0x40 + i, () => this.read(i));
    }
    machine.onPortWrite(0x43, (_p, _n, v) => this.control(v & 0xff));
    machine.onPortRead(0x43, () => 0xff);
    machine.onPortRead(0x61, () => { this.refresh ^= 0x10; return (this.port61 & 3) | this.refresh | (this.out(2) ? 0x20 : 0); });
    machine.onPortWrite(0x61, (_p, _n, v) => {
      const c = this.ch[2], rise = (v & 1) && !(this.port61 & 1);
      this.port61 = v & 0xff; c.gate = (v & 1) !== 0;
      if (rise && c.mode !== 0) c.start = this.ticks();          // modes 2 and 3 restart on a rising gate
    });
  }
  ticks() { return Math.floor(this.m.now() * PIT_HZ / TSC_HZ); }
  tscAt(t) { return Math.ceil(t * TSC_HZ / PIT_HZ); }
  elapsed(i) { return this.ticks() - this.ch[i].start; }
  count(i) {
    const c = this.ch[i], el = this.elapsed(i);
    if (c.mode === 0) return (c.reload - el) & 0xffff;
    if (c.mode === 3) return (c.reload - ((2 * el) % c.reload)) & 0xfffe;
    return c.reload - (el % c.reload);
  }
  out(i) {
    const c = this.ch[i], el = this.elapsed(i);
    if (c.mode === 0) return el >= c.reload;
    if (c.mode === 3) return (el % c.reload) < c.reload / 2;
    return (el % c.reload) !== c.reload - 1;
  }
  control(v) {
    const i = v >> 6;
    if (i === 3) return;                                         // read-back: not implemented
    const c = this.ch[i], access = (v >> 4) & 3;
    if (access === 0) { c.latch = this.count(i); c.readHi = false; return; }
    c.access = access; c.writeHi = false; c.readHi = false; c.latch = -1;
    let mode = (v >> 1) & 7; if (mode > 5) mode -= 4;
    c.mode = mode;
    if (i === 0) { c.armed = false; this.next0 = Infinity; }
  }
  write(i, v) {
    const c = this.ch[i];
    let r;
    if (c.access === 1) r = v;
    else if (c.access === 2) r = v << 8;
    else if (!c.writeHi) { c.lo = v; c.writeHi = true; return; }
    else { r = (v << 8) | c.lo; c.writeHi = false; }
    c.reload = r === 0 ? 0x10000 : r;
    c.start = this.ticks();
    if (i === 0) { c.armed = true; this.next0 = this.tscAt(c.start + c.reload); }
  }
  read(i) {
    const c = this.ch[i];
    let v = c.latch >= 0 ? c.latch : this.count(i);
    if (c.access === 1) { c.latch = -1; return v & 0xff; }
    if (c.access === 2) { c.latch = -1; return (v >> 8) & 0xff; }
    const b = c.readHi ? (v >> 8) & 0xff : v & 0xff;
    if (c.readHi) c.latch = -1;
    c.readHi = !c.readHi;
    return b;
  }
  /** Raise IRQ 0 when channel 0's time has come (once, however many periods went by). */
  update() {
    if (this.m.now() < this.next0) return;
    const c = this.ch[0];
    this.m.raiseIRQ(0);
    if (c.mode === 2 || c.mode === 3) {
      const t = this.ticks(), n = Math.floor((t - c.start) / c.reload) + 1;
      this.next0 = this.tscAt(c.start + n * c.reload);
    } else { this.next0 = Infinity; c.armed = false; }
  }
  nextEvent() { return this.next0; }
}

/** The CMOS clock: BCD, 24 hours, EPOCH plus the virtual seconds; registers A-D as a settled RTC reads. */
function installCmos(machine) {
  let index = 0;
  const ram = new Uint8Array(128);
  const bcd = (v) => ((v / 10) | 0) * 16 + (v % 10);
  machine.onPortWrite(0x70, (_p, _n, v) => { index = v & 0x7f; });
  machine.onPortRead(0x70, () => index);
  machine.onPortWrite(0x71, (_p, _n, v) => { if (index > 0x0d) ram[index] = v; });
  machine.onPortRead(0x71, () => {
    const d = new Date((EPOCH + Math.floor(machine.now() / TSC_HZ)) * 1000);
    switch (index) {
      case 0x00: return bcd(d.getUTCSeconds());
      case 0x02: return bcd(d.getUTCMinutes());
      case 0x04: return bcd(d.getUTCHours());
      case 0x06: return d.getUTCDay() + 1;
      case 0x07: return bcd(d.getUTCDate());
      case 0x08: return bcd(d.getUTCMonth() + 1);
      case 0x09: return bcd(d.getUTCFullYear() % 100);
      case 0x32: return bcd(Math.floor(d.getUTCFullYear() / 100));
      case 0x0a: return 0x26;
      case 0x0b: return 0x02;
      case 0x0c: return 0;
      case 0x0d: return 0x80;
      default: return ram[index];
    }
  });
}
