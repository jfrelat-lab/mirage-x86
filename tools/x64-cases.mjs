// x64-cases.mjs — hand-written x86-64 instruction cases, checked against Unicorn (UC_MODE_64) and
// Rosetta 2 by tools/test-x64-uc.mjs. Each is a regression lock for a rule of long mode that is easy
// to get wrong: 32-bit writes zero-extend and 16/8-bit ones do not, REX turns AH..BH into SPL..DIL,
// RIP-relative operands count from the instruction's end, [disp32] is sign-extended, the stack is
// 64 bits wide. The generated grid is tools/x64-gen.mjs.
//
// A case: { n, s (stage 1..11), code: [bytes], regs: { rax: number | '0x…' }, xmm: { 0: '32 hex' },
// mm: { 0: number | '0x…' }, init: [[scratch offset, 'hex bytes']], flags, undef, hw, hwBy, rosetta }.
// Registers not given are 0 (RSP is LAYOUT.RSP0). `undef` masks flags the architecture leaves
// undefined for that instruction, so Unicorn's choice is not held against us.
// CF=1 PF=4 AF=0x10 ZF=0x40 SF=0x80 DF=0x400 OF=0x800.
//
// `hw` overrides Unicorn where Unicorn 2.1.4 (QEMU 5.0's TCG) is known to differ from silicon, with
// the reason beside it, and `hwBy` says what backs the silicon values: 'rosetta' (Rosetta 2 agrees,
// and is checked) or 'sdm' (Rosetta is wrong as well, `rosetta` says how; the Intel SDM, and QEMU's
// later fixes, are the evidence). `rosetta` alone: Rosetta is wrong, Unicorn right. A note that no
// longer matches a disagreement fails the gate. ROSETTA_RULES (the end of this file) cover the
// generated cases.
// Unicorn, known so far: CMPXCHG with a 32-bit register destination (QEMU zero-extends RAX when equal and
// the destination when not; Intel writes neither — QEMU's own fix, 2023), and SHLD/SHRD imm8 with
// a RIP-relative operand (QEMU computes the address one byte short; the generator avoids the form).

import { K, STR } from '../src/cpu64/decode.js';

// Two regions: one just below 4 GB, one above it. The upper one is at 0x1_4000_0000, not just past
// the line (a disp32 must still reach the scratch area from the code), because Rosetta (the second
// oracle) keeps its runtime and dyld from 0x1_0000_0000 to about 0x1_0889_0000 in every x86-64
// process; rosetta-capture64.c hardcodes the same numbers.
export const LAYOUT = {
  LOW_BASE: 0xffff0000, LOW_SIZE: 0x10000,                    // 0xffff0000 .. 4 GB
  HIGH_BASE: 0x140000000, HIGH_SIZE: 0x20000,                 // 0x1_4000_0000 .. 0x1_4002_0000
  SCRATCH: 0xfffff000, SCRATCH_LEN: 512,                      // below 4 GB: reachable with 0x67
  CODE: 0x140001000,                                          // above 4 GB
  RSP0: 0x140010000, STACK_LO: 0x140010000 - 0x200, STACK_LEN: 0x400,
  FS_BASE: 0xfffff000, GS_BASE: 0xfffff100,
  FLAGMASK: 0xcd5, MAX_STEPS: 10000,
};
export const SCRATCH_PATTERN = (i) => (i * 7 + 3) & 0xff;
export const STACK_PATTERN = (i) => (i * 13 + 0x5a) & 0xff;

const { SCRATCH, CODE } = LAYOUT;
const S = (off) => SCRATCH + off;
const le32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const le64 = (v) => [...le32(v % 4294967296), ...le32(Math.floor(v / 4294967296))];
/** RIP-relative: `pre` bytes, disp32, `post` bytes; `at` = offset of this instruction in the case. */
const rip = (pre, post, target, at = 0) => {
  const next = CODE + at + pre.length + 4 + post.length;
  return [...pre, ...le32((target - next) | 0), ...post];
};
const ONES = '0xffffffffffffffff';
/** An XMM value from four dwords, most significant (lane 3) first, as its 32 hex digits. */
const X = (d3, d2, d1, d0) => [d3, d2, d1, d0].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
/** MOV RDI,RSI; XOR EAX,EAX; MOV ECX,20; REP STOSQ: 160 bytes at RSI zeroed (an FXSAVE image's x87 part). */
const CLEAR_X87 = [0x48, 0x89, 0xf7, 0x31, 0xc0, 0xb9, 20, 0, 0, 0, 0xf3, 0x48, 0xab];
/** A string's bytes in hex (for init, scratch bytes written before the case runs). */
const str = (t) => Buffer.from(t, 'latin1').toString('hex');
const MIX = '0x8123456789abcdef';

export const CASES = [
  // ======== stage 1: MOV / MOVZX / MOVSX / MOVSXD / LEA / XCHG / PUSH / POP ========
  { s: 1, n: 'MOV RAX,imm64', code: [0x48, 0xb8, ...le64(0x123456789a), ], regs: { rax: ONES } },
  { s: 1, n: 'MOV R15,imm64 high', code: [0x49, 0xbf, 0xef, 0xcd, 0xab, 0x89, 0x67, 0x45, 0x23, 0x81] },
  { s: 1, n: 'MOV EAX,imm32 zero-extends', code: [0xb8, 0x78, 0x56, 0x34, 0x12], regs: { rax: ONES } },
  { s: 1, n: 'MOV AX,imm16 keeps the rest', code: [0x66, 0xb8, 0x34, 0x12], regs: { rax: ONES } },
  { s: 1, n: 'MOV AL,imm8 keeps the rest', code: [0xb0, 0x12], regs: { rax: ONES } },
  { s: 1, n: 'MOV AH,imm8 (no REX)', code: [0xb4, 0x12], regs: { rax: ONES, rsp: ONES } },
  { s: 1, n: 'MOV SPL,imm8 (REX)', code: [0x40, 0xb4, 0x12], regs: { rax: ONES, rsp: MIX } },
  { s: 1, n: 'MOV SIL,DIL (REX)', code: [0x40, 0x88, 0xfe], regs: { rsi: MIX, rdi: 0x5a } },
  { s: 1, n: 'MOV DH,BH (no REX)', code: [0x88, 0xfe], regs: { rdx: MIX, rbx: 0xa5ff } },
  { s: 1, n: 'MOV R8B,R9B', code: [0x45, 0x88, 0xc8], regs: { r8: ONES, r9: 0x77 } },
  { s: 1, n: 'MOV R10W,R11W', code: [0x66, 0x45, 0x89, 0xda], regs: { r10: ONES, r11: 0x1234 } },
  { s: 1, n: 'MOV R12D,R13D zero-extends', code: [0x45, 0x89, 0xec], regs: { r12: ONES, r13: MIX } },
  { s: 1, n: 'MOV RAX,[RIP+d] (forward over 4 GB)', code: rip([0x48, 0x8b, 0x05], [], S(0x20)) },
  { s: 1, n: 'MOV [RIP+d],R9 store', code: rip([0x4c, 0x89, 0x0d], [], S(0x40)), regs: { r9: MIX } },
  { s: 1, n: 'MOV byte [RIP+d],imm8 (disp before imm)', code: rip([0xc6, 0x05], [0x99], S(0x41)) },
  { s: 1, n: 'MOV dword [RIP+d],imm32', code: rip([0xc7, 0x05], le32(0x80000001), S(0x44)) },
  { s: 1, n: 'MOV qword [RBX],imm32 sign-extended', code: [0x48, 0xc7, 0x03, ...le32(0x80000001)], regs: { rbx: S(0x48) } },
  { s: 1, n: 'MOV EAX,[disp32] with 0x67 (zero-extended)', code: [0x67, 0x8b, 0x04, 0x25, ...le32(S(0x10))] },
  { s: 1, n: 'MOV RAX,[RBX+RCX*8-8] over the 4 GB line', code: [0x48, 0x8b, 0x44, 0xcb, 0xf8], regs: { rbx: 0x100000000, rcx: (S(0x28) - 0x100000000 + 8) / 8 } },
  // The low halves of base and index carry past 4 GB while both high halves are 0 (the recompiler's
  // address fast path must not take it).
  { s: 1, n: 'MOV RAX,[RBX+RCX]: the low halves carry past 4 GB', code: [0x48, 0x8b, 0x04, 0x0b], regs: { rbx: '0x00000000fffffff0', rcx: '0x000000004000fe10' } },
  { s: 1, n: 'MOV [RBX+RCX],RAX: the low halves carry past 4 GB', code: [0x48, 0x89, 0x04, 0x0b], regs: { rax: '0x0123456789abcdef', rbx: '0x00000000fffffff0', rcx: '0x000000004000fe10' } },
  // A fault leaves RIP at the faulting instruction (not its block's first) and RSP as it was.
  { s: 1, n: 'NOP then MOV RAX,[RBX] unmapped: #PF at the second', code: [0x90, 0x48, 0x8b, 0x03], regs: { rbx: 0x10 } },
  { s: 1, n: 'PUSH RAX onto an unmapped stack: #PF, RSP kept', code: [0x50], regs: { rsp: '0x0000000000000010' } },
  { s: 1, n: 'ADC EAX,ECX then TEST: the carry in, flags dead', code: [0xf9, 0x11, 0xc8], regs: { rax: 5, rcx: 7 } },
  { s: 1, n: 'MOV RAX,[RBX+RCX*1] negative index', code: [0x48, 0x8b, 0x04, 0x0b], regs: { rbx: S(0x100) + 0x1000, rcx: '0xfffffffffffff000' } },
  { s: 1, n: 'MOV EAX,[EBX] 0x67 ignores the high half', code: [0x67, 0x8b, 0x03], regs: { rbx: '0x12345678' + (S(0x30)).toString(16) } },
  { s: 1, n: 'MOV RAX,[R12] (SIB needed)', code: [0x49, 0x8b, 0x04, 0x24], regs: { r12: S(0x18) } },
  { s: 1, n: 'MOV RAX,[R13+0] (mod 1 needed)', code: [0x49, 0x8b, 0x45, 0x00], regs: { r13: S(0x18) } },
  { s: 1, n: 'MOV RAX,[RBX+R12*2] (REX.X index 12)', code: [0x4a, 0x8b, 0x04, 0x63], regs: { rbx: S(0x10), r12: 0x8 } },
  { s: 1, n: 'MOV RAX,[RBX+RSP?] index 4 = none', code: [0x48, 0x8b, 0x04, 0x23], regs: { rbx: S(0x10) } },
  { s: 1, n: 'MOV RAX,[R13*4+disp32] no base', code: [0x4a, 0x8b, 0x04, 0xad, ...le32(S(0x8) - 0x100000000)], regs: { r13: 0x40000000 } },
  { s: 1, n: 'MOV AL,[moffs64]', code: [0xa0, ...le64(S(0x13))], regs: { rax: ONES } },
  { s: 1, n: 'MOV RAX,[moffs64]', code: [0x48, 0xa1, ...le64(S(0x20))] },
  { s: 1, n: 'MOV [moffs64],EAX', code: [0xa3, ...le64(S(0x50))], regs: { rax: MIX } },
  { s: 1, n: 'MOV EAX,[moffs32] (0x67)', code: [0x67, 0xa1, ...le32(S(0x24))] },
  { s: 1, n: 'MOV RAX,FS:[0x10]', code: [0x64, 0x48, 0x8b, 0x04, 0x25, 0x10, 0, 0, 0] },
  { s: 1, n: 'MOV GS:[RBX+8],ECX', code: [0x65, 0x89, 0x4b, 0x08], regs: { rbx: 0x20, rcx: MIX } },
  { s: 1, n: 'MOVZX RAX,byte [RBX]', code: [0x48, 0x0f, 0xb6, 0x03], regs: { rax: ONES, rbx: S(0x11) } },
  { s: 1, n: 'MOVZX EAX,BH', code: [0x0f, 0xb6, 0xc7], regs: { rax: ONES, rbx: 0xf000 } },
  { s: 1, n: 'MOVZX EAX,DIL (REX)', code: [0x40, 0x0f, 0xb6, 0xc7], regs: { rax: ONES, rdi: 0xf0 } },
  { s: 1, n: 'MOVZX R10D,R11W', code: [0x45, 0x0f, 0xb7, 0xd3], regs: { r10: ONES, r11: 0x8001 } },
  { s: 1, n: 'MOVSX RAX,BL', code: [0x48, 0x0f, 0xbe, 0xc3], regs: { rbx: 0x80 } },
  { s: 1, n: 'MOVSX EAX,BL zero-extends above', code: [0x0f, 0xbe, 0xc3], regs: { rax: ONES, rbx: 0x80 } },
  { s: 1, n: 'MOVSX AX,BL', code: [0x66, 0x0f, 0xbe, 0xc3], regs: { rax: ONES, rbx: 0x7f } },
  { s: 1, n: 'MOVSX RAX,word [RBX]', code: [0x48, 0x0f, 0xbf, 0x03], regs: { rbx: S(0x1e) } },
  { s: 1, n: 'MOVSXD RAX,ECX', code: [0x48, 0x63, 0xc1], regs: { rcx: '0x1234567880000000' } },
  { s: 1, n: 'MOVSXD RAX,[RBX]', code: [0x48, 0x63, 0x03], regs: { rbx: S(0x1c) } },
  { s: 1, n: 'MOVSXD EAX,ECX (no W: a move)', code: [0x63, 0xc1], regs: { rax: ONES, rcx: 0x80000000 } },
  { s: 1, n: 'LEA RAX,[RBX+RCX*8+0x10] carries into the high half', code: [0x48, 0x8d, 0x44, 0xcb, 0x10], regs: { rbx: 0xfffffff0, rcx: 4 } },
  { s: 1, n: 'LEA EAX,[...] truncates and zero-extends', code: [0x8d, 0x44, 0xcb, 0x10], regs: { rax: ONES, rbx: 0xfffffff0, rcx: 4 } },
  { s: 1, n: 'LEA AX,[...] keeps the rest', code: [0x66, 0x8d, 0x44, 0xcb, 0x10], regs: { rax: ONES, rbx: 0xfffffff0, rcx: 4 } },
  { s: 1, n: 'LEA RAX,[EBX+ECX] (0x67 wraps at 32)', code: [0x67, 0x48, 0x8d, 0x04, 0x0b], regs: { rbx: '0x77777777fffffff0', rcx: 0x20 } },
  { s: 1, n: 'LEA RAX,[RIP+0]', code: [0x48, 0x8d, 0x05, 0, 0, 0, 0] },
  { s: 1, n: 'LEA RAX,[RIP-0x100]', code: [0x48, 0x8d, 0x05, ...le32(-0x100)] },
  { s: 1, n: 'LEA RAX,[RBX-1] wraps below 0', code: [0x48, 0x8d, 0x43, 0xff], regs: { rbx: 0 } },
  { s: 1, n: 'LEA RAX,[RBX+RBX*8] 64-bit', code: [0x48, 0x8d, 0x04, 0xdb], regs: { rbx: '0x2000000000000001' } },
  { s: 1, n: 'LEA R8,[R9+R10*4+disp32]', code: [0x4f, 0x8d, 0x84, 0x91, ...le32(-0x7fffffff)], regs: { r9: MIX, r10: '0x7fffffffffffffff' } },
  { s: 1, n: 'XCHG RAX,R8 (49 90)', code: [0x49, 0x90], regs: { rax: 1, r8: MIX } },
  { s: 1, n: 'NOP (90) does not zero-extend', code: [0x90], regs: { rax: ONES } },
  { s: 1, n: 'XCHG EAX,EAX (87 C0) zero-extends', code: [0x87, 0xc0], regs: { rax: ONES } },
  { s: 1, n: 'XCHG EBX,ECX zero-extends both', code: [0x87, 0xd9], regs: { rbx: ONES, rcx: MIX } },
  { s: 1, n: 'XCHG [RBX],RAX', code: [0x48, 0x87, 0x03], regs: { rbx: S(0x30), rax: MIX } },
  { s: 1, n: 'XCHG SIL,AL (REX)', code: [0x40, 0x86, 0xc6], regs: { rax: 0x1122, rsi: 0x3344 } },
  { s: 1, n: 'PUSH RAX / POP RBX', code: [0x50, 0x5b], regs: { rax: MIX } },
  { s: 1, n: 'PUSH R15 / POP R9', code: [0x41, 0x57, 0x41, 0x59], regs: { r15: MIX } },
  { s: 1, n: 'PUSH RAX leaves it on the stack', code: [0x50], regs: { rax: MIX } },
  { s: 1, n: 'PUSH AX (66) is 2 bytes', code: [0x66, 0x50], regs: { rax: MIX } },
  { s: 1, n: 'POP AX (66)', code: [0x66, 0x58], regs: { rax: ONES } },
  { s: 1, n: 'PUSH imm8 sign-extended to 64', code: [0x6a, 0xff] },
  { s: 1, n: 'PUSH imm32 sign-extended to 64', code: [0x68, ...le32(0x80000000)] },
  { s: 1, n: 'PUSH [RSP] then POP', code: [0xff, 0x34, 0x24, 0x58] },
  { s: 1, n: 'PUSH qword [RIP+d]', code: rip([0xff, 0x35], [], S(0x60)) },
  { s: 1, n: 'POP [RBX]', code: [0x8f, 0x03], regs: { rbx: S(0x70) } },
  { s: 1, n: 'POP [RSP] uses the incremented RSP', code: [0x8f, 0x04, 0x24] },
  { s: 1, n: 'PUSH RSP pushes the old value', code: [0x54] },
  { s: 1, n: 'POP RSP', code: [0x5c] },
  { s: 1, n: 'LEAVE', code: [0xc9], regs: { rbp: LAYOUT.RSP0 + 0x20, rsp: 0 } },
  { s: 1, n: 'REX.W wins over 0x66', code: [0x66, 0x48, 0x89, 0xd8], regs: { rax: ONES, rbx: MIX } },
  { s: 1, n: 'REX before 0x66 is ignored (16-bit move)', code: [0x48, 0x66, 0x89, 0xd8], regs: { rax: ONES, rbx: MIX } },
  { s: 1, n: 'REX before 0x66 ignored: no R8 either', code: [0x4c, 0x66, 0x89, 0xc0], regs: { rax: ONES, r8: MIX } },
  { s: 1, n: 'two REX: only the last counts', code: [0x41, 0x48, 0x89, 0xd8], regs: { rax: ONES, rbx: MIX, r8: 5 } },
  { s: 1, n: 'MOV RAX,[RBP] (mod 1, disp 0)', code: [0x48, 0x8b, 0x45, 0x00], regs: { rbp: S(0x38) } },
  { s: 1, n: 'NOP r/m (0F 1F)', code: [0x0f, 0x1f, 0x44, 0x00, 0x00], regs: { rax: ONES } },
  // the opcodes long mode removed raise #UD
  { s: 1, n: '#UD PUSH ES', code: [0x06], fault: true },
  { s: 1, n: '#UD POP DS', code: [0x1f], fault: true },
  { s: 1, n: '#UD DAA', code: [0x27], fault: true },
  { s: 1, n: '#UD AAA', code: [0x37], fault: true },
  { s: 1, n: '#UD PUSHA', code: [0x60], fault: true },
  { s: 1, n: '#UD POPA', code: [0x61], fault: true },
  { s: 1, n: '#UD 82 /0', code: [0x82, 0xc0, 0x01], fault: true },
  { s: 1, n: '#UD AAM', code: [0xd4, 0x0a], fault: true },
  { s: 1, n: '#UD INTO', code: [0xce], fault: true },
  { s: 1, n: '#UD far CALL ptr16:32', code: [0x9a, 0, 0, 0, 0, 0, 0], fault: true },
  { s: 1, n: '#UD UD2', code: [0x0f, 0x0b], fault: true },
  { s: 1, n: '#UD LEA with a register operand', code: [0x48, 0x8d, 0xc0], fault: true },
  { s: 1, n: 'PUSHFQ', code: [0x9c], flags: 0x8d5 },
  { s: 1, n: 'PUSHFQ / POPFQ round trip', code: [0x6a, 0x00, 0x9d], flags: 0x8d5 },

  // ======== stage 2: ADD ADC SUB SBB AND OR XOR CMP TEST INC DEC NEG NOT ========
  { s: 2, n: 'ADD RAX,RBX carries into the high half', code: [0x48, 0x01, 0xd8], regs: { rax: 0xffffffff, rbx: 1 } },
  { s: 2, n: 'ADD RAX,RBX carry out of 64', code: [0x48, 0x01, 0xd8], regs: { rax: ONES, rbx: 1 } },
  { s: 2, n: 'ADD RAX,RBX signed overflow', code: [0x48, 0x01, 0xd8], regs: { rax: '0x7fffffffffffffff', rbx: 1 } },
  { s: 2, n: 'ADD EAX,EBX zero-extends', code: [0x01, 0xd8], regs: { rax: ONES, rbx: 1 } },
  { s: 2, n: 'ADD AX,BX keeps the rest', code: [0x66, 0x01, 0xd8], regs: { rax: ONES, rbx: 1 } },
  { s: 2, n: 'ADC RAX,RBX with CF', code: [0x48, 0x11, 0xd8], regs: { rax: '0xfffffffffffffffe', rbx: 1 }, flags: 1 },
  { s: 2, n: 'ADC RAX,0 with CF across halves', code: [0x48, 0x83, 0xd0, 0x00], regs: { rax: 0xffffffff }, flags: 1 },
  { s: 2, n: 'SUB RAX,RBX borrow from the high half', code: [0x48, 0x29, 0xd8], regs: { rax: 0x100000000, rbx: 1 } },
  { s: 2, n: 'SUB RAX,RBX borrow out', code: [0x48, 0x29, 0xd8], regs: { rax: 0, rbx: 1 } },
  { s: 2, n: 'SUB RAX,RBX signed overflow', code: [0x48, 0x29, 0xd8], regs: { rax: '0x8000000000000000', rbx: 1 } },
  { s: 2, n: 'SBB RAX,RBX with CF', code: [0x48, 0x19, 0xd8], regs: { rax: 0, rbx: 0xffffffff }, flags: 1 },
  { s: 2, n: 'SBB EAX,EAX with CF zero-extends', code: [0x19, 0xc0], regs: { rax: MIX }, flags: 1 },
  { s: 2, n: 'CMP EAX,EBX does not write (no zero-extension)', code: [0x39, 0xd8], regs: { rax: ONES, rbx: 1 } },
  { s: 2, n: 'CMP RAX,imm8 sign-extended', code: [0x48, 0x83, 0xf8, 0xff], regs: { rax: ONES } },
  { s: 2, n: 'AND RAX,imm32 sign-extended', code: [0x48, 0x25, ...le32(0x80000000)], regs: { rax: ONES }, undef: 0x10 },
  { s: 2, n: 'AND EAX,imm32 zero-extends', code: [0x25, ...le32(0x80000000)], regs: { rax: ONES }, undef: 0x10 },
  { s: 2, n: 'OR RAX,imm8 -1', code: [0x48, 0x83, 0xc8, 0xff], regs: { rax: 0 }, undef: 0x10 },
  { s: 2, n: 'XOR EAX,EAX', code: [0x31, 0xc0], regs: { rax: ONES }, undef: 0x10 },
  { s: 2, n: 'XOR R8,[RBX]', code: [0x4c, 0x33, 0x03], regs: { r8: MIX, rbx: S(0x40) }, undef: 0x10 },
  { s: 2, n: 'TEST RAX,RBX high half only', code: [0x48, 0x85, 0xd8], regs: { rax: '0x8000000100000000', rbx: '0x8000000000000000' }, undef: 0x10 },
  { s: 2, n: 'TEST EAX,EAX does not zero-extend', code: [0x85, 0xc0], regs: { rax: '0x1234567800000000' }, undef: 0x10 },
  { s: 2, n: 'TEST RAX,imm32 sign-extended', code: [0x48, 0xa9, ...le32(0x80000000)], regs: { rax: '0x8000000000000000' }, undef: 0x10 },
  { s: 2, n: 'ADD [RBX],R9 memory 64', code: [0x4c, 0x01, 0x0b], regs: { rbx: S(0x08), r9: MIX } },
  { s: 2, n: 'ADD qword [RIP+d],imm8', code: rip([0x48, 0x83, 0x05], [0x7f], S(0x10)) },
  { s: 2, n: 'ADD SIL,DIL (REX byte)', code: [0x40, 0x00, 0xfe], regs: { rsi: 0x80, rdi: 0x80 } },
  { s: 2, n: 'ADD AH,BH (no REX)', code: [0x00, 0xfc], regs: { rax: 0x8000, rbx: 0x8000 } },
  { s: 2, n: 'INC RAX wraps', code: [0x48, 0xff, 0xc0], regs: { rax: ONES }, flags: 1 },
  { s: 2, n: 'INC EAX zero-extends', code: [0xff, 0xc0], regs: { rax: '0xffffffff7fffffff' } },
  { s: 2, n: 'DEC RAX across halves', code: [0x48, 0xff, 0xc8], regs: { rax: 0x100000000 } },
  { s: 2, n: 'DEC R9B', code: [0x41, 0xfe, 0xc9], regs: { r9: 0x180 } },
  { s: 2, n: 'INC qword [RBX]', code: [0x48, 0xff, 0x03], regs: { rbx: S(0x38) } },
  { s: 2, n: 'NEG RAX', code: [0x48, 0xf7, 0xd8], regs: { rax: 1 } },
  { s: 2, n: 'NEG RAX of 0', code: [0x48, 0xf7, 0xd8], regs: { rax: 0 } },
  { s: 2, n: 'NEG RAX of INT64_MIN', code: [0x48, 0xf7, 0xd8], regs: { rax: '0x8000000000000000' } },
  { s: 2, n: 'NEG EAX zero-extends', code: [0xf7, 0xd8], regs: { rax: '0xffffffff00000001' } },
  { s: 2, n: 'NOT RAX', code: [0x48, 0xf7, 0xd0], regs: { rax: MIX } },
  { s: 2, n: 'NOT EAX zero-extends', code: [0xf7, 0xd0], regs: { rax: MIX } },
  { s: 2, n: 'NOT word [RBX]', code: [0x66, 0xf7, 0x13], regs: { rbx: S(0x22) } },

  // ======== stage 3: SHL SHR SAR ROL ROR RCL RCR SHLD SHRD ========
  // A shift writes the arithmetic flags only: DF (set by STD here) stays.
  { s: 3, n: 'STD then SHL EAX,1 keeps DF', code: [0xfd, 0xd1, 0xe0], regs: { rax: 0x40000001 }, undef: 0x10 },
  { s: 3, n: 'STD then SHLD EAX,ECX,4 keeps DF', code: [0xfd, 0x0f, 0xa4, 0xc8, 0x04], regs: { rax: 0x12345678, rcx: 0x9abcdef0 }, undef: 0x810 },   // OF: undefined past a count of 1
  { s: 3, n: 'SHL RAX,32', code: [0x48, 0xc1, 0xe0, 32], regs: { rax: '0x00000001ffffffff' }, undef: 0x810 },
  { s: 3, n: 'SHL RAX,33', code: [0x48, 0xc1, 0xe0, 33], regs: { rax: '0x00000001ffffffff' }, undef: 0x810 },
  { s: 3, n: 'SHL RAX,63', code: [0x48, 0xc1, 0xe0, 63], regs: { rax: 3 }, undef: 0x810 },
  { s: 3, n: 'SHL RAX,1 CF from bit 63', code: [0x48, 0xd1, 0xe0], regs: { rax: '0xc000000000000000' }, undef: 0x10 },
  { s: 3, n: 'SHL RAX,64 is a count of 0', code: [0x48, 0xc1, 0xe0, 64], regs: { rax: MIX }, flags: 0x8d5 },
  { s: 3, n: 'SHL EAX,33 is a count of 1', code: [0xc1, 0xe0, 33], regs: { rax: '0xffffffffc0000000' }, undef: 0x10 },
  { s: 3, n: 'SHL EAX,0 does not zero-extend', code: [0xc1, 0xe0, 0], regs: { rax: ONES } },
  { s: 3, n: 'SHR RAX,1', code: [0x48, 0xd1, 0xe8], regs: { rax: '0x8000000000000001' }, undef: 0x10 },
  { s: 3, n: 'SHR RAX,31', code: [0x48, 0xc1, 0xe8, 31], regs: { rax: MIX }, undef: 0x810 },
  { s: 3, n: 'SHR RAX,32', code: [0x48, 0xc1, 0xe8, 32], regs: { rax: MIX }, undef: 0x810 },
  { s: 3, n: 'SHR RAX,63', code: [0x48, 0xc1, 0xe8, 63], regs: { rax: MIX }, undef: 0x810 },
  { s: 3, n: 'SAR RAX,40 negative', code: [0x48, 0xc1, 0xf8, 40], regs: { rax: MIX }, undef: 0x810 },
  { s: 3, n: 'SAR RAX,CL=32', code: [0x48, 0xd3, 0xf8], regs: { rax: MIX, rcx: 32 }, undef: 0x810 },
  { s: 3, n: 'SAR RAX,CL=63', code: [0x48, 0xd3, 0xf8], regs: { rax: '0x4000000000000000', rcx: 63 }, undef: 0x810 },
  { s: 3, n: 'ROL RAX,1', code: [0x48, 0xd1, 0xc0], regs: { rax: MIX } },
  { s: 3, n: 'ROL RAX,36', code: [0x48, 0xc1, 0xc0, 36], regs: { rax: MIX }, undef: 0x800 },
  { s: 3, n: 'ROR RAX,1', code: [0x48, 0xd1, 0xc8], regs: { rax: MIX } },
  { s: 3, n: 'ROR RAX,CL=63', code: [0x48, 0xd3, 0xc8], regs: { rax: MIX, rcx: 63 }, undef: 0x800 },
  { s: 3, n: 'ROR R9D,8 zero-extends', code: [0x41, 0xc1, 0xc9, 8], regs: { r9: MIX }, undef: 0x800 },
  { s: 3, n: 'RCL RAX,1 with CF', code: [0x48, 0xd1, 0xd0], regs: { rax: MIX }, flags: 1 },
  { s: 3, n: 'RCL RAX,40 with CF', code: [0x48, 0xc1, 0xd0, 40], regs: { rax: MIX }, flags: 1, undef: 0x800 },
  { s: 3, n: 'RCR RAX,1 with CF', code: [0x48, 0xd1, 0xd8], regs: { rax: MIX }, flags: 1 },
  { s: 3, n: 'RCR RAX,63', code: [0x48, 0xc1, 0xd8, 63], regs: { rax: MIX }, undef: 0x800 },
  { s: 3, n: 'RCL AL,9 is a full turn', code: [0xc0, 0xd0, 9], regs: { rax: 0x81 }, flags: 1, undef: 0x800 },
  { s: 3, n: 'SHLD RAX,RBX,40', code: [0x48, 0x0f, 0xa4, 0xd8, 40], regs: { rax: MIX, rbx: '0x0123456789abcdef' }, undef: 0x810 },
  { s: 3, n: 'SHLD RAX,RBX,1', code: [0x48, 0x0f, 0xa4, 0xd8, 1], regs: { rax: '0x4000000000000000', rbx: ONES }, undef: 0x10 },
  { s: 3, n: 'SHRD RAX,RBX,CL=24', code: [0x48, 0x0f, 0xad, 0xd8], regs: { rax: MIX, rbx: '0x0123456789abcdef', rcx: 24 }, undef: 0x810 },
  { s: 3, n: 'SHRD RAX,RBX,CL=63', code: [0x48, 0x0f, 0xad, 0xd8], regs: { rax: MIX, rbx: '0x0123456789abcdef', rcx: 63 }, undef: 0x810 },
  { s: 3, n: 'SHRD [RBX],RCX,4', code: [0x48, 0x0f, 0xac, 0x0b, 4], regs: { rbx: S(0x10), rcx: MIX }, undef: 0x810 },
  { s: 3, n: 'SHLD EAX,EBX,0 keeps the high half', code: [0x0f, 0xa4, 0xd8, 0], regs: { rax: ONES } },

  // ======== stage 4: MUL IMUL DIV IDIV ========
  { s: 4, n: 'MUL RBX full 128', code: [0x48, 0xf7, 0xe3], regs: { rax: ONES, rbx: ONES }, undef: 0xd4 },
  { s: 4, n: 'MUL RBX small (no overflow)', code: [0x48, 0xf7, 0xe3], regs: { rax: 0x12345678, rbx: 0x10, rdx: MIX }, undef: 0xd4 },
  { s: 4, n: 'MUL RBX mixed', code: [0x48, 0xf7, 0xe3], regs: { rax: MIX, rbx: '0xfedcba9876543210' }, undef: 0xd4 },
  { s: 4, n: 'MUL EBX zero-extends EDX:EAX', code: [0xf7, 0xe3], regs: { rax: ONES, rbx: 0xffffffff, rdx: ONES }, undef: 0xd4 },
  { s: 4, n: 'MUL BL into AX', code: [0xf6, 0xe3], regs: { rax: '0xffffffffffff00ff', rbx: 0xff }, undef: 0xd4 },
  { s: 4, n: 'MUL BX into DX:AX', code: [0x66, 0xf7, 0xe3], regs: { rax: 0xffff, rbx: 0xffff, rdx: ONES }, undef: 0xd4 },
  { s: 4, n: 'IMUL RBX (one operand) negative', code: [0x48, 0xf7, 0xeb], regs: { rax: ONES, rbx: 2 }, undef: 0xd4 },
  { s: 4, n: 'IMUL RBX (one operand) both negative', code: [0x48, 0xf7, 0xeb], regs: { rax: MIX, rbx: '0x8000000000000000' }, undef: 0xd4 },
  { s: 4, n: 'IMUL RBX (one operand) overflow', code: [0x48, 0xf7, 0xeb], regs: { rax: '0x7fffffffffffffff', rbx: 2 }, undef: 0xd4 },
  { s: 4, n: 'IMUL EBX (one operand)', code: [0xf7, 0xeb], regs: { rax: 0x80000000, rbx: 0x80000000 }, undef: 0xd4 },
  { s: 4, n: 'IMUL RAX,RBX no overflow (negative)', code: [0x48, 0x0f, 0xaf, 0xc3], regs: { rax: ONES, rbx: 0x12345 }, undef: 0xd4 },
  { s: 4, n: 'IMUL RAX,RBX overflow', code: [0x48, 0x0f, 0xaf, 0xc3], regs: { rax: 0x100000000, rbx: 0x80000000 }, undef: 0xd4 },
  { s: 4, n: 'IMUL RAX,[RBX]', code: [0x48, 0x0f, 0xaf, 0x03], regs: { rax: MIX, rbx: S(0x30) }, undef: 0xd4 },
  { s: 4, n: 'IMUL EAX,EBX zero-extends', code: [0x0f, 0xaf, 0xc3], regs: { rax: ONES, rbx: 3 }, undef: 0xd4 },
  { s: 4, n: 'IMUL RAX,RBX,imm32 negative', code: [0x48, 0x69, 0xc3, ...le32(-1000)], regs: { rbx: MIX }, undef: 0xd4 },
  { s: 4, n: 'IMUL R9,R10,imm8', code: [0x4d, 0x6b, 0xca, 0x81], regs: { r10: 0x7fffffff }, undef: 0xd4 },
  { s: 4, n: 'IMUL AX,BX,imm16', code: [0x66, 0x69, 0xc3, 0x00, 0x80], regs: { rax: ONES, rbx: 2 }, undef: 0xd4 },
  { s: 4, n: 'DIV RBX with RDX', code: [0x48, 0xf7, 0xf3], regs: { rax: MIX, rdx: 0x1234, rbx: '0x100000001' }, undef: 0x8d5 },
  { s: 4, n: 'DIV RBX large divisor', code: [0x48, 0xf7, 0xf3], regs: { rax: MIX, rdx: '0x7edcba9876543210', rbx: '0xfedcba9876543211' }, undef: 0x8d5 },
  { s: 4, n: 'DIV RBX small', code: [0x48, 0xf7, 0xf3], regs: { rax: 1000003, rdx: 0, rbx: 7 }, undef: 0x8d5 },
  { s: 4, n: 'DIV RBX by 1 of max', code: [0x48, 0xf7, 0xf3], regs: { rax: ONES, rdx: 0, rbx: 1 }, undef: 0x8d5 },
  { s: 4, n: 'DIV RBX by zero faults', code: [0x48, 0xf7, 0xf3], regs: { rax: 1, rbx: 0 }, fault: true },
  { s: 4, n: 'DIV RBX quotient overflow faults', code: [0x48, 0xf7, 0xf3], regs: { rax: 0, rdx: 5, rbx: 5 }, fault: true },
  { s: 4, n: 'DIV EBX uses EDX:EAX, zero-extends', code: [0xf7, 0xf3], regs: { rax: '0xffffffff00000000', rdx: '0xffffffff00000003', rbx: 0x10 }, undef: 0x8d5 },
  { s: 4, n: 'DIV EBX large dividend', code: [0xf7, 0xf3], regs: { rax: 0xfffffff0, rdx: 0xfffffffe, rbx: 0xffffffff }, undef: 0x8d5 },
  { s: 4, n: 'DIV BL', code: [0xf6, 0xf3], regs: { rax: 0x7fff, rbx: 0x80 }, undef: 0x8d5 },
  { s: 4, n: 'DIV BX', code: [0x66, 0xf7, 0xf3], regs: { rax: 0x1234, rdx: 0x12, rbx: 0x100 }, undef: 0x8d5 },
  { s: 4, n: 'IDIV RBX negative dividend', code: [0x48, 0xf7, 0xfb], regs: { rax: '0xfffffffffffffff9', rdx: ONES, rbx: 2 }, undef: 0x8d5 },
  { s: 4, n: 'IDIV RBX negative divisor', code: [0x48, 0xf7, 0xfb], regs: { rax: 7, rdx: 0, rbx: '0xfffffffffffffffe' }, undef: 0x8d5 },
  { s: 4, n: 'IDIV RBX 128-bit negative', code: [0x48, 0xf7, 0xfb], regs: { rax: MIX, rdx: '0xfffffffffff00000', rbx: '0x0123456789abcdef' }, undef: 0x8d5 },
  { s: 4, n: 'IDIV RBX INT64_MIN/-1 faults', code: [0x48, 0xf7, 0xfb], regs: { rax: '0x8000000000000000', rdx: ONES, rbx: ONES }, fault: true },
  { s: 4, n: 'IDIV RBX INT64_MIN/1', code: [0x48, 0xf7, 0xfb], regs: { rax: '0x8000000000000000', rdx: ONES, rbx: 1 }, undef: 0x8d5 },
  { s: 4, n: 'IDIV EBX negative', code: [0xf7, 0xfb], regs: { rax: 0xfffffff9, rdx: 0xffffffff, rbx: 2 }, undef: 0x8d5 },
  { s: 4, n: 'IDIV EBX quotient -2^31', code: [0xf7, 0xfb], regs: { rax: 0, rdx: 0xffffffc0, rbx: 0x80 }, undef: 0x8d5 },
  { s: 4, n: 'IDIV EBX quotient 2^31 faults', code: [0xf7, 0xfb], regs: { rax: 0, rdx: 0x40, rbx: 0x80 }, fault: true },
  { s: 4, n: 'IDIV BL', code: [0xf6, 0xfb], regs: { rax: 0xff80, rbx: 0x03 }, undef: 0x8d5 },
  { s: 4, n: 'IDIV qword [RBX]', code: [0x48, 0xf7, 0x3b], regs: { rax: MIX, rdx: ONES, rbx: S(0x40) }, undef: 0x8d5 },

  // ======== stage 5: Jcc JMP CALL RET LOOP SETcc CMOVcc ========
  // (Jcc/SETcc/CMOVcc under every condition and flag state are generated: x64-gen.mjs)
  { s: 5, n: 'CALL rel32 / RET', code: [0xe8, 7, 0, 0, 0, 0xb8, 1, 0, 0, 0, 0xeb, 0x06, 0xbb, 2, 0, 0, 0, 0xc3] },
  { s: 5, n: 'CALL / RET imm16', code: [0xe8, 7, 0, 0, 0, 0xb8, 1, 0, 0, 0, 0xeb, 0x08, 0xbb, 2, 0, 0, 0, 0xc2, 0x10, 0x00] },
  { s: 5, n: 'CALL RCX (indirect)', code: [0x48, 0x8d, 0x0d, 4, 0, 0, 0, 0xff, 0xd1, 0xeb, 0x06, 0xbb, 2, 0, 0, 0, 0xc3] },
  { s: 5, n: 'CALL [RIP+d] (indirect through memory)', code: [
    ...rip([0x48, 0x8d, 0x05], [], CODE + 22), ...rip([0x48, 0x89, 0x05], [], S(0x80), 7), 0xff, 0x15, ...le32(S(0x80) - (CODE + 20)), 0xeb, 0x06, 0xbb, 2, 0, 0, 0, 0xc3] },
  { s: 5, n: 'JMP RAX', code: [0x48, 0x8d, 0x05, 4, 0, 0, 0, 0xff, 0xe0, 0xcc, 0xcc, 0x90] },
  { s: 5, n: 'JMP rel32 backward then forward', code: [0xeb, 0x05, 0x90, 0xeb, 0x07, 0xcc, 0xcc, 0xe9, ...le32(-9), 0x90] },
  { s: 5, n: 'LOOP counts RCX down', code: [0xb9, 5, 0, 0, 0, 0x48, 0xff, 0xc0, 0xe2, 0xfb] },
  { s: 5, n: 'LOOP with RCX across the halves', code: [0xe2, 0x02, 0xb0, 0x01], regs: { rcx: 0x100000001 } },
  { s: 5, n: 'LOOP to 0 falls through', code: [0xe2, 0x02, 0xb0, 0x01], regs: { rcx: 1 } },
  { s: 5, n: 'LOOP (0x67) uses ECX', code: [0x48, 0xff, 0xc0, 0x67, 0xe2, 0xfa], regs: { rcx: '0x0000000700000003' } },
  { s: 5, n: 'LOOPE stops on ZF=0', code: [0x48, 0xff, 0xc0, 0x48, 0x83, 0xf8, 0x03, 0xe1, 0xf7], regs: { rcx: 10 } },
  { s: 5, n: 'LOOPNE stops on ZF=1', code: [0x48, 0xff, 0xc0, 0x48, 0x83, 0xf8, 0x03, 0xe0, 0xf7], regs: { rcx: 10 } },
  { s: 5, n: 'JRCXZ taken', code: [0xe3, 0x05, 0xb8, 1, 0, 0, 0], regs: { rcx: 0 } },
  { s: 5, n: 'JRCXZ not taken on the high half', code: [0xe3, 0x05, 0xb8, 1, 0, 0, 0], regs: { rcx: 0x100000000 } },
  { s: 5, n: 'JECXZ (0x67) taken on ECX=0', code: [0x67, 0xe3, 0x05, 0xb8, 1, 0, 0, 0], regs: { rcx: 0x100000000 } },
  { s: 5, n: 'CMOVE EAX,EBX false still zero-extends', code: [0x0f, 0x44, 0xc3], regs: { rax: ONES, rbx: 5 } },
  { s: 5, n: 'CMOVNE RAX,[RBX]', code: [0x48, 0x0f, 0x45, 0x03], regs: { rbx: S(0x10) } },
  { s: 5, n: 'SETL SIL (REX)', code: [0x40, 0x0f, 0x9c, 0xc6], regs: { rsi: ONES }, flags: 0x80 },
  { s: 5, n: 'SETB AH (no REX)', code: [0x0f, 0x92, 0xc4], regs: { rax: ONES }, flags: 1 },
  { s: 5, n: 'SETG [RBX]', code: [0x0f, 0x9f, 0x03], regs: { rbx: S(0x10) } },
  { s: 5, n: 'a counted loop (dec/jnz)', code: [0xb9, 100, 0, 0, 0, 0x48, 0x01, 0xc8, 0xff, 0xc9, 0x75, 0xf9] },

  // ======== stage 6: BT BTS BTR BTC BSF BSR BSWAP CBW-CWDE-CDQE CWD-CDQ-CQO ========
  { s: 6, n: 'BT RAX,63', code: [0x48, 0x0f, 0xba, 0xe0, 63], regs: { rax: '0x8000000000000000' }, undef: 0x8d4 },
  { s: 6, n: 'BTS RAX,40', code: [0x48, 0x0f, 0xba, 0xe8, 40], regs: { rax: 0 }, undef: 0x8d4 },
  { s: 6, n: 'BTR RAX,RCX=95 masks to 31', code: [0x48, 0x0f, 0xb3, 0xc8], regs: { rax: ONES, rcx: 95 }, undef: 0x8d4 },
  { s: 6, n: 'BTC EAX,ECX zero-extends', code: [0x0f, 0xbb, 0xc8], regs: { rax: ONES, rcx: 3 }, undef: 0x8d4 },
  { s: 6, n: 'BT EAX,ECX (BT does not write)', code: [0x0f, 0xa3, 0xc8], regs: { rax: ONES, rcx: 3 }, undef: 0x8d4 },
  { s: 6, n: 'BT [RBX],RCX bit 200', code: [0x48, 0x0f, 0xa3, 0x0b], regs: { rbx: S(0x10), rcx: 200 }, undef: 0x8d4 },
  { s: 6, n: 'BTS [RBX],RCX bit -9 (before the base)', code: [0x48, 0x0f, 0xab, 0x0b], regs: { rbx: S(0x40), rcx: '0xfffffffffffffff7' }, undef: 0x8d4 },
  { s: 6, n: 'BTC dword [RBX],ECX bit -33', code: [0x0f, 0xbb, 0x0b], regs: { rbx: S(0x40), rcx: 0xffffffdf }, undef: 0x8d4 },
  { s: 6, n: 'BTR qword [RBX],imm 70 masks to 6', code: [0x48, 0x0f, 0xba, 0x33, 70], regs: { rbx: S(0x40) }, undef: 0x8d4 },
  { s: 6, n: 'BSF RAX,RBX high half', code: [0x48, 0x0f, 0xbc, 0xc3], regs: { rbx: '0x0000010000000000' }, undef: 0x895 },
  { s: 6, n: 'BSR RAX,RBX', code: [0x48, 0x0f, 0xbd, 0xc3], regs: { rbx: MIX }, undef: 0x895 },
  { s: 6, n: 'BSR EAX,EBX zero-extends', code: [0x0f, 0xbd, 0xc3], regs: { rax: ONES, rbx: 0x10 }, undef: 0x895 },
  { s: 6, n: 'BSF RAX,0 leaves RAX', code: [0x48, 0x0f, 0xbc, 0xc3], regs: { rax: MIX, rbx: 0 }, undef: 0x895 },
  { s: 6, n: 'BSWAP RAX', code: [0x48, 0x0f, 0xc8], regs: { rax: '0x0123456789abcdef' } },
  { s: 6, n: 'BSWAP R12D zero-extends', code: [0x41, 0x0f, 0xcc], regs: { r12: '0x0123456789abcdef' } },
  { s: 6, n: 'CBW', code: [0x66, 0x98], regs: { rax: '0xffffffffffff0080' } },
  { s: 6, n: 'CWDE zero-extends', code: [0x98], regs: { rax: '0xffffffffffff8000' } },
  { s: 6, n: 'CDQE', code: [0x48, 0x98], regs: { rax: '0x1234567880000000' } },
  { s: 6, n: 'CDQE positive', code: [0x48, 0x98], regs: { rax: '0xffffffff7fffffff' } },
  { s: 6, n: 'CWD', code: [0x66, 0x99], regs: { rax: 0x8000, rdx: ONES } },
  { s: 6, n: 'CDQ zero-extends RDX', code: [0x99], regs: { rax: 0x80000000, rdx: 0x1234 } },
  { s: 6, n: 'CQO', code: [0x48, 0x99], regs: { rax: '0x8000000000000000' } },
  { s: 6, n: 'CQO positive', code: [0x48, 0x99], regs: { rax: 0x80000000, rdx: ONES } },
  { s: 6, n: 'XADD RAX,RBX', code: [0x48, 0x0f, 0xc1, 0xd8], regs: { rax: MIX, rbx: MIX } },
  { s: 6, n: 'XADD [RBX],ECX', code: [0x0f, 0xc1, 0x0b], regs: { rbx: S(0x20), rcx: ONES } },
  { s: 6, n: 'CMPXCHG RBX,RCX equal', code: [0x48, 0x0f, 0xb1, 0xcb], regs: { rax: MIX, rbx: MIX, rcx: 7 } },
  { s: 6, n: 'CMPXCHG RBX,RCX not equal', code: [0x48, 0x0f, 0xb1, 0xcb], regs: { rax: 1, rbx: MIX, rcx: 7 } },
  { s: 6, n: 'CMPXCHG EBX,ECX equal (32)', code: [0x0f, 0xb1, 0xcb], regs: { rax: ONES, rbx: ONES, rcx: 7 }, hw: { rax: ONES }, hwBy: 'sdm',     // RAX not written
    rosetta: 'zero-extends RAX on success, as QEMU 5 does' },
  { s: 6, n: 'CMPXCHG EBX,ECX not equal (32)', code: [0x0f, 0xb1, 0xcb], regs: { rax: ONES, rbx: MIX, rcx: 7 }, hw: { rbx: MIX }, hwBy: 'sdm',  // RBX not written
    rosetta: 'writes RBX back zero-extended, and sets the flags of DEST - EAX' },
  { s: 6, n: 'CMPXCHG [RBX],ECX not equal (32, memory)', code: [0x0f, 0xb1, 0x0b], regs: { rax: ONES, rbx: S(0x20), rcx: 7 } },
  { s: 3, n: 'SHLD [disp32],EBX,5 (0x67; the RIP-relative form is a QEMU bug)', code: [0x67, 0x0f, 0xa4, 0x1c, 0x25, ...le32(S(0x30)), 5], regs: { rbx: MIX }, undef: 0x810 },
  { s: 6, n: 'CMPXCHG [RBX],RCX', code: [0x48, 0x0f, 0xb1, 0x0b], regs: { rax: 0, rbx: S(0x20), rcx: 7 } },
  // CMPXCHG8B/16B (glibc 2.36's ld.so needs CPUID's CX8). S(0x20..0x2f) holds 140d06fff8f1eae3 4c453e373029221b.
  { s: 6, n: 'CMPXCHG8B [RSI] equal', code: [0x0f, 0xc7, 0x0e], regs: { rsi: S(0x20), rax: '0xfffffffff8f1eae3', rdx: '0x55555555140d06ff', rbx: MIX, rcx: ONES } },
  { s: 6, n: 'CMPXCHG8B [RSI] not equal: EDX:EAX loaded, zero-extended', code: [0x0f, 0xc7, 0x0e], regs: { rsi: S(0x20), rax: ONES, rdx: MIX, rbx: MIX, rcx: 1 } },
  { s: 6, n: 'CMPXCHG16B [RSI] equal', code: [0x48, 0x0f, 0xc7, 0x0e], regs: { rsi: S(0x20), rax: '0x140d06fff8f1eae3', rdx: '0x4c453e373029221b', rbx: MIX, rcx: ONES } },
  { s: 6, n: 'CMPXCHG16B [RSI] not equal', code: [0x48, 0x0f, 0xc7, 0x0e], regs: { rsi: S(0x20), rax: '0x140d06fff8f1eae3', rdx: 0, rbx: MIX, rcx: ONES } },
  { s: 6, n: '#GP CMPXCHG16B unaligned', code: [0x48, 0x0f, 0xc7, 0x0e], regs: { rsi: S(0x28) }, fault: true, rosetta: 'no alignment check on CMPXCHG16B (SDM: #GP unless 16-aligned)' },
  // F3 0F BC is TZCNT with BMI1 and BSF without; cpu64 claims no BMI1. gcc emits `rep bsf` for __builtin_ctz
  // (glibc's printf has it): for a source whose count is not 0 the two agree, ZF included.
  { s: 6, n: 'REP BSF (TZCNT) RAX,RBX', code: [0xf3, 0x48, 0x0f, 0xbc, 0xc3], regs: { rbx: '0x8123456789abcd00' }, undef: 0x895 },
  // FXSAVE/FXRSTOR: glibc's lazy-binding trampoline (_dl_runtime_resolve_fxsave) saves and restores with them.
  // The x87 half of the image (bytes 0-159) is each side's own start state, so a REP STOSQ clears it before the compare.
  { s: 8, n: 'FXSAVE [RSI]: XMM0-15 at 160', code: [0x0f, 0xae, 0x06, ...CLEAR_X87], regs: { rsi: S(0) }, xmm: { 0: X(1, 2, 3, 4), 15: X(0xdeadbeef, 5, 6, 7) } },
  { s: 8, n: 'FXSAVE, PXOR XMM0 and XMM9, FXRSTOR: both back', code: [0x48, 0x0f, 0xae, 0x06, 0x66, 0x0f, 0xef, 0xc0, 0x66, 0x45, 0x0f, 0xef, 0xc9, 0x48, 0x0f, 0xae, 0x0e, ...CLEAR_X87],
    regs: { rsi: S(0) }, xmm: { 0: X(1, 2, 3, 4), 9: X(9, 8, 7, 6) } },
  { s: 8, n: '#GP FXSAVE unaligned', code: [0x0f, 0xae, 0x06], regs: { rsi: S(8) }, fault: true, rosetta: 'no alignment check on FXSAVE (SDM: #GP unless 16-aligned)' },
  { s: 6, n: 'ENDBR64 is a NOP', code: [0xf3, 0x0f, 0x1e, 0xfa, 0x90], regs: { rax: MIX } },
  { s: 6, n: 'LAHF / SAHF', code: [0x9f, 0x80, 0xf4, 0xff, 0x9e], regs: { rax: 0 }, flags: 0x41 },
  { s: 6, n: 'CMC STC CLC', code: [0xf5, 0xf9, 0xf5, 0xf8, 0xf5] },

  // ======== stage 7: string operations with REP ========
  { s: 7, n: 'MOVSB', code: [0xa4], regs: { rsi: S(0x10), rdi: S(0x100) } },
  { s: 7, n: 'REP MOVSB', code: [0xf3, 0xa4], regs: { rsi: S(0x10), rdi: S(0x100), rcx: 13 } },
  { s: 7, n: 'REP MOVSQ', code: [0xf3, 0x48, 0xa5], regs: { rsi: S(0x10), rdi: S(0x100), rcx: 5 } },
  { s: 7, n: 'REP MOVSD backward (DF=1)', code: [0xfd, 0xf3, 0xa5, 0xfc], regs: { rsi: S(0x40), rdi: S(0x140), rcx: 4 } },
  { s: 7, n: 'REP MOVSB overlapping forward', code: [0xf3, 0xa4], regs: { rsi: S(0x10), rdi: S(0x11), rcx: 16 } },
  { s: 7, n: 'REP MOVSB with RCX=0', code: [0xf3, 0xa4], regs: { rsi: S(0x10), rdi: S(0x100), rcx: 0 } },
  { s: 7, n: 'REP STOSQ', code: [0xf3, 0x48, 0xab], regs: { rdi: S(0x100), rcx: 6, rax: MIX } },
  { s: 7, n: 'REP STOSW', code: [0xf3, 0x66, 0xab], regs: { rdi: S(0x101), rcx: 7, rax: MIX } },
  { s: 7, n: 'REP STOSB (0x67) uses EDI/ECX', code: [0x67, 0xf3, 0xaa], regs: { rdi: '0x55555555' + S(0x100).toString(16), rcx: '0x0000000100000009', rax: 0x41 } },
  { s: 7, n: 'STOSD', code: [0xab], regs: { rdi: S(0x100), rax: MIX } },
  { s: 7, n: 'LODSQ', code: [0x48, 0xad], regs: { rsi: S(0x18) } },
  { s: 7, n: 'LODSD zero-extends', code: [0xad], regs: { rsi: S(0x18), rax: ONES } },
  { s: 7, n: 'LODSB keeps the rest', code: [0xac], regs: { rsi: S(0x18), rax: ONES } },
  { s: 7, n: 'LODSB FS: override', code: [0x64, 0xac], regs: { rsi: 0x18 } },
  { s: 7, n: 'REPE CMPSB stops at a difference', code: [0xf3, 0xa6], regs: { rsi: S(0x10), rdi: S(0x10), rcx: 20 } },
  { s: 7, n: 'REPE CMPSB on different strings', code: [0x48, 0x8d, 0x77, 0x00, 0xc6, 0x47, 0x05, 0x00, 0xf3, 0xa6], regs: { rsi: 0, rdi: S(0x10), rcx: 20 } },
  { s: 7, n: 'REPNE SCASB finds a byte', code: [0xf2, 0xae], regs: { rdi: S(0x10), rcx: 40, rax: SCRATCH_PATTERN(0x1a) } },
  { s: 7, n: 'REPNE SCASB runs out', code: [0xf2, 0xae], regs: { rdi: S(0x10), rcx: 8, rax: 0x100 } },
  { s: 7, n: 'REPE SCASQ', code: [0xf3, 0x48, 0xaf], regs: { rdi: S(0x10), rcx: 4, rax: 0 } },
  { s: 7, n: 'CMPSQ', code: [0x48, 0xa7], regs: { rsi: S(0x10), rdi: S(0x18) } },
  { s: 7, n: 'REP MOVSB from FS:', code: [0x64, 0xf3, 0xa4], regs: { rsi: 0x20, rdi: S(0x100), rcx: 9 } },
  // ======== self-modifying code (the decode cache must see the store) ========
  { s: 5, n: 'SMC: a store rewrites the immediate of an instruction already run', code: [
    0xb8, 1, 0, 0, 0, 0x48, 0x01, 0xc3, 0xc7, 0x05, ...le32(-17), 7, 0, 0, 0, 0xff, 0xc1, 0x83, 0xf9, 0x02, 0x75, 0xe7] },

  // ======== stage 8: SSE moves and the packed integer of libc's string functions ========
  { s: 8, n: 'strlen core: PXOR, PCMPEQB [RDI], PMOVMSKB, BSF', code: [0x66, 0x0f, 0xef, 0xc0, 0x66, 0x0f, 0x74, 0x07, 0x66, 0x0f, 0xd7, 0xc0, 0x0f, 0xbc, 0xc0],
    regs: { rdi: S(0x40), rax: ONES }, init: [[0x40, str('hello, world\0abc')]], xmm: { 0: X(1, 2, 3, 4) }, undef: 0x895 },
  { s: 8, n: 'memchr core: MOVD, PUNPCKLBW, PUNPCKLWD, PSHUFD 0, PCMPEQB, PMOVMSKB', code: [0x66, 0x0f, 0x6e, 0xce, 0x66, 0x0f, 0x60, 0xc9, 0x66, 0x0f, 0x61, 0xc9,
    0x66, 0x0f, 0x70, 0xc9, 0x00, 0x66, 0x0f, 0x74, 0x0f, 0x66, 0x0f, 0xd7, 0xc1], regs: { rdi: S(0x40), rsi: 0x6f }, init: [[0x40, str('hello, world\0abc')]] },
  { s: 8, n: 'strchr core: PMINUB of the match and the NUL masks', code: [0x66, 0x0f, 0x6f, 0x17, 0x66, 0x0f, 0x6f, 0xda, 0x66, 0x0f, 0x74, 0xd8, 0x66, 0x0f, 0xda, 0xd3],
    regs: { rdi: S(0x40) }, init: [[0x40, str('abcdefgh\0xyzwvut')]], xmm: { 0: X(0x6c6c6c6c, 0x6c6c6c6c, 0x6c6c6c6c, 0x64646464) } },
  { s: 8, n: 'MOVDQU from an odd address', code: [0xf3, 0x0f, 0x6f, 0x03], regs: { rbx: S(0x41) } },
  { s: 8, n: 'MOVUPS store to an odd address', code: [0x0f, 0x11, 0x03], regs: { rbx: S(0x43) }, xmm: { 0: X(0x11223344, 0x55667788, 0x99aabbcc, 0xddeeff00) } },
  // Silicon raises #GP for a misaligned m128 of MOVDQA/MOVAPS and of every legacy SSE arithmetic op;
  // QEMU 5 never checks (it loads from the odd address). `hw.fault` asks for the fault.
  { s: 8, n: 'MOVDQA from an odd address: #GP on silicon, not in Unicorn', code: [0x66, 0x0f, 0x6f, 0x03], regs: { rbx: S(0x41) }, hw: { fault: 13 }, hwBy: 'sdm', rosetta: 'no alignment check on a legacy-SSE m128' },
  { s: 8, n: 'MOVAPS store to an odd address: #GP on silicon', code: [0x0f, 0x29, 0x03], regs: { rbx: S(0x48) }, hw: { fault: 13 }, hwBy: 'sdm', rosetta: 'no alignment check on a legacy-SSE m128' },
  { s: 10, n: 'ADDPS with a misaligned m128: #GP on silicon', code: [0x0f, 0x58, 0x03], regs: { rbx: S(0x44) }, hw: { fault: 13 }, hwBy: 'sdm', rosetta: 'no alignment check on a legacy-SSE m128' },
  { s: 8, n: 'MOVD EAX,XMM0 zero-extends RAX', code: [0x66, 0x0f, 0x7e, 0xc0], regs: { rax: ONES }, xmm: { 0: X(1, 2, 3, 0x80000004) } },
  { s: 8, n: 'MOVQ RAX,XMM0', code: [0x66, 0x48, 0x0f, 0x7e, 0xc0], xmm: { 0: X(1, 2, 0x80000003, 4) } },
  { s: 8, n: 'MOVQ XMM9,R10 zeroes the upper half', code: [0x66, 0x4d, 0x0f, 0x6e, 0xca], regs: { r10: MIX }, xmm: { 9: X(-1, -1, -1, -1) } },
  { s: 8, n: 'MOVD XMM0,[RBX] zeroes the upper 96', code: [0x66, 0x0f, 0x6e, 0x03], regs: { rbx: S(0x10) }, xmm: { 0: X(-1, -1, -1, -1) } },
  { s: 8, n: 'MOVQ XMM0,XMM1 (F3 7E) zeroes the upper half', code: [0xf3, 0x0f, 0x7e, 0xc1], xmm: { 0: X(-1, -1, -1, -1), 1: X(5, 6, 7, 8) } },
  { s: 8, n: 'MOVQ XMM1,XMM0 (66 D6) zeroes the upper half', code: [0x66, 0x0f, 0xd6, 0xc1], xmm: { 1: X(-1, -1, -1, -1), 0: X(5, 6, 7, 8) } },
  { s: 8, n: 'MOVHLPS, MOVLHPS', code: [0x0f, 0x12, 0xc1, 0x0f, 0x16, 0xd1], xmm: { 0: X(1, 2, 3, 4), 1: X(5, 6, 7, 8), 2: X(9, 10, 11, 12) } },
  { s: 8, n: 'MOVSS reg keeps the upper lanes, MOVSS mem clears them', code: [0xf3, 0x0f, 0x10, 0xc1, 0xf3, 0x0f, 0x10, 0x13], regs: { rbx: S(0x20) },
    xmm: { 0: X(1, 2, 3, 4), 1: X(5, 6, 7, 8), 2: X(9, 10, 11, 12) } },
  { s: 8, n: 'PSRLDQ 16 clears, PSLLDQ 5', code: [0x66, 0x0f, 0x73, 0xd8, 16, 0x66, 0x0f, 0x73, 0xf9, 5], xmm: { 0: X(1, 2, 3, 4), 1: X(0x11223344, 0x55667788, 0x99aabbcc, 0xddeeff00) } },
  { s: 8, n: 'STMXCSR (the default 0x1F80)', code: [0x0f, 0xae, 0x1b], regs: { rbx: S(0x20) } },
  { s: 8, n: 'LDMXCSR then STMXCSR', code: [0x0f, 0xae, 0x13, 0x0f, 0xae, 0x5b, 0x04], regs: { rbx: S(0x20) }, init: [[0x20, '801f0000']] },
  { s: 8, n: 'LDMXCSR with a reserved bit: #GP on silicon, not in Unicorn', code: [0x0f, 0xae, 0x13], regs: { rbx: S(0x20) }, init: [[0x20, '801f0100']], hw: { fault: 13 }, hwBy: 'sdm', rosetta: 'no #GP for a reserved MXCSR bit' },
  { s: 8, n: 'PREFETCHT0, LFENCE, MFENCE, SFENCE', code: [0x0f, 0x18, 0x0b, 0x0f, 0xae, 0xe8, 0x0f, 0xae, 0xf0, 0x0f, 0xae, 0xf8], regs: { rbx: S(0x20) } },

  // ======== stage 9: packed integer ========
  { s: 9, n: 'PEXTRW EAX,XMM1,3 zero-extends; PINSRW XMM0,EAX,5', code: [0x66, 0x0f, 0xc5, 0xc1, 0x03, 0x66, 0x0f, 0xc4, 0xc0, 0x05], regs: { rax: ONES },
    xmm: { 1: X(0x11112222, 0x33334444, 0x5555f666, 0x77778888) } },
  { s: 9, n: 'PADDQ carries between the halves', code: [0x66, 0x0f, 0xd4, 0xc1], xmm: { 0: X(0, 0xffffffff, 0x7fffffff, 0xffffffff), 1: X(0, 1, 0, 1) } },
  { s: 9, n: 'PSRAW by 200 (count above 15)', code: [0x66, 0x0f, 0xe1, 0xc1], xmm: { 0: X(0x80007fff, 0x12348765, 1, 2), 1: X(0, 0, 0, 200) } },
  { s: 9, n: 'PSLLQ by a count with a high half', code: [0x66, 0x0f, 0xf3, 0xc1], xmm: { 0: X(-1, -1, -1, -1), 1: X(0, 0, 1, 3) } },

  // ======== stage 10: floats ========
  // NaN propagation: silicon's SSE returns the FIRST operand (quieted); QEMU 5's softfloat prefers a
  // QNaN, then the larger significand (Unicorn, 2026-12-03: ADDSS 7f800001,7fc0beef -> 7fc0beef;
  // 7fc00001,7fc0beef -> 7fc0beef; 7f800001,7fa00000 -> 7fe00000). Intel SDM vol. 1, table 4-7.
  { s: 10, n: 'ADDSS sNaN,qNaN: the first operand, quieted', code: [0xf3, 0x0f, 0x58, 0xc1], xmm: { 0: X(0, 0, 0, 0x7f800001), 1: X(0, 0, 0, 0x7fc0beef) }, hw: { xmm0: X(0, 0, 0, 0x7fc00001) }, hwBy: 'rosetta' },
  { s: 10, n: 'ADDSS qNaN,sNaN: the first operand', code: [0xf3, 0x0f, 0x58, 0xc1], xmm: { 0: X(0, 0, 0, 0x7fc0beef), 1: X(0, 0, 0, 0x7f800001) } },
  { s: 10, n: 'ADDSS qNaN,qNaN: the first operand', code: [0xf3, 0x0f, 0x58, 0xc1], xmm: { 0: X(0, 0, 0, 0x7fc00001), 1: X(0, 0, 0, 0x7fc0beef) }, hw: { xmm0: X(0, 0, 0, 0x7fc00001) }, hwBy: 'rosetta' },
  { s: 10, n: 'MULSS sNaN,sNaN: the first operand, quieted', code: [0xf3, 0x0f, 0x59, 0xc1], xmm: { 0: X(0, 0, 0, 0x7f800001), 1: X(0, 0, 0, 0x7fa00000) }, hw: { xmm0: X(0, 0, 0, 0x7fc00001) }, hwBy: 'rosetta' },
  { s: 10, n: 'SUBSD qNaN,qNaN: the first operand', code: [0xf2, 0x0f, 0x5c, 0xc1], xmm: { 0: X(0, 0, 0x7ff80000, 1), 1: X(0, 0, 0x7ff8dead, 0xbeef) }, hw: { xmm0: X(0, 0, 0x7ff80000, 1) }, hwBy: 'rosetta' },
  { s: 10, n: 'ADDSS x,sNaN: the source, quieted', code: [0xf3, 0x0f, 0x58, 0xc1], xmm: { 0: X(0, 0, 0, 0x3f800000), 1: X(0, 0, 0, 0xff800123) } },
  { s: 10, n: 'DIVSS 0/0: QNaN indefinite', code: [0xf3, 0x0f, 0x5e, 0xc1], xmm: { 0: X(9, 9, 9, 0), 1: X(0, 0, 0, 0x80000000) } },
  { s: 10, n: 'SUBPD inf-inf, 1-1 (+0)', code: [0x66, 0x0f, 0x5c, 0xc1], xmm: { 0: X(0x7ff00000, 0, 0x3ff00000, 0), 1: X(0x7ff00000, 0, 0x3ff00000, 0) } },
  { s: 10, n: 'MULPS 0*inf, denormal*2^23', code: [0x0f, 0x59, 0xc1], xmm: { 0: X(0, 0x00000001, 0x7f800000, 3), 1: X(0, 0x4b000000, 0, 0x3f000000) } },
  { s: 10, n: 'SQRTSD -1, SQRTPD -0 and a denormal', code: [0xf2, 0x0f, 0x51, 0xc1, 0x66, 0x0f, 0x51, 0xd3], xmm: { 1: X(0, 0, 0xbff00000, 0), 3: X(0x80000000, 0, 0, 1) } },
  { s: 10, n: 'RCPPS of 3, -0, inf, NaN; RSQRTPS of 2, -1, 0, 1e-30', code: [0x0f, 0x53, 0xc1, 0x0f, 0x52, 0xd3], rosetta: 'an approximation, each processor its own; ours is QEMU\'s, exact',
    xmm: { 1: X(0x7fa00001, 0x7f800000, 0x80000000, 0x40400000), 3: X(0x0da24260, 0, 0xbf800000, 0x40000000) } },
  { s: 10, n: 'RCPSS of 7, RSQRTSS of 5', code: [0xf3, 0x0f, 0x53, 0xc1, 0xf3, 0x0f, 0x52, 0xd3], rosetta: 'an approximation, each processor its own; ours is QEMU\'s, exact',
    xmm: { 0: X(1, 2, 3, 4), 1: X(0, 0, 0, 0x40e00000), 2: X(5, 6, 7, 8), 3: X(0, 0, 0, 0x40a00000) } },
  { s: 10, n: 'SQRTSS of 2 (rounding)', code: [0xf3, 0x0f, 0x51, 0xc1], xmm: { 1: X(0, 0, 0, 0x40000000) } },
  { s: 10, n: 'MINSS NaN gives the source; +0,-0 gives the source', code: [0xf3, 0x0f, 0x5d, 0xc1, 0xf3, 0x0f, 0x5d, 0xd3],
    xmm: { 0: X(0, 0, 0, 0x7fc00000), 1: X(0, 0, 0, 0x3f800000), 2: X(0, 0, 0, 0), 3: X(0, 0, 0, 0x80000000) } },
  { s: 10, n: 'MAXPD NaN in the second operand gives it', code: [0x66, 0x0f, 0x5f, 0xc1], xmm: { 0: X(0x3ff00000, 0, 0x3ff00000, 0), 1: X(0x7ff40000, 0, 0, 0) } },
  { s: 10, n: 'CVTTSD2SI RAX of 2^63: indefinite', code: [0xf2, 0x48, 0x0f, 0x2c, 0xc0], xmm: { 0: X(0, 0, 0x43e00000, 0) } },
  { s: 10, n: 'CVTTSD2SI RAX of -2^63: exact', code: [0xf2, 0x48, 0x0f, 0x2c, 0xc0], xmm: { 0: X(0, 0, 0xc3e00000, 0) } },
  { s: 10, n: 'CVTTSD2SI RAX of 2^63-1024', code: [0xf2, 0x48, 0x0f, 0x2c, 0xc0], xmm: { 0: X(0, 0, 0x43dfffff, 0xffffffff) } },
  { s: 10, n: 'CVTTSD2SI RAX of NaN: indefinite', code: [0xf2, 0x48, 0x0f, 0x2c, 0xc0], xmm: { 0: X(0, 0, 0x7ff00000, 1) } },
  { s: 10, n: 'CVTTSD2SI EAX of -2^31-0.5 truncates into range', code: [0xf2, 0x0f, 0x2c, 0xc0], regs: { rax: ONES }, xmm: { 0: X(0, 0, 0xc1e00000, 0x00100000) } },
  { s: 10, n: 'CVTTSS2SI RAX of -1.5', code: [0xf3, 0x48, 0x0f, 0x2c, 0xc0], xmm: { 0: X(0, 0, 0, 0xbfc00000) } },
  { s: 10, n: 'CVTSD2SI ties to even: 2.5', code: [0xf2, 0x0f, 0x2d, 0xc0], xmm: { 0: X(0, 0, 0x40040000, 0) } },
  { s: 10, n: 'CVTSD2SI ties to even: -3.5', code: [0xf2, 0x48, 0x0f, 0x2d, 0xc0], xmm: { 0: X(0, 0, 0xc00c0000, 0) } },
  { s: 10, n: 'CVTSS2SI ties to even: 0.5', code: [0xf3, 0x0f, 0x2d, 0xc0], xmm: { 0: X(0, 0, 0, 0x3f000000) } },
  { s: 10, n: 'CVTSI2SS RAX of INT64_MAX', code: [0xf3, 0x48, 0x0f, 0x2a, 0xc0], regs: { rax: '0x7fffffffffffffff' } },
  { s: 10, n: 'CVTSI2SS RAX: just above a float halfway (needs a single rounding)', code: [0xf3, 0x48, 0x0f, 0x2a, 0xc0], regs: { rax: '0x1000001000000001' } },
  { s: 10, n: 'CVTSI2SS RAX: negative, just above a halfway', code: [0xf3, 0x48, 0x0f, 0x2a, 0xc0], regs: { rax: '0xefffffefffffffff' } },
  { s: 10, n: 'CVTSI2SD RAX of 2^53+1 (ties to even)', code: [0xf2, 0x48, 0x0f, 0x2a, 0xc0], regs: { rax: '0x0020000000000001' } },
  { s: 10, n: 'CVTSI2SD RAX of INT64_MIN', code: [0xf2, 0x48, 0x0f, 0x2a, 0xc0], regs: { rax: '0x8000000000000000' } },
  { s: 10, n: 'CVTSI2SD XMM0,dword [RBX] keeps the upper half', code: [0xf2, 0x0f, 0x2a, 0x03], regs: { rbx: S(0x20) }, xmm: { 0: X(1, 2, 3, 4) }, init: [[0x20, 'ffffff7f']] },
  { s: 10, n: 'CVTSS2SD of a signalling NaN keeps the payload, quieted', code: [0xf3, 0x0f, 0x5a, 0xc1], xmm: { 1: X(0, 0, 0, 0xff812345) } },
  { s: 10, n: 'CVTSS2SD of a denormal', code: [0xf3, 0x0f, 0x5a, 0xc1], xmm: { 1: X(0, 0, 0, 0x00000003) } },
  { s: 10, n: 'CVTSD2SS of a NaN with a payload', code: [0xf2, 0x0f, 0x5a, 0xc1], xmm: { 0: X(5, 6, 7, 8), 1: X(0, 0, 0x7ff0dead, 0xbeefcafe) } },
  { s: 10, n: 'CVTSD2SS 2^-149 and 2^-150 (denormal rounding)', code: [0xf2, 0x0f, 0x5a, 0xc1, 0xf2, 0x0f, 0x5a, 0xd3], xmm: { 1: X(0, 0, 0x36a00000, 0), 3: X(0, 0, 0x36900000, 0) } },
  { s: 10, n: 'CVTSD2SS overflow to inf', code: [0xf2, 0x0f, 0x5a, 0xc1], xmm: { 1: X(0, 0, 0x47f00000, 0) } },
  { s: 10, n: 'UCOMISD NaN: ZF PF CF', code: [0x66, 0x0f, 0x2e, 0xc1], xmm: { 0: X(0, 0, 0x7ff80000, 0), 1: X(0, 0, 0x3ff00000, 0) }, flags: 0x8d5 },
  { s: 10, n: 'COMISS less, equal', code: [0x0f, 0x2f, 0xc1, 0x0f, 0x92, 0xc0, 0x0f, 0x2f, 0xd3], xmm: { 0: X(0, 0, 0, 0xbf800000), 1: X(0, 0, 0, 0), 2: X(0, 0, 0, 0), 3: X(0, 0, 0, 0x80000000) } },
  { s: 10, n: 'CMPPS imm 3 (unordered)', code: [0x0f, 0xc2, 0xc1, 0x03], xmm: { 0: X(0, 0x40000000, 0x7fc00000, 0x3f800000), 1: X(0, 0x7fc00000, 0x3f800000, 0x3f800000) } },
  { s: 10, n: 'CMPPS imm 0x0B: silicon uses imm8[2:0] (UNORD); QEMU 5 raises #UD', code: [0x0f, 0xc2, 0xc1, 0x0b],
    xmm: { 0: X(0, 0x40000000, 0x7fc00000, 0x3f800000), 1: X(0, 0x7fc00000, 0x3f800000, 0x3f800000) }, hw: { xmm0: X(0, -1, -1, 0) }, hwBy: 'rosetta' },
  { s: 10, n: 'SHUFPS with the same register', code: [0x0f, 0xc6, 0xc0, 0x1b], xmm: { 0: X(4, 3, 2, 1) } },
  { s: 10, n: 'CVTPS2PD from the same register', code: [0x0f, 0x5a, 0xc0], xmm: { 0: X(0x40000000, 0x3f800000, 0x7f800001, 0xbf800000) } },
  { s: 10, n: 'a dot product: MULPD, MOVAPD, UNPCKHPD, ADDSD', code: [0x66, 0x0f, 0x59, 0xc1, 0x66, 0x0f, 0x28, 0xd0, 0x66, 0x0f, 0x15, 0xd2, 0xf2, 0x0f, 0x58, 0xc2],
    xmm: { 0: X(0x40080000, 0, 0x40000000, 0), 1: X(0x3fe00000, 0, 0x40100000, 0) } },

  // ---- stage 7, again: 16-bit string loads keep RAX's upper bits (Rosetta probes) ----
  { s: 7, n: 'LODSW keeps the rest', code: [0x66, 0xad], regs: { rsi: S(0x18), rax: MIX } },
  { s: 7, n: 'LODSW DF keeps the rest', code: [0xfd, 0x66, 0xad, 0xfc], regs: { rsi: S(0x18), rax: MIX } },
  { s: 7, n: 'LODSW a32 keeps the rest', code: [0x67, 0x66, 0xad], regs: { rsi: S(0x18), rax: MIX } },
  { s: 7, n: 'LODSW a32 DF keeps the rest', code: [0xfd, 0x67, 0x66, 0xad, 0xfc], regs: { rsi: S(0x18), rax: MIX } },
  { s: 7, n: 'LODSB a32 keeps the rest', code: [0x67, 0xac], regs: { rsi: S(0x18), rax: MIX } },
  { s: 7, n: 'MOVSXD EAX,ECX without REX.W is a 32-bit move', code: [0x63, 0xc1], regs: { rax: ONES, rcx: '0x80000000' } },

  // ---- stage 11: MMX. MM0-7 start loaded (all tags valid); `ftw` is checked against Unicorn ----
  { s: 11, n: 'EMMS empties every tag', code: [0x0f, 0xfc, 0xc1, 0x0f, 0x77], mm: { 1: '0x0101010101010101' } },
  { s: 11, n: 'an MMX op after EMMS: every tag valid again', code: [0x0f, 0x77, 0x0f, 0x6f, 0xc1], mm: { 1: '0x1122334455667788' } },
  // SDM, CVTPI2PS/CVTPI2PD: "For operands of the form ... xmm, m64: the instruction does not cause a
  // transition to MMX technology". QEMU 5 calls enter_mmx before it looks at ModRM.mod.
  { s: 11, n: 'CVTPI2PS from memory leaves the x87 state alone', code: [0x0f, 0x77, 0x0f, 0x2a, 0x03], regs: { rbx: S(0x20) }, init: [[0x20, '0100000080ffffff']], hw: { ftw: 0 }, hwBy: 'sdm' },
  { s: 11, n: 'CVTPI2PS from MM: an MMX transition', code: [0x0f, 0x77, 0x0f, 0x2a, 0xc1], mm: { 1: '0x0100000180000000' } },
  { s: 11, n: 'CVTPI2PD from memory leaves the x87 state alone', code: [0x0f, 0x77, 0x66, 0x0f, 0x2a, 0x03], regs: { rbx: S(0x20) }, init: [[0x20, 'ffffff7f00000080']], hw: { ftw: 0 }, hwBy: 'sdm' },
  { s: 11, n: 'CVTPI2PS rounds 2^24+1 and keeps the upper lanes', code: [0x0f, 0x2a, 0xc1], xmm: { 0: X(7, 8, 9, 10) }, mm: { 1: '0x0100000101000003' } },
  { s: 11, n: 'MOVD MM0,EAX zero-extends', code: [0x0f, 0x6e, 0xc0], regs: { rax: ONES }, mm: { 0: MIX } },
  { s: 11, n: 'MOVQ MM0,RAX and MOVQ RCX,MM0 (REX.W)', code: [0x48, 0x0f, 0x6e, 0xc0, 0x48, 0x0f, 0x7e, 0xc1], regs: { rax: MIX } },
  { s: 11, n: 'MOVD ECX,MM1 zero-extends RCX', code: [0x0f, 0x7e, 0xc9], regs: { rcx: ONES }, mm: { 1: MIX } },
  { s: 11, n: 'MOVD [RBX],MM1 stores 4 bytes', code: [0x0f, 0x7e, 0x0b], regs: { rbx: S(0x30) }, mm: { 1: MIX } },
  { s: 11, n: 'REX.B does not reach an MM8: MOVQ MM0,MM1', code: [0x41, 0x0f, 0x6f, 0xc1], mm: { 1: MIX } },
  { s: 11, n: 'REX.R does not reach an MM8: PADDB MM0,MM1', code: [0x44, 0x0f, 0xfc, 0xc1], mm: { 0: '0x0102030405060708', 1: '0x10ff10ff10ff10ff' } },
  { s: 11, n: 'MOVQ2DQ XMM9,MM2 (REX.R extends the XMM)', code: [0xf3, 0x44, 0x0f, 0xd6, 0xca], xmm: { 9: X(-1, -1, -1, -1) }, mm: { 2: MIX } },
  { s: 11, n: 'MOVDQ2Q MM1,XMM10 (REX.B extends the XMM)', code: [0xf2, 0x41, 0x0f, 0xd6, 0xca], xmm: { 10: X(1, 2, 3, 4) } },
  { s: 11, n: '0F 73 /3 (PSRLDQ) has no MMX form: #UD', code: [0x0f, 0x73, 0xd8, 0x08], fault: true },
  { s: 11, n: '0F 73 /7 (PSLLDQ) has no MMX form: #UD', code: [0x0f, 0x73, 0xf8, 0x08], fault: true },
  // SDM: "NP 0F 77 EMMS" (a 66/F2/F3 prefix is #UD or another instruction; there is none here).
  { s: 11, n: '66 0F 77 is not EMMS: #UD', code: [0x66, 0x0f, 0x77], fault: true, rosetta: 'runs 66 0F 77 without #UD' },
  { s: 11, n: 'CVTPS2PI of a NaN and of 2^31: indefinite', code: [0x0f, 0x2d, 0xc1], xmm: { 1: X(0, 0, 0x4f000000, 0x7fc00000) } },
  { s: 11, n: 'CVTPS2PI ties to even: 2.5, -1.5', code: [0x0f, 0x2d, 0xc1], xmm: { 1: X(0, 0, 0xbfc00000, 0x40200000) } },
  { s: 11, n: 'CVTTPS2PI truncates: -1.5, 2.5', code: [0x0f, 0x2c, 0xc1], xmm: { 1: X(0, 0, 0xbfc00000, 0x40200000) } },
  { s: 11, n: 'CVTPD2PI of -2^31-0.5 and +inf', code: [0x66, 0x0f, 0x2d, 0xc1], xmm: { 1: X(0x7ff00000, 0, 0xc1e00000, 0x00100000) } },
  { s: 11, n: 'CVTTPD2PI of a signalling NaN', code: [0x66, 0x0f, 0x2c, 0xc1], xmm: { 1: X(0x7ff00000, 1, 0x40000000, 0) } },
  { s: 11, n: 'CVTPD2PI with a misaligned m128: #GP on silicon', code: [0x66, 0x0f, 0x2d, 0x03], regs: { rbx: S(0x41) }, hw: { fault: 13 }, hwBy: 'sdm', rosetta: 'no alignment check on a legacy-SSE m128' },
  { s: 11, n: 'MASKMOVQ stores only the marked bytes at [RDI]', code: [0x0f, 0xf7, 0xc1], regs: { rdi: S(0x10) }, mm: { 0: '0x1122334455667788', 1: '0x80007f00ff810001' } },
  { s: 11, n: 'MASKMOVQ under 0x67 uses EDI', code: [0x67, 0x0f, 0xf7, 0xc1], regs: { rdi: S(0x10) + 0x500000000 }, mm: { 0: MIX, 1: '0xffffffffffffffff' } },
  { s: 11, n: 'MASKMOVDQU stores only the marked bytes at [RDI]', code: [0x66, 0x0f, 0xf7, 0xc1], regs: { rdi: S(0x40) }, xmm: { 0: X(1, 2, 3, 4), 1: X(0x80000080, 0, 0xffffffff, 0x00800080) } },
  { s: 11, n: 'PEXTRW EAX,MM1,5 uses imm8[1:0]', code: [0x0f, 0xc5, 0xc1, 0x05], regs: { rax: ONES }, mm: { 1: MIX } },
  { s: 11, n: 'PINSRW MM0,EAX,6 uses imm8[1:0]', code: [0x0f, 0xc4, 0xc0, 0x06], regs: { rax: '0xabcd' }, mm: { 0: MIX } },
  { s: 11, n: 'PINSRW MM0,word [RBX],1', code: [0x0f, 0xc4, 0x03, 0x01], regs: { rbx: S(0x21) } },
  { s: 11, n: 'PMOVMSKB EAX,MM1', code: [0x0f, 0xd7, 0xc1], regs: { rax: ONES }, mm: { 1: '0x80ff7f0001fe8081' } },
  { s: 11, n: 'PSHUFW reversed', code: [0x0f, 0x70, 0xc1, 0x1b], mm: { 1: '0x1111222233334444' } },
  { s: 11, n: 'PACKSSDW MM0,MM1', code: [0x0f, 0x6b, 0xc1], mm: { 0: '0x0001000080000000', 1: '0xffff7fff7fffffff' } },
  { s: 11, n: 'PACKUSWB MM0,MM1', code: [0x0f, 0x67, 0xc1], mm: { 0: '0x0100ff80007f0001', 1: '0xffff800000ff0100' } },
  { s: 11, n: 'PUNPCKHBW MM0,MM1', code: [0x0f, 0x68, 0xc1], mm: { 0: '0x0706050403020100', 1: '0x1716151413121110' } },
  { s: 11, n: 'PUNPCKLDQ MM0,[RBX] reads an m32', code: [0x0f, 0x62, 0x03], regs: { rbx: S(0x28) }, mm: { 0: MIX } },
  // SDM: PUNPCKLBW mm, mm/m32. QEMU 5 loads 8 bytes, past the end of the mapping. Rosetta agrees with
  // silicon but cannot tell: its own runtime is mapped at 0x1_0000_0000.
  { s: 11, n: 'PUNPCKLBW MM0,[0xfffffffc]: the m32 ends at the 4 GB line', code: [0x0f, 0x60, 0x03], regs: { rbx: 0xfffffffc }, mm: { 0: MIX },
    hw: { mm0: '0x008900ab00cd00ef' }, hwBy: 'sdm', rosettaBlind: 'its runtime is mapped past the line, so an 8-byte read would not fault either' },
  { s: 11, n: 'PSADBW MM0,MM1', code: [0x0f, 0xf6, 0xc1], mm: { 0: '0xff00ff00ff00ff00', 1: '0x00ff00ff00ff00ff' } },
  { s: 11, n: 'PMULUDQ MM0,MM1', code: [0x0f, 0xf4, 0xc1], mm: { 0: '0x12345678ffffffff', 1: '0x9abcdef0ffffffff' } },
  { s: 11, n: 'PSLLQ MM0,64: zero', code: [0x0f, 0x73, 0xf0, 0x40], mm: { 0: MIX } },
  { s: 11, n: 'PSRAW MM0,MM1 with a count above 15 fills the sign', code: [0x0f, 0xe1, 0xc1], mm: { 0: '0x80007fff0001ffff', 1: '0x64' } },
  { s: 11, n: 'PSRLQ MM0,MM1 with a count above 2^32', code: [0x0f, 0xd3, 0xc1], mm: { 0: MIX, 1: '0x100000001' } },
  { s: 11, n: 'MOVNTQ [RBX],MM2', code: [0x0f, 0xe7, 0x13], regs: { rbx: S(0x50) }, mm: { 2: MIX } },
  { s: 11, n: 'PADDQ MM0,MM1 carries across halves', code: [0x0f, 0xd4, 0xc1], mm: { 0: '0x00000000ffffffff', 1: '0x0000000000000001' } },

  // ---- stage 12: x87 (most cases are generated, x64-gen-x87.mjs) ----
  // The quotient's 32 guard bits read as an exact tie (0x80000000); only a 1 past them breaks it.
  // Rounded to nearest at 64 bits: up to ...0001, not to the even ...0000.
  { s: 12, n: 'FDIV ST0,ST1: a tie broken past the guard word', code: [0xd8, 0xf1],
    fpu: { cw: 0x37f, top: 0, st: ['3fff8000000100000000', '3fff800000007fffffff'] } },
  // 2^1000 squared, then divided by 2^1000: 80 bits hold 2^2000 between the two, a double does not
  // (the double model's 'range' deviation: ∞ where silicon gives 2^1000 back).
  { s: 12, n: 'FMUL then FDIV: 2^2000 between, beyond a double', code: [0xd8, 0xc9, 0xd8, 0xf1],
    fpu: { cw: 0x37f, top: 0, st: ['43e78000000000000000', '43e78000000000000000'] } },
  { s: 12, n: 'FSQRT of 2 at 64 bits', code: [0xd9, 0xfa], fpu: { cw: 0x37f, top: 0, st: ['40008000000000000000'] } },
  { s: 12, n: 'FSQRT of 3 at PC 24, RC up', code: [0xd9, 0xfa], fpu: { cw: 0x87f, top: 0, st: ['4000c000000000000000'] } },
  { s: 12, n: 'FSQRT of 1.5*2^-16400 (a denormal) at 53 bits, RC down', code: [0xd9, 0xfa], fpu: { cw: 0x67f, top: 0, st: ['0000c000000000000000'] } },
  { s: 12, n: 'FSQRT of -1: the indefinite', code: [0xd9, 0xfa], ucWrong: 'fsqrtNeg', fpu: { cw: 0x37f, top: 0, st: ['bfff8000000000000000'] } },
  { s: 12, n: 'FSQRT of -0 is -0', code: [0xd9, 0xfa], ucWrong: 'fsqrtNeg', fpu: { cw: 0x37f, top: 0, st: ['80000000000000000000'] } },
  // From the SoftFloat comparison (tools/f80-vectors.mjs): tininess after rounding, FPREM1 to a
  // denormal, and two QNaNs of one significand and opposite signs.
  { s: 12, n: 'FMUL rounding up to the smallest normal: inexact, not tiny', code: [0xd8, 0xc9], fpu: { cw: 0x37f, top: 0, st: ['00007fffffffffffffff', '3fff8000000000000001'] } },
  { s: 12, n: 'FMUL to just below the smallest normal: tiny and inexact', code: [0xd8, 0xc9], fpu: { cw: 0x37f, top: 0, st: ['00007fffffffffffffff', '3ffefffffffffffffffe'] } },
  { s: 12, n: 'FPREM1 with a denormal remainder', code: [0xd9, 0xf5], ucWrong: 'fprem', fpu: { cw: 0x37f, top: 0, st: ['0001ffffffffffffffff', '00018000000000000000'] } },
  { s: 12, n: 'FADD of -QNaN and +QNaN, one significand', code: [0xd8, 0xc1], fpu: { cw: 0x37f, top: 0, st: ['ffffc000000000000001', '7fffc000000000000001'] } },
  // For the double model too (operands exact in a double): FIST's ties to even, ZE, FLDCW.
  { s: 12, n: 'FISTP m32 of 2.5 to nearest: 2 (ties to even)', code: [0xdb, 0x5b, 0x00], regs: { rbx: S(0) }, fpu: { cw: 0x37f, top: 0, st: ['4000a000000000000000'] } },
  { s: 12, n: 'FISTP m32 of -3.5 to nearest: -4 (ties to even)', code: [0xdb, 0x5b, 0x00], regs: { rbx: S(0) }, fpu: { cw: 0x37f, top: 0, st: ['c000e000000000000000'] } },
  { s: 12, n: 'FDIV 1/0: ZE and +inf', code: [0xd8, 0xf1], fpu: { cw: 0x37f, top: 0, st: ['3fff8000000000000000', '00000000000000000000'] } },
  { s: 12, n: 'FLDCW: RC down, PC 53', code: [0xd9, 0x6b, 0x00], regs: { rbx: S(0) }, init: [[0, '7f06']], fpu: { cw: 0x37f, top: 0, st: ['3fff8000000000000000'] } },
  { s: 12, n: 'FADD of +QNaN and -QNaN, one significand', code: [0xd8, 0xc1], fpu: { cw: 0x37f, top: 0, st: ['7fffc000000000000001', 'ffffc000000000000001'] } },
];

// Where Rosetta 2 (macOS 15.6, M1 Pro) is wrong, for every case, generated ones included: `op` picks
// the instruction (a decode.js op record), `ignore` the parts of the end state not compared with
// Rosetta there ('flags', 'regs'). Unicorn and cpu64 still check those parts.
export const ROSETTA_RULES = [
  // Rosetta sets the flags of DEST - accumulator. The SDM's CMPXCHG compares the accumulator with
  // DEST ("the CF, PF, AF, SF, and OF flags are set according to the results of the comparison"),
  // as CMP accumulator,DEST does; Bochs (diff = EAX - op1), QEMU and Unicorn agree, and swapping
  // the operands in cpu64 turns every Rosetta difference into a Unicorn one.
  { why: 'CMPXCHG flags of DEST - accumulator', op: (op) => op.k === K.CMPXCHG, ignore: ['flags'] },
  // Rosetta sign-extends into 64 bits without REX.W. The SDM's 63 /r without REX.W is `MOVSXD r32,
  // r/m32`: a 32-bit destination, so the result is zero-extended into the register.
  { why: 'MOVSXD without REX.W sign-extends to 64 bits', op: (op) => op.k === K.MOVSXD && op.sz !== 64, ignore: ['regs'] },
  // Under 0x67, Rosetta's LODSB/LODSW clear RAX's bits 63:32 (it writes the destination as if it
  // were 32 bits). The address size has no say in the operand size: an 8- or 16-bit load keeps the
  // rest of RAX, as LODSB/LODSW without 0x67 do on Rosetta too ('LODSW keeps the rest').
  { why: 'LODSB/LODSW under 0x67 clear RAX bits 63:32', op: (op) => op.k === K.STR && op.sub === STR.LODS && op.a32 && op.sz < 32, ignore: ['regs'] },
  // Rosetta's PTEST sets ZF and CF and leaves AF, OF, PF and SF as they were. The SDM: "The AF, OF, PF, SF
  // flags are cleared"; Unicorn clears them.
  { why: 'PTEST leaves AF OF PF SF alone', op: (op) => op.k === K.SSE && op.sub === 0x1117, ignore: ['flags'] },
];
