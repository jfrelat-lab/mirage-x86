// cpu64/rec.js — a block recompiler for cpu64: decode.js's op records turned into JavaScript.
//
// The shape is src/recompiler.js's, scaled to what cpu64 needs: a basic block (straight-line ops up
// to the first control transfer, at most MAXOPS) becomes one function, compiled with `new Function`
// and cached by its address; the dispatcher runs block after block, following the exit it took last
// time without a lookup (chaining); a block that branches back to its own start loops inside its
// function. The interpreter (cpu.js) stays the reference and the fallback: an op the generator does
// not translate is run by `cpu.exec(op)` from inside the block, and a block that cannot be built (an
// `until` inside it, the decode cache off) is interpreted.
//
// Generated code:
//   - The registers a block uses live in its own variables, L0..L15 and H0..H15 (the int32 halves of
//     cpu.rl/cpu.rh), as `localRegs` keeps the 32-bit registers: read at entry, written back on every
//     exit, around each interpreter call (written back before, read again after), and after a fault.
//     No `cpu.h`: a 64-bit value is two locals.
//   - RFLAGS is a variable F. Dead-flag elimination within the block: a backward pass marks the
//     arithmetic flags each op's successors read before writing; an op whose flags nobody reads gets
//     the plain result (`(a + b) | 0`, the two halves with a carry), one whose flags are read calls
//     alu.js, as the interpreter does. At the block's end every flag is live.
//   - An effective address is a sum `s` of the low halves (unsigned) and the displacement, exact in a
//     double, and a sum `h` of the high halves; when the high halves are 0 and s >= 0, the address
//     is s (a carry past 4 GB included). Otherwise the interpreter's formula (`A`), which wraps at 2^64 as ea() does.
//     Over LxMemory it is an int32 and a guard (eaC), and a dword or a qword one look in the TLB: V8 takes ~30,000
//     calls to optimize a block and processor caches hold few of them, so the size of what a block emits counts.
//   - The ways out of a block only set constants (e, nx) and share one tail: V8 throws optimized code away when it
//     reaches an operation it never saw run.
//   - Regions: a loop of several blocks becomes one function too, so its registers stay in locals from one
//     block to the next. `run` stops every quantum anyway: the block it stopped in is a sample (no counter in the
//     dispatcher), and a block sampled REGION times looks for the loop it is in, along the exits its blocks
//     took (two remembered per block: an indirect jump's and a RET's too, checked against the address). The
//     budget is checked at each block's edge, as the dispatcher does: the same stops, the same clock.
//   - Traces: compiled code is 4 ops a block on average, so a block compiled goes on into the one that follows it:
//     through a jump, into a call and back out of its RET (the address popped compared), and past a conditional jump
//     the way the interpreter saw it go nearly every time. The other way out is an exit like any other.
//   - A store into the decoded range (cpu.codeLo..codeHi) runs cpu.smc, which this recompiler hooks to
//     drop the blocks of the page; if that was the running block, it exits after the store.
//   - A fault (a memory access, an interpreter call) leaves RIP at the faulting op and the registers as
//     they were before it: every op writes its registers after its last access that may fault.

import { K, STR } from './decode.js';
import { quick } from './quick.js';
import {
  out, alu, add, sub, shift, shiftd, shl64, shr64, sar64, szp, mulHi, mulS32, mulU64, mulS64, divide,
  bsf32, bsr32, bswap32, CF, ZF, SF, OF, PF, AF, DF, ARITH, PARITY,
} from './alu.js';
import { pint, pshift, unpack, pack, arith32, arith64, sqrt32, sqrt64, f32to64, f64to32, toI32, rint, execSSE } from './sse.js';

const MAXOPS = 64;
const HOT = 8000;                     // instructions interpreted from a block's start before it is compiled (Rec64's opts.hot)
const REGION = 4;                     // samples in a block before its loop becomes a region (Rec64's opts.region; 0: never)
// What a region may hold. V8 optimizes no function past a size: SHA-256's loop, 579 ops, ran 9 % slower as a region
// than block by block, and long blocks gain little (their registers are in locals already).
const REGION_OPS = 100, REGION_BLOCKS = 48;
const TRACE = 2;                      // samples in a block before it becomes a trace
// A trace's ops at most, the share of the runs a branch must go one way in to be followed, and the runs that takes to know.
const TRACE_OPS = 48, TRACE_BIAS = 0.9, TRACE_RUNS = 8;
const TWO32 = 4294967296;
const PAGE = 4096;
// The last block and the last cold code seen at an address, by a hash of it, before the Maps: an address above 2^30
// is a double in Chrome, and a Map hashes a double out of line. 1 % of the lookups of Ruby's interpreter miss.
const SLOTS = 16384;
const slot = (rip) => { const x = rip | 0; return (x ^ (x >>> 14)) & (SLOTS - 1); };
/** The interpreter's address formula (cpu.ea) from s = the low sums and disp, h = the high sums. */
const A = (s, h) => ((h + Math.floor(s / TWO32)) | 0) * TWO32 + (s - Math.floor(s / TWO32) * TWO32);

// The address a compact operand stands for (gen's eaC): p, the low half of a register plus d, and the register's high half.
const AX = (p, h, d) => A(((p - d) >>> 0) + d, h);

// The kinds that end a block (after them, RIP is not op.next, or may not be).
const ENDS = new Set([K.JCC, K.JMP, K.JMP_E, K.CALL, K.CALL_E, K.RET, K.LOOP, K.SYSCALL, K.UD, K.HLT, K.SYS]);   // K.SYS: system.js
const ENDING = new Uint8Array(256); for (const k of ENDS) ENDING[k] = 1;          // the same for the interpreter's loop: no hashing

/** The arithmetic flags an op writes outright (whatever they held), and those it reads. */
function flagUse(op) {
  switch (op.k) {
    case K.ALU_EG: case K.ALU_GE: case K.ALU_EI:
      return { kill: ARITH, read: op.sub === 2 || op.sub === 3 ? CF : 0 };
    case K.TEST_EG: case K.TEST_EI: case K.NEG: return { kill: ARITH, read: 0 };
    case K.INCDEC: return { kill: ARITH & ~CF, read: 0 };
    case K.IMUL_GE: case K.IMUL_GEI: case K.MUL: case K.IMUL1: case K.BSF: case K.BSR:
      return { kill: ARITH, read: 0 };
    case K.BT: return { kill: CF, read: 0 };                 // CF; the others pass through
    case K.SHLD: case K.SHRD: {
      const c = op.cnt < 0 ? -1 : op.cnt & (op.sz === 64 ? 63 : 31);
      return c === 0 ? { kill: 0, read: 0 } : c > 0 ? { kill: ARITH, read: 0 } : { kill: 0, read: ARITH };
    }
    case K.SSE: { const k = sseKind(op); return k === 'comis' ? { kill: ARITH, read: 0 } : k !== null ? { kill: 0, read: 0 } : { kill: 0, read: ARITH }; }
    case K.X87: return x87Flags(op) ? { kill: 0, read: ARITH } : { kill: 0, read: 0 };
    case K.FLAG: return op.sub === 1 || op.sub === 2 ? { kill: CF, read: 0 } : op.sub === 0 ? { kill: 0, read: CF } : { kill: 0, read: 0 };
    case K.SETCC: case K.CMOVCC: return { kill: 0, read: ARITH };
    case K.SHIFT: {
      // A count of zero leaves every flag as it was; others write CF and OF (rotates), or all but AF
      // and AF cleared (shifts). Bits not written pass through: they are neither read nor killed.
      const c = op.cnt < 0 ? -1 : op.cnt & (op.sz === 64 ? 63 : 31);
      const rc = op.sub === 2 || op.sub === 3;
      if (c <= 0) return { kill: 0, read: rc ? CF : 0 };
      return { kill: op.sub < 4 ? CF | OF : ARITH, read: rc ? CF : 0 };
    }
    case K.MOV_EG: case K.MOV_GE: case K.MOV_EI: case K.LEA: case K.MOVZX: case K.MOVSX: case K.MOVSXD:
    case K.PUSH_E: case K.PUSH_I: case K.POP_E: case K.NOT: case K.XCHG: case K.NOP: case K.MOV_MOFFS:
    case K.DIV: case K.IDIV: case K.BSWAP: case K.CBW: case K.CWD: case K.LEAVE:
    // A jump, call or return reads no flag itself: what is live after it is its successors' business
    // (the block's liveOut: their liveIn when known, every flag after RET and the indirect ones).
    case K.JMP: case K.CALL: case K.RET: case K.JMP_E: case K.CALL_E:
      return { kill: 0, read: 0 };
    // SHIFT: a count of zero leaves the flags as they were, so it kills nothing; it reads them all.
    default: return { kill: 0, read: ARITH };
  }
}

// The end of Rec64.run, out of its loop: code after a loop that V8 optimized on the stack (OSR) has no type
// feedback there, and the cached OSR code was thrown away at every exit (254 deoptimizations in a 300 M
// instruction run). A call to a module function needs none.
function finish(r, rip, n, b, until) {
  const cpu = r.cpu; cpu.rip = rip; cpu.instret += n; cpu.ran = 0;
  if (b !== null && r.regionAt > 0 && until === -1) { b.used++; if (++b.samples === r.traceAt && b.plain === null && b.parts.length === 1) r.trace(b); else if (b.samples === r.regionAt) r.region(b); }
  return n;
}
// ep: the epoch (cpu.epoch) its pages were last found mapped as decoded; -1 for a new block, checked as it first runs.
const newBlock = (start, end, ops, liveOut, pages) => ({ start, end, ep: -1, fn: null, dead: false, t0: NaN, b0: null, t1: NaN, b1: null, ops, size: 0, liveOut, pages, samples: 0, used: 0, plain: null, parts: null });
// How much code is kept, in characters of source: a block has 2300 and takes some 8 KB of V8's code space, which is
// 256 MB in Node. Full, V8 collects garbage without end: a JVM starting Tomcat got there with 27,000 blocks.
const CODE_MAX = 40e6;
// How many cold blocks are watched at once (heat), and how many compiled ones' records kept (past). Each holds its
// decoded ops: an OS with address-space randomization starts every process at new addresses, and FreeBSD's
// installer filled 4 GB of heap with the records of processes long gone.
const HEAT_MAX = 1 << 18;
const DEAD = newBlock(NaN, NaN, null, 0, null); DEAD.dead = true;

// Cold code's ops that quick.js has no function for: REP MOVS/STOS a page at a time, as in a block, and the interpreter.
const strStep = (cpu, op) => { strOp(cpu, op); };
const exec = (cpu, op) => cpu.exec(op);

export class Rec64 {
  /**
   * `opts.hot`: how many instructions the interpreter runs from a block's start before the block is
   * compiled (HOT; 1 compiles at once). Instructions, not runs: a long block pays its compile back sooner.
   */
  constructor(cpu, opts = {}) {
    this.cpu = cpu;
    this.hot = opts.hot ?? HOT;
    this.regionAt = opts.region ?? REGION;
    this.traceOps = opts.trace ?? TRACE_OPS; this.traceAt = Math.min(TRACE, this.regionAt - 1);
    this.past = new Map();            // address -> heat's record of a block since compiled: which way its branch went
    this.parts = new Map();           // address -> the basic block there, of a compiled trace: what a region is made of
    this.lost = new Map();            // address -> regions lost there to a store: a page written again and again
    this.heat = new Map();            // address -> { at, heat: instructions interpreted from there, ops: the block's, gen }, until it is compiled
    this.cold = undefined;            // the one find looked up last
    this.blocks = new Map();          // address -> block
    this.seen = new Array(SLOTS).fill(newBlock(NaN, NaN, null, 0, null));   // blocks by slot(address); a dead one is looked up again
    this.seenCold = new Array(SLOTS).fill({ at: NaN, heat: 0, ops: null, gen: 0, ep: 0 });   // heat's; `at` is NaN once compiled
    this.pages = new Map();           // page -> blocks with an op in it
    this.codeMax = opts.code ?? CODE_MAX;                  // what `size` may reach
    this.heatMax = opts.heat ?? HEAT_MAX;                  // what heat's size may reach
    this.size = 0;                    // the source of the live blocks' functions, in characters
    this.cur = null;                  // the running block
    this.stale = false;               // the running block was dropped by a store into its page
    this.n = 0;                       // instructions the last block function retired
    this.stats = { compiled: 0, dropped: 0, interpBlocks: 0, regions: 0, traces: 0, aged: 0, forgot: 0 };
    // linux64.js's LxMemory: generated code reads and writes aligned dwords through its TLB itself.
    this.fast = cpu.mem.i32 instanceof Int32Array && cpu.mem.tlb instanceof Int32Array && cpu.mem.tlbW instanceof Int32Array;
    if (!this.fast) this.regionAt = 0;
    const smc = cpu.smc.bind(cpu);
    cpu.smc = (a, n) => { smc(a, n); this.drop(a, n); };
  }

  /** A block no longer to be run: its function given back at once, whoever still holds the block (an exit, a page's list). */
  kill(b) { if (b.dead) return; b.dead = true; b.fn = null; b.b0 = b.b1 = null; b.t0 = b.t1 = NaN; this.size -= b.size; }

  /**
   * Too much code: the blocks most often found running at a slice's end stay, to half of codeMax, the others are
   * interpreted again, and each wait before they are compiled again is twice the last.
   */
  age() {
    const all = [...this.blocks.values()].sort((x, y) => y.used - x.used), kept = [];
    let size = 0;
    for (const b of all) {
      if ((size += b.size) <= this.codeMax / 2) { b.used >>= 1; kept.push(b); continue; }
      this.kill(b); this.blocks.delete(b.start); this.stats.aged++;
      const r = this.past.get(b.start);
      if (r !== undefined) { this.past.delete(b.start); r.at = b.start; r.waits = Math.min(r.waits + 1, 8); r.heat = this.hot * (1 - 2 ** r.waits); this.heat.set(b.start, r); }
    }
    this.pages.clear(); this.parts.clear();
    for (const b of kept) {
      for (const p of b.pages) { const l = this.pages.get(p); if (l === undefined) this.pages.set(p, [b]); else l.push(b); }
      for (const x of b.parts) if (!this.parts.has(x.start)) this.parts.set(x.start, x);
    }
  }

  /** A store hit pages with decoded code: drop their blocks. Returns true if the running one went. */
  drop(a, n) {
    const p0 = Math.floor(a / PAGE), p1 = Math.floor((a + n - 1) / PAGE);
    for (let p = p0; p <= p1; p++) {
      const list = this.pages.get(p);
      if (list === undefined) continue;
      for (const b of list) {
        if (b.dead) continue;
        this.kill(b); this.stats.dropped++;
        if (b.plain !== null) this.lost.set(b.start, (this.lost.get(b.start) ?? 0) + 1);
        if (this.blocks.get(b.start) === b) this.blocks.delete(b.start);
        if (b.parts !== null) for (const x of b.parts) if (this.parts.get(x.start) === x) this.parts.delete(x.start);
        if (b === this.cur) this.stale = true;
      }
      this.pages.delete(p);
    }
    return this.stale;
  }

  /** Too many cold blocks watched: all start again from nothing, and the records of blocks no longer compiled go. */
  forget() {
    this.heat.clear(); for (let i = 0; i < SLOTS; i++) this.seenCold[i].at = NaN;
    for (const a of this.past.keys()) if (!this.blocks.has(a)) this.past.delete(a);
    this.stats.forgot++;
  }

  /** Forget every block (cpu.flushCode's counterpart). */
  reset() { for (const b of this.blocks.values()) this.kill(b); this.blocks.clear(); this.pages.clear(); this.heat.clear(); this.past.clear(); this.parts.clear(); for (let i = 0; i < SLOTS; i++) this.seenCold[i].at = NaN; }

  /** Run until RIP reaches `until` or about `max` instructions have retired (a block is not cut). */
  run(until, max = Infinity) {
    const cpu = this.cpu;
    if (!cpu.useCache) return cpu.interpRun(until, max);
    // The loop keeps to what every block exit takes; the rest (a lookup, a compile, the interpreter) is
    // out of line, so that its first use does not throw the loop's optimized code away.
    let n = 0, rip = cpu.rip, prev = null;
    try {
      while (rip !== until && n < max) {
        let b;
        if (prev !== null && prev.t0 === rip && !prev.b0.dead) b = prev.b0;
        else if (prev !== null && prev.t1 === rip && !prev.b1.dead) b = prev.b1;
        else b = this.find(rip, until, prev);
        if (b !== null && b.ep !== cpu.epoch) b = this.recheck(b, rip, until, prev);
        // No block (cold code, nothing decodable), or `until` inside it: the interpreter, up to a block's end.
        cpu.ran = n;                                          // system mode's RDTSC counts from here
        if (b === null || (until > rip && until < b.end)) {
          rip = this.slow(rip, until, max - n);
          n += this.n; prev = null;
          continue;
        }
        this.cur = b; this.stale = false; this.n = 0;
        rip = b.fn(max - n, until);
        n += this.n;
        prev = b;
      }
    } catch (e) { cpu.instret += n + this.n; cpu.ran = 0; this.cur = null; throw e; }
    return finish(this, rip, n, prev, until);
  }

  /** A block from before the last CR3 load: kept if its lower-half pages still map the frames it was decoded from
   *  (cpu.lowOk drops a page's blocks otherwise, and then the code at rip is looked up again). */
  recheck(b, rip, until, prev) {
    const cpu = this.cpu;
    for (const p of b.pages) if (p >= 0 && !cpu.lowOk(p)) break;
    if (!b.dead) { b.ep = cpu.epoch; return b; }
    b = this.find(rip, until, prev);
    if (b !== null) b.ep = cpu.epoch;                        // compiled now, or kept by the check just made
    return b;
  }
  /** The block at rip, compiled if need be, remembered as one of prev's two exits; null if none. */
  find(rip, until, prev) {
    const i = slot(rip), c = this.seenCold[i];
    if (c.at === rip && c.heat < this.hot) { this.cold = c; return null; }
    let b = this.seen[i];
    if (b.start !== rip || b.dead) b = this.blocks.get(rip);
    if (b === undefined) {
      // Cold code is interpreted: most of a kernel's start, or of a short process, runs once or twice, and
      // compiling it (gen, then V8's parse and first run of the new function) costs more than that.
      if (this.hot > 1) { const r = this.heat.get(rip); if (r === undefined || r.heat < this.hot) { if (r !== undefined) this.seenCold[i] = r; this.cold = r; return null; } r.at = NaN; this.past.set(rip, r); }
      this.heat.delete(rip);
      if (this.size > this.codeMax) this.age();
      b = this.compile(rip, until);
    }
    if (b !== null) this.seen[i] = b;
    if (prev !== null && b !== null) {                      // remember this exit: two per block
      if (prev.b0 === null || prev.b0.dead) { prev.t0 = rip; prev.b0 = b; } else { prev.t1 = rip; prev.b1 = b; }
    }
    return b;
  }
  /**
   * The interpreter, from rip through the cold blocks that follow it, up to compiled code, `until` or `budget`
   * instructions. A block's ops are kept (heat's record): the second time they run one after the other with nothing
   * to check but that no decoded code was dropped. Leaves the instructions retired in this.n, after a fault too.
   */
  slow(rip, until, budget) {
    const cpu = this.cpu;
    let r = this.cold, n = 0; this.cold = undefined;          // find's, when it has just looked for rip
    this.n = 0;
    const ran = cpu.ran;
    for (;;) {
      if (r === undefined || r.at !== rip) r = this.heat.get(rip);
      if (r === undefined && this.heat.size >= this.heatMax) this.forget();
      if (r === undefined && cpu.share !== null && (r = this.adopt(rip)) !== undefined) this.heat.set(rip, r);
      if (r === undefined) this.heat.set(rip, r = { at: rip, heat: 0, ops: [], whole: false, gen: cpu.codeGen, runs: 0, taken: 0, waits: 0, ep: cpu.epoch });
      else if (r.ep !== cpu.epoch) this.recheckCold(r, rip);
      if (r.gen !== cpu.codeGen) { r.ops = []; r.whole = false; r.gen = cpu.codeGen; r.runs = r.taken = 0; }
      this.stats.interpBlocks++;
      if (r.whole && until === -1 && r.ops.length <= budget - n) {
        const ops = r.ops, gen = r.gen, len = ops.length;
        let k = 0, op;
        cpu.ran = ran + n;                                     // RDTSC in a whole cold block: as of its start
        try {
          for (; k < len - 1; k++) { op = ops[k]; op.f(cpu, op); if (cpu.codeGen !== gen) break; }
          if (k < len - 1) { n += k + 1; rip = op.next; break; }
          op = ops[k]; rip = op.f(cpu, op); k++;
        } catch (e) { cpu.rip = op.addr; this.n = n + k; r.heat += k; throw e; }
        n += k; r.heat += k;
        if (cpu.codeGen !== gen) break;
        if (op.k === K.JCC) { r.runs++; if (rip !== op.next) r.taken++; }
      } else {
        const ops = r.ops, gen = r.gen;
        this.seenCold[slot(rip)] = r;
        let k = 0, end = false;
        while (!end) {
          cpu.rip = rip; this.n = n + k; cpu.ran = ran + n + k;  // where a fault leaves it, and RDTSC's count
          let op;
          if (k < ops.length && gen === cpu.codeGen) op = ops[k]; else { op = cpu.fetch(rip); if (gen === cpu.codeGen && k === ops.length) ops.push(op); }
          if (op.f === null) op.f = op.k === K.STR ? strStep : this.fast ? quick(op) : exec;
          end = ENDING[op.k] === 1;
          const to = op.f(cpu, op); rip = end ? to : op.next; k++;
          if (end) { if (gen === cpu.codeGen && k === ops.length) { r.whole = true; if (cpu.share !== null) this.offer(r); } if (op.k === K.JCC) { r.runs++; if (rip !== op.next) r.taken++; } }
          else if (n + k >= budget || rip === until) break;
        }
        n += k; r.heat += k;
        if (!end) break;
      }
      if (n >= budget || rip === until) break;
      r = this.seenCold[slot(rip)];
      if (r.at !== rip || r.heat >= this.hot) break;
    }
    this.n = n; cpu.rip = rip;
    return rip;
  }

  /** The cold block at rip as another process of the machine decoded it, where the bytes are the same (cpu.js sharedPage).
   *  Its heat is not taken over: compiled for what ten short processes ran together, ten Perls one after the other took
   *  10 % longer. Nor are compiled blocks shared: a function V8 has made for two CPUs is no longer optimized for one
   *  (a pipe of awk, sort and sha256sum: 6 % slower). */
  adopt(rip) {
    const s = this.cpu.sharedPage(Math.floor(rip / PAGE)), ops = s === null ? undefined : s.lists.get(rip);
    return ops && { at: rip, heat: 0, ops, whole: true, gen: this.cpu.codeGen, runs: 0, taken: 0, waits: 0, ep: this.cpu.epoch };
  }
  /** A cold block decoded whole, for the next process, if it ends in its page. */
  offer(r) {
    const p = Math.floor(r.at / PAGE), s = this.cpu.mine.get(p);
    if (s && r.ops[r.ops.length - 1].next <= (p + 1) * PAGE) s.lists.set(r.at, r.ops);
  }

  /** A cold block's ops from before the last CR3 load: their pages checked as a compiled block's are (recheck); a page
   *  dropped bumps codeGen, and slow decodes the ops again. */
  recheckCold(r, rip) {
    const cpu = this.cpu;
    r.ep = cpu.epoch;
    if (rip < 0 || r.ops.length === 0 || r.gen !== cpu.codeGen) return;
    const p1 = Math.floor((r.ops[r.ops.length - 1].next - 1) / PAGE);
    for (let p = Math.floor(rip / PAGE); p <= p1; p++) if (!cpu.lowOk(p)) return;
  }

  /** The basic block at `start` (ending before `until`), decoded; null when its first op cannot be. */
  basic(start, until) {
    const cpu = this.cpu, ops = [];
    let a = start;
    for (;;) {
      let op;
      try { op = cpu.fetch(a); } catch (e) { if (ops.length) break; return null; }
      ops.push(op);
      if (ENDS.has(op.k) || ops.length >= MAXOPS) break;
      a = op.next;
      if (a === until) break;
    }
    const last = ops[ops.length - 1];
    // The flags live at the block's end: those its successors may read, when they are known.
    const pages = new Set(), k = last.k;
    const liveOut = k === K.JCC ? this.liveIn(last.target, until, pages) | this.liveIn(last.next, until, pages)
      : k === K.JMP || k === K.CALL ? this.liveIn(last.target, until, pages)
        : ENDS.has(k) ? ARITH : this.liveIn(last.next, until, pages);
    // Its pages, and the pages of the successor code its liveness was read from: a store there drops it.
    const p0 = Math.floor(start / PAGE), p1 = Math.floor((last.next - 1) / PAGE);
    for (let p = p0; p <= p1; p++) pages.add(p);
    return newBlock(start, last.next, ops, liveOut, pages);
  }

  /** Decode a block at `start` (ending before `until`) and compile it; null when its first op cannot be decoded. */
  compile(start, until) {
    const b = this.basic(start, until);
    if (b === null) return null;
    const x = this.basicOf(b); x.parts = b; b.parts = [x];
    if (!this.parts.has(start)) this.parts.set(start, x);
    this.install(b, b.parts);
    this.stats.compiled++;
    return b;
  }
  /**
   * The trace `root` begins, as one function in its place. Not at once when a block is compiled: V8 runs new code in
   * its slow tier first, and longer code stays there longer, so traces made while a program starts cost what they
   * gain. A block sampled traceAt times is one the program stays in.
   */
  trace(root) {
    if (root.dead || this.traceOps === 0) return;
    const parts = [root.parts[0]], calls = [];
    for (let n = root.ops.length, x = parts[0]; ;) {
      const to = this.follow(x, calls);
      if (to === -1 || parts.some((y) => y.start === to) || (!this.heat.has(to) && !this.past.has(to))) break;
      x = this.basic(to, -1);
      if (x === null || (n += x.ops.length) > this.traceOps) break;
      parts.push(x);
    }
    if (parts.length === 1) return;
    const b = newBlock(root.start, root.end, root.ops, root.liveOut, new Set(parts.flatMap((x) => [...x.pages])));
    b.parts = parts; b.samples = root.samples; b.used = root.used;
    for (let i = 0; i < parts.length; i++) {
      const x = parts[i]; x.parts = b;                            // the block it is in
      if (i + 1 < parts.length) x.t0 = parts[i + 1].start;
      if (!this.parts.has(x.start)) this.parts.set(x.start, x);
    }
    this.install(b, parts, true); this.kill(root);
    this.stats.traces++;
  }
  basicOf(b) { return newBlock(b.start, b.end, b.ops, b.liveOut, b.pages); }
  /** Where a trace goes on after the basic block x, `calls` the return addresses of those it went into; -1: nowhere. */
  follow(x, calls) {
    const op = x.ops[x.ops.length - 1];
    switch (op.k) {
      case K.JMP: return op.target;
      case K.CALL: calls.push(op.next); return op.target;
      case K.RET: return calls.length ? calls.pop() : -1;
      case K.JCC: {
        const r = this.heat.get(x.start) ?? this.past.get(x.start);
        if (r === undefined || r.runs < TRACE_RUNS) return -1;
        return r.taken >= r.runs * TRACE_BIAS ? op.target : r.taken <= r.runs * (1 - TRACE_BIAS) ? op.next : -1;
      }
      default: return -1;
    }
  }
  /** Generate `b` from the blocks of `list` (itself, or a region's) and put it at its address. */
  install(b, list, trace = false) {
    const ops = list.length === 1 ? list[0].ops : list.flatMap((x) => x.ops), make = (src, ops, plain) => new Function('cpu', 'R', 'OPS', 'PLAIN', ...HELPER_NAMES, src)(this.cpu, this, ops, plain, ...HELPER_VALUES);
    const src = gen(list, this.fast, this.cpu.sys === true, trace); b.size = src.length; this.size += src.length;
    // With an `until`, the block alone: a region's root, a trace's first (made when first asked for).
    let one = null;
    const alone = b.plain !== null ? b.plain.fn : list.length === 1 ? null : (budget, until) => (one ?? (one = make(gen([list[0]], this.fast, this.cpu.sys === true), list[0].ops, null)))(budget, until);
    b.fn = make(src, ops, alone);
    this.blocks.set(b.start, b);
    for (const p of b.pages) { let l = this.pages.get(p); if (!l) this.pages.set(p, l = []); l.push(b); }
  }

  /**
   * The loop `root` is in, as one function in its place: the compiled blocks its exits lead to and that lead back
   * to it, by the exits taken so far. `root` goes dead, so the blocks chained to it look its address up again and
   * find the region; a store into any of its blocks' code drops the region, and its blocks compile again as before.
   */
  region(root) {
    if (root.plain !== null || root.dead || (this.lost.get(root.start) ?? 0) > 3) return;
    // Its blocks are basic ones, the parts of the traces: where each leads, by its branch's record and its trace's exits.
    const plain = (a) => this.parts.get(a) ?? null;
    const outs = (x) => {
      const e = x.ops[x.ops.length - 1], l = [];
      if (e.k === K.JCC) { const h = this.heat.get(x.start) ?? this.past.get(x.start), seen = h !== undefined && h.runs > 0; if (!seen || h.taken > 0) l.push(e.target); if (!seen || h.taken < h.runs) l.push(e.next); }
      else if (e.k === K.JMP || e.k === K.CALL) l.push(e.target);
      else { if (x.t0 !== x.t0) { x.t0 = x.parts.t0; x.t1 = x.parts.t1; } for (const a of [x.t0, x.t1]) if (a === a) l.push(a); }
      return l;
    };
    const first = plain(root.start); if (first === null) return;
    const found = new Map([[root.start, first]]), queue = [first]; let n = first.ops.length;
    for (let i = 0; i < queue.length; i++) for (const a of outs(queue[i])) {
      const b = found.has(a) ? null : plain(a);
      if (b === null || found.size >= REGION_BLOCKS || n + b.ops.length > REGION_OPS) continue;
      found.set(a, b); queue.push(b); n += b.ops.length;
    }
    // Those that lead back to the root.
    const back = new Set([root.start]);
    for (let more = true; more;) { more = false; for (const b of queue) if (!back.has(b.start) && outs(b).some((a) => back.has(a))) { back.add(b.start); more = true; } }
    // No loop seen, or one its trace makes already: asked again later, its exits better known.
    if (back.size < 2 || [...back].every((a) => root.parts.some((x) => x.start === a))) { root.samples = -64; return; }
    // In the order they run where it can be: each followed by its successor, which is then fallen into.
    const list = [], left = new Set(queue.filter((b) => back.has(b.start)));
    const put = (b) => { list.push(b); left.delete(b); };
    for (put(first); left.size;) {
      const b = list[list.length - 1], e = b.ops[b.ops.length - 1];
      const want = e.k === K.JCC ? [e.next, e.target] : e.k === K.JMP || e.k === K.CALL ? [e.target] : outs(b);
      const a = want.find((x) => found.has(x) && left.has(found.get(x)));
      put(a === undefined ? left.values().next().value : found.get(a));
    }
    const r = newBlock(root.start, root.end, root.ops, root.liveOut, new Set(list.flatMap((b) => [...b.pages])));
    r.plain = root; r.parts = root.parts; r.used = root.used;
    this.install(r, list); this.kill(root); r.plain = DEAD;
    this.stats.regions++;
  }

  /**
   * The arithmetic flags the code at `rip` may read before writing them: its ops scanned forward, through the jumps
   * and calls whose target is known, to the first other that ends a block (MAXOPS at most), every flag not written by
   * then counted as read; all of them at `until`, or where the code cannot be decoded. The pages scanned go into `pages`.
   * Also what the ELF lockstep masks RFLAGS with at a block exit: the bits outside it may be stale.
   */
  liveIn(rip, until, pages = null) {
    if (rip === until) return ARITH;
    const cpu = this.cpu;
    let need = 0, kill = 0, a = rip;
    for (let n = 0; n < MAXOPS; n++) {
      let op;
      try { op = cpu.fetch(a); } catch (e) { break; }
      if (pages !== null) { pages.add(Math.floor(a / PAGE)); pages.add(Math.floor((op.next - 1) / PAGE)); }
      const u = translatable(op) ? flagUse(op) : { kill: 0, read: ARITH };
      need |= u.read & ~kill; kill |= u.kill;
      if ((need | kill) === ARITH) return need;
      if (op.k === K.JMP || op.k === K.CALL) a = op.target;
      else if (ENDS.has(op.k)) break;
      else a = op.next;
      if (a === until) break;
    }
    return need | (ARITH & ~kill);
  }
}

// What generated code calls, by name.
const HELPERS = {
  out, alu, add, sub, shift, shiftd, shl64, shr64, sar64, szp, mulHi, mulS32, mulU64, mulS64, divide,
  bsf32, bsr32, bswap32, A, AX, strOp, pint, pshift, unpack, pack, arith32, arith64, sqrt32, sqrt64, f32to64, f64to32, toI32, rint, execSSE, PARITY,
};
const HELPER_NAMES = Object.keys(HELPERS), HELPER_VALUES = Object.values(HELPERS);

/**
 * A string instruction from a block (registers written back around it). REP MOVS and REP STOS
 * forwards on 64-bit pointers, over a memory that gives its bytes (`m.u8`, `m.p(a, write)` -> the
 * byte's offset; below 4 GB, or anywhere when `m.wide`, as paging.js's), go a page at a time: the elements that lie whole within the destination's page
 * (and the source's) are stored with fill/copyWithin, then RCX RSI RDI are advanced past them, so a
 * fault on the next page leaves them where the interpreter would. A chunk that meets decoded code,
 * an element across a page, a destination that starts inside the source (a repeated pattern) or a
 * page whose access faults goes one element at a time, as cpu.str does. Everything else is cpu.str.
 */
function strOp(cpu, op) {
  const m = cpu.mem, kind = op.sub;
  if (!op.rep || op.a32 || (kind !== STR.MOVS && kind !== STR.STOS) || (cpu.flags & DF) || m.p === undefined) { cpu.str(op); return; }
  const n = op.sz >> 3, u8 = m.u8, rl = cpu.rl, rh = cpu.rh;
  const segS = op.seg === 4 ? cpu.fsBase : op.seg === 5 ? cpu.gsBase : 0;
  for (;;) {
    const c = (rh[1] >>> 0) * TWO32 + (rl[1] >>> 0);
    if (c === 0) return;
    if (c >= 2 ** 52) { cpu.str(op); return; }               // a count past exact doubles: the interpreter's loop
    const d = cpu.get64(7), s = kind === STR.MOVS ? segS + cpu.get64(6) : 0;
    let k = Math.min(c, Math.floor((PAGE - (d & (PAGE - 1))) / n));
    if (kind === STR.MOVS) k = Math.min(k, Math.floor((PAGE - (s & (PAGE - 1))) / n));
    const len = k * n;
    let dp = -1, sp = -1;
    if (k > 0 && (m.wide || (d >= 0 && d + len <= TWO32 && s >= 0 && s + len <= TWO32)) && !(d < cpu.codeHi && d + len > cpu.codeLo)) {
      try {
        dp = m.p(d, true);
        if (m.p(d + len - 1, true) !== dp + len - 1) dp = -1;
        if (kind === STR.MOVS) { sp = m.p(s, false); if (m.p(s + len - 1, false) !== sp + len - 1 || (dp > sp && dp < sp + len)) dp = -1; }
      } catch (e) { dp = -1; }
    }
    if (dp < 0) {                                            // one element, as cpu.str does
      if (kind === STR.MOVS) { const l = cpu.rd(s, op.sz); cpu.wr(d, op.sz, l, cpu.h); cpu.set64(6, cpu.get64(6) + n); }
      else cpu.wr(d, op.sz, rl[0], rh[0]);
      cpu.set64(7, d + n);
      if (rl[1] === 0) rh[1] = (rh[1] - 1) | 0;
      rl[1] = (rl[1] - 1) | 0;
      continue;
    }
    if (kind === STR.MOVS) { u8.copyWithin(dp, sp, sp + len); cpu.set64(6, cpu.get64(6) + len); }
    else {
      const a = rl[0], b = rh[0];
      for (let i = 0; i < n; i++) u8[dp + i] = (i < 4 ? a >>> (8 * i) : b >>> (8 * (i - 4))) & 0xff;
      for (let done = n; done < len;) { const l = Math.min(done, len - done); u8.copyWithin(dp + done, dp, dp + l); done += l; }
    }
    cpu.set64(7, d + len);
    const r = c - k;
    rl[1] = r | 0; rh[1] = Math.floor(r / TWO32) | 0;
  }
}

/**
 * The source of a block function `(budget, until) -> next RIP`, which leaves in R.n the instructions
 * it retired. `list`: the block ({ ops, start, liveOut }), or a region's, the first its entry. OPS[i] is the
 * i-th op of them all (for the interpreter calls); idx counts in its block, `c` what retired before it.
 */
export function gen(list, fast = false, sys = false, trace = false) {
  const many = list.length > 1, region = many && !trace, next = (k) => (trace && k + 1 < list.length ? list[k + 1].start : NaN);
  let looped = false;                                          // a jump back to the start was made
  const at = new Map(list.map((b, k) => [b.start, k]));
  let faults = false, cur = 0, base = 0, ops, start, live, last, fuse, fused;
  const used = new Set();
  // Dword accesses: with `fast` (linux64.js's LxMemory: a TLB of frame + 1 per page, the RAM as Int32Array),
  // an aligned access to a page in the TLB is done here; anything else calls the memory.
  const R32 = (a) => (fast ? `((${a} & 3) === 0 && ${a} >= 0 && ${a} < ${TWO32} && (q = TLB[${a} >>> 12]) !== 0 ? I32[(q - 1 + (${a} & 0xfff)) >> 2] : m.r32(${a}))` : `m.r32(${a})`);
  const W32 = (a, v) => (fast ? `if ((${a} & 3) === 0 && ${a} >= 0 && ${a} < ${TWO32} && (q = TLBW[${a} >>> 12]) !== 0) I32[(q - 1 + (${a} & 0xfff)) >> 2] = ${v}; else m.w32(${a}, ${v});` : `m.w32(${a}, ${v});`);
  /** The block generated from here on. */
  const enter = (k) => {
    base += k ? ops.length : 0; cur = k; ({ ops, start } = list[k]);
    // Liveness of the arithmetic flags after each op (all live after the last).
    live = new Array(ops.length);
    let lv = list[k].liveOut;
    for (let i = ops.length - 1; i >= 0; i--) {
      live[i] = lv;
      const t = translatable(ops[i]) ? flagUse(ops[i]) : { kill: 0, read: ARITH };
      lv = (lv & ~t.kill) | t.read;
    }
    last = ops[ops.length - 1];
    fuse = planFusion(ops, live);
    fused = new Map();                                        // reader idx -> its condition, from operands
  };

  const body = [];
  let tmp = 0;
  const T = () => `t${tmp++}_`;                      // the _ keeps `${t}1` apart from t11
  // ---- registers ----
  const high0 = new Set();                                     // registers whose high half is known to be 0 here
  const reg = (n) => { used.add(n); return [`L${n}`, `H${n}`]; };
  /** [lo, hi] expressions of register n at size sz (hi '0' below 64). */
  const val = (n) => { const [l, h] = reg(n); return [l, high0.has(n) ? '0' : h]; };
  const getReg = (n, sz) => {
    if (sz === 64) return val(n);
    if (sz === 32) return [reg(n)[0], '0'];
    if (sz === 16) return [`(${reg(n)[0]} & 0xffff)`, '0'];
    return n < 16 ? [`(${reg(n)[0]} & 0xff)`, '0'] : [`((${reg(n - 16)[0]} >> 8) & 0xff)`, '0'];
  };
  /** Statements writing [lo, hi] to register n at size sz (the interpreter's setReg). */
  const setReg = (n, sz, lo, hi) => {
    if (sz === 64) { const [l, h] = reg(n); return `${l} = ${lo}; ${h} = ${hi};`; }
    if (sz === 32) { const [l, h] = reg(n); return `${l} = ${lo}; ${h} = 0;`; }
    if (sz === 16) { const [l] = reg(n); return `${l} = (${l} & ~0xffff) | ((${lo}) & 0xffff);`; }
    if (n < 16) { const [l] = reg(n); return `${l} = (${l} & ~0xff) | ((${lo}) & 0xff);`; }
    const [l] = reg(n - 16); return `${l} = (${l} & ~0xff00) | (((${lo}) & 0xff) << 8);`;
  };
  // ---- memory ----
  /** Statements computing op's effective address into a new variable; returns its name. */
  const ea = (op) => {
    const v = T();
    if (op.abs) { body.push(`const ${v} = ${op.disp}${seg(op)};`); return v; }
    const s = [], h = [];
    if (op.base >= 0) { const [l, hh] = reg(op.base); s.push(`(${l} >>> 0)`); h.push(hh); }
    if (op.idx >= 0) { const [l, hh] = reg(op.idx), m = 1 << op.sc; s.push(m === 1 ? `(${l} >>> 0)` : `(${l} >>> 0) * ${m}`); h.push(m === 1 ? hh : `${hh} * ${m}`); }
    if (op.disp) s.push(String(op.disp | 0));
    const se = s.length ? s.join(' + ') : '0';
    if (op.a32) { body.push(`const ${v} = ((${se}) >>> 0)${seg(op)};`); return v; }   // parenthesised: >>> binds looser than the segment base's +
    const sv = T(), hv = h.length ? h.join(' + ') : '0';
    body.push(`const ${sv} = ${se}, ${sv}h = ${hv};`,
      `const ${v} = (${sv}h === 0 && ${sv} >= 0 ? ${sv} : A(${sv}, ${sv}h))${seg(op)};`);
    return v;
  };
  const seg = (op) => (op.seg ? ` + cpu.${op.seg === 4 ? 'fsBase' : 'gsBase'}` : '');
  /** [lo, hi] variables holding a read of sz at address a. */
  /**
   * Compact operands (`fast`): the address as an int32, p, a guard that says it is the address (the high half 0,
   * no carry), and `slow`, the address in full for the memory's own methods. A dword or a qword takes one look in
   * the TLB; a page with decoded code has no slot in the write TLB (cpu.js fetch), so a store there goes to cpu.wr,
   * which drops the code. A sum of a register and a small displacement that wraps falls in the pages LxMemory never
   * keeps in its TLB (the first and the last 64 KB), so it needs no guard.
   */
  const compact = new Map();
  const comp = (p, h, more, slow) => { compact.set(p, { h, more, slow }); return p; };
  const eaC = (op) => {
    if (!fast || op.a32) return ea(op);
    if (op.seg) {
      if (!(op.abs || (op.base < 0 && op.idx < 0))) return ea(op);
      const v = T();
      body.push(`const ${v}s = cpu.${op.seg === 4 ? 'fsBase' : 'gsBase'} + ${op.disp}, ${v} = ${v}s | 0;`);
      return comp(v, '0', ` && ${v}s >= 0 && ${v}s < ${TWO32}`, `${v}s`);
    }
    if (op.abs || (op.base < 0 && op.idx < 0)) { if (!(op.disp >= 0 && op.disp < TWO32)) return ea(op); const v = T(); body.push(`const ${v} = ${op.disp | 0};`); return comp(v, '0', '', String(op.disp)); }
    const v = T(), d = op.disp | 0;
    if (op.base >= 0 && op.idx < 0 && d > -65536 && d < 65536) {
      const [l, h] = val(op.base), vh = h === '0' ? h : `${v}h`;
      body.push(`const ${v} = ${d ? `(${l} + ${d}) | 0` : l}${h === '0' ? '' : `, ${v}h = ${h}`};`);
      return comp(v, vh, '', `AX(${v}, ${vh}, ${d})`);
    }
    const s = [], hs = [];
    if (op.base >= 0) { const [l, h] = val(op.base); s.push(`(${l} >>> 0)`); if (h !== '0') hs.push(h); }
    if (op.idx >= 0) { const [l, h] = val(op.idx), m = 1 << op.sc; s.push(m === 1 ? `(${l} >>> 0)` : `(${l} >>> 0) * ${m}`); if (h !== '0') hs.push(m === 1 ? h : `${h} * ${m}`); }
    if (d) s.push(String(d));
    const vh = hs.length ? `${v}h` : '0';
    body.push(`const ${v}s = ${s.join(' + ')}${hs.length ? `, ${v}h = ${hs.join(' + ')}` : ''}, ${v} = ${v}s | 0;`);
    return comp(v, vh, `${d < 0 ? ` && ${v}s >= 0` : ''} && ${v}s < ${TWO32}`, `A(${v}s, ${vh})`);
  };
  /** The test that lets n bytes at the compact operand a be done here, q the TLB's slot. */
  const guard = (a, n, tlb) => {
    const { h, more } = compact.get(a), al = n === 1 ? 0 : n === 8 ? 7 : 3;
    const x = al ? (h === '0' ? `(${a} & ${al})` : `(${a} & ${al} | ${h})`) : h;
    return `${x} === 0${more}${n === 16 ? ` && (${a} & 0xfff) <= 0xff0` : ''} && (q = ${tlb}[${a} >>> 12]) !== 0`;
  };
  /** The dwords at a (n bytes: 4, 8, 16) as variables. `then` follows the access, `slow` the one through the memory. */
  const rdC = (a, n, then = '', slow = '') => {
    const l = T(), k = n >> 2, c = compact.get(a), v = [0, 1, 2, 3].slice(0, k).map((i) => `${l}${i ? (k === 2 ? 'h' : `_${i}`) : ''}`);
    body.push(`let ${v.join(', ')}; if (${guard(a, n, 'TLB')}) { q = (q + (${a} & 0xfff)) >> 2; ${v.map((x, i) => `${x} = I32[q${i ? ` + ${i}` : ''}];`).join(' ')} ${then} }`,
      n === 4 ? `else { ${v[0]} = m.r32(${c.slow}); ${then} ${slow} }`
        : n === 8 ? `else { ${v[0]} = cpu.rd(${c.slow}, 64); ${v[1]} = cpu.h; ${then} ${slow} }`
          : `else { q = ${c.slow}; ${v.map((x, i) => `${x} = m.r32(q + ${4 * i});`).join(' ')} }`);
    return v;
  };
  /** Store the dwords `e` at a; `then` and `slow` as rdC's. Out of the block if it was its own code. */
  const wrC = (a, e, next, then = '', slow = '') => {
    const c = compact.get(a), n = 4 * e.length;
    return `if (${guard(a, n, 'TLBW')}) { q = (q + (${a} & 0xfff)) >> 2; ${e.map((x, i) => `I32[q${i ? ` + ${i}` : ''}] = ${x};`).join(' ')} ${then} }
else { ${n === 4 ? `cpu.wr(${c.slow}, 32, ${e[0]}, 0);` : n === 8 ? `cpu.wr(${c.slow}, 64, ${e[0]}, ${e[1]});` : `q = ${c.slow}; ${e.map((x, i) => `cpu.wr(q + ${4 * i}, 32, ${x}, 0);`).join(' ')}`} ${then} ${slow} if (R.stale) ${exit(String(next))} }`;
  };
  const rd = (a, sz) => {
    if (compact.has(a)) {
      if (sz >= 32) { const v = rdC(a, sz >> 3); return [v[0], sz === 64 ? v[1] : '0']; }
      const l = T(), c = compact.get(a);
      body.push(sz === 8 ? `const ${l} = ${guard(a, 1, 'TLB')} ? U8[q - 1 + (${a} & 0xfff)] : m.r8(${c.slow});` : `const ${l} = m.r16(${c.slow});`);
      return [l, '0'];
    }
    const l = T();
    if (sz === 64) { body.push(`const ${l} = ${R32(a)}, ${l}h = ${R32(`(${a} + 4)`)};`); return [l, `${l}h`]; }
    body.push(`const ${l} = ${sz === 32 ? R32(a) : `m.r${sz}(${a})`};`);
    return [l, '0'];
  };
  /** Statements storing [lo, hi] at a, with the self-modifying-code check; `next` is where to resume. */
  /** `then`: what else the op writes, done once the store went through and before the block may be left for it. */
  const wr = (a, sz, lo, hi, next, then = '') => {
    if (compact.has(a)) {
      if (sz >= 32) return wrC(a, sz === 64 ? [lo, hi] : [lo], next, then);
      const c = compact.get(a), slow = `{ cpu.wr(${c.slow}, ${sz}, ${lo}, 0); ${then} if (R.stale) ${exit(String(next))} }`;
      return sz === 8 ? `if (${guard(a, 1, 'TLBW')}) { U8[q - 1 + (${a} & 0xfff)] = ${lo}; ${then} } else ${slow}` : slow;
    }
    const st = sz === 64 ? `${W32(a, lo)} ${W32(`(${a} + 4)`, hi)}` : sz === 32 ? W32(a, lo) : `m.w${sz}(${a}, ${lo});`;
    return `${st} ${then} if (${a} < cpu.codeHi && ${a} + 8 > cpu.codeLo) { cpu.smc(${a}, ${sz >> 3}); if (R.stale) { ${exit(String(next), 1)} } }`;
  };
  /** The r/m operand of op at size sz: [lo, hi] (the address variable when it is memory). */
  const getE = (op, a, sz) => (op.mem ? rd(a, sz) : getReg(op.rm, sz).map((x) => { if (x === '0') return '0'; const t = T(); body.push(`const ${t} = ${x};`); return t; }));
  const setE = (op, a, sz, lo, hi, next, then = '') => (op.mem ? wr(a, sz, lo, hi, next, then) : `${setReg(op.rm, sz, lo, hi)} ${then}`);
  // ---- exits ----
  let idx = 0;
  /** Leave the block at `nextExpr` having retired the ops up to idx (plus `extra`). */
  // Every exit goes through one epilogue (the registers written back once in the function, not at each exit).
  const exit = (nextExpr, extra = 1) => `{ e = ${idx + extra}; nx = ${nextExpr}; break out; }`;
  /** The block's end going to address `a`: on to its block if the region has it (the next one generated is fallen
   *  into when `fall`), the budget checked first; else out. */
  const go = (a, fall = false) => {
    const k = region ? at.get(a) : fall && a === next(cur) ? cur + 1 : a === list[0].start ? 0 : undefined;
    if (k === undefined) return exit(String(a));
    if (k === 0) looped = true;
    if (fall && k === cur + 1) return `c += ${ops.length}; if (c >= budget) { nx = ${a}; break out; }`;
    return `{ e = ${ops.length}; ${region ? `b = ${k}; ` : ''}nx = ${a}; break edge; }`;
  };
  /** The same for an address in a variable: the region's blocks this one went to so far, compared. */
  const goVar = (v) => (cur + 1 < list.length && trace) ? `if (${v} !== ${next(cur)}) ${exit(v)} ${go(next(cur), true)}` : `${region ? [list[cur].t0, list[cur].t1].filter((a) => at.has(a)).map((a) => `if (${v} === ${a}) { ${go(a)} } `).join('') : ''}${exit(v)}`;
  const cond = (cc) => {
    if (fused.has(idx)) return fused.get(idx);
    const r = ['(F & 0x800)', '(F & 0x1)', '(F & 0x40)', '(F & 0x41)', '(F & 0x80)', '(F & 0x4)',
      '(!(F & 0x80) !== !(F & 0x800))', '((F & 0x40) || (!(F & 0x80) !== !(F & 0x800)))'][cc >> 1];
    return cc & 1 ? `!${r}` : `!!${r}`;
  };
  /**
   * Op idx sets flags its readers (planFusion) take from its operands: kind 'sub' (CMP, SUB), 'add',
   * 'logic' (AND, TEST, OR, XOR: CF = OF = 0) or 'inc'/'dec'; d and s the operands' [lo, hi]
   * (copied, a later op may change their registers). Each reader's condition goes into `fused`.
   */
  const fuseFlags = (kind, sz, d, s) => {
    const f = fuse[idx], t = T();
    // Below 32 bits the operands are values of sz bits (an immediate comes sign-extended: masked here).
    const mk = (x) => (sz >= 32 ? x : `(${x}) & ${sz === 8 ? 0xff : 0xffff}`);
    const v = [mk(d[0]), d[1], mk(s[0]), s[1]].map((x, i) => { if (/^(t\d+_\w*|-?\d+)$/.test(x)) return x; body.push(`const ${t}${i} = ${x};`); return `${t}${i}`; });
    for (const r of f.readers) {
      let cc = ops[r].cc, z = sz;
      if (sz === 64 && kind === 'sub' && v[1] === '0' && v[3] === '0' && cc >> 1 !== 0) { z = 32; cc = { 4: 2, 6: 2, 7: 6 }[cc >> 1] !== undefined ? { 4: 2, 6: 2, 7: 6 }[cc >> 1] | (cc & 1) : cc; }   // S and L are B, LE is BE
      fused.set(r, fusedCond(kind, z, cc, ...v));
    }
  };
  /** An ALU op (sub 0..7) on [dl,dh] and [sl,sh]: [rl, rh] variables; flags computed if live. */
  /**
   * ADD, SUB (CMP), OR, AND, XOR of d and s at sz, inline: { r, rh, f } -- the result's halves (rh '0'
   * below 64; a value of sz bits below 32) and an expression of its six arithmetic flags, as alu.js's
   * add/sub/alu compute them (AF of the logic ops 0). Only statements declaring constants are emitted.
   */
  const arith = (kind, sz, d, s) => {
    const r = T();
    const szp = (l, h) => (sz === 64 ? `PARITY[${l} & 0xff] | ((${l} | ${h}) === 0 ? ${ZF} : 0) | (${h} < 0 ? ${SF} : 0)`
      : sz === 32 ? `PARITY[${l} & 0xff] | (${l} === 0 ? ${ZF} : 0) | (${l} < 0 ? ${SF} : 0)`
        : `PARITY[${l} & 0xff] | (${l} === 0 ? ${ZF} : 0) | (${l} & ${sz === 8 ? 0x80 : 0x8000} ? ${SF} : 0)`);
    if (kind === 'or' || kind === 'and' || kind === 'xor') {
      const o = { or: '|', and: '&', xor: '^' }[kind];
      if (sz === 64) body.push(`const ${r} = ${d[0]} ${o} ${s[0]}, ${r}h = ${d[1]} ${o} ${s[1]};`);
      else if (sz === 32) body.push(`const ${r} = ${d[0]} ${o} ${s[0]};`);
      else body.push(`const ${r} = (${d[0]} ${o} ${s[0]}) & ${sz === 8 ? 0xff : 0xffff};`);
      return { r, rh: sz === 64 ? `${r}h` : '0', f: szp(r, `${r}h`) };
    }
    const add = kind === 'add';
    if (sz === 64) {
      body.push(add
        ? `const ${r}x = (${d[0]} >>> 0) + (${s[0]} >>> 0), ${r} = ${r}x | 0, ${r}y = (${d[1]} >>> 0) + (${s[1]} >>> 0) + (${r}x >= ${TWO32} ? 1 : 0), ${r}h = ${r}y | 0;`
        : `const ${r}x = (${d[0]} >>> 0) - (${s[0]} >>> 0), ${r} = ${r}x | 0, ${r}y = (${d[1]} >>> 0) - (${s[1]} >>> 0) - (${r}x < 0 ? 1 : 0), ${r}h = ${r}y | 0;`);
      const cf = add ? `${r}y >= ${TWO32}` : `${r}y < 0`;
      const of = add ? `((${d[1]} ^ ${r}h) & (${s[1]} ^ ${r}h)) < 0` : `((${d[1]} ^ ${s[1]}) & (${d[1]} ^ ${r}h)) < 0`;
      return { r, rh: `${r}h`, f: `${szp(r, `${r}h`)} | (${cf} ? ${CF} : 0) | ((${d[0]} ^ ${s[0]} ^ ${r}) & ${AF}) | (${of} ? ${OF} : 0)` };
    }
    if (sz === 32) {
      body.push(`const ${r}x = (${d[0]} >>> 0) ${add ? '+' : '-'} (${s[0]} >>> 0), ${r} = ${r}x | 0;`);
      const cf = add ? `${r}x >= ${TWO32}` : `${r}x < 0`;
      const of = add ? `((${d[0]} ^ ${r}) & (${s[0]} ^ ${r})) < 0` : `((${d[0]} ^ ${s[0]}) & (${d[0]} ^ ${r})) < 0`;
      return { r, rh: '0', f: `${szp(r, '0')} | (${cf} ? ${CF} : 0) | ((${d[0]} ^ ${s[0]} ^ ${r}) & ${AF}) | (${of} ? ${OF} : 0)` };
    }
    const M = sz === 8 ? 0xff : 0xffff, SG = sz === 8 ? 0x80 : 0x8000;
    body.push(`const ${r}a = ${d[0]} & ${M}, ${r}b = ${s[0]} & ${M}, ${r}x = ${r}a ${add ? '+' : '-'} ${r}b, ${r} = ${r}x & ${M};`);
    const cf = add ? `${r}x > ${M}` : `${r}x < 0`;
    const of = add ? `(${r}a ^ ${r}) & (${r}b ^ ${r}) & ${SG}` : `(${r}a ^ ${r}b) & (${r}a ^ ${r}) & ${SG}`;
    return { r, rh: '0', f: `${szp(r, '0')} | (${cf} ? ${CF} : 0) | ((${r}a ^ ${r}b ^ ${r}) & ${AF}) | (${of} ? ${OF} : 0)` };
  };
  const ARITH_KIND = { 0: 'add', 1: 'or', 4: 'and', 5: 'sub', 6: 'xor', 7: 'sub' };
  const aluOp = (sub, sz, d, s, flagsLive) => {
    if (sub === 7 && !flagsLive) return null;                  // CMP, its reader fused: nothing left to compute
    if (sub in ARITH_KIND && (flagsLive || sz < 32)) {
      const x = arith(ARITH_KIND[sub], sz, d, s);
      if (flagsLive) body.push(`F = (F & ~${ARITH}) | ${x.f};`);
      return [x.r, x.rh];
    }
    const r = T();
    if (flagsLive || sz < 32) {
      body.push(`const ${r} = alu(${sub}, ${sz}, ${d[0]}, ${d[1]}, ${s[0]}, ${s[1]}, F & 1), ${r}h = out.h;`);
      if (flagsLive) body.push(`F = (F & ~${ARITH}) | out.f;`);
      return [r, `${r}h`];
    }
    if (sz === 32) {
      const e = { 0: `(${d[0]} + ${s[0]}) | 0`, 1: `${d[0]} | ${s[0]}`, 2: `(${d[0]} + ${s[0]} + (F & 1)) | 0`, 3: `(${d[0]} - ${s[0]} - (F & 1)) | 0`,
        4: `${d[0]} & ${s[0]}`, 5: `(${d[0]} - ${s[0]}) | 0`, 6: `${d[0]} ^ ${s[0]}`, 7: '0' }[sub];
      body.push(`const ${r} = ${e};`);
      return [r, '0'];
    }
    if (sub === 1 || sub === 4 || sub === 6) {
      const o = { 1: '|', 4: '&', 6: '^' }[sub];
      body.push(`const ${r} = ${d[0]} ${o} ${s[0]}, ${r}h = ${d[1]} ${o} ${s[1]};`);
      return [r, `${r}h`];
    }
    const c = sub === 2 || sub === 3 ? ' + (F & 1)' : '';
    if (sub === 0 || sub === 2) body.push(`const ${r}x = (${d[0]} >>> 0) + (${s[0]} >>> 0)${c}, ${r} = ${r}x | 0, ${r}h = (${d[1]} + ${s[1]} + (${r}x >= ${TWO32} ? 1 : 0)) | 0;`);
    else body.push(`const ${r}x = (${d[0]} >>> 0) - (${s[0]} >>> 0)${c.replace('+', '-')}, ${r} = ${r}x | 0, ${r}h = (${d[1]} - ${s[1]} - (${r}x < 0 ? 1 : 0)) | 0;`);
    return [r, `${r}h`];
  };
  /** The interpreter runs op i (its registers and flags written back first, read again after). */
  const calls = new Set();                                    // ops run by a call that writes cpu.rl/rh itself
  const interp = (op) => {
    calls.add(base + idx);
    // RDTSC (system mode) counts the instructions this call has retired before it, as the run loop does.
    if (op.k === K.RDTSC) { body.push(`WB; cpu.ran += c + ${idx}; cpu.exec(OPS[${base + idx}]); cpu.ran -= c + ${idx}; RL;`); return; }
    body.push(`WB; ${ENDS.has(op.k) ? `R.n = c + ${idx + 1}; return cpu.exec(OPS[${base + idx}]);` : `cpu.exec(OPS[${base + idx}]); RL; if (R.stale) { ${exit(String(op.next))} }`}`);
  };

  /** Op i run by `fn`, which touches no general register but those of its memory operand, and no flag unless `flags`:
   *  only these are written back, and nothing is read again. */
  const light = (op, fn, flags = false) => {
    const r = op.mem && !op.abs ? [op.base, op.idx].filter((n) => n >= 0) : [];
    body.push(`${r.map((n) => { const [l, h] = reg(n); return `rl[${n}] = ${l}; rh[${n}] = ${h};`; }).join(' ')}${flags ? ' cpu.flags = F;' : ''} ${fn}(cpu, OPS[${base + idx}]);${flags ? ' F = cpu.flags;' : ''}`);
  };

  /** After op (its statements from body[from] on): the registers it wrote, their high half 0 or not known any more. */
  const highs = (op, from) => {
    const s = body.slice(from).join('\n');
    if (s.includes('RL;')) { high0.clear(); return; }
    const z = new Map();
    for (const [, n, e] of s.matchAll(/\bH(\d+) = ([^;]*);/g)) z.set(+n, (z.get(+n) ?? true) && e === '0');
    for (const [n, zero] of z) if (!zero) high0.delete(n); else if (op.k !== K.BSF && op.k !== K.BSR && (op.k !== K.CMOVCC || op.sz === 32)) high0.add(n);   // those may not write
  };

  // ---- the stack ----
  const push = (sz, lo, hi, next) => {
    const p = T(), [l4, h4] = reg(4), n = sz >> 3;
    if (fast && sz === 64) {
      body.push(`const ${p} = (${l4} - 8) | 0, ${p}h = ${h4};`); comp(p, `${p}h`, '', `AX(${p}, ${p}h, -8)`);
      body.push(wrC(p, [lo, hi], next, `${l4} = ${p};`, `if ((${p} >>> 0) >= ${TWO32 - 8}) ${h4} = (${h4} - 1) | 0;`));
      return;
    }
    body.push(`const ${p} = ${h4} * ${TWO32} + (${l4} >>> 0) - ${n};`);
    body.push(wr(p, sz, lo, hi, next, `${l4} = ${p} | 0; ${h4} = Math.floor(${p} / ${TWO32}) | 0;`));
  };
  /** The value at RSP (LEAVE: at RBP, `from` 5), RSP past it and `by` bytes in all. */
  const pop = (sz, by = sz >> 3, from = 4) => {
    const p = T(), [l, h] = reg(from), [l4, h4] = reg(4);
    if (fast && sz === 64) {
      body.push(`const ${p} = ${l}, ${p}h = ${h};`); comp(p, `${p}h`, '', `AX(${p}, ${p}h, 0)`);
      const v = rdC(p, 8);
      body.push(`${l4} = (${p} + ${by}) | 0; ${h4} = (${l4} >>> 0) < ${by} ? (${p}h + 1) | 0 : ${p}h;`);
      return v;
    }
    body.push(`const ${p} = ${h} * ${TWO32} + (${l} >>> 0);`);
    const v = rd(p, sz);
    body.push(`${l4} = (${p} + ${by}) | 0; ${h4} = Math.floor((${p} + ${by}) / ${TWO32}) | 0;`);
    return v;
  };

  // ---- SSE (XMM stays in cpu.x32: X, XU8) ----
  /** [e0..e3] expressions of the 16-byte source (register rm, or memory: op.mw bytes, the rest 0). */
  const sseSrc = (op) => {
    if (!op.mem) return [0, 1, 2, 3].map((i) => `X[${op.rm * 4 + i}]`);
    const a = sseAddr(op), t = T(), w = op.mw;
    if (compact.has(a) && w >= 4) { const v = rdC(a, w); while (v.length < 4) v.push('0'); return v; }
    const e = w === 16 ? [R32(a), R32(`(${a} + 4)`), R32(`(${a} + 8)`), R32(`(${a} + 12)`)]
      : w === 8 ? [R32(a), R32(`(${a} + 4)`), '0', '0'] : w === 4 ? [R32(a), '0', '0', '0'] : [`m.r16(${a})`, '0', '0', '0'];
    body.push(`const ${e.map((x, i) => `${t}${i} = ${x}`).join(', ')};`);
    return [0, 1, 2, 3].map((i) => `${t}${i}`);
  };
  /** The address of an SSE memory operand, with sse.js's alignment check (#GP before any access). */
  const sseAddr = (op) => {
    const a = op.mw === 2 ? ea(op) : eaC(op);
    if (op.al && compact.has(a)) body.push(`if ((${a} & 15) !== 0) cpu.fault(13, OPS[${base + idx}], 'misaligned SSE operand');`);
    else if (op.al) body.push(`if (${a} % 16 !== 0) cpu.fault(13, OPS[${base + idx}], 'misaligned SSE operand');`);
    return a;
  };
  /** The source as an XMM slot for a helper: the register, or T (16) loaded as sse.js's src(). */
  const sseSlot = (op) => {
    if (!op.mem) return String(op.rm);
    const e = sseSrc(op);
    body.push(`X[64] = ${e[0]}; X[65] = ${e[1]}; X[66] = ${e[2]}; X[67] = ${e[3]};`);
    return '16';
  };
  /** Store the dword expressions `e` at the memory operand; one code check after the last. */
  const sseStore = (op, e) => {
    const a = sseAddr(op), n = 4 * e.length;
    if (compact.has(a)) { body.push(wrC(a, e, op.next)); return; }
    body.push(`${e.map((x, i) => W32(i ? `(${a} + ${4 * i})` : a, x)).join(' ')} if (${a} < cpu.codeHi && ${a} + ${n} > cpu.codeLo) { cpu.smc(${a}, ${n}); if (R.stale) { ${exit(String(op.next))} } }`);
  };
  /** Write lanes of XMM d from expressions (all read first when `cross`, so d may be among them). */
  const xset = (d, e, cross) => {
    if (cross) { const t = T(); body.push(`const ${e.map((x, i) => (x === null ? null : `${t}${i} = ${x}`)).filter((x) => x).join(', ')};`); e = e.map((x, i) => (x === null ? null : `${t}${i}`)); }
    body.push(e.map((x, i) => (x === null ? '' : `X[${d * 4 + i}] = ${x};`)).join(' '));
  };
  /** The lanes of a float op (PS, PD, SS, SD by its prefix) from slot `s`: dbl, their numbers n, the array V, lane 0 of both operands in it. */
  const flanes = (op, s) => {
    const pf = op.sub >> 8, dbl = (pf & 1) === 1, w = dbl ? 2 : 4;
    return { dbl, n: pf >= 2 ? [0] : dbl ? [0, 1] : [0, 1, 2, 3], V: dbl ? 'XF64' : 'XF32', A: op.reg * w, B: Number(s) * w };
  };
  const genSSE = (op) => {
    const k = sseKind(op), d = op.reg, D = d * 4;
    switch (k) {
      case 'load': xset(d, sseSrc(op)); return;
      case 'store': if (op.mem) sseStore(op, [0, 1, 2, 3].map((i) => `X[${D + i}]`)); else xset(op.rm, [0, 1, 2, 3].map((i) => `X[${D + i}]`)); return;
      case 'movss': { const s = sseSrc(op); xset(d, op.mem ? s : [s[0], null, null, null]); return; }
      case 'movsd': { const s = sseSrc(op); xset(d, op.mem ? s : [s[0], s[1], null, null]); return; }
      case 'movss_st': if (op.mem) sseStore(op, [`X[${D}]`]); else xset(op.rm, [`X[${D}]`, null, null, null]); return;
      case 'movsd_st': if (op.mem) sseStore(op, [`X[${D}]`, `X[${D + 1}]`]); else xset(op.rm, [`X[${D}]`, `X[${D + 1}]`, null, null]); return;
      case 'movlp': { const s = sseSrc(op), o = op.mem ? 0 : 2; xset(d, [s[o], s[o + 1], null, null], true); return; }
      case 'movhp': { const s = sseSrc(op); xset(d, [null, null, s[0], s[1]], true); return; }
      case 'movlp_st': sseStore(op, [`X[${D}]`, `X[${D + 1}]`]); return;
      case 'movhp_st': sseStore(op, [`X[${D + 2}]`, `X[${D + 3}]`]); return;
      case 'movd_x': {                                                // MOVD/MOVQ xmm, r/m
        let l, h;
        if (op.mem) [l, h] = rd(eaC(op), op.sz);
        else [l, h] = getReg(op.rm, op.sz);
        xset(d, [l, h, '0', '0']); return;
      }
      case 'movd_r':                                                  // MOVD/MOVQ r/m, xmm
        if (op.mem) sseStore(op, op.sz === 64 ? [`X[${D}]`, `X[${D + 1}]`] : [`X[${D}]`]);
        else body.push(setReg(op.rm, op.sz, `X[${D}]`, `X[${D + 1}]`));
        return;
      case 'movq': { const s = sseSrc(op); xset(d, [s[0], s[1], '0', '0']); return; }
      case 'movq_st': if (op.mem) sseStore(op, [`X[${D}]`, `X[${D + 1}]`]); else xset(op.rm, [`X[${D}]`, `X[${D + 1}]`, '0', '0']); return;
      case 'and': case 'andn': case 'or': case 'xor': case 'addd': case 'subd': case 'cmpeqd': case 'cmpgtd': {
        const s = sseSrc(op);
        const f = { and: (a, b) => `${a} & ${b}`, andn: (a, b) => `~${a} & ${b}`, or: (a, b) => `${a} | ${b}`, xor: (a, b) => `${a} ^ ${b}`,
          addd: (a, b) => `(${a} + ${b}) | 0`, subd: (a, b) => `(${a} - ${b}) | 0`,
          cmpeqd: (a, b) => `${a} === ${b} ? -1 : 0`, cmpgtd: (a, b) => `${a} > ${b} ? -1 : 0` }[k];
        xset(d, s.map((x, i) => f(`X[${D + i}]`, x))); return;
      }
      case 'addq': case 'subq': {
        const s = sseSrc(op), t = T();
        for (let i = 0; i < 2; i++) {
          const dl = `X[${D + 2 * i}]`, dh = `X[${D + 2 * i + 1}]`, sl = s[2 * i], sh = s[2 * i + 1];
          if (k === 'addq') body.push(`const ${t}${i} = (${dl} >>> 0) + (${sl} >>> 0); ${dh} = (${dh} + ${sh} + (${t}${i} >= ${TWO32} ? 1 : 0)) | 0; ${dl} = ${t}${i} | 0;`);
          else body.push(`const ${t}${i} = (${dl} >>> 0) - (${sl} >>> 0); ${dh} = (${dh} - ${sh} - (${t}${i} < 0 ? 1 : 0)) | 0; ${dl} = ${t}${i} | 0;`);
        }
        return;
      }
      case 'pshufd': { const s = sseSrc(op), i = op.imm; xset(d, [0, 1, 2, 3].map((j) => s[(i >> (2 * j)) & 3]), true); return; }
      case 'shiftd': {                                                // PSRLD, PSRAD, PSLLD by imm8
        const r = op.rm * 4, c = op.imm & 0xff, e = op.ext;
        const f = (x) => (e === 2 ? (c > 31 ? '0' : `${x} >>> ${c}`) : e === 4 ? `${x} >> ${c > 31 ? 31 : c}` : (c > 31 ? '0' : `${x} << ${c}`));
        xset(op.rm, [0, 1, 2, 3].map((i) => f(`X[${r + i}]`))); return;
      }
      case 'shiftq': {                                                // PSRLQ, PSLLQ by imm8
        const r = op.rm * 4, c = op.imm & 0xff;
        if (c > 63) { xset(op.rm, ['0', '0', '0', '0']); return; }
        const t = T(), f = op.ext === 2 ? 'shr64' : 'shl64';
        body.push(`const ${t}0 = ${f}(X[${r}], X[${r + 1}], ${c}), ${t}1 = out.h, ${t}2 = ${f}(X[${r + 2}], X[${r + 3}], ${c}), ${t}3 = out.h;`);
        xset(op.rm, [0, 1, 2, 3].map((i) => `${t}${i}`)); return;
      }
      case 'shiftw': body.push(`pshift(cpu, ${op.ext === 2 ? 0 : op.ext === 4 ? 1 : 2}, 16, ${op.rm}, ${op.imm & 0xff});`); return;
      case 'pmovmskb': {
        const t = T();
        body.push(`let ${t} = 0; for (let j = 0; j < 16; j++) ${t} |= (XU8[${op.rm * 16} + j] >> 7) << j;`);
        body.push(setReg(d, 32, t, '0')); return;
      }
      case 'pint': body.push(`pint(cpu, ${op.sub & 0xff}, ${d}, ${sseSlot(op)});`); return;
      case 'unpack': {
        const b = op.sub & 0xff;
        const e = op.sub >> 8 === 0 ? 4 : b === 0x14 || b === 0x15 || b === 0x6c || b === 0x6d ? 8 : 1 << (b & 3);
        const high = b === 0x15 || (b >= 0x68 && b <= 0x6a) || b === 0x6d;
        if (e < 4) { body.push(`unpack(cpu, ${d}, ${sseSlot(op)}, ${e}, ${high});`); return; }
        const s = sseSrc(op), o = high ? 2 : 0;
        if (e === 4) xset(d, [`X[${D + o}]`, s[o], `X[${D + o + 1}]`, s[o + 1]], true);
        else xset(d, high ? [`X[${D + 2}]`, `X[${D + 3}]`, s[2], s[3]] : [null, null, s[0], s[1]], true);
        return;
      }
      case 'pack': body.push(`pack(cpu, ${op.sub & 0xff}, ${d}, ${sseSlot(op)});`); return;
      case 'nop': return;
      case 'light': light(op, 'execSSE'); return;
      // Arithmetic and square roots: a result that is a number had numbers for operands; a NaN is arith's (sqrt's) to make.
      case 'fop': {
        const f = (op.sub & 0xff) - 0x58, o = { 0: '+', 1: '*', 4: '-', 6: '/' }[f], s = sseSlot(op), r = T(), { dbl, n, V, A, B } = flanes(op, s);
        const e = (i) => { const x = f < 0 ? `Math.sqrt(${V}[${B + i}])` : `${V}[${A + i}] ${o} ${V}[${B + i}]`; return dbl ? x : `Math.fround(${x})`; };
        body.push(`const ${n.map((i) => `${r}${i} = ${e(i)}`).join(', ')};`,
          `if (${n.map((i) => `${r}${i} === ${r}${i}`).join(' && ')}) { ${n.map((i) => `${V}[${A + i}] = ${r}${i};`).join(' ')} }`,
          `else { ${n.map((i) => (f < 0 ? `sqrt${dbl ? 64 : 32}(cpu, ${A + i}, ${B + i});` : `arith${dbl ? 64 : 32}(cpu, ${f}, ${A + i}, ${B + i});`)).join(' ')} }`);
        return;
      }
      case 'minmax': {                                                // the source unless strictly less (greater): its bits, a NaN's too
        const s = sseSlot(op), { dbl, n, V, A, B } = flanes(op, s), S = Number(s) * 4, o = (op.sub & 0xff) === 0x5d ? '<' : '>';
        body.push(n.map((i) => `if (!(${V}[${A + i}] ${o} ${V}[${B + i}])) { ${dbl ? `X[${D + 2 * i}] = X[${S + 2 * i}]; X[${D + 2 * i + 1}] = X[${S + 2 * i + 1}];` : `X[${D + i}] = X[${S + i}];`} }`).join('\n'));
        return;
      }
      case 'fcmp': {
        const s = sseSlot(op), r = T(), { dbl, n, V, A, B } = flanes(op, s), k = op.imm & 7;
        const e = (p, q) => [`${p} === ${q}`, `${p} < ${q}`, `${p} <= ${q}`, `${p} !== ${p} || ${q} !== ${q}`][k & 3];
        body.push(n.map((i) => `const ${r}${i} = (${e(`${V}[${A + i}]`, `${V}[${B + i}]`)}) ? ${k < 4 ? '-1 : 0' : '0 : -1'}; ${dbl ? `X[${D + 2 * i}] = ${r}${i}; X[${D + 2 * i + 1}] = ${r}${i};` : `X[${D + i}] = ${r}${i};`}`).join('\n'));
        return;
      }
      case 'shufps': { const s = sseSrc(op), i = op.imm; xset(d, [`X[${D + (i & 3)}]`, `X[${D + ((i >> 2) & 3)}]`, s[(i >> 4) & 3], s[(i >> 6) & 3]], true); return; }
      case 'shufpd': { const s = sseSrc(op), a = D + (op.imm & 1) * 2, c = op.imm & 2; xset(d, [`X[${a}]`, `X[${a + 1}]`, s[c], s[c + 1]], true); return; }
      case 'movmsk': {                                                // MOVMSKPS/PD
        const r = op.rm * 4, n = op.sub === 0x150 ? [1, 3] : [0, 1, 2, 3];
        body.push(setReg(d, 32, n.map((x, i) => `((X[${r + x}] >>> 31) << ${i})`).join(' | '), '0')); return;
      }
      case 'widen': {                                                 // CVTSS2SD, CVTPS2PD
        const s = Number(sseSlot(op)) * 4, r = T(), n = op.sub === 0x05a ? [0, 1] : [0];
        body.push(`const ${n.map((i) => `${r}${i} = XF32[${s + i}], ${r}b${i} = X[${s + i}]`).join(', ')};`,
          n.map((i) => `if (${r}${i} === ${r}${i}) XF64[${2 * d + i}] = ${r}${i}; else f32to64(cpu, ${r}b${i}, ${2 * d + i});`).join(' '));
        return;
      }
      case 'narrow': {                                                // CVTSD2SS, CVTPD2PS
        const s = Number(sseSlot(op)), r = T(), n = op.sub === 0x15a ? [0, 1] : [0];
        const lane = (i) => `if (${r}${i} === ${r}${i}) XF32[${D + i}] = ${r}${i}; else X[${D + i}] = f64to32(cpu, X[${4 * s + 2 * i}], X[${4 * s + 2 * i + 1}]);`;
        if (n.length === 1) { body.push(`const ${r}0 = XF64[${2 * s}]; ${lane(0)}`); return; }
        body.push(`const ${r}0 = XF64[${2 * s}], ${r}1 = XF64[${2 * s + 1}], ${r}l = X[${4 * s + 2}], ${r}h = X[${4 * s + 3}];`, lane(0),
          `if (${r}1 === ${r}1) XF32[${D + 1}] = ${r}1; else X[${D + 1}] = f64to32(cpu, ${r}l, ${r}h);`, `X[${D + 2}] = 0; X[${D + 3}] = 0;`);
        return;
      }
      case 'cvtdq': {                                                 // CVTDQ2PS, CVTDQ2PD
        const s = sseSrc(op), r = T(), n = op.sub === 0x05b ? [0, 1, 2, 3] : [0, 1];
        body.push(`const ${n.map((i) => `${r}${i} = ${s[i]}`).join(', ')};`, n.map((i) => (op.sub === 0x05b ? `XF32[${D + i}] = ${r}${i};` : `XF64[${2 * d + i}] = ${r}${i};`)).join(' '));
        return;
      }
      case 'cvt2dq': {                                                // CVT(T)PS2DQ, CVT(T)PD2DQ
        const s = Number(sseSlot(op)), r = T(), pd = (op.sub & 0xff) === 0xe6, n = pd ? [0, 1] : [0, 1, 2, 3], f = op.sub === 0x25b || op.sub === 0x1e6 ? 'Math.trunc' : 'rint';
        body.push(`const ${n.map((i) => `${r}${i} = toI32(${f}(${pd ? `XF64[${2 * s + i}]` : `XF32[${4 * s + i}]`}))`).join(', ')};`);
        xset(d, [0, 1, 2, 3].map((i) => (i < n.length ? `${r}${i}` : '0'))); return;
      }
      case 'comis': {                                                 // (U)COMISS/SD
        const s = sseSlot(op), v = T(), dbl = op.sub >> 8 === 1;
        if (!((live[idx] & ARITH) !== 0)) return;
        body.push(`const ${v} = ${dbl ? `XF64[${d * 2}]` : `XF32[${D}]`}, ${v}s = ${dbl ? `XF64[${s * 2}]` : `XF32[${s * 4}]`};`,
          `F = (F & ~${ARITH}) | (${v} > ${v}s ? 0 : ${v} < ${v}s ? ${CF} : ${v} === ${v}s ? ${ZF} : ${ZF | PF | CF});`);
        return;
      }
      case 'cvtsi': {                                                 // CVTSI2SD, CVTSI2SS of 32 bits
        let l, h;
        if (op.mem) [l, h] = rd(eaC(op), op.sz);
        else [l, h] = getReg(op.rm, op.sz);
        body.push(`${op.sub >> 8 === 3 ? `XF64[${d * 2}]` : `XF32[${D}]`} = ${op.sz === 64 ? `${h} * ${TWO32} + (${l} >>> 0)` : l};`);
        return;
      }
      case 'cvt2si': {                                                // CVT(T)SS2SI, CVT(T)SD2SI
        const s = sseSlot(op), v = T(), x = op.sub >> 8 === 3 ? `XF64[${s * 2}]` : `XF32[${s * 4}]`;
        body.push(`const ${v} = ${(op.sub & 0xff) === 0x2c ? `Math.trunc(${x})` : `rint(${x})`};`);
        if (op.sz === 64) body.push(`const ${v}k = ${v} >= -9223372036854775808 && ${v} < 9223372036854775808;`, setReg(d, 64, `${v}k ? ${v} | 0 : 0`, `${v}k ? Math.floor(${v} / ${TWO32}) | 0 : ${0x80000000 | 0}`));
        else body.push(setReg(d, 32, `${v} >= -2147483648 && ${v} <= 2147483647 ? ${v} | 0 : ${0x80000000 | 0}`, '0'));
        return;
      }
      default: throw new Error('rec: no SSE generator for ' + k);
    }
  };

  for (let k = 0; k < list.length; k++) {
  enter(k);
  if (region) body.push(`case ${k}: {`);
  if (!trace) high0.clear();
  for (idx = 0; idx < ops.length; idx++) {
    const op = ops[idx], sz = op.sz;
    // Any flag read before it is written again (by an op other than the readers a fusion serves).
    const flagsLive = fuse[idx] ? fuse[idx].needF : (live[idx] & ARITH) !== 0;
    if (op.mem || !NOFAULT.has(op.k)) { body.push(`i = ${base + idx};`); faults = true; }
    const from = body.length;
    try {
    if (!translatable(op)) { interp(op); continue; }
    switch (op.k) {
      case K.ALU_EG: case K.ALU_EI: {
        const a = op.mem ? eaC(op) : null;
        const d = getE(op, a, sz);
        const s = op.k === K.ALU_EI ? [String(op.imm | 0), String(op.immHi | 0)] : getReg(op.reg, sz);
        if (fuse[idx]) fuseFlags(FUSE_KIND[op.sub], sz, d, s);
        const r = aluOp(op.sub, sz, d, s, flagsLive);
        if (op.sub !== 7) body.push(setE(op, a, sz, r[0], r[1], op.next));
        break;
      }
      case K.ALU_GE: {
        const a = op.mem ? eaC(op) : null;
        const s = getE(op, a, sz);
        const d = getReg(op.reg, sz).map((x) => { if (x === '0') return '0'; const t = T(); body.push(`const ${t} = ${x};`); return t; });
        if (fuse[idx]) fuseFlags(FUSE_KIND[op.sub], sz, d, s);
        const r = aluOp(op.sub, sz, d, s, flagsLive);
        if (op.sub !== 7) body.push(setReg(op.reg, sz, r[0], r[1]));
        break;
      }
      case K.TEST_EG: case K.TEST_EI: {
        const a = op.mem ? eaC(op) : null;
        const d = getE(op, a, sz);
        const s = op.k === K.TEST_EI ? [String(op.imm | 0), String(op.immHi | 0)] : getReg(op.reg, sz);
        if (fuse[idx]) fuseFlags('and', sz, d, s);
        if (flagsLive) { const x = arith('and', sz, d, s); body.push(`F = (F & ~${ARITH}) | ${x.f};`); }
        break;
      }
      case K.MOV_EG: {
        const a = op.mem ? eaC(op) : null;
        const [l, h] = getReg(op.reg, sz);
        body.push(setE(op, a, sz, l, h, op.next));
        break;
      }
      case K.MOV_GE: {
        const a = op.mem ? eaC(op) : null;
        const [l, h] = op.mem ? rd(a, sz) : getReg(op.rm, sz);
        body.push(setReg(op.reg, sz, l, h));
        break;
      }
      case K.MOV_EI: {
        const a = op.mem ? eaC(op) : null;
        body.push(setE(op, a, sz, String(op.imm | 0), String(op.immHi | 0), op.next));
        break;
      }
      case K.MOV_MOFFS: {
        const a = eaC(op);
        if (op.sub === 0) { const [l, h] = rd(a, sz); body.push(setReg(0, sz, l, h)); }
        else { const [l, h] = getReg(0, sz); const t = T(); body.push(`const ${t} = ${l}, ${t}h = ${h};`); body.push(wr(a, sz, t, `${t}h`, op.next)); }
        break;
      }
      case K.LEA: {
        // eaPair: the low half of the sum, the high half with its carry; 0x67 zero-extends.
        if (op.abs) { body.push(setReg(op.reg, sz, String(op.disp | 0), String(op.a32 ? 0 : Math.floor(op.disp / TWO32) | 0))); break; }
        const s = [], h = [];
        if (op.base >= 0) { const [l, hh] = reg(op.base); s.push(`(${l} >>> 0)`); h.push(hh); }
        if (op.idx >= 0) { const [l, hh] = reg(op.idx), m = 1 << op.sc; s.push(`(${l} >>> 0) * ${m}`); h.push(`${hh} * ${m}`); }
        const t = T();
        body.push(`const ${t} = ${s.length ? s.join(' + ') : '0'} + ${op.disp >>> 0}, ${t}h = ${op.a32 ? '0' : `(${h.length ? h.join(' + ') : '0'} + ${op.disp >> 31} + Math.floor(${t} / ${TWO32})) | 0`};`);
        body.push(setReg(op.reg, sz, `${t} | 0`, `${t}h`));
        break;
      }
      case K.XCHG: {
        const a = op.mem ? eaC(op) : null;
        const e = getE(op, a, sz);
        const g = getReg(op.reg, sz).map((x) => { if (x === '0') return '0'; const t = T(); body.push(`const ${t} = ${x};`); return t; });
        body.push(setE(op, a, sz, g[0], g[1], op.next, setReg(op.reg, sz, e[0], e[1])));
        break;
      }
      case K.MOVZX: case K.MOVSX: case K.MOVSXD: {
        const ss = op.k === K.MOVSXD ? Math.min(32, sz) : op.ssz;
        const a = op.mem ? eaC(op) : null;
        const [v] = getE(op, a, ss);
        const t = T();
        body.push(`const ${t} = ${op.k === K.MOVZX ? v : ss === 8 ? `(${v} << 24) >> 24` : ss === 16 ? `(${v} << 16) >> 16` : v};`);
        body.push(setReg(op.reg, sz, t, `${t} >> 31`));
        break;
      }
      case K.PUSH_E: case K.PUSH_I: {
        let v;
        if (op.k === K.PUSH_I) v = [String(op.imm | 0), String(op.immHi | 0)];
        else { const a = op.mem ? eaC(op) : null; v = getE(op, a, sz); }
        push(sz, v[0], v[1], op.next);
        break;
      }
      case K.POP_E: {
        if (!op.mem) { const v = pop(sz); body.push(setReg(op.rm, sz, v[0], v[1])); break; }
        const sp = T(), [l4, h4] = reg(4);
        body.push(`const ${sp} = ${h4} * ${TWO32} + (${l4} >>> 0);`);
        const v = rd(sp, sz);
        body.push(`${l4} = (${sp} + ${sz >> 3}) | 0; ${h4} = Math.floor((${sp} + ${sz >> 3}) / ${TWO32}) | 0;`);
        if (op.mem) {
          // The address is computed after RSP moved; a fault in the store leaves RSP as before.
          const sv = T(); body.push(`const ${sv} = ${l4}, ${sv}h = ${h4};`);
          body.push(`try {`); const a = ea(op); body.push(wr(a, sz, v[0], v[1], op.next), `} catch (e) { ${l4} = ${sp} | 0; ${h4} = Math.floor(${sp} / ${TWO32}) | 0; throw e; }`);
          void sv;
        }
        break;
      }
      case K.INCDEC: {
        const a = op.mem ? eaC(op) : null;
        const d = getE(op, a, sz), r = T();
        if (fuse[idx]) fuseFlags(op.sub === 0 ? 'inc' : 'dec', sz, d, ['1', '0']);
        if (flagsLive || sz < 32) {
          const x = arith(op.sub === 0 ? 'add' : 'sub', sz, d, ['1', '0']);
          body.push(`const ${r} = ${x.r}, ${r}h = ${x.rh};`);
          if (flagsLive) body.push(`F = (F & ~${ARITH}) | ((${x.f}) & ~${CF}) | (F & ${CF});`);
        } else if (sz === 32) body.push(`const ${r} = (${d[0]} ${op.sub === 0 ? '+' : '-'} 1) | 0, ${r}h = 0;`);
        else if (op.sub === 0) body.push(`const ${r} = (${d[0]} + 1) | 0, ${r}h = ${r} === 0 ? (${d[1]} + 1) | 0 : ${d[1]};`);
        else body.push(`const ${r} = (${d[0]} - 1) | 0, ${r}h = ${d[0]} === 0 ? (${d[1]} - 1) | 0 : ${d[1]};`);
        body.push(setE(op, a, sz, r, `${r}h`, op.next));
        break;
      }
      case K.NOT: {
        const a = op.mem ? eaC(op) : null;
        const d = getE(op, a, sz);
        body.push(setE(op, a, sz, `~${d[0]}`, `~${d[1]}`, op.next));
        break;
      }
      case K.NEG: {
        const a = op.mem ? eaC(op) : null;
        const d = getE(op, a, sz), r = T();
        body.push(`const ${r} = sub(${sz}, 0, 0, ${d[0]}, ${d[1]}, 0), ${r}h = out.h;`);
        if (flagsLive) body.push(`F = (F & ~${ARITH}) | out.f;`);
        body.push(setE(op, a, sz, r, `${r}h`, op.next));
        break;
      }
      case K.SHIFT: {
        const a = op.mem ? eaC(op) : null;
        const d = getE(op, a, sz), r = T(), m = sz === 64 ? 63 : 31;
        const cnt = op.cnt < 0 ? `(${reg(1)[0]} & ${m})` : String(op.cnt & m);
        const c = op.cnt < 0 ? -1 : op.cnt & m;
        if (c > 0 && sz >= 32 && op.sub >= 4) {
          const [l, h] = d, left = op.sub === 4 || op.sub === 6, sar = op.sub === 7, n = c - 32;
          const [lo, hi] = sz === 32 ? [left ? `${l} << ${c}` : sar ? `${l} >> ${c}` : `(${l} >>> ${c}) | 0`, '0']
            : left ? (n < 0 ? [`${l} << ${c}`, `(${h} << ${c}) | (${l} >>> ${-n})`] : ['0', n ? `${l} << ${n}` : l])
              : n < 0 ? [`(${l} >>> ${c}) | (${h} << ${-n})`, sar ? `${h} >> ${c}` : `(${h} >>> ${c}) | 0`]
                : [n ? (sar ? `${h} >> ${n}` : `(${h} >>> ${n}) | 0`) : h, sar ? `${h} >> 31` : '0'];
          body.push(`const ${r} = ${lo}${hi === '0' ? '' : `, ${r}h = ${hi}`};`);
          const rh = hi === '0' ? '0' : `${r}h`, top = sz === 64 ? rh : r;
          if (fuse[idx]) fuseFlags('and', sz, [r, rh], [r, rh]);
          if (flagsLive) {                                    // CF the last bit out, OF the sign's change (SHL) or the sign (SHR), AF 0
            const cf = sz === 32 ? (left ? `(${l} >>> ${32 - c}) & 1` : `(${l} >>> ${c - 1}) & 1`)
              : left ? (n <= 0 ? `(${h} >>> ${-n}) & 1` : `(${l} >>> ${32 - n}) & 1`) : n <= 0 ? `(${l} >>> ${c - 1}) & 1` : `(${h} >>> ${n - 1}) & 1`;
            body.push(`const ${r}c = ${cf}; F = (F & ~${ARITH}) | PARITY[${r} & 0xff] | ((${r} | ${rh}) === 0 ? ${ZF} : 0) | (${top} < 0 ? ${SF} : 0) | ${r}c${sar ? '' : left ? ` | (((${top} >>> 31) ^ ${r}c) !== 0 ? ${OF} : 0)` : ` | (${sz === 64 ? h : l} < 0 ? ${OF} : 0)`};`);
          }
          body.push(setE(op, a, sz, r, rh, op.next));
          break;
        }
        if (c > 0 && sz >= 32 && op.sub < 2) {                // ROL, ROR: ROR by c is ROL by sz - c; only CF and OF change
          const [l, h] = d, s = op.sub === 0 ? c : sz - c, n = s & 31, rot = (x, y) => (n ? `(${x} << ${n}) | (${y} >>> ${32 - n})` : x);
          const rh = sz === 64 ? `${r}h` : '0', top = sz === 64 ? rh : r;
          body.push(sz === 32 ? `const ${r} = ${rot(l, l)};` : s < 32 ? `const ${r} = ${rot(l, h)}, ${rh} = ${rot(h, l)};` : `const ${r} = ${rot(h, l)}, ${rh} = ${rot(l, h)};`);
          if (flagsLive) body.push(`F = (F & ~${CF | OF}) | ${op.sub === 0 ? `(${r} & 1) | (((${top} >>> 31) ^ (${r} & 1)) !== 0 ? ${OF} : 0)` : `(${top} >>> 31) | (((${top} >>> 31) ^ ((${top} >>> 30) & 1)) !== 0 ? ${OF} : 0)`};`);
          body.push(setE(op, a, sz, r, rh, op.next));
          break;
        }
        if (!flagsLive && sz === 64 && c >= 0 && (op.sub >= 4)) {
          const f = { 4: 'shl64', 6: 'shl64', 5: 'shr64', 7: 'sar64' }[op.sub];
          body.push(`const ${r} = ${f}(${d[0]}, ${d[1]}, ${c}), ${r}h = out.h;`);
        } else {
          body.push(`const ${r} = shift(${op.sub}, ${sz}, ${d[0]}, ${d[1]}, ${cnt}, F), ${r}h = out.h; F = out.f;`);
        }
        body.push(setE(op, a, sz, r, `${r}h`, op.next));
        break;
      }
      case K.MUL: case K.IMUL1: {
        const a = op.mem ? eaC(op) : null;
        const s = getE(op, a, sz), sg = op.k === K.IMUL1, p = T(), [l0, h0] = reg(0), [l2, h2] = reg(2);
        let ovf, fz;
        if (sz === 8) {
          body.push(`const ${p} = ${sg ? `((${l0} << 24) >> 24) * ((${s[0]} << 24) >> 24)` : `(${l0} & 0xff) * ${s[0]}`};`);
          body.push(setReg(0, 16, p, '0'));
          ovf = sg ? `((${p} << 24) >> 24) !== ${p}` : `(${p} & 0xff00) !== 0`; fz = `szp(8, ${p}, 0)`;
        } else if (sz === 16) {
          body.push(`const ${p} = ${sg ? `((${l0} << 16) >> 16) * ((${s[0]} << 16) >> 16)` : `(${l0} & 0xffff) * ${s[0]}`};`);
          body.push(setReg(0, 16, p, '0'), setReg(2, 16, `${p} >> 16`, '0'));
          ovf = sg ? `((${p} << 16) >> 16) !== ${p}` : `(${p} >>> 16) !== 0`; fz = `szp(16, ${p}, 0)`;
        } else if (sz === 32) {
          body.push(sg ? `const ${p} = mulS32(${l0}, ${s[0]}), ${p}h = out.h;` : `const ${p} = Math.imul(${l0}, ${s[0]}), ${p}h = mulHi(${l0}, ${s[0]});`);
          body.push(`${l0} = ${p}; ${h0} = 0; ${l2} = ${p}h; ${h2} = 0;`);
          ovf = sg ? `${p}h !== (${p} >> 31)` : `${p}h !== 0`; fz = `szp(32, ${p}, 0)`;
        } else {
          body.push(`const ${p} = ${sg ? 'mulS64' : 'mulU64'}(${l0}, ${h0}, ${s[0]}, ${s[1]}), ${p}1 = out.h, ${p}2 = out.w2, ${p}3 = out.w3;`);
          body.push(`${l0} = ${p}; ${h0} = ${p}1; ${l2} = ${p}2; ${h2} = ${p}3;`);
          ovf = sg ? `!(${p}2 === ${p}1 >> 31 && ${p}3 === ${p}1 >> 31)` : `(${p}2 | ${p}3) !== 0`; fz = `szp(64, ${p}, ${p}1)`;
        }
        if (flagsLive) body.push(`F = (F & ~${ARITH}) | ${fz} | (${ovf} ? ${CF | OF} : 0);`);
        break;
      }
      case K.DIV: case K.IDIV: {
        const a = op.mem ? eaC(op) : null;
        const s = getE(op, a, sz), [l0, h0] = reg(0), [l2, h2] = reg(2);
        body.push(`if (!divide(${sz}, ${op.k === K.IDIV}, ${l0}, ${h0}, ${l2}, ${h2}, ${s[0]}, ${s[1]})) cpu.fault(0, OPS[${base + idx}], 'divide error');`);
        if (sz === 8) body.push(setReg(0, 16, '(out.q & 0xff) | ((out.r & 0xff) << 8)', '0'));
        else if (sz === 16) body.push(setReg(0, 16, 'out.q', '0'), setReg(2, 16, 'out.r', '0'));
        else if (sz === 32) body.push(`${l0} = out.q; ${h0} = 0; ${l2} = out.r; ${h2} = 0;`);
        else body.push(`${l0} = out.q; ${h0} = out.qh; ${l2} = out.r; ${h2} = out.rh;`);
        break;
      }
      case K.IMUL_GE: case K.IMUL_GEI: {
        const a = op.mem ? eaC(op) : null;
        const s = getE(op, a, sz), r = T();
        const b = op.k === K.IMUL_GEI ? [String(op.imm | 0), String(op.immHi | 0)] : getReg(op.reg, sz).map((x) => { if (x === '0') return '0'; const t = T(); body.push(`const ${t} = ${x};`); return t; });
        if (sz === 16) {
          body.push(`const ${r}p = ((${s[0]} << 16) >> 16) * ((${b[0]} << 16) >> 16), ${r} = ${r}p & 0xffff;`);
          body.push(setReg(op.reg, 16, r, '0'));
          if (flagsLive) body.push(`F = (F & ~${ARITH}) | szp(16, ${r}, 0) | (((${r}p << 16) >> 16) !== ${r}p ? ${CF | OF} : 0);`);
        } else if (sz === 32) {
          body.push(`const ${r} = Math.imul(${s[0]}, ${b[0]});`);
          body.push(setReg(op.reg, 32, r, '0'));
          if (flagsLive) body.push(`F = (F & ~${ARITH}) | szp(32, ${r}, 0) | (${s[0]} * ${b[0]} !== ${r} ? ${CF | OF} : 0);`);
        } else if (!flagsLive) {
          // The low 64 bits of the product: lo*lo in full, the cross terms' low halves into the high half.
          body.push(`const ${r} = Math.imul(${s[0]}, ${b[0]}), ${r}h = (mulHi(${s[0]}, ${b[0]}) + Math.imul(${s[0]}, ${b[1]}) + Math.imul(${s[1]}, ${b[0]})) | 0;`);
          body.push(setReg(op.reg, 64, r, `${r}h`));
        } else {
          body.push(`const ${r} = mulS64(${s[0]}, ${s[1]}, ${b[0]}, ${b[1]}), ${r}h = out.h;`);
          body.push(setReg(op.reg, 64, r, `${r}h`));
          body.push(`F = (F & ~${ARITH}) | szp(64, ${r}, ${r}h) | (out.w2 === ${r}h >> 31 && out.w3 === ${r}h >> 31 ? 0 : ${CF | OF});`);
        }
        break;
      }
      case K.BT: {
        let a = op.mem ? ea(op) : null, bit;
        if (op.cnt >= 0) bit = String(op.cnt & (sz - 1));
        else {
          const [ol, oh] = getReg(op.reg, sz);
          bit = T();
          if (!op.mem) body.push(`const ${bit} = ${ol} & ${sz - 1};`);
          else {
            // A register bit offset on memory is a signed index into a bit string, not masked.
            const off = T(), un = T(), a2 = T();
            body.push(`const ${off} = ${sz === 64 ? `${oh} * ${TWO32} + (${ol} >>> 0)` : sz === 32 ? ol : `(${ol} << 16) >> 16`}, ${un} = Math.floor(${off} / ${sz}), ${bit} = ${off} - ${un} * ${sz}, ${a2} = ${a} + ${un} * ${sz >> 3};`);
            a = a2;
          }
        }
        const [l, h] = getE(op, a, sz), m = T();
        body.push(`const ${m} = 1 << (${bit} & 31);`);
        if (sz === 64) body.push(`F = (F & ~${CF}) | ((${bit} >= 32 ? ${h} : ${l}) & ${m} ? ${CF} : 0);`);
        else body.push(`F = (F & ~${CF}) | (${l} & ${m} ? ${CF} : 0);`);
        if (op.sub !== 0) {
          const f = (x) => (op.sub === 1 ? `${x} | ${m}` : op.sub === 2 ? `${x} & ~${m}` : `${x} ^ ${m}`);
          if (sz === 64) body.push(setE(op, a, sz, `(${bit} >= 32 ? ${l} : ${f(l)})`, `(${bit} >= 32 ? ${f(h)} : ${h})`, op.next));
          else body.push(setE(op, a, sz, f(l), '0', op.next));
        }
        break;
      }
      case K.BSF: case K.BSR: {
        const a = op.mem ? eaC(op) : null;
        const [l, h] = getE(op, a, sz), v = sz === 16 ? `(${l} & 0xffff)` : l, hh = sz === 64 ? h : '0', n = T();
        const e = op.k === K.BSF ? `${v} !== 0 ? bsf32(${v}) : 32 + bsf32(${hh})` : `${hh} !== 0 ? 32 + bsr32(${hh}) : bsr32(${v})`;
        body.push(`if (${v} === 0 && ${hh} === 0) F = (F & ~${ARITH}) | ${ZF}; else { const ${n} = ${e}; F = F & ~${ARITH}; ${setReg(op.reg, sz, n, '0')} }`);
        break;
      }
      case K.BSWAP: {
        const [l, h] = reg(op.rm);
        if (sz === 64) body.push(`{ const t = ${l}; ${l} = bswap32(${h}); ${h} = bswap32(t); }`);
        else if (sz === 32) body.push(`${l} = bswap32(${l}); ${h} = 0;`);
        else body.push(`${l} &= ~0xffff;`);
        break;
      }
      case K.CBW: {
        const [l0, h0] = reg(0);
        if (sz === 16) body.push(setReg(0, 16, `(${l0} << 24) >> 24`, '0'));
        else if (sz === 32) body.push(`${l0} = (${l0} << 16) >> 16; ${h0} = 0;`);
        else body.push(`${h0} = ${l0} >> 31;`);
        break;
      }
      case K.CWD: {
        const [l0, h0] = reg(0), [l2, h2] = reg(2);
        if (sz === 16) body.push(setReg(2, 16, `(${l0} << 16) >> 31`, '0'));
        else if (sz === 32) body.push(`${l2} = ${l0} >> 31; ${h2} = 0;`);
        else body.push(`${l2} = ${h0} >> 31; ${h2} = ${l2};`);
        break;
      }
      case K.SHLD: case K.SHRD: {
        const a = op.mem ? eaC(op) : null;
        const d = getE(op, a, sz), s = getReg(op.reg, sz), r = T(), m = sz === 64 ? 63 : 31;
        const cnt = op.cnt < 0 ? `(${reg(1)[0]} & ${m})` : String(op.cnt & m);
        body.push(`const ${r} = shiftd(${op.k === K.SHLD}, ${sz}, ${d[0]}, ${d[1]}, ${s[0]}, ${s[1]}, ${cnt}, F), ${r}h = out.h; F = out.f;`);
        body.push(setE(op, a, sz, r, `${r}h`, op.next));
        break;
      }
      case K.FLAG:
        body.push(['F ^= 1;', 'F &= ~1;', 'F |= 1;', `F &= ~${DF};`, `F |= ${DF};`][op.sub > 4 ? 4 : op.sub]);
        break;
      case K.LEAVE: {
        if (sz !== 64) { interp(op); break; }
        const [l5, h5] = reg(5), v = pop(64, 8, 5);
        body.push(`${l5} = ${v[0]}; ${h5} = ${v[1]};`);
        break;
      }
      case K.SSE: genSSE(op); break;
      case K.X87:
        if (op.sub === 0x3c && !op.mem && (op.rm & 7) === 0) { body.push(setReg(0, 16, 'cpu.fsw', '0')); break; }   // FNSTSW AX
        light(op, 'cpu.execX87', x87Flags(op));
        if (op.mem) body.push(`if (R.stale) { ${exit(String(op.next))} }`);
        break;
      case K.LAHF: { const [l0] = reg(0); body.push(`${l0} = (${l0} & ~0xff00) | (((F & 0xd5) | 2) << 8);`); break; }
      case K.SAHF: body.push(`F = (F & ~0xd5) | ((${reg(0)[0]} >> 8) & 0xd5);`); break;
      case K.PUSHF: push(64, 'F & 0xfcffff', '0', op.next); break;
      case K.POPF: {
        if (sys) { interp(op); break; }                        // IF and IOPL by the privilege level: system.js
        const v = pop(64);
        body.push(`F = (F & ~0x254dd5) | (${v[0]} & 0x254dd5) | 2;`);
        break;
      }
      case K.STR:
        calls.add(base + idx);
        body.push(`WB; strOp(cpu, OPS[${base + idx}]); RL; if (R.stale) { ${exit(String(op.next))} }`);
        break;
      case K.SETCC: {
        const a = op.mem ? eaC(op) : null;
        body.push(setE(op, a, 8, `(${cond(op.cc)} ? 1 : 0)`, '0', op.next));
        break;
      }
      case K.CMOVCC: {
        const a = op.mem ? eaC(op) : null;
        const [l, h] = getE(op, a, sz);
        body.push(`if (${cond(op.cc)}) { ${setReg(op.reg, sz, l, h)} }${sz === 32 ? ` else ${reg(op.reg)[1]} = 0;` : ''}`);
        break;
      }
      case K.NOP: break;
      case K.JCC: {
        if (region ? at.get(op.target) === k + 1 : op.target === next(k)) { body.push(`if (!(${cond(op.cc)})) { ${go(op.next)} }`, go(op.target, true)); break; }
        body.push(`if (${cond(op.cc)}) { ${go(op.target)} }`, go(op.next, true));
        break;
      }
      case K.JMP: {
        body.push(go(op.target, true));
        break;
      }
      case K.CALL: {
        push(64, String(op.next | 0), String(Math.floor(op.next / TWO32)), op.target);
        body.push(go(op.target, true));
        break;
      }
      case K.RET: {
        const v = pop(64, 8 + op.imm);
        const to = T(); body.push(`const ${to} = ${v[1]} * ${TWO32} + (${v[0]} >>> 0);`, goVar(to));
        break;
      }
      case K.JMP_E: case K.CALL_E: {
        const a = op.mem ? eaC(op) : null;
        const [l, h] = getE(op, a, 64);
        const t = T(); body.push(`const ${t} = ${h} * ${TWO32} + (${l} >>> 0);`);
        if (op.k === K.CALL_E) {
          push(64, String(op.next | 0), String(Math.floor(op.next / TWO32)), t);
        }
        body.push(goVar(t));
        break;
      }
      default: throw new Error('rec: translatable() and gen disagree on ' + op.k);
    }
    } finally { highs(op, from); }
  }
  // A block cut at MAXOPS (or before an undecodable op) falls through.
  if (!ENDS.has(last.k)) { idx = ops.length - 1; body.push(go(last.next, true)); }
  if (region) body.push('}');
  }

  const regs = [...used].sort((x, y) => x - y);
  const decl = regs.length ? `let ${regs.map((n) => `L${n} = rl[${n}], H${n} = rh[${n}]`).join(', ')};` : '';
  // Only what the code assigns is written back (an op run by a call wrote the registers itself).
  const set = new Set(Array.from(body.join('\n').matchAll(/\b([LH]\d+|F) [-+|&^]?= /g), (x) => x[1]));
  const wb = regs.map((n) => `${set.has(`L${n}`) ? `rl[${n}] = L${n}; ` : ''}${set.has(`H${n}`) ? `rh[${n}] = H${n}; ` : ''}`).join('') + (set.has('F') ? 'cpu.flags = F;' : '');
  const rl = regs.map((n) => `L${n} = rl[${n}]; H${n} = rh[${n}];`).join(' ') + ' F = cpu.flags;';
  const edges = region || looped;
  // A fault inside a call (the interpreter, strOp) leaves the registers and flags as the call left them (a REP op
  // advanced RCX/RDI before it): the locals were written back before it, and are stale (`calls`, in the catch below).
  const code = body.join('\n').replace(/\bWB;/g, wb).replace(/\bRL;/g, rl);
  return `const rl = cpu.rl, rh = cpu.rh, m = cpu.mem, X = cpu.x32, XU8 = cpu.xu8, XF32 = cpu.xf32, XF64 = cpu.xf64, TLB = m.tlb, TLBW = m.tlbW, I32 = m.i32, U8 = m.u8;
return function ${region ? 'region' : 'block'}(budget, until) {${many ? '\n  if (until !== -1) return PLAIN(budget, until);' : ''}
  ${decl}
  let F = cpu.flags, i = 0, c = 0, e = 0, q = 0, nx = 0${region ? ', b = 0' : ''};
  ${faults ? 'try {' : '{'}
    for (;;) {
      out: {
${edges ? `edge: {${region ? ' switch (b) {' : ''}
${code}
${region ? '} ' : ''}}
      c += e; e = 0; if (c < budget${many ? '' : ` && ${start} !== until`}) continue;` : code}
      }
      ${wb} R.n = c + e; return nx;
    }
  }${faults ? ` catch (x) {
    ${wb ? `${calls.size ? `if (!${JSON.stringify([...calls])}.includes(i)) ` : ''}{ ${wb} }` : ''}
    if (!x.rec64) { cpu.rip = OPS[i].addr; R.n = c + ${many ? `${JSON.stringify(list.flatMap((b) => b.ops.map((o, i) => i)))}[i]` : 'i'}; x.rec64 = true; }
    throw x;
  }` : ''}
};`;
}

/** The kinds that cannot fault on registers alone: `i`, the op a fault is at, is not kept for them. */
const NOFAULT = new Set([K.ALU_EG, K.ALU_GE, K.ALU_EI, K.TEST_EG, K.TEST_EI, K.MOV_EG, K.MOV_GE, K.MOV_EI, K.LEA, K.XCHG, K.MOVZX, K.MOVSX, K.MOVSXD,
  K.INCDEC, K.NOT, K.NEG, K.SHIFT, K.SETCC, K.CMOVCC, K.NOP, K.JCC, K.JMP, K.IMUL_GE, K.IMUL_GEI, K.MUL, K.IMUL1, K.BT, K.BSF, K.BSR, K.BSWAP, K.CBW, K.CWD,
  K.SHLD, K.SHRD, K.FLAG]);

/** The ops the generator translates; the rest go to the interpreter (cpu.exec). */
function translatable(op) {
  switch (op.k) {
    case K.ALU_EG: case K.ALU_GE: case K.ALU_EI: case K.TEST_EG: case K.TEST_EI:
    case K.MOV_EG: case K.MOV_GE: case K.MOV_EI: case K.MOV_MOFFS: case K.LEA: case K.XCHG:
    case K.MOVZX: case K.MOVSX: case K.MOVSXD: case K.PUSH_E: case K.PUSH_I: case K.POP_E:
    case K.INCDEC: case K.NOT: case K.NEG: case K.SHIFT: case K.SETCC: case K.CMOVCC: case K.NOP:
    case K.JCC: case K.JMP: case K.CALL: case K.JMP_E: case K.CALL_E:
      return true;
    case K.IMUL_GE: case K.IMUL_GEI: case K.MUL: case K.IMUL1: case K.DIV: case K.IDIV:
    case K.BT: case K.BSF: case K.BSR: case K.BSWAP: case K.CBW: case K.CWD: case K.SHLD: case K.SHRD:
    case K.FLAG: case K.STR:
      return true;
    case K.SSE: return sseKind(op) !== null;
    case K.X87: case K.LAHF: case K.SAHF: return true;
    case K.RET: case K.LEAVE: case K.PUSHF: case K.POPF: return op.sz === 64;
    default: return false;
  }
}

// The SSE ops the generator translates (by op.sub, the prefix << 8 | opcode id; MMX forms excluded),
// as the name of their generator; null for the rest, which go to the interpreter (execSSE).
const PINT = new Set([0xdc, 0xdd, 0xd5, 0xd8, 0xd9, 0xda, 0xde, 0xe0, 0xe3, 0xe4, 0xe5, 0xe8, 0xe9, 0xea, 0xec, 0xed, 0xee,
  0xf4, 0xf5, 0xf6, 0xf8, 0xf9, 0xfc, 0xfd, 0x64, 0x65, 0x74, 0x75]);
/** Does an x87 op read or write RFLAGS: FCMOVcc, F(U)COMI(P). */
function x87Flags(op) { const esc = op.sub >> 3, r = op.sub & 7; return !op.mem && (((esc === 2 || esc === 3) && r < 4) || ((esc === 3 || esc === 7) && (r === 5 || r === 6))); }
function sseKind(op) {
  if (op.mmx) return null;
  const id = op.sub, b = id & 0xff;
  switch (id) {
    case 0x010: case 0x110: case 0x028: case 0x128: case 0x16f: case 0x26f: return 'load';
    case 0x011: case 0x111: case 0x029: case 0x129: case 0x17f: case 0x27f: case 0x02b: case 0x12b: case 0x1e7: return 'store';
    case 0x210: return 'movss';
    case 0x310: return 'movsd';
    case 0x211: return 'movss_st';
    case 0x311: return 'movsd_st';
    case 0x012: case 0x112: return 'movlp';
    case 0x016: case 0x116: return 'movhp';
    case 0x013: case 0x113: return 'movlp_st';
    case 0x017: case 0x117: return 'movhp_st';
    case 0x16e: return 'movd_x';
    case 0x17e: return 'movd_r';
    case 0x27e: return 'movq';
    case 0x1d6: return 'movq_st';
    case 0x054: case 0x154: case 0x1db: return 'and';
    case 0x055: case 0x155: case 0x1df: return 'andn';
    case 0x056: case 0x156: case 0x1eb: return 'or';
    case 0x057: case 0x157: case 0x1ef: return 'xor';
    case 0x1fe: return 'addd';
    case 0x1fa: return 'subd';
    case 0x176: return 'cmpeqd';
    case 0x166: return 'cmpgtd';
    case 0x1d4: return 'addq';
    case 0x1fb: return 'subq';
    case 0x170: return 'pshufd';
    case 0x171: return op.ext === 2 || op.ext === 4 || op.ext === 6 ? 'shiftw' : null;
    case 0x172: return op.ext === 2 || op.ext === 4 || op.ext === 6 ? 'shiftd' : null;
    case 0x173: return op.ext === 2 || op.ext === 6 ? 'shiftq' : op.ext === 3 || op.ext === 7 ? 'light' : null;
    case 0x1d7: return 'pmovmskb';
    case 0x014: case 0x015: case 0x114: case 0x115: case 0x160: case 0x161: case 0x162: case 0x16c:
    case 0x168: case 0x169: case 0x16a: case 0x16d: return 'unpack';
    case 0x163: case 0x167: case 0x16b: return 'pack';
    case 0x0ae: return !op.mem ? 'nop' : null;                     // LFENCE, MFENCE, SFENCE
    case 0x258: case 0x259: case 0x25c: case 0x25e: case 0x358: case 0x359: case 0x35c: case 0x35e:
    case 0x058: case 0x059: case 0x05c: case 0x05e: case 0x158: case 0x159: case 0x15c: case 0x15e:
    case 0x051: case 0x151: case 0x251: case 0x351: return 'fop';
    case 0x05d: case 0x05f: case 0x15d: case 0x15f: case 0x25d: case 0x25f: case 0x35d: case 0x35f: return 'minmax';
    case 0x0c2: case 0x1c2: case 0x2c2: case 0x3c2: return 'fcmp';
    case 0x0c6: return 'shufps';
    case 0x1c6: return 'shufpd';
    case 0x050: case 0x150: return 'movmsk';
    case 0x05a: case 0x25a: return 'widen';
    case 0x15a: case 0x35a: return 'narrow';
    case 0x05b: case 0x2e6: return 'cvtdq';
    case 0x15b: case 0x25b: case 0x1e6: case 0x3e6: return 'cvt2dq';
    case 0x02e: case 0x02f: case 0x12e: case 0x12f: return 'comis';
    case 0x32a: return 'cvtsi';
    case 0x22a: return op.sz === 64 ? null : 'cvtsi';
    case 0x22c: case 0x22d: case 0x32c: case 0x32d: return 'cvt2si';
    case 0x270: case 0x370:
    case 0x1d1: case 0x1d2: case 0x1d3: case 0x1e1: case 0x1e2: case 0x1f1: case 0x1f2: case 0x1f3: return 'light';
  }
  return (id >> 8) === 1 && PINT.has(b) ? 'pint' : null;
}

// ---- flag fusion ----
// A CMP (or SUB, ADD, AND, TEST, OR, XOR, INC, DEC) whose flags are read only by the Jcc, SETcc or
// CMOVcc after it gives them their condition from its operands (`a < b`, not SF != OF), and computes
// no flags at all when nothing else reads them before they are written again. Between the setter
// and its last reader only register ops that cannot fault and touch no flag may stand, so no fault
// and no exit but the readers' own comes while its flags are live and not computed. After the last
// reader, the liveness pass decides as for any op (dead flags are not computed).

/** ALU sub (ModRM reg) -> fusion kind; ADC and SBB (2, 3) read CF and are not fused. */
const FUSE_KIND = { 0: 'add', 1: 'or', 4: 'and', 5: 'sub', 6: 'xor', 7: 'sub' };

/** The ops that may stand between a fused setter and its readers: register forms, no flags, no fault. */
function neutral(op) {
  if (op.mem) return false;
  switch (op.k) {
    case K.MOV_EG: case K.MOV_GE: case K.MOV_EI: case K.LEA: case K.MOVZX: case K.MOVSX: case K.MOVSXD:
    case K.NOT: case K.XCHG: case K.NOP: case K.BSWAP: case K.CBW: case K.CWD:
      return true;
    default: return false;
  }
}

/** Can a condition code be read from the operands of a setter of this kind and size? */
function fusable(kind, sz, cc) {
  const c = cc >> 1;                                          // O B Z BE S P L LE
  if (c === 5) return false;                                  // PF: the low byte's parity, from F
  if (kind === 'sub') return sz >= 32 || c !== 0;
  if (kind === 'and' || kind === 'or' || kind === 'xor') return true;
  if (kind === 'add') return c === 1 || c === 2 || c === 4;   // CF, ZF, SF
  return c === 2 || c === 4;                                  // INC/DEC: ZF, SF
}

/**
 * For each op, null or { readers, needF }: the flag setter at i, its readers (the Jcc, SETcc and
 * CMOVcc register forms that read its flags), and whether its flags must still be computed (some
 * are live after the last reader, among those it writes).
 */
function planFusion(ops, live) {
  const plan = new Array(ops.length).fill(null);
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    let kind = null;
    if ((op.k === K.ALU_EG || op.k === K.ALU_GE || op.k === K.ALU_EI) && op.sub in FUSE_KIND) kind = FUSE_KIND[op.sub];
    else if (op.k === K.TEST_EG || op.k === K.TEST_EI) kind = 'and';
    else if (op.k === K.SHIFT && op.sz >= 32 && op.sub >= 4 && op.cnt >= 0 && (op.cnt & (op.sz === 64 ? 63 : 31)) > 0) kind = 'shift';
    else if (op.k === K.INCDEC && op.sub <= 1) kind = op.sub === 0 ? 'inc' : 'dec';
    if (kind === null) continue;
    const readers = [];
    for (let j = i + 1; j < ops.length; j++) {
      const q = ops[j];
      if ((q.k === K.JCC || ((q.k === K.SETCC || q.k === K.CMOVCC) && !q.mem)) && fusable(kind, op.sz, q.cc)) { readers.push(j); if (q.k === K.JCC) break; continue; }
      if (!neutral(q)) break;                                 // the window ends; liveness decides the rest
    }
    if (readers.length === 0) continue;
    const lastR = readers[readers.length - 1];
    const writes = kind === 'inc' || kind === 'dec' ? ARITH & ~CF : ARITH;
    plan[i] = { readers, needF: (live[lastR] & writes) !== 0 };
  }
  return plan;
}

/** A condition code from a setter's operands: a = [al, ah], b = [bl, bh] (int32 halves; below 64, values of sz bits). */
function fusedCond(kind, sz, cc, al, ah, bl, bh) {
  const c = cc >> 1;
  let e;
  const sx = (v) => (sz === 8 ? `((${v} << 24) >> 24)` : sz === 16 ? `((${v} << 16) >> 16)` : v);
  if (kind === 'sub') {
    if (sz === 64) {
      const rh = `((${ah} - ${bh} - ((${al} >>> 0) < (${bl} >>> 0) ? 1 : 0)) | 0)`;
      e = [`((${ah} ^ ${bh}) & (${ah} ^ ${rh})) < 0`,
        `(${ah} >>> 0) < (${bh} >>> 0) || (${ah} === ${bh} && (${al} >>> 0) < (${bl} >>> 0))`,
        `${al} === ${bl} && ${ah} === ${bh}`,
        `(${ah} >>> 0) < (${bh} >>> 0) || (${ah} === ${bh} && (${al} >>> 0) <= (${bl} >>> 0))`,
        `${rh} < 0`, null,
        `${ah} < ${bh} || (${ah} === ${bh} && (${al} >>> 0) < (${bl} >>> 0))`,
        `${ah} < ${bh} || (${ah} === ${bh} && (${al} >>> 0) <= (${bl} >>> 0))`][c];
    } else if (sz === 32) {
      e = [`((${al} ^ ${bl}) & (${al} ^ ((${al} - ${bl}) | 0))) < 0`, `(${al} >>> 0) < (${bl} >>> 0)`, `${al} === ${bl}`,
        `(${al} >>> 0) <= (${bl} >>> 0)`, `((${al} - ${bl}) | 0) < 0`, null, `${al} < ${bl}`, `${al} <= ${bl}`][c];
    } else {
      e = [null, `${al} < ${bl}`, `${al} === ${bl}`, `${al} <= ${bl}`, `((${al} - ${bl}) & ${sz === 8 ? 0x80 : 0x8000}) !== 0`, null,
        `${sx(al)} < ${sx(bl)}`, `${sx(al)} <= ${sx(bl)}`][c];
    }
  } else if (kind === 'and' || kind === 'or' || kind === 'xor') {
    // The result r = a & b (TEST, AND), a | b or a ^ b: ZF, SF; CF = OF = 0, so L is S and LE is Z or S.
    const o = { and: '&', or: '|', xor: '^' }[kind];
    const z = sz === 64 ? `(${al} ${o} ${bl}) === 0 && (${ah} ${o} ${bh}) === 0` : `(${al} ${o} ${bl}) === 0`;
    const sgn = sz === 64 ? `(${ah} ${o} ${bh}) < 0` : sz === 32 ? `(${al} ${o} ${bl}) < 0` : `((${al} ${o} ${bl}) & ${sz === 8 ? 0x80 : 0x8000}) !== 0`;
    e = ['false', 'false', z, z, sgn, null, sgn, `(${z}) || (${sgn})`][c];
  } else if (kind === 'add') {
    if (sz === 64) {
      const lo = `((${al} >>> 0) + (${bl} >>> 0))`, hi = `(${ah} >>> 0) + (${bh} >>> 0) + (${lo} >= ${TWO32} ? 1 : 0)`;
      e = [null, `${hi} >= ${TWO32}`, `(${lo} % ${TWO32}) === 0 && ((${hi}) | 0) === 0`, null, `((${hi}) | 0) < 0`][c];
    } else if (sz === 32) e = [null, `(${al} >>> 0) + (${bl} >>> 0) >= ${TWO32}`, `((${al} + ${bl}) | 0) === 0`, null, `((${al} + ${bl}) | 0) < 0`][c];
    else { const m = sz === 8 ? 0xff : 0xffff; e = [null, `${al} + ${bl} > ${m}`, `((${al} + ${bl}) & ${m}) === 0`, null, `((${al} + ${bl}) & ${(m + 1) >> 1}) !== 0`][c]; }
  } else {                                                    // inc, dec: ZF, SF of a +- 1
    const o = kind === 'inc' ? '+' : '-';
    if (sz === 64) {
      const rh = kind === 'inc' ? `(${al} === -1 ? (${ah} + 1) | 0 : ${ah})` : `(${al} === 0 ? (${ah} - 1) | 0 : ${ah})`;
      e = [null, null, kind === 'inc' ? `${al} === -1 && ${ah} === -1` : `${al} === 1 && ${ah} === 0`, null, `${rh} < 0`][c];
    } else if (sz === 32) e = [null, null, `((${al} ${o} 1) | 0) === 0`, null, `((${al} ${o} 1) | 0) < 0`][c];
    else { const m = sz === 8 ? 0xff : 0xffff; e = [null, null, `((${al} ${o} 1) & ${m}) === 0`, null, `((${al} ${o} 1) & ${(m + 1) >> 1}) !== 0`][c]; }
  }
  if (e == null) throw new Error(`rec: no fused condition for ${kind} ${sz} cc ${cc}`);
  return cc & 1 ? `!(${e})` : `(${e})`;
}
