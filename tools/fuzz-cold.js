// fuzz-cold.js — the interpreter of cold 32-bit code (src/cold.js) against the recompiler, an instruction at a time.
//
//   node tools/fuzz-cold.js [iterations] [seed] [programs]
//
// Random bytes, random registers (pointers into a mapped area, its unmapped edges, small numbers, anything), random
// flags. Whatever decodeCold accepts is run both ways from the same state -- as the interpreter's, and as a block of
// one instruction from translate() -- and everything the two can change must be the same: registers, flags, EIP, x87,
// XMM, memory, and how it ended (a page fault and its address, an exception, an interrupt). Instructions it does not
// accept are the recompiler's anyway and prove nothing; the count of those checked, by first byte, is printed.

import { Machine } from '../src/machine.js';
import { installLinux } from '../src/linux.js';
import { decodeCold, runCold } from '../src/cold.js';
import { PageFault } from '../src/memory.js';

const CODE = 0x10000, DATA = 0x30000, SIZE = 0x3000;             // the pages around DATA..DATA+SIZE are not mapped

export function fuzzCold(iterations, seed = 0x1234abcd) {
  seed >>>= 0;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>>= 0; };
  const pick = (a) => a[rnd() % a.length], byte = () => rnd() >>> 11 & 0xff;
  const mc = new Machine({ memSize: 16 << 20, cpu: 'pentium4' }), lx = installLinux(mc), { cpu, mem, rec } = mc;
  lx.prepareSpace(); lx.mapRange(CODE, CODE + 0x1000, true); lx.mapRange(DATA, DATA + SIZE, true);
  lx.enterUser(CODE, DATA + 0x800);
  const frames = [0, 0x1000, 0x2000].map((p) => { mem.r8(DATA + p); return (mem.rdOfs[(DATA + p) >>> 12] + DATA + p) >>> 0; });
  let ended = '';
  cpu.raise = (n) => { ended = `exception ${n}`; };
  cpu.softInt = (n, next, at) => { ended = `int ${n} ${next} ${at}`; };
  cpu.swInt = (n) => { ended = `int ${n}`; };
  const data = new Uint8Array(SIZE), x = cpu.xmm.u8 ?? new Uint8Array(cpu.xmm.i32.buffer);
  const reg = new Uint32Array(8), xmm = new Uint8Array(x.length), st = new Float64Array(8), F = new Uint32Array(1);
  const restore = () => {
    cpu.reg.set(reg); cpu.flags = F[0]; cpu.eip = CODE; ended = ''; cpu.smcSelf = 0;
    x.set(xmm); cpu.fst.set(st); cpu.ftop = 3; cpu.fsw = 0; cpu.fcw = 0x37f; cpu.focc.fill(1);
    frames.forEach((o, i) => mem.u8.set(data.subarray(i << 12, (i + 1) << 12), o));
  };
  const state = (f) => {
    try { f(); } catch (e) { if (!(e instanceof PageFault)) throw e; ended = `fault ${e.lin.toString(16)} ${e.write ? 'w' : 'r'}`; }
    const m = Buffer.concat(frames.map((o) => mem.u8.slice(o, o + 0x1000)));
    return { end: ended, eip: cpu.eip >>> 0, regs: [...cpu.reg].map((v) => v.toString(16)).join(' '), flags: (cpu.flags >>> 0).toString(16), ftop: cpu.ftop, fsw: cpu.fsw, fcw: cpu.fcw,
      occ: cpu.focc.join(''), st: [...cpu.fst].map((v) => (Object.is(v, -0) ? '-0' : String(v))).join(' '), xmm: Buffer.from(x.subarray(0, 128)).toString('hex'), mem: m };
  };
  const covered = new Map(), bad = []; let checked = 0;
  for (let i = 0; i < data.length; i++) data[i] = byte();
  for (let it = 0; it < iterations; it++) {
    const code = Array.from({ length: 16 }, byte), pre = [];
    if (rnd() % 4 === 0) pre.push(0x66); if (rnd() % 8 === 0) pre.push(pick([0xf2, 0xf3, 0xf0])); if (rnd() % 32 === 0) pre.push(pick([0x64, 0x65, 0x3e]));
    if (rnd() % 3 === 0) pre.push(0x0f);
    code.unshift(...pre); code.length = 16;
    lx.wrBytes(CODE, code);
    const ops = decodeCold(mem, CODE);
    if (ops === null) continue;
    const op = ops[0], n = pre.length, string = !pre.includes(0x0f) && code[n] >= 0xa4 && code[n] < 0xb0 && code[n] !== 0xa8 && code[n] !== 0xa9;
    for (let i = 0; i < 8; i++) reg[i] = pick([() => DATA + rnd() % SIZE, () => DATA + (rnd() % SIZE & ~15), () => rnd() % 64, () => -(rnd() % 64), rnd, () => DATA + pick([-2, 0, SIZE - 2, SIZE - 15, 0xffe])])();
    if (rnd() % 8) reg[4] = DATA + 0x40 + (rnd() % (SIZE - 0x80) & ~3);
    if (string) { reg[1] = rnd() % 9; if (rnd() % 8 === 0) reg[1] = rnd() % 5000; }
    F[0] = 2 | (rnd() & 0x8d5) | (rnd() % 8 === 0 ? 0x400 : 0);
    for (let i = 0; i < 8; i++) st[i] = pick(DOUBLES);
    for (let i = 0; i < 128; i++) xmm[i] = byte();
    if (rnd() % 2) { const f = new Float32Array(xmm.buffer, 0, 32), d = new Float64Array(xmm.buffer, 0, 16); for (let i = 0; i < 16; i++) if (rnd() % 2) d[i] = pick(DOUBLES); else f[2 * i] = pick(DOUBLES); }
    restore();
    const blk = { bodyOut: [op], hot: 0, count: 1 }, hot = rec.coldHot; rec.coldHot = Infinity; rec.curBlk = null;
    const a = state(() => runCold(cpu, blk)); rec.coldHot = hot;
    restore();
    const b = state(() => { const t = rec.translate(CODE, CODE, 1); t.fn(cpu, t); });
    checked++;
    const name = [...pre.filter((v) => v !== 0x64 && v !== 0x65 && v !== 0x3e), code[n]].map((v) => v.toString(16).padStart(2, '0')).join('');
    covered.set(name, (covered.get(name) || 0) + 1);
    const diff = Object.keys(a).filter((k) => (k === 'mem' ? !a.mem.equals(b.mem) : a[k] !== b[k]));
    if (diff.length) bad.push({ name, code: code.slice(0, 12).map((v) => v.toString(16).padStart(2, '0')).join(' '), regs: [...reg].map((v) => v.toString(16)).join(' '), flags: F[0].toString(16),
      diff: diff.map((k) => (k === 'mem' ? 'memory' : `${k}: ${a[k]} / ${b[k]}`)) });
  }
  rec.reset();
  return { checked, covered, bad };
}

const DOUBLES = [0, -0, 1, -1, 0.5, 3.75, 1e10, -2.5, 1e-300, 4294967296.5, NaN, Infinity, -Infinity];
/**
 * Whole programs: compares and their readers (Jcc, SETcc, CMOVcc, ADC, LAHF, PUSHF), jumps both ways, calls, stores
 * and loads -- some to a page mapped only when it faults, some that rewrite an instruction of the program itself --
 * run interpreted, compiled, and compiled once warm. The three must end alike, flags and instruction count included
 * (a compiled block does not count what it ran before a fault, so a run with one is not counted):
 * it is what holds the flags left out across blocks, the conditions taken from operands and the remembered exits.
 */
export function fuzzPrograms(programs, seed = 0x2545f491) {
  seed >>>= 0;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>>= 0; };
  const n = (k) => (rnd() >>> 7) % k, pick = (a) => a[n(a.length)], R = [0, 1, 2, 3, 5, 6], reg = () => pick(R), byteReg = () => pick([0, 1, 2, 3, 4, 5, 6, 7]);
  const d32 = (v) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255], ONE = [0x90, 0xf8, 0xf9, 0xf5, 0x40, 0x49, 0x9e, 0x9f, 0x42];
  const mc = new Machine({ memSize: 16 << 20, cpu: 'pentium4' }), lx = installLinux(mc), { cpu, mem, rec } = mc;
  lx.prepareSpace(); lx.mapRange(CODE, CODE + 0x2000, true); lx.mapRange(DATA, DATA + 0x3000, true);
  lx.enterUser(CODE, DATA + 0x1800);
  const LATE = DATA + 0x2000;                                     // mapped by the fault, each run anew
  let end = '', faults = 0;
  const table = mem.dv.getUint32(cpu.cr3 + (LATE >>> 22) * 4, true) & ~4095, slot = table + (LATE >>> 12 & 1023) * 4, entry = mem.dv.getUint32(slot, true);
  const late = (v) => { mem.dv.setUint32(slot, v, true); cpu.invlpg(LATE); };
  cpu.softInt = (v, next) => { end = `int ${v} ${next}`; cpu.tbudget = 0; mc.blocked = true; };
  mc.protInt = (v, err) => { if (v !== 14 || (cpu.cr2 >>> 12) !== LATE >>> 12) { end = `exception ${v} ${(cpu.cr2 >>> 0).toString(16)}`; mc.blocked = true; return; } faults++; late(entry); };
  cpu.raise = (v) => { end = `raise ${v}`; mc.blocked = true; cpu.tbudget = 0; };
  const bad = []; let stale = 0, instructions = 0, faulted = 0;
  // SSE and SSE2: a prefix, an operation, then registers or memory, here and there across the end of the page before
  // the one that faults.
  const FP = [0x51, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5c, 0x5d, 0x5e, 0x5f, 0x14, 0x15, 0x10, 0x11], INT = [0x6f, 0x7f, 0xd6, 0xef, 0xfe, 0xfa, 0x62, 0x6c, 0x6e, 0x7e, 0x5a, 0x2e, 0x2f, 0x28, 0x29, 0x12, 0x13, 0x16, 0x17];
  const sseOne = () => {
    const near = n(6) === 0 ? LATE - pick([4, 8, 12, 16]) : (n(12) === 0 ? LATE : DATA) + n(16) * 16, scalar = pick([0xf2, 0xf3]);
    return pick([
      () => { const op = pick(FP), pre = pick(op >= 0x54 && op <= 0x57 || op < 0x20 && op > 0x11 ? [[], [0x66]] : [[], [0x66], [0xf2], [0xf3]]); return [...pre, 0x0f, op]; },
      () => { const op = pick(INT); return op === 0x5a || op >= 0x28 && op < 0x30 || op < 0x20 ? [...pick([[], [0x66]]), 0x0f, op] : [0x66, 0x0f, op]; },
      () => [scalar, 0x0f, pick([0x10, 0x11, 0x2a, 0x2c, 0x2d, 0x58, 0x59, 0x5a])], () => [...pick([[], [0x66]]), 0x0f, 0xc6, -1],
    ])().flatMap((b, i, l) => (b === -1 ? [] : i === l.length - 1 || l[i + 1] === -1 ? [b, ...(n(2) && ![0x13, 0x17].includes(b) ? [0xc0 | pick([0, 1, 2, 3]) << 3 | pick([0, 1, 2, 3])] : [pick([0, 1, 2, 3]) << 3 | 5, ...d32(near)]), ...(l[i + 1] === -1 ? [n(256)] : [])] : [b]));
  };
  const one = (at) => {
    if (n(5) === 0) return sseOne();
    const modrr = () => 0xc0 | reg() << 3 | reg(), addr = () => (n(12) === 0 ? LATE : DATA) + n(64) * 4, alu = () => pick([0, 1, 2, 3, 4, 5, 6, 7, 5, 7, 7]);
    return pick([
      () => [alu() << 3 | 1, modrr()], () => [alu() << 3, 0xc0 | n(64)], () => [0x66, alu() << 3 | 1, modrr()], () => [0x83, 0xc0 | alu() << 3 | reg(), n(256)],
      () => [0x80, 0xc0 | alu() << 3 | byteReg(), n(256)], () => [0x85, modrr()], () => [0x84, 0xc0 | n(64)], () => [0x40 | n(2) << 3 | reg()], () => [0xf7, 0xd8 | reg()],
      () => [0x3b, reg() << 3 | 5, ...d32(addr())], () => [0x39, reg() << 3 | 5, ...d32(addr())], () => [0x83, 0x05 | alu() << 3, ...d32(addr()), n(256)],
      () => [0x0f, 0x90 | n(16), 0xc0 | byteReg()], () => [0x0f, 0x90 | n(16), 0x05, ...d32(addr())], () => [0x0f, 0x40 | n(16), modrr()], () => [0x0f, 0x40 | n(16), reg() << 3 | 5, ...d32(addr())],
      () => [0xc1, 0xc0 | pick([0, 1, 4, 5, 7]) << 3 | reg(), n(33)], () => [0xd3, 0xc0 | pick([0, 1, 2, 3, 4, 5, 7]) << 3 | reg()], () => [pick([0xd2, 0xd3]), 0xc0 | pick([0, 1, 4, 5, 7]) << 3 | reg()], () => [pick([0xd2, 0xd3]), 0x05 | pick([0, 1, 4, 5, 7]) << 3, ...d32(addr())],
      () => [0x0f, pick([0xa5, 0xad]), modrr()], () => [0x0f, pick([0xa4, 0xac]), modrr(), n(34)], () => [0x0f, pick([0xa5, 0xad]), reg() << 3 | 5, ...d32(addr())], () => [0xb1, pick([0, 1, 31, 32, n(256)])], () => [0x89, modrr()], () => [0x89, reg() << 3 | 5, ...d32(addr())], () => [0x8b, reg() << 3 | 5, ...d32(addr())],
      () => [0x8d, reg() << 3 | 0x40 | reg(), n(256)], () => [0x9c, 0x58 | reg()], () => [0x0f, 0xaf, modrr()], () => [0x0f, 0xa3, modrr()], () => [0x0f, 0xbc, modrr()], () => [0x31, 0xc0 | reg() * 9],
      () => [pick(ONE)], () => [pick(ONE)], () => [0x68, ...d32(rnd()), 0x9d].slice(0, 5).concat(0x58 | reg()),
    ])();
  };
  for (let it = 0; it < programs; it++) {
    const start = n(3) ? CODE + 0x100 + n(64) : CODE + 0x1000 - 20 - n(120), list = []; let len = 8 + n(40);
    /* What the flags left out turn on: an instruction that sets them, perhaps one that may fault or that rewrites the
     * code after the branch, a reader, and code on both sides that sets them again -- after a byte which, rewritten,
     * reads them. In a loop, the rewriting comes after the code was translated. */
    const idiom = (i) => {
      const sets = () => ({ b: pick([() => [0x39, 0xc0 | n(4) << 3 | n(4)], () => [0x85, 0xc0 | n(4) * 9], () => [0x83, 0xe8 | n(4), n(4)], () => [0x01, 0xc0 | n(4) << 3 | n(4)], () => [0x48 | n(4)], () => [0x83, 0x2d, ...d32((n(3) ? DATA : LATE) + n(16) * 4), n(4)]])() });
      const wipes = () => ({ b: pick([[0x31, 0xed], [0x39, 0xc0], [0x83, 0xfa, n(4)], [0x21, 0xdb]]) }), late = () => d32((n(4) ? LATE : DATA) + n(16) * 4), i1 = i + 3 + n(2);
      const mid = pick([() => ({ b: [0x8b, 0x05 | n(3) << 3, ...late()] }), () => ({ b: [0x89, 0x05 | n(3) << 3, ...late()] }), () => ({ smc: i + 3, op: pick([0x9f, 0xf5, 0x9f]) }), () => ({ smc: i + 5, op: 0x9f }), () => ({ b: [0x90] })])();
      const reader = pick([() => ({ j: n(16), to: i + 5, near: 1 }), () => ({ j: n(16), to: i + 5, near: 1 }), () => ({ b: [0x0f, 0x90 | n(16), 0xc0 | n(4)] }), () => ({ b: [0x0f, 0x40 | n(16), 0x05 | n(3) << 3, ...late()] }), () => ({ jmp: i + 5 })])();
      return [sets(), mid, reader, { b: [0x90] }, wipes(), { b: [0x90] }, wipes()];
    };
    for (let i = 0; i < len; i++) {
      if (n(4) === 0) { const g = idiom(i); list.push(...g); i += g.length - 1; if (n(3) === 0) { list.push({ loop: i - 6 }); i++; } len = Math.max(len, list.length); continue; }
      const k = n(10);
      list.push(k < 3 ? { j: n(16), to: i + 1 + n(8), near: n(3) } : k === 3 && i > 3 ? { loop: Math.max(0, i - 1 - n(6)) } : k === 4 && n(3) === 0 ? { smc: n(len) } : k === 5 && n(3) === 0 ? { jmp: i + 1 + n(6) } : { b: one() });
    }
    const size = (x) => (x.b ? x.b.length : x.j !== undefined ? (x.near ? 2 : 6) : x.loop !== undefined ? 7 : x.smc !== undefined ? 7 : 5);
    const at = []; let a = start; for (const x of list) { at.push(a); a += size(x); } at.push(a);
    const T = (i) => at[Math.min(i, len)], code = [];
    list.forEach((x, i) => {
      const next = at[i + 1];
      if (x.b) code.push(...x.b);
      else if (x.j !== undefined) code.push(...(x.near ? [0x70 | x.j, T(x.to) - next & 255] : [0x0f, 0x80 | x.j, ...d32(T(x.to) - next)]));
      else if (x.loop !== undefined) code.push(0x4f, 0x0f, 0x8f, ...d32(T(x.loop) - next));                       // dec edi; jg
      else if (x.smc !== undefined) { let t = -1; for (let q = 0; q < len; q++) { const y = (x.smc + q) % len; if (list[y].b && list[y].b.length === 1 && ONE.includes(list[y].b[0])) { t = y; break; } }
        code.push(...(t < 0 ? [0x90, 0x90, 0x90, 0x90, 0x90, 0x90, 0x90] : [0xc6, 0x05, ...d32(at[t]), x.op ?? pick(ONE)])); }                                      // mov byte [an instruction], another
      else code.push(0xe9, ...d32(T(x.jmp) - next));
    });
    code.push(0xcd, 0x80);
    const regs = Array.from({ length: 8 }, () => pick([() => n(5), rnd, () => -n(5), () => 0x80000000, () => 0x7fffffff])()), flags = 2 | rnd() & 0x8d5, words = Array.from({ length: 64 }, () => pick([0, 1, -1, rnd(), 0x80000000]));
    regs[4] = DATA + 0x1800; regs[7] = n(6);
    const salt = rnd(), xmm = Float64Array.from({ length: 16 }, () => (n(3) ? pick(DOUBLES) : n(1000) / 8));
    if (n(2)) new Float32Array(xmm.buffer).set(Array.from({ length: 32 }, () => pick(DOUBLES)));
    const same = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);
    /** The program run `times` times over: the last run's end, or the first that is not `like`. */
    const go = (hot, times, like = null) => {
      rec.coldHot = hot; rec.reset(); rec.memo.clear(); rec.memoBytes = 0; rec.smcPages.clear(); rec.smcHits.clear(); let r;   // nothing of the last one: not its translations, nor its pages marked as rewritten
      for (let k = 0; k < times; k++) {                            // again on the same code: its blocks, their exits and their dropped ones
        lx.wrBytes(CODE, new Uint8Array(0x2000)); lx.wrBytes(start, Uint8Array.from(code)); lx.wrBytes(DATA, new Uint8Array(new Int32Array(words).buffer)); lx.wrBytes(DATA + 0x1700, new Uint8Array(0x200)); lx.wrBytes(LATE - 0x40, new Uint8Array(0x40));
        mem.u8.fill(0, entry & ~4095, (entry & ~4095) + 0x1000); late(0);
        cpu.reg.set(regs); cpu.xmm.d.fill(0); cpu.xmm.d.set(xmm); cpu.flags = flags; cpu.eip = start; end = ''; faults = 0; cpu.smcSelf = 0; mc.blocked = false; const c0 = cpu.cycles;
        for (let s = 0; s < 400 && !end; s++) mc.rec.run(mc, 1 + (salt >>> s % 24) % (k === 0 ? 3 : 50));   // the same slices each way
        r = { end, regs: [...cpu.reg].map((v) => v.toString(16)).join(' '), xmm: [...cpu.xmm.i32.subarray(0, 32)].join(' '), flags: cpu.flags.toString(16), eip: cpu.eip >>> 0, count: end && !faults ? cpu.cycles - c0 : 0, faults, mem: Buffer.from(lx.rdBytes(DATA, 0x100)).toString('hex') + Buffer.from(lx.rdBytes(LATE - 0x40, 0x40)).toString('hex') + Buffer.from(lx.rdBytes(DATA + 0x1700, 0x200)).toString('hex'), code: Buffer.from(lx.rdBytes(start, code.length)).toString('hex') };
        if (like !== null && !same(like, r)) break;
      }
      return r;
    };
    rec.poison = 2;                                              // what cold.js leaves to the recompiler runs compiled here too
    const want = go(Infinity, 1); instructions += want.count; faulted += want.faults;
    // A store that rewrites a later instruction of its own block, into one that reads flags the block had shown dead,
    // finds them stale: the dead-flag pass has always taken the code it translated as it stood. Such a program differs
    // without the flags across blocks too, and is left aside. A flag not computed is set, then cleared (rec.poison),
    // so that none is right by chance both times. With every flag computed (poison 2), all of them must end alike.
    const flow = go(0, 3, want), off = Object.keys(want).filter((k) => want[k] !== flow[k]);
    if (off.length) bad.push({ it, name: 'all flags', code: Buffer.from(code).toString('hex'), start, regs: regs.map((v) => (v >>> 0).toString(16)).join(' '), flags: flags.toString(16), diff: off.map((k) => `${k}: ${String(flow[k]).slice(0, 90)}, not ${String(want[k]).slice(0, 90)}`) });
    rec.flagLive = false; const plain = [1, -1].every((p) => { rec.poison = p; return same(want, go(0, 3, want)) && same(want, go(30, 4, want)); }); rec.flagLive = true;
    if (!plain) { stale++; continue; }
    for (const [name, hot, times, p] of [['compiled', 0, 3, 1], ['compiled', 0, 3, -1], ['warm', 30, 4, 1], ['warm', 30, 4, -1]]) {
      rec.poison = p; const got = go(hot, times, want), diff = Object.keys(want).filter((k) => want[k] !== got[k]);
      if (diff.length) bad.push({ it, name, code: Buffer.from(code).toString('hex'), start, regs: regs.map((v) => (v >>> 0).toString(16)).join(' '), flags: flags.toString(16), diff: diff.map((k) => `${k}: ${String(got[k]).slice(0, 90)}, not ${String(want[k]).slice(0, 90)}`) });
    }
  }
  rec.reset();
  return { instructions, faulted, stale, bad };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { checked, covered, bad } = fuzzCold(Number(process.argv[2]) || 100000, Number(process.argv[3]) || undefined);
  const kinds = new Map(); for (const b of bad) kinds.set(b.name, [...(kinds.get(b.name) || []), b]);
  for (const [name, l] of [...kinds].slice(0, 40)) console.log(`${name} (${l.length} of ${covered.get(name)}): ${l[0].code} | regs ${l[0].regs} | flags ${l[0].flags}\n    ${l[0].diff.join('\n    ').slice(0, 700)}`);
  console.log(`fuzz-cold: ${checked} instructions checked, ${covered.size} opcodes with their prefixes, ${bad.length} different (interpreter / recompiler)`);
  const w = fuzzPrograms(Number(process.argv[4]) || 5000, Number(process.argv[3]) || undefined);
  for (const b of w.bad.slice(0, 12)) console.log(`program ${b.it} ${b.name}: ${b.code} at ${b.start.toString(16)} | regs ${b.regs} | flags ${b.flags}\n    ${b.diff.join('\n    ')}`);
  console.log(`fuzz-cold: ${w.instructions} instructions of random programs, ${w.faulted} page faults, ${w.stale} programs left aside, ${w.bad.length} runs different from the interpreter's`);
  process.exit(bad.length + w.bad.length ? 1 : 0);
}
