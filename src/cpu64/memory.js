// cpu64/memory.js — flat test memory for the x86-64 CPU.
//
// The CPU sees memory only through r8/r16/r32 and w8/w16/w32 taking a linear address as a JS number
// (a user-space address is below 2^47, so a double holds it exactly). A 64-bit access is two 32-bit
// ones, done by the CPU. That is the whole interface: a paged memory (4-level tables, the address
// spaces of src/linux.js) plugs in by implementing the same six methods.
//
// FlatMemory is one Uint8Array mapped at `base`. An access outside it throws a PageFault, which
// the CPU lets through to its caller with RIP still at the faulting instruction.

export class PageFault extends Error {
  /** `code`: the #PF error code (P W U RSVD I/D), given by a paged memory (paging.js); 0 otherwise. */
  constructor(addr, write, code = 0) {
    super(`#PF at 0x${addr.toString(16)} (${write ? 'write' : 'read'})`);
    this.addr = addr; this.write = write; this.code = code;
  }
}

export class FlatMemory {
  constructor(base, size) {
    this.base = base; this.size = size;
    this.u8 = new Uint8Array(size);
  }
  _o(a, n, w) {
    const o = a - this.base;
    if (o < 0 || o + n > this.size) throw new PageFault(a, w);
    return o;
  }
  r8(a) { return this.u8[this._o(a, 1, false)]; }
  r16(a) { const o = this._o(a, 2, false), u = this.u8; return u[o] | (u[o + 1] << 8); }
  /** Signed 32-bit result (an int32, as the register halves are kept). */
  r32(a) { const o = this._o(a, 4, false), u = this.u8; return u[o] | (u[o + 1] << 8) | (u[o + 2] << 16) | (u[o + 3] << 24); }
  w8(a, v) { this.u8[this._o(a, 1, true)] = v; }
  w16(a, v) { const o = this._o(a, 2, true), u = this.u8; u[o] = v; u[o + 1] = v >> 8; }
  w32(a, v) { const o = this._o(a, 4, true), u = this.u8; u[o] = v; u[o + 1] = v >> 8; u[o + 2] = v >> 16; u[o + 3] = v >> 24; }
  /** The offset in u8 of the byte at `a` (a bulk copy's view, as LxMemory's). */
  p(a, w) { return this._o(a, 1, w); }
  /** Copy bytes in (loader / test harness). */
  write(a, bytes) { this.u8.set(bytes, this._o(a, bytes.length, true)); }
  read(a, n) { const o = this._o(a, n, false); return this.u8.slice(o, o + n); }
}
