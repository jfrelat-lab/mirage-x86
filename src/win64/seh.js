// seh.js — x64 structured exception handling for MIRAGE-WIN64 (docs/notes/win64.md, stage 4), all of it here in
// JavaScript, as ntdll does it on x64 Windows: no frame list on the stack (i386's fs:[0], src/win32/api.js's seh),
// but tables the compiler leaves in each image.
//
//  - .pdata (the exception directory): RUNTIME_FUNCTION { Begin, End, UnwindInfo } RVAs, sorted, one per function
//    that is not a leaf. A leaf (no table entry) has its return address at [RSP].
//  - UNWIND_INFO (.xdata): version and flags (EHANDLER 1, UHANDLER 2, CHAININFO 4), the prolog's size, the codes'
//    count, the frame register and its offset (x16), then the codes -- each what one instruction of the prolog did,
//    last first -- then the language handler's RVA and its data (or the chained RUNTIME_FUNCTION).
//  - Unwinding a frame undoes its prolog's codes on a CONTEXT (only those the PC has passed, in a prolog), then pops
//    the return address; in an epilog the rest of the epilog is run instead (it undoes the same).
//  - Dispatching an exception: the vectored handlers first, then frame after frame, each frame's language handler
//    (EHANDLER) called with the record, its establisher frame, the context and a DISPATCHER_CONTEXT; one that
//    takes the exception calls RtlUnwindEx, which calls the handlers of the frames between again (UHANDLER,
//    EXCEPTION_UNWINDING), the target's last (EXCEPTION_TARGET_UNWIND), and resumes at the target's
//    instruction with its frame's registers. With no handler, the unhandled-exception filter, then the end.
//  - __C_specific_handler: the language handler of MSVC's and clang's __try (its SCOPE_TABLE as the handler data).
//
// The handlers, filters and finally blocks are the program's: called through api.js's `send`, each answer
// continuing the walk. A fault (a page fault, #DE, #UD, #GP) comes in through KiUserExceptionDispatcher, entered by
// src/win64/index.js as Windows enters it: RSP at the CONTEXT, the EXCEPTION_RECORD after it.

const TWO32 = 4294967296;
/** CONTEXT (x64): its fields' offsets, 4D0h bytes. */
export const CTX = { flags: 0x30, mxcsr: 0x34, cs: 0x38, ds: 0x3a, es: 0x3c, fs: 0x3e, gs: 0x40, ss: 0x42, eflags: 0x44, reg: 0x78, rip: 0xf8, flt: 0x100, xmm: 0x1a0, size: 0x4d0 };
/** EXCEPTION_RECORD (x64): code, flags, inner record, address, the parameters' count at 18h, 15 of them from 20h. */
export const REC = 0x98;
/** Where KiUserExceptionDispatcher finds the record: after the CONTEXT (and its machine frame's room). */
export const KI_REC = 0x4f0;
const UNWINDING = 2, EXIT_UNWIND = 4, TARGET_UNWIND = 0x20;
const UNW_EHANDLER = 1, UNW_UHANDLER = 2, UNW_CHAININFO = 4;

/** The CPU's registers into the CONTEXT at `ctx`, its RIP `rip` and RSP `rsp` (the caller's, a fault's). */
export function captureCpu(x, c, ctx, rip, rsp) {
  x.write(ctx, new Uint8Array(CTX.size));
  x.w32(ctx + CTX.flags, 0x10001f);                                  // CONTEXT_AMD64 | CONTROL | INTEGER | SEGMENTS | FLOATING_POINT | DEBUG
  x.w32(ctx + CTX.mxcsr, c.mxcsr >>> 0);
  [[CTX.cs, 0x33], [CTX.ds, 0x2b], [CTX.es, 0x2b], [CTX.fs, 0x53], [CTX.gs, 0x2b], [CTX.ss, 0x2b]].forEach(([o, v]) => x.w16(ctx + o, v));
  x.w32(ctx + CTX.eflags, (c.flags | 2) >>> 0);
  for (let r = 0; r < 16; r++) { x.w32(ctx + CTX.reg + 8 * r, c.rl[r]); x.w32(ctx + CTX.reg + 8 * r + 4, c.rh[r]); }
  put64(x, ctx + CTX.reg + 8 * 4, rsp); put64(x, ctx + CTX.rip, rip);
  x.w16(ctx + CTX.flt, c.fcw ?? 0x27f); x.w32(ctx + CTX.flt + 0x18, c.mxcsr >>> 0); x.w32(ctx + CTX.flt + 0x1c, 0xffff);   // FltSave: FCW, MXCSR, its mask
  for (let i = 0; i < 64; i++) x.w32(ctx + CTX.xmm + 4 * i, c.x32[i]);
}

/** The CONTEXT at `ctx` into the CPU: every integer register, RIP, the flags, MXCSR, the XMM registers. */
export function restoreCpu(x, c, ctx) {
  for (let r = 0; r < 16; r++) { c.rl[r] = x.r32(ctx + CTX.reg + 8 * r) | 0; c.rh[r] = x.r32(ctx + CTX.reg + 8 * r + 4) | 0; }
  c.rip = get64(x, ctx + CTX.rip);
  c.flags = (c.flags & ~0xdd5) | (x.r32(ctx + CTX.eflags) & 0xdd5) | 2;
  c.mxcsr = x.r32(ctx + CTX.mxcsr);
  for (let i = 0; i < 64; i++) c.x32[i] = x.r32(ctx + CTX.xmm + 4 * i) | 0;
}

const get64 = (x, a) => x.r32(a) + x.r32(a + 4) * TWO32;
function put64(x, a, v) { x.w32(a, v % TWO32 >>> 0); x.w32(a + 4, Math.floor(v / TWO32) >>> 0); }
const copy = (x, to, from, n) => x.write(to, x.bytes(from, n));
const reg = (x, ctx, r) => get64(x, ctx + CTX.reg + 8 * r);
const setReg = (x, ctx, r, v) => put64(x, ctx + CTX.reg + 8 * r, v);
const loadReg = (x, ctx, r, from) => copy(x, ctx + CTX.reg + 8 * r, from, 8);   // a register restored from the stack, all 64 bits

/**
 * The SEH of MIRAGE-WIN64: { kernel32, ntdll, msvcrt } functions (x64 only) and `raise` (RaiseException's, the
 * x64 way). `send` calls into the program (api.js); `sendsOf(x)` is the thread's stack of such calls, `back(x)`
 * the address calls return to (user32's mirageReturn stub): a walk that meets it goes on from the API that made
 * the call.
 */
export function seh64Apis({ st, send, sendsOf, back }) {
  const tables = new Map();                                          // a module's base -> { start, count } of its .pdata
  const dynamic = [];                                                // RtlAddFunctionTable's: { table, count, base }
  const vectored = [];                                               // AddVectoredExceptionHandler's, first called first
  let unhandledFilter = 0, depth = 0;

  // ---- the tables ----------------------------------------------------------------------------------------------
  const pdataOf = (x, m) => {
    if (tables.has(m.base)) return tables.get(m.base);
    let t = null;
    try {
      if (x.r16(m.base) === 0x5a4d) {
        const nt = m.base + x.r32(m.base + 0x3c);
        if (x.r32(nt) === 0x4550 && x.r16(nt + 24) === 0x20b && x.r32(nt + 24 + 108) > 3) {   // PE32+, a directory 3
          const rva = x.r32(nt + 24 + 112 + 24), size = x.r32(nt + 24 + 112 + 28);
          if (rva && size >= 12) t = { start: m.base + rva, count: Math.floor(size / 12) };
        }
      }
    } catch { t = null; }
    tables.set(m.base, t);
    return t;
  };
  /** The RUNTIME_FUNCTION holding `pc` (its address) and the image's base, or null: a leaf, or no image. */
  const lookup = (x, pc) => {
    const m = x.win.moduleHolding(pc);
    const search = (start, count, base) => {
      const rva = pc - base;
      let lo = 0, hi = count - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1, e = start + 12 * mid;
        if (rva < x.r32(e)) hi = mid - 1; else if (rva >= x.r32(e + 4)) lo = mid + 1; else return e;
      }
      return 0;
    };
    if (m) { const t = pdataOf(x, m); const e = t ? search(t.start, t.count, m.base) : 0; if (e) return { fe: e, base: m.base }; }
    for (const d of dynamic) { const e = search(d.table, d.count, d.base); if (e) return { fe: e, base: d.base }; }
    return m ? { fe: 0, base: m.base } : null;
  };

  // ---- unwinding one frame --------------------------------------------------------------------------------------
  const isReg = (b) => (b & 0xf8) === 0x58;
  /**
   * Is `pc` in an epilog of the function (`fe`)? Then run the rest of it on `ctx` and say so. An epilog: perhaps
   * `add rsp, n` or `lea rsp, [frame + n]`, then pops, then `ret` or a jump out of the function.
   */
  const epilog = (x, pc, base, fe, ctx) => {
    let p = pc, rsp = reg(x, ctx, 4), b = x.bytes(p, 16);
    let i = 0;
    const ops = [];
    if (b[0] === 0x48 && b[1] === 0x83 && b[2] === 0xc4) { ops.push(['add', b[3]]); i = 4; }
    else if (b[0] === 0x48 && b[1] === 0x81 && b[2] === 0xc4) { ops.push(['add', b[3] | b[4] << 8 | b[5] << 16 | b[6] << 24]); i = 7; }
    else if ((b[0] & 0xfe) === 0x48 && b[1] === 0x8d && (b[2] & 0xf8) === 0x60 && (b[2] & 7) !== 4) { ops.push(['lea', (b[0] & 1) << 3 | (b[2] & 7), (b[3] << 24) >> 24]); i = 4; }
    else if ((b[0] & 0xfe) === 0x48 && b[1] === 0x8d && (b[2] & 0xf8) === 0xa0 && (b[2] & 7) !== 4) { ops.push(['lea', (b[0] & 1) << 3 | (b[2] & 7), b[3] | b[4] << 8 | b[5] << 16 | b[6] << 24]); i = 7; }
    for (;;) {
      if (i >= b.length - 2) { b = x.bytes(p + i, 16); p += i; i = 0; }
      if (isReg(b[i])) { ops.push(['pop', b[i] & 7]); i += 1; continue; }
      if (b[i] === 0x41 && isReg(b[i + 1])) { ops.push(['pop', 8 + (b[i + 1] & 7)]); i += 2; continue; }
      break;
    }
    const at = b[i];
    const end = (rva) => { const r = rva - base; return r < x.r32(fe) || r >= x.r32(fe + 4); };   // a jump out: a tail call
    let ok = at === 0xc3 || at === 0xc2 || (at === 0xf3 && b[i + 1] === 0xc3);
    if (!ok && at === 0xe9) ok = end(p + i + 5 + (b[i + 1] | b[i + 2] << 8 | b[i + 3] << 16 | b[i + 4] << 24));
    if (!ok && at === 0xeb) ok = end(p + i + 2 + ((b[i + 1] << 24) >> 24));
    if (!ok && ((at === 0xff && b[i + 1] === 0x25) || (at === 0x48 && b[i + 1] === 0xff && b[i + 2] === 0x25))) ok = true;   // jmp [rip+n]
    if (!ok) return false;
    for (const [op, a, n] of ops) {
      if (op === 'add') rsp += a;
      else if (op === 'lea') rsp = reg(x, ctx, a) + n;
      else { loadReg(x, ctx, a, rsp); rsp += 8; }
    }
    copy(x, ctx + CTX.rip, rsp, 8); setReg(x, ctx, 4, rsp + 8);
    return true;
  };
  const SLOTS = [1, 2, 1, 1, 2, 3, 2, 3, 2, 3, 1];                    // each code's slots (UWOP_ALLOC_LARGE: 2 or 3)
  /**
   * RtlVirtualUnwind: the frame of `pc` (its RUNTIME_FUNCTION `fe` in the image at `base`) undone on the CONTEXT
   * `ctx`, which then holds its caller's registers. { handler (0: none of `type`), data, frame (the establisher
   * frame: RSP after the prolog, or the frame register's base) }.
   */
  const virtualUnwind = (x, type, base, pc, fe, ctx) => {
    let info, frame = reg(x, ctx, 4), inProlog = -1, mach = false;
    for (let chained = 0; ; chained++) {
      info = base + x.r32(fe + 8);
      const ver = x.r8(info) & 7, flags = x.r8(info) >> 3, prolog = x.r8(info + 1), count = x.r8(info + 2), fr = x.r8(info + 3);
      if (ver !== 1 && ver !== 2) throw new Error(`mirage-win64: unwind information version ${ver} at ${info.toString(16)}`);
      if (fr & 15) frame = reg(x, ctx, fr & 15) - 16 * (fr >> 4);
      const begin = base + x.r32(fe);
      if (pc >= begin && pc < begin + prolog) inProlog = pc - begin;
      else {
        inProlog = -1;
        if (!chained && count && epilog(x, pc, base, fe, ctx)) return { handler: 0, data: 0, frame };
      }
      for (let i = 0; i < count;) {
        const at = info + 4 + 2 * i, off = x.r8(at), code = x.r8(at + 1) & 15, op = x.r8(at + 1) >> 4;
        const u16 = () => x.r16(at + 2), u32 = () => x.r32(at + 2);
        const size = code === 1 ? (op ? 3 : 2) : SLOTS[code] || 1;
        if (inProlog < 0 || inProlog >= off || code === 6) {
          switch (code) {
            case 0: loadReg(x, ctx, op, reg(x, ctx, 4)); setReg(x, ctx, 4, reg(x, ctx, 4) + 8); break;          // PUSH_NONVOL
            case 1: setReg(x, ctx, 4, reg(x, ctx, 4) + (op ? u32() : 8 * u16())); break;                     // ALLOC_LARGE
            case 2: setReg(x, ctx, 4, reg(x, ctx, 4) + 8 * op + 8); break;                                    // ALLOC_SMALL
            case 3: setReg(x, ctx, 4, frame); break;                                                          // SET_FPREG
            case 4: loadReg(x, ctx, op, frame + 8 * u16()); break;                                            // SAVE_NONVOL
            case 5: loadReg(x, ctx, op, frame + u32()); break;                                                // SAVE_NONVOL_FAR
            case 6: break;                                                                                    // EPILOG (version 2)
            case 8: copy(x, ctx + CTX.xmm + 16 * op, frame + 16 * u16(), 16); break;                          // SAVE_XMM128
            case 9: copy(x, ctx + CTX.xmm + 16 * op, frame + u32(), 16); break;                               // SAVE_XMM128_FAR
            case 10: mach = op; break;                                                                        // PUSH_MACHFRAME (1: an error code)
            default: throw new Error(`mirage-win64: unwind code ${code} at ${at.toString(16)}`);
          }
        }
        i += size;
      }
      if (!(flags & UNW_CHAININFO)) {
        if (mach !== false) {                                         // an interrupt's frame: RIP, CS, EFLAGS, RSP, SS
          const sp = reg(x, ctx, 4) + (mach ? 8 : 0);
          copy(x, ctx + CTX.rip, sp, 8); x.w32(ctx + CTX.eflags, x.r32(sp + 16)); copy(x, ctx + CTX.reg + 32, sp + 24, 8);
        } else { const sp = reg(x, ctx, 4); copy(x, ctx + CTX.rip, sp, 8); setReg(x, ctx, 4, sp + 8); }
        const tail = info + 4 + 2 * ((count + 1) & ~1);
        if (!(flags & type) || inProlog >= 0) return { handler: 0, data: 0, frame };
        return { handler: base + x.r32(tail), data: tail + 4, frame };
      }
      fe = info + 4 + 2 * ((x.r8(info + 2) + 1) & ~1);               // the chained RUNTIME_FUNCTION
    }
  };
  /** Is `sp` on the running thread's stack (its TEB's StackLimit to StackBase)? */
  const onStack = (x, sp) => {
    const teb = x.cpu64.gsBase, top = teb ? get64(x, teb + 8) : 0, low = teb ? get64(x, teb + 0x10) : 0;
    return top ? sp >= low && sp < top : !!x.win.stackHolding(sp);
  };
  /** One frame up from `ctx`, whatever it is: { handler, data, frame, base, fe } or null at the walk's end. */
  const up = (x, type, ctx) => {
    const pc = get64(x, ctx + CTX.rip), sp = reg(x, ctx, 4);
    if (!pc || !onStack(x, sp)) return null;
    if (back && pc === back(x)) {                                    // a call the HLE made into the program: on from that API
      const s = sendsOf(x).filter((f) => f.esp0 >= sp).sort((a, b) => a.esp0 - b.esp0)[0];
      if (!s) return null;
      if (s.from) copy(x, ctx, s.from, CTX.size);                    // a call made by the dispatcher or the unwinder
      else { copy(x, ctx + CTX.rip, s.esp0, 8); setReg(x, ctx, 4, s.esp0 + 8); }
      return { handler: 0, data: 0, frame: sp, base: 0, fe: 0 };
    }
    const l = lookup(x, pc);
    if (!l || !l.fe) {                                                 // a leaf: its return address at RSP
      if (!l && !x.win.moduleHolding(pc)) return null;
      copy(x, ctx + CTX.rip, sp, 8); setReg(x, ctx, 4, sp + 8);
      return { handler: 0, data: 0, frame: sp, base: l ? l.base : 0, fe: 0 };
    }
    return { ...virtualUnwind(x, type, l.base, pc, l.fe, ctx), base: l.base, fe: l.fe };
  };

  // ---- calls into the program, and back to a context ----------------------------------------------------------
  /**
   * `fn(args)` in the program, then `k(result)`: the answer as a signed 32-bit value. `from`: the CONTEXT a walk
   * from inside `fn` goes on at past this call (up(): the dispatcher's and the unwinder's own frames are not the
   * program's, and their stack holds no return address -- an exception raised inside a handler, as libgcc's
   * collided unwind raises one, is walked on from the exception being dispatched, or from RtlUnwindEx's caller).
   */
  const call = (x, fn, args, k, from) => {
    const r = send(x, [{ fn, args }], (v) => { depth++; try { return k(v | 0); } finally { depth--; } }, 0);
    const s = sendsOf(x);
    if (from && s.length) s[s.length - 1].from = from;
    return r;
  };
  /** Room on the stack below RSP (16-aligned), for records and contexts the walk keeps while it calls. */
  const below = (x, n) => { const sp = Math.floor((x.abi.sp() - n - 0x40) / 16) * 16; x.abi.setSp(sp); return sp + 0x20; };
  /** On at the CONTEXT: the calls made into the program since it was saved are abandoned. */
  const resume = (x, ctx) => {
    const sp = reg(x, ctx, 4), s = sendsOf(x);
    while (s.length && s[s.length - 1].esp0 < sp) s.pop();
    for (let i = active.length; i--;) if (active[i].sp <= sp) active.splice(i, 1);   // the dispatches it ends
    restoreCpu(x, x.cpu64, ctx);
    if (depth) st.resumed = true;                                     // mirageReturn: its own return not made
    return undefined;                                                 // RAX as the context has it
  };
  const record = (x, at, code, flags, addr, params) => {
    x.write(at, new Uint8Array(REC));
    x.w32(at, code >>> 0); x.w32(at + 4, flags >>> 0); put64(x, at + 0x10, addr);
    x.w32(at + 0x18, params.length); params.forEach((v, i) => put64(x, at + 0x20 + 8 * i, v));
  };
  const end = (x, rec) => {
    const code = x.r32(rec) >>> 0, at = get64(x, rec + 0x10);
    x.win.say(`unhandled exception ${code.toString(16)} at ${at.toString(16)}`);
    x.lx.exitProcess(code);
    return undefined;
  };

  // ---- dispatching --------------------------------------------------------------------------------------------
  const active = [];                                                  // the dispatches in progress: { rec, ctx, sp }
  /** The exception `rec` raised at the CONTEXT `ctx`: to the vectored handlers, then the frames' handlers. */
  const dispatch = (x, rec, ctx) => {
    const area = below(x, 2 * CTX.size + 0x50 + 0x10), a = area, b = a + CTX.size, dc = b + CTX.size, ptrs = dc + 0x50;
    put64(x, ptrs, rec); put64(x, ptrs + 8, ctx);
    // A dispatch this exception is not raised inside (its handlers run below its frame) was left by a longjmp.
    for (let i = active.length; i--;) if (active[i].sp < reg(x, ctx, 4)) active.splice(i, 1);
    active.push({ rec, ctx, sp: reg(x, ctx, 4) });
    const continueAt = () => {
      if (x.r32(rec + 4) & 1) { x.win.say('a non-continuable exception continued'); return end(x, rec); }
      return resume(x, ctx);
    };
    const unhandled = () => {
      if (!unhandledFilter) return end(x, rec);
      return call(x, unhandledFilter, [ptrs], (r) => (r === -1 ? continueAt() : end(x, rec)), ctx);
    };
    const frames = () => {
      const pc = get64(x, a + CTX.rip);
      copy(x, b, a, CTX.size);
      const f = up(x, UNW_EHANDLER, b);
      if (!f) return unhandled();
      const next = () => { copy(x, a, b, CTX.size); return frames(); };
      if (!f.handler) return next();
      x.write(dc, new Uint8Array(0x50));
      put64(x, dc, pc); put64(x, dc + 8, f.base); put64(x, dc + 0x10, f.fe); put64(x, dc + 0x18, f.frame);
      put64(x, dc + 0x28, a); put64(x, dc + 0x30, f.handler); put64(x, dc + 0x38, f.data);
      return call(x, f.handler, [rec, f.frame, ctx, dc], (r) => (r === 0 ? continueAt() : next()), ctx);   // ExceptionContinueExecution: 0
    };
    const veh = (i) => {
      if (i >= vectored.length) { copy(x, a, ctx, CTX.size); return frames(); }
      return call(x, vectored[i].fn, [ptrs], (r) => (r === -1 ? continueAt() : veh(i + 1)), ctx);   // EXCEPTION_CONTINUE_EXECUTION
    };
    return veh(0);
  };
  /** RaiseException(code, flags, n, args) from the program: its caller's context, the record, the dispatch. */
  const raise = (x, code, flags, n, args) => {
    const params = []; for (let i = 0; i < Math.min(n >>> 0, 15); i++) params.push(get64(x, args + 8 * i));
    return raiseWith(x, code, flags, params);
  };
  const raiseWith = (x, code, flags, params) => {
    const sp = x.abi.sp(), ret = get64(x, sp);
    const at = below(x, CTX.size + REC), ctx = at, rec = at + CTX.size;
    captureCpu(x, x.cpu64, ctx, ret, sp + 8);
    record(x, rec, code, flags & 1, ret, params);
    return dispatch(x, rec, ctx);
  };
  /**
   * RtlUnwindEx(target frame, target IP, record, RAX at the target, context, history): from the exception's
   * frame when a dispatch called it (a handler that took the exception), else from its caller's -- each frame's
   * termination handler called, up to the target frame, whose registers are then the CPU's at the target IP.
   */
  const unwindEx = (x, target, ip, rec, value, ctxArg) => {
    const sp = x.abi.sp(), ret = get64(x, sp);
    const area = below(x, 3 * CTX.size + 0x50 + REC), a = area, b = a + CTX.size, caller = b + CTX.size, dc = caller + CTX.size;
    captureCpu(x, x.cpu64, caller, ret, sp + 8);                     // its caller's: where a walk from a handler it calls goes on
    const d = active.length ? active[active.length - 1] : null;
    if (d && sp < d.sp) copy(x, a, d.ctx, CTX.size);                  // inside the dispatch: from the exception's frame
    else captureCpu(x, x.cpu64, a, ret, sp + 8);
    if (!rec) { rec = dc + 0x50; record(x, rec, 0xc0000027, 0, ret, []); }   // STATUS_UNWIND
    x.w32(rec + 4, (x.r32(rec + 4) | UNWINDING | (target ? 0 : EXIT_UNWIND)) >>> 0);
    const finish = () => {
      setReg(x, a, 0, value); put64(x, a + CTX.rip, ip);
      if (ctxArg) copy(x, ctxArg, a, CTX.size);
      return resume(x, a);
    };
    const frames = () => {
      const pc = get64(x, a + CTX.rip);
      copy(x, b, a, CTX.size);
      const f = up(x, UNW_UHANDLER, b);
      if (!f) { if (!target) return end(x, rec); x.win.say(`RtlUnwindEx: frame ${target.toString(16)} not found`); return end(x, rec); }
      if (target && f.frame > target) { x.win.say(`RtlUnwindEx: past frame ${target.toString(16)}`); return end(x, rec); }
      const last = f.frame === target;
      const next = () => { if (last) return finish(); copy(x, a, b, CTX.size); return frames(); };
      if (!f.handler) return next();
      if (last) x.w32(rec + 4, x.r32(rec + 4) | TARGET_UNWIND);
      x.write(dc, new Uint8Array(0x50));
      put64(x, dc, pc); put64(x, dc + 8, f.base); put64(x, dc + 0x10, f.fe); put64(x, dc + 0x18, f.frame); put64(x, dc + 0x20, ip);
      put64(x, dc + 0x28, a); put64(x, dc + 0x30, f.handler); put64(x, dc + 0x38, f.data);
      return call(x, f.handler, [rec, f.frame, a, dc], () => { x.w32(rec + 4, x.r32(rec + 4) & ~TARGET_UNWIND); return next(); }, caller);
    };
    return frames();
  };
  /**
   * __C_specific_handler(record, frame, context, dispatcher context): __try's scopes, SCOPE_TABLE { Count; then
   * Begin, End, Handler, JumpTarget RVAs }. Dispatching: a scope holding the PC with a JumpTarget is an __except --
   * its filter (Handler; 1 is EXCEPTION_EXECUTE_HANDLER itself) called with (EXCEPTION_POINTERS, frame), and taken
   * (> 0) by unwinding to its JumpTarget, RAX the exception's code; continued (< 0) at once; else searched on.
   * Unwinding: a scope holding the PC without a JumpTarget is a __finally, called with (TRUE, frame); the walk
   * stops at the target's own scope.
   */
  const cSpecific = (x, rec, frame, ctx, dc) => {
    const base = get64(x, dc + 8), pc = get64(x, dc) - base, table = get64(x, dc + 0x38), count = x.r32(table);
    const flags = x.r32(rec + 4), scope = (i) => table + 4 + 16 * i;
    const holds = (i) => pc >= x.r32(scope(i)) && pc < x.r32(scope(i) + 4);
    if (!(flags & (UNWINDING | EXIT_UNWIND))) {
      let ptrs = 0;                                                     // EXCEPTION_POINTERS, made when a filter is called
      const step = (i) => {
        for (; i < count; i++) if (holds(i) && x.r32(scope(i) + 12)) break;
        if (i >= count) return 1;                                     // ExceptionContinueSearch
        const filter = x.r32(scope(i) + 8), jump = base + x.r32(scope(i) + 12);
        const decide = (r) => {
          if (r < 0) return 0;                                        // EXCEPTION_CONTINUE_EXECUTION: ExceptionContinueExecution
          if (r > 0) return unwindEx(x, frame, jump, rec, x.r32(rec), get64(x, dc + 0x28));
          return step(i + 1);
        };
        if (filter === 1) return decide(1);
        // In the 80h bytes a call into the program leaves below RSP (abi.enter): RSP itself stays where the API's
        // return address is, as this handler may return to the dispatcher (ExceptionContinueSearch).
        if (!ptrs) { ptrs = Math.floor((x.abi.sp() - 0x30) / 16) * 16; put64(x, ptrs, rec); put64(x, ptrs + 8, ctx); }
        return call(x, base + filter, [ptrs, frame], decide);
      };
      return step(x.r32(dc + 0x48));
    }
    const target = get64(x, dc + 0x20) - base;
    const step = (i) => {
      for (; i < count; i++) {
        if (!holds(i)) continue;
        if ((flags & TARGET_UNWIND) && x.r32(scope(i) + 12) === target) return 1;   // the __except unwound to
        if (!x.r32(scope(i) + 12)) break;
      }
      if (i >= count) return 1;
      x.w32(dc + 0x48, i + 1);                                         // ScopeIndex: this one done, should it unwind again
      return call(x, base + x.r32(scope(i) + 8), [1, frame], () => step(i + 1));
    };
    return step(x.r32(dc + 0x48));
  };

  // ---- the functions -------------------------------------------------------------------------------------------
  const ntdll = {
    // RtlCaptureContext(CONTEXT *): its caller's registers, RIP its return address, RSP above it.
    RtlCaptureContext: ['p', (x, ctx) => { const sp = x.abi.sp(); captureCpu(x, x.cpu64, ctx, get64(x, sp), sp + 8); return undefined; }],
    RtlRestoreContext: ['pp', (x, ctx) => resume(x, ctx)],
    // RtlLookupFunctionEntry(pc, ImageBase *, history): the RUNTIME_FUNCTION, its image's base written; NULL for a leaf.
    RtlLookupFunctionEntry: ['Lpp', (x, pc, pbase) => { const l = lookup(x, pc); if (pbase) put64(x, pbase, l ? l.base : 0); return l ? l.fe : 0; }],
    RtlVirtualUnwind: ['uLLppppp', (x, type, base, pc, fe, ctx, pdata, pframe) => {
      const r = virtualUnwind(x, type, base, pc, fe, ctx);
      if (pdata) put64(x, pdata, r.data); if (pframe) put64(x, pframe, r.frame);
      return r.handler;
    }],
    RtlUnwindEx: ['pppLpp', (x, target, ip, rec, value, ctx) => unwindEx(x, target, ip, rec, value, ctx)],
    RtlUnwind: ['pppL', (x, target, ip, rec, value) => unwindEx(x, target, ip, rec, value, 0)],
    RtlPcToFileHeader: ['pp', (x, pc, pbase) => { const m = x.win.moduleHolding(pc); put64(x, pbase, m ? m.base : 0); return m ? m.base : 0; }],
    // Tables of code made at run time (a JIT's): searched after the images'.
    RtlAddFunctionTable: ['puL', (x, t, n, base) => { dynamic.push({ table: t, count: n, base }); return 1; }],
    RtlDeleteFunctionTable: ['p', (x, t) => { const i = dynamic.findIndex((d) => d.table === t); if (i >= 0) dynamic.splice(i, 1); return i >= 0 ? 1 : 0; }],
    RtlRaiseException: ['p', (x, rec) => {
      const params = []; for (let i = 0; i < Math.min(x.r32(rec + 0x18), 15); i++) params.push(get64(x, rec + 0x20 + 8 * i));
      return raiseWith(x, x.r32(rec), x.r32(rec + 4), params);
    }],
    // A fault, entered by src/win64/index.js: RSP at the CONTEXT, the record after it.
    KiUserExceptionDispatcher: ['', (x) => { const ctx = x.abi.sp(); return dispatch(x, ctx + KI_REC, ctx); }],
    __C_specific_handler: ['pppp', (x, rec, frame, ctx, dc) => cSpecific(x, rec, frame, ctx, dc)],
    // AddVectoredExceptionHandler(first, handler): called before the frames', in order; the handle is the entry.
    RtlAddVectoredExceptionHandler: ['up', (x, first, fn) => { const h = { fn, id: x.win.heapAlloc(16) }; if (first) vectored.unshift(h); else vectored.push(h); return h.id; }],
    RtlRemoveVectoredExceptionHandler: ['p', (x, id) => { const i = vectored.findIndex((h) => h.id === id); if (i >= 0) vectored.splice(i, 1); return i >= 0 ? 1 : 0; }],
  };
  const kernel32 = {
    RaiseException: ['uuup', (x, code, flags, n, args) => raise(x, code, flags, n, args)],
    RtlCaptureContext: ntdll.RtlCaptureContext, RtlLookupFunctionEntry: ntdll.RtlLookupFunctionEntry, RtlVirtualUnwind: ntdll.RtlVirtualUnwind,
    RtlUnwindEx: ntdll.RtlUnwindEx, RtlUnwind: ntdll.RtlUnwind, RtlPcToFileHeader: ntdll.RtlPcToFileHeader, RtlRestoreContext: ntdll.RtlRestoreContext,
    RtlAddFunctionTable: ntdll.RtlAddFunctionTable, RtlDeleteFunctionTable: ntdll.RtlDeleteFunctionTable,
    AddVectoredExceptionHandler: ntdll.RtlAddVectoredExceptionHandler, RemoveVectoredExceptionHandler: ntdll.RtlRemoveVectoredExceptionHandler,
    // SetUnhandledExceptionFilter: the filter called when no frame takes an exception; the one before returned.
    SetUnhandledExceptionFilter: ['p', (x, fn) => { const old = unhandledFilter; unhandledFilter = fn; return old; }],
  };
  const msvcrt = {
    __C_specific_handler: ntdll.__C_specific_handler,
    // _local_unwind(frame, target): the __finally blocks between, as a `return` out of a __try runs them.
    _local_unwind: ['pp', (x, frame, ip) => unwindEx(x, frame, ip, 0, 0, 0)],
  };
  return { ntdll, kernel32, msvcrt, raise, dispatch };
}
