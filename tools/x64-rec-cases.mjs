// x64-rec-cases.mjs — oracle-free hand cases for cpu64's recompiler (src/cpu64/rec.js), run by
// tools/test-x64-uc.mjs on both engines over one FlatMemory: the recompiler must end in the
// interpreter's registers, flags, fault and memory, byte for byte (the interpreter is the one checked
// against the oracles). Each case: `code` at BASE, `regs` (number or [lo, hi] by register number),
// optional `size` (the memory's, BASE onward; default SIZE), `x0`, `x1` (XMM0's and XMM1's dwords, low first, as int32),
// `want` ([register, value] the interpreter must end with, so a case cannot pass vacuously), or `wants`
// ([register, low, high] each, both halves).
// The memory is patterned (i * 7 + (i >> 8)) & 0xff; FS base is D; flags start 0x202.

export const REC_LAYOUT = { BASE: 0x10000, SIZE: 0x8000 };
const { BASE, SIZE } = REC_LAYOUT, D = BASE + 0x1000;
const RAX = 0, RCX = 1, RSI = 6, RDI = 7, MIXP = [0x89abcdef, 0x01234567];
const nops = (n) => new Array(n).fill(0x90);
export const REC_CASES = [
  // CPUID: cpu.js's answers, the four registers zero-extended (their high halves set first).
  { n: 'CPUID leaf 0: highest leaf 1, "MIRAGE      "', code: [0x0f, 0xa2], regs: { [RAX]: [0, 7], [RCX]: [5, 5], 2: [5, 5], 3: [5, 5] },
    wants: [[RAX, 1, 0], [3, 0x4152494d, 0], [2, 0x20204547, 0], [RCX, 0x20202020, 0]] },
  { n: 'CPUID leaf 1: family 6, FPU TSC CX8 CMOV CLFSH MMX FXSR SSE SSE2; SSE3 SSSE3 SSE4.1', code: [0x0f, 0xa2], regs: { [RAX]: [1, 9] }, wants: [[RAX, 0x600, 0], [2, 0x07888111, 0], [3, 0x800, 0], [RCX, 0x80201, 0]] },
  { n: 'CPUID leaf 7: zeros (no SHA-NI)', code: [0x0f, 0xa2], regs: { [RAX]: 7, [RCX]: 0, 3: -1 }, wants: [[3, 0, 0], [RAX, 0, 0]] },
  { n: 'CPUID 80000001h: LM and SYSCALL', code: [0x0f, 0xa2], regs: { [RAX]: [0x80000001 | 0, 3] }, wants: [[2, 0x20000800, 0], [RAX, 0, 0]] },
  { n: 'MOV EAX,CS; MOV RDX,SS; MOV CX,DS: Linux\'s selectors', code: [0x8c, 0xc8, 0x48, 0x8c, 0xd2, 0x66, 0x8c, 0xd9], regs: { [RAX]: [-1, -1], 2: [-1, -1], [RCX]: [0x12345678, 9] }, wants: [[RAX, 0x33, 0], [2, 0x2b, 0], [RCX, 0x12340000, 9]] },
  // RDTSC (glibc's ld.so reads it first thing): the retired count as of the run's start, 0 here, zero-extended.
  { n: 'RDTSC: EDX:EAX the retired count at the run\'s start', code: [0x90, 0x0f, 0x31], regs: { [RAX]: [5, 5], 2: [5, 5] }, wants: [[RAX, 0, 0], [2, 0, 0]] },
  { n: 'REP STOSQ over three pages, eight different bytes', code: [0xf3, 0x48, 0xab], regs: { [RDI]: D + 0x10, [RCX]: 1500, [RAX]: MIXP } },
  { n: 'REP STOSD, four different bytes', code: [0xf3, 0xab], regs: { [RDI]: D + 0x21, [RCX]: 2000, [RAX]: MIXP } },
  { n: 'REP STOSB of 0 over five pages', code: [0xf3, 0xaa], regs: { [RDI]: D + 3, [RCX]: 18000, [RAX]: [0x100, 0] } },
  { n: 'REP MOVSQ, source and destination at different page offsets', code: [0xf3, 0x48, 0xa5], regs: { [RSI]: D + 0x18, [RDI]: D + 0x2f40, [RCX]: 1100 } },
  { n: 'REP MOVSB, destination one past the source (a repeated byte)', code: [0xf3, 0xa4], regs: { [RSI]: D + 0x100, [RDI]: D + 0x101, [RCX]: 6000 } },
  { n: 'REP MOVSQ, destination 3 bytes past the source (inside an element)', code: [0xf3, 0x48, 0xa5], regs: { [RSI]: D + 0x200, [RDI]: D + 0x203, [RCX]: 900 } },
  { n: 'REP MOVSB, destination below the source, overlapping', code: [0xf3, 0xa4], regs: { [RSI]: D + 0x400, [RDI]: D + 0x3f0, [RCX]: 7000 } },
  { n: 'REP MOVSW, destination a page past the source', code: [0xf3, 0x66, 0xa5], regs: { [RSI]: D + 0x10, [RDI]: D + 0x1010, [RCX]: 3000 } },
  { n: 'REP STOSD off the end of memory: faults at the element', code: [0xf3, 0xab], regs: { [RDI]: BASE + SIZE - 0x2000 + 2, [RCX]: 5000, [RAX]: MIXP } },
  // The same after an op that loads RCX in the block: the registers the string op advanced before
  // the fault stay advanced (the block's copies of RCX/RDI are stale once it ran).
  { n: 'MOV ECX then REP STOSD off the end of memory', code: [0xb9, 0x88, 0x13, 0, 0, 0xff, 0xc7, 0xf3, 0xab], regs: { [RDI]: BASE + SIZE - 0x2000 + 1, [RAX]: MIXP } },
  { n: 'MOV ECX then REP CMPSB (interpreted) reading off the end of memory', code: [0xb9, 0, 0x30, 0, 0, 0xf3, 0xa6], regs: { [RSI]: BASE + SIZE - 0x1000, [RDI]: BASE + SIZE - 0x1000 } },
  { n: 'REP MOVSQ reading off the end of memory: faults at the element', code: [0xf3, 0x48, 0xa5], regs: { [RSI]: BASE + SIZE - 0x1800, [RDI]: D, [RCX]: 1000 } },
  { n: 'REP STOSQ, an element across a page', code: [0xf3, 0x48, 0xab], regs: { [RDI]: D + 0xffc, [RCX]: 10, [RAX]: MIXP } },
  { n: 'REP STOSW backwards (DF=1)', code: [0xfd, 0xf3, 0x66, 0xab, 0xfc], regs: { [RDI]: D + 0x500, [RCX]: 100, [RAX]: MIXP } },
  { n: 'REP MOVSB from FS:', code: [0x64, 0xf3, 0xa4], regs: { [RSI]: 0x20, [RDI]: D + 0x2000, [RCX]: 5000 } },
  { n: 'REP STOSB with 0x67 (EDI, ECX)', code: [0x67, 0xf3, 0xaa], regs: { [RDI]: [D + 0x30, 0x5555], [RCX]: [300, 1], [RAX]: [0x41, 0] } },
  { n: 'REP STOSB with RCX past 2^52: runs off the end', code: [0xf3, 0xaa], regs: { [RDI]: D + 0x5000, [RCX]: [5, 0x00100000], [RAX]: [0x42, 0] } },
  // RCX past 2^53, where a double is no longer exact: the interpreter's loop (RCX ends one apart otherwise).
  { n: 'REP STOSB with RCX = 3 * 2^52 + 7: runs off the end', code: [0xf3, 0xaa], regs: { [RDI]: D + 0x5000, [RCX]: [7, 0x00300000], [RAX]: [0x43, 0] } },
  // A memory that ends inside a page: the chunk's last byte faults where its first does not, so the
  // elements before the end are stored one at a time and the fault comes at the first one past it.
  { n: 'REP STOSD into a memory that ends inside the page', code: [0xf3, 0xab], size: SIZE - 0x100, regs: { [RDI]: BASE + SIZE - 0x1000 + 4, [RCX]: 2000, [RAX]: MIXP } },
  { n: 'REP MOVSQ reading a memory that ends inside the page', code: [0xf3, 0x48, 0xa5], size: SIZE - 0x100, regs: { [RSI]: BASE + SIZE - 0x1000 + 8, [RDI]: D, [RCX]: 2000 } },
  { n: 'REP STOSB with RCX=0', code: [0xf3, 0xaa, 0xff, 0xc0], regs: { [RDI]: D, [RCX]: 0 } },
  // A copy over the instructions after it: the block that holds them is dropped, the new ones run (RAX 16).
  { n: 'REP MOVSB over its own block', code: [0xf3, 0xa4, ...nops(16), ...new Array(8).fill([0xff, 0xc0]).flat()], regs: { [RSI]: BASE + 18, [RDI]: BASE + 2, [RCX]: 16, [RAX]: 0 }, want: [0, 16] },
  // REP STOS over decoded code (the next page's block, run before): it is dropped, the stored bytes run.
  // (CALL sub; REP STOSB stores RET over sub's INC EDX; CALL sub again: EDX 1, not 2.)
  { n: 'REP STOSB over a block run before', code: [0xe8, 0xfb, 0x0f, 0, 0, 0xf3, 0xaa, 0xe8, 0xf4, 0x0f, 0, 0, 0xe9, 0xf2, 0x0f, 0, 0, ...nops(0xfef), 0xff, 0xc2, 0xc3], regs: { [RDI]: BASE + 0x1000, [RCX]: 1, [RAX]: 0xc3, 4: BASE + 0x7000 }, want: [2, 1] },
  // Not a string op: an instruction the recompiler leaves to the interpreter (MOVQ m64,xmm) stores
  // over the rest of its own block, which must end there (four INC EAX run, not the NOPs: RAX 4).
  { n: 'an interpreted store over its own block', code: [0x66, 0x0f, 0xd6, 0x05, 0, 0, 0, 0, ...nops(8)], regs: { [RAX]: 0 }, x0: [0xc0ffc0ff | 0, 0xc0ffc0ff | 0], want: [0, 4] },
  // Flag liveness: an op that leaves some or all flags as they were must not make the flags of the op
  // before it dead. CMP ESI,EDI sets ZF (ESI = EDI), then the op, then SETZ CL reads ZF (CL ends 1).
  { n: 'flags: CMP, SHLD EDX,ESI,CL with CL = 0 (flags unchanged), SETZ', code: [0x39, 0xfe, 0x0f, 0xa5, 0xf2, 0x0f, 0x94, 0xc1], regs: { [RSI]: 1, [RDI]: 1, 2: 0x1234 }, want: [RCX, 1] },
  { n: 'flags: CMP, BT EDX,3 (CF only), SETZ', code: [0x39, 0xfe, 0x0f, 0xba, 0xe2, 0x03, 0x0f, 0x94, 0xc1], regs: { [RSI]: 1, [RDI]: 1, 2: 8 }, want: [RCX, 1] },
  { n: 'flags: CMP, DIV EBX (flags unchanged), SETZ', code: [0x39, 0xfe, 0xf7, 0xf3, 0x0f, 0x94, 0xc1], regs: { [RSI]: 1, [RDI]: 1, [RAX]: 10, 3: 3 }, want: [RCX, 1] },
  // SSE in the recompiler (XMM stays in cpu.x32): a 16-byte store over the rest of its own block
  // writes all four dwords, then the block ends (eight INC EAX run: RAX 8); one that faults at the end
  // of memory leaves the dwords before the fault written; the flags pass through an SSE op.
  { n: 'MOVDQU [RIP] over its own block', code: [0xf3, 0x0f, 0x7f, 0x05, 0, 0, 0, 0, ...nops(16)], regs: { [RAX]: 0 }, x0: [0xc0ffc0ff | 0, 0xc0ffc0ff | 0, 0xc0ffc0ff | 0, 0xc0ffc0ff | 0], want: [0, 8] },
  { n: 'MOVDQU store across the end of memory', code: [0xf3, 0x0f, 0x7f, 0x06], regs: { [RSI]: BASE + SIZE - 8 }, x0: [0x11111111, 0x22222222, 0x33333333, 0x44444444] },
  { n: 'MOVQ [RSI],XMM0 then MOVDQA XMM1,[RSI] misaligned: #GP, the store kept', code: [0x66, 0x0f, 0xd6, 0x06, 0x66, 0x0f, 0x6f, 0x0e], regs: { [RSI]: D + 8 }, x0: [5, 6, 7, 8] },
  { n: 'flags: CMP, PXOR XMM1,XMM1, SETZ', code: [0x39, 0xfe, 0x66, 0x0f, 0xef, 0xc9, 0x0f, 0x94, 0xc1], regs: { [RSI]: 1, [RDI]: 1 }, want: [RCX, 1] },
  { n: 'PSHUFD XMM0,XMM0,0x1B (source and destination one register)', code: [0x66, 0x0f, 0x70, 0xc0, 0x1b], regs: {}, x0: [1, 2, 3, 4] },
  { n: 'PSRLQ XMM0,64 and PSLLQ XMM0,64 (counts past 63 clear)', code: [0x66, 0x0f, 0x73, 0xd0, 0x40, 0x66, 0x0f, 0x73, 0xf1, 0x40], regs: {}, x0: [1, 2, 3, 4] },
  // Constant rotates and the 64-bit product, written out inline: every count about a half, the flags read, then dead (XOR ECX,ECX after).
  ...[0xc0, 0xc8].flatMap((rm) => [1, 8, 31, 32, 33, 47, 63].flatMap((c) => [0x48, 0x90].flatMap((rex) => (rex === 0x90 && (c & 31) === 0 ? [] : [[], [0x31, 0xc9]].map((dead) => (
    { n: `${rm === 0xc0 ? 'ROL' : 'ROR'} ${rex === 0x48 ? 'RAX' : 'EAX'},${c}${dead.length ? ', flags dead' : ''}`, code: [rex, 0xc1, rm, c, ...dead], regs: { [RAX]: [0x89abcdef | 0, 0x71234567], [RCX]: 5 } })))))),
  ...[[-1, -1], [1, 0], [-1, 0], [0, -1], [0x85ebca87 | 0, 0x9e3779b1 | 0], [0x10000, 0x10000], [-2147483648, -2147483648]].flatMap((x) => [[], [0x31, 0xc9]].flatMap((dead) => [
    { n: `IMUL RAX,RDX by ${x}${dead.length ? ', flags dead' : ''}`, code: [0x48, 0x0f, 0xaf, 0xc2, ...dead], regs: { [RAX]: [-1, 0x7fffffff], 2: x, [RCX]: 5 } },
    { n: `MUL RDX by ${x}${dead.length ? ', flags dead' : ''}`, code: [0x48, 0xf7, 0xe2, ...dead], regs: { [RAX]: [-1, 0x7fffffff], 2: x, [RCX]: 5 } },
    { n: `MUL EDX by ${x}${dead.length ? ', flags dead' : ''}`, code: [0xf7, 0xe2, ...dead], regs: { [RAX]: [0x9e3779b1 | 0, 7], 2: x, [RCX]: 5 } }])),
  // The high half where the double product falls just below its multiple of 2^32.
  { n: 'MUL ECX, a double product just below 2^53', code: [0xf7, 0xe1], regs: { [RAX]: [-3, 0], [RCX]: 0x200001 }, wants: [[2, 0x200000, 0]] },
  { n: 'IMUL RAX,RCX, the same, flags dead', code: [0x48, 0x0f, 0xaf, 0xc1, 0x31, 0xd2], regs: { [RAX]: [-3, 0], [RCX]: 0x200001 }, wants: [[RAX, -0x600003, 0x200000]] },
];

// ---- flag fusion (rec.js planFusion, fusedCond) ----
// A setter on RSI (a) and RDI (b), then the SETcc readers its kind can fuse, each into its own
// register's low byte (register n for condition n, RSI and RDI among them: the readers must use the
// operands as they were), then: nothing (its flags live at the end, so they are computed as well),
// XOR R11D,R11D (dead: not computed), or the SETcc of the conditions it cannot fuse (PF always; OF
// after ADD, INC, DEC...), which read RFLAGS: computed for them. Every kind and
// size, on pairs of values around the carries, the signs and the zero; and the immediate and reg-first
// forms. The interpreter's flags and registers are the reference.
const V64 = [[0, 0], [1, 0], [-1, -1], [0x7fffffff, 0], [0x80000000 | 0, 0], [-1, 0x7fffffff], [0, 0x80000000 | 0], [0, 1], [0x80, 0], [0x7fff, 0x8000]];
const FUSE_OPS = [                                           // [name, opcode 8-bit, opcode 16/32/64, fusable conditions]
  ['CMP', 0x38, 0x39, 'sub'], ['SUB', 0x28, 0x29, 'sub'], ['ADD', 0x00, 0x01, 'add'], ['AND', 0x20, 0x21, 'logic'],
  ['OR', 0x08, 0x09, 'logic'], ['XOR', 0x30, 0x31, 'logic'], ['TEST', 0x84, 0x85, 'logic'], ['INC', 0xfe, 0xff, 'inc'], ['DEC', 0xfe, 0xff, 'dec'],
];
const fusableCc = (kind, sz) => Array.from({ length: 16 }, (_, cc) => cc).filter((cc) => {
  const c = cc >> 1;
  if (c === 5) return false;
  if (kind === 'sub') return sz >= 32 || c !== 0;
  if (kind === 'logic') return true;
  if (kind === 'add') return c === 1 || c === 2 || c === 4;
  return c === 2 || c === 4;
});
/** SETcc into the low byte of register r (REX for SPL..DIL and R8B..R15B). */
const setcc = (cc, r) => [...(r >= 4 ? [0x40 | (r >> 3)] : []), 0x0f, 0x90 | cc, 0xc0 | (r & 7)];
const pfx = (sz, w = 0) => [...(sz === 16 ? [0x66] : []), ...(sz === 64 || sz === 8 ? [0x40 | (sz === 64 ? 8 : 0) | w] : [])];
for (const [name, op8, op, kind] of FUSE_OPS) {
  for (const sz of [8, 16, 32, 64]) {
    const ccs = fusableCc(kind, sz);
    const setter = kind === 'inc' || kind === 'dec' ? [...pfx(sz), sz === 8 ? op8 : op, kind === 'inc' ? 0xc6 : 0xce]
      : [...pfx(sz), sz === 8 ? op8 : op, 0xfe];          // op rsi(rm), rdi(reg)
    const readers = ccs.flatMap((cc) => setcc(cc, cc));
    const rest = Array.from({ length: 16 }, (_, cc) => cc).filter((cc) => !ccs.includes(cc));
    const ends = [['live', []], ['dead', [0x45, 0x31, 0xdb]], ['then the unfused ones, from RFLAGS', rest.flatMap((cc) => setcc(cc, cc))]];
    const pairs = kind === 'inc' || kind === 'dec' ? V64.map((a) => [a, [0, 0]]) : V64.flatMap((a) => V64.map((b) => [a, b]));
    for (const [tag, end] of ends) for (const [a, b] of pairs) {
      REC_CASES.push({ n: `fuse: ${name}${sz} then SETcc (${tag}), a=${a}, b=${b}`, code: [...setter, ...readers, ...end], size: 0x1000, regs: { 6: a, 7: b } });
    }
  }
}
// The immediate and register-first forms, and a Jcc reader: CMP RSI,imm8 (sign-extended to 64); CMP EDI,ESI (3B:
// the register is a); TEST ESI,imm32; then JL over INC EAX, which runs only when not taken.
for (const [a, b] of V64.flatMap((x) => V64.map((y) => [x, y]))) {
  REC_CASES.push({ n: `fuse: CMP RSI,-1 / SETL, SETB, SETA, a=${a}`, code: [0x48, 0x83, 0xfe, 0xff, ...setcc(12, 1), ...setcc(2, 2), ...setcc(7, 3)], size: 0x1000, regs: { 6: a, 7: b } });
  REC_CASES.push({ n: `fuse: CMP EDI,ESI (reg first) / SETL, SETBE, a=${a}, b=${b}`, code: [0x3b, 0xfe, ...setcc(12, 1), ...setcc(6, 2), 0x45, 0x31, 0xdb], size: 0x1000, regs: { 6: a, 7: b } });
  REC_CASES.push({ n: `fuse: CMP RSI,RDI / JL over INC EAX, a=${a}, b=${b}`, code: [0x48, 0x39, 0xfe, 0x7c, 0x02, 0xff, 0xc0], size: 0x1000, regs: { 6: a, 7: b } });
}
// Immediates below 32 bits come sign-extended in the op record: CMP SIL,0x9F and CMP SI,0xFF80 against every value.
for (const [a] of V64) {
  REC_CASES.push({ n: `fuse: CMP SIL,0x9F / SETB, SETBE, SETL, SETLE, SETZ, SETS, a=${a}`, code: [0x40, 0x80, 0xfe, 0x9f, ...[2, 6, 12, 14, 4, 8].flatMap((cc, i) => setcc(cc, [0, 1, 2, 3, 8, 9][i]))], size: 0x1000, regs: { 6: a } });
  REC_CASES.push({ n: `fuse: CMP SI,0xFF80 / SETB, SETBE, SETL, SETLE, SETZ, SETS, a=${a}`, code: [0x66, 0x83, 0xfe, 0x80, ...[2, 6, 12, 14, 4, 8].flatMap((cc, i) => setcc(cc, [0, 1, 2, 3, 8, 9][i]))], size: 0x1000, regs: { 6: a } });
  REC_CASES.push({ n: `fuse: TEST SIL,0x80 / SETS, SETZ, SETLE, a=${a}`, code: [0x40, 0xf6, 0xc6, 0x80, ...setcc(8, 0), ...setcc(4, 1), ...setcc(14, 2)], size: 0x1000, regs: { 6: a } });
}
REC_CASES.push({ n: 'fuse: TEST ESI,0x80000000 / SETS, SETZ, SETLE, with a MOV between', code: [0xf7, 0xc6, 0, 0, 0, 0x80, ...setcc(8, 1), 0x89, 0xf2, ...setcc(4, 3), ...setcc(14, 8)], size: 0x1000, regs: { 6: [0x80000000 | 0, 0] } });
// CMOVcc readers (register forms), a MOV between that changes an operand's register.
REC_CASES.push({ n: 'fuse: CMP RSI,RDI / MOV RSI,RAX / CMOVB RCX,RDX / CMOVGE R8,RDX', code: [0x48, 0x39, 0xfe, 0x48, 0x89, 0xc6, 0x48, 0x0f, 0x42, 0xca, 0x4c, 0x0f, 0x4d, 0xc2], size: 0x1000, regs: { 6: [5, 0], 7: [0, 1], 0: [9, 9], 2: [0x1234, 0x5678] } });
// A fault inside the window (between a fused setter and its reader) or at a reader that stores: the
// setter's flags must be in RFLAGS at the fault, though nothing after the reader reads them.
REC_CASES.push({ n: 'fuse: CMP, MOV EAX,[RBX] faulting, SETZ, flags dead after', code: [0x39, 0xfe, 0x8b, 0x03, ...setcc(4, 1), 0x45, 0x31, 0xdb], size: 0x1000, regs: { 6: 1, 7: 1, 3: BASE + 0x2000 } });
REC_CASES.push({ n: 'fuse: CMP, SETZ [RBX] faulting, flags dead after', code: [0x39, 0xfe, 0x0f, 0x94, 0x03, 0x45, 0x31, 0xdb], size: 0x1000, regs: { 6: 1, 7: 1, 3: BASE + 0x2000 } });

// ---- flags across blocks (rec.js liveIn): a block computes only the flags its known successors
// may read before writing them. A successor that reads them, on either side of a Jcc, after a CALL;
// one that writes them (the setter's flags are dead, and a loop's Jcc fused); and a successor that
// changes after the block was compiled, on another page: the block must be compiled again.
{
  const le = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
  for (const [a, b] of [[1, 1], [1, 2], [2, 1]]) {
    REC_CASES.push({ n: `live: CMP, JNE over SETZ (the fall-through reads ZF), ${a} ${b}`, code: [0x39, 0xfe, 0x75, 0x03, ...setcc(4, 1)], regs: { 6: a, 7: b } });
    REC_CASES.push({ n: `live: CMP, JE to SETB (the target reads CF), ${a} ${b}`, code: [0x39, 0xfe, 0x74, 0x02, 0xeb, 0x03, ...setcc(2, 1)], regs: { 6: a, 7: b } });
    REC_CASES.push({ n: `live: CMP, CALL to SETL; RET, ${a} ${b}`, code: [0x39, 0xfe, 0xe8, 5, 0, 0, 0, 0xe9, 4, 0, 0, 0, ...setcc(12, 1), 0xc3], regs: { 6: a, 7: b, 4: BASE + 0x7000 } });
  }
  REC_CASES.push({ n: 'live: a loop whose ADD writes the flags its DEC/JNZ leaves (fused, none computed), then XOR', code: [0xb9, 5, 0, 0, 0, 0x83, 0xc0, 0x02, 0xff, 0xc9, 0x75, 0xf9, 0x31, 0xd2], regs: {}, want: [0, 10] });
  const code = new Array(0x101a).fill(0x90);
  // MOV EBX,2; JMP A; A: CMP ESI,EDI; JMP B (A starts its own block, so the second turn enters the same one)
  [0xbb, 2, 0, 0, 0, 0xeb, 0x00, 0x39, 0xfe, 0xe9, ...le(0x1000 - 0xe)].forEach((x, i) => { code[i] = x; });
  [0x83, 0xe0, 0x00, 0xff, 0xcb, 0x74, 0x13, 0xba, ...le(BASE + 0x1000), 0x66, 0xc7, 0x02, 0x0f, 0x94, 0xc6, 0x42, 0x02, 0xc1, 0xe9, ...le(0x7 - 0x101a)]
    .forEach((x, i) => { code[0x1000 + i] = x; });
  REC_CASES.push({ n: 'live: the successor on the next page rewritten to read the flags (AND -> SETZ): the block is compiled again', code, regs: { 6: 1, 7: 1 }, want: [1, 1] });
}
// The flags a RET's block sets are read after the return (a successor not known: all live); a block cut
// at 64 ops falls through into a reader; a successor whose first op the interpreter runs (LAHF) reads them.
for (const [a, b] of [[1, 1], [1, 2]]) {
  REC_CASES.push({ n: `live: CALL f; SETZ after the RET; f: CMP; RET, ${a} ${b}`, code: [0xe8, 5, 0, 0, 0, ...setcc(4, 1), 0xeb, 3, 0x39, 0xfe, 0xc3], regs: { 6: a, 7: b, 4: BASE + 0x7000 } });
  REC_CASES.push({ n: `live: 63 NOPs, CMP (the 64th op ends the block), SETZ, ${a} ${b}`, code: [...nops(63), 0x39, 0xfe, ...setcc(4, 1)], regs: { 6: a, 7: b } });
  REC_CASES.push({ n: `live: CMP, JMP to LAHF (interpreted), ${a} ${b}`, code: [0x39, 0xfe, 0xeb, 0x00, 0x9f, 0x45, 0x31, 0xdb], regs: { 6: a, 7: b } });
}
// A successor that writes some flags and then leaves (INC keeps CF): the ones it does not write are
// live past it (SETB two blocks on reads the CMP's CF).
for (const [a, b] of [[1, 2], [2, 1]]) {
  REC_CASES.push({ n: `live: CMP, JMP; INC EAX, JMP; SETB, ${a} ${b}`, code: [0x39, 0xfe, 0xeb, 0x00, 0xff, 0xc0, 0xeb, 0x00, ...setcc(2, 1)], regs: { 6: a, 7: b } });
}
// A store into the block that runs it: the op's other results (RSP, XCHG's register) are written before the block is left.
{
  const N8 = [0x90909090 | 0, 0x90909090 | 0], CLC = [0xf8f8f8f8 | 0, 0xf8f8f8f8 | 0];
  for (const [n, op] of [['PUSH RAX', [0x50]], ['PUSHFQ', [0x9c]], ['CALL', [0xe8, 0, 0, 0, 0]], ['CALL RBX', [0xff, 0xd3]]])
    REC_CASES.push({ n: `${n} onto the block that runs it`, code: [...nops(16), ...op, ...nops(8)], regs: { [RAX]: N8, 3: BASE + 18, 4: BASE + 8 }, want: [4, BASE] });
  REC_CASES.push({ n: 'XCHG with a qword of the block that runs it', code: [0x48, 0x87, 0x06, ...nops(40)], regs: { [RAX]: CLC, [RSI]: BASE + 0x10 }, want: [RAX, 0x90909090 | 0] });
}
// A high half known to be 0 (after a 32-bit write) is read as 0: not where the op may leave the register alone.
{
  const movR8 = [0x49, 0x89, 0xd0];                           // mov r8,rdx
  for (const [n, op] of [['CMOVZ RDX,RCX', [0x48, 0x0f, 0x44, 0xd1]], ['BSF RDX,R9', [0x49, 0x0f, 0xbc, 0xd1]], ['BSR RDX,R9', [0x49, 0x0f, 0xbd, 0xd1]]])
    REC_CASES.push({ n: `high halves: ${n} that writes nothing`, code: [0xb9, 1, 0, 0, 0, 0x85, 0xc0, ...op, ...movR8], regs: { [RAX]: 1, 2: [5, 7], 9: 0 }, wants: [[8, 5, 7]] });
  REC_CASES.push({ n: 'high halves: MOV EDX,EDX then ADD RDX,RDX carries into the high half', code: [0x89, 0xd2, 0x48, 0x01, 0xd2, ...movR8], regs: { 2: [0x80000001 | 0, 7] }, wants: [[8, 2, 1]] });
  // CMP and TEST of two zero-extended registers, every condition, then the flags dead and live.
  for (const [a, b] of [[1, 2], [2, 1], [3, 3], [0x80000000, 1], [1, 0x80000000], [0, 0], [0xffffffff, 0xfffffffe]])
    for (const op of [0x39, 0x85]) for (let cc = 0; cc < 16; cc++) for (const live of [0, 1])
      REC_CASES.push({ n: `high halves: ${op === 0x39 ? 'CMP' : 'TEST'} RAX,RBX of ${a}, ${b}, SET${cc}${live ? '' : ', flags dead'}`,
        code: [0x89, 0xc0, 0x89, 0xdb, 0x48, op, 0xd8, 0x0f, 0x90 | cc, 0xc1, ...(live ? [] : [0x4d, 0x85, 0xdb])], regs: { [RAX]: [a | 0, 9], 3: [b | 0, 8], [RCX]: 0 } });
  // SHL, SHR, SAR by a constant, read by SETcc, with their flags live and dead; the high half known and not.
  for (const v of [[1, 0], [0x80000000 | 0, 0x80000000 | 0], [0, 1], [-1, -1], [0x12345678, 0x9abcdef0 | 0]])
    for (const rm of [0xe0, 0xe8, 0xf8]) for (const [w, cs] of [[[], [1, 3, 31]], [[0x48], [1, 4, 31, 32, 33, 63]]]) for (const c of cs) for (const ext of [0, 1]) for (const cc of [2, 4, 5, 8, 12]) for (const live of [0, 1])
      REC_CASES.push({ n: `SH ${rm.toString(16)} ${w.length ? 'RAX' : 'EAX'},${c} of ${v}${ext ? ' (zero-extended)' : ''}, SET${cc}${live ? '' : ', flags dead'}`,
        code: [...(ext ? [0x89, 0xc0] : []), ...w, 0xc1, rm, c, 0x0f, 0x90 | cc, 0xc1, ...(live ? [] : [0x4d, 0x85, 0xdb])], regs: { [RAX]: v, [RCX]: 0 } });
}
// ---- float SSE (rec.js genSSE) ----
// Every op the generator makes, on registers and on 16 aligned bytes, the destination its own source too: lanes that
// are all numbers (the way taken inline) and lanes with one NaN, infinity, -0 or conversion limit among them. The
// grid of x64-gen-sse.mjs, checked against the oracles, has a NaN in nearly every case.
{
  const f32 = (...v) => [...new Int32Array(new Float32Array(v).buffer)], f64 = (...v) => [...new Int32Array(new Float64Array(v).buffer)];
  const SNAN32 = 0x7fa12345, SNAN64 = [0x89abcdef | 0, 0x7ff12345];
  const S32 = [[1.5, -2.25, 3e10, 0.1], [2.5, 0.5, -7, 1e-30], [-0, 0, Infinity, -1], [0.5, 1.5, 2.5, 4e9], [0, -0, -Infinity, 2147483648]].map((v) => f32(...v));
  for (const i of [0, 1, 3]) { const v = f32(1, 2, 3, 4); v[i] = i ? SNAN32 : -1; S32.push(v); }
  const S64 = [[1.5, -2.25], [0.1, 3e300], [-0, 0], [0, -0], [Infinity, -1], [2147483647.5, -2147483648.5], [2.5, 3.5], [1e-310, 1e39]].map((v) => f64(...v));
  S64.push([...SNAN64, ...f64(2)], [...f64(2), ...SNAN64], [...f64(-1), -1, -1]);
  const INT = [[1, -2, 16777217, -2147483648], [0, 2147483647, 33554433, 7]];
  const OPS = [];                                            // [prefix bytes, opcode, the pool, immediates]
  for (const b of [0x51, 0x58, 0x59, 0x5c, 0x5d, 0x5e, 0x5f]) OPS.push([[], b, S32], [[0x66], b, S64], [[0xf3], b, S32], [[0xf2], b, S64]);
  for (const [p, pool] of [[[], S32], [[0x66], S64], [[0xf3], S32], [[0xf2], S64]]) OPS.push([p, 0xc2, pool, [0, 1, 2, 3, 4, 5, 6, 7]]);
  OPS.push([[], 0xc6, S32, [0x00, 0x1b, 0xe4, 0x93]], [[0x66], 0xc6, S64, [0, 1, 2, 3]]);
  for (const b of [0x14, 0x15]) OPS.push([[], b, S32], [[0x66], b, S64]);
  for (const b of [0x62, 0x6a, 0x6c, 0x6d]) OPS.push([[0x66], b, INT]);
  OPS.push([[], 0x5a, S32], [[0xf3], 0x5a, S32], [[0x66], 0x5a, S64], [[0xf2], 0x5a, S64], [[], 0x5b, INT], [[0xf3], 0xe6, INT]);
  OPS.push([[0x66], 0x5b, S32], [[0xf3], 0x5b, S32], [[0x66], 0xe6, S64], [[0xf2], 0xe6, S64]);
  const hex = (b) => b.toString(16).padStart(2, '0');
  for (const [p, b, pool, imms = [null]] of OPS) for (const imm of imms) for (let i = 0; i < pool.length; i++) for (const form of ['reg', 'mem', 'same']) for (const step of form === 'same' ? [0] : [1, 3]) {
    const tail = imm === null ? [] : [imm];
    // movdqu [rsi],xmm1 ; op xmm0,xmm1 | xmm0,[rsi] | xmm0,xmm0 ; movmskps ecx,xmm0 ; movmskpd edx,xmm0 ; movdqu [rsi+10h],xmm0
    REC_CASES.push({ n: `float: ${p.map(hex).join('')} 0f ${hex(b)}${imm === null ? '' : ' ' + hex(imm)} ${form}, lanes ${i}, ${(i + step) % pool.length}`,
      code: [0xf3, 0x0f, 0x7f, 0x0e, ...p, 0x0f, b, form === 'reg' ? 0xc1 : form === 'mem' ? 0x06 : 0xc0, ...tail, 0x0f, 0x50, 0xc8, 0x66, 0x0f, 0x50, 0xd0, 0xf3, 0x0f, 0x7f, 0x46, 0x10],
      regs: { [RSI]: D }, x0: pool[i], x1: pool[(i + step) % pool.length] });
  }
}
