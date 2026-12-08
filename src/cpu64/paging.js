// cpu64/paging.js — physical memory and x86-64 paging, for cpu64's system mode (system.js).
//
// PagedMemory gives the CPU the same six accessors as FlatMemory (r8/r16/r32/w8/w16/w32 on a linear
// address, a JS number) on top of a physical address space: RAM (one Uint8Array from physical 0)
// and memory-mapped devices above it. With paging off (CR0.PG = 0) a linear address is the physical
// one; with it on, the 4-level tables at CR3 translate it (4 KiB, 2 MiB and 1 GiB pages; PAE/long
// mode format only, which is the only one long mode has).
//
// Addresses are doubles. A canonical linear address lies in [-2^47, 2^47): the upper half is kept
// negative, as cpu.ea() produces it (so the kernel's 0xffffffff81000000 is -0x7f000000), and is
// exact in a double. A non-canonical one is #GP. Page numbers are `(a - (a & 0xfff)) / 4096` —
// `a & 0xfff` is the page offset for a negative address too (ToInt32 keeps the low bits).
//
// The TLB: direct-mapped, 4096 slots, one set for reads and one for writes, each for supervisor and
// user accesses (the set in use follows CPL: setUser). A slot holds the page number as its tag (a
// double, NaN when empty) and the RAM offset of the frame. A read fills the read set, a write the
// write set once the walk has set the Dirty bit, so a hit needs no further check. Only RAM is ever
// cached: a device page takes the slow path on every access. Any CR3 or CR4 write and a CR0 write
// empty the whole TLB (global pages are not kept: emptying more than needed is always allowed);
// INVLPG empties the slots of the 2 MiB around its page (all of them once a 1 GiB page was cached).
//
// Self-modifying code, by physical page: the CPU marks the frames it decodes from (codePage), and a
// marked frame is never in the write set, so the first store into it takes the slow path, which
// unmarks it and calls `onCodeWrite(frame)` before writing. The CPU then drops what it decoded from
// that frame, whatever linear address the store went through (Linux patches its own text through
// another mapping: text_poke).

import { PageFault } from './memory.js';
import { CpuFault } from './cpu.js';

const TWO32 = 4294967296, PAGE = 4096;
const TLB_N = 4096, TLB_MASK = TLB_N - 1;
const LIM = 0x800000000000;                   // 2^47: canonical addresses are [-LIM, LIM)
// Page-table entry bits.
const P = 1, RW = 2, US = 4, A = 0x20, D = 0x40, PS = 0x80;
// #PF error code bits.
export const PF_P = 1, PF_W = 2, PF_U = 4, PF_RSVD = 8, PF_I = 16;

const tags = () => new Float64Array(TLB_N).fill(NaN);

export class PagedMemory {
  /** `ramSize`: bytes of RAM at physical 0 (a multiple of 4 KiB, below 2 GiB); `u8`: those bytes, when
   *  they already exist (the 32-bit machine's RAM, src/cpu64/pclong.js). */
  constructor(ramSize, u8 = null) {
    this.ramSize = ramSize;
    this.u8 = u8 || new Uint8Array(ramSize);
    this.paging = false;                     // CR0.PG
    this.cr3 = 0;                            // the PML4's physical address
    this.wp = false;                         // CR0.WP: supervisor writes honour read-only pages
    this.nxe = false;                        // EFER.NXE: bit 63 is XD, not reserved
    this.user = false;                       // CPL 3
    this.supR = tags(); this.supRo = new Int32Array(TLB_N); this.supW = tags(); this.supWo = new Int32Array(TLB_N);
    this.usrR = tags(); this.usrRo = new Int32Array(TLB_N); this.usrW = tags(); this.usrWo = new Int32Array(TLB_N);
    this.rT = this.supR; this.rO = this.supRo; this.wT = this.supW; this.wO = this.supWo;
    this.code = new Uint8Array(ramSize / PAGE);   // frames holding decoded instructions
    this.onCodeWrite = null;                 // (frame) => void
    this.mmio = [];                          // { base, size, read(off, n), write(off, n, v) }
    this.huge = false;                       // a 1 GiB page is in the TLB: INVLPG empties it all
    this.big = new Set();                    // the 2 MiB regions (page number / 512) with slots filled from a 2 MiB page
    this.large = false;                      // the last walk ended at a 2 MiB page
    this.wide = true;                        // p() takes any canonical address (rec.js's bulk REP MOVS/STOS)
    this.stats = { walks: 0, flushes: 0, invlpgs: 0, mmio: 0 };
  }

  /** CPL 3 (user) or not: picks the TLB sets. */
  setUser(u) {
    this.user = u;
    if (u) { this.rT = this.usrR; this.rO = this.usrRo; this.wT = this.usrW; this.wO = this.usrWo; }
    else { this.rT = this.supR; this.rO = this.supRo; this.wT = this.supW; this.wO = this.supWo; }
  }
  /** Empty the TLB. */
  flush() {
    this.supR.fill(NaN); this.supW.fill(NaN); this.usrR.fill(NaN); this.usrW.fill(NaN);
    this.huge = false; this.big.clear();
    this.stats.flushes++;
  }
  /**
   * INVLPG: forget the translation of the page holding `a`, which may have come from a 2 MiB page:
   * when a slot of the aligned 2 MiB around it was filled from one (`big`), every slot of that
   * 2 MiB is checked (a 4 KiB entry of the TLB never spans two of them); otherwise only the page's
   * own slot can hold it. After a 1 GiB page was cached, the whole TLB goes.
   */
  invlpg(a) {
    if (this.huge) { this.flush(); return; }
    const o = a & 0xfff, pn = (a - o) / PAGE, first = pn - (((pn % 512) + 512) % 512);
    const sets = [this.supR, this.supW, this.usrR, this.usrW];
    if (!this.big.has(first / 512)) {
      const i = pn & TLB_MASK;
      for (const t of sets) if (t[i] === pn) t[i] = NaN;
      this.stats.invlpgs++;
      return;
    }
    for (let k = 0; k < 512; k++) {
      const n = first + k, i = n & TLB_MASK;
      for (const t of sets) if (t[i] === n) t[i] = NaN;
    }
    this.stats.invlpgs++;
  }

  /** A device at physical [base, base + size). */
  map(base, size, read, write) { this.mmio.push({ base, size, read, write }); }

  // ---- physical accesses (page walks, devices, loaders) ----

  dev(pa) {
    for (const d of this.mmio) if (pa >= d.base && pa < d.base + d.size) return d;
    return null;
  }
  pr(pa, n) {
    if (pa >= 0 && pa + n <= this.ramSize) {
      const u = this.u8;
      return n === 1 ? u[pa] : n === 2 ? u[pa] | (u[pa + 1] << 8) : u[pa] | (u[pa + 1] << 8) | (u[pa + 2] << 16) | (u[pa + 3] << 24);
    }
    const d = this.dev(pa);
    this.stats.mmio++;
    if (d !== null) return d.read(pa - d.base, n);
    return n === 1 ? 0xff : n === 2 ? 0xffff : -1;           // nothing there: the bus floats high
  }
  pw(pa, n, v) {
    if (pa >= 0 && pa + n <= this.ramSize) {
      const pp = Math.floor(pa / PAGE);
      if (this.code[pp]) this.codeWritten(pp);
      const u = this.u8;
      u[pa] = v; if (n > 1) { u[pa + 1] = v >> 8; if (n > 2) { u[pa + 2] = v >> 16; u[pa + 3] = v >> 24; } }
      return;
    }
    const d = this.dev(pa);
    this.stats.mmio++;
    if (d !== null) d.write(pa - d.base, n, v);
  }
  pr32(pa) { return this.pr(pa, 4); }
  pw32(pa, v) { this.pw(pa, 4, v); }

  // ---- translation ----

  /**
   * The physical address of linear `a` for an access (write: a store; fetch: an instruction byte),
   * walking the tables and setting their Accessed (and the leaf's Dirty) bits. Throws #PF with its
   * error code, or #GP for a non-canonical address.
   */
  translate(a, write, fetch = false) {
    this.large = false;
    if (!this.paging) return a;
    if (!(a >= -LIM && a < LIM)) throw new CpuFault(13, 0, `non-canonical address 0x${a.toString(16)}`);
    this.stats.walks++;
    const hi = Math.floor(a / TWO32), lo = a - hi * TWO32;   // lo in [0, 2^32)
    const user = this.user;
    let tbl = this.cr3, rw = 1, us = 1;
    for (let lvl = 0; lvl < 4; lvl++) {
      const i = lvl === 0 ? (hi >>> 7) & 511 : lvl === 1 ? ((hi & 0x7f) << 2) | (lo >>> 30) : lvl === 2 ? (lo >>> 21) & 511 : (lo >>> 12) & 511;
      const ea = tbl + i * 8;
      let el = this.pr32(ea);
      const eh = this.pr32(ea + 4);
      if (!(el & P)) this.fault(a, write, fetch, 0);
      if ((lvl === 0 && (el & PS)) || (eh < 0 && !this.nxe)) this.fault(a, write, fetch, PF_P | PF_RSVD);
      rw &= el >> 1; us &= el >> 2;
      const leaf = lvl === 3 || ((lvl === 1 || lvl === 2) && (el & PS));
      if (!leaf) {
        if (!(el & A)) { el |= A; this.pw32(ea, el); }
        tbl = (eh & 0xfffff) * TWO32 + ((el & ~0xfff) >>> 0);
        continue;
      }
      if (user && !(us & 1)) this.fault(a, write, fetch, PF_P);
      if (write && !(rw & 1) && (user || this.wp)) this.fault(a, write, fetch, PF_P);
      const ad = write ? A | D : A;
      if ((el & ad) !== ad) { el |= ad; this.pw32(ea, el); }
      const top = (eh & 0xfffff) * TWO32;
      if (lvl === 3) return top + ((el & ~0xfff) >>> 0) + (lo & 0xfff);
      if (lvl === 2) { this.large = true; return top + ((el & 0xffe00000) >>> 0) + (lo & 0x1fffff); }
      this.huge = true;
      return top + ((el & 0xc0000000) >>> 0) + (lo & 0x3fffffff);
    }
    return 0;                                                  // not reached
  }
  /** The frame `a` maps to under the current CR3, or -1: a walk with no fault, no Accessed bit, no TLB fill. */
  peekFrame(a) {
    if (!this.paging) return Math.floor(a / PAGE);
    if (!(a >= -LIM && a < LIM)) return -1;
    const hi = Math.floor(a / TWO32), lo = a - hi * TWO32;
    let tbl = this.cr3;
    for (let lvl = 0; lvl < 4; lvl++) {
      const i = lvl === 0 ? (hi >>> 7) & 511 : lvl === 1 ? ((hi & 0x7f) << 2) | (lo >>> 30) : lvl === 2 ? (lo >>> 21) & 511 : (lo >>> 12) & 511;
      const el = this.pr32(tbl + i * 8), eh = this.pr32(tbl + i * 8 + 4);
      if (!(el & P)) return -1;
      const top = (eh & 0xfffff) * TWO32;
      if (lvl === 3) return (top + ((el & ~0xfff) >>> 0)) / PAGE;
      if ((lvl === 1 || lvl === 2) && (el & PS)) {
        const span = lvl === 2 ? 0x200000 : 0x40000000, base = top + ((el & (lvl === 2 ? 0xffe00000 : 0xc0000000)) >>> 0);
        return (base + (lo & (span - 1) & ~0xfff)) / PAGE;
      }
      tbl = top + ((el & ~0xfff) >>> 0);
    }
    return -1;
  }
  fault(a, write, fetch, bits) {
    throw new PageFault(a, write, bits | (write ? PF_W : 0) | (this.user ? PF_U : 0) | (fetch && this.nxe ? PF_I : 0));
  }

  /** Translate for an access and, for RAM, fill the TLB slot. Returns the physical address. */
  fill(a, write) {
    const pa = this.translate(a, write);
    if (pa >= 0 && pa < this.ramSize) {
      const o = a & 0xfff, pn = (a - o) / PAGE, i = pn & TLB_MASK, base = pa - o;
      if (this.large) this.big.add((pn - (((pn % 512) + 512) % 512)) / 512);
      if (write) {
        const pp = base / PAGE;
        if (this.code[pp]) this.codeWritten(pp);
        this.wT[i] = pn; this.wO[i] = base;
      } else { this.rT[i] = pn; this.rO[i] = base; }
    }
    return pa;
  }
  codeWritten(pp) {
    this.code[pp] = 0;
    if (this.onCodeWrite !== null) this.onCodeWrite(pp);
  }

  /** The frame of the code byte at `a` (just read through the TLB), marked as holding code; -1 for a device. */
  codePage(a) {
    const o = a & 0xfff, pn = (a - o) / PAGE, i = pn & TLB_MASK;
    const base = this.rT[i] === pn ? this.rO[i] : this.fill(a, false) - o;
    if (!(base >= 0 && base < this.ramSize)) return -1;
    const pp = base / PAGE;
    if (!this.code[pp]) {
      this.code[pp] = 1;
      // A frame is marked: no write slot may point at it any more.
      for (const [t, f] of [[this.supW, this.supWo], [this.usrW, this.usrWo]]) {
        for (let j = 0; j < TLB_N; j++) if (f[j] === base && t[j] === t[j]) t[j] = NaN;
      }
    }
    return pp;
  }

  // ---- the CPU's accessors ----

  r8(a) {
    const o = a & 0xfff, pn = (a - o) / PAGE, i = pn & TLB_MASK;
    if (this.rT[i] === pn) return this.u8[this.rO[i] + o];
    return this.rdSlow(a, 1);
  }
  r16(a) {
    const o = a & 0xfff, pn = (a - o) / PAGE, i = pn & TLB_MASK;
    if (o < 0xfff && this.rT[i] === pn) { const p = this.rO[i] + o, u = this.u8; return u[p] | (u[p + 1] << 8); }
    return this.rdSlow(a, 2);
  }
  /** Signed 32-bit result, as FlatMemory's. */
  r32(a) {
    const o = a & 0xfff, pn = (a - o) / PAGE, i = pn & TLB_MASK;
    if (o < 0xffd && this.rT[i] === pn) { const p = this.rO[i] + o, u = this.u8; return u[p] | (u[p + 1] << 8) | (u[p + 2] << 16) | (u[p + 3] << 24); }
    return this.rdSlow(a, 4);
  }
  w8(a, v) {
    const o = a & 0xfff, pn = (a - o) / PAGE, i = pn & TLB_MASK;
    if (this.wT[i] === pn) { this.u8[this.wO[i] + o] = v; return; }
    this.wrSlow(a, 1, v);
  }
  w16(a, v) {
    const o = a & 0xfff, pn = (a - o) / PAGE, i = pn & TLB_MASK;
    if (o < 0xfff && this.wT[i] === pn) { const p = this.wO[i] + o, u = this.u8; u[p] = v; u[p + 1] = v >> 8; return; }
    this.wrSlow(a, 2, v);
  }
  w32(a, v) {
    const o = a & 0xfff, pn = (a - o) / PAGE, i = pn & TLB_MASK;
    if (o < 0xffd && this.wT[i] === pn) { const p = this.wO[i] + o, u = this.u8; u[p] = v; u[p + 1] = v >> 8; u[p + 2] = v >> 16; u[p + 3] = v >> 24; return; }
    this.wrSlow(a, 4, v);
  }

  rdSlow(a, n) {
    if ((a & 0xfff) + n > PAGE) {                            // across a page: byte by byte
      let v = 0;
      for (let k = 0; k < n; k++) v |= this.r8(a + k) << (8 * k);
      return n === 4 ? v : v & (n === 2 ? 0xffff : 0xff);
    }
    const pa = this.fill(a, false);
    return this.pr(pa, n);
  }
  wrSlow(a, n, v) {
    if ((a & 0xfff) + n > PAGE) {                            // across a page: both checked before any byte is stored
      this.translate(a, true); this.translate(a + n - 1, true);
      for (let k = 0; k < n; k++) this.w8(a + k, v >> (8 * k));
      return;
    }
    const pa = this.fill(a, true);
    this.pw(pa, n, v);
  }

  /** The RAM offset of the byte at `a` (rec.js's bulk REP MOVS/STOS); throws for a device page. */
  p(a, w) {
    const o = a & 0xfff, pn = (a - o) / PAGE, i = pn & TLB_MASK;
    if (w ? this.wT[i] === pn : this.rT[i] === pn) return (w ? this.wO[i] : this.rO[i]) + o;
    const pa = this.fill(a, w);
    if (!(pa >= 0 && pa < this.ramSize)) throw new PageFault(a, w);
    return pa;
  }

  /** Loader helpers: bytes at a physical address. */
  writePhys(pa, bytes) { this.u8.set(bytes, pa); }
  readPhys(pa, n) { return this.u8.slice(pa, pa + n); }
  /** Bytes through the current translation (tests, debuggers). */
  read(a, n) { const b = new Uint8Array(n); for (let k = 0; k < n; k++) b[k] = this.r8(a + k); return b; }
  write(a, bytes) { for (let k = 0; k < bytes.length; k++) this.w8(a + k, bytes[k]); }
}
