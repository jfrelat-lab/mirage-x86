// clock.js — the page's guest clock when guest time is cpu.cycles (the timer, the TSC, every device
// on one clock, as headless) but should keep to the wall clock.
//
// Two modes:
//   - 'held': a fixed speed (Machine's `mips`), never ahead of real time. The page stops running the
//     CPU while cpu.cycles is past the wall clock's share; a host that cannot keep up runs it slower
//     than real time, as a slow PC would, and drops the backlog rather than racing to catch up.
//   - 'auto': unthrottled. In long mode the instructions a guest second holds follow what the host
//     runs (lm.setScale, src/cpu64/pclong.js), so the guest CPU is as fast as the host lets it be
//     while its time keeps to the wall clock: a 1000 Hz kernel gets its 1000 ticks a real second.
//     QEMU's -icount shift=auto does the same. The 32-bit phase before long mode (a boot loader)
//     cannot change its rate (a cycle is an instruction there), so it runs as turbo does.
//
// Nothing here runs headless: the tools keep the deterministic clock.

import { PIT_HZ } from './machine.js';

const WINDOW_MS = 500;          // the auto clock's measuring window
const BACKLOG_S = 0.25;         // behind by more than this, the clock drops the rest (a hidden tab)

export class GuestClock {
  constructor(mc, mode) {
    this.mc = mc; this.mode = mode;
    this.w0 = -1; this.c0 = 0;
    this.winT = -1; this.winI = 0; this.busy = 0;
  }
  cps() { return PIT_HZ * this.mc.pitBase; }
  /** The cycle count the guest may run to at wall time `now` (ms); Infinity when it is not held. */
  limit(now) {
    const c = this.mc.cpu.cycles, cps = this.cps();
    if (this.mode === 'auto' && !this.mc.long) return Infinity;          // the 32-bit phase: turbo
    if (this.w0 < 0 || (now - this.w0) / 1000 * cps + this.c0 - c > BACKLOG_S * cps) { this.w0 = now; this.c0 = c; }
    return this.c0 + (now - this.w0) / 1000 * cps;
  }
  /** Time the page spent running the CPU (ms), for the auto clock's measure of the host's speed. */
  ran(ms) { this.busy += ms; }
  /** The auto clock: every WINDOW_MS, long mode's scale set from the host's instruction rate. */
  adapt(now) {
    const lm = this.mc.long;
    if (this.mode !== 'auto' || !lm || !lm.setScale) return;
    const i = lm.cpu.instret;
    if (this.winT < 0) { this.winT = now; this.winI = i; this.busy = 0; return; }
    if (now - this.winT < WINDOW_MS) return;
    const ran = i - this.winI, busy = this.busy;
    this.winT = now; this.winI = i; this.busy = 0;
    if (busy < WINDOW_MS / 10 || ran < 1e5) return;                     // mostly idle: nothing to measure
    // Instructions a guest second at the host's speed, with a tenth kept for the page; then the
    // backlog: behind the wall clock, fewer instructions a second, so time catches up.
    let s = 0.9 * ran / (busy / 1000) / this.cps();
    const lag = (this.c0 + (now - this.w0) / 1000 * this.cps() - this.mc.cpu.cycles) / this.cps();
    if (lag > 0.05) s *= 0.8;
    s = Math.max(0.05, 0.5 * lm.scale + 0.5 * s);
    if (Math.abs(s - lm.scale) > 0.02 * lm.scale) lm.setScale(s);
  }
  /** Guest instructions a guest second now (for the status line). */
  mips() { const lm = this.mc.long; return this.cps() * (lm ? lm.scale : 1) / 1e6; }
}
