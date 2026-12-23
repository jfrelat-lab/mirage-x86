// x86c.mjs — a static recompiler from 16-bit real-mode x86 to C, for PRISM to compile (ROADMAP:
// "Static recompilation, x86 to C, compiled by PRISM"). It translates what MIRAGE's DOS intros use
// and REFUSES BY NAME everything it does not model, rather than guessing.
//
// The shape of the output:
//   * the machine state is C locals of rc_main(): the eight 16-bit registers as ints kept in 0..0xFFFF,
//     the segment registers with their bases (seg << 4) beside them, the six arithmetic flags as 0/1
//     ints, and the x87 stack as eight doubles named by PHYSICAL register -- the translator proves the
//     stack top is the same at every instruction on every path (it refuses otherwise), so ST(i) is a
//     fixed local and no top-of-stack arithmetic survives into the C;
//   * guest memory is MEM[seg*16+off]. Under PRISM that is the PC's first megabyte of its DJGPP image
//     itself (the low megabyte is reserved, __djgpp_conventional_base is 0, src/env/go32.js), so mode
//     13h's A000:0000 is PRISM's own 0xA0000 -- a flat array, not PRISM's 16-bit far-pointer model,
//     because the guest's segments are values in registers, not C pointer types;
//   * the program is a graph of NODES, an instruction in a call context: a near CALL is INLINED (its
//     callee's instructions are new nodes under a context naming the return address), so a RET is an
//     ordinary edge back to the instruction after its CALL, checked at run time against the word it
//     pops. Recursion, and a CALL or JMP through a register or memory, are refused;
//   * the blocks are emitted STRUCTURED (for(;;) loops, if/else joined at the post-dominator, no label
//     -- emitStructured), because a label makes PRISM emit its goto state machine (a switch dispatch
//     per jump: tube 1.7x slower); gotos remain the fallback for a graph that does not structure;
//   * the flags are computed exactly as the SDM (and MIRAGE's recompiler) defines them, but only the
//     ones some later instruction can read: a backward liveness pass over the node graph drops every
//     dead flag, and refuses if an UNDEFINED flag (OF after a multi-bit shift, SF after MUL...) could
//     be read, since then the C would have to copy MIRAGE's choice for it;
//   * the hardware goes through a platform layer (tools/recomp/rc.h): MEM, rc_inp, rc_out, rc_bios,
//     rc_sync. The same generated C builds for PRISM and natively, so a difference between them is
//     PRISM's, not the translator's;
//   * every frame point (a read of port 60h, an INT 16h, or -- in a program that never polls -- the
//     head of its main loop) checks that the code it translated is still there: the bytes of every
//     instruction that can run more than once (a block on a cycle) are compared with the image. A
//     program that rewrites them stops with the addresses (exit 4), never runs stale code silently.
//     An instruction IMMEDIATE the program rewrites on purpose (a variable kept in the code, a 256-byte
//     intro's favourite trick) can be declared volatile (`volatile` option): it is then read from
//     guest memory each time, and the guard leaves it out.
//
//   * where the static form fails it falls back, saying so: an x87 stack top that differs between
//     paths (puls pushes in a loop whose count is data) is kept in F[(ft+i)&7] instead (fpuDyn); a
//     shift by CL whose zero count would pass an undefined flag through is taken as defining them,
//     and a zero count that would then matter stops the program (optimisticShift); a program whose
//     code is not in its file is translated from a SNAPSHOT of MIRAGE's machine before its first
//     frame point (`snapshot`, tools/recomp/oracle.mjs), its RETs into callers from before the
//     snapshot checked against the return addresses on that stack.
//
// What it assumes and checks: code and data may overlap (the image is loaded into guest memory as
// well as translated); DF is followed statically (POPF of DF=1 stops the program); 16-bit address
// size (67h is refused); a 66h operand is a subset (mov, ALU, shifts, mul/div, string moves) on a
// second local per register for the upper half; no interrupt is delivered (a program that installs
// a handler is refused, tools/recomp/common.mjs).

const CF = 1, PF = 4, AF = 0x10, ZF = 0x40, SF = 0x80, OF = 0x800, ALL = CF | PF | AF | ZF | SF | OF;
const R16 = ['ax', 'cx', 'dx', 'bx', 'sp', 'bp', 'si', 'di'];
const R8N = ['al', 'cl', 'dl', 'bl', 'ah', 'ch', 'dh', 'bh'];
const SREG = ['es', 'cs', 'ss', 'ds', 'fs', 'gs'];
const ALUN = ['add', 'or', 'adc', 'sbb', 'and', 'sub', 'xor', 'cmp'];
const hex = (n, w = 4) => n.toString(16).padStart(w, '0');
/** A code address's key (translateCom): its offset in the program's entry segment, seg * 10000h + offset in another. */
const codeKey = (seg, off, mainCs) => (seg === mainCs ? off : seg * 0x10000 + off);
const fmtI = (v) => (typeof v === 'number' ? `0x${v.toString(16)}` : 'imm@code');

export class Refused extends Error {}
/** Thrown when a translation finds a call that must become a function of its own: it starts again. */
class Restart extends Error {}
const refuse = (ip, what) => { throw new Refused(`${hex(ip)}: ${what}`); };

/**
 * Decode helpers for one instruction at `ip0` of the code segment image `m` (a 64 KB Uint8Array).
 * `vol` is the set of code offsets declared volatile: an immediate read there becomes a C expression
 * reading guest memory; any other volatile byte (an opcode, a ModRM, a displacement, a branch
 * offset) is refused.
 */
function decode(m, ip0, vol, opts = {}) {
  let ip = ip0;
  const fixed = () => { if (vol && vol.has(ip & 0xffff)) refuse(ip0, `self-modifying code: the byte at ${hex(ip & 0xffff)} is rewritten and is not an immediate`); };
  const b8 = () => { fixed(); return m[ip++ & 0xffff]; };
  const s8 = () => (b8() << 24) >> 24;
  const w16 = () => b8() | (b8() << 8);
  // Immediates: a number, or (volatile) a C expression of the guest's own byte or word.
  const isVol = (a, n) => vol && (vol.has(a & 0xffff) || (n === 2 && vol.has((a + 1) & 0xffff)));
  // The bytes of an immediate read from the code: all of them leave the guard, not only the one seen to change.
  const volBytes = [];
  const i8 = () => { const a = ip & 0xffff; if (isVol(a, 1)) { ip++; volBytes.push(a); return `MEM[csb+${a}]`; } return b8(); };
  const si8 = () => { const a = ip & 0xffff; if (isVol(a, 1)) { ip++; volBytes.push(a); return `(((MEM[csb+${a}]<<24)>>24)&0xffff)`; } return s8() & 0xffff; };
  const i16 = () => { const a = ip & 0xffff; if (isVol(a, 2)) { ip += 2; volBytes.push(a, (a + 1) & 0xffff); return `RW(csb+${a})`; } return w16(); };
  let seg = null, rep = null, o32 = false, a32 = false, volOp = false;
  let op;
  for (;;) {
    // A short Jcc whose OPCODE the program rewrites (qblove's handler turns a JNC into a JC when its
    // scene changes): the condition is read from the code at run time, among the sixteen; its target
    // stays fixed and guarded. Any other rewritten opcode is refused.
    if (!seg && !rep && !o32 && vol && vol.has(ip & 0xffff) && ((m[ip & 0xffff] >= 0x70 && m[ip & 0xffff] <= 0x7f) || m[ip & 0xffff] === 0xeb)) { op = m[ip++ & 0xffff]; volOp = true; break; }
    op = b8();
    if (op === 0x26 || op === 0x2e || op === 0x36 || op === 0x3e) { seg = (op >> 3) & 3; continue; }
    if (op === 0x64 || op === 0x65) { seg = op - 0x60; continue; }
    if (op === 0xf3 || op === 0xf2) { rep = op; continue; }
    if (op === 0x66) { o32 = true; continue; }
    if (op === 0x67) { a32 = true; continue; }
    if (op === 0xf0) refuse(ip0, 'LOCK');
    break;
  }
  const I = { ip: ip0, op, seg, rep, o32, a32, volOp, volBytes };
  I.w16 = () => w16();
  // A volatile 32-bit immediate (qblove's handler counts in a PUSH DWORD) is read from the code each time.
  const i32 = () => { const a = ip & 0xffff; if (isVol(a, 2) || isVol(a + 2, 2)) { ip += 4; volBytes.push(a, (a + 1) & 0xffff, (a + 2) & 0xffff, (a + 3) & 0xffff); return `((unsigned)RL(csb+${a}))`; } return (w16() | (w16() << 16)) >>> 0; };
  I.i32 = i32;
  // ModRM, 16-bit addressing: the effective address as a C expression and its default segment.
  const modrm = () => {
    if (a32) return modrm32();
    const x = b8(), mod = x >> 6, reg = (x >> 3) & 7, rm = x & 7;
    if (mod === 3) return { reg, rm, isReg: true };
    const BASE = ['bx+si', 'bx+di', 'bp+si', 'bp+di', 'si', 'di', 'bp', 'bx'];
    let ea, dseg = (rm === 2 || rm === 3 || rm === 6) ? 2 : 3;
    let disp = 0;
    if (mod === 0 && rm === 6) { ea = null; disp = w16(); dseg = 3; }
    else { ea = BASE[rm]; if (mod === 1) disp = s8(); else if (mod === 2) disp = (w16() << 16) >> 16; }
    const s = seg ?? dseg;
    const e = ea === null ? `${disp}` : disp ? `((${ea}${disp < 0 ? '-' : '+'}${Math.abs(disp)})&0xffff)` : (ea.includes('+') ? `((${ea})&0xffff)` : ea);
    // The same address plus k (the high word of a far pointer, the next byte): wraps in the segment.
    const plus = (k) => (ea === null ? `${(disp + k) & 0xffff}` : `((${ea}${disp + k < 0 ? '-' : '+'}${Math.abs(disp + k)})&0xffff)`);
    return { reg, rm, isReg: false, seg: s, ea: e, plus, base: ea, disp: disp & 0xffff, text: `[${SREG[s]}:${ea ?? ''}${disp ? (disp < 0 ? '-' : '+') + Math.abs(disp).toString(16) : ''}]` };
  };
  // ModRM, 32-bit addressing (67h, the sizecoder's [esp] where 16-bit code has no [sp]): base, index
  // times scale and displacement over the 32-bit registers (the upper halves the 66h subset keeps; ESP's
  // is the entry's, constant, since its 32-bit writes are refused). Real mode allows an offset up to
  // FFFFh: past it the C stops (rc_a32, exit 5) rather than guess. SS by default with ESP or EBP as base.
  const modrm32 = () => {
    I.usedModrm = true;
    const x = b8(), mod = x >> 6, reg = (x >> 3) & 7, rm = x & 7;
    if (mod === 3) return { reg, rm, isReg: true };
    const E = (r) => (r === 4 ? `(${((opts.espHi ?? 0) << 16) >>> 0}u|(unsigned)sp)` : R32(r).get), EN = (r) => `e${R16[r]}`;
    let base = null, index = null, scale = 0, disp = 0;
    if (rm === 4) {
      const sib = b8(); scale = sib >> 6; index = (sib >> 3) & 7; base = sib & 7;
      if (index === 4) index = null;
      if (base === 5 && mod === 0) { base = null; disp = (w16() | (w16() << 16)) | 0; }
    } else if (rm === 5 && mod === 0) disp = (w16() | (w16() << 16)) | 0;
    else base = rm;
    if (mod === 1) disp = s8(); else if (mod === 2) disp = (w16() | (w16() << 16)) | 0;
    const dseg = base === 4 || base === 5 ? 2 : 3, s = seg ?? dseg;
    const terms = [...(base !== null ? [E(base)] : []), ...(index !== null ? [scale ? `(${E(index)}<<${scale})` : E(index)] : [])];
    const sum = (k) => `rc_a32(${[...terms, `${(disp + k) >>> 0}u`].join('+')},${ip0})`;
    const txt = [...(base !== null ? [EN(base)] : []), ...(index !== null ? [`${EN(index)}*${1 << scale}`] : [])].join('+');
    return { reg, rm, isReg: false, seg: s, ea: sum(0), plus: sum, text: `[${SREG[s]}:${txt}${disp ? (disp < 0 ? '-' : '+') + Math.abs(disp).toString(16) : ''}]` };
  };
  return { I, end: () => ip, b8, s8, w16, i8, si8, i16, i32: I.i32, modrm };
}

// ---------------------------------------------------------------------------------------------
// C fragments for operands
const r8get = (r) => (r < 4 ? `(${R16[r]}&0xff)` : `(${R16[r - 4]}>>8)`);
const r8set = (r, v) => (r < 4 ? `${R16[r]}=(${R16[r]}&0xff00)|(${v});` : `${R16[r - 4]}=(${R16[r - 4]}&0xff)|((${v})<<8);`);
const segb = (s) => `${SREG[s]}b`;
const sx8 = (e) => `((${e})<<24>>24)`;
const sx16 = (e) => `((${e})<<16>>16)`;

/** An operand: { get, set(v), pre } where `pre` computes the linear address into `ta` once. */
function operand(mr, w) {
  if (mr.isReg) {
    if (w === 8) return { pre: '', get: r8get(mr.rm), set: (v) => r8set(mr.rm, v), text: R8N[mr.rm] };
    return { pre: '', get: R16[mr.rm], set: (v) => `${R16[mr.rm]}=${v};`, text: R16[mr.rm] };
  }
  const pre = `ta=${segb(mr.seg)}+${mr.ea};`;
  if (w === 8) return { pre, get: 'MEM[ta]', set: (v) => `MEM[ta]=${v};`, text: `byte ${mr.text}`, mem: true };
  return { pre, get: 'RW(ta)', set: (v) => `RW(ta)=${v};`, text: `word ${mr.text}`, mem: true };
}
const regOp = (r, w) => operand({ isReg: true, rm: r }, w);
const immOp = (v) => ({ pre: '', get: `${v}`, set: null, text: fmtI(v), imm: v });
const exprOp = (e) => ({ pre: '', get: e, set: null, text: e });

/** SZP from a masked result held in `res`. */
/** The flags MUL and IMUL leave beyond CF and OF, as MIRAGE has them (src/cpu.js setMul, from Docker
 *  i386): SF, ZF and PF of the product's low part at the operation's size, AF clear. */
const MULF = SF | ZF | PF | AF;
const mulFlags = (low, w, live) => szp(`(${low})`, w, live) + (live & AF ? 'fA=0;' : '');
function szp(res, w, live) {
  let c = '';
  if (live & ZF) c += `fZ=(${res}==0);`;
  if (live & SF) c += `fS=${res}>>${w - 1};`;
  if (live & PF) c += `fP=PAR[${res}&0xff];`;
  return c;
}

/** The ALU group: add or adc sbb and sub xor cmp (index = the ModRM /reg or opcode>>3), and test. */
function alu(kind, w, d, s, live) {
  const M = w === 8 ? 0xff : 0xffff, top = w - 1;
  const store = kind !== 7 && kind !== 8;
  const opch = { 1: '|', 4: '&', 6: '^', 8: '&' }[kind];
  let c = d.pre + (s.pre && s.pre !== d.pre ? s.pre : '');
  if (s.mem && d.mem) throw new Error('two memory operands');
  if (opch) {
    // AF is undefined after a logical operation; MIRAGE clears it (src/cpu.js setLogic), so here too.
    if (!(live & (ZF | SF | PF))) {
      if (store) c += d.set(`${d.get}${opch}${s.get}`);
      if (live & CF) c += 'fC=0;';
      if (live & OF) c += 'fO=0;';
      if (live & AF) c += 'fA=0;';
      return { c, def: ALL };
    }
    c += `t2=${d.get}${opch}${s.get};`;
    if (live & CF) c += 'fC=0;';
    if (live & OF) c += 'fO=0;';
    if (live & AF) c += 'fA=0;';
    c += szp('t2', w, live);
    if (store) c += d.set('t2');
    return { c, def: ALL, use: 0 };
  }
  const add = kind === 0 || kind === 2;
  const cin = kind === 2 || kind === 3;
  const use = cin ? CF : 0;
  if (!(live & ALL)) {
    if (store) c += d.set(`(${d.get}${add ? '+' : '-'}${s.get}${cin ? (add ? '+fC' : '-fC') : ''})&${M}`);
    return { c, def: ALL, undef: 0, use };
  }
  c += `t0=${d.get};t1=${s.get};t2=t0${add ? '+' : '-'}t1${cin ? (add ? '+fC' : '-fC') : ''};`;
  if (live & CF) c += add ? `fC=t2>>${w};` : 'fC=(t2<0);';
  c += `t2&=${M};`;
  if (live & OF) c += add ? `fO=((t0^t2)&(t1^t2))>>${top}&1;` : `fO=((t0^t1)&(t0^t2))>>${top}&1;`;
  if (live & AF) c += 'fA=((t0^t1^t2)>>4)&1;';
  c += szp('t2', w, live);
  if (store) c += d.set('t2');
  return { c, def: ALL, undef: 0, use };
}

/** Shifts and rotates: kind = /reg (rol ror rcl rcr shl shr sal sar), count an immediate or 'cl'. */
function shift(ip, kind, w, d, count, live, optimistic = false) {
  const M = w === 8 ? 0xff : 0xffff, top = w - 1;
  const name = ['rol', 'ror', 'rcl', 'rcr', 'shl', 'shr', 'sal', 'sar'][kind];
  if (kind === 6) kind = 4;
  const sx = w === 8 ? 't0<<24>>24' : 't0<<16>>16';
  // The body for a count in t3 (1..31), leaving the result in t2 and the live flags set; `n` is the
  // count when it is a constant.
  // OF past a count of 1 is undefined in Intel's manual; MIRAGE (src/cpu.js) clears it for the shifts
  // and ROL/ROR, and computes RCL/RCR's the same way at every count: the C does as MIRAGE does.
  const body = (n) => {
    let c = '', def = 0, undef = 0;
    const N = n ?? 't3';
    const of1 = (f) => (n === undefined ? `fO=(t3==1)?(${f}):0;` : n === 1 ? `fO=${f};` : 'fO=0;');
    if (kind === 0 || kind === 1) {
      c += n !== undefined ? `t1=${n & top};` : `t1=t3&${top};`;
      c += `t2=${kind === 0 ? `((t0<<t1)|(t0>>(${w}-t1)))&${M}` : `((t0>>t1)|(t0<<(${w}-t1)))&${M}`};`;
      if (live & CF) c += kind === 0 ? 'fC=t2&1;' : `fC=t2>>${top};`;
      if (live & OF) c += of1(kind === 0 ? `(t2>>${top})^(t2&1)` : `((t2>>${top})^(t2>>${top - 1}))&1`);
      def = CF | OF; undef = 0;
    } else if (kind === 2 || kind === 3) {
      // Through the carry: a (w+1)-bit rotate of CF:value.
      c += n !== undefined ? `t1=${n % (w + 1)};` : `t1=t3%${w + 1};`;
      if (kind === 3 && (live & OF)) c += `fO=((t0>>${top})^fC)&1;`;   /* RCR: the operand's top bit against CF, before (src/cpu.js rcr) */
      c += `t2=(fC<<${w})|t0;t2=${kind === 2 ? `((t2<<t1)|(t2>>(${w + 1}-t1)))` : `((t2>>t1)|(t2<<(${w + 1}-t1)))`}&${(M << 1) | 1};fC=t2>>${w};t2&=${M};`;
      if (kind === 2 && (live & OF)) c += `fO=(t2>>${top})^fC;`;
      def = CF | OF; undef = 0;
    } else {
      if (kind === 4) {
        c += `t2=(t0<<${N})&${M};`;
        if (live & CF) c += `fC=(t0>>(${w}-${N}))&1;`;
        if (live & OF) c += of1(`(t2>>${top})^((t0>>(${w}-${N}))&1)`);
      } else if (kind === 5) {
        c += `t2=t0>>${N};`;
        if (live & CF) c += `fC=(t0>>(${N}-1))&1;`;
        if (live & OF) c += of1(`t0>>${top}`);
      } else {
        c += `t1=${sx};t2=(t1>>${N})&${M};`;
        if (live & CF) c += `fC=(t1>>(${N}-1))&1;`;
        if (live & OF) c += 'fO=0;';
      }
      c += szp('t2', w, live);
      // AF: undefined in Intel's manual; MIRAGE keeps it (src/cpu.js setShiftResult), so it passes through.
      def = CF | ZF | SF | PF | OF; undef = 0;
    }
    return { c, def, undef };
  };
  if (count === 'cl') {
    // A count of zero changes nothing, flags included: the flags it may set are "maybe" defined
    // (a use), and the ones undefined for a count above 1 are refused if read.
    const b = body();
    if (live & b.undef) refuse(ip, `${name} by CL leaves ${hex(live & b.undef, 3)} undefined for a count above 1, and it is read`);
    let c = `t3=cx&0x1f;if(t3){${d.pre}t0=${d.get};`;
    if (kind >= 4 && (live & CF)) c += `if(t3>=${w}){printf("${hex(ip)}: ${name} by %d: CF undefined\\n",t3);return 5;}`;
    if (kind >= 4) c += `if(t3>=${w}){t2=${kind === 7 ? `((${sx})>>15)&${M}` : '0'};${szp('t2', w, live)}${live & OF ? 'fO=0;' : ''}}else{${b.c}}`;
    else c += b.c;
    c += d.set('t2') + '}';
    const use = kind === 2 || kind === 3 ? CF : 0;
    // OPTIMISTIC (translateCom retries with it when the plain form makes an undefined flag readable):
    // the flags are taken as defined, and a count of zero that would pass live flags through stops
    // the program instead -- the translation did not keep them.
    if (optimistic) {
      const pass = live & (b.def | b.undef) & ~use;
      if (pass) c += `else{printf("${hex(ip)}: ${name} by CL=0 passes flags the translation did not keep\\n");return 5;}`;
      return { c, def: b.def | b.undef, maybe: 0, undef: 0, use, text: `${name} ${d.text},cl` };
    }
    return { c, def: 0, maybe: b.def | b.undef, undef: 0, use, text: `${name} ${d.text},cl` };
  }
  const n = count & 0x1f;
  if (n === 0) return { c: '', def: 0, undef: 0, use: 0, text: `${name} ${d.text},0` };
  if ((kind === 4 || kind === 5 || kind === 7) && n >= w) refuse(ip, `${name} by ${n}, not below the operand width`);
  const b = body(n);
  return { c: d.pre + `t0=${d.get};` + b.c + d.set('t2'), def: b.def, undef: b.undef, use: kind === 2 || kind === 3 ? CF : 0, text: `${name} ${d.text},${n}` };
}

/** SHLD/SHRD r/m16, r16, imm8|CL. */
function dshift(ip, left, d, s, count, live) {
  const name = left ? 'shld' : 'shrd';
  const body = (N) => {
    let c = left ? `t2=((t0<<${N})|(t1>>(16-${N})))&0xffff;` : `t2=((t0>>${N})|(t1<<(16-${N})))&0xffff;`;
    if (live & CF) c += left ? `fC=(t0>>(16-${N}))&1;` : `fC=(t0>>(${N}-1))&1;`;
    if (live & OF) c += N === 1 ? 'fO=((t2^t0)>>15)&1;' : 'fO=0;';
    return c + szp('t2', 16, live);
  };
  if (count === 'cl') {
    if (live & (OF | AF)) refuse(ip, `${name} by CL: OF/AF read`);
    const far = `t4=t3-16;t2=${left ? '((t1<<t4)|(t1>>(16-t4)))' : '((t1>>t4)|(t1<<(16-t4)))'}&0xffff;${live & CF ? (left ? 'fC=(t1>>(16-t4))&1;' : 'fC=(t1>>(t4-1))&1;') : ''}${szp('t2', 16, live)}`;
    return { c: `t3=cx&0x1f;if(t3){${d.pre}t0=${d.get};t1=${s.get};if(t3>16){${far}}else{${body('t3')}}${d.set('t2')}}`,
      def: 0, maybe: CF | OF | ZF | SF | PF | AF, undef: 0, use: 0, text: `${name} ${d.text},${s.text},cl` };
  }
  const n = count & 0x1f;
  if (n === 0) return { c: '', def: 0, use: 0, undef: 0, text: `${name} ${d.text},${s.text},0` };
  if (n > 16) {
    // Undefined in Intel's manual; MIRAGE's DOS CPU takes the Pentium's way (src/cpu.js shd16, not
    // P6: common.mjs checks the profile): dst:src:src, the source rotated by count-16, OF clear.
    const k = n - 16;
    let c = `${d.pre}t1=${s.get};t2=${left ? `((t1<<${k})|(t1>>${16 - k}))` : `((t1>>${k})|(t1<<${16 - k}))`}&0xffff;`;
    if (live & CF) c += left ? `fC=(t1>>${16 - k})&1;` : `fC=(t1>>${k - 1})&1;`;
    if (live & OF) c += 'fO=0;';
    return { c: c + szp('t2', 16, live) + d.set('t2'), def: CF | OF | ZF | SF | PF, undef: 0, use: 0, text: `${name} ${d.text},${s.text},${n}` };
  }
  // The flags as MIRAGE leaves them (src/cpu.js shld/shrd): OF from the sign change at a count of 1, clear
  // past it; AF as it was (setShiftResult does not touch it) -- undefined in Intel's manual (difze reads it).
  return { c: `${d.pre}t0=${d.get};t1=${s.get};${body(n)}${d.set('t2')}`, def: CF | ZF | SF | PF | OF, undef: 0, use: 0, text: `${name} ${d.text},${s.text},${n}` };
}

const COND = [
  ['fO', '!fO'], ['fC', '!fC'], ['fZ', '!fZ'], ['(fC|fZ)', '!(fC|fZ)'],
  ['fS', '!fS'], ['fP', '!fP'], ['(fS!=fO)', '(fS==fO)'], ['(fZ|(fS!=fO))', '!(fZ|(fS!=fO))'],
];
const CUSE = [OF, CF, ZF, CF | ZF, SF, PF, SF | OF, ZF | SF | OF];
const CNAME = ['o', 'no', 'c', 'nc', 'z', 'nz', 'be', 'a', 's', 'ns', 'p', 'np', 'l', 'ge', 'le', 'g'];

// x87 constants as the exact doubles MIRAGE pushes (src/recompiler.js emitFPUReg).
const FCONST = { 0xe8: 1, 0xe9: Math.log2(10), 0xea: Math.LOG2E, 0xeb: Math.PI, 0xec: Math.log10(2), 0xed: Math.LN2, 0xee: 0 };
const lit = (x) => { const s = String(x); return /[.e]/.test(s) ? s : `${s}.0`; };

const push16 = (v) => `sp=(sp-2)&0xffff;RW(ssb+sp)=${v};`;
// A string instruction's step: by DF as followed statically (0 or 1), or by fD, the DF the C keeps at run
// time, where the paths disagree (-1: HELIUM's STD on one side of a JNC).
const adv = (r, n, df) => (df === -1 ? `${r}=(${r}+(fD?-${n}:${n}))&0xffff;` : `${r}=(${r}${df ? '-' : '+'}${n})&0xffff;`);
const pop16 = (dst) => `${dst}=RW(ssb+sp);sp=(sp+2)&0xffff;`;
const de = (ip) => `{printf("${hex(ip)}: divide error\\n");return 5;}`;

/**
 * Translate one instruction. Returns a record: its length, its kind (op, jcc, jmp, call, ret, loop,
 * jcxz, exit), flag use/def/undefined, its x87 stack effect, and `gen(live, top)` producing the C
 * for the flags live after it and the stack top in force before it.
 */
function translateInsn(m, ip0, vol, entryFlags, opts = {}) {
  const R = translateInsn1(m, ip0, vol, entryFlags, opts);
  // 67h on an instruction that has no memory operand to address (a string move, a MOV with an offset,
  // LOOP and JCXZ on ECX): not modelled.
  if (R.a32 === 'bad') refuse(ip0, `32-bit address size on ${R.text}`);
  return R;
}
function translateInsn1(m, ip0, vol, entryFlags, opts = {}) {
  const { I, end, b8, s8, w16, i8, si8, i16, i32, modrm } = decode(m, ip0, vol, opts);
  // A short branch whose DISPLACEMENT the program rewrites (qblove's handler retargets a JC): every
  // value MIRAGE saw it take (opts.volValues, tools/recomp/common.mjs volatileValues) is a target, the C
  // branching on the byte it reads; one the profile did not see stops it (exit 4).
  const volDisp = () => {
    const da = end() & 0xffff;
    if (!vol || !vol.has(da)) return null;
    const vals = opts.volValues?.[da];
    if (!vals) refuse(ip0, `a jump whose displacement is rewritten: the values of the code at ${hex(da)} are needed`);
    i8();
    const nx = (da + 1) & 0xffff;
    return { dispAt: da, vals, targets: vals.map((v) => (nx + ((v << 24) >> 24)) & 0xffff) };
  };
  const op = I.op;
  const R = { ip: ip0, use: 0, def: 0, maybe: 0, undef: 0, fpu: null, text: '', kind: 'op' };
  if (I.a32) Object.defineProperty(R, 'a32', { get: () => (I.usedModrm ? 'ok' : 'bad') });
  let gen = null;

  if (I.o32) return op32(m, ip0, I, end, modrm, R, { b8, s8, i32, espHi: opts.espHi ?? 0 });
  if (op < 0x40 && (op & 7) < 6) {                                   // ALU forms
    const kind = op >> 3, form = op & 7, w = form & 1 ? 16 : 8;
    let d, s;
    if (form < 4) {
      const mr = modrm();
      const rm = operand(mr, w), rg = regOp(mr.reg, w);
      [d, s] = form & 2 ? [rg, rm] : [rm, rg];
      if (!mr.isReg && mr.base !== undefined) R.mem = { seg: mr.seg, base: mr.base, disp: mr.disp };   // (a word read: tableTargets)
    } else { d = regOp(0, w); s = immOp(w === 8 ? i8() : i16()); }
    R.text = `${ALUN[kind]} ${d.text},${s.text}`;
    gen = (live) => alu(kind, w, d, s, live);
  } else if (op === 0x06 || op === 0x0e || op === 0x16 || op === 0x1e) {
    const s = op >> 3; R.text = `push ${SREG[s]}`;
    gen = () => ({ c: push16(SREG[s]) });
  } else if (op === 0x07 || op === 0x17 || op === 0x1f) {
    const s = op >> 3; R.text = `pop ${SREG[s]}`;
    gen = () => ({ c: `${SREG[s]}=RW(ssb+sp);${SREG[s]}b=${SREG[s]}<<4;sp=(sp+2)&0xffff;` });
  } else if (op === 0x27 || op === 0x2f) {
    // DAA/DAS as src/cpu.js computes them for the CPU profile (bcdAdjustsAX: the 386's thresholds).
    const bx = !!opts.platform?.bcdAX, das = op === 0x2f;
    R.text = das ? 'das' : 'daa';
    gen = (live) => ({ c: `t0=ax&0xff;t1=t0;t2=0;t3=0;if((t1&15)>9||fA){${das ? `t4=t1<6;t1=(t1-6)&0xff;t3=1;${bx ? 'if(fC||t4)t2=1;' : ''}` : 't4=t1+6;t1=t4&0xff;t2=(fC||t4>0xff);t3=1;'}}`
      + `if(t0>${bx ? '0x99' : '(fA?0x9f:0x99)'}||fC){t1=(t1${das ? '-' : '+'}0x60)&0xff;t2=1;}ax=(ax&0xff00)|t1;fC=t2;fA=t3;${szp('t1', 8, live)}`,
      use: CF | AF, def: CF | AF | ZF | SF | PF | OF, undef: OF });
  } else if (op === 0x37 || op === 0x3f) {
    const bx = !!opts.platform?.bcdAX, aas = op === 0x3f;
    R.text = aas ? 'aas' : 'aaa';
    const adj = bx ? `ax=(ax${aas ? '-' : '+'}0x106)&0xffff;` : `ax=(((ax&0xff00)|((ax${aas ? '-' : '+'}6)&0xff))${aas ? '-' : '+'}0x100)&0xffff;`;
    gen = () => ({ c: `if((ax&15)>9||fA){${adj}fA=fC=1;}else fA=fC=0;ax&=0xff0f;`, use: AF, def: ALL, undef: OF | SF | ZF | PF });
  } else if (op >= 0x40 && op <= 0x4f) {
    const r = op & 7, inc = op < 0x48; R.text = `${inc ? 'inc' : 'dec'} ${R16[r]}`;
    gen = (live) => incdec(inc, regOp(r, 16), 16, live);
  } else if (op >= 0x50 && op <= 0x57) {
    const r = op & 7; R.text = `push ${R16[r]}`;
    // PUSH SP stores the value SP had before the push (286 and later, as MIRAGE).
    gen = () => ({ c: r === 4 ? 't0=sp;' + push16('t0') : push16(R16[r]) });
  } else if (op >= 0x58 && op <= 0x5f) {
    const r = op & 7; R.text = `pop ${R16[r]}`;
    gen = () => ({ c: r === 4 ? 'sp=RW(ssb+sp);' : pop16(R16[r]) });
  } else if (op === 0x60) {
    R.text = 'pusha';
    gen = () => ({ c: `t0=sp;${push16('ax')}${push16('cx')}${push16('dx')}${push16('bx')}${push16('t0')}${push16('bp')}${push16('si')}${push16('di')}` });
  } else if (op === 0x61) {
    R.text = 'popa';
    gen = () => ({ c: `${pop16('di')}${pop16('si')}${pop16('bp')}sp=(sp+2)&0xffff;${pop16('bx')}${pop16('dx')}${pop16('cx')}${pop16('ax')}` });
  } else if (op === 0x68 || op === 0x6a) {
    const v = op === 0x68 ? i16() : si8(); R.text = `push ${fmtI(v)}`;
    if (op === 0x68 && typeof v === 'number') R.pushImm = v;   // maybe a return address pushed by hand (translateCom)
    gen = () => ({ c: push16(v) });
  } else if (op === 0x69 || op === 0x6b) {
    const mr = modrm(); const s = operand(mr, 16); const v = op === 0x69 ? i16() : si8();
    R.text = `imul ${R16[mr.reg]},${s.text},${fmtI(v)}`;
    gen = (live) => ({ c: `${s.pre}t2=${sx16(s.get)}*${sx16(v)};${R16[mr.reg]}=t2&0xffff;${live & (CF | OF) ? 'fC=fO=(t2!=((t2<<16)>>16));' : ''}${mulFlags('t2&0xffff', 16, live)}`, def: CF | OF | MULF });
  } else if (op >= 0x70 && op <= 0x7f && (R.vd = volDisp())) {
    const cc = op & 15;
    R.text = `j${CNAME[cc]} [${R.vd.targets.map((t) => hex(t)).join('|')}] (its displacement rewritten)`; R.use = CUSE[cc >> 1]; R.kind = 'jccv'; R.cond = COND[cc >> 1][cc & 1];
    if (I.volOp) { R.use = CF | PF | ZF | SF | OF; R.cond = `rc_jcc(MEM[csb+${ip0}],fC,fP,fZ,fS,fO)`; }
  } else if (op >= 0x70 && op <= 0x7f) {
    const rel = s8(); const t = (end() + rel) & 0xffff; const cc = op & 15;
    R.text = `j${CNAME[cc]} ${hex(t)}`; R.use = CUSE[cc >> 1]; R.kind = 'jcc'; R.target = t; R.cond = COND[cc >> 1][cc & 1];
    if (I.volOp) { R.text = `j?? ${hex(t)} (its opcode rewritten: j${CNAME[cc]} now)`; R.use = CF | PF | ZF | SF | OF; R.cond = `rc_jcc(MEM[csb+${ip0}],fC,fP,fZ,fS,fO)`; }
  } else if (op === 0x0f) {
    const op2 = b8();
    if (op2 >= 0x80 && op2 <= 0x8f) {
      const rel = (w16() << 16) >> 16; const t = (end() + rel) & 0xffff; const cc = op2 & 15;
      R.text = `j${CNAME[cc]} ${hex(t)}`; R.use = CUSE[cc >> 1]; R.kind = 'jcc'; R.target = t; R.cond = COND[cc >> 1][cc & 1];
    } else if (op2 >= 0x40 && op2 <= 0x4f) {
      // CMOVcc (P6): the source is read whatever the condition, as the hardware reads it.
      const mr = modrm(); const sv = operand(mr, 16); const cc = op2 & 15;
      R.text = `cmov${CNAME[cc]} ${R16[mr.reg]},${sv.text}`; R.use = CUSE[cc >> 1];
      gen = () => ({ c: `${sv.pre}t0=${sv.get};if(${COND[cc >> 1][cc & 1]})${R16[mr.reg]}=t0;` });
    } else if (op2 === 0xa0 || op2 === 0xa8) {
      const s = op2 === 0xa0 ? 4 : 5; R.text = `push ${SREG[s]}`;
      gen = () => ({ c: push16(SREG[s]) });
    } else if (op2 === 0xa1 || op2 === 0xa9) {
      const s = op2 === 0xa1 ? 4 : 5; R.text = `pop ${SREG[s]}`;
      gen = () => ({ c: `${SREG[s]}=RW(ssb+sp);${SREG[s]}b=${SREG[s]}<<4;sp=(sp+2)&0xffff;` });
    } else if (op2 === 0xa4 || op2 === 0xa5 || op2 === 0xac || op2 === 0xad) {
      const mr = modrm(); const d = operand(mr, 16), s = regOp(mr.reg, 16);
      const count = op2 & 1 ? 'cl' : b8();
      const left = op2 < 0xa8;
      R.text = dshift(ip0, left, d, s, count, 0).text;
      gen = (live) => dshift(ip0, left, d, s, count, live);
    } else if (op2 === 0x31) {
      // RDTSC: MIRAGE's time stamp is cpu.cycles, the instructions retired before this one.
      R.text = 'rdtsc'; R.io = true;
      gen = () => ({ c: 'rc_ic=ic+ICK;d0=fmod(rc_ic,4294967296.0);ax=(int)fmod(d0,65536.0);axh=(int)floor(d0/65536.0);d0=floor(rc_ic/4294967296.0);dx=(int)fmod(d0,65536.0);dxh=(int)floor(d0/65536.0);' });
    } else if (op2 === 0xa3 || op2 === 0xab || op2 === 0xb3 || op2 === 0xbb || op2 === 0xba) {
      // BT/BTS/BTR/BTC: CF is the bit; OF SF AF PF are undefined (a read is refused), ZF kept.
      const mr = modrm();
      let kind, bit;
      if (op2 === 0xba) { if (mr.reg < 4) refuse(ip0, `0F BA /${mr.reg}`); kind = mr.reg - 4; bit = b8(); }
      else { kind = { 0xa3: 0, 0xab: 1, 0xb3: 2, 0xbb: 3 }[op2]; bit = R16[mr.reg]; }
      const nm = ['bt', 'bts', 'btr', 'btc'][kind];
      R.text = `${nm} ${mr.isReg ? R16[mr.rm] : mr.text},${typeof bit === 'number' ? bit : bit}`;
      const upd = (v, b) => [null, `(${v})|(1<<${b})`, `(${v})&~(1<<${b})`, `(${v})^(1<<${b})`][kind];
      gen = () => {
        let c;
        if (mr.isReg) {
          const r = R16[mr.rm];
          c = `t1=(${bit})&15;fC=(${r}>>t1)&1;${kind ? `${r}=(${upd(r, 't1')})&0xffff;` : ''}`;
        } else if (typeof bit === 'number') {
          const k = bit & 15;
          c = `ta=${segb(mr.seg)}+${mr.plus(k >> 3)};fC=(MEM[ta]>>${k & 7})&1;${kind ? `MEM[ta]=(${upd('MEM[ta]', k & 7)})&0xff;` : ''}`;
        } else {
          c = `t1=${sx16(bit)};ta=${segb(mr.seg)}+((${mr.ea}+(t1>>3))&0xffff);t1&=7;fC=(MEM[ta]>>t1)&1;${kind ? `MEM[ta]=(${upd('MEM[ta]', 't1')})&0xff;` : ''}`;
        }
        return { c, def: CF | OF | SF | AF | PF, undef: OF | SF | AF | PF };
      };
    } else if (op2 === 0xc0 || op2 === 0xc1) {
      const w = op2 & 1 ? 16 : 8; const mr = modrm(); const d = operand(mr, w), r = regOp(mr.reg, w);
      R.text = `xadd ${d.text},${r.text}`;
      gen = (live) => { const a = alu(0, w, { ...exprOp('t4'), set: () => '' }, exprOp('t5'), live); return { c: `${d.pre}t4=${d.get};t5=${r.get};${a.c}${r.set('t4')}${d.set(`(t4+t5)&${w === 8 ? 0xff : 0xffff}`)}`, def: ALL }; };
    } else if (op2 === 0xbc || op2 === 0xbd) {
      // BSF/BSR: ZF says the source was zero, and then the destination is kept (as MIRAGE and the
      // hardware do); the other flags are undefined.
      const mr = modrm(); const s = operand(mr, 16); const fwd = op2 === 0xbc;
      R.text = `${fwd ? 'bsf' : 'bsr'} ${R16[mr.reg]},${s.text}`;
      gen = () => ({ c: `${s.pre}t0=${s.get};fZ=(t0==0);if(t0){t1=${fwd ? '0;while(!((t0>>t1)&1))t1++' : '15;while(!((t0>>t1)&1))t1--'};${R16[mr.reg]}=t1;}`, def: ZF | CF | OF | SF | AF | PF, undef: CF | OF | SF | AF | PF });
    } else if (op2 === 0xaf) {
      const mr = modrm(); const s = operand(mr, 16);
      R.text = `imul ${R16[mr.reg]},${s.text}`;
      gen = (live) => ({ c: `${s.pre}t2=${sx16(s.get)}*${sx16(R16[mr.reg])};${R16[mr.reg]}=t2&0xffff;${live & (CF | OF) ? 'fC=fO=(t2!=((t2<<16)>>16));' : ''}${mulFlags('t2&0xffff', 16, live)}`, def: CF | OF | MULF });
    } else if (op2 === 0xb6 || op2 === 0xb7 || op2 === 0xbe || op2 === 0xbf) {
      const mr = modrm(); const w = op2 & 1 ? 16 : 8; const s = operand(mr, w);
      R.text = `mov${op2 < 0xb8 ? 'zx' : 'sx'} ${R16[mr.reg]},${s.text}`;
      gen = () => ({ c: `${s.pre}${R16[mr.reg]}=${op2 < 0xb8 || w === 16 ? s.get : `${sx8(s.get)}&0xffff`};` });
    } else if (op2 === 0xb2 || op2 === 0xb4 || op2 === 0xb5) {
      const mr = modrm(); if (mr.isReg) refuse(ip0, 'lss/lfs/lgs with a register operand');
      const sr = { 0xb2: 2, 0xb4: 4, 0xb5: 5 }[op2];
      R.text = `l${SREG[sr]} ${R16[mr.reg]},${mr.text}`;
      gen = () => ({ c: `t0=RW(${segb(mr.seg)}+${mr.ea});${SREG[sr]}=RW(${segb(mr.seg)}+${mr.plus(2)});${SREG[sr]}b=${SREG[sr]}<<4;${R16[mr.reg]}=t0;` });
    } else refuse(ip0, `0F ${hex(op2, 2)}`);
  } else if (op === 0x80 || op === 0x81 || op === 0x82 || op === 0x83) {
    const w = op === 0x81 || op === 0x83 ? 16 : 8; const mr = modrm(); const d = operand(mr, w);
    const v = op === 0x81 ? i16() : op === 0x83 ? si8() : i8();
    R.text = `${ALUN[mr.reg]} ${d.text},${fmtI(v)}`;
    gen = (live) => alu(mr.reg, w, d, immOp(v), live);
  } else if (op === 0x84 || op === 0x85 || op === 0xa8 || op === 0xa9) {
    const w = op & 1 ? 16 : 8; let d, s;
    if (op < 0xa8) { const mr = modrm(); d = operand(mr, w); s = regOp(mr.reg, w); } else { d = regOp(0, w); s = immOp(w === 8 ? i8() : i16()); }
    R.text = `test ${d.text},${s.text}`;
    gen = (live) => alu(8, w, d, s, live);
  } else if (op === 0x86 || op === 0x87) {
    const w = op & 1 ? 16 : 8; const mr = modrm(); const a = operand(mr, w), b = regOp(mr.reg, w);
    R.text = `xchg ${a.text},${b.text}`;
    gen = () => ({ c: `${a.pre}t0=${a.get};t1=${b.get};${a.set('t1')}${b.set('t0')}` });
  } else if (op >= 0x88 && op <= 0x8b) {
    const w = op & 1 ? 16 : 8; const mr = modrm(); const rm = operand(mr, w), rg = regOp(mr.reg, w);
    const [d, s] = op & 2 ? [rg, rm] : [rm, rg];
    R.text = `mov ${d.text},${s.text}`;
    if (op === 0x8b && !mr.isReg && mr.base !== undefined) R.mem = { seg: mr.seg, base: mr.base, disp: mr.disp };   // (a word loaded: tableTargets)
    gen = () => ({ c: rm.pre + d.set(s.get) });
  } else if (op === 0x8c) {
    const mr = modrm(); const d = operand(mr, 16); R.text = `mov ${d.text},${SREG[mr.reg]}`;
    gen = () => ({ c: d.pre + d.set(SREG[mr.reg]) });
  } else if (op === 0x8e) {
    const mr = modrm(); const s = operand(mr, 16); R.text = `mov ${SREG[mr.reg]},${s.text}`;
    if (mr.reg === 1) refuse(ip0, 'mov cs');
    gen = () => ({ c: `${s.pre}${SREG[mr.reg]}=${s.get};${SREG[mr.reg]}b=${SREG[mr.reg]}<<4;` });
  } else if (op === 0x8d) {
    const mr = modrm(); if (mr.isReg) refuse(ip0, 'lea with a register operand');
    R.text = `lea ${R16[mr.reg]},${mr.text}`;
    gen = () => ({ c: `${R16[mr.reg]}=${mr.ea}${/^-?\d+$/.test(mr.ea) ? '&0xffff' : ''};` });
  } else if (op === 0x8f) {
    const mr = modrm(); if (mr.reg) refuse(ip0, `8F /${mr.reg}`);
    const d = operand(mr, 16); R.text = `pop ${d.text}`;
    // The address is computed with SP already incremented (SDM POP).
    gen = () => ({ c: `t0=RW(ssb+sp);sp=(sp+2)&0xffff;${d.pre}${d.set('t0')}` });
  } else if (op === 0x90) {
    R.text = 'nop'; gen = () => ({ c: '' });
  } else if (op >= 0x91 && op <= 0x97) {
    const r = R16[op & 7]; R.text = `xchg ax,${r}`;
    gen = () => ({ c: `t0=ax;ax=${r};${r}=t0;` });
  } else if (op === 0x98) {
    R.text = 'cbw'; gen = () => ({ c: 'ax=(ax<<24>>24)&0xffff;' });
  } else if (op === 0x99) {
    R.text = 'cwd'; gen = () => ({ c: 'dx=(ax&0x8000)?0xffff:0;' });
  } else if (op === 0x9b) {
    R.text = 'fwait'; gen = () => ({ c: '' });
  } else if (op === 0x9c) {
    // The flags word: the arithmetic flags, and the rest as the program found them (IF, bit 1).
    // IF is followed (fI: CLI, STI, POPF, IRET); DF statically (`df`, translateCom's forward pass).
    R.text = 'pushf'; R.use = ALL;
    gen = (live, t, df) => ({ c: push16(`(fO<<11)|(fS<<7)|(fZ<<6)|(fA<<4)|(fP<<2)|fC|(fI<<9)|${df === -1 ? '(fD<<10)|' : ''}${(entryFlags & ~ALL & ~0x600 & 0xffff) | (df === 1 ? 0x400 : 0)}`), use: ALL });
  } else if (op === 0x9d) {
    R.text = 'popf';
    gen = () => ({ c: `t0=RW(ssb+sp);sp=(sp+2)&0xffff;if(t0&0x100){printf("${hex(ip0)}: popf sets TF\\n");return 5;}fD=(t0>>10)&1;fC=t0&1;fP=(t0>>2)&1;fA=(t0>>4)&1;fZ=(t0>>6)&1;fS=(t0>>7)&1;fO=(t0>>11)&1;fI=(t0>>9)&1;`, def: ALL });
  } else if (op === 0x9e) {
    R.text = 'sahf';
    gen = (live) => ({ c: (live & CF ? 'fC=(ax>>8)&1;' : '') + (live & PF ? 'fP=(ax>>10)&1;' : '') + (live & AF ? 'fA=(ax>>12)&1;' : '') + (live & ZF ? 'fZ=(ax>>14)&1;' : '') + (live & SF ? 'fS=ax>>15;' : ''), def: CF | PF | AF | ZF | SF });
  } else if (op === 0x9f) {
    R.text = 'lahf';
    gen = () => ({ c: 'ax=(ax&0xff)|((fS<<7|fZ<<6|fA<<4|fP<<2|2|fC)<<8);', use: CF | PF | AF | ZF | SF });
  } else if (op >= 0xa0 && op <= 0xa3) {
    const w = op & 1 ? 16 : 8, a = w16(), s = I.seg ?? 3;
    const mem = w === 8 ? `MEM[${segb(s)}+${a}]` : `RW(${segb(s)}+${a})`;
    R.text = op < 0xa2 ? `mov ${w === 8 ? 'al' : 'ax'},[${hex(a)}]` : `mov [${hex(a)}],${w === 8 ? 'al' : 'ax'}`;
    gen = () => ({ c: op < 0xa2 ? (w === 8 ? r8set(0, mem) : `ax=${mem};`) : `${mem}=${w === 8 ? '(ax&0xff)' : 'ax'};` });
  } else if ([0xa4, 0xa5, 0xaa, 0xab, 0xac, 0xad, 0x6e, 0x6f].includes(op)) {
    // String moves. DF is known statically (the forward pass of translateCom); `df` is its value here.
    const w = op & 1 ? 16 : 8, n = w / 8, src = segb(I.seg ?? 3);
    const name = { 0xa4: 'movs', 0xaa: 'stos', 0xac: 'lods', 0x6e: 'outs' }[op & 0xfe] + (w === 8 ? 'b' : 'w');
    R.text = (I.rep ? 'rep ' : '') + (I.seg !== null && I.seg !== 3 ? `${SREG[I.seg]} ` : '') + name;
    R.string = true;
    const RD = w === 8 ? 'MEM' : 'RW';
    const oneOf = (df) => {
      const st = (r) => adv(r, n, df);
      return {
        movs: `${RD}[esb+di]=${RD}[${src}+si];${st('si')}${st('di')}`,
        stos: `${RD}[esb+di]=${w === 8 ? '(ax&0xff)' : 'ax'};${st('di')}`,
        lods: `${w === 8 ? r8set(0, `MEM[${src}+si]`) : `ax=RW(${src}+si);`}${st('si')}`,
        outs: `${w === 8 ? `rc_outp(dx,MEM[${src}+si]);` : `t0=RW(${src}+si);rc_outp(dx,t0&0xff);rc_outp(dx+1,t0>>8);`}${st('si')}`,
      }[name.slice(0, 4)].replace(/RW\[([^\]]+)\]/g, 'RW($1)');
    };
    if (!I.rep) gen = (l, t, df) => ({ c: oneOf(df) });
    else if (name.startsWith('lods')) refuse(ip0, 'rep lods');
    else if (name === 'movsw' || name === 'movsb') {
      // A fast path when neither index wraps and the copy cannot read what it wrote (memmove agrees
      // with the word-by-word copy then); the word-by-word loop otherwise, and always when DF=1.
      gen = (l, t, df) => ({ c: df ? `while(cx){${oneOf(df)}cx=cx-1;}`
        : `if(cx){t0=cx*${n};if(si+t0<=0x10000&&di+t0<=0x10000&&(esb+di<=${src}+si||esb+di>=${src}+si+t0)&&RC_NOVGA(esb+di,t0)&&RC_NOVGA(${src}+si,t0)){memmove(MEM+esb+di,MEM+${src}+si,t0);si=(si+t0)&0xffff;di=(di+t0)&0xffff;cx=0;}else{do{${oneOf(0)}cx=cx-1;}while(cx);}}` });
    } else if (name === 'stosb') {
      gen = (l, t, df) => ({ c: df ? `while(cx){${oneOf(df)}cx=cx-1;}` : `if(cx){if(di+cx<=0x10000&&RC_NOVGA(esb+di,cx)){memset(MEM+esb+di,ax&0xff,cx);di=(di+cx)&0xffff;cx=0;}else{do{${oneOf(0)}cx=cx-1;}while(cx);}}` });
    } else gen = (l, t, df) => ({ c: `while(cx){${oneOf(df)}cx=cx-1;}` });
  } else if ([0xa6, 0xa7, 0xae, 0xaf].includes(op)) {
    // CMPS/SCAS: a compare (SUB's flags), the index(es) stepped; REPE/REPNE stop on ZF.
    const w = op & 1 ? 16 : 8, n = w / 8, src = segb(I.seg ?? 3);
    const scas = op >= 0xae;
    const name = (scas ? 'scas' : 'cmps') + (w === 8 ? 'b' : 'w');
    R.text = (I.rep ? (I.rep === 0xf3 ? 'repe ' : 'repne ') : '') + name;
    R.string = true;
    const RDf = (a) => (w === 8 ? `MEM[${a}]` : `RW(${a})`);
    const a = scas ? (w === 8 ? '(ax&0xff)' : 'ax') : RDf(`${src}+si`);
    const b = RDf('esb+di');
    const step = (df) => `${scas ? '' : adv('si', n, df)}${adv('di', n, df)}`;
    if (!I.rep) gen = (live, t, df) => { const r = alu(7, w, exprOp('t4'), exprOp('t5'), live); return { c: `t4=${a};t5=${b};${step(df)}${r.c}`, def: ALL }; };
    else {
      gen = (live, t, df) => {
        const r = alu(7, w, exprOp('t4'), exprOp('t5'), live | ZF);
        return { c: `while(cx){t4=${a};t5=${b};${step(df)}cx=cx-1;${r.c}if(${I.rep === 0xf3 ? '!fZ' : 'fZ'})break;}`, def: 0, maybe: ALL };
      };
    }
  } else if (op >= 0xb0 && op <= 0xb7) {
    const v = i8(); R.text = `mov ${R8N[op & 7]},${fmtI(v)}`;
    gen = () => ({ c: r8set(op & 7, v) });
  } else if (op >= 0xb8 && op <= 0xbf) {
    const v = i16(); R.text = `mov ${R16[op & 7]},${fmtI(v)}`;
    gen = () => ({ c: `${R16[op & 7]}=${v};` });
  } else if (op === 0xc0 || op === 0xc1 || op === 0xd0 || op === 0xd1 || op === 0xd2 || op === 0xd3) {
    const w = op & 1 ? 16 : 8; const mr = modrm(); const d = operand(mr, w);
    const count = op <= 0xc1 ? b8() : op <= 0xd1 ? 1 : 'cl';
    R.text = shift(ip0, mr.reg, w, d, count, 0, opts.optimisticShift).text;
    gen = (live) => shift(ip0, mr.reg, w, d, count, live, opts.optimisticShift);
  } else if (op === 0xc2 || op === 0xc3) {
    R.imm = op === 0xc2 ? w16() : 0;
    R.text = op === 0xc2 ? `ret ${R.imm}` : 'ret'; R.kind = 'ret';
  } else if (op === 0xc4 || op === 0xc5) {
    const mr = modrm(); if (mr.isReg) refuse(ip0, `${op === 0xc4 ? 'les' : 'lds'} with a register operand`);
    const sr = op === 0xc4 ? 0 : 3;
    R.text = `l${SREG[sr]} ${R16[mr.reg]},${mr.text}`;
    gen = () => ({ c: `t0=RW(${segb(mr.seg)}+${mr.ea});${SREG[sr]}=RW(${segb(mr.seg)}+${mr.plus(2)});${SREG[sr]}b=${SREG[sr]}<<4;${R16[mr.reg]}=t0;` });
  } else if (op === 0xc6 || op === 0xc7) {
    const w = op & 1 ? 16 : 8; const mr = modrm(); const d = operand(mr, w); const v = w === 8 ? i8() : i16();
    R.text = `mov ${d.text},${fmtI(v)}`;
    gen = () => ({ c: d.pre + d.set(v) });
  } else if (op === 0xc8) {
    // ENTER imm16, 0 (omniscent's routines): BP pushed, BP the frame, SP lowered by the locals' size. A
    // nesting level copies the enclosing frames' pointers: not modelled.
    const size = w16(), level = b8() & 31; R.text = `enter ${size},${level}`;
    if (level) refuse(ip0, `enter with nesting level ${level}`);
    gen = () => ({ c: `${push16('bp')}bp=sp;sp=(sp-${size})&0xffff;` });
  } else if (op === 0xc9) {
    R.text = 'leave'; gen = () => ({ c: `sp=bp;${pop16('bp')}` });
  } else if (op === 0xcf) {
    R.text = 'iret'; R.kind = 'iret';
  } else if (op === 0x9a) {
    const off = w16(), sg = w16(); R.text = `call ${hex(sg)}:${hex(off)}`; R.kind = 'callfar'; R.far = { seg: sg, off };
  } else if (op === 0xca || op === 0xcb) {
    R.imm = op === 0xca ? w16() : 0;
    R.text = op === 0xca ? `retf ${R.imm}` : 'retf'; R.kind = 'retf';
  } else if (op === 0xea) {
    const off = w16(), sg = w16(); R.text = `jmp ${hex(sg)}:${hex(off)}`; R.kind = 'jmpfar'; R.far = { seg: sg, off };
  } else if (op === 0xcd) {
    const n = b8(); R.text = `int 0x${n.toString(16)}`;
    if (n === 0x20) R.kind = 'exit';
    else if (n === 0x21 && ((m[(ip0 - 2) & 0xffff] === 0xb4 && m[(ip0 - 1) & 0xffff] === 0x4c) || (m[(ip0 - 3) & 0xffff] === 0xb8 && m[(ip0 - 1) & 0xffff] === 0x4c))) {
      // MOV AH,4Ch (or AX,4Cxx) just before: the program's exit, with nothing after it to translate --
      // checked at run time, since a jump could land on the INT itself.
      R.kind = 'exit21';
    } else if (opts.platform?.iret?.[n]) {
      // A vector at a bare IRET in MIRAGE's ROM, no service behind it (no mouse driver: INT 33h): the
      // INT pushes FLAGS, CS and IP, the IRET (an instruction of its own) pops them. A vector the
      // program moved since stops the C.
      const v = opts.platform.iret[n];
      gen = (live, t, df) => ({ c: `if(RW(${n * 4})!=${v[0]}||RW(${n * 4 + 2})!=${v[1]}){printf("${opts.where ?? ''}${hex(ip0)}: int ${hex(n, 2)}h, its vector moved\\n");return 3;}`
        + push16(`(fO<<11)|(fS<<7)|(fZ<<6)|(fA<<4)|(fP<<2)|fC|(fI<<9)|${df === -1 ? '(fD<<10)|' : ''}${(entryFlags & ~ALL & ~0x600 & 0xffff) | (df === 1 ? 0x400 : 0)}`)
        + push16('cs') + push16(`${(ip0 + 2) & 0xffff}`) + 'sp=(sp+6)&0xffff;ic+=1;', use: ALL });
    } else if (n === 0x15) {
      // The BIOS's wait (AH=86h, CX:DX microseconds), as MIRAGE has it (src/bios.js): the count moves on
      // by that long at the PIT's rate, the timer's ticks then come due; CF clear. Other services: not.
      R.io = true;
      gen = () => ({ c: `if((ax>>8)!=0x86){printf("${hex(ip0)}: int 15h ax=%04x not modelled\\n",ax);return 3;}ic+=((double)cx*65536+dx)*(RC_PITBASE*1.193182/65536);fC=0;`, def: CF });
    } else if (n === 0x10 || n === 0x12 || n === 0x16 || n === 0x21 || ((n === 0x13 || n === 0x11 || n === 0x1a) && opts.game)) {
      // Through the platform layer (rc.h rc_bios), every register in and out. INT 16h reports a key
      // in ZF (it sets or keeps it: a use and a definition); INT 10h's flags are not modelled -- an
      // INT that neither uses nor defines them, so a flag read after it comes from before it. INT
      // 21h AH=4Ch is the program's exit; its other services report in CF (src/dos.js ok/err), which
      // goes in and comes back (one that does not touch it leaves it) -- in a game (opts.game), whose
      // files report errors there; an intro's INT 21h passes its flags through. A game's INT 13h (the
      // disk BIOS, no drive attached) reports in CF too, and so does a game's INT 1Ah (the BIOS's clock:
      // its tick count, which the ticks delivered to the C move -- biosTick); INT 11h is the equipment word.
      R.io = n === 0x16;
      const cf = (n === 0x21 || n === 0x13 || n === 0x1a) && !!opts.game;
      gen = () => ({ c: `${n === 0x21 ? 'if((ax>>8)==0x4c){rc_ic=ic+ICK+1;rc_end();}' : ''}rg.ax=ax;rg.bx=bx;rg.cx=cx;rg.dx=dx;rg.si=si;rg.di=di;rg.bp=bp;rg.es=es;rg.ds=ds;rg.flags=${n === 0x16 ? 'fZ<<6' : cf ? 'fC' : '0'};`
        + `${n === 0x16 ? 'rc_ic=ic+ICK;if(rc_guard(RC_CSB))return 4;' : ''}if((t0=rc_bios(0x${n.toString(16)},&rg))){printf("${opts.where ?? ''}${hex(ip0)}: int ${hex(n, 2)}h ax=%04x not modelled\\n",ax);return 3;}` + `${n === 0x16 ? 'ic+=rc_waited;rc_waited=0;' : ''}`
        + `ax=rg.ax;bx=rg.bx;cx=rg.cx;dx=rg.dx;si=rg.si;di=rg.di;bp=rg.bp;${n === 0x10 || n === 0x21 ? 'es=rg.es;esb=es<<4;' : ''}${n === 0x16 ? 'fZ=(rg.flags>>6)&1;' : cf ? 'fC=rg.flags&1;' : ''}`,
        use: n === 0x16 ? ZF : cf ? CF : 0, def: cf ? CF : 0 });
    } else refuse(ip0, `int 0x${n.toString(16)}`);
  } else if (op === 0xd4 || op === 0xd5) {
    const v = b8(); R.text = `${op === 0xd4 ? 'aam' : 'aad'} ${v}`;
    if (op === 0xd4 && v === 0) refuse(ip0, 'aam 0 (divide error)');
    gen = (live) => ({ c: (op === 0xd4 ? `t0=ax&0xff;t2=t0%${v};ax=((t0/${v})<<8)|t2;` : `t2=((ax&0xff)+(ax>>8)*${v})&0xff;ax=t2;`) + szp('t2', 8, live),
      def: ZF | SF | PF, undef: CF | OF | AF });
  } else if (op === 0xd6) {
    R.text = 'salc'; gen = () => ({ c: r8set(0, 'fC?0xff:0'), use: CF });
  } else if (op === 0xd7) {
    const s = segb(I.seg ?? 3); R.text = 'xlat';
    gen = () => ({ c: r8set(0, `MEM[${s}+((bx+(ax&0xff))&0xffff)]`) });
  } else if (op >= 0xe0 && op <= 0xe3) {
    const rel = s8(); const t = (end() + rel) & 0xffff;
    const nm = ['loopnz', 'loopz', 'loop', 'jcxz'][op - 0xe0];
    R.text = `${nm} ${hex(t)}`; R.kind = op === 0xe3 ? 'jcxz' : 'loop'; R.target = t;
    R.cond = ['(cx&&!fZ)', '(cx&&fZ)', 'cx', '!cx'][op - 0xe0];
    if (op < 0xe2) R.use = ZF;
  } else if (op === 0xe4 || op === 0xec || op === 0xe5 || op === 0xed) {
    const w = op & 1 ? 16 : 8;
    const port = op < 0xe8 ? `${b8()}` : 'dx'; R.text = `in ${w === 8 ? 'al' : 'ax'},${op < 0xe8 ? '0x' + (+port).toString(16) : 'dx'}`; R.io = true;
    const frame = port === 'dx' ? 'if(dx==0x60&&rc_guard(RC_CSB))return 4;' : +port === 0x60 ? 'if(rc_guard(RC_CSB))return 4;' : '';
    gen = () => ({ c: `rc_ic=ic+ICK;${frame}${w === 8 ? r8set(0, `rc_inp(${port})`) : `ax=rc_inw(${port});`}` });
  } else if (op === 0xe6 || op === 0xee || op === 0xe7 || op === 0xef) {
    const w = op & 1 ? 16 : 8;
    const port = op < 0xe8 ? `${b8()}` : 'dx'; R.text = `out ${op < 0xe8 ? '0x' + (+port).toString(16) : 'dx'},${w === 8 ? 'al' : 'ax'}`;
    // A word OUT is the two bytes to the port and the next (MIRAGE's port table: the 16-bit write of
    // 3C8h is index then data).
    // (the count, for a write that reads the clock: the PIT's, channel 2's load and GATE)
    const pit = port === 'dx' || +port === 0x40 || +port === 0x42 || +port === 0x43 || +port === 0x61 ? 'rc_ic=ic+ICK;' : '';
    gen = () => ({ c: pit + (w === 8 ? `rc_outp(${port},ax&0xff);` : `rc_outp(${port},ax&0xff);rc_outp((${port})+1,ax>>8);`) });
  } else if (op === 0xe8) {
    const rel = (w16() << 16) >> 16; const t = (end() + rel) & 0xffff;
    R.text = `call ${hex(t)}`; R.kind = 'call'; R.target = t;
  } else if (op === 0xeb && (R.vd = volDisp())) {
    R.text = `jmp [${R.vd.targets.map((t) => hex(t)).join('|')}] (its displacement rewritten)`; R.kind = I.volOp ? 'jccv' : 'jmpv';
    if (I.volOp) { R.use = CF | PF | ZF | SF | OF; R.cond = `rc_jcc(MEM[csb+${ip0}],fC,fP,fZ,fS,fO)`; }
  } else if (op === 0xe9 || op === 0xeb) {
    const rel = op === 0xe9 ? (w16() << 16) >> 16 : s8(); const t = (end() + rel) & 0xffff;
    R.text = `jmp ${hex(t)}`; R.kind = 'jmp'; R.target = t;
    // A short JMP the program may turn into a Jcc (qblove: EB -> 7D, a JGE): a conditional branch whose
    // condition is read from the code, always true while the byte is EB.
    if (I.volOp) { R.text = `j?? ${hex(t)} (its opcode rewritten: jmp now)`; R.kind = 'jcc'; R.use = CF | PF | ZF | SF | OF; R.cond = `rc_jcc(MEM[csb+${ip0}],fC,fP,fZ,fS,fO)`; }
  } else if (op === 0xf5) {
    R.text = 'cmc'; gen = () => ({ c: 'fC^=1;', use: CF, def: CF });
  } else if (op === 0xf6 || op === 0xf7) {
    const w = op & 1 ? 16 : 8; const mr = modrm(); const d = operand(mr, w);
    const name = ['test', 'test', 'not', 'neg', 'mul', 'imul', 'div', 'idiv'][mr.reg];
    if (mr.reg <= 1) {
      const v = w === 8 ? i8() : i16(); R.text = `test ${d.text},${fmtI(v)}`;
      gen = (live) => alu(8, w, d, immOp(v), live);
    } else if (mr.reg === 2) {
      R.text = `not ${d.text}`; gen = () => ({ c: d.pre + d.set(`(~${d.get})&${w === 8 ? 0xff : 0xffff}`) });
    } else if (mr.reg === 3) {
      R.text = `neg ${d.text}`;
      gen = (live) => {
        let c = d.pre + `t0=${d.get};t2=(-t0)&${w === 8 ? 0xff : 0xffff};`;
        if (live & CF) c += 'fC=(t0!=0);';
        if (live & OF) c += `fO=(t0==${w === 8 ? 0x80 : 0x8000});`;
        if (live & AF) c += 'fA=((t0^t2)>>4)&1;';
        return { c: c + szp('t2', w, live) + d.set('t2'), def: ALL };
      };
    } else {
      R.text = `${name} ${d.text}`;
      const U = { def: CF | OF | MULF };
      if (mr.reg === 4 && w === 8) gen = (live) => ({ c: `${d.pre}ax=(ax&0xff)*${d.get};${live & (CF | OF) ? 'fC=fO=(ax>>8)!=0;' : ''}${mulFlags('ax&0xff', 8, live)}`, ...U });
      else if (mr.reg === 4) gen = (live) => ({ c: `${d.pre}ux=(unsigned)ax*(unsigned)${d.get};ax=ux&0xffff;dx=ux>>16;${live & (CF | OF) ? 'fC=fO=(dx!=0);' : ''}${mulFlags('ax', 16, live)}`, ...U });
      else if (mr.reg === 5 && w === 8) gen = (live) => ({ c: `${d.pre}t2=${sx8('ax')}*${sx8(d.get)};ax=t2&0xffff;${live & (CF | OF) ? 'fC=fO=(t2!=((t2<<24)>>24));' : ''}${mulFlags('ax&0xff', 8, live)}`, ...U });
      else if (mr.reg === 5) gen = (live) => ({ c: `${d.pre}t2=${sx16('ax')}*${sx16(d.get)};ax=t2&0xffff;dx=(t2>>16)&0xffff;${live & (CF | OF) ? 'fC=fO=(t2!=((t2<<16)>>16));' : ''}${mulFlags('ax', 16, live)}`, ...U });
      // DIV/IDIV: a quotient that does not fit, or a zero divisor, is #DE -- MIRAGE would run the
      // program's INT 0; the C stops instead (exit 5). The flags, undefined in Intel's manual, are left
      // as they were: MIRAGE's (src/cpu.js div8..idiv32), the oracle's.
      else if (mr.reg === 6 && w === 8) gen = () => ({ c: `${d.pre}t1=${d.get};if(!t1||ax/t1>0xff)${de(ip0)}t0=ax/t1;ax=t0|((ax%t1)<<8);`, def: 0, undef: 0 });
      else if (mr.reg === 6) gen = () => ({ c: `${d.pre}t1=${d.get};ux=((unsigned)dx<<16)|ax;if(!t1||ux/t1>0xffff)${de(ip0)}ax=ux/t1;dx=ux%t1;`, def: 0, undef: 0 });
      else if (w === 8) gen = () => ({ c: `${d.pre}t1=${sx8(d.get)};t3=${sx16('ax')};if(!t1)${de(ip0)}t0=t3/t1;if(t0>127||t0<-128)${de(ip0)}ax=(t0&0xff)|((t3%t1)&0xff)<<8;`, def: 0, undef: 0 });
      else gen = () => ({ c: `${d.pre}t1=${sx16(d.get)};t3=(int)(((unsigned)dx<<16)|ax);if(!t1||(t1==-1&&t3==(int)0x80000000u))${de(ip0)}t0=t3/t1;if(t0>32767||t0<-32768)${de(ip0)}ax=t0&0xffff;dx=(t3%t1)&0xffff;`, def: 0, undef: 0 });
    }
  } else if (op === 0xfe || op === 0xff) {
    const w = op === 0xfe ? 8 : 16; const mr = modrm();
    if (mr.reg === 6 && w === 16) {
      const d = operand(mr, 16); R.text = `push ${d.text}`;
      gen = () => ({ c: `${d.pre}t0=${d.get};${push16('t0')}` });
    } else if ((mr.reg === 3 || mr.reg === 5) && w === 16 && !mr.isReg && opts.profile) {
      // CALL FAR through memory: to the functions the profile saw it reach (translateCom callmf). JMP
      // FAR through memory: a function's return to its caller (translateCom jmpmf).
      R.text = `${mr.reg === 3 ? 'call' : 'jmp'} far ${mr.text}`; R.kind = mr.reg === 3 ? 'callmf' : 'jmpmf';
      R.targetCode = `t0=RW(${segb(mr.seg)}+${mr.ea});t1=RW(${segb(mr.seg)}+${mr.plus(2)});`;
    } else if ((mr.reg === 4 || mr.reg === 2) && w === 16 && opts.profile) {
      // A JMP or CALL through a register or memory, in a program translated from a PROFILE (game.mjs):
      // its targets are the ones MIRAGE was seen to take there (translateCom), the C choosing by the
      // word it reads; one the profile did not see stops it (exit 6).
      const t = operand(mr, 16);
      R.text = `${mr.reg === 4 ? 'jmp' : 'call'} ${t.text}`; R.kind = mr.reg === 4 ? 'jmpi' : 'callm';
      R.targetCode = `${t.pre}t0=${t.get};`;
      R.via = mr.isReg ? { reg: R16[mr.rm] } : mr.base !== undefined ? { seg: mr.seg, base: mr.base, disp: mr.disp } : null;   // (tableTargets)
    } else if (mr.reg === 2 && w === 16 && mr.isReg) {
      // CALL through a register: its target found by translateCom (the register's constant value there).
      R.text = `call ${R16[mr.rm]}`; R.kind = 'calli'; R.reg = mr.rm;
    } else if (mr.reg > 1) refuse(ip0, `${hex(op, 2)} /${mr.reg} (${['', '', 'call', 'call far', 'jmp', 'jmp far', 'push', ''][mr.reg]} through a register or memory)`);
    else {
      const d = operand(mr, w);
      R.text = `${mr.reg ? 'dec' : 'inc'} ${d.text}`;
      gen = (live) => incdec(!mr.reg, d, w, live);
    }
  } else if (op === 0xf8 || op === 0xf9) {
    R.text = op === 0xf8 ? 'clc' : 'stc'; gen = () => ({ c: `fC=${op & 1};`, def: CF });
  } else if (op === 0xfa || op === 0xfb) {
    // IF, which says whether the timer's interrupt may come (translateCom: delivered at block heads).
    R.text = op === 0xfa ? 'cli' : 'sti'; R.sti = op === 0xfb; gen = () => ({ c: op === 0xfa ? 'fI=0;' : 'fI=1;' });
  } else if (op === 0xfc || op === 0xfd) {
    // DF is followed statically (translateCom), so CLD and STD cost nothing at run time.
    R.text = op === 0xfc ? 'cld' : 'std'; R.setDf = op & 1; gen = () => ({ c: `fD=${op & 1};` });
  } else if (op >= 0xd8 && op <= 0xdf) {
    return fpuInsn(m, ip0, I, end, modrm, R);
  } else if (op === 0xf4) {
    // HLT, as headless MIRAGE takes it (src/machine.js runSlice, tools/recomp/oracle.mjs): the count on
    // to the next tick's (rc_htn), the tick served -- the BIOS's: the clock in the BIOS data area -- and
    // the next one a reload on, or from now when more than eight late (serviceTimer). With the program's
    // own INT 8 or 1Ch the tick would run its code: not modelled; with IF clear MIRAGE halts for good.
    R.text = 'hlt'; R.io = true;
    gen = () => ({ c: `if(!fI||RW(0x22)!=0xf000||RW(0x72)!=0xf000){printf("${hex(ip0)}: hlt %s\\n",fI?"with a timer handler of its own":"with IF clear");return 5;}`
      + `if(rc_play){d0=rc_clk(ic+ICK+1);if(d0-rc_htn>8.0*RC_PITBASE)rc_htn=d0;rc_waitClk(ic,rc_htn);rc_htn+=RC_PITBASE;RL(0x46c)++;}`   // (playing: on the real clock)
      + `else{d0=ic+ICK+1;d1=d0<rc_htn?rc_htn:d0;if(d1-rc_htn>8.0*RC_PITBASE)rc_htn=d1;rc_htn+=RC_PITBASE;RL(0x46c)++;ic+=d1-d0;}` });
  } else refuse(ip0, `opcode ${hex(op, 2)}`);

  R.len = (end() - ip0) & 0xffff;
  if (I.volBytes.length) R.volBytes = I.volBytes;
  if (gen) {
    const probe = gen(0, 0);
    R.def = probe.def ?? R.def; R.undef = probe.undef ?? R.undef; R.use = probe.use ?? R.use; R.maybe = probe.maybe ?? R.maybe;
    R.gen = gen;
  }
  return R;
}

/**
 * The 66h-prefixed (32-bit operand) subset. A 32-bit register is its 16-bit local and a second local
 * for the upper half (axh..dih): 16-bit code never touches the upper halves, so it costs nothing
 * where it is not used. ESP is refused (the stack is SS:SP).
 */
const U32 = (v) => (typeof v === 'number' ? `${v}u` : v);          // a 32-bit immediate as C: a constant, or the code's own bytes
const H32 = (v) => (typeof v === 'number' ? `0x${v.toString(16)}` : 'imm@code');
const R32 = (r) => { if (r === 4) throw new Refused('esp'); return { get: `(((unsigned)${R16[r]}h<<16)|(unsigned)${R16[r]})`, set: (v) => `u0=${v};${R16[r]}=u0&0xffff;${R16[r]}h=u0>>16;`, text: `e${R16[r]}` }; };
function operand32(mr) {
  if (mr.isReg) return { pre: '', ...R32(mr.rm) };
  return { pre: `ta=${segb(mr.seg)}+${mr.ea};`, get: '((unsigned)RL(ta))', set: (v) => `RL(ta)=(int)(${v});`, text: `dword ${mr.text}`, mem: true };
}
function alu32(kind, d, s, live) {
  const store = kind !== 7 && kind !== 8;
  const opch = { 1: '|', 4: '&', 6: '^', 8: '&' }[kind];
  let c = d.pre + (s.pre && s.pre !== d.pre ? s.pre : '');
  const z = (r) => (live & ZF ? `fZ=(${r}==0);` : '') + (live & SF ? `fS=${r}>>31;` : '') + (live & PF ? `fP=PAR[${r}&0xff];` : '');
  if (opch) {
    c += `u2=${d.get}${opch}${s.get};${live & CF ? 'fC=0;' : ''}${live & OF ? 'fO=0;' : ''}${live & AF ? 'fA=0;' : ''}${z('u2')}`;
    return { c: c + (store ? d.set('u2') : ''), def: ALL };
  }
  const add = kind === 0 || kind === 2, cin = kind === 2 || kind === 3;
  c += `u0=${d.get};u1=${s.get};u2=u0${add ? '+' : '-'}u1${cin ? (add ? '+fC' : '-fC') : ''};`;
  if (live & CF) c += add ? (cin ? 'fC=(u2<u0||(fC&&u2==u0));' : 'fC=(u2<u0);') : (cin ? 'fC=(u0<u1||(fC&&u0==u1));' : 'fC=(u0<u1);');
  if (live & OF) c += add ? 'fO=((u0^u2)&(u1^u2))>>31;' : 'fO=((u0^u1)&(u0^u2))>>31;';
  if (live & AF) c += 'fA=((u0^u1^u2)>>4)&1;';
  c += z('u2');
  return { c: c + (store ? d.set('u2') : ''), def: ALL, undef: 0, use: cin ? CF : 0 };
}
function op32(m, ip0, I, end, modrm, R, { b8, s8, i32, espHi = 0 }) {
  const op = I.op;
  let gen = null;
  try {
    if (op < 0x40 && (op & 7) < 6 && (op & 1)) {
      const kind = op >> 3, form = op & 7;
      let d, s;
      if (form < 4) { const mr = modrm(); const rm = operand32(mr), rg = { pre: '', ...R32(mr.reg) }; [d, s] = form & 2 ? [rg, rm] : [rm, rg]; }
      else { d = { pre: '', ...R32(0) }; const v = i32(); s = { pre: '', get: U32(v), text: H32(v) }; }
      R.text = `${ALUN[kind]} ${d.text},${s.text}`;
      gen = (live) => alu32(kind, d, s, live);
    } else if (op === 0x81 || op === 0x83) {
      const mr = modrm(); const d = operand32(mr); const v = op === 0x81 ? i32() : (s8() >>> 0);
      R.text = `${ALUN[mr.reg]} ${d.text},${H32(v)}`;
      gen = (live) => alu32(mr.reg, d, { pre: '', get: U32(v) }, live);
    } else if (op === 0x89 || op === 0x8b) {
      const mr = modrm(); const rm = operand32(mr), rg = R32(mr.reg);
      R.text = op === 0x89 ? `mov ${rm.text},${rg.text}` : `mov ${rg.text},${rm.text}`;
      gen = () => ({ c: rm.pre + (op === 0x89 ? rm.set(rg.get) : rg.set(rm.get)) });
    } else if (op === 0x87) {
      const mr = modrm(); const rm = operand32(mr), rg = R32(mr.reg);
      R.text = `xchg ${rm.text},${rg.text}`;
      gen = () => ({ c: `${rm.pre}u1=${rm.get};u0=${rg.get};${rm.set('u0')}${rg.set('u1')}` });
    } else if (op >= 0xb8 && op <= 0xbf) {
      const v = i32(); const r = R32(op & 7); R.text = `mov ${r.text},${H32(v)}`;
      gen = () => ({ c: r.set(U32(v)) });
    } else if (op === 0xc7) {
      const mr = modrm(); const d = operand32(mr); const v = i32(); R.text = `mov ${d.text},${H32(v)}`;
      gen = () => ({ c: d.pre + d.set(U32(v)) });
    } else if (op >= 0x40 && op <= 0x4f) {
      const r = R32(op & 7), inc = op < 0x48; R.text = `${inc ? 'inc' : 'dec'} ${r.text}`;
      gen = (live) => {
        let c = `u0=${r.get};u2=u0${inc ? '+' : '-'}1u;`;
        if (live & OF) c += `fO=(u2==${inc ? '0x80000000u' : '0x7fffffffu'});`;
        if (live & AF) c += `fA=((u2&0xf)==${inc ? 0 : 0xf});`;
        if (live & ZF) c += 'fZ=(u2==0);';
        if (live & SF) c += 'fS=u2>>31;';
        if (live & PF) c += 'fP=PAR[u2&0xff];';
        return { c: c + r.set('u2'), def: OF | SF | ZF | AF | PF };
      };
    } else if (op >= 0x50 && op <= 0x57) {
      const r = R32(op & 7); R.text = `push ${r.text}`;
      gen = () => ({ c: `u0=${r.get};sp=(sp-4)&0xffff;RW(ssb+sp)=u0&0xffff;RW(ssb+((sp+2)&0xffff))=u0>>16;` });
    } else if (op === 0x60 || op === 0x61) {
      // PUSHAD, POPAD: the eight dwords, ESP's as it was before (its upper half the static one,
      // opts.espHi); POPAD skips it.
      const regs = [0, 1, 2, 3, 4, 5, 6, 7];
      const p32 = (e) => `u0=${e};sp=(sp-4)&0xffff;RW(ssb+sp)=u0&0xffff;RW(ssb+((sp+2)&0xffff))=u0>>16;`;
      const q32 = (r) => (r === 4 ? 'sp=(sp+4)&0xffff;' : `u1=RW(ssb+sp)|((unsigned)RW(ssb+((sp+2)&0xffff))<<16);sp=(sp+4)&0xffff;${R32(r).set('u1')}`);
      R.text = op === 0x60 ? 'pushad' : 'popad';
      gen = () => ({ c: op === 0x60 ? `t0=sp;${regs.map((r) => p32(r === 4 ? `(${(espHi << 16) >>> 0}u|(unsigned)t0)` : R32(r).get)).join('')}` : [...regs].reverse().map(q32).join('') });
    } else if (op >= 0x58 && op <= 0x5f) {
      const r = R32(op & 7); R.text = `pop ${r.text}`;
      gen = () => ({ c: `u1=RW(ssb+sp)|((unsigned)RW(ssb+((sp+2)&0xffff))<<16);sp=(sp+4)&0xffff;${r.set('u1')}` });
    } else if (op === 0x68) {
      const v = i32(); R.text = `push ${H32(v)}`;
      gen = () => ({ c: typeof v === 'number' ? `sp=(sp-4)&0xffff;RW(ssb+sp)=${v & 0xffff};RW(ssb+((sp+2)&0xffff))=${v >>> 16};` : `u0=${v};sp=(sp-4)&0xffff;RW(ssb+sp)=u0&0xffff;RW(ssb+((sp+2)&0xffff))=u0>>16;` });
    } else if (op === 0xc1 || op === 0xd1) {
      const mr = modrm(); const d = operand32(mr); const n = (op === 0xc1 ? b8() : 1) & 31;
      if (![0, 1, 4, 5, 7].includes(mr.reg)) refuse(ip0, `32-bit ${['rol', 'ror', 'rcl', 'rcr', '', '', 'sal'][mr.reg]}`);
      const nm = { 0: 'rol', 1: 'ror', 4: 'shl', 5: 'shr', 7: 'sar' }[mr.reg];
      R.text = `${nm} ${d.text},${n}`;
      gen = (live) => {
        if (!n) return { c: '' };
        let c = `${d.pre}u0=${d.get};`;
        if (mr.reg < 2) {
          c += mr.reg === 0 ? `u2=(u0<<${n})|(u0>>${32 - n});` : `u2=(u0>>${n})|(u0<<${32 - n});`;
          if (live & CF) c += mr.reg === 0 ? 'fC=u2&1;' : 'fC=u2>>31;';
          if (live & OF) c += mr.reg === 0 ? 'fO=(u2>>31)^(u2&1);' : 'fO=((u2>>31)^(u2>>30))&1;';
          return { c: c + d.set('u2'), def: CF | (n === 1 ? OF : 0), undef: n === 1 ? 0 : OF };
        }
        if (mr.reg === 4) c += `u2=u0<<${n};${live & CF ? `fC=(u0>>${32 - n})&1;` : ''}`;
        else if (mr.reg === 5) c += `u2=u0>>${n};${live & CF ? `fC=(u0>>${n - 1})&1;` : ''}`;
        else c += `u2=(unsigned)((int)u0>>${n});${live & CF ? `fC=((int)u0>>${n - 1})&1;` : ''}`;
        if (live & OF) c += mr.reg === 4 ? `fO=(u2>>31)^((u0>>${32 - n})&1);` : mr.reg === 5 ? 'fO=u0>>31;' : 'fO=0;';
        c += (live & ZF ? 'fZ=(u2==0);' : '') + (live & SF ? 'fS=u2>>31;' : '') + (live & PF ? 'fP=PAR[u2&0xff];' : '');
        return { c: c + d.set('u2'), def: CF | ZF | SF | PF | (n === 1 ? OF : 0), undef: AF | (n === 1 ? 0 : OF) };
      };
    } else if (op === 0x0f) {
      const op2 = b8();
      if (op2 === 0xb6 || op2 === 0xb7 || op2 === 0xbe || op2 === 0xbf) {
        const mr = modrm(); const w = op2 & 1 ? 16 : 8; const s = operand(mr, w); const r = R32(mr.reg);
        R.text = `mov${op2 < 0xb8 ? 'zx' : 'sx'} ${r.text},${s.text}`;
        gen = () => ({ c: s.pre + r.set(op2 < 0xb8 ? `(unsigned)${s.get}` : `(unsigned)${w === 8 ? sx8(s.get) : sx16(s.get)}`) });
      } else if (op2 === 0xa4 || op2 === 0xac) {
        const mr = modrm(); const d = operand32(mr), r = R32(mr.reg); const n = b8() & 31; const left = op2 === 0xa4;
        R.text = `${left ? 'shld' : 'shrd'} ${d.text},${r.text},${n}`;
        gen = (live) => {
          if (!n) return { c: '' };
          let c = `${d.pre}u0=${d.get};u1=${r.get};u2=${left ? `(u0<<${n})|(u1>>${32 - n})` : `(u0>>${n})|(u1<<${32 - n})`};`;
          if (live & CF) c += left ? `fC=(u0>>${32 - n})&1;` : `fC=(u0>>${n - 1})&1;`;
          if (live & OF) c += n === 1 ? 'fO=((u2^u0)>>31)&1;' : 'fO=0;';
          c += (live & ZF ? 'fZ=(u2==0);' : '') + (live & SF ? 'fS=u2>>31;' : '') + (live & PF ? 'fP=PAR[u2&0xff];' : '');
          return { c: c + d.set('u2'), def: CF | ZF | SF | PF | OF };
        };
      } else if (op2 === 0xaf) {
        const mr = modrm(); const s = operand32(mr), r = R32(mr.reg);
        R.text = `imul ${r.text},${s.text}`;
        gen = (live) => ({ c: `${s.pre}q0=(long long)(int)${s.get}*(long long)(int)${r.get};${r.set('(unsigned)q0')}${live & (CF | OF) ? 'fC=fO=(q0!=(long long)(int)q0);' : ''}${mulFlags('(unsigned)q0', 32, live)}`, def: CF | OF | MULF });
      } else refuse(ip0, `32-bit operand: 0F ${hex(op2, 2)}`);
    } else if (op === 0xf7) {
      // 32-bit NOT NEG MUL IMUL DIV IDIV, the 64-bit products and dividends in long long.
      const mr = modrm(); const d = operand32(mr); const eax = R32(0), edx = R32(2);
      const nm = ['test', 'test', 'not', 'neg', 'mul', 'imul', 'div', 'idiv'][mr.reg];
      R.text = `${nm} ${d.text}`;
      if (mr.reg <= 1) { const v = i32(); R.text += `,${H32(v)}`; gen = (live) => alu32(8, d, { pre: '', get: U32(v) }, live); }
      else if (mr.reg === 2) gen = () => ({ c: d.pre + d.set(`~${d.get}`) });
      else if (mr.reg === 3) gen = (live) => {
        let c = `${d.pre}u0=${d.get};u2=0u-u0;`;
        if (live & CF) c += 'fC=(u0!=0);';
        if (live & OF) c += 'fO=(u0==0x80000000u);';
        if (live & AF) c += 'fA=((u0^u2)>>4)&1;';
        c += (live & ZF ? 'fZ=(u2==0);' : '') + (live & SF ? 'fS=u2>>31;' : '') + (live & PF ? 'fP=PAR[u2&0xff];' : '');
        return { c: c + d.set('u2'), def: ALL };
      };
      else if (mr.reg === 4) gen = (live) => ({ c: `${d.pre}q1=(unsigned long long)${eax.get}*(unsigned long long)${d.get};${eax.set('(unsigned)q1')}${edx.set('(unsigned)(q1>>32)')}${live & (CF | OF) ? 'fC=fO=((q1>>32)!=0);' : ''}${mulFlags('(unsigned)q1', 32, live)}`, def: ALL });
      else if (mr.reg === 5) gen = (live) => ({ c: `${d.pre}q0=(long long)(int)${eax.get}*(long long)(int)${d.get};${eax.set('(unsigned)q0')}${edx.set('(unsigned)((unsigned long long)q0>>32)')}${live & (CF | OF) ? 'fC=fO=(q0!=(long long)(int)q0);' : ''}${mulFlags('(unsigned)q0', 32, live)}`, def: ALL });
      else if (mr.reg === 6) gen = () => ({ c: `${d.pre}u0=${d.get};q1=((unsigned long long)${edx.get}<<32)|${eax.get};if(!u0||q1/u0>0xffffffffull)${de(ip0)}u1=(unsigned)(q1/u0);u2=(unsigned)(q1%u0);${eax.set('u1')}${edx.set('u2')}`, def: 0, undef: 0 });
      else gen = () => ({ c: `${d.pre}q2=(long long)(int)${d.get};q0=(long long)(((unsigned long long)${edx.get}<<32)|${eax.get});if(!q2||(q2==-1&&q0==(-9223372036854775807LL-1)))${de(ip0)}q3=q0/q2;if(q3>2147483647LL||q3<-2147483648LL)${de(ip0)}${eax.set('(unsigned)q3')}${edx.set('(unsigned)(q0%q2)')}`, def: 0, undef: 0 });
    } else if (op === 0x69 || op === 0x6b) {
      const mr = modrm(); const s = operand32(mr), r = R32(mr.reg); const v = op === 0x69 ? i32() : (s8() >>> 0);
      R.text = `imul ${r.text},${s.text},${H32(v)}`;
      gen = (live) => ({ c: `${s.pre}q0=(long long)(int)${s.get}*(long long)(int)${U32(v)};${r.set('(unsigned)q0')}${live & (CF | OF) ? 'fC=fO=(q0!=(long long)(int)q0);' : ''}${mulFlags('(unsigned)q0', 32, live)}`, def: CF | OF | MULF });
    } else if (op === 0xa1 || op === 0xa3) {
      const a = I.w16 ? I.w16() : null; const sg = segb(I.seg ?? 3); const eax = R32(0);
      R.text = op === 0xa1 ? `mov eax,[${hex(a)}]` : `mov [${hex(a)}],eax`;
      gen = () => ({ c: op === 0xa1 ? eax.set(`(unsigned)RL(${sg}+${a})`) : `RL(${sg}+${a})=(int)${eax.get};` });
    } else if (op === 0x99 || op === 0x98) {
      R.text = op === 0x99 ? 'cdq' : 'cwde';
      gen = () => ({ c: op === 0x99 ? 'dx=dxh=(axh&0x8000)?0xffff:0;' : 'axh=(ax&0x8000)?0xffff:0;' });
    } else if (op === 0xff) {
      const mr = modrm(); const d = operand32(mr);
      if (mr.reg === 6) { R.text = `push ${d.text}`; gen = () => ({ c: `${d.pre}u0=${d.get};sp=(sp-4)&0xffff;RW(ssb+sp)=u0&0xffff;RW(ssb+((sp+2)&0xffff))=u0>>16;` }); }
      else if (mr.reg <= 1) {
        const inc = mr.reg === 0; R.text = `${inc ? 'inc' : 'dec'} ${d.text}`;
        gen = (live) => {
          let c = `${d.pre}u0=${d.get};u2=u0${inc ? '+' : '-'}1u;`;
          if (live & OF) c += `fO=(u2==${inc ? '0x80000000u' : '0x7fffffffu'});`;
          if (live & AF) c += `fA=((u2&0xf)==${inc ? 0 : 0xf});`;
          c += (live & ZF ? 'fZ=(u2==0);' : '') + (live & SF ? 'fS=u2>>31;' : '') + (live & PF ? 'fP=PAR[u2&0xff];' : '');
          return { c: c + d.set('u2'), def: OF | SF | ZF | AF | PF };
        };
      } else refuse(ip0, `32-bit FF /${mr.reg}`);
    } else if (op === 0x8f) {
      // POP r/m32: the dword at SS:SP (the low word first), SP up by 4, then the destination written.
      const mr = modrm(); if (mr.reg) refuse(ip0, `32-bit 8F /${mr.reg}`);
      const d = operand32(mr); R.text = `pop ${d.text}`;
      gen = () => ({ c: `u0=(unsigned)RW(ssb+sp)|((unsigned)RW(ssb+((sp+2)&0xffff))<<16);sp=(sp+4)&0xffff;${d.pre}${d.set('u0')}` });
    } else if (op === 0xa5 || op === 0xab || op === 0xad) {
      // MOVSD/STOSD/LODSD (a 66h string move in 16-bit addressing: SI/DI step by 4).
      const src = segb(I.seg ?? 3), nm = { 0xa5: 'movsd', 0xab: 'stosd', 0xad: 'lodsd' }[op];
      R.text = (I.rep ? 'rep ' : '') + nm; R.string = true;
      if (I.rep && op === 0xad) refuse(ip0, 'rep lodsd');
      const eax = R32(0);
      const one = (df) => {
        const st = (r) => adv(r, 4, df);
        return op === 0xa5 ? `RL(esb+di)=RL(${src}+si);${st('si')}${st('di')}` : op === 0xab ? `RL(esb+di)=(int)${eax.get};${st('di')}` : `${eax.set(`(unsigned)RL(${src}+si)`)}${st('si')}`;
      };
      gen = (l, t, df) => ({ c: I.rep ? `while(cx){${one(df)}cx=cx-1;}` : one(df) });
    } else refuse(ip0, `32-bit operand: opcode ${hex(op, 2)}`);
  } catch (e) { if (e instanceof Refused && e.message === 'esp') refuse(ip0, '32-bit ESP'); throw e; }
  R.len = (end() - ip0) & 0xffff;
  if (I.volBytes.length) R.volBytes = I.volBytes;
  const probe = gen(0, 0);
  R.def = probe.def ?? 0; R.undef = probe.undef ?? 0; R.use = probe.use ?? 0; R.maybe = 0;
  R.gen = gen;
  R.o32 = true;
  return R;
}

function incdec(inc, d, w, live) {
  const M = w === 8 ? 0xff : 0xffff, s = w === 8 ? 0x80 : 0x8000;
  let c = d.pre;
  if (!(live & ALL)) return { c: c + d.set(`(${d.get}${inc ? '+' : '-'}1)&${M}`), def: OF | SF | ZF | AF | PF };
  c += `t2=(${d.get}${inc ? '+' : '-'}1)&${M};`;
  if (live & OF) c += `fO=(t2==${inc ? s : s - 1});`;
  if (live & AF) c += `fA=((t2&0xf)==${inc ? 0 : 0xf});`;
  return { c: c + szp('t2', w, live) + d.set('t2'), def: OF | SF | ZF | AF | PF };
}

/** The x87 subset, on physical registers p0..p7 (the stack top `top` is static). */
function fpuInsn(m, ip0, I, end, modrm, R) {
  const op = I.op;
  const mr = modrm();
  R.len = (end() - ip0) & 0xffff;
  // ST(i): a fixed local when the top is static, F[(ft+i)&7] when it is not (fpuDyn).
  const P = (top, i) => (top === 'dyn' ? `F[(ft+${i})&7]` : `p${(top + i) & 7}`);
  const T11 = (t) => (t === 'dyn' ? '(ft<<11)' : R.tadj ? `(((${t}+tadj)&7)<<11)` : `${t << 11}`);
  const fdiv = (x, y) => `(${y}==0&&${x}!=0&&${x}==${x}?fsw|=4:0);`;
  const ari = (reg, x, y) => [`${x}+${y}`, `${x}*${y}`, null, null, `${x}-${y}`, `${y}-${x}`, `${x}/${y}`, `${y}/${x}`][reg];
  const divCheck = (reg, x, y) => (reg === 6 ? fdiv(x, y) : reg === 7 ? fdiv(y, x) : '');
  const setcc = (a, b) => `d0=${b};d1=${a};fsw&=~0x4500;if(d0!=d0||d1!=d1)fsw|=0x4500;else if(d1<d0)fsw|=0x100;else if(d1==d0)fsw|=0x4000;`;
  let delta = 0, text = '', gen;
  if (!mr.isReg) {
    const a = `ta=${segb(mr.seg)}+${mr.ea};`;
    const mt = mr.text;
    // FIST/FISTP under the control word's rounding (fround, as src/fpu.js toInt); a value that does
    // not fit stores the integer indefinite and raises IE.
    const fist = (t, bits) => (bits === 16
      ? `${a}t0=fi16(${P(t, 0)},fcw);if(t0>0xffff){fsw|=1;t0=0x8000;}RW(ta)=t0&0xffff;`
      : `${a}d0=fround(${P(t, 0)},fcw);if(d0>=-2147483648.0&&d0<2147483648.0)RL(ta)=(int)d0;else{fsw|=1;RL(ta)=(int)0x80000000u;}`);
    if (op === 0xdf && mr.reg === 0) { delta = -1; text = `fild word ${mt}`; gen = (t) => `${a}${P(t, -1)}=(double)RS(ta);`; }
    else if (op === 0xdf && (mr.reg === 2 || mr.reg === 3)) { delta = mr.reg === 3 ? 1 : 0; text = `fist${mr.reg === 3 ? 'p' : ''} word ${mt}`; gen = (t) => fist(t, 16); }
    else if (op === 0xdf && mr.reg === 4) { delta = -1; text = `fbld ${mt}`; gen = (t) => `${a}${P(t, -1)}=rc_fbld(ta);`; }
    else if (op === 0xdf && mr.reg === 6) { delta = 1; text = `fbstp ${mt}`; gen = (t) => `${a}if(rc_fbstp(ta,${P(t, 0)},fround(${P(t, 0)},fcw)))fsw|=1;`; }
    else if (op === 0xdb && mr.reg === 0) { delta = -1; text = `fild dword ${mt}`; gen = (t) => `${a}${P(t, -1)}=(double)RL(ta);`; }
    else if (op === 0xdb && (mr.reg === 2 || mr.reg === 3)) { delta = mr.reg === 3 ? 1 : 0; text = `fist${mr.reg === 3 ? 'p' : ''} dword ${mt}`; gen = (t) => fist(t, 32); }
    else if (op === 0xd9 && mr.reg === 0) { delta = -1; text = `fld dword ${mt}`; gen = (t) => `${a}${P(t, -1)}=(double)RF(ta);`; }
    else if (op === 0xd9 && (mr.reg === 2 || mr.reg === 3)) { delta = mr.reg === 3 ? 1 : 0; text = `fst${mr.reg === 3 ? 'p' : ''} dword ${mt}`; gen = (t) => `${a}RF(ta)=(float)${P(t, 0)};`; }
    else if (op === 0xdd && mr.reg === 0) { delta = -1; text = `fld qword ${mt}`; gen = (t) => `${a}${P(t, -1)}=RD(ta);`; }
    else if (op === 0xdd && (mr.reg === 2 || mr.reg === 3)) { delta = mr.reg === 3 ? 1 : 0; text = `fst${mr.reg === 3 ? 'p' : ''} qword ${mt}`; gen = (t) => `${a}RD(ta)=${P(t, 0)};`; }
    else if (op === 0xd9 && mr.reg === 5) { text = `fldcw ${mt}`; gen = () => `${a}fcw=RW(ta);`; }   // (the precision control: rc_pc)
    else if (op === 0xd9 && mr.reg === 7) { text = `fnstcw ${mt}`; gen = () => `${a}RW(ta)=fcw;`; }
    else if (op === 0xdd && mr.reg === 7) { text = `fnstsw ${mt}`; gen = (t) => `${a}RW(ta)=(fsw&0x47ff)|${T11(t)};`; }
    else if (op === 0xd8 || op === 0xde || op === 0xda || op === 0xdc) {
      const load = { 0xd8: '(double)RF(ta)', 0xde: '(double)RS(ta)', 0xda: '(double)RL(ta)', 0xdc: 'RD(ta)' }[op];
      const nm = ['fadd', 'fmul', 'fcom', 'fcomp', 'fsub', 'fsubr', 'fdiv', 'fdivr'][mr.reg];
      text = `${op === 0xde || op === 0xda ? 'fi' + nm.slice(1) : nm} ${{ 0xd8: 'dword', 0xde: 'word', 0xda: 'dword', 0xdc: 'qword' }[op]} ${mt}`;
      if (mr.reg === 2 || mr.reg === 3) {
        delta = mr.reg === 3 ? 1 : 0;
        gen = (t) => `${a}${setcc(P(t, 0), load)}`;
      } else gen = (t) => `${a}d0=${load};${divCheck(mr.reg, P(t, 0), 'd0')}${P(t, 0)}=rc_pc(${ari(mr.reg, P(t, 0), 'd0')},fcw);`;
    } else refuse(ip0, `x87 ${hex(op, 2)} /${mr.reg} memory`);
  } else {
    const b = 0xc0 | (mr.reg << 3) | mr.rm, i = mr.rm;
    if (op === 0xd9 && b < 0xc8) { delta = -1; text = `fld st${i}`; gen = (t) => `${P(t, -1)}=${P(t, i)};`; }
    else if (op === 0xd9 && b < 0xd0) { text = `fxch st${i}`; gen = (t) => `d0=${P(t, 0)};${P(t, 0)}=${P(t, i)};${P(t, i)}=d0;`; }
    else if (op === 0xd9 && b === 0xd0) { text = 'fnop'; gen = () => ''; }
    else if (op === 0xd9 && FCONST[b] !== undefined) { delta = -1; text = `fld const ${hex(b, 2)}`; gen = (t) => `${P(t, -1)}=${lit(FCONST[b])};`; }
    else if (op === 0xd9 && b === 0xe0) { text = 'fchs'; gen = (t) => `${P(t, 0)}=-${P(t, 0)};`; }
    else if (op === 0xd9 && b === 0xe1) { text = 'fabs'; gen = (t) => `${P(t, 0)}=fabs(${P(t, 0)});`; }
    else if (op === 0xd9 && b === 0xe4) { text = 'ftst'; gen = (t) => setcc(P(t, 0), '0.0'); }
    else if (op === 0xd9 && b === 0xf0) { text = 'f2xm1'; gen = (t) => `${P(t, 0)}=expm1(${P(t, 0)}*0.6931471805599453);`; }
    else if (op === 0xd9 && b === 0xf1) { delta = 1; text = 'fyl2x'; gen = (t) => `${P(t, 1)}=${P(t, 1)}*log2(${P(t, 0)});`; }
    else if (op === 0xd9 && b === 0xf2) { delta = -1; text = 'fptan'; gen = (t) => `${trig(P(t, 0))}${P(t, 0)}=tan(${P(t, 0)});${P(t, -1)}=1.0;`; }
    else if (op === 0xd9 && b === 0xf3) { delta = 1; text = 'fpatan'; gen = (t) => `${P(t, 1)}=atan2(${P(t, 1)},${P(t, 0)});`; }
    else if (op === 0xd9 && b === 0xfa) { text = 'fsqrt'; gen = (t) => `${P(t, 0)}=rc_pc(sqrt(${P(t, 0)}),fcw);`; }
    else if (op === 0xd9 && b === 0xfb) { delta = -1; text = 'fsincos'; gen = (t) => `d0=${P(t, 0)};${trig('d0')}${P(t, 0)}=sin(d0);${P(t, -1)}=cos(d0);`; }
    else if (op === 0xd9 && b === 0xfc) { text = 'frndint'; gen = (t) => `${P(t, 0)}=fround(${P(t, 0)},fcw);`; }
    else if (op === 0xd9 && b === 0xfd) { text = 'fscale'; gen = (t) => `${P(t, 0)}=${P(t, 0)}*pow(2.0,trunc(${P(t, 1)}));`; }
    else if (op === 0xd9 && b === 0xfe) { text = 'fsin'; gen = (t) => `${trig(P(t, 0))}${P(t, 0)}=sin(${P(t, 0)});`; }
    else if (op === 0xd9 && b === 0xff) { text = 'fcos'; gen = (t) => `${trig(P(t, 0))}${P(t, 0)}=cos(${P(t, 0)});`; }
    else if (op === 0xd8) {
      const nm = ['fadd', 'fmul', 'fcom', 'fcomp', 'fsub', 'fsubr', 'fdiv', 'fdivr'][mr.reg]; text = `${nm} st0,st${i}`;
      if (mr.reg === 2 || mr.reg === 3) { delta = mr.reg === 3 ? 1 : 0; gen = (t) => setcc(P(t, 0), P(t, i)); }
      else gen = (t) => `d0=${P(t, 0)};d1=${P(t, i)};${divCheck(mr.reg, 'd0', 'd1')}${P(t, 0)}=rc_pc(${ari(mr.reg, 'd0', 'd1')},fcw);`;
    } else if (op === 0xde && b === 0xd9) {
      delta = 2; text = 'fcompp'; gen = (t) => setcc(P(t, 0), P(t, 1));
    } else if (op === 0xdc || op === 0xde) {
      // To ST(i), the "reversed" encodings exactly as MIRAGE's arithE(reg, ST0, STi) reads them.
      if (mr.reg === 2 || mr.reg === 3) {
        if (op === 0xde) refuse(ip0, `x87 de ${hex(b, 2)}`);
        delta = mr.reg === 3 ? 1 : 0; text = `fcom${mr.reg === 3 ? 'p' : ''} st${i}`; gen = (t) => setcc(P(t, 0), P(t, i));
      } else {
        const nm = ['fadd', 'fmul', '', '', 'fsubr', 'fsub', 'fdivr', 'fdiv'][mr.reg];
        delta = op === 0xde ? 1 : 0; text = `${nm}${op === 0xde ? 'p' : ''} st${i},st0`;
        gen = (t) => `d0=${P(t, 0)};d1=${P(t, i)};${divCheck(mr.reg, 'd0', 'd1')}${P(t, i)}=rc_pc(${ari(mr.reg, 'd0', 'd1')},fcw);`;
      }
    } else if (op === 0xdd && b >= 0xd0 && b < 0xe0) {
      delta = b >= 0xd8 ? 1 : 0; text = `fst${b >= 0xd8 ? 'p' : ''} st${i}`; gen = (t) => `${P(t, i)}=${P(t, 0)};`;
    } else if (op === 0xdd && b >= 0xe0 && b < 0xf0) {
      delta = b >= 0xe8 ? 1 : 0; text = `fucom${b >= 0xe8 ? 'p' : ''} st${i}`; gen = (t) => setcc(P(t, 0), P(t, i));
    } else if (op === 0xda && b === 0xe9) {
      delta = 2; text = 'fucompp'; gen = (t) => setcc(P(t, 0), P(t, 1));
    } else if (op === 0xdf && b < 0xc8) {
      delta = 1; text = `ffreep st${i}`; gen = () => '';
    } else if (op === 0xdb && b === 0xe3) {
      text = 'fninit'; R.fninit = true; gen = (t) => (t === 'dyn' ? 'fsw=0;fcw=0x37f;ft=0;F[0]=F[1]=F[2]=F[3]=F[4]=F[5]=F[6]=F[7]=0;' : `fsw=0;fcw=0x37f;p0=p1=p2=p3=p4=p5=p6=p7=0;${R.tadj ? 'tadj=0;' : ''}`);
    } else if (op === 0xdb && b === 0xe2) {
      text = 'fnclex'; gen = () => 'fsw&=~0xff;';
    } else if (op === 0xdf && b === 0xe0) {
      text = 'fnstsw ax'; gen = (t) => `ax=(fsw&0x47ff)|${T11(t)};`;
    } else if ((op === 0xda || op === 0xdb) && b < 0xe0) {
      // FCMOVcc (P6): ST(i) into ST(0) when an EFLAGS condition holds -- B, E, BE, U, and on DB their
      // negations (src/fpu.js fcmov).
      const k = (b >> 3) & 3, neg = op === 0xdb, c = ['fC', 'fZ', '(fC|fZ)', 'fP'][k];
      text = `fcmov${neg ? 'n' : ''}${['b', 'e', 'be', 'u'][k]} st0,st${i}`; R.use = [CF, ZF, CF | ZF, PF][k];
      gen = (t) => `if(${neg ? '!' : ''}${c})${P(t, 0)}=${P(t, i)};`;
    } else if ((op === 0xdb || op === 0xdf) && b >= 0xe8 && b < 0xf8) {
      // FCOMI/FUCOMI and their popping forms (P6): the comparison straight into EFLAGS, as src/fpu.js
      // cmpi -- unordered sets ZF, PF and CF, below CF, equal ZF; AF, SF and OF cleared.
      delta = op === 0xdf ? 1 : 0; text = `f${b < 0xf0 ? 'u' : ''}comi${op === 0xdf ? 'p' : ''} st0,st${i}`; R.def = ALL;
      gen = (t) => `d0=${P(t, 0)};d1=${P(t, i)};fO=fS=fA=0;if(d0!=d0||d1!=d1)fC=fP=fZ=1;else{fC=d0<d1;fP=0;fZ=d0==d1;}`;
    } else refuse(ip0, `x87 ${hex(op, 2)} ${hex(b, 2)}`);
  }
  R.text = text; R.fpu = delta; R.gen = (live, top) => ({ c: gen(top) + (top === 'dyn' && delta ? `ft=(ft+${delta})&7;` : '') });
  return R;
}
// C2 = out of range, as MIRAGE's ftrigCC. Two compares rather than fabs(), which PRISM once emitted as
// a call through its runtime object (tools/recomp/run.mjs).
const trig = (x) => `fsw=(fsw&~0x600)|((${x})>=9223372036854775808.0||(${x})<=-9223372036854775808.0?0x400:0);`;

// ---------------------------------------------------------------------------------------------

/**
 * A call to a function of its own. The block counted its instructions at its head, those after the call
 * too: the function starts from the count as it is at the call (`rest` fewer), or a tick due inside it
 * came that many instructions early (HELIUM ran ahead of MIRAGE), and they are counted again after it.
 */
// RC_SPILLTO_<f> and RC_FILLFROM_<f>: what that function reads and writes, filled in by cSource (handOver).
const fcallCode = (entry, rest) => `RC_SPILLTO_${hex(entry)} ${rest ? `rc_S.ic-=${rest};` : ''}t0=f_${hex(entry)}();if(t0)return t0;RC_FILLFROM_${hex(entry)} ${rest ? `ic+=${rest};` : ''}`;

const PREFIXES = new Set([0x26, 0x2e, 0x36, 0x3e, 0x64, 0x65, 0x66, 0x67, 0xf0, 0xf2, 0xf3]);

/**
 * Code whose OPCODE the program rewrites: the run of rewritten bytes from `ip` (HELIUM turns an SBB AL,imm8
 * into an ADC and back, and an ADD BP,AX into two NOPs and back) translated in each form MIRAGE was seen
 * to give it -- the profile of the run's joint values, opts.volValues["ip+n"] -- the C choosing by the
 * bytes it reads; a form not seen stops it (exit 4). Each form must decode into ordinary instructions
 * covering exactly the run. Flags compose along each form; the run reads what any form reads and
 * writes what every form writes.
 */
function variants(m, ip, vol, flags, opts) {
  let n = 1;
  while (n < 4 && vol.has((ip + n) & 0xffff)) n++;
  // ...extended to the end of the instruction (as the code stands now) the run ends in, so that every
  // form starts its next instruction at one place.
  const rest0 = new Set([...vol].filter((a) => a < ip || a >= ip + n));
  for (let a = ip; ;) { const R = translateInsn(m, a & 0xffff, rest0, flags, opts); a += R.len; if (a >= ip + n) { n = a - ip; break; } }
  if (n > 6) refuse(ip, 'a rewritten run of code longer than six bytes');
  const key = n === 1 ? `${ip}` : `${ip}+${n}`, vals = opts.volValues?.[key];
  if (!vals) refuse(ip, `an instruction whose opcode is rewritten: the values of the code at ${hex(ip)}${n > 1 ? `+${n}` : ''} are needed`);
  const rest = new Set([...vol].filter((a) => a < ip || a >= ip + n));
  const forms = vals.map((v) => {
    const m2 = m.slice(); for (let k = 0; k < n; k++) m2[(ip + k) & 0xffff] = (v >>> (8 * k)) & 0xff;
    const seq = [];
    for (let a = ip; a < ip + n;) { const R = translateInsn(m2, a & 0xffff, rest, flags, opts); seq.push(R); a += R.len; if (a > ip + n) seq.bad = true; }
    if (seq.bad || seq.some((R) => R.kind !== 'op' || R.fpu !== null || R.io)) refuse(ip, `its code rewritten into ${seq.map((R) => R.text).join('; ')}: only ordinary instructions covering the rewritten bytes are modelled`);
    // The sequence's flags, composed in order.
    let use = 0, def = 0, maybe = 0, undef = 0;
    for (const R of seq) { use |= R.use & ~def; maybe |= R.maybe & ~def; undef = (undef & ~R.def) | R.undef; def |= R.def; }
    return { seq, use, def, maybe, undef };
  });
  // The run's bytes as one number (a double: exact for six bytes; d1, which only x87 code uses).
  const sel = Array.from({ length: n }, (_, k) => `MEM[csb+${ip + k}]${k ? `*${2 ** (8 * k)}.0` : ''}`).join('+');
  const code = (f, live) => {
    const lives = []; let l = live;
    for (let k = f.seq.length - 1; k >= 0; k--) { lives[k] = l; l = f.seq[k].use | f.seq[k].maybe | (l & ~f.seq[k].def); }
    // The node counts one instruction; a form of several (two NOPs where an ADD was) counts the rest,
    // as MIRAGE retires each of them.
    return (f.seq.length > 1 ? `ic+=${f.seq.length - 1};` : '') + f.seq.map((R, k) => R.gen ? R.gen(lives[k], 0, undefined).c : '').join('');
  };
  return {
    ip, len: n, kind: 'op', fpu: null, text: `[${forms.map((f) => f.seq.map((R) => R.text).join('; ')).join(' | ')}] (its code rewritten)`,
    use: forms.reduce((a, f) => a | f.use, 0), maybe: forms.reduce((a, f) => a | f.maybe, 0), def: forms.reduce((a, f) => a & f.def, ALL), undef: forms.reduce((a, f) => a | f.undef, 0),
    gen: (live, t, df) => ({ c: `d1=${sel};${vals.map((v, k) => `if(d1==${v}.0){${code(forms[k], live)}}else `).join('')}{printf("self-modified code: the code at ${hex(ip)} became %.0f\\n",d1);return 4;}` }),
  };
}

/**
 * COMPUTED TARGETS (game.mjs, opts.tables): where a JMP or CALL through memory or a register reads its
 * target from a table the code bounds before it -- a compiler's switch (SUB lo / CMP hi / JA default /
 * SHL / JMP [table+BX]), a table indexed by a masked value (AND BX,7 / SHL / CALL [table+BX]), a word
 * loaded from such a table then jumped to. Found by their form, the same for any program: the
 * straight-line instructions that lead to the jump (back through a Jcc's taken side when nothing falls
 * into it), evaluated over values add + mul * x, x in the range the compares and masks before it bound
 * (a value not known is such an x, unbounded).
 * Returns { seg, addrs } -- the segment register and the table's word addresses -- or { why } when
 * the form is not one.
 * The caller reads the words and validates every one (translateCom discover); the C still checks the
 * word it reads as it runs, so a table read wrong can only add code, never change what runs.
 */
function tableForm(ip, R, decoded, dec) {
  // The path to the jump, back from it.
  const path = [];
  for (let cur = ip, k = 0; k < 16; k++) {
    let prev = null, taken = false;
    for (let d = 1; d <= 15 && prev === null; d++) { const p = (cur - d) & 0xffff, P = decoded.get(p); if (P && P.len === d && ['op', 'jcc', 'jcxz', 'loop'].includes(P.kind)) prev = p; }
    if (prev === null) {
      const from = [...decoded].filter(([, P]) => (P.kind === 'jcc' || P.kind === 'jmp') && P.target === cur);
      if (from.length !== 1) break;
      prev = from[0][0]; taken = from[0][1].kind === 'jcc';
    }
    path.unshift({ ip: prev, R: decoded.get(prev), taken });
    cur = prev;
  }
  const R8 = { al: 'ax', cl: 'cx', dl: 'dx', bl: 'bx', ah: 'ax', ch: 'cx', dh: 'dx', bh: 'bx' };
  const regs = new Map();
  const fresh = (lo = null, hi = null) => ({ k: 'x', b: { lo, hi }, mul: 1, add: 0 });
  const get = (r) => { if (!regs.has(r)) regs.set(r, r in R8 && r[1] === 'l' ? fresh(0, 255) : fresh()); return regs.get(r); };
  const set = (r, v) => {
    regs.set(r, v);
    if (r in R8) regs.set(R8[r], fresh());
    else for (const [h, w] of Object.entries(R8)) if (w === r) regs.delete(h);
  };
  const num = (t) => (/^0x[0-9a-f]+$/.test(t) ? parseInt(t, 16) : /^-?\d+$/.test(t) ? +t : null);
  const isReg = (t) => /^[a-d][xlh]$|^(sp|bp|si|di)$/.test(t);
  const addrsOf = (mem) => {   // a memory operand's addresses: its base registers' values plus its displacement
    let c = mem.disp, x = null;
    for (const r of mem.base ? mem.base.split('+') : []) {
      const v = get(r);
      if (v.k === 'c') c += v.v;
      else if (v.k === 'x' && !x) x = v;
      else return null;
    }
    if (!x) return [c & 0xffff];
    const { lo, hi } = x.b;
    if (lo === null || hi === null || hi < lo || hi - lo > 255) return null;
    const out = [];
    for (let i = lo; i <= hi; i++) out.push((c + x.add + x.mul * i) & 0xffff);
    return out;
  };
  let flags = null;   // the value last compared and the immediate: { v, imm }
  const before = [];  // the registers before each step of the path
  const bound = (cc, truth) => {
    if (!flags || flags.v.k !== 'x' || flags.v.mul !== 1) return;
    const { v, imm } = flags, s = (imm << 16) >> 16, b = v.b;
    const max = (n) => { b.hi = b.hi === null ? n - v.add : Math.min(b.hi, n - v.add); };
    const min = (n) => { b.lo = b.lo === null ? n - v.add : Math.max(b.lo, n - v.add); };
    const le = { a: !truth, be: truth }[cc], lt = { c: truth, nc: !truth }[cc];
    const sle = { g: !truth, le: truth }[cc], slt = { l: truth, ge: !truth }[cc], sge = { l: !truth, ge: truth }[cc];
    if (le) { min(0); max(imm); } else if (lt) { min(0); max(imm - 1); }
    else if (sle) max(s); else if (slt) max(s - 1);
    else if (sge) min(s);
  };
  for (const { R: P, taken } of path) {
    before.push(new Map(regs));
    const m = /^(\w+)(?: ([^,]+)(?:,(.+))?)?$/.exec(P.text);
    if (!m) { regs.clear(); flags = null; continue; }
    const [, op, d, s] = m, n = s === undefined ? null : num(s);
    if (P.kind === 'jcc') { bound(op.slice(1), taken); continue; }
    if (P.kind === 'jcxz' || P.kind === 'loop') { if (P.kind === 'loop') set('cx', fresh()); continue; }
    if (op === 'mov' && isReg(d)) {
      if (n !== null) set(d, { k: 'c', v: n });
      else if (isReg(s)) set(d, get(s));
      else if (P.mem) { const a = addrsOf(P.mem); set(d, a && a.length > 1 ? { k: 'ld', seg: P.mem.seg, addrs: a } : a ? { ...fresh(), ptr: { seg: P.mem.seg, addr: a[0] } } : fresh()); }   // (a variable's word: an index the compares may bound)
      else set(d, fresh());
      continue;
    }
    if ((op === 'cmp' || op === 'sub') && isReg(d) && n !== null) {
      const v = get(d);
      flags = { v, imm: n };
      if (op === 'sub') set(d, v.k === 'x' ? { ...v, add: v.add - n } : v.k === 'c' ? { k: 'c', v: v.v - n } : fresh());
      continue;
    }
    if ((op === 'or' || op === 'test' || op === 'and') && isReg(d) && s === d) { flags = { v: get(d), imm: 0 }; continue; }
    if ((op === 'xor' || op === 'sub') && isReg(d) && s === d) {
      if (d[1] === 'h' && d in R8) { const lo = get(`${d[0]}l`); regs.set(R8[d], lo.k === 'x' || lo.k === 'c' ? lo : fresh()); regs.delete(d); }
      else set(d, { k: 'c', v: 0 });
      flags = null; continue;
    }
    if (op === 'mov' && d in R8 && d[1] === 'h' && n === 0) { const lo = get(`${d[0]}l`); regs.set(R8[d], lo.k === 'x' || lo.k === 'c' ? lo : fresh()); continue; }
    if (op === 'cbw') { const lo = get('al'); regs.set('ax', lo.k === 'x' || lo.k === 'c' ? lo : fresh()); continue; }
    if (op === 'and' && isReg(d) && n !== null && n < 0x400 && ((n + 1) & n) === 0) { set(d, fresh(0, n)); flags = null; continue; }
    if ((op === 'shl' || op === 'sal') && isReg(d) && n !== null && n < 8) {
      const v = get(d), f = 1 << n;
      set(d, v.k === 'x' ? { ...v, mul: v.mul * f, add: v.add * f } : v.k === 'c' ? { k: 'c', v: v.v * f } : fresh());
      flags = null; continue;
    }
    if ((op === 'add' || op === 'sub' || op === 'inc' || op === 'dec') && isReg(d)) {
      const v = get(d), sgn = op === 'sub' ? -1 : 1;
      const w = op === 'inc' ? { k: 'c', v: 1 } : op === 'dec' ? { k: 'c', v: -1 } : n !== null ? { k: 'c', v: n } : isReg(s) ? get(s) : fresh();
      let r = fresh();
      if (v.k === 'c' && w.k === 'c') r = { k: 'c', v: v.v + sgn * w.v };
      else if (v.k === 'x' && w.k === 'c') r = { ...v, add: v.add + sgn * w.v };
      else if (v.k === 'c' && w.k === 'x' && sgn > 0) r = { ...w, add: w.add + v.v };
      else if (v.k === 'x' && w === v && sgn > 0) r = { ...v, mul: v.mul * 2, add: v.add * 2 };
      set(d, r); flags = null; continue;
    }
    if (['cmp', 'test', 'push', 'nop', 'clc', 'stc', 'cld', 'std', 'cli', 'sti', 'cmc'].includes(op)) { if (op !== 'push') flags = null; continue; }
    if (['mov', 'lea', 'pop', 'movzx', 'movsx', 'not', 'neg'].includes(op) && (isReg(d) || /^[a-z]s$/.test(d))) { if (isReg(d)) set(d, fresh()); if (op === 'neg') flags = null; continue; }
    if (['mov', 'add', 'sub', 'adc', 'sbb', 'and', 'or', 'xor', 'inc', 'dec', 'not', 'neg', 'shl', 'shr', 'sal', 'sar', 'rol', 'ror', 'rcl', 'rcr'].includes(op)) {
      if (isReg(d)) set(d, fresh());
      if (op !== 'mov' && op !== 'not') flags = null;
      continue;
    }
    regs.clear(); flags = null;   // anything else: what it writes is not known here
  }
  if (R.via?.reg) {
    const v = get(R.via.reg);
    if (v.ptr) return { single: v.ptr };
    return v.k === 'ld' ? { seg: v.seg, addrs: v.addrs, segWritten: path.some((x) => new RegExp(`^(mov ${SREG[v.seg]},|pop ${SREG[v.seg]}$|l${SREG[v.seg]} )`).test(x.R.text)) } : { why: 'its register not loaded from a table it bounds' };
  }
  if (!R.via) return { path: path.map((x) => `${x.R.text}${x.taken ? ' (taken)' : ''}`), why: 'not a 16-bit address' };
  if (!R.via.base) return { single: { seg: R.via.seg, addr: R.via.disp } };
  const a0 = addrsOf(R.via);
  const a = a0 && a0.length === 1 ? searchLoop(R.via, a0[0], path, before, dec) ?? a0 : a0;
  if (!a) return { path: path.map((x) => `${x.R.text}${x.taken ? ' (taken)' : ''}`), why: 'no bound found before it' };
  if (a.length < 2) return { path: path.map((x) => `${x.R.text}${x.taken ? ' (taken)' : ''}`), why: 'a single word, not a table' };
  return { seg: R.via.seg, addrs: a, segWritten: path.some((x) => new RegExp(`^(mov ${SREG[R.via.seg]},|pop ${SREG[R.via.seg]}$|l${SREG[R.via.seg]} )`).test(x.R.text)) };
}

/**
 * A SEARCH LOOP's table (tableForm): the jump's base register, a constant on the path, is a loop's
 * induction -- a backward branch to an instruction of the path, the loop stepping the register by a
 * constant and reading its keys through it, the jump reading its targets through it from inside the
 * loop or just past its exit (a sorted switch's search, a LOOP over a list of keys, records of a key and
 * a target). As many targets as the loop has turns: CX's count for a LOOP; the register's own count
 * down to zero for a JNZ or JNS just after its step; else, for a sorted switch, the distance from the
 * first key to the first target over the step (its targets after its keys).
 */
function searchLoop(via, j0, path, before, dec) {
  const r = via.base;
  if (!/^(bx|si|di|bp)$/.test(r)) return null;
  for (let i = 0; i < path.length; i++) {
    const t = path[i].ip, body = [];
    let B = null;
    for (let ip = t, k = 0; k < 24; k++) {
      const P = dec(ip);
      if (!P || P.kind === 'unseen' || P.kind === 'outside' || !['op', 'jcc', 'loop', 'jmpi', 'callm'].includes(P.kind)) break;   // (the jump itself may be in the loop)
      body.push(P);
      if ((P.kind === 'jcc' || P.kind === 'loop') && P.target === t) { B = P; break; }
      ip = (ip + P.len) & 0xffff;
    }
    if (!B) continue;
    let step = 0, pre = null, ok = true, last = null;
    for (const P of body) {
      const m = /^(\w+) ([^,]+)(?:,(.+))?$/.exec(P.text) ?? [null, P.text, '', ''];
      const [, op, d, s] = m, n = s === undefined ? null : /^0x[0-9a-f]+$/.test(s) ? parseInt(s, 16) : /^-?\d+$/.test(s) ? +s : null;
      if (pre === null && P.mem && P.mem.base === r) pre = step + P.mem.disp;
      if (/^(lods|stos|movs|cmps|scas|xchg|pop|popa|lea|les|lds)/.test(op) && (P.text.includes(r) || /^(si|di)$/.test(r))) { ok = false; break; }
      if (P !== B && P.kind !== 'jcc') last = d === r && ['inc', 'dec', 'add', 'sub'].includes(op) ? 'step' : 'other';
      if (d !== r || ['cmp', 'test', 'push'].includes(op)) continue;
      if (op === 'inc') step += 1; else if (op === 'dec') step -= 1;
      else if (op === 'add' && n !== null) step += n; else if (op === 'sub' && n !== null) step -= n;
      else { ok = false; break; }
    }
    const v0 = before[i].get(r), cx = before[i].get('cx');
    if (!ok || !step || pre === null || v0?.k !== 'c') continue;
    let count = null;
    if (B.kind === 'loop') count = cx?.k === 'c' && cx.v > 0 ? cx.v : null;
    else if (last === 'step' && step < 0 && /^jns /.test(B.text)) count = Math.floor(v0.v / -step) + 1;
    else if (last === 'step' && step < 0 && /^jnz /.test(B.text) && v0.v % -step === 0) count = v0.v / -step;
    else if (step > 0) { const dist = (j0 - ((v0.v + pre) & 0xffff)) & 0xffff; if (dist % step === 0) count = dist / step; }
    if (count === null || count < 2 || count > 256) continue;
    return Array.from({ length: count }, (_, j) => (j0 + step * j) & 0xffff);
  }
  return null;
}

/**
 * The 16-bit registers' constant values before each node (Map id -> [8], a number or NaN), forward from
 * `entryRegs` (null: nothing known). What an instruction writes is read from its text, conservatively:
 * its first operand when it is a register (and both of an XCHG), and what it writes implicitly (string
 * instructions, MUL and DIV, LOOP, POPA, INT...). Only MOV reg,imm makes a constant. The answer is a
 * guess the C checks, so being wrong here can only refuse, never mistranslate.
 */
function regConstants(nodes, entry, entryRegs) {
  const NAMES = { ax: 0, cx: 1, dx: 2, bx: 3, sp: 4, bp: 5, si: 6, di: 7, al: 0, cl: 1, dl: 2, bl: 3, ah: 0, ch: 1, dh: 2, bh: 3, eax: 0, ecx: 1, edx: 2, ebx: 3, esp: 4, ebp: 5, esi: 6, edi: 7 };
  const READS_ONLY = new Set(['cmp', 'test', 'push', 'out', 'bt', 'jmp', 'call']);
  const IMPLICIT = [[/^(mul|imul|div|idiv)\b(?! \w+,)/, [0, 2]], [/^(cbw|lahf|xlat|in|aaa|aas|daa|das|aam|aad|fnstsw)\b/, [0]], [/^cwd\b/, [2]],
    [/\blods/, [0, 6]], [/\bstos/, [7]], [/\b(movs|cmps|scas)/, [6, 7]], [/\bouts/, [6]], [/\bins[bw]/, [7]], [/^rep/, [1]], [/^(loop|jcxz)/, [1]],
    [/^(popa|int|iret)\b/, [0, 1, 2, 3, 4, 5, 6, 7]], [/^(enter|leave)\b/, [4, 5]]];
  const step = (R, v) => {
    const o = v.slice(), t = R.text, mm = /^(\w+) (\w+)(,([^,]+))?/.exec(t);
    const mov = /^mov (ax|cx|dx|bx|sp|bp|si|di),0x([0-9a-f]+)$/.exec(t);
    if (mov) { o[NAMES[mov[1]]] = parseInt(mov[2], 16) & 0xffff; return o; }
    if (mm && !READS_ONLY.has(mm[1]) && NAMES[mm[2]] !== undefined) o[NAMES[mm[2]]] = NaN;
    if (mm && mm[1] === 'xchg' && mm[4] && NAMES[mm[4].trim()] !== undefined) o[NAMES[mm[4].trim()]] = NaN;
    for (const [re, regs] of IMPLICIT) if (re.test(t)) for (const r of regs) o[r] = NaN;
    return o;
  };
  const vals = new Map(), work = [[entry, entryRegs ? entryRegs.map((x) => x & 0xffff) : new Array(8).fill(NaN)]];
  while (work.length) {
    const [id, v] = work.pop();
    const was = vals.get(id);
    let now = v;
    if (was) { now = was.map((x, k) => (Object.is(x, v[k]) ? x : NaN)); if (now.every((x, k) => Object.is(x, was[k]))) continue; }
    vals.set(id, now);
    const N = nodes[id];
    // A call to a function of its own may change anything; an inlined one is followed in the graph.
    const out = N.fcalls ? new Array(8).fill(NaN) : step(N.R, now);
    for (const s of N.succ) work.push([s, out]);
  }
  return vals;
}

/**
 * Translate a .COM image. `state` is the entry state (registers in x86 order, segments, flags, and
 * the memory the program finds beside its image: ivt = linear 0..4FFh, psp) as MIRAGE's DOS loader
 * leaves it. Options: `volatile` (code offsets read as data), `platform` ({ beam, dac13 } from MIRAGE,
 * tools/recomp/oracle.mjs), `sync` ('auto': in a program with no frame point of its own, the head
 * of its outermost loop becomes one).
 */
export function translateCom(com, state, opts = {}) {
  // THE SHARED x87 (fpuShared): a function of its own or an interrupt handler that uses the x87 shares
  // it with the rest of the program, as the hardware does -- the stack in F[] with its top in ft (the
  // dynamic form, fpuDyn), and those and the status and control words as globals of the program
  // (rc_F, rc_ft, rc_fsw, rc_fcw: cSource), not locals of each unit. Taken when the private form is refused.
  if (!opts._inner && opts.fpuShared === undefined) {
    try { return translateCom(com, state, { ...opts, fpuShared: false }); } catch (e) {
      if (!(e instanceof Refused) || !/the x87 is not handed to it/.test(e.message)) throw e;
      return translateCom(com, state, { ...opts, fpuShared: true, fpuDyn: true });
    }
  }
  if (!opts._inner && opts.allCalls) return translateProgram(com, state, opts);
  // THE FUNCTIONS (opts.funcs): call targets translated as C functions of their own rather than inlined
  // at each call -- a recursive one (HELIUM's triangle subdivision), which inlining cannot end. Found
  // while translating: a call that would recurse adds its target and the whole translation starts again.
  if (!opts._inner) {
    const funcs = opts.funcs ?? new Set(), indirect = opts.indirect ?? new Map(), funcInfo = opts.funcInfo ?? new Map();
    for (let k = 0; ; k++) {
      if (k > 200) throw new Refused('the functions\' flags do not settle');
      try { return translateCom(com, state, { ...opts, funcs, indirect, funcInfo, _inner: true }); } catch (e) { if (!(e instanceof Restart)) throw e; }
    }
  }
  // An instruction MIRAGE never ran (the static closure) that the translation refuses past the discovery
  // (a flag it leaves undefined that the code after it reads...): a stop of its own, and the unit again.
  if (opts.closureStops && !opts._unitTry) {
    const holder = {};
    for (;;) {
      try { return translateCom(com, state, { ...opts, _unitTry: true, _holder: holder }); } catch (e) {
        if (!(e instanceof Refused)) throw e;
        const mm = /^([0-9a-f]{4}): ([^]*)$/.exec(e.message), ip = mm ? parseInt(mm[1], 16) : -1;
        if (!holder.decoded?.get(ip)?.unrun && !holder.nodes?.some((n) => n.spec && n.ip === ip)) throw e;
        opts.closureStops.set(codeKey(state.seg[1], ip, opts.mainCs ?? state.seg[1]), mm[2]);
      }
    }
  }
  const { count = true, name = 'prog', structured = true, volatile = null, platform = null, sync = 'auto', syncAt = null } = opts;
  // `func`: this translation is a function's ({ entry, df }): its RET returns to whoever called it.
  // funcInfo: entry -> { reads, def, ret }: the flags a function reads before writing them, the ones it
  // writes on every path, and the ones its callers read after it returns -- each found by translating the
  // function or its callers, and every translation starts again until they settle.
  const funcs = opts.funcs, func = opts.func ?? null, indirect = opts.indirect, funcInfo = opts.funcInfo;
  const blockIps = opts.blockIps ?? (opts.blockIps = []);   // every translation's block heads, for tools/recomp/trace.mjs
  const fi = (t) => funcInfo.get(t) ?? {};
  // A call's flags: what its targets read (any of them), and what they all write.
  const callInfo = (N) => { let reads = 0, def = ALL; for (const t of N.fcalls) { const f = fi(t); reads |= f.reads ?? ALL; def &= f.def ?? 0; } return { reads, def }; };
  // ...and the DF after it: as before it, unless a target changes it (dfOut, found by translateProgram).
  const callDfOut = (N, fin) => { let o = null; for (const t of N.fcalls) { const d = fi(t).dfOut ?? 'keep'; const v = d === 'keep' ? fin : d; o = o === null || o === v ? v : -1; } return o ?? fin; };
  const pendingCalls = [];   // CALLs through a register not resolved yet (see the constants below)
  // `isr`: this translation is an interrupt handler's (its entry state.eip, its exits IRET or a jump
  // to the BIOS timer handler), returned as a body for cSource to put in a function of its own.
  // `irq`: the program has interrupt handlers in its code segment, { tick, key }: the timer's (INT 8)
  // and the keyboard's (INT 9) offsets, either null -- each translated too, and the program's loop
  // heads check whether a tick or a key is due (see the delivery below).
  // `kbd`: the keyboard is the program's (an INT 9 handler of its own): port 60h is the 8042 rc.h
  // models, fed by the script's scancodes, not a frame point.
  const isr = opts.isr ?? null, irq = isr ? null : (opts.irq ?? null), kbd = !!opts.kbd;
  // THE CODE SEGMENTS (far calls): a unit's code is its segment's (state.seg[1]); an address is known by
  // its KEY (codeKey) -- the offset in the program's entry segment (opts.mainCs), seg * 10000h + offset
  // in another: the profile's, the functions', the delivery points'.
  const S = state.seg[1], mainCs = opts.mainCs ?? S, inMain = S === mainCs;
  const here = (off) => codeKey(S, off, mainCs);
  // (A game's frame points are code keys too, one or several: each in the unit of its segment.)
  const frameAts = new Set([opts.frameAt ?? []].flat().filter((k) => (k >= 0x10000 ? Math.floor(k / 0x10000) : mainCs) === S).map((k) => k & 0xffff));
  const frameAt = frameAts.size ? frameAts : null;
  // The code: the .COM image at 100h, or (a snapshot, tools/recomp/oracle.mjs) the whole code
  // segment as MIRAGE's memory held it at the snapshot.
  const snap = opts.snapshot ?? null;
  const m = new Uint8Array(0x10000);
  if (snap) for (let k = 0; k < 0x10000; k++) m[k] = snap.mem[(state.seg[1] * 16 + k) & 0xfffff];
  else m.set(com, 0x100);
  const imageStart = snap ? 0 : 0x100, imageEnd = snap ? 0x10000 : 0x100 + com.length;
  const vol = volatile && volatile.size && inMain ? volatile : null;   // (rewritten code: the entry segment's)
  const profile = opts.profile ?? null;
  // 1. Discovery: every node (instruction in a call context) reachable along static edges.
  const decoded = new Map();
  if (opts._holder) opts._holder.decoded = decoded;
  const iopts = { ...opts, espHi: state.regHi?.[4] ?? 0, where: inMain ? '' : `${hex(S)}:` };   // (where: a message's segment)   // ESP's upper half, for a 67h [esp] (decode modrm32)
  // THE STATIC CLOSURE (opts.closure, game.mjs): code MIRAGE never ran, reached from code it ran along a
  // direct edge (both sides of a Jcc, a JMP, a CALL, the fall-through), translated from the snapshot's
  // bytes -- unless it is not code: it does not decode or is not modelled (translateInsn refuses), it
  // overlaps an instruction MIRAGE ran at another start (the same bytes read out of step), or it is
  // zeros (00 00, ADD [BX+SI],AL: memory never written). Such a path stays a stop (exit 6) naming why.
  const stopAt = (ip, why) => ({ ip, len: 1, kind: 'unseen', use: 0, def: 0, maybe: 0, undef: 0, fpu: null, text: why, why });
  const ranAt = opts.closure && profile?.ips ? (() => {   // the instructions MIRAGE ran in this segment, by their first byte
    const r = new Map();
    for (const k of profile.ips) { const sg = k >= 0x10000 ? Math.floor(k / 0x10000) : mainCs; if (sg !== S) continue; r.set(k & 0xffff, 0); }
    return r;
  })() : null;
  // Data known as such: the bytes the code MIRAGE ran addresses in its own segment by a constant
  // (CS:[disp] -- a variable, a saved vector a far jump goes through), as many as its operand's size.
  const dataAt = opts.closure && profile?.ips ? (() => {
    const cache = opts.dataCache ?? (opts.dataCache = new Map());
    if (cache.has(S)) return cache.get(S);
    const d = new Set();
    for (const ip of ranAt.keys()) {
      let R;
      try { R = translateInsn(m, ip, vol, state.flags, iopts); } catch { continue; }
      const n = /^(jmp far|call far|les|lds|lss)/.test(R.text) ? 4 : /\bbyte\b|\b[a-d][lh]\b/.test(R.text) ? 1 : /\bdword\b|\be[a-ds][xip]\b/.test(R.text) ? 4 : 2;   // (the operand's size)
      for (const x of R.text.matchAll(/\[cs:\+([0-9a-f]+)\]/g)) for (let k = 0; k < n; k++) d.add((parseInt(x[1], 16) + k) & 0xffff);
    }
    cache.set(S, d);
    return d;
  })() : null;
  const unrun = (ip) => {
    if (m[ip] === 0 && m[(ip + 1) & 0xffff] === 0) return stopAt(ip, 'not code (zeros), never run');
    let R;
    try { R = translateInsn(m, ip, vol, state.flags, iopts); } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return stopAt(ip, `not translatable (${e.message.replace(/^[0-9a-f]+: /, '')}), never run`);
    }
    if (opts.endMem) for (let k = 0; k < R.len; k++) { const a = (S * 16 + ((ip + k) & 0xffff)) & 0xfffff; if (opts.endMem[a] !== snap.mem[a]) return stopAt(ip, `code the program writes (${hex((ip + k) & 0xffff)} changed by the profile's end), never run`); }
    for (let k = 0; k < R.len; k++) if (dataAt.has((ip + k) & 0xffff)) return stopAt(ip, `into data the code reads or writes at ${hex((ip + k) & 0xffff)}, never run`);
    for (let k = 1; k < R.len; k++) if (ranAt.has((ip + k) & 0xffff)) return stopAt(ip, `out of step with code MIRAGE ran at ${hex((ip + k) & 0xffff)}, never run`);
    for (let k = 1; k < 16; k++) { const p = (ip - k) & 0xffff; if (ranAt.has(p) && dec(p).len > k) return stopAt(ip, `inside an instruction MIRAGE ran at ${hex(p)}, never run`); }
    return { ...R, unrun: true };
  };
  const dec = (ip) => {
    if (!decoded.has(ip)) {
      // Code outside the image is memory the program wrote at run time, or a path never taken (an
      // intro whose last LOOP falls off its end): reaching it stops the program.
      if (ip < imageStart || ip >= imageEnd) decoded.set(ip, { ip, len: 1, kind: 'outside', use: 0, def: 0, maybe: 0, undef: 0, fpu: null, text: 'outside the image' });
      // A program translated from a profile (game.mjs) has the code MIRAGE ran: a path it never took
      // stops the C there (exit 6), and what lies beyond it is not decoded at all.
      else if (opts.closureStops?.has(here(ip))) decoded.set(ip, stopAt(ip, `not translatable (${opts.closureStops.get(here(ip))}), never run`));
      else if (profile && profile.ips && !profile.ips.has(here(ip))) decoded.set(ip, opts.closure ? unrun(ip) : stopAt(ip, 'not run in the profile'));
      else if (vol && vol.has(ip) && !PREFIXES.has(m[ip]) && !((m[ip] >= 0x70 && m[ip] <= 0x7f) || m[ip] === 0xeb)) decoded.set(ip, variants(m, ip, vol, state.flags, iopts));
      else decoded.set(ip, translateInsn(m, ip, vol, state.flags, iopts));
    }
    return decoded.get(ip);
  };
  // A SHORT FUNCTION (the function model inlines it at its calls rather than handing it the state):
  // no call through memory or a register, no jump through memory, every path ending in a RET, its own
  // instructions and those of the short functions it calls at most INLINE_MAX (opts.inlineMax). Lode
  // Runner's retrace poll calls one (in ax,dx; and ax,8; ret) each time round: handed over in rc_S, a
  // call costs some 120 loads and stores for those three. It was leaves only (straight-line, forward
  // branches, 24 instructions) until Digger: 160 short functions, many with a loop or a call of their
  // own, each call a JavaScript call, a stack check and the hand-over -- slower under PRISM than MIRAGE.
  const INLINE_MAX = opts.inlineMax ?? 48;
  const inlineCost = (t, path = []) => {
    const cache = opts.leafCache ?? (opts.leafCache = new Map());
    if (cache.has(t)) return cache.get(t);
    if (path.includes(t) || path.length >= 6) return Infinity;           // recursion, or too deep
    let cost = 0;
    const seen = new Set(), st = [t];
    while (cost <= INLINE_MAX && st.length) {
      const ip = st.pop();
      if (seen.has(ip)) continue;
      seen.add(ip); cost++;
      const R = dec(ip), nx = (ip + R.len) & 0xffff;
      if (R.kind === 'op') { if (nx <= ip) cost = Infinity; else st.push(nx); }
      else if (R.kind === 'jcc' || R.kind === 'jmp') { if (R.target <= ip || nx <= ip) cost = Infinity; else { st.push(R.target); if (R.kind === 'jcc') st.push(nx); } }
      else if (R.kind === 'call') { cost += inlineCost(R.target, [...path, t]); st.push(nx); }
      else if (R.kind !== 'ret' && R.kind !== 'unseen') cost = Infinity;
    }
    if (cost > INLINE_MAX) cost = Infinity;
    cache.set(t, cost);
    return cost;
  };
  const leafOf = (t) => inlineCost(t) <= INLINE_MAX;
  const nodes = [];
  if (opts._holder) opts._holder.nodes = nodes;
  const byKey = new Map();
  const nodeOf = (ctx, ip) => {
    const k = `${ctx.join(',')}|${ip}`;
    let id = byKey.get(k);
    if (id === undefined) { id = nodes.length; byKey.set(k, id); nodes.push({ id, ip, ctx, R: null, succ: null }); work.push(id); }
    return id;
  };
  const work = [];
  const retCandidates = [];
  if (snap) {
    const ssb = state.seg[2] * 16, csb = state.seg[1] * 16;
    // (512 words up to the stack's top: callers' locals can be deep -- Keen 3's caller is 43 words up)
    for (let k = 0; k < 512 && state.reg[4] + 2 * k < 0x10000; k++) {
      const a = snap.mem[(ssb + ((state.reg[4] + 2 * k) & 0xffff)) & 0xfffff] | (snap.mem[(ssb + ((state.reg[4] + 2 * k + 1) & 0xffff)) & 0xfffff] << 8);
      const at = (x) => snap.mem[(csb + (x & 0xffff)) & 0xfffff];
      const afterCall = at(a - 3) === 0xe8 || (at(a - 2) === 0xff && ((at(a - 1) >> 3) & 7) === 2 && (at(a - 1) >> 6) === 3);
      if (afterCall && !retCandidates.includes(a)) retCandidates.push(a);
    }
  }
  // A RET past every call (in the program, not a function or the handler) returns to a word some code
  // pushed: a return address on the snapshot's stack (above), or one a PUSH imm16 pushed by hand --
  // HELIUM's `push 0x12c` then falling into a routine whose RET is its CALL. Each such RET branches to
  // every candidate; a word that is none of them stops the C (exit 3), zero leaves (DOS's PSP word).
  const retNodes = [], pushVals = new Set();
  const entry = nodeOf([], state.eip);
  // A pushed word is a candidate only where an instruction the discovery reached begins: a return
  // address into code, not a value pushed as data. Found ones open new paths, so the discovery goes on.
  // A jump's or call's table (tableForm), read and validated: the words at its addresses, in the segment
  // its operand names -- CS, or the segment register's value at the snapshot or CS's, the one in which
  // every target MIRAGE saw taken there is in the table (none seen: the register's value at the snapshot,
  // an assumption the log says; the C reads the table as it runs either way). Every word must be code:
  // in the image, decoding to an instruction translated or translatable (the closure's tests). A table
  // with one word that is not is refused whole (its targets remain those seen); a call's targets are
  // also functions the model must accept (translateProgram drops a table whose function it refuses).
  const tableTargets = (ip, R, call) => {
    if (!opts.tables || !snap || !R.via) return [];
    const key = here(ip), log = opts.tableLog, seen = (profile.ind.get(key) ?? []).filter((t) => t < 0x10000 || Math.floor(t / 0x10000) === S).map((t) => t & 0xffff);
    const note = (o) => { if (log) log.set(key, { at: `${inMain ? '' : `${hex(S)}:`}${hex(ip)}`, text: R.text, seen: seen.length, ...o }); return o.targets ?? []; };
    const f = tableForm(ip, R, decoded, dec);
    if (f.why) return note({ why: f.why, path: f.path });
    // A POINTER (a word at a constant address, called or jumped through): the constants the code stores
    // there -- MOV WORD [addr],imm (C7 06) anywhere in this segment, zero aside, each store an instruction MIRAGE ran
    // or the closure accepts, each constant code as a table's word.
    if (f.single) {
      const { addr } = f.single, ts = [];
      for (let a = imageStart; a + 6 <= imageEnd; a++) {
        if (m[a] !== 0xc7 || m[a + 1] !== 0x06 || (m[a + 2] | (m[a + 3] << 8)) !== addr) continue;
        let st = a;
        if (a > 0 && [0x26, 0x2e, 0x36, 0x3e].includes(m[a - 1])) st = a - 1;   // (a segment prefix)
        const P = dec(st);
        if (P.kind !== 'op' || !/^mov word \[/.test(P.text)) continue;
        const t = m[a + 4] | (m[a + 5] << 8);
        if (t && !ts.includes(t)) ts.push(t);   // (zero: no pointer, the code checks before it calls)
      }
      if (!ts.length) return note({ why: `a pointer at ${hex(addr)} no constant is stored to` });
      for (const t of ts) {
        if (opts.rejected?.has(here(t))) return note({ why: `${hex(t)}: a function the model refused` });
        if (t < imageStart || t >= imageEnd) return note({ why: `${hex(t)}: stored to ${hex(addr)}, outside the image` });
        const T = dec(t);
        if (T.kind === 'unseen' || T.kind === 'outside') return note({ why: `${hex(t)}: stored to ${hex(addr)}: ${T.why ?? T.text}` });
      }
      if (call) for (const t of ts) if (!seen.includes(t)) opts.tentative?.add(here(t));
      return note({ targets: ts, words: 1, added: ts.filter((t) => !seen.includes(t)).length, assumed: `the constants stored to ${hex(addr)}` });
    }
    if (f.seg !== 1 && !seen.length && f.segWritten) return note({ why: `${SREG[f.seg]} loaded on the way to a jump MIRAGE never took` });
    const segs = f.seg === 1 ? [S] : seen.length ? [...new Set([state.seg[f.seg], S])] : [state.seg[f.seg]];
    // (the table as the snapshot holds it, or as the profile's end does: one the program fills itself)
    let words = null;
    for (const mem of [snap.mem, opts.endMem]) for (const sg of mem && !words ? segs : []) {
      const w = f.addrs.map((a) => mem[(sg * 16 + a) & 0xfffff] | (mem[(sg * 16 + ((a + 1) & 0xffff)) & 0xfffff] << 8));
      if (seen.every((t) => w.includes(t))) { words = w; break; }
    }
    // A segment register the path does not show (a handler's own DS): the segment in which the words hold
    // every target MIRAGE saw there -- at least three of them, and one table only, whatever segment.
    let found = '';
    const ck = `${key}|${f.addrs[0]}|${f.addrs.length}`, cache = opts.segCache;
    if (!words && f.seg !== 1 && seen.length >= 3 && cache?.has(ck)) ({ words, found } = cache.get(ck));
    else if (!words && f.seg !== 1 && seen.length >= 3) {
      const tables = new Map();
      for (const mem of [snap.mem, opts.endMem]) if (mem) for (let sg = 0; sg < 0x10000; sg++) {
        const rd = (a) => mem[(sg * 16 + a) & 0xfffff] | (mem[(sg * 16 + ((a + 1) & 0xffff)) & 0xfffff] << 8);
        const w = f.addrs.map(rd);
        if (seen.every((t) => w.includes(t))) tables.set(w.join(','), [w, sg]);
        if (tables.size > 1) break;
      }
      if (tables.size === 1) { const [[w, sg]] = tables.values(); words = w; found = `${SREG[f.seg]} found to be ${hex(sg)} by the ${seen.length} targets MIRAGE saw`; }
      cache?.set(ck, { words, found });
    }
    if (!words) return note({ why: `the targets MIRAGE saw are not in the table (${f.addrs.length} words at ${hex(f.addrs[0])})` });
    const ts = [...new Set(words)];
    for (const t of ts) {
      if (opts.rejected?.has(here(t))) return note({ why: `${hex(t)}: a function the model refused` });
      if (t < imageStart || t >= imageEnd) return note({ why: `${hex(t)}: outside the image` });
      const T = dec(t);
      if (T.kind === 'unseen' || T.kind === 'outside') return note({ why: `${hex(t)}: ${T.why ?? T.text}` });
    }
    if (call) for (const t of ts) if (!seen.includes(t)) opts.tentative?.add(here(t));
    return note({ targets: ts, words: f.addrs.length, added: ts.filter((t) => !seen.includes(t)).length, ...(f.seg !== 1 && !seen.length ? { assumed: `${SREG[f.seg]} as at the snapshot` } : {}), ...(found ? { assumed: found } : {}) });
  };
  const discover = (N) => {
    const R = dec(N.ip);
    N.R = R;
    // A call to a function the model refused (translateProgram: entered only from code MIRAGE never ran
    // or a table's): refused here too, a stop where that code is.
    if (opts.rejected?.size && ((R.kind === 'call' && opts.rejected.has(here(R.target))) || (R.kind === 'callfar' && opts.rejected.has(codeKey(R.far.seg, R.far.off, mainCs))))) refuse(N.ip, `${R.text}: a function the model refused`);
    const next = (N.ip + R.len) & 0xffff;
    if (!func && !isr && R.pushImm !== undefined) pushVals.add(R.pushImm);
    if (R.kind === 'op') N.succ = [nodeOf(N.ctx, next)];
    else if (R.kind === 'jcc' || R.kind === 'loop' || R.kind === 'jcxz') N.succ = [nodeOf(N.ctx, next), nodeOf(N.ctx, R.target)];
    else if (R.kind === 'jmp') N.succ = [nodeOf(N.ctx, R.target)];
    else if (R.kind === 'jccv') N.succ = [nodeOf(N.ctx, next), ...R.vd.targets.map((t) => nodeOf(N.ctx, t))];
    else if (R.kind === 'jmpv') N.succ = R.vd.targets.map((t) => nodeOf(N.ctx, t));
    else if (R.kind === 'jmpi') {
      const seen = (profile.ind.get(here(N.ip)) ?? []).map((t) => t & 0xffff);
      N.succ = [...new Set([...seen, ...tableTargets(N.ip, R, false)])].map((t) => nodeOf(N.ctx, t));
      for (const id of N.succ) if (!seen.includes(nodes[id].ip) && !nodes[id].R) nodes[id].spec = true;   // (a table's: never taken there)
    }
    else if (R.kind === 'callm') {
      // Through a register or memory, to the targets the profile saw (and its table's): each a function of its own.
      const ts = [...new Set([...(profile.ind.get(here(N.ip)) ?? []), ...tableTargets(N.ip, R, true).map(here)])];
      if (!opts.allCalls) refuse(N.ip, `${R.text}: a call through memory needs the function model`);
      for (const t of ts) funcs.add(t);
      N.ret = next; N.fcalls = ts; N.succ = [nodeOf(N.ctx, next)];
    } else if (R.kind === 'call' && opts.allCalls && !leafOf(R.target)) {
      // THE FUNCTION MODEL (game.mjs): every CALL's target a C function of its own, the machine state
      // handed over in rc_S (translateProgram) -- but a short one, inlined (leafOf).
      funcs.add(here(R.target));
      N.ret = next; N.fcall = here(R.target);
      N.succ = [nodeOf(N.ctx, next)];
    } else if (R.kind === 'callfar' || R.kind === 'callmf') {
      // A FAR CALL (an .EXE's): to a function of its own, in its own segment -- CS pushed with the
      // return address, the callee's RETF returning both (opts.farFuncs: the functions entered so).
      if (!opts.allCalls) refuse(N.ip, `${R.text}: a far call needs the function model`);
      // (a handler chaining to the BIOS's INT 8 by PUSHF and a far call through its saved vector:
      // MIRAGE's own, src/bios.js -- modelled where it is called, not a function of the program's)
      const all = R.kind === 'callfar' ? [codeKey(R.far.seg, R.far.off, mainCs)] : (profile.ind.get(here(N.ip)) ?? []);
      const bios = all.filter((t) => t >= 0x10000 && Math.floor(t / 0x10000) === 0xf000), ts = all.filter((t) => !bios.includes(t));
      if (bios.some((t) => t !== 0xf0000008 && t !== 0xf0000009)) refuse(N.ip, `${R.text}: a far call into the BIOS at f000:${hex(bios.find((t) => t !== 0xf0000008 && t !== 0xf0000009) & 0xffff)}`);
      // A far call through memory MIRAGE never saw made (the static closure): a handler chaining to the
      // vector it replaced -- the BIOS's INT 8 or INT 9, both modelled, the C checking which it reads.
      if (opts.closure && R.kind === 'callmf' && !all.length) bios.push(0xf0000008, 0xf0000009);
      for (const t of ts) { funcs.add(t); opts.farFuncs?.add(t); }
      N.ret = next; N.fcalls = ts; N.bios = bios; N.far = true; N.succ = [nodeOf(N.ctx, next)];
    } else if ((R.kind === 'retf' || R.kind === 'jmpmf') && func && !N.ctx.length) {
      // A function's RETF: to its caller, CS and IP as they were on the stack when it was entered -- a
      // far call's, or a near call's after PUSH CS (the same segment's far procedure). A JMP FAR through
      // memory, there, the same return once the C checks its target is (a runtime library's, having
      // popped its return address to grow the stack). Either is checked as it runs (exit 3).
      N.succ = [];
    } else if (R.kind === 'retf' || R.kind === 'jmpmf') {
      refuse(N.ip, `${R.text} outside a function`);
    } else if (R.kind === 'ret' && func && func.far && !N.ctx.length) {
      refuse(N.ip, `${R.text} in a function entered by a far call`);
    }
    else if (R.kind === 'calli' && !indirect.has(N.ip)) { pendingCalls.push(N.id); N.succ = [nodeOf(N.ctx, next)]; }
    else if (R.kind === 'calli' && funcs.has(here(indirect.get(N.ip)))) { N.ret = next; N.fcall = here(indirect.get(N.ip)); N.calli = indirect.get(N.ip); N.succ = [nodeOf(N.ctx, next)]; }
    else if (R.kind === 'calli') {
      const t = indirect.get(N.ip);
      if (N.ctx.includes(next) || (func && here(t) === func.entry)) { funcs.add(here(t)); throw new Restart(); }
      if (N.ctx.length >= 8) refuse(N.ip, 'calls nested more than 8 deep');
      N.ret = next; N.calli = t;
      N.succ = [nodeOf([...N.ctx, next], t)];
    } else if (R.kind === 'call' && funcs.has(here(R.target))) {
      // A call to a function of its own: the return address pushed, the function run, and on.
      N.ret = next; N.fcall = here(R.target);
      N.succ = [nodeOf(N.ctx, next)];
    } else if (R.kind === 'call') {
      if (N.ctx.includes(next) || (func && here(R.target) === func.entry)) { funcs.add(here(R.target)); throw new Restart(); }   // recursion: a function of its own
      if (N.ctx.length >= 8) refuse(N.ip, 'calls nested more than 8 deep');
      N.ret = next;
      N.succ = [nodeOf([...N.ctx, next], R.target)];
    } else if (func && R.kind === 'ret' && !N.ctx.length) {
      N.succ = [];        // the function's own RET
    } else if (R.kind === 'ret' && N.ctx.length) {
      N.ret = N.ctx[N.ctx.length - 1];
      N.succ = [nodeOf(N.ctx.slice(0, -1), N.ret)];
    } else if (R.kind === 'iret' || R.kind === 'jmpfar') {
      // An interrupt handler's two ends: IRET, or chaining to the BIOS's own timer handler.
      if (!isr) refuse(N.ip, `${R.text} outside an interrupt handler`);
      // Its target as the program wrote it, when it patches the jump (an old vector saved into its own
      // code): the one the profile saw taken, checked as the C runs (the emission).
      const bios = 0xf000 * 0x10000 + isr.vector, seen = profile && profile.ind && profile.ind.get(here(N.ip));
      if (R.kind === 'jmpfar' && seen && seen.length && seen.every((t) => t === bios)) N.patched = !(R.far.seg === 0xf000 && R.far.off === isr.vector);
      else if (R.kind === 'jmpfar' && !(R.far.seg === 0xf000 && R.far.off === isr.vector)) refuse(N.ip, `${R.text}: of the far jumps only the one to the BIOS's own handler (f000:${hex(isr.vector)}) is modelled`);
      N.succ = [];
    } else if (isr && (R.kind === 'ret' || R.kind === 'exit' || R.kind === 'exit21')) {
      // The program's end reached from a handler (omniscent's key handler on ESC: its exit routine,
      // which resets SP and returns to DOS): the run ends there (rc_end in the C, see the emission).
      N.succ = [];
    } else if (isr && R.kind === 'outside') {
      refuse(N.ip, `${R.text} in an interrupt handler`);
    } else if (R.kind === 'ret') {
      // A RET past every call this translation saw: into a caller that called before the snapshot (the
      // words on its stack that follow a near CALL), or to an address pushed by hand (retCandidates).
      N.succ = retCandidates.map((a) => nodeOf([], a));
      retNodes.push(N.id);
    } else N.succ = [];        // exit: leave the program
    // STI in a handler is allowed: nothing is delivered while a handler runs -- the C checks only at the
    // program's points, and the oracle does not deliver until the handler's IRET (oracle.mjs delivery).
    if (!opts.fpuShared && isr && (R.fpu !== null || R.fninit)) refuse(N.ip, `${R.text} in an interrupt handler: the x87 is not handed to it`);
    if (!opts.fpuShared && func && (R.fpu !== null || R.fninit)) refuse(N.ip, `${R.text} in a function of its own: the x87 is not handed to it yet`);
  };
  for (let more = true; more;) {
  while (work.length) {
    const N = nodes[work.pop()], nf = funcs ? funcs.size : 0;
    try { discover(N); } catch (e) {
      // An instruction MIRAGE never ran that the model refuses where it stands (a RETF outside a
      // function, a far call into the BIOS...): not translated, a stop naming why.
      if (!(e instanceof Refused) || !(N.R?.unrun || N.spec)) throw e;
      const R = stopAt(N.ip, `not translatable (${e.message.replace(/^[0-9a-f]+: /, '')}), never run`);
      decoded.set(N.ip, R); N.R = R; N.succ = []; delete N.ret; delete N.fcall; delete N.fcalls; delete N.calli;
    }
    // Code reached only along a path MIRAGE never took (code it never ran, a table's target it never
    // jumped to): what it reaches is too, even code MIRAGE ran in another context (another unit's).
    if (N.spec || N.R.unrun) for (const id of N.succ ?? []) if (!nodes[id].R) nodes[id].spec = true;
    // ...and the functions it calls first: tentative, as a table's (translateProgram).
    if ((N.spec || N.R.unrun) && funcs && funcs.size > nf) for (const t of [...funcs].slice(nf)) opts.tentative?.add(t);
  }
  more = false;
  for (const v of pushVals) if (!retCandidates.includes(v) && decoded.has(v) && decoded.get(v).kind !== 'outside' && decoded.get(v).kind !== 'unseen') {
    retCandidates.push(v); more = true;
    for (const id of retNodes) nodes[id].succ.push(nodeOf([], v));
  }
  }
  // A call to functions of their own: N.fcalls, its possible targets (one, but for a call through memory).
  for (const N of nodes) if (N.fcall !== undefined && !N.fcalls) N.fcalls = [N.fcall];
  const collect = !!opts._collect;
  // 1b. CALLs through a register: the register's value there, if it is the same constant on every path
  // (forward constant propagation from the entry state; a pending CALL is taken, optimistically, to
  // change nothing). Resolved, the call is translated to that target and the whole translation starts
  // again; the C checks the register against it at run time (exit 3), so a wrong guess stops it.
  if (pendingCalls.length) {
    const vals = regConstants(nodes, entry, func || isr ? null : state.reg);
    let found = false;
    for (const id of pendingCalls) {
      const N = nodes[id], v = vals.get(id)?.[N.R.reg];
      if (typeof v !== 'number' || Number.isNaN(v)) refuse(N.ip, `${N.R.text}: the register's value there is not one constant`);
      indirect.set(N.ip, v); found = true;
    }
    if (found) throw new Restart();
  }
    // Instructions may overlap (paralaxa jumps into the middle of one): each decoding is its own node,
  // and the guard covers the bytes of both.
  // 2. Flag liveness, backward to a fixed point. A conditional ("maybe") definition is a use.
  // A function's own returns: RET, and a far function's RETF (or JMP FAR back to its caller).
  const RETS = new Set(['ret', 'retf', 'jmpmf']), fret = (N) => !!func && RETS.has(N.R.kind) && !N.ctx.length;
  const liveness = (retOut) => {
    const liveIn = new Array(nodes.length).fill(0), liveOut = new Array(nodes.length).fill(0);
    for (let changed = true; changed;) {
      changed = false;
      for (let k = nodes.length - 1; k >= 0; k--) {
        const N = nodes[k], R = N.R;
        let out = 0;
        for (const s of N.succ) out |= liveIn[s];
        if (fret(N)) out = retOut;      // what its callers read after it
        // A call to a function reads what it reads, and writes what it writes on every path; the rest
        // passes through it. Until known, it reads every flag and writes none.
        const f = N.fcalls ? callInfo(N) : null;
        const use = f ? f.reads : R.use, def = f ? f.def : R.def;
        const inn = use | R.maybe | (out & ~def);
        if (out !== liveOut[k] || inn !== liveIn[k]) { liveOut[k] = out; liveIn[k] = inn; changed = true; }
      }
    }
    return { liveIn, liveOut };
  };
  const { liveIn, liveOut } = liveness(func ? (fi(func.entry).ret ?? ALL) : 0);
  // What this translation's calls leave live after them: their functions' RETs must keep it. (Under
  // translateProgram, reported to it rather than recorded here.)
  let grew = false;
  const callRet = new Map();
  if (collect) for (const N of nodes) if (N.fcalls) for (const t of N.fcalls) callRet.set(t, (callRet.get(t) ?? 0) | liveOut[N.id]);
  if (!collect) for (const N of nodes) if (N.fcall !== undefined) {
    const f = { ...fi(N.fcall) }, r = (f.ret ?? 0) | liveOut[N.id];
    if (r !== f.ret) { f.ret = r; funcInfo.set(N.fcall, f); grew = true; }
  }
  if (grew && func && nodes.some((N) => N.fcall === func.entry)) throw new Restart();   // its own RET
  // Not while a function's flags are still assumed: the translation starts again once they are known,
  // and the check is made then.
  const usesPending = collect ? !opts._final : nodes.some((N) => N.fcall !== undefined && fi(N.fcall).reads === undefined) || (func && fi(func.entry).ret === undefined);
  for (const N of nodes) {
    if (usesPending || !(liveOut[N.id] & N.R.undef)) continue;
    if (!opts.optimisticShift && [...decoded.values()].some((R) => /,cl$/.test(R.text) && /^(rol|ror|rcl|rcr|shl|shr|sal|sar) /.test(R.text))) return translateCom(com, state, { ...opts, optimisticShift: true });
    refuse(N.ip, `${N.R.text} leaves a flag undefined (mask ${hex(N.R.undef & liveOut[N.id], 3)}) that a later instruction reads`);
  }
  // 3. The x87 stack top, forward. A path that has not run FNINIT yet has an unknown top (null); two
  // paths that disagree give a conflict (-1). Either is fine where no x87 instruction reads it before
  // the next FNINIT (lattice's pixel loop re-enters its head with three values left on the stack and
  // resets it there); an x87 instruction that meets one is refused.
  const top = new Map();
  // MIRAGE starts a program with the x87 reset (top 0, empty registers that read as 0).
  // ROTATION (fpuRot, the retry when an x87 instruction meets a conflict): where two paths bring
  // different tops, the second keeps the first one's, and its edge renames the eight registers
  // (a rotation: the x87 stack is a ring of eight) -- the stack stays static, the cost is on that edge.
  // TOP itself, which FNSTSW reports, is kept right by `tadj`, the rotations made since FNINIT.
  const rot = new Map();      // "from>to" -> [top the edge brings, top the node keeps]
  const fw = [[entry, state.ftop ?? null, -1]];
  while (fw.length) {
    const [id, t, from] = fw.pop();
    const N = nodes[id], R = N.R;
    if (opts.fpuDyn) { if (!top.has(id)) { top.set(id, 'dyn'); for (const s of N.succ) fw.push([s, 'dyn', id]); } continue; }
    let tin = t;
    if (top.has(id)) {
      const was = top.get(id);
      if (was === t || was === -1) continue;
      if (opts.fpuRot && typeof t === 'number' && typeof was === 'number') { rot.set(`${from}>${id}`, [t, was]); continue; }
      tin = -1;
    }
    top.set(id, tin);
    let tout = tin;
    if (R.fninit) tout = 0;
    else if (R.fpu !== null) {
      if ((tin === null || tin < 0) && !opts.fpuDyn && !opts.fpuRot && tin !== null) return translateCom(com, state, { ...opts, [process.env.RC_FPUDYN ? 'fpuDyn' : 'fpuRot']: true });
      if (tin === null || tin < 0) refuse(N.ip, tin === null ? 'x87 use before FNINIT: the stack top is unknown' : 'the x87 stack top differs between the paths that reach this instruction');
      tout = (tin + R.fpu) & 7;
    }
    for (const s of N.succ) fw.push([s, tout, id]);
  }
  if (rot.size) for (const N of nodes) if (N.R.fpu !== null || N.R.fninit) N.R.tadj = true;
  const rotCode = (from, to) => {
    const r = rot.get(`${from}>${to}`);
    if (!r) return '';
    const [tf, tt] = r;
    let c = '';
    for (let i = 0; i < 8; i++) c += `r${i}=p${(tf + i) & 7};`;
    for (let i = 0; i < 8; i++) c += `p${(tt + i) & 7}=r${i};`;
    return `${c}tadj=(tadj+${(tf - tt) & 7})&7;`;
  };
  // 3b. DF, forward, the same way: CLD and STD set it, everything else keeps it; a string
  // instruction where the paths disagree is refused. (POPF of DF=1 stops the program at run time.)
  const dfAt = new Map();
  // A handler starts with the DF of whatever it interrupted: the program's at its delivery points when
  // they all agree (isr.df), else unknown -- and its IRET checks the frame's DF against the interrupted one.
  const fd = [[entry, isr ? (isr.df ?? -1) : func ? (func.df ?? -1) : (state.flags >> 10) & 1]];
  while (fd.length) {
    const [id, f] = fd.pop();
    const N = nodes[id], R = N.R;
    let fin = f;
    if (dfAt.has(id)) { const was = dfAt.get(id); if (was === f || was === -1) continue; fin = -1; }
    dfAt.set(id, fin);
    const fout = R.setDf ?? (N.fcalls && collect ? callDfOut(N, fin) : fin);
    for (const s of N.succ) fd.push([s, fout]);
  }
  // A recursive call that enters the function with another DF than it was translated for: the function
  // then takes its DF at run time (fD) from its entry.
  if (!collect && func && func.df !== -1 && nodes.some((N) => N.fcall === func.entry && dfAt.get(N.id) !== func.df)) return translateCom(com, state, { ...opts, func: { ...func, df: -1 } });
  // 4. Basic blocks: leaders are the entry, every branch target, and what follows a branch.
  const leaders = new Set([entry]);
  const preds = new Array(nodes.length).fill(0);
  for (const N of nodes) for (const s of N.succ) preds[s]++;
  for (const N of nodes) {
    if (N.R.kind !== 'op') for (const s of N.succ) leaders.add(s);
    else if (preds[N.succ[0]] > 1) leaders.add(N.succ[0]);
  }
  for (const N of nodes) if (preds[N.id] !== 1 && N.id !== entry) leaders.add(N.id);
  // THE TIMER'S DELIVERY POINTS (irq): every block head, where the C checks whether a tick is due --
  // and the oracle (tools/recomp/oracle.mjs) delivers MIRAGE's at exactly these addresses, so both
  // take it before the same instruction at the same count. An address that heads a block in one call
  // context heads one in every context, or the oracle could deliver where the C does not look. The
  // instruction after STI is not one: MIRAGE's block runs it with the STI (the interrupt shadow).
  if (frameAt !== null) for (const N of nodes) if (frameAt.has(N.ip)) leaders.add(N.id);
  let checkIps = null;
  if (irq) {
    for (let grew = true; grew;) {
      grew = false;
      const ips = new Set([...leaders].map((L) => nodes[L].ip));
      for (const N of nodes) if (ips.has(N.ip) && !leaders.has(N.id)) { leaders.add(N.id); grew = true; }
    }
  }
  const blocks = new Map();
  const frameIns = [];        // the instructions that are frame points (port 60h, INT 16h)
  for (const L of leaders) {
    const blk = [];
    for (let id = L; ;) {
      const N = nodes[id];
      blk.push(N);
      if (N.R.kind !== 'op' || leaders.has(N.succ[0])) break;
      id = N.succ[0];
    }
    blocks.set(L, { ip: nodes[L].ip, nodes: blk, n: blk.length, succ: blk[blk.length - 1].succ });
  }
  const inLoop = cyclicBlocks(blocks, (b) => blockSucc(blocks.get(b)));
  // ...and of those, the LOOP HEADS: every cycle passes one, so a tick waits at most one trip round a
  // loop, and the program carries a few checks rather than one a block (qblove's 119 made rc_main too big
  // for V8 to optimise: six times slower than MIRAGE). Headers by address, as the oracle sees them.
  if (irq) {
    const postSti = new Set();
    for (const N of nodes) if (N.R.sti) for (const s of N.succ) postSti.add(nodes[s].ip);
    // An irreducible graph has no natural loops to name: then the targets of a depth-first search's
    // retreating edges, which cut every cycle as the heads do (every block head checking was a thousand
    // checks in animate, past what PRISM's preprocessor expands).
    let heads;
    try { heads = new Set([...findLoops(blocks, entry).values()].map((Lp) => nodes[Lp.header].ip)); } catch (e) {
      if (!(e instanceof Refused)) throw e;
      heads = new Set();
      const state = new Map(), stack = [[entry, 0]];
      state.set(entry, 1);
      while (stack.length) {
        const top = stack[stack.length - 1], ss = blockSucc(blocks.get(top[0]));
        if (top[1] >= ss.length) { state.set(top[0], 2); stack.pop(); continue; }
        const w = ss[top[1]++];
        if (state.get(w) === 1) heads.add(blocks.get(w).ip);
        else if (!state.has(w)) { state.set(w, 1); stack.push([w, 0]); }
      }
    }
    checkIps = new Set([...heads].filter((ip) => !postSti.has(ip)));
    // A cycle with no natural head (irreducible flow) must have a check too: while one survives the
    // checked blocks' removal, its blocks get one.
    for (;;) {
      const left = cyclicBlocks(blocks, (b) => (checkIps.has(blocks.get(b).ip) ? [] : blocks.get(b).succ.filter((x) => !checkIps.has(blocks.get(x).ip))));
      const add = [...left].map((b) => blocks.get(b).ip).filter((ip) => !postSti.has(ip) && !checkIps.has(ip));
      if (!add.length) break;
      for (const ip of add) checkIps.add(ip);
    }
  }
  // The guard: the bytes of every instruction on a cycle, minus the volatile immediates.
  const guardSet = new Set();
  for (const [L, b] of blocks) if (isr || func || inLoop.has(L)) for (const N of b.nodes) if (!N.R.why) for (let k = 0; k < N.R.len; k++) { const a = (N.ip + k) & 0xffff; if ((!vol || !vol.has(a)) && !(N.R.volBytes && N.R.volBytes.includes(a))) guardSet.add((S - mainCs) * 16 + a); }   // (from the entry segment's base: another segment's code too)
  // Frame points: a read of port 60h (or of DX) and INT 16h. A program with none gets one at the
  // head of its outermost loop (sync 'auto').
  for (const N of nodes) if (N.R.io && ((!kbd && /in a[lx],(0x60|dx)/.test(N.R.text)) || N.R.text === 'int 0x16')) frameIns.push(N.ip);
  // In a handler, `in al,dx` is a device's port (HELIUM's handler polls the AdLib's status at 388h): it
  // stops the C if DX is ever 60h; a read of port 60h itself or INT 16h is refused.
  if (isr && !kbd) {
    for (const R of decoded.values()) if (R.io && /^in a[lx],dx$/.test(R.text) && !R.isrIn) {
      const g = R.gen; R.isrIn = true;
      R.gen = (...a) => { const r = g(...a); return { ...r, c: `if(dx==0x60){printf("${hex(R.ip)}: the keyboard's port read in the timer handler\\n");return 3;}${r.c}` }; };
    }
  }
  if (isr) {
    const hard = frameIns.filter((ip) => !/^in a[lx],dx$/.test(decoded.get(ip).text));
    if (hard.length) refuse(hard[0], 'a frame point (port 60h, INT 16h) in an interrupt handler');
  }
  if (!isr && !func && sync === 'auto' && !frameIns.length && syncAt === null) {
    let loops;
    try { loops = findLoops(blocks, entry); } catch (e) {
      if (!(e instanceof Refused)) throw e;
      // Irreducible flow (animate jumps into an inner loop's latch from before it): no natural loops to
      // name. The frame point is then the one entry of the largest cycle (strongly connected component),
      // when it has a single one -- the outer loop's head, entered only from the code before it.
      const scc = sccOf(blocks, (b) => blockSucc(blocks.get(b)));
      const size = (c) => [...c].reduce((k, b) => k + blocks.get(b).n, 0);
      const big = scc.filter((c) => c.size > 1 || blockSucc(blocks.get([...c][0])).includes([...c][0])).sort((a, b) => size(b) - size(a))[0];
      if (!big) refuse(state.eip, 'no loop and no frame point');
      const entries = [...big].filter((b) => b === entry || [...blocks.keys()].some((p) => !big.has(p) && blockSucc(blocks.get(p)).includes(b)));
      if (entries.length !== 1) refuse(blocks.get([...big][0]).ip, `${e.message}, and its largest cycle has ${entries.length} entries: no frame point to choose`);
      return translateCom(com, state, { ...opts, syncAt: entries[0] });
    }
    const insnsOf = (L) => [...L.body].reduce((k, b) => k + blocks.get(b).n, 0);
    const outer = [...loops.values()].filter((L) => !L.parent).sort((a, b) => insnsOf(b) - insnsOf(a))[0];
    if (!outer) refuse(state.eip, 'no loop and no frame point');
    return translateCom(com, state, { ...opts, syncAt: outer.header });
  }
  const needIc = isr || irq || count || syncAt !== null || frameAt !== null || [...decoded.values()].some((R) => R.io);
  let synth = 0, wantOptimistic = false;
  const N_ip = (b) => b.ip;
  for (const [L, b] of [...blocks]) {
    const lines = [];
    if (L === syncAt) lines.push('rc_ic=ic;if(rc_guard(RC_CSB))return 4;if(rc_sync())return 0;      /* frame point: the head of the main loop */');
    // A game's frame point at an address of its own (game.mjs frameAt): the platform samples there, and
    // its answer 1 ends the run (no ESC to leave by).
    if (frameAt !== null && frameAt.has(b.ip) && !b.synthetic) lines.push('rc_ic=ic;if(rc_guard(RC_CSB))return 4;if(rc_sync())exit(0);      /* frame point */');
    // A tick due, IF set: MIRAGE's serviceTimer (a long gap with IF clear is one tick), then its PIC
    // (not in service, not masked) and the handler, with this block's address on the stack.
    if (checkIps && checkIps.has(b.ip)) {
      const df = dfAt.get(L) === -1 ? 'fD' : dfAt.get(L) === 1 ? 1 : 0;
      lines.push(irq.key != null ? `RC_IRQS(${b.ip},${df});` : `if(rc_clk(ic)>=rc_tnext&&fI&&!rc_inisr&&ic>=rc_from)RC_TICK(${b.ip},${df});`);
    }
    lines.push(`RC_TRACE(${b.ip});`);
    if (needIc) lines.push(`ic+=${b.n};`);
    let term = null;
    b.nodes.forEach((N, k) => {
      const R = N.R;
      // A shift by CL whose zero count would pass an undefined flag on (another shift by CL after it,
      // which may pass everything through, makes them all live): the optimistic form, as below.
      let c;
      try { c = R.gen ? R.gen(liveOut[N.id], top.get(N.id), dfAt.get(N.id)).c : ''; } catch (e) {
        // (While the functions' summaries are still assumed, a round before the last, a call reads every
        // flag: a refusal resting on that waits for the last round, whose C is the one kept.)
        if (!(e instanceof Refused) || !/undefined for a count above 1/.test(e.message)) throw e;
        if (collect && !opts._final) c = '';
        else if (!opts.optimisticShift) { wantOptimistic = true; c = ''; } else throw e;
      }
      c = c.replaceAll('ICK', `${k - b.n}`);   // the instructions of this block not yet retired
      const last = k === b.n - 1;
      const [fall, taken] = N.succ;
      if (R.kind === 'jcc' || R.kind === 'jcxz') term = { kind: 'cond', cond: R.cond, taken, fall };
      else if (R.kind === 'loop') { c = 'cx=(cx-1)&0xffff;'; term = { kind: 'cond', cond: R.cond, taken, fall }; }
      else if (R.kind === 'jmp') term = { kind: 'go', to: N.succ[0] };
      else if (R.kind === 'jccv' || R.kind === 'jmpv') {
        const off = R.kind === 'jccv' ? 1 : 0;
        c = `t0=MEM[csb+${R.vd.dispAt}];`;
        const fail = `printf("${hex(N.ip)}: a jump's displacement became %02x, a value MIRAGE was not seen to give it\\n",t0);return 4;`;
        term = { kind: off ? 'multicond' : 'multi', cond: R.cond, fall: N.succ[0], cases: R.vd.vals.map((v, k) => [v, N.succ[k + off]]), fail };
      }
      else if (R.kind === 'jmpi') {
        c = R.targetCode;
        term = { kind: 'multi', cases: N.succ.map((id) => [nodes[id].ip, id]), fail: `printf("${hex(N.ip)}: ${R.text} to %04x, a target MIRAGE was not seen to take\\n",t0);return 6;` };
      } else if (R.kind === 'callm') {
        c = R.targetCode + push16(N.ret) + N.fcalls.map((t) => `if(t0==${t & 0xffff}){${fcallCode(t, b.n - k - 1)}}else `).join('')
          + `{printf("${hex(N.ip)}: ${R.text} to %04x, a target MIRAGE was not seen to take\\n",t0);return 6;}`;
        term = { kind: 'go', to: N.succ[0] };
      } else if (R.kind === 'callfar') {
        c = `${push16('cs')}${push16(N.ret)}cs=${R.far.seg};csb=cs<<4;${fcallCode(N.fcalls[0], b.n - k - 1)}`;
        term = { kind: 'go', to: N.succ[0] };
      } else if (R.kind === 'callmf') {
        // The BIOS's INT 8 (src/bios.js, its stub at f000:0008 one instruction): 0040:006C bumped, the
        // EOI, and its IRET back after the call with the FLAGS the PUSHF saved -- unless the program
        // hooked INT 1Ch, which MIRAGE's BIOS would then call (not modelled).
        // The BIOS's INT 9 (f000:0009): the 8042's output buffer emptied (its port 60h read) and IRQ1's EOI.
        const iret = `cs=RW(ssb+((sp+2)&0xffff));csb=cs<<4;t2=RW(ssb+((sp+4)&0xffff));sp=(sp+6)&0xffff;`
          + `if(((t2>>10)&1)!=fD||(t2&0x100)){printf("${hex(N.ip)}: the BIOS's IRET changes DF or sets TF\\n");return 5;}`
          + `fC=t2&1;fP=(t2>>2)&1;fA=(t2>>4)&1;fZ=(t2>>6)&1;fS=(t2>>7)&1;fO=(t2>>11)&1;fI=(t2>>9)&1;}else `;
        const biosTick = (N.bios ?? []).map((t) => (t === 0xf0000008
          ? `if(t1==0xf000&&t0==8){if(RW(0x72)!=0xf000){printf("${hex(N.ip)}: the BIOS's INT 8 with an INT 1Ch hook\\n");return 3;}ic+=1;RL(0x46c)=RL(0x46c)+1;rc_isr0=0;${iret}`
          : `if(t1==0xf000&&t0==9){ic+=1;rc_kobf=0;rc_isr1=0;${iret}`)).join('');
        c = R.targetCode + push16('cs') + push16(N.ret) + 'cs=t1;csb=cs<<4;' + biosTick
          + N.fcalls.map((t) => `if(t1==${t >= 0x10000 ? Math.floor(t / 0x10000) : mainCs}&&t0==${t & 0xffff}){${fcallCode(t, b.n - k - 1)}}else `).join('')
          + `{printf("${hex(N.ip)}: ${R.text} to %04x:%04x, a target MIRAGE was not seen to take\\n",t1,t0);return 6;}`;
        term = { kind: 'go', to: N.succ[0] };
      } else if (R.kind === 'unseen') { c = ''; term = { kind: 'exit', stop: true, c: `printf("${inMain ? '' : `${hex(S)}:`}${hex(N.ip)}: ${R.why && R.why !== 'not run in the profile' ? R.why.replace(/["\\%]/g, '') : 'a path MIRAGE did not take in the profile'}\\n");return 6;` }; }
      else if (R.kind === 'calli') {
        const chk = `if(${R16[R.reg]}!=${N.calli}){printf("${hex(N.ip)}: ${R.text} to %04x, translated to ${hex(N.calli)}\\n",${R16[R.reg]});return 3;}`;
        c = chk + push16(N.ret) + (N.fcall !== undefined ? fcallCode(N.fcall, b.n - k - 1) : '');
        term = { kind: 'go', to: N.succ[0] };
      } else if (R.kind === 'call' && N.fcall !== undefined) { c = `${push16(N.ret)}${fcallCode(N.fcall, b.n - k - 1)}`; term = { kind: 'go', to: N.succ[0] }; }
      else if (R.kind === 'call') { c = push16(N.ret); term = { kind: 'go', to: N.succ[0] }; }
      else if (isr && R.kind === 'ret' && !N.ctx.length) term = { kind: 'exit', c: `t0=RW(ssb+sp);sp=(sp+${2 + R.imm})&0xffff;if(t0==0){rc_ic=ic+1;rc_end();}printf("${hex(N.ip)}: ret to %04x from an interrupt handler\\n",t0);return 3;` };
      else if (isr && R.kind === 'exit') term = { kind: 'exit', c: 'rc_ic=ic;rc_end();' };
      else if (isr && R.kind === 'exit21') term = { kind: 'exit', c: `if((ax>>8)==0x4c){rc_ic=ic;rc_end();}printf("${hex(N.ip)}: int 21h ah=%02x where the exit was expected\\n",ax>>8);return 3;` };
      else if (func && (R.kind === 'retf' || R.kind === 'jmpmf') && !N.ctx.length) {
        const pop = R.kind === 'retf' ? `t0=RW(ssb+sp);t1=RW(ssb+((sp+2)&0xffff));sp=(sp+${4 + R.imm})&0xffff;` : R.targetCode;
        // Entered by a far call: back to its caller's CS and IP. By a near call: to its caller's IP in
        // this segment, whatever word was above the return address when it was entered (a caller's
        // PUSH CS before the CALL, or the function's own, under its return address).
        const back = func.far ? `t1!=rc_retcs` : `t1!=${S}`;
        // (to an INT 20h -- the PSP's first word: a program's end the DOS 1 way, its PSP and 0 pushed early)
        term = { kind: 'exit', c: `${pop}${R.kind === 'retf' ? 'if(RW(((t1<<4)+t0)&0xfffff)==0x20cd){rc_ic=ic+1;rc_end();}' : ''}if(t0!=rc_ret||${back}){printf("${hex(N.ip)}: ${R.text} to %04x:%04x, not to its caller's %04x:%04x\\n",t1,t0,rc_retcs,rc_ret);return 3;}cs=t1;csb=cs<<4;RC_PUTF return 0;` };
      }
      else if (func && R.kind === 'ret' && !N.ctx.length) term = { kind: 'exit', c: `t0=RW(ssb+sp);sp=(sp+${2 + R.imm})&0xffff;if(t0!=rc_ret){printf("${hex(N.ip)}: ret to %04x, not to its caller's %04x\\n",t0,rc_ret);return 3;}RC_PUTF return 0;` };
      else if (R.kind === 'ret' && N.ctx.length) {
        c = `t0=RW(ssb+sp);sp=(sp+${2 + R.imm})&0xffff;if(t0!=${N.ret}){printf("${hex(N.ip)}: ret to %04x, not to its call\\n",t0);return 3;}`;
        term = { kind: 'go', to: N.succ[0] };
      } else if (R.kind === 'ret' && !func) {
        c = `t0=RW(ssb+sp);sp=(sp+${2 + R.imm})&0xffff;`;
        term = { kind: 'multi', cases: N.succ.map((id) => [nodes[id].ip, id]), fail: `if(t0==0){rc_ic=ic+1;rc_end();}printf("${hex(N.ip)}: ret to %04x: no such return site\\n",t0);return 3;` };
      } else if (R.kind === 'ret') term = { kind: 'exit', c: 't0=RW(ssb+sp);sp=(sp+2)&0xffff;if(t0==0){rc_ic=ic+1;rc_end();}printf("ret to %04x: no such return site\\n",t0);return 3;' };
      else if (R.kind === 'exit') term = { kind: 'exit', c: 'rc_ic=ic;rc_end();' };
      else if (R.kind === 'outside') { c = ''; term = { kind: 'exit', stop: true, c: `printf("${hex(N.ip)}: reached code outside the image\\n");return 3;` }; }
      else if (R.kind === 'exit21') term = { kind: 'exit', c: `if((ax>>8)==0x4c){rc_ic=ic;rc_end();}printf("${hex(N.ip)}: int 21h ah=%02x where the exit was expected\\n",ax>>8);return 3;` };
      // The handler's IRET: the interrupted IP, CS and flags off the stack, back into rc_S. The BIOS
      // timer handler it may chain to is MIRAGE's (src/bios.js INT 08h): one instruction (its stub),
      // the BIOS's tick in 0040:006C, the PIC's in-service bit cleared, then the same IRET.
      else if (R.kind === 'iret') term = { kind: 'exit', c: 'RC_IRET;' };
      else if (R.kind === 'jmpfar' && isr.vector === 9) term = { kind: 'exit', c: 'ic+=1;rc_kobf=0;rc_isr1=0;RC_IRET;' };   /* src/bios.js INT 09h: the 8042 emptied, the EOI */
      else if (R.kind === 'jmpfar') term = { kind: 'exit', c: `${N.patched ? `if(RW(csb+${(N.ip + 1) & 0xffff})!=${isr.vector}||RW(csb+${(N.ip + 3) & 0xffff})!=0xf000){printf("${hex(N.ip)}: jmp far to %04x:%04x, not to the BIOS's handler\\n",RW(csb+${(N.ip + 3) & 0xffff}),RW(csb+${(N.ip + 1) & 0xffff}));return 3;}` : ''}ic+=1;RL(0x46c)=RL(0x46c)+1;rc_isr0=0;RC_IRET;` };
      else if (last) term = { kind: 'go', to: N.succ[0] };
      const tag = `${hex(N.ip)}${N.ctx.length ? `@${N.ctx.map((x) => hex(x)).join('/')}` : ''}`;
      if ((R.unrun || N.spec) && R.kind !== 'unseen') c = `RC_COVER(csb+${N.ip});${c}`;   // (code MIRAGE never ran: rc.h RC_COVERAGE counts what of it runs)
      lines.push(`${c}${' '.repeat(Math.max(1, 72 - c.length))}/* ${tag} ${R.text} */`);
    });
    b.lines = lines; b.term = term;
    if (rot.size) {
      const last = b.nodes[b.n - 1].id;
      if (term.kind === 'cond') { term.takenPre = rotCode(last, term.taken) || undefined; term.fallPre = rotCode(last, term.fall) || undefined; }
      else if (term.kind === 'go') term.toPre = rotCode(last, term.to) || undefined;
      else if ((term.kind === 'multi' || term.kind === 'multicond') && term.cases.some(([, id]) => rotCode(last, id))) refuse(b.ip, 'an x87 rotation on a multi-way branch');
    }
    if (term.kind === 'multi' || term.kind === 'multicond') {
      // A multi-way branch as a chain of two-way ones: synthetic blocks `t0==A ? A : next` -- after the
      // condition, for a conditional one (multicond: not taken, its fall-through).
      let at = b;
      if (term.kind === 'multicond') {
        const nid = nodes.length + synth++;
        const nb = { ip: N_ip(b), nodes: [], n: 0, lines: [], synthetic: true };
        blocks.set(nid, nb);
        b.term = { kind: 'cond', cond: term.cond, taken: nid, fall: term.fall };
        b.succ = blockSucc(b);
        at = nb;
      }
      term.cases.forEach(([v, id], k) => {
        const nid = nodes.length + synth++;
        const last = k === term.cases.length - 1;
        at.term = { kind: 'cond', cond: `(t0==${v})`, taken: id, fall: nid };
        at.succ = blockSucc(at);
        const nb = { ip: N_ip(b), nodes: [], n: 0, lines: [], synthetic: true };
        blocks.set(nid, nb);
        at = nb;
        if (last) { nb.term = { kind: 'exit', stop: true, c: term.fail }; nb.succ = []; }
      });
      if (!term.cases.length) { b.term = { kind: 'exit', stop: true, c: term.fail }; b.succ = []; }
      continue;
    }
    b.succ = blockSucc(b);
  }
  let body = null, mode = 'goto', structureRefused = null;
  if (structured) {
    try { body = emitStructured(singleExitLoops(blocks, entry), entry); mode = 'structured'; } catch (e) { if (!(e instanceof Refused)) throw e; structureRefused = e.message; }
  }
  if (!body) body = emitGotos(blocks, entry);
  if (wantOptimistic) return translateCom(com, state, { ...opts, optimisticShift: true });
  blockIps.push(...[...blocks.values()].filter((b) => !b.synthetic).map((b) => here(b.ip)));   // (code keys)
  if (isr || func || collect) {
    // A function's own flags: what it reads (liveness with nothing live at its RET) and what it writes
    // on every path from its entry to its RET (forward, the meet an AND).
    const reads = func ? liveness(0).liveIn[entry] : 0;
    let def = ALL;
    if (func) {
      const at = new Map([[entry, 0]]), work = [entry];
      while (work.length) {
        const id = work.pop(), N = nodes[id], f = N.fcalls ? callInfo(N) : null;
        const out = at.get(id) | (f ? f.def : N.R.def);
        if (fret(N)) def &= at.get(id);
        for (const s of N.succ) { const was = at.get(s), now = was === undefined ? out : was & out; if (now !== was) { at.set(s, now); work.push(s); } }
      }
    }
    if (!collect) return { body, guardSet, checkIps, nInsns: decoded.size, nBlocks: blocks.size, mode, off: func ? func.entry : state.eip, cs: S, reads, def };
    // For translateProgram: the DF each call is made with, and the DF this function returns with --
    // 'keep' if neither it nor anything it calls changes DF.
    const callDfs = new Map();
    for (const N of nodes) if (N.fcalls) for (const t of N.fcalls) { if (!callDfs.has(t)) callDfs.set(t, new Set()); callDfs.get(t).add(dfAt.get(N.id)); }
    const keeps = !nodes.some((N) => N.R.setDf !== undefined || N.R.text === 'popf' || (N.fcalls && N.fcalls.some((t) => (fi(t).dfOut ?? 'keep') !== 'keep')));
    let dfOut = 'keep';
    if (!keeps) { dfOut = null; for (const N of nodes) if (fret(N)) { const d = dfAt.get(N.id); dfOut = dfOut === null || dfOut === d ? d : -1; } dfOut ??= -1; }
    return { body, guardSet, checkIps, nInsns: decoded.size, nBlocks: blocks.size, nNodes: nodes.length, mode, structureRefused, off: func ? func.entry : state.eip, cs: S, reads, def, callRet, callDfs, dfOut, needIc, frameIns, decoded,
      blockIps: [...blocks.values()].filter((b) => !b.synthetic).map((b) => here(b.ip)) };
  }
  // The functions, each translated from its entry with the DF its calls from the program have, when they
  // all agree (else unknown: a string instruction there needs a CLD or STD of the function's own).
  const callDf = new Map();
  for (const N of nodes) if (N.fcall !== undefined) { if (!callDf.has(N.fcall)) callDf.set(N.fcall, new Set()); callDf.get(N.fcall).add(dfAt.get(N.id)); }
  if (grew) throw new Restart();
  const functions = [...funcs].sort((a, b) => a - b).map((entry) => {
    const d = callDf.get(entry), df = d && d.size === 1 ? [...d][0] : -1;
    const f = translateCom(com, { ...state, eip: entry }, { ...opts, func: { entry, df }, isr: null, sync: null, syncAt: null });
    // Its flags, now known: if its callers assumed others, they are translated again.
    const was = fi(entry);
    if (was.reads !== f.reads || was.def !== f.def) { funcInfo.set(entry, { ...was, reads: f.reads, def: f.def }); throw new Restart(); }
    for (const a of f.guardSet) guardSet.add(a);
    if (f.checkIps) for (const ip of f.checkIps) checkIps.add(ip);
    return f;
  });
  const handlers = {};
  if (irq) {
    const dfs = new Set([...leaders].filter((L) => checkIps.has(nodes[L].ip)).map((L) => dfAt.get(L)));
    for (const [v, off] of [[8, irq.tick], [9, irq.key]]) {
      if (off === null || off === undefined) continue;
      const h = translateCom(com, { ...state, eip: off }, { ...opts, isr: { vector: v === 8 && irq.via1c ? 0x1c : v, df: dfs.size === 1 ? [...dfs][0] : -1 }, irq: null, sync: null, syncAt: null });
      for (const a of h.guardSet) guardSet.add(a);
      handlers[v] = v === 8 && irq.via1c ? via1c(h, state) : h;
    }
  }
  const handler = handlers[8] ?? null;
  const c = cSource({ name, state, image: snap ? Array.from(m) : Array.from(com), base: imageStart, body, guard: [...guardSet].sort((a, b) => a - b), platform, needIc, snap, handlers, functions, keys: opts.keys ?? [], fpuShared: !!opts.fpuShared });
  return { c, nodes, decoded, fpuRot: rot.size, fpuDyn: !!opts.fpuDyn, optimisticShift: !!opts.optimisticShift, nInsns: decoded.size, nNodes: nodes.length, nBlocks: blocks.size, mode, structureRefused, frameIns, syncAt: syncAt === null ? null : nodes[syncAt].ip, guardBytes: guardSet.size,
    irqPoints: checkIps ? [...checkIps].sort((a, b) => a - b) : null, handler: handler ? { nInsns: handler.nInsns, nBlocks: handler.nBlocks, mode: handler.mode } : null,
    keyHandler: handlers[9] ? { nInsns: handlers[9].nInsns, nBlocks: handlers[9].nBlocks, mode: handlers[9].mode } : null,
    functions: functions.map((f) => ({ entry: f.off, nInsns: f.nInsns, nBlocks: f.nBlocks, mode: f.mode })), blockIps: [...new Set(blockIps)].sort((a, b) => a - b) };
}

/**
 * THE FUNCTION MODEL (opts.allCalls, tools/recomp/game.mjs): a whole program -- its main line and every
 * CALL's target -- each translated as a unit of its own, a C function, the machine state handed over in
 * rc_S at a call (the existing `funcs` mechanism, made the rule). A function's summary is what its
 * callers need: the flags it reads before writing them and the ones it writes on every path (`reads`,
 * `def`), the flags its callers read after it returns (`ret`, what its RETs must have computed), the
 * DF it is entered with when its callers agree (else DF at run time) and the DF it returns with
 * (`dfOut`, 'keep' when nothing it runs changes DF). The summaries depend on one another, so every
 * unit is translated again from the last round's until none changes -- starting from the optimistic
 * end (reads nothing, writes everything, nothing read after it, DF kept) and rising to the least
 * fixed point, as a dataflow analysis does; an undefined flag read is refused only once they settle.
 */
function translateProgram(com, state, opts) {
  const funcs = new Set(), funcInfo = new Map(), dfIn = new Map(), farFuncs = new Set(), mainCs = state.seg[1];
  // A call table's targets MIRAGE never called (tableTargets): tentative, each dropped with its table
  // when its function is refused, and everything translated again.
  const tentative = new Set(), rejected = new Set(), closureStops = opts.closure ? new Map() : null, dataCache = new Map(), segCache = new Map();
  const unitOpts = (extra) => ({ ...opts, funcs, funcInfo, farFuncs, mainCs, tentative, rejected, closureStops, dataCache, segCache, indirect: new Map(), funcInfoReady: true, _inner: true, _collect: true, ...extra });
  // A unit's state: its code key's segment (codeKey) as CS, its offset as IP.
  const at = (key) => { const seg = key >= 0x10000 ? Math.floor(key / 0x10000) : mainCs; return { ...state, seg: state.seg.map((v, i) => (i === 1 ? seg : v)), eip: key & 0xffff }; };
  // The program's interrupt handlers (opts.irq: { tick, key } offsets), units of their own: entered by a
  // delivery (x86c's RC_IRQS at every unit's loop heads), their calls functions like any other.
  const irq = opts.irq ?? null;
  const runAll = (final) => { for (;;) try { return runAll1(final); } catch (e) { if (!(e instanceof Restart) || !rejected.size) throw e; if (process.env.RC_DEBUG) console.error(`tables: ${rejected.size} functions refused`); } };
  const runAll1 = (final) => {
    const main = translateCom(com, state, unitOpts({ _final: final }));
    const units = new Map(), handlers = {};
    if (irq) for (const [v, off] of [[8, irq.tick], [9, irq.key]]) {
      if (off === null || off === undefined) continue;
      const h = translateCom(com, at(off), unitOpts({ isr: { vector: v === 8 && irq.via1c ? 0x1c : v, df: -1 }, func: null, sync: null, syncAt: null, _final: final }));
      // A handler in another segment of the program: CS its segment's while it runs (RC_IRET restores it).
      if (h.cs !== mainCs) h.body = [`cs=${h.cs};csb=cs<<4;`, ...h.body];
      handlers[v] = v === 8 && irq.via1c ? via1c(h, state) : h;
    }
    for (let more = true; more;) {
      more = false;
      for (const e of [...funcs].sort((a, b) => a - b)) {
        if (units.has(e)) continue;
        more = true;
        const d = dfIn.get(e), df = d === undefined ? 0 : d;
        try { units.set(e, translateCom(com, at(e), unitOpts({ func: { entry: e, df, far: farFuncs.has(e) }, isr: null, sync: null, syncAt: null, _final: final }))); } catch (x) {
          if (!(x instanceof Refused) || !tentative.has(e)) throw x;
          if (opts.tableLog) opts.tableLog.set(`refused ${hex(e >= 0x10000 ? Math.floor(e / 0x10000) : mainCs)}:${hex(e & 0xffff)}`, { why: x.message });
          rejected.add(e); funcs.delete(e); throw new Restart();
        }
      }
    }
    return { main, units, handlers };
  };
  const key = () => JSON.stringify([[...funcInfo].sort((a, b) => a[0] - b[0]), [...dfIn].sort((a, b) => a[0] - b[0])]);
  let rounds = 0;
  for (;;) {
    if (++rounds > 100) throw new Refused('the functions\' summaries do not settle');
    const was = key(), n0 = funcs.size;
    const { main, units, handlers } = runAll(false);
    const info = new Map([...units].map(([e, u]) => [e, { reads: u.reads, def: u.def, ret: 0, dfOut: u.dfOut }]));
    const dfs = new Map();
    for (const u of [main, ...units.values(), ...Object.values(handlers)]) {
      for (const [t, r] of u.callRet) info.get(t).ret |= r;
      for (const [t, ds] of u.callDfs) for (const d of ds) { const o = dfs.get(t); dfs.set(t, o === undefined || o === d ? d : -1); }
    }
    funcInfo.clear(); for (const [e, f] of info) funcInfo.set(e, f);
    dfIn.clear(); for (const [e, d] of dfs) dfIn.set(e, d);
    if (key() === was && funcs.size === n0) break;
  }
  const { main, units, handlers } = runAll(true);
  const functions = [...units.values()].sort((a, b) => a.off - b.off);
  const guardSet = new Set(main.guardSet);
  for (const f of [...functions, ...Object.values(handlers)]) for (const a of f.guardSet) guardSet.add(a);
  // The delivery points: every unit's loop heads (the oracle delivers at exactly these addresses).
  const points = irq ? [...new Set([main, ...functions].flatMap((u) => (u.checkIps ? [...u.checkIps].map((ip) => codeKey(u.cs, ip, mainCs)) : [])))].sort((a, b) => a - b) : null;
  const snap = opts.snapshot ?? null;
  // The guarded code as the snapshot holds it: the entry segment's 64 KB, and as far as another
  // segment's guarded code reaches (guard addresses count from the entry segment's base).
  const g0 = Math.min(0, ...guardSet), g1 = Math.max(0x10000, ...[...guardSet].map((a) => a + 1));
  const m = new Uint8Array(g1 - g0);
  if (snap) for (let k = 0; k < m.length; k++) m[k] = snap.mem[(state.seg[1] * 16 + g0 + k) & 0xfffff];
  const c = cSource({ name: opts.name ?? 'prog', state, image: snap ? Array.from(m) : Array.from(com), base: snap ? g0 : 0x100, body: main.body, guard: [...guardSet].sort((a, b) => a - b),
    platform: opts.platform ?? null, needIc: true, snap, handlers, functions, game: opts.game ?? null, keys: opts.keys ?? [], irqFrom: opts.irqFrom ?? null, biosTick: !!irq?.biosTick, fpuShared: !!opts.fpuShared });
  const all = [main, ...functions, ...Object.values(handlers)];
  const decoded = new Map(); for (const u of all) for (const [ip, R] of u.decoded) decoded.set(codeKey(u.cs, ip, mainCs), R);   // (by code key: every segment's)
  return { c, decoded, nInsns: decoded.size, nNodes: all.reduce((k, u) => k + u.nNodes, 0), nBlocks: all.reduce((k, u) => k + u.nBlocks, 0), rounds,
    mode: functions.every((f) => f.mode === 'structured') && main.mode === 'structured' ? 'structured' : `${all.filter((u) => u.mode !== 'structured').length} of ${all.length} units as gotos`,
    structureRefused: null, frameIns: [...new Set(all.flatMap((u) => u.frameIns))].sort((a, b) => a - b), syncAt: null, guardBytes: guardSet.size, irqPoints: points, handler: null,
    functions: functions.map((f) => ({ entry: f.off, nInsns: f.nInsns, nBlocks: f.nBlocks, mode: f.mode, why: f.structureRefused })), blockIps: [...new Set(all.flatMap((u) => u.blockIps))].sort((a, b) => a - b) };
}

/**
 * A STOP: a block that ends the program on a path that should not happen -- one the profile never took,
 * a jump to a target never seen, code outside the image. It is not an exit of a loop nor a path that
 * keeps two branches from joining: the structured C puts it where it is reached, a `return` there, and
 * goes on (without this, Lode Runner's functions, where most conditions have such an arm, duplicated
 * their blocks past any bound and fell back to gotos).
 */
const isStop = (b) => !!(b && b.term && b.term.kind === 'exit' && b.term.stop);

function blockSucc(b) {
  const t = b.term;
  if (!t) { const N = b.nodes[b.n - 1]; return N.succ; }
  return t.kind === 'cond' ? [t.taken, t.fall] : t.kind === 'go' ? [t.to] : [];
}

/** The blocks on a cycle (Tarjan's strongly connected components of size > 1, or a self-loop). */
function cyclicBlocks(blocks, succ) {
  const out = new Set();
  for (const c of sccOf(blocks, succ)) if (c.size > 1 || succ([...c][0]).includes([...c][0])) for (const w of c) out.add(w);
  return out;
}

/** The strongly connected components of the block graph (Tarjan), each a Set of block ids. */
function sccOf(blocks, succ) {
  const index = new Map(), low = new Map(), on = new Set(), st = [], comps = [];
  let n = 0;
  const visit = (v) => {
    index.set(v, n); low.set(v, n); n++; st.push(v); on.add(v);
    for (const w of succ(v)) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) === index.get(v)) {
      const comp = new Set();
      for (let w; w !== v;) { w = st.pop(); on.delete(w); comp.add(w); }
      comps.push(comp);
    }
  };
  for (const v of blocks.keys()) if (!index.has(v)) visit(v);
  return comps;
}

/** Every block a top-level label, every edge a goto: PRISM emits it as its goto state machine. */
function emitGotos(blocks, entry) {
  const out = [`goto L_${entry};`];
  const order = [...blocks.keys()].sort((a, b) => a - b);
  order.forEach((id, k) => {
    const b = blocks.get(id), next = order[k + 1];
    out.push(`L_${id}:`, ...b.lines.map((l) => `  ${l}`));
    const t = b.term;
    if (t.kind === 'cond') out.push(`  if(${t.cond}){${t.takenPre ?? ''}goto L_${t.taken};}${t.fallPre ?? ''}${t.fall === next && !t.fallPre ? '' : `goto L_${t.fall};`}`);
    else if (t.kind === 'go') { if (t.toPre) out.push(`  ${t.toPre}`); if (t.to !== next || t.toPre) out.push(`  goto L_${t.to};`); }
    else out.push(`  ${t.c}`);
  });
  return out;
}

/** Dominators, and the natural loops (one per header) of a reducible block graph. */
function findLoops(blocks, entry) {
  const ids = [...blocks.keys()];
  const ipOf = (b) => blocks.get(b).ip;
  const preds = new Map(ids.map((b) => [b, []]));
  for (const b of ids) for (const s of blocks.get(b).succ) preds.get(s).push(b);
  const rpo = []; const seen = new Set();
  const dfs = (b) => { seen.add(b); for (const s of blocks.get(b).succ) if (!seen.has(s)) dfs(s); rpo.unshift(b); };
  dfs(entry);
  const dom = new Map(rpo.map((b) => [b, b === entry ? new Set([b]) : new Set(rpo)]));
  for (let ch = true; ch;) {
    ch = false;
    for (const b of rpo) {
      if (b === entry) continue;
      let d = null;
      for (const p of preds.get(b)) { if (!dom.has(p)) continue; d = d ? new Set([...d].filter((x) => dom.get(p).has(x))) : new Set(dom.get(p)); }
      d.add(b);
      if (d.size !== dom.get(b).size) { dom.set(b, d); ch = true; }
    }
  }
  const loops = new Map();
  const index = new Map(rpo.map((b, i) => [b, i]));
  for (const u of rpo) for (const h of blocks.get(u).succ) {
    if (index.get(h) > index.get(u)) continue;
    if (!dom.get(u).has(h)) refuse(ipOf(u), 'irreducible control flow');
    const L = loops.get(h) ?? { header: h, body: new Set([h]) };
    const st = [u];
    while (st.length) { const x = st.pop(); if (!L.body.has(x)) { L.body.add(x); st.push(...preds.get(x)); } }
    loops.set(h, L);
  }
  const sorted = [...loops.values()].sort((a, b) => a.body.size - b.body.size);
  for (const L of sorted) L.parent = sorted.find((M) => M !== L && M.body.size > L.body.size && M.body.has(L.header)) ?? null;
  return loops;
}

/**
 * Structured C: loops as for(;;) with continue/break, two-way branches as if/else joined at their
 * immediate post-dominator. No label survives, so PRISM emits real JavaScript loops instead of its
 * goto state machine (src/backend/emit.js: a label must be top-level, and one nested in a loop sends
 * the whole function through flatten.js). Refuses -- and the caller falls back to gotos -- on what
 * this does not cover: an irreducible graph, a loop with two exit targets, an exit from an inner loop
 * straight out of an outer one, or a block reached twice.
 */
/**
 * A loop with several exit targets made a loop with one: every exit edge u->t goes through a block
 * setting xs=k, to one dispatch block after the loop (xs==1 ? t1 : xs==2 ? t2 : ...). Innermost loops
 * first; the dispatch belongs to the enclosing loop, which may then have several exits in its turn.
 * Works on a copy: the goto fallback keeps the original blocks.
 */
function singleExitLoops(orig, entry) {
  const blocks = new Map([...orig].map(([k, b]) => [k, { ...b, term: { ...b.term }, succ: [...b.succ] }]));
  let next = Math.max(...blocks.keys()) + 1;
  // The edge's own code (xs=k) rides on the terminator: takenPre / fallPre / toPre.
  const retarget = (b, from, to, pre) => {
    const t = b.term;
    if (t.kind === 'cond') { if (t.taken === from) { t.taken = to; t.takenPre = (t.takenPre ?? '') + pre; } if (t.fall === from) { t.fall = to; t.fallPre = (t.fallPre ?? '') + pre; } }
    else if (t.kind === 'go' && t.to === from) { t.to = to; t.toPre = (t.toPre ?? '') + pre; }
    b.succ = blockSucc(b);
  };
  for (let round = 0; round < 64; round++) {
    const loops = findLoops(blocks, entry);
    const multi = [...loops.values()].sort((a, b) => a.body.size - b.body.size).find((L) => {
      const ex = new Set();
      for (const b of L.body) for (const t of blocks.get(b).succ) if (!L.body.has(t) && !isStop(blocks.get(t))) ex.add(t);
      L.exits = [...ex];
      return ex.size > 1;
    });
    if (!multi) return blocks;
    const ip = blocks.get(multi.header).ip;
    const D = next++;
    multi.exits.forEach((t, k) => {
      for (const u of multi.body) {
        const b = blocks.get(u);
        if (!b.succ.includes(t)) continue;
        retarget(b, t, D, `xs=${k};`);
      }
    });
    // The dispatch: a chain of two-way blocks, the last exit the final else.
    let at = D;
    const X = multi.exits;
    for (let k = 0; k + 1 < X.length; k++) {
      const nx = k + 2 === X.length ? X[k + 1] : next++;
      blocks.set(at, { ip, nodes: [], n: 0, lines: [], term: { kind: 'cond', cond: `(xs==${k})`, taken: X[k], fall: nx }, succ: [X[k], nx], synthetic: true });
      at = nx;
    }
  }
  refuse(blocks.get(entry).ip, 'loops whose exits do not reduce to one');
}

function emitStructured(blocks, entry) {
  const ids = [...blocks.keys()];
  const ipOf = (b) => blocks.get(b).ip;
  const loops = findLoops(blocks, entry);
  for (const L of loops.values()) {
    const ex = new Set();
    for (const b of L.body) for (const s of blocks.get(b).succ) if (!L.body.has(s) && !isStop(blocks.get(s))) ex.add(s);
    if (ex.size > 1) refuse(ipOf(L.header), `loop with ${ex.size} exit targets`);
    L.follow = ex.size ? [...ex][0] : null;
  }
  // Nesting: the innermost enclosing loop of each loop and block.
  const sorted = [...loops.values()].sort((a, b) => a.body.size - b.body.size);
  const loopOf = new Map();
  for (const b of ids) loopOf.set(b, sorted.find((L) => L.body.has(b)) ?? null);
  for (const L of sorted) for (const M of sorted) if (L !== M && L.body.has(M.header) && ![...M.body].every((x) => L.body.has(x))) refuse(ipOf(M.header), 'loops not nested');

  // Post-dominators of a region (a loop body, or the top level), on its collapsed graph: an inner
  // loop is one node whose successor is its follow; an edge to the header is CONT, to the follow BRK.
  const CONT = -1, BRK = -2, END = -3, ANY = -4;
  const ipdomCache = new Map();
  function regionIpdom(L) {
    if (ipdomCache.has(L)) return ipdomCache.get(L);
    const inR = (b) => (L ? L.body.has(b) : true);
    const node = (b) => { let M = loopOf.get(b); while (M && M.parent !== L) M = M.parent; return M && M !== L ? M.header : b; };
    const nodes = new Set(ids.filter((b) => inR(b) && node(b) === b));
    // A stop is ANY: every node post-dominates it (its set is null, the universe), so a branch to one
    // does not hide the join of the others.
    const succ = (n) => {
      if (isStop(blocks.get(n)) && !loops.has(n)) return [ANY];
      const M = loops.get(n);
      const outs = M && M !== L ? (M.follow === null ? [] : [M.follow]) : blocks.get(n).succ;
      const r = outs.map((s) => (isStop(blocks.get(s)) && !(L && L.body.has(s)) ? ANY : L && s === L.header ? CONT : L && !inR(s) ? BRK : node(s)));
      return r.length ? r : [END];
    };
    const all = [...nodes, CONT, BRK, END];
    const ps = new Map(all.map((n) => [n, nodes.has(n) ? null : new Set([n])]));
    ps.set(END, new Set([END])); ps.set(ANY, null);
    for (const s of [CONT, BRK]) ps.set(s, new Set([s, END]));
    for (let ch = true; ch;) {
      ch = false;
      for (const n of nodes) {
        let d = null;
        for (const s of succ(n)) { const P = ps.get(s); if (P === null) continue; d = d ? new Set([...d].filter((x) => P.has(x))) : new Set(P); }
        if (d) d.add(n);
        const was = ps.get(n);
        if (d !== was && (d === null || was === null || d.size !== was.size)) { ps.set(n, d); ch = true; }
      }
    }
    // The immediate post-dominator: the strict post-dominator that every other one post-dominates.
    const ip = new Map();
    for (const n of nodes) {
      if (ps.get(n) === null) continue;
      const strict = [...ps.get(n)].filter((x) => x !== n);
      ip.set(n, strict.find((x) => strict.every((y) => ps.get(x) === null || ps.get(x).has(y))));
    }
    ipdomCache.set(L, ip);
    return ip;
  }

  const out = [];
  const emitted = new Set();
  let dup = 0;
  const ind = (d) => '  '.repeat(d);
  function edge(s, ctx, stop, d) {
    if (isStop(blocks.get(s)) && !(ctx.L && ctx.L.body.has(s))) { region(s, ctx, stop, d); return; }
    if (ctx.L && s === ctx.L.header) { out.push(`${ind(d)}continue;`); return; }
    if (ctx.L && s === ctx.L.follow) { out.push(`${ind(d)}break;`); return; }
    if (ctx.L && !ctx.L.body.has(s)) refuse(ipOf(s), 'an exit from an inner loop past its follow');
    if (stop.has(s)) return;
    region(s, ctx, stop, d);
  }
  function region(n, ctx, stop, d) {
    while (n !== null && !stop.has(n)) {
      const M = loops.get(n);
      if (M && M !== ctx.L && !ctx.inHeader) {
        if (M.parent !== ctx.L) refuse(ipOf(n), 'a loop entered from outside its parent');
        out.push(`${ind(d)}for (;;) {  /* loop ${hex(ipOf(n))} */`);
        region(n, { L: M, inHeader: true }, new Set(), d + 1);
        out.push(`${ind(d)}}`);
        if (M.follow === null) return;
        if (ctx.L && M.follow === ctx.L.header) { out.push(`${ind(d)}continue;`); return; }
        if (ctx.L && M.follow === ctx.L.follow) { out.push(`${ind(d)}break;`); return; }
        n = M.follow;
        continue;
      }
      ctx = { L: ctx.L, inHeader: false };
      // A block reached on two paths that do not join before it (a post-dominator further on): emitted
      // again on the second -- tail duplication, bounded.
      if (emitted.has(n)) { dup += blocks.get(n).lines.length + 1; if (dup > (+process.env.RC_DUP || 4000)) refuse(ipOf(n), 'a block reached twice, too often to duplicate'); }
      emitted.add(n);
      const b = blocks.get(n);
      out.push(`${ind(d)}/* ${hex(b.ip)} */`, ...b.lines.map((l) => ind(d) + l));
      const t = b.term;
      if (t.kind === 'exit') { out.push(ind(d) + t.c); return; }
      if (t.kind === 'go') {
        const s = t.to;
        if (t.toPre) out.push(ind(d) + t.toPre);
        if ((ctx.L && (s === ctx.L.header || s === ctx.L.follow)) || stop.has(s)) { edge(s, ctx, stop, d); return; }
        n = s; continue;
      }
      const m = regionIpdom(ctx.L).get(n);
      const join = m >= 0 ? m : null;
      const st2 = join === null ? stop : new Set([...stop, join]);
      const arm = (s, pre) => { const at = out.length; if (pre) out.push(ind(d + 1) + pre); edge(s, ctx, st2, d + 1); return out.splice(at); };
      const a = arm(t.taken, t.takenPre), e = arm(t.fall, t.fallPre);
      if (a.length) {
        out.push(`${ind(d)}if (${t.cond}) {`, ...a);
        out.push(e.length ? `${ind(d)}} else {` : `${ind(d)}}`);
        if (e.length) out.push(...e, `${ind(d)}}`);
      } else if (e.length) out.push(`${ind(d)}if (!(${t.cond})) {`, ...e, `${ind(d)}}`);
      n = join;
    }
  }
  region(entry, { L: null, inHeader: false }, new Set(), 0);
  for (const b of ids) if (!emitted.has(b)) { if (process.env.RC_DEBUG) console.log('unreached', b, JSON.stringify(blocks.get(b).term), blocks.get(b).synthetic, [...blocks].filter(([k, x]) => x.succ.includes(b)).map(([k]) => k), out.join('\n')); refuse(ipOf(b), 'a block the structured walk never reached'); }
  return out;
}

/** A snapshot's memory as the runs of non-zero bytes (gaps under 32 zeros kept), in one hex string. */
function snapSpans(mem, end = 0xb0000, from = 0) {
  const spans = [];
  let k = from;
  // end: the conventional megabyte and the VGA window -- and for a game, the CGA's B800 too
  while (k < end) {
    while (k < end && !mem[k]) k++;
    if (k >= end) break;
    let e = k, z = 0;
    while (e < end && z < 32) { if (mem[e]) z = 0; else z++; e++; }
    spans.push([k, e - z - k]);
    k = e;
  }
  return spans;
}
function snapData(snap, end, rom = false) {
  // A game's also has the BIOS's ROM (F000), as MIRAGE fills it: its model byte at FFFEh, its fonts, its stubs.
  const spans = [...snapSpans(snap.mem, end), ...(rom ? snapSpans(snap.mem, 0x100000, 0xf0000) : [])];
  let off = 0;
  const rows = [], table = [];
  for (const [a, l] of spans) {
    table.push(`{${a},${l},${off}}`);
    const hexs = Buffer.from(snap.mem.subarray(a, a + l)).toString('hex');
    for (let i = 0; i < hexs.length; i += 160) rows.push(`  "${hexs.slice(i, i + 160)}"`);
    off += l * 2;
  }
  return `/* The machine as MIRAGE held it at the snapshot (instruction ${snap.count}): ${spans.length} runs of memory. */
static const int SNAPSPAN[][3] = { ${table.join(',') || '{0,0,0}'} };
static const char SNAPHEX[] =
${rows.join('\n') || '  ""'};
static const unsigned char SNAPDAC[768] = {
${byteRows(snap.dac)}
};
static int rc_hex(int c) { return c <= '9' ? c - '0' : c - 'a' + 10; }
/* The sound's writes MIRAGE made before the snapshot (count, port, value): made again at the start. */
static const double SNAPSND[][3] = { ${(snap.snd ?? []).map(([c, p, v]) => `{${c},${p},${v}}`).join(',') || '{0,0,0}'} };
`;
}
function snapRestore(snap, end) {
  const p = snap.pit;
  return `  /* The machine at the snapshot: low memory, video memory, the DAC (index 0 after it), the PIT, mode ${hex(snap.mode, 2)}h. */
  {
    int k, i;
    memset(MEM, 0, 0x${end.toString(16)});
    for (k = 0; k < (int)(sizeof SNAPSPAN / sizeof SNAPSPAN[0]); k++)
      for (i = 0; i < SNAPSPAN[k][1]; i++) MEM[SNAPSPAN[k][0] + i] = (unsigned char)(rc_hex(SNAPHEX[SNAPSPAN[k][2] + 2 * i]) * 16 + rc_hex(SNAPHEX[SNAPSPAN[k][2] + 2 * i + 1]));
    rc_setmode(0x${hex(snap.mode | 0x80, 2)});
    rc_out(0x3c8, 0);
    for (i = 0; i < 768; i++) rc_out(0x3c9, SNAPDAC[i]);
${snap.vga?.crtc ? `    { static const unsigned char cr[0x19] = { ${snap.vga.crtc.slice(0, 0x19).join(',')} }; for (i = 0; i < 0x19; i++) { rc_out(0x3d4, i); rc_out(0x3d5, cr[i]); } rc_out(0x3d4, ${snap.vga.crtcIdx ?? 0}); }   /* the CRTC (the platform's picture) */
` : ''}    rc_pitMode = ${p.mode}; rc_pitAccess = ${p.access}; rc_pitTicks = ${p.ticks}; rc_pitLoad = ${p.load}; rc_pitReadHi = ${p.readHi}; rc_pitHiNext = ${p.hiNext}; rc_pitLo = ${p.lo ?? 0};
    rc_attr = ${snap.attr ?? 7};   /* the BIOS's attribute, its teletype's and DOS's output's */
    rc_sndPre(SNAPSND, ${(snap.snd ?? []).length}, ${snap.count});${snap.kbd ? ` rc_portB = ${snap.kbd.portB ?? 0};` : ''}
  }
`;
}

/** The planar VGA's state at the start (the snapshot's, or a fresh machine's: oracle.mjs vgaState) and
 *  the registers each mode set loads (RC_VMODES); rc_vptr tells the platform where the frame's parts are. */
function vgaTables(v, vmodes) {
  const planes = v.planes instanceof Uint8Array ? v.planes : new Uint8Array(Buffer.from(v.planes ?? '', 'base64'));
  const spans = planes.length ? snapSpans(planes, planes.length) : [];
  let off = 0;
  const table = [], rows = [];
  for (const [a, l] of spans) {
    table.push(`{${a},${l},${off}}`);
    const hexs = Buffer.from(planes.subarray(a, a + l)).toString('hex');
    for (let i = 0; i < hexs.length; i += 160) rows.push(`  "${hexs.slice(i, i + 160)}"`);
    off += l * 2;
  }
  const arr = (a) => `{ ${a.join(',')} }`;
  return `/* The planar VGA (rc.h RC_PLANAR): its registers after each mode set, as MIRAGE's BIOS leaves them. */
const rc_vmodeRegs RC_VMODES[] = {
${vmodes.map((m) => `  { ${m.mode}, ${m.planar ? 1 : 0}, ${m.mapMask}, ${m.memMode}, ${arr(m.crtc)}, ${arr(m.gc)} },`).join('\n') || '  { -1, 0, 0, 0, {0}, {0} },'}
};
const int RC_NVMODES = ${vmodes.length};
/* ...and as the program finds it: ${spans.length} runs of the planes. */
static const int VSPAN[][3] = { ${table.join(',') || '{0,0,0}'} };
static const char VHEX[] =
${rows.join('\n') || '  ""'};
unsigned char *rc_vptr[8];
static void rc_vinit(void) {
  static const unsigned char crtc[0x19] = ${arr(v.crtc)}, gc[9] = ${arr(v.gc)}, atc[5] = ${arr(v.atc)}, latch[4] = ${arr(v.latch)};
  int k, i;
  for (k = 0; k < (int)(sizeof VSPAN / sizeof VSPAN[0]); k++)
    for (i = 0; i < VSPAN[k][1]; i++) rc_vplanes[VSPAN[k][0] + i] = (unsigned char)(rc_hexv(VHEX[VSPAN[k][2] + 2 * i]) * 16 + rc_hexv(VHEX[VSPAN[k][2] + 2 * i + 1]));
  memcpy(rc_vcrtc, crtc, sizeof crtc); memcpy(rc_vgc, gc, sizeof gc); memcpy(rc_vatc, atc, sizeof atc); memcpy(rc_vlatch, latch, sizeof latch);
  rc_vmapMask = ${v.mapMask}; rc_vmemMode = ${v.memMode}; rc_vseqIdx = ${v.seqIdx}; rc_vgcIdx = ${v.gcIdx}; rc_vatcIdx = ${v.atcIdx}; rc_vatcFlip = ${v.atcFlip}; rc_vatcPas = ${v.atcPas};
  rc_vcrtcIdx = ${v.crtcIdx}; rc_overscan = ${v.overscan ?? 0}; rc_vplanar = ${v.planar ? 1 : 0}; rc_vmodeX = ${v.modeX ? 1 : 0}; rc_vmode = ${v.mode}; rc_vpl = rc_vplanar || rc_vmodeX;
  rc_vptr[0] = rc_vplanes; rc_vptr[1] = rc_vcrtc; rc_vptr[2] = rc_vatc; rc_vptr[3] = (unsigned char *)&rc_vpl;
  rc_vptr[4] = rc_vgc; rc_vptr[5] = (unsigned char *)&rc_vmemMode; rc_vptr[6] = (unsigned char *)&rc_vmodeX; rc_vptr[7] = (unsigned char *)&rc_vplanar;
}
`;
}

const byteRows = (bytes) => {
  const rows = [];
  for (let k = 0; k < bytes.length; k += 16) rows.push('  ' + bytes.slice(k, k + 16).map((b) => `0x${hex(b, 2)}`).join(',') + ',');
  return rows.join('\n');
};

/**
 * The C file. One source for two platforms, chosen when it is compiled (tools/recomp/rc.h):
 * RC_PRISM, PRISM's DJGPP environment, where guest memory is the image's own first megabyte; or the
 * native runtime (tools/recomp/native/rc_sdl.c, clang + SDL2), where it is an array.
 */
// The machine state a timer handler shares with the program it interrupts: the program writes its
// locals here before the call (RC_SPILL) and reads them back after (RC_FILL); the handler starts from
// it and leaves its own there at its IRET (RC_PUT). ip and df: where it was interrupted, and its DF.
const SHARED = ['ax', 'cx', 'dx', 'bx', 'sp', 'bp', 'si', 'di', 'es', 'cs', 'ss', 'ds', 'fs', 'gs', 'fC', 'fP', 'fA', 'fZ', 'fS', 'fO', 'fI', 'fD', 'axh', 'cxh', 'dxh', 'bxh', 'bph', 'sih', 'dih'];

/**
 * The locals a translated body works on: registers, segment bases, flags, the x87, temporaries.
 * `iv(name)` is each one's initial value (the program's entry state, or rc_S in a handler). A local is
 * declared only if the body names it: PRISM keeps a function whose locals include an array (F[8]) or
 * a 64-bit integer differently (measured: tube 3.0 -> 3.7 ms a frame with both declared and unused).
 */
function localDecls(body, iv, snap, state) {
  const text = body.join('\n');
  const uses = (re) => re.test(text);
  return `  int ax = ${iv('ax')}, cx = ${iv('cx')}, dx = ${iv('dx')}, bx = ${iv('bx')}, sp = ${iv('sp')}, bp = ${iv('bp')}, si = ${iv('si')}, di = ${iv('di')};
  int es = ${iv('es')}, cs = ${iv('cs')}, ss = ${iv('ss')}, ds = ${iv('ds')}, fs = ${iv('fs')}, gs = ${iv('gs')};
  int esb = es << 4, csb = cs << 4, ssb = ss << 4, dsb = ds << 4, fsb = fs << 4, gsb = gs << 4;
  int fC = ${iv('fC')}, fP = ${iv('fP')}, fA = ${iv('fA')}, fZ = ${iv('fZ')}, fS = ${iv('fS')}, fO = ${iv('fO')}, fI = ${iv('fI')}, fD = ${iv('fD')};
  double ${[0, 1, 2, 3, 4, 5, 6, 7].map((k) => `p${k} = ${snap ? lit(snap.fpu.st[k]) : '0'}`).join(', ')}, d0, d1;
  int xs = 0;
${uses(/\btadj\b/) ? `  int tadj = 0;\n  double r0, r1, r2, r3, r4, r5, r6, r7;\n` : ''}
  int fsw = ${snap ? snap.fpu.fsw : 0}, fcw = ${snap ? snap.fpu.fcw : 0x37f}, ta, t0, t1, t2, t3, t4, t5;
  unsigned ux, u0, u1, u2;
${uses(/\bq[0-3]\b/) ? '  long long q0, q2, q3;\n  unsigned long long q1;\n' : ''}${uses(/\bF\[/) ? `  double F[8] = { ${[0, 1, 2, 3, 4, 5, 6, 7].map((k) => (snap ? lit(snap.fpu.st[k]) : '0')).join(', ')} };\n  int ft = ${snap ? snap.fpu.ftop : (state.ftop ?? 0)};\n` : ''}
  int axh = ${iv('axh')}, cxh = ${iv('cxh')}, dxh = ${iv('dxh')}, bxh = ${iv('bxh')}, bph = ${iv('bph')}, sih = ${iv('sih')}, dih = ${iv('dih')};
  double ic = ${iv('ic')};
  rc_regs rg;
  (void)cs; (void)csb; (void)fsb; (void)gsb; (void)fP; (void)fA; (void)fO; (void)fC; (void)fS; (void)fZ; (void)fI; (void)fD; (void)t0; (void)t1; (void)t2; (void)t3; (void)t4; (void)t5; (void)d0; (void)d1;
  (void)rg; (void)ta; (void)ux; (void)fsw; (void)fcw; (void)ic; (void)esb; (void)dsb; (void)ssb; (void)xs; (void)fround; (void)fi16; (void)frnear; (void)fi16n; (void)rc_fbld; (void)rc_fbstp; (void)rc_pc; (void)rc_jcc; (void)rc_guard; (void)PAR;
  (void)es; (void)ss; (void)ds; (void)fs; (void)gs; (void)ax; (void)bx; (void)cx; (void)dx; (void)si; (void)di; (void)bp; (void)sp;
  (void)u0; (void)u1; (void)u2; ${uses(/\bF\[/) ? '(void)F; (void)ft; ' : ''}${uses(/\bq[0-3]\b/) ? '(void)q0; (void)q1; (void)q2; (void)q3; ' : ''}(void)axh; (void)cxh; (void)dxh; (void)bxh; (void)bph; (void)sih; (void)dih;
  (void)p0; (void)p1; (void)p2; (void)p3; (void)p4; (void)p5; (void)p6; (void)p7;
`;
}

/** The program's entry state as localDecls initialisers. */
function entryValue(state, hi, snap) {
  const r = state.reg, sg = state.seg, f = state.flags;
  const v = { ax: r[0], cx: r[1], dx: r[2], bx: r[3], sp: r[4], bp: r[5], si: r[6], di: r[7], es: sg[0], cs: sg[1], ss: sg[2], ds: sg[3], fs: sg[4], gs: sg[5],
    fC: f & 1, fP: (f >> 2) & 1, fA: (f >> 4) & 1, fZ: (f >> 6) & 1, fS: (f >> 7) & 1, fO: (f >> 11) & 1, fI: (f >> 9) & 1, fD: (f >> 10) & 1,
    axh: hi[0], cxh: hi[1], dxh: hi[2], bxh: hi[3], bph: hi[5], sih: hi[6], dih: hi[7], ic: snap ? snap.count : 0 };
  return (k) => v[k];
}

/**
 * The interrupt handlers as functions of their own -- the timer's (INT 8, rc_isr8) and the keyboard's
 * (INT 9, rc_isr9) -- and the program's side of their delivery, at its loop heads: RC_TICK (a tick due),
 * RC_KEY (a scripted scancode due: staged in the 8042, then IRQ1 taken) and RC_IRQS, which checks both
 * until neither has anything to do, the tick first (IRQ0 before IRQ1), as the oracle does
 * (tools/recomp/oracle.mjs delivery). The program's state goes through rc_S, so a handler works on
 * locals of its own as the program does: an interrupt is rare beside the instructions between two, and
 * globals for the registers would slow every one of those.
 */
/**
 * A program's INT 1Ch hook (irq.via1c), delivered as the BIOS delivers it: MIRAGE's INT 8 (src/machine.js
 * tickTimer, the BIOS's vector) bumps 0040:006C, sends the EOI and enters the ROM routine of src/bios.js
 * (INT1C_ROM at f000:e840) with the interrupted program's frame -- push ax..bp, ds, es; int 1Ch; the
 * pops; iret. The handler's unit is the tick's (isr8), its body wrapped in that routine: the pushes
 * and the INT's frame before it, and at its IRET, back into the routine at f000:e84b, the pops and the
 * routine's own IRET. Twenty instructions of ROM, counted as MIRAGE counts them.
 */
const ROM1C = 0xe840, ROM1C_RET = ROM1C + 11, ROM1C_REGS = ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp', 'ds', 'es'];
function via1c(h, state) {
  const other = state.flags & ~(ALL | 0x200 | 0x400 | 0x100) & 0xffff;
  const push = (e) => `sp=(sp-2)&0xffff;RW(ssb+sp)=${e};`;
  const pro = [`${ROM1C_REGS.map(push).join('')}ic+=10;   /* f000:${hex(ROM1C)} push ax..bp, ds, es; int 1Ch */`,
    `${push(`(fO<<11)|(fS<<7)|(fZ<<6)|(fA<<4)|(fP<<2)|fC|(fI<<9)|(rc_S.df<<10)|${other}`)}${push('0xf000')}${push(`0x${hex(ROM1C_RET)}`)}`];
  const pop = (k) => `${k}=RW(ssb+sp);${k.endsWith('s') ? `${k}b=${k}<<4;` : ''}sp=(sp+2)&0xffff;`;
  const epi = `t0=RW(ssb+sp);sp=(sp+2)&0xffff;t1=RW(ssb+sp);sp=(sp+2)&0xffff;t2=RW(ssb+sp);sp=(sp+2)&0xffff;` +
    `if(t0!=0x${hex(ROM1C_RET)}||t1!=0xf000){printf("iret from INT 1Ch to %04x:%04x, not into the BIOS\\n",t1,t0);return 3;}` +
    `fC=t2&1;fP=(t2>>2)&1;fA=(t2>>4)&1;fZ=(t2>>6)&1;fS=(t2>>7)&1;fO=(t2>>11)&1;fI=(t2>>9)&1;fD=(t2>>10)&1;` +
    `${[...ROM1C_REGS].reverse().map(pop).join('')}ic+=10;RC_IRET;`;
  return { ...h, via1c: true, body: [...pro, ...h.body.map((l) => l.replace(/\bRC_IRET;/g, epi))] };
}

function handlerSource(handlers, state, biosTick = false) {
  const other = state.flags & ~(ALL | 0x200 | 0x400 | 0x100) & 0xffff;
  const FLAGS = ['fC', 'fP', 'fA', 'fZ', 'fS', 'fO', 'fI', 'fD'];
  let out = '';
  for (const v of [8, 9]) {
    const h = handlers[v];
    if (!h) continue;
    // What goes in at a delivery and comes back: the handler's sets (handOver) -- what it and the
    // functions it calls read and write, with what its entry needs (the stack, CS, the flags it pushes).
    out += `static int rc_isr${v}(void);
#define RC_SPILL${v} RC_SPILLTO_isr${v}
#define RC_FILL${v} RC_FILLFROM_isr${v}
`;
  }
  // The BIOS's own tick (biosTick: the program has no INT 8 or 1Ch of its own, and reads the BIOS's
  // clock): MIRAGE's tickTimer with its vectors -- 0040:006C bumped, the EOI sent, no code run.
  if (!handlers[8] && biosTick) out += `#define RC_TICK(IP, DF) { if (rc_clk(ic) - rc_tnext > 8 * rc_reload) rc_tnext = rc_clk(ic); rc_tnext += rc_reload; if (!rc_isr0 && !(rc_imr & 1)) { \\
  if (RW(0x22) == 0xf000 && RW(0x72) == 0xf000) RL(0x46c) = RL(0x46c) + 1; \\
  else { printf("the timer's vector moved to %04x:%04x\\n", RW(0x22), RW(0x20)); return 3; } } }
`;
  if (handlers[8]) out += `#define RC_TICK(IP, DF) { if (rc_clk(ic) - rc_tnext > 8 * rc_reload) rc_tnext = rc_clk(ic); rc_tnext += rc_reload; if (!rc_isr0 && !(rc_imr & 1)) { \\
  ${handlers[8].via1c ? `if (RW(0x22) == 0xf000 && RW(0x70) == ${handlers[8].off} && RW(0x72) == ${handlers[8].cs ?? 'cs'}) { RL(0x46c) = RL(0x46c) + 1; RC_SPILL8` : `if (RW(0x20) == ${handlers[8].off} && RW(0x22) == ${handlers[8].cs ?? 'cs'}) { rc_isr0 = 1; RC_SPILL8`} rc_S.ip = (IP); rc_S.df = (DF); rc_inisr++; t0 = rc_isr8(); rc_inisr--; if (t0) return t0; RC_FILL8 } \\
  else if (RW(0x22) == 0xf000 && RW(0x72) == 0xf000) RL(0x46c) = RL(0x46c) + 1; \\
  else { printf("the timer's vector moved to %04x:%04x\\n", RW(0x22), RW(0x20)); return 3; } } }
`;
  if (handlers[9]) out += `#define RC_KEY(IP, DF) { t1 = 0; \\
  if (!rc_kirq && rc_keyDue(ic) && !rc_kobf) { t1 = 1; if (RW(0x26) == 0xf000) (void)rc_keyTake(); else { rc_kdata = rc_keyTake(); rc_kobf = 1; rc_kirq = 1; } } \\
  if (rc_kirq && !rc_isr0 && !rc_isr1 && !(rc_imr & 2)) { \\
    if (RW(0x24) == ${handlers[9].off} && RW(0x26) == ${handlers[9].cs ?? 'cs'}) { t1 = 1; rc_kirq = 0; rc_isr1 = 1; RC_SPILL9 rc_S.ip = (IP); rc_S.df = (DF); rc_inisr++; t0 = rc_isr9(); rc_inisr--; if (t0) return t0; RC_FILL9 } \\
    else { printf("the keyboard's vector moved to %04x:%04x\\n", RW(0x26), RW(0x24)); return 3; } } }
#define RC_IRQS(IP, DF) if (!rc_inisr && ic >= rc_from) for (;;) { ${handlers[8] || biosTick ? 'if (rc_clk(ic) >= rc_tnext && fI) { RC_TICK(IP, DF) continue; } ' : ''}if (fI && (rc_kirq || rc_keyDue(ic))) { RC_KEY(IP, DF) if (t1) continue; } break; }
`;
  out += `#define RC_IRET { t0 = RW(ssb + sp); sp = (sp + 2) & 0xffff; t1 = RW(ssb + sp); sp = (sp + 2) & 0xffff; t2 = RW(ssb + sp); sp = (sp + 2) & 0xffff; \\
  if (t0 != rc_S.ip || t1 != rc_ics) { printf("iret to %04x:%04x, not to the interrupted %04x:%04x\\n", t1, t0, rc_ics, rc_S.ip); return 3; } \\
  ${Object.values(handlers).some((h) => h.cs !== undefined && h.cs !== state.seg[1]) ? 'cs = t1; csb = cs << 4; ' : ''}\\
  if (((t2 >> 10) & 1) != rc_S.df || (t2 & 0x100)) { printf("iret changes DF or sets TF\\n"); return 5; } \\
  fC = t2 & 1; fP = (t2 >> 2) & 1; fA = (t2 >> 4) & 1; fZ = (t2 >> 6) & 1; fS = (t2 >> 7) & 1; fO = (t2 >> 11) & 1; fI = (t2 >> 9) & 1; fD = (t2 >> 10) & 1; RC_PUT return 0; }

`;
  for (const v of [8, 9]) {
    const h = handlers[v];
    if (!h) continue;
    out += `/* The ${v === 8 ? 'timer' : 'keyboard'}'s handler (INT ${v}), entered as MIRAGE's realInt enters it: FLAGS, CS and IP pushed, IF cleared. */
static int rc_isr${v}(void) {
${localDecls(h.body, (k) => (k === 'ic' ? 'rc_S.ic' : `rc_S.${k}`), null, state)}  sp = (sp - 2) & 0xffff; RW(ssb + sp) = (fO << 11) | (fS << 7) | (fZ << 6) | (fA << 4) | (fP << 2) | fC | (fI << 9) | (rc_S.df << 10) | ${other};
  sp = (sp - 2) & 0xffff; RW(ssb + sp) = cs;
  sp = (sp - 2) & 0xffff; RW(ssb + sp) = rc_S.ip;
  fI = 0;
  const int rc_ics = cs;   /* the interrupted CS, for its IRET (rc_S.cs hands over the handler's own) */
${h.body.map((l) => `  ${l}`).join('\n')}
  return 0;
}

`;
  }
  return out;
}

/** The scripted keys (game.mjs, oracle.mjs RC_KEYS): every scancode, for the 8042; the presses with an
 *  ASCII code, for the BIOS's queue (INT 16h) -- src/keyboard.js feeds both at a key press. */
function keyTables(keys) {
  const hw = keys, bios = keys.filter((k) => k.ascii !== undefined && k.ascii !== null);
  return `#ifndef RC_SEARCH
const double RC_KAT[${Math.max(1, hw.length)}] = { ${hw.map((k) => k.at).join(',') || '0'} };
const unsigned char RC_KSCAN[${Math.max(1, hw.length)}] = { ${hw.map((k) => k.scan).join(',') || '0'} };
const int RC_NKEYS = ${hw.length};
const double RC_BAT[${Math.max(1, bios.length)}] = { ${bios.map((k) => k.at).join(',') || '0'} };
const int RC_BKEY[${Math.max(1, bios.length)}] = { ${bios.map((k) => (k.scan << 8) | k.ascii).join(',') || '0'} };
const int RC_NBKEYS = ${bios.length};
#endif
`;
}

/**
 * What the program, its timer handler and its functions share: the machine state (rc_S) and the macros
 * that hand it over -- RC_PUT writes every local into it (a handler's IRET); at a call to a function
 * the caller writes and reads back only that function's sets (handOver) -- the functions' prototypes,
 * then the handler and the functions themselves.
 *
 * A FUNCTION (x86c's `funcs`) starts from rc_S as its caller left it, its return address on the stack
 * (rc_ret, the word its CALL pushed), and at its RET checks the word it pops against that, writes back
 * what it may have written (handOver) and returns 0; a nonzero answer is the program's exit code, passed up.
 */
function sharedSource(handlers, functions, state, biosTick = false) {
  if (!handlers[8] && !handlers[9] && !biosTick && !functions.length) return '';
  const put = SHARED.map((k) => `rc_S.${k}=${k};`).join('') + 'rc_S.ic=ic;';
  const fill = SHARED.map((k) => `${k}=rc_S.${k};`).join('') + 'esb=es<<4;csb=cs<<4;ssb=ss<<4;dsb=ds<<4;fsb=fs<<4;gsb=gs<<4;ic=rc_S.ic;';
  const fn = (f) => `/* The function at ${hex(f.off)}, a C function of its own (recursive, or called by one that is). */
static int f_${hex(f.off)}(void) {
${localDecls(f.body, (k) => (k === 'ic' ? 'rc_S.ic' : `RC_IN_${hex(f.off)}_${k}`), null, state)}  int rc_ret = RW(ssb + sp), rc_retcs = RW(ssb + ((sp + 2) & 0xffff));
  (void)rc_ret; (void)rc_retcs;
${f.body.map((l) => `  ${l}`).join('\n').replace(/RC_PUTF/g, `RC_PUTF_${hex(f.off)}`)}
  return 0;
}
`;
  return `typedef struct { int ${SHARED.join(', ')}, ip, df; double ic; } rc_state;
static rc_state rc_S;
#define RC_PUT ${put}
#ifdef RC_TRACE_ON
#define RC_TRACE_SPILL ${put}
#else
#define RC_TRACE_SPILL
#endif
#define RC_SPILL_ALL ${put}
#define RC_FILL_ALL ${fill}
${functions.map((f) => `static int f_${hex(f.off)}(void);`).join('\n')}
${handlerSource(handlers, state, biosTick)}${functions.map(fn).join('\n')}
`;
}

/**
 * The hand-over macros (RC_TICK, RC_SPILL, RC_FILL, RC_IRET...) expanded here, in the text, and their
 * #defines taken out: PRISM's preprocessor bounds what expansion may add to a file (to its size plus
 * 200,000 tokens), and HELIUM's 404 tick checks of a thousand tokens each went past it.
 */
const EXPANDED = ['RC_TICK', 'RC_KEY', 'RC_IRQS', 'RC_SPILL8', 'RC_FILL8', 'RC_SPILL9', 'RC_FILL9', 'RC_SPILL_ALL', 'RC_FILL_ALL', 'RC_PUT', 'RC_IRET'];
function expandMacros(text) {
  const defs = new Map();
  text = text.replace(/^#define (RC_[A-Z0-9_]+)(\(([^)]*)\))? ((?:[^\n]*\\\n)*[^\n]*)\n/gm, (all, nm, _p, params, bodyText) => {
    if (!EXPANDED.includes(nm)) return all;
    defs.set(nm, { params: params ? params.split(',').map((x) => x.trim()) : null, body: bodyText.replace(/\\\n/g, ' ') });
    return '';
  });
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const [nm, d] of defs) {
      const re = new RegExp(`\\b${nm}\\b`, 'g');
      let out = '', at = 0, mt;
      while ((mt = re.exec(text))) {
        let end = mt.index + nm.length, body = d.body;
        if (d.params) {
          if (text[end] !== '(') continue;
          let depth = 0, i = end, args = [], from = end + 1;
          for (; i < text.length; i++) { const c = text[i]; if (c === '(') depth++; else if (c === ')') { if (--depth === 0) break; } else if (c === ',' && depth === 1) { args.push(text.slice(from, i)); from = i + 1; } }
          args.push(text.slice(from, i));
          d.params.forEach((pn, k) => { body = body.replace(new RegExp(`\\b${pn}\\b`, 'g'), args[k].trim()); });
          end = i + 1;
        }
        out += text.slice(at, mt.index) + body; at = end; re.lastIndex = end; changed = true;
      }
      text = out + text.slice(at);
    }
    if (!changed) break;
  }
  return text;
}

/**
 * A game's platform tables (rc.h RC_GAME): the video modes as MIRAGE's INT 10h sets them, its 8x8 ROM
 * font, and the files the game opened under MIRAGE, embedded (out/ is git-ignored: they are the game's).
 */
function gameTables(game) {
  const esc = (t) => t.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const files = game.files ?? [];
  return `const rc_mode RC_MODES[] = {
${game.modes.map((md) => `  { ${md.mode}, ${md.cols}, ${md.rows}, ${md.ch}, { ${md.pal.join(',')} },\n    {\n${byteRows(md.dac)}\n    } },`).join('\n')}
};
const int RC_NMODES = ${game.modes.length};
const unsigned char RC_FONT8X8[2048] = {
${byteRows(game.font8x8)}
};
${files.map((f, k) => `static const unsigned char RC_FILE${k}[${Math.max(1, f.bytes.length)}] = {\n${byteRows(Array.from(f.bytes.length ? f.bytes : [0]))}\n};`).join('\n')}
const rc_file RC_FILES[] = { ${files.map((f, k) => `{ "${esc(f.name)}", RC_FILE${k}, ${f.bytes.length} }`).join(', ') || '{ "", 0, 0 }'} };
const int RC_NFILES = ${files.length};
`;
}

/**
 * THE PLANAR VGA's WINDOW (platform.planar: rc.h RC_PLANAR): every memory access of the translated code
 * tests whether it is in A000-AFFF while the window is the planes -- a load becomes RC_VR8/16/32 (RC_VRS
 * signed), a store RC_VW8/16/32 -- written over the C the instructions gave, its address and value
 * found by their brackets. A constant address outside the window is left as it is.
 */
const VGA_ACC = [['MEM[', ']', 'RC_VR8', 'RC_VW8'], ['RW(', ')', 'RC_VR16', 'RC_VW16'], ['RS(', ')', 'RC_VRS', null], ['RL(', ')', 'RC_VR32', 'RC_VW32']];
function vgaAccesses(text) {
  let out = '', i = 0;
  const close = (k, open, shut) => {   // the index of the bracket closing the one before k
    let d = 1;
    for (; k < text.length; k++) { const c = text[k]; if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') { if (--d === 0) return k; } }
    throw new Error(`unbalanced ${open}${shut} in the C`);
  };
  while (i < text.length) {
    let hit = null;
    for (const a of VGA_ACC) {
      if (text.startsWith(a[0], i) && !(i > 0 && /[A-Za-z0-9_]/.test(text[i - 1]))) { hit = a; break; }
    }
    if (!hit) { out += text[i++]; continue; }
    const [open, shut, rd, wr] = hit;
    const a0 = i + open.length, a1 = close(a0, open, shut);
    const addr = text.slice(a0, a1);
    const lit = /^\s*(0x[0-9a-fA-F]+|\d+)\s*$/.exec(addr);
    if (lit && (+lit[1] < 0xa0000 || +lit[1] >= 0xb0000)) { out += text.slice(i, a1 + 1); i = a1 + 1; continue; }
    const A = vgaAccesses(addr);
    if (text[a1 + 1] === '=' && text[a1 + 2] !== '=') {
      if (!wr) throw new Error(`a store through ${open} in the C`);
      // The value: to the end of the statement (a ';' or ',' at this depth, or the bracket closing it).
      let k = a1 + 2, d = 0;
      for (; k < text.length; k++) { const c = text[k]; if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') { if (d-- === 0) break; } else if ((c === ';' || c === ',') && d === 0) break; }
      out += `${wr}(${A},${vgaAccesses(text.slice(a1 + 2, k))})`;
      i = k;
    } else { out += `${rd}(${A})`; i = a1 + 1; }
  }
  return out;
}

function cSource(o) {
  if (o.fpuShared) {
    // The x87's state as the program's globals (translateCom fpuShared), in every unit's body.
    const share = (lines) => lines.map((l) => l.replace(/\bF\[/g, 'rc_F[').replace(/\b(ft|fsw|fcw)\b/g, 'rc_$1'));
    o = { ...o, body: share(o.body), functions: (o.functions ?? []).map((f) => ({ ...f, body: share(f.body) })),
      handlers: Object.fromEntries(Object.entries(o.handlers ?? {}).map(([v, h]) => [v, { ...h, body: share(h.body) }])) };
  }
  // No FLDCW anywhere in the program: the control word is the one it starts with for the whole run.
  // Its rounding control nearest (the reset's), FIST and FRNDINT round without consulting it (tube's
  // two FISTPs a pixel: 3.7 -> 3.0 ms a frame in PRISM); its precision control not single, an
  // arithmetic result is not rounded to it (rc_pc). Decided over the whole program, not one unit: a
  // game sets the control word in one function and computes in others (Juggler).
  const all = [o.body, ...(o.functions ?? []).map((f) => f.body), ...Object.values(o.handlers ?? {}).map((h) => h.body)];
  const cw0 = o.snap?.fpu?.fcw ?? 0x37f;
  if (!all.some((b) => b.some((l) => /fcw=RW\(/.test(l)))) {
    const strip = (lines) => lines.map((l) => {
      if (!(cw0 & 0xc00)) l = l.replace(/fi16\(([^;]*?),(?:rc_)?fcw\)/g, 'fi16n($1)').replace(/fround\(([^;]*?),(?:rc_)?fcw\)/g, 'frnear($1)');
      return cw0 & 0x300 ? l.replace(/rc_pc\(([^;]*?),(?:rc_)?fcw\)/g, '($1)') : l;
    });
    o = { ...o, body: strip(o.body), functions: (o.functions ?? []).map((f) => ({ ...f, body: strip(f.body) })),
      handlers: Object.fromEntries(Object.entries(o.handlers ?? {}).map(([v, h]) => [v, { ...h, body: strip(h.body) }])) };
  }
  if (o.platform?.planar) {
    const vga = (lines) => lines.map(vgaAccesses);
    o = { ...o, body: vga(o.body), functions: (o.functions ?? []).map((f) => ({ ...f, body: vga(f.body) })),
      handlers: Object.fromEntries(Object.entries(o.handlers ?? {}).map(([v, h]) => [v, { ...h, body: vga(h.body) }])) };
  }
  return expandMacros(handOver(cSourceRaw(o), o.functions ?? [], o.handlers ?? {}));
}

/**
 * THE HAND-OVER AT A CALL, per callee: the caller writes into rc_S only what the function may read
 * (its own registers and flags, those of every function it calls, those of the interrupt handlers when
 * it delivers to them, and what it may write -- a register written on one path only goes back as it
 * came), and reads back only what it may write; the function's RET writes back that same set. Every
 * register through rc_S around every call was most of a game's time under PRISM. A name counts as read
 * if the function's C names it, as written if it assigns it; the sets close over the calls to a fixed
 * point (recursion included).
 */
function handOver(text, functions, handlers) {
  const names = new RegExp(`\\b(${SHARED.join('|')})\\b`, 'g');
  const assigned = new RegExp(`(?:\\b(${SHARED.join('|')})\\s*(?:=(?!=)|[-+*/%&|^]=|<<=|>>=|\\+\\+|--))|(?:(?:\\+\\+|--)\\s*(${SHARED.join('|')})\\b)`, 'g');
  // A segment's base (esb...) is a use of the segment: the callee computes it from its own copy.
  const setOf = (t, re) => { const out = new Set(); for (const m of t.matchAll(re)) out.add(m[1] ?? m[2]); if (re === names) for (const m of t.matchAll(/\b(es|cs|ss|ds|fs|gs)b\b/g)) out.add(m[1]); return out; };
  // The units: the functions and the interrupt handlers (isr8, isr9). A function that delivers (RC_IRQS
  // at its loop heads) hands its state to the handlers there, so they count as its callees.
  const R = new Map(), W = new Map(), calls = new Map(), isrs = Object.keys(handlers).map((v) => `isr${v}`);
  const unit = (e, t, extra) => {
    const r = setOf(t, names), w = setOf(t, assigned);
    for (const k of extra?.r ?? []) r.add(k);
    for (const k of extra?.w ?? []) w.add(k);
    for (const k of w) r.add(k);
    R.set(e, r); W.set(e, w);
    calls.set(e, [...new Set([...t.matchAll(/\bf_([0-9a-f]{4,8})\(/g)].map((m) => m[1]))]);
  };
  // A handler takes the stack, CS and the flags it pushes, and gives back the stack and the flags its IRET pops.
  for (const [v, h] of Object.entries(handlers)) unit(`isr${v}`, h.body.join('\n'), { r: ['sp', 'ss', 'cs', 'fC', 'fP', 'fA', 'fZ', 'fS', 'fO', 'fI', 'fD'], w: ['sp', 'fC', 'fP', 'fA', 'fZ', 'fS', 'fO', 'fI', 'fD'] });
  for (const f of functions) {
    const t = f.body.join('\n'), e = hex(f.off);
    unit(e, t);
    if (/\bRC_(IRQS|TICK|KEY)\b/.test(t)) calls.get(e).push(...isrs);
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const [e, cs] of calls) for (const c of cs) {
      if (!R.has(c)) continue;
      for (const [M, src] of [[R, R.get(c)], [W, W.get(c)], [R, W.get(c)]]) for (const k of src) if (!M.get(e).has(k)) { M.get(e).add(k); changed = true; }
    }
  }
  const all = new Set(SHARED);
  const ordered = (set) => SHARED.filter((k) => set.has(k));
  const segs = (set) => ['es', 'cs', 'ss', 'ds', 'fs', 'gs'].filter((k) => set.has(k)).map((k) => `${k}b=${k}<<4;`).join('');
  // (RC_TRACE_SPILL: every register, in a traced build -- see RC_UNREAD.)
  const spill = (e) => 'RC_TRACE_SPILL ' + ordered(R.get(e) ?? all).map((k) => `rc_S.${k}=${k};`).join('') + 'rc_S.ic=ic;';
  const fill = (e) => { const w = W.get(e) ?? all; return ordered(w).map((k) => `${k}=rc_S.${k};`).join('') + segs(w) + 'ic=rc_S.ic;'; };
  return text.replace(/\bRC_SPILLTO_([0-9a-f]{4,8}|isr[89])\b/g, (_, e) => spill(e)).replace(/\bRC_FILLFROM_([0-9a-f]{4,8}|isr[89])\b/g, (_, e) => fill(e))
    // A function's locals start from rc_S only for what it may read; the rest are never read (0).
    .replace(/\bRC_IN_([0-9a-f]{4,8})_([a-zA-Z]+)\b/g, (_, e, k) => ((R.get(e) ?? all).has(k) ? `rc_S.${k}` : `RC_UNREAD(rc_S.${k})`))
    .replace(/\bRC_PUTF_([0-9a-f]{4,8})\b/g, (_, e) => ordered(W.get(e) ?? all).map((k) => `rc_S.${k}=${k};`).join('') + 'rc_S.ic=ic;');
}
function cSourceRaw({ name, state, image, base, body, guard, platform, needIc, snap, handlers = {}, functions = [], game = null, keys = [], irqFrom = null, biosTick = false, fpuShared = false }) {
  const snapEnd = game || (snap && snap.mode !== 0x13) ? 0xc0000 : 0xb0000;   // a text mode's screen is B800's
  const r = state.reg, hi = state.regHi ?? [0, 0, 0, 0, 0, 0, 0, 0];
  const par = Array.from({ length: 256 }, (_, v) => { let p = 1; for (let x = v; x; x >>= 1) p ^= x & 1; return p; });
  // The guard as runs [offset, length] over the image.
  const runs = [];
  for (const a of guard) { const l = runs[runs.length - 1]; if (l && l[0] + l[1] === a) l[1]++; else runs.push([a, 1]); }
  const beam = platform?.beam;
  const dac13 = platform?.dac13 ?? new Array(768).fill(0), fonts = platform?.fonts ?? null;
  const ivt = state.ivt ?? null, psp = state.psp ?? null;
  return `/* ${name}: statically recompiled from x86 by MIRAGE tools/recomp/x86c.mjs. Do not edit. */
#define RC_PITBASE ${platform?.pitBase ?? 182584}
${platform?.dos ? `#define RC_DOS_PSP ${platform.dos.psp}
#define RC_DOS_BASE ${platform.dos.base}
#define RC_DOS_FLOOR ${platform.dos.floor}
#define RC_DOS_FIT ${platform.dos.strategy}
` : ''}${beam ? `#define RC_VPERIOD ${beam.period}
#define RC_CBLANK ${beam.cBlank}
#define RC_CRS ${beam.cRS}
#define RC_CRE ${beam.cRE}
#define RC_CLINE ${lit(beam.cLine)}
#define RC_CHD ${lit(beam.cHD)}
` : '#define RC_VPERIOD 1\n#define RC_CBLANK 0\n#define RC_CRS 0\n#define RC_CRE 0\n#define RC_CLINE 1.0\n#define RC_CHD 1.0\n'}${game ? '#define RC_GAME 1\n' : ''}${platform?.noVbe ? '#define RC_NOVBE 1\n' : ''}${platform?.planar ? '#define RC_PLANAR 1\n' : ''}#define RC_GLYPHS ${platform?.glyphs === false ? 0 : 1}\n#include "rc.h"

static const unsigned char IMAGE[${image.length}] = {
${byteRows(image)}
};
${ivt ? `static const unsigned char LOWMEM[${ivt.length}] = {\n${byteRows(ivt)}\n};\n` : ''}${psp ? `static const unsigned char PSP[256] = {\n${byteRows(psp)}\n};\n` : ''}${snap ? snapData(snap, snapEnd, !!game) : ''}${game ? gameTables(game) : ''}int rc_video = ${game?.video === 'cga' ? 1 : 0};
unsigned char rc_atc[16] = { ${(snap?.atc ?? platform?.atc0 ?? new Array(16).fill(0)).join(',')} };
const unsigned char RC_ATC3[17] = { ${platform?.atc3 ? `1,${platform.atc3.join(',')}` : '0'} }, RC_ATC13[17] = { ${platform?.atc13 ? `1,${platform.atc13.join(',')}` : '0'} };   /* (first 1: MIRAGE's, after its mode set) */
${platform?.planar ? vgaTables(snap?.vga ?? platform.vga0, platform.vmodes ?? []) : 'unsigned char *rc_vptr[8];\n'}${!snap && state.dac ? `static const unsigned char ENTRYDAC[768] = {\n${byteRows(state.dac)}\n};\n` : ''}const unsigned char RC_DAC13[768] = {
${byteRows(dac13)}
};
const unsigned char RC_DAC3[768] = {
${byteRows(platform?.dac3 ?? new Array(768).fill(0))}
};
${keyTables(keys)}${fonts ? [8, 14, 16].map((h) => `const unsigned char RC_FONT${h}[${256 * h}] = {\n${byteRows(fonts[h].bytes)}\n};\nconst int RC_FONT${h}_OFF = ${fonts[h].off};`).join('\n') : [8, 14, 16].map((h) => `const unsigned char RC_FONT${h}[1] = { 0 };\nconst int RC_FONT${h}_OFF = -1;`).join('\n')}
static const unsigned char PAR[256] = { ${par.join(',')} };
double rc_ic;

/* Rounding to an integer under the x87 control word (src/fpu.js toInt): nearest-even, down, up, or
   toward zero. FIST m16: a value that does not fit (or NaN) answers 0x18000 so the caller stores the
   integer indefinite and raises IE. */
static double fround(double x, int fcw) {
  double fl, d;
  switch ((fcw >> 10) & 3) {
    case 1: return floor(x);
    case 2: return ceil(x);
    case 3: return trunc(x);
  }
  fl = floor(x); d = x - fl;
  return d < 0.5 ? fl : d > 0.5 ? fl + 1 : (fmod(fl, 2.0) == 0 ? fl : fl + 1);
}
/* A Jcc whose opcode the program rewrites: its condition from the byte now in the code. A byte that
   is no longer a short Jcc stops the program (exit 4), as a guard would. */
static int rc_jcc(int op, int fC, int fP, int fZ, int fS, int fO) {
  int c;
  if (op == 0xeb) return 1;
  switch ((op >> 1) & 7) {
    case 0: c = fO; break; case 1: c = fC; break; case 2: c = fZ; break; case 3: c = fC | fZ; break;
    case 4: c = fS; break; case 5: c = fP; break; case 6: c = fS != fO; break; default: c = fZ | (fS != fO);
  }
  if (op < 0x70 || op > 0x7f) { printf("self-modified code: a jump's opcode became %02x\\n", op); exit(4); }   /* EB answered above */
  return (op & 1) ? !c : c;
}
/* PACKED BCD (src/fpu.js fbld, fbstp): eighteen digits two to a byte from the lowest, the sign in bit 7
   of the tenth. FBSTP stores the value rounded (r); one of more than eighteen digits (or NaN) stores the
   BCD indefinite and answers 1, IE. */
static double rc_fbld(unsigned a) {
  double v = 0; int i;
  for (i = 8; i >= 0; i--) { int b = MEM[a + i]; v = v * 100 + (b >> 4) * 10 + (b & 15); }
  return (MEM[a + 9] & 0x80) ? -v : v;
}
static int rc_fbstp(unsigned a, double x, double r) {
  int i;
  if (!(r > -1e18 && r < 1e18)) { for (i = 0; i < 7; i++) MEM[a + i] = 0; MEM[a + 7] = 0xc0; MEM[a + 8] = 0xff; MEM[a + 9] = 0xff; return 1; }
  { unsigned long long m = (unsigned long long)fabs(r);
    for (i = 0; i < 9; i++) { int d = (int)(m % 100); m /= 100; MEM[a + i] = (unsigned char)(((d / 10) << 4) | (d % 10)); } }
  MEM[a + 9] = signbit(x) ? 0x80 : 0;
  return 0;
}
/* The x87's PRECISION CONTROL at single (FLDCW, PC=00): an arithmetic result's significand rounded to
   24 bits, its exponent kept (src/fpu.js sig24): the float cast in float's normal range, else scaled
   there by a power of two, rounded, and scaled back exactly. */
static double rc_sig24(double v) {
  double a = fabs(v); int e, k, h;
  if (a == 0 || !(a < INFINITY) || (a >= 1.1754943508222875e-38 && a < 3.4e38)) return (double)(float)v;
  frexp(a, &e); k = e - 1; h = k >> 1;
  return (double)(float)(ldexp(ldexp(v, -h), -(k - h))) * ldexp(1.0, h) * ldexp(1.0, k - h);
}
static double rc_pc(double x, int cw) { return (cw & 0x300) ? x : rc_sig24(x); }
static double frnear(double x) {
  double fl = floor(x), d = x - fl;
  return d < 0.5 ? fl : d > 0.5 ? fl + 1 : (fmod(fl, 2.0) == 0 ? fl : fl + 1);
}
static int fi16n(double x) {
  double fl = floor(x), d = x - fl, r = d < 0.5 ? fl : d > 0.5 ? fl + 1 : (fmod(fl, 2.0) == 0 ? fl : fl + 1);
  if (r >= -32768.0 && r < 32768.0) return (int)r;
  return 0x18000;
}
static int fi16(double x, int fcw) {
  double r = fround(x, fcw);
  if (r >= -32768.0 && r < 32768.0) return (int)r;
  return 0x18000;
}

/* The code this file was translated from, where it can run again: a program that rewrote it would
   run stale C, so a frame point checks it and the program stops (exit 4) with the addresses. */
static const unsigned short GUARD[][2] = { ${runs.length ? runs.map(([a, l]) => `{${a},${l}}`).join(',') : '{0,0}'} };
#define RC_CSB ${state.seg[1] * 16}   /* the entry segment's code, the one guarded */
static int rc_guard(int csb) {
  int k, i, bad = 0;
  for (k = 0; k < ${runs.length}; k++)
    for (i = 0; i < GUARD[k][1]; i++)
      if (MEM[csb + GUARD[k][0] + i] != IMAGE[GUARD[k][0] + i - ${base}]) { printf("self-modified code at %04x\\n", GUARD[k][0] + i); bad++; }
  return bad;
}

${fpuShared ? `/* The x87, shared by the program's units (translateCom fpuShared). */
static double rc_F[8] = { ${[0, 1, 2, 3, 4, 5, 6, 7].map((k) => (snap ? lit(snap.fpu.st[k]) : '0')).join(', ')} };
static int rc_ft = ${snap ? snap.fpu.ftop : (state.ftop ?? 0)}, rc_fsw = ${snap ? snap.fpu.fsw : 0}, rc_fcw = ${snap ? snap.fpu.fcw : 0x37f};
` : ''}${sharedSource(handlers, functions, state, biosTick)}int rc_main(void) {
${localDecls(body, entryValue(state, hi, snap), snap, state)}${handlers[8] || handlers[9] || biosTick ? `  rc_tnext = ${handlers[8] || biosTick ? snap.pit.next : 1e300}; rc_reload = ${snap.pit.reload}; rc_isr0 = ${snap.pic.isr & 1}; rc_isr1 = ${(snap.pic.isr >> 1) & 1}; rc_imr = ${snap.pic.imr}; rc_from = ${irqFrom ?? snap.count};   /* the timer and the PIC as the snapshot found them */\n` : ''}${handlers[9] ? `  rc_kbd = 1; rc_kdata = ${snap.kbd?.data ?? 0x9c}; rc_kobf = ${snap.kbd?.obf ? 1 : 0};   /* the 8042 as the snapshot found it */\n` : ''}${snap?.kbd ? `  rc_portB = ${snap.kbd.portB ?? 0};   /* the PPI's port B (61h) as the snapshot found it */\n` : ''}${game ? `  rc_cgaColor = ${snap?.cgaColor ?? 0};\n` : ''}${platform?.planar ? '  rc_vinit();\n' : ''}${snap ? snapRestore(snap, snapEnd) : `  /* What the program finds beside its image: ${ivt ? 'the interrupt table and BIOS data area as MIRAGE leaves them, ' : ''}its PSP${psp ? ' (DOS\'s)' : ' (INT 20h)'}, the image at 100h, and the zero word DOS pushes for a RET to reach it. */
${state.dac ? '  { int i; rc_out(0x3c8, 0); for (i = 0; i < 768; i++) rc_out(0x3c9, ENTRYDAC[i]); }   /* the DAC as MIRAGE\'s BIOS left it */\n' : ''}${ivt ? '  memcpy(MEM, LOWMEM, sizeof LOWMEM);\n' : ''}${psp ? '  memcpy(MEM + csb, PSP, 0x100);\n' : '  memset(MEM + csb, 0, 0x100);\n  MEM[csb] = 0xcd; MEM[csb + 1] = 0x20;\n'}  memcpy(MEM + csb + 0x100, IMAGE, sizeof IMAGE);
  RW(ssb + sp) = 0;
`}${needIc ? '' : '  /* no instruction count: nothing reads it */\n'}${body.map((l) => `  ${l}`).join('\n')}
  return 0;
}
RC_ENTRY
`;
}
