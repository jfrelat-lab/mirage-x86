# uc-capture64.py — run the x86-64 cases in Unicorn (QEMU's TCG core, UC_MODE_64) and emit the
# expected end state. Driven by tools/test-x64-uc.mjs --capture; the result is committed, so the
# gate itself runs with neither Python nor Unicorn installed.
#
# The layout (LAYOUT in x64-cases.mjs) straddles the 4 GB line on purpose: the scratch area
# sits just below it, so 0x67 (32-bit) addresses reach it, while the code and the stack sit above
# it (at 0x1_4000_0000, clear of Rosetta's runtime), so RIP-relative operands carry across the line.

import json, sys
from unicorn import *
from unicorn.x86_const import *

L = json.load(open(sys.argv[3])) if len(sys.argv) > 3 else None
REGIONS = [(L['LOW_BASE'], L['LOW_SIZE']), (L['HIGH_BASE'], L['HIGH_SIZE'])]
CODE, SCRATCH, SCRATCH_LEN = L['CODE'], L['SCRATCH'], L['SCRATCH_LEN']
RSP0, STACK_LO, STACK_LEN = L['RSP0'], L['STACK_LO'], L['STACK_LEN']
FS_BASE, GS_BASE = L['FS_BASE'], L['GS_BASE']
FLAGMASK = L['FLAGMASK']
MAX_STEPS = L['MAX_STEPS']

NAMES = ['rax', 'rcx', 'rdx', 'rbx', 'rsp', 'rbp', 'rsi', 'rdi',
         'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15']
REGS = [UC_X86_REG_RAX, UC_X86_REG_RCX, UC_X86_REG_RDX, UC_X86_REG_RBX, UC_X86_REG_RSP, UC_X86_REG_RBP,
        UC_X86_REG_RSI, UC_X86_REG_RDI, UC_X86_REG_R8, UC_X86_REG_R9, UC_X86_REG_R10, UC_X86_REG_R11,
        UC_X86_REG_R12, UC_X86_REG_R13, UC_X86_REG_R14, UC_X86_REG_R15]

import unicorn.x86_const as X
XMM = [getattr(X, 'UC_X86_REG_XMM%d' % i) for i in range(16)]
FP = [getattr(X, 'UC_X86_REG_FP%d' % i) for i in range(8)]   # MM0-7: Unicorn 2.1.4's MM ids are no-ops

def abridged(tag):  # the full tag word (2 bits a register, 3 = empty) as FXSAVE's byte (1 = not empty)
    return sum(1 << i for i in range(8) if (tag >> (2 * i)) & 3 != 3)

def scratch(i): return (i * 7 + 3) & 0xff
def stackfill(i): return (i * 13 + 0x5a) & 0xff

def run(case):
    uc = Uc(UC_ARCH_X86, UC_MODE_64)
    for base, size in REGIONS: uc.mem_map(base, size)
    uc.mem_write(SCRATCH, bytes(scratch(i) for i in range(SCRATCH_LEN)))
    uc.mem_write(STACK_LO, bytes(stackfill(i) for i in range(STACK_LEN)))
    for off, hx in case.get('init', []):                     # case-specific scratch bytes (float operands)
        uc.mem_write(SCRATCH + off, bytes.fromhex(hx))
    for i, hx in case.get('xmm', {}).items():
        uc.reg_write(XMM[int(i)], int(hx, 16))
    uc.reg_write(UC_X86_REG_MXCSR, 0x1f80)                  # Unicorn starts at 0 (all exceptions unmasked)
    mm = case.get('mm') or {}
    fpu = case.get('fpu')
    if fpu:                                                  # an x87 case: R0-R7 whole, the control and status words, the tags
        for i in range(8):
            h = fpu['r'][i]
            uc.reg_write(FP[i], (int(h[4:], 16), int(h[:4], 16)))
        uc.reg_write(UC_X86_REG_FPCW, fpu['cw'])
        uc.reg_write(UC_X86_REG_FPSW, fpu['sw'])
        uc.reg_write(UC_X86_REG_FPTAG, fpu['tag'])
    else:
        for i in range(8):                                   # as MOVQ loads them: exponent all ones
            uc.reg_write(FP[i], (int(mm.get(str(i), '0'), 16), 0xffff))
    code = bytes(case['code'])
    uc.mem_write(CODE, code)
    regs = case.get('regs', {})
    for name, reg in zip(NAMES, REGS):
        uc.reg_write(reg, int(regs.get(name, '0'), 16))
    if 'rsp' not in regs:
        uc.reg_write(UC_X86_REG_RSP, RSP0)
    uc.reg_write(UC_X86_REG_FS_BASE, FS_BASE)
    uc.reg_write(UC_X86_REG_GS_BASE, GS_BASE)
    uc.reg_write(UC_X86_REG_EFLAGS, 0x202 | case.get('flags', 0))
    end = CODE + len(code)
    try:
        uc.emu_start(CODE, end, 0, MAX_STEPS)
    except UcError as e:
        return {'error': str(e), 'rip': '%x' % uc.reg_read(UC_X86_REG_RIP)}
    rip = uc.reg_read(UC_X86_REG_RIP)
    if rip != end:
        return {'error': 'did not reach the end (RIP=%#x)' % rip}
    x87 = {}
    if fpu:
        x87 = {'fp': ['%04x%016x' % (uc.reg_read(r)[1] & 0xffff, uc.reg_read(r)[0]) for r in FP],
               'fsw': uc.reg_read(UC_X86_REG_FPSW), 'fcw': uc.reg_read(UC_X86_REG_FPCW)}
    return {**x87, 'regs': {n: '%016x' % uc.reg_read(r) for n, r in zip(NAMES, REGS)},
            'flags': uc.reg_read(UC_X86_REG_EFLAGS) & FLAGMASK,
            'xmm': ['%032x' % uc.reg_read(r) for r in XMM],
            'mm': ['%016x' % uc.reg_read(r)[0] for r in FP],
            'ftw': abridged(uc.reg_read(UC_X86_REG_FPTAG)),
            'mem': uc.mem_read(SCRATCH, SCRATCH_LEN).hex(),
            'stack': uc.mem_read(STACK_LO, STACK_LEN).hex()}

cases = json.load(open(sys.argv[1]))
json.dump([run(c) for c in cases], open(sys.argv[2], 'w'), separators=(',', ':'))
print('unicorn (x86-64): captured %d cases' % len(cases))
