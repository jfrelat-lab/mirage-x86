// x64-rec-cases.mjs — oracle-free hand cases for cpu64's recompiler (src/cpu64/rec.js), run by
// tools/test-x64-uc.mjs on both engines over one FlatMemory: the recompiler must end in the
// interpreter's registers, flags, fault and memory, byte for byte (the interpreter is the one checked
// against the oracles). Each case: `code` at BASE, `regs` (number or [lo, hi] by register number),
// optional `size` (the memory's, BASE onward; default SIZE), `x0` (XMM0's dwords, low first, as int32),
// `want` ([register, value] the interpreter must end with, so a case cannot pass vacuously).
// The memory is patterned (i * 7 + (i >> 8)) & 0xff; FS base is D; flags start 0x202.

export const REC_LAYOUT = { BASE: 0x10000, SIZE: 0x8000 };
const { BASE, SIZE } = REC_LAYOUT, D = BASE + 0x1000;
const RAX = 0, RCX = 1, RSI = 6, RDI = 7, MIXP = [0x89abcdef, 0x01234567];
const nops = (n) => new Array(n).fill(0x90);
export const REC_CASES = [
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
];
