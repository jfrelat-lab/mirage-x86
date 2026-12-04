# x86-64 system mode — a 64-bit PC that boots Linux (2026-12-04)

cpu64 (docs/notes/x86-64.md) ran x86-64 in user mode only: one flat address space, Linux's system
calls answered in JavaScript. This is the other half: paging, privilege levels, interrupts and
the devices a 64-bit kernel needs, so that a real x86-64 Linux kernel boots on MIRAGE and runs
busybox's shell over the serial port. It is a separate path: the user-mode CPU, its memories
(FlatMemory, linux64.js's LxMemory) and its speed are unchanged.

## Design

| File | What it is |
|---|---|
| `src/cpu64/paging.js` | `PagedMemory`: RAM at physical 0, device pages above it, 4-level paging (4 KiB, 2 MiB, 1 GiB pages) behind the CPU's six accessors, a TLB, #PF with its error code, Accessed/Dirty bits, code marks by frame. |
| `src/cpu64/system.js` | `SysCPU64 extends CPU64`: control registers, EFER and MSRs, CPL 0/3, the GDT/IDT/TSS, exception and interrupt delivery, SYSCALL/SYSRET, IRETQ, SWAPGS, port I/O, HLT. |
| `src/cpu64/pc64.js` | `PC64`: the machine. COM1 and the 8259 pair (the 32-bit machine's `uart.js` and `pic.js`), an 8254, a CMOS clock, QEMU's debug-exit port; the run loop; the boot loaders (a flat test kernel, Linux's 64-bit boot protocol). |
| `src/cpu64/decode.js` | Two new kinds: `K.SYS` (ends a recompiled block: IRETQ, far RET, INT n, SYSRET, MOV to CR, WRMSR, INVLPG) and `K.SYSX` (does not: CLI/STI, IN/OUT, MOV from CR, RDMSR, SWAPGS, LGDT/LIDT/LTR, MOV Sreg...), with `sub` from `SYS`. Also FWAIT (a no-op: no x87 exception is ever pending) and MOVNTI (a store). |

**Long mode only.** The decoder knows 64-bit code only, so the machine starts in long mode, the way
a 64-bit boot loader leaves a kernel: paging on, the low 4 GiB identity-mapped with 2 MiB pages, a
GDT with 64-bit code at 0x10 and data at 0x18, interrupts off (`PC64.bootState`). Real mode,
protected mode and compatibility mode are not there: a far transfer to a 32-bit code segment, CR0.PG
cleared or EFER.LME cleared stop the machine with a message (`MachineStop`). Linux is built without
IA32_EMULATION, so it never asks for compatibility mode.

**Addresses stay doubles.** A canonical address lies in [-2^47, 2^47); the upper half is negative, as
cpu.ea() already produced it, so the kernel's 0xffffffff81000000 is -0x7f000000 and exact. The page
number is `(a - (a & 0xfff)) / 4096` (`a & 0xfff` is the offset for a negative address too). A
non-canonical address is #GP.

**The TLB** is direct-mapped, 4096 slots, a set for reads and one for writes, for supervisor and
for user accesses (the CPL picks the pair). A slot holds the page number (a double; NaN when empty)
and the frame's offset in RAM. A read fills the read set; a write fills the write set after the walk
has set the Dirty bit, so a hit needs nothing else. Device pages are never cached. A CR3 or CR4
write and a CR0 write empty the whole TLB: global pages are not kept, which is allowed (emptying
more than needed always is). INVLPG empties the 512 slots of the 2 MiB around its address, which
covers a 2 MiB page as well as a 4K one; once a 1 GiB page has been cached, it empties everything.
The walk sets Accessed at every level and Dirty in the leaf, checks U/S and R/W (CR0.WP for supervisor writes), and reports PS in a PML4 entry and bit 63 without
EFER.NXE as reserved-bit faults. A fault carries the error code (P, W, U, RSVD, I/D) and CR2.

**Self-modifying code by frame.** The user-mode CPU compares each store with the range of decoded
addresses (a linear check). A kernel writes its code through other mappings (Linux's text_poke), so
in system mode decoding marks the frame (`codePage`), a marked frame never sits in the write set,
and the first store into it, through any mapping, takes the slow path: it unmarks the frame and
the CPU drops what it decoded from it (the frame → linear pages map, then the usual `smc`, which
rec.js hooks). Decoded code stays keyed by linear address: a CR3 write drops the lower half's
(each process has its own) and keeps the upper half's (the kernel's, the same in every address
space); INVLPG drops the page it names.

**Exceptions and interrupts** are delivered as in long mode: the gate (interrupt or trap, the DPL
checked for INT n), the stack switch to TSS.RSP0 on a CPL change or to an IST stack, RSP aligned to
16, SS:RSP, RFLAGS, CS:RIP and the error code pushed, TF/NT/RF cleared and IF too by an interrupt
gate. A fault while delivering a contributory exception or a #PF is a #DF; while delivering INT n,
an interrupt or a benign exception it is delivered itself; one while delivering #DF stops the
machine (triple fault). Descriptor, gate and TSS reads are supervisor accesses whatever the CPL.

**Both engines.** The interpreter and rec.js run system code unchanged: rec.js ends a block at
`K.SYS` and calls `cpu.exec` for every system instruction, writing its registers back around the
call. HLT throws `Halt`, which both engines let through like a fault (rec.js leaves RIP at the HLT);
the run loop sets RIP past it and waits. Exceptions thrown by the memory or the CPU come out of the
run the same way and are delivered by the run loop.

**Time** is virtual and deterministic. The TSC is the retired-instruction count plus the ticks
skipped while halted, at 100 MHz; the PIT counts 1,193,182 Hz of that time; the CMOS clock starts
at 2026-12-04 00:00 UTC. HLT jumps to the next timer event. The CPU runs in slices of up to 20,000
instructions, interrupts delivered between them; after a slice that touched a port, slices are 64
instructions, so a guest polling the PIT (Linux calibrating its TSC) reads a clock that moves by
little. Linux finds a 100.018 MHz processor.

**No local APIC.** CPUID does not claim one, and 64-bit Linux then keeps the 8259 ("APIC: Keep in
PIC mode(8259)") with the PIT as its clock event: QEMU boots the same kernel the same way with
`-cpu qemu64,-apic`. A local APIC and an I/O APIC, with MP or ACPI tables, are the next device step
for kernels that insist on one (an SMP kernel; `CONFIG_X86_X2APIC`).

**CPUID** in system mode: vendor "MIRAGE      " (Linux: "unknown, using generic init"), family 6,
leaf 1 EDX = FPU PSE TSC MSR PAE CX8 PGE CMOV MMX FXSR SSE SSE2 (what an x86-64 kernel requires,
`required-features.h`), 0x80000001 EDX = SYSCALL LM, a brand string, 48/40 address bits. No NX, no
XSAVE, no SSE3 and later: Linux uses FXSAVE and leaves the NX bit alone. MSRs: EFER, STAR, LSTAR,
CSTAR, FMASK, FS/GS base, KERNEL_GS_BASE, TSC, TSC_AUX, APIC base, PAT, SYSENTER; any other is #GP,
which is what Linux's `rdmsr_safe` probes for.

## The test kernel

`tools/x64-sys/kernel.asm` (nasm, committed with its `kernel.bin`): one flat image that QEMU boots
through Multiboot (a 32-bit stub enters long mode) and MIRAGE enters at its 64-bit entry. From there
both run the same code and print what they see on COM1: #UD, #DE, #PF (CR2 and the error code: not
present, write, read-only with CR0.WP, user), #GP (non-canonical, a selector past the GDT, CLI, HLT,
IN and an INT through a DPL 0 gate at CPL 3), INT3, an IST stack, a frame from an RSP that is not
16-aligned, SWAPGS, Accessed/Dirty, INVLPG, a CR3 switch, the same linear code page in two address
spaces and after INVLPG, code run from the upper half, a store into code through another mapping,
FWAIT, MOVNTI, POPF and IF, the PIT's IRQ 0 through the 8259 waking HLT, SYSCALL/SYSRET, IRETQ to
CPL 3 and back. QEMU's transcript (`-cpu qemu64`) is `expected.txt`; `test-x64-sys.mjs` runs the
kernel on both engines and compares every line. It matched from the first run but for one bug
(descriptor reads made at CPL 3 during IRETQ faulted on the GDT's supervisor page) and one missing
rule (a fault while delivering INT n is not a #DF).

Unicorn was not used for system instructions: it runs QEMU's TCG but exposes no IDT delivery, CPL
changes or paging to a single-instruction harness, and its MSR emulation answers 0 to unknown MSRs.
QEMU itself, booting the test kernel and Linux, is the oracle.

## Linux

`tools/x64-linux/build.sh` downloads linux-6.12.120 from kernel.org (sha256 checked) and builds it
in `debian:bookworm-slim` with Debian's x86-64 gcc: x86_64 tinyconfig plus `kernel.config`
(uniprocessor, printk, the 8250 console, initramfs, ELF, /proc, /sys, devtmpfs, tmpfs, futex, epoll,
Unix sockets; no PCI, ACPI, modules, 32-bit emulation, KASLR or mitigations; HZ=100). The initramfs
(`mkcpio.mjs`) is the static busybox of tools/x64-busybox with `init.sh` as /init. Nothing built or
downloaded is committed (`tools/x64-linux/work/`, `out/`).

`PC64.loadLinux` follows the 64-bit boot protocol: vmlinux's PT_LOAD segments at their physical
addresses (16 MiB) and RIP at its entry, `startup_64`, so the bzImage's decompressor is skipped; the
bzImage only gives its setup header to the zero page at 0x7000, with the command line, the initrd at
the top of RAM and an e820 map; RSI points at it.

`tools/test-x64-linux.mjs` boots it (128 MiB, `console=ttyS0`), waits for the shell's prompt and
types eleven commands (uname, arithmetic, ls, /proc, pipes, a file in tmpfs, sha256sum of busybox,
a loop, a child's exit status) one at a time over COM1; the transcript from /init's first line on,
kernel messages removed, must be QEMU's with the same kernel, initramfs and commands (`--capture`,
`-cpu qemu64,-apic`). It is not a gate: without `tools/x64-linux/out/` it says it is skipped.

What it took beyond the test kernel: FWAIT (the kernel's FPU init runs `fwait`; without it the #UD
is caught by an exception-table fixup and the boot goes on, three times). Nothing else: the first
boot reached the prompt.

## Performance: where the boot's time goes

`test-x64-linux.mjs` on Node 26, nothing else running: 38.7 M instructions to the first prompt,
132.6 M in all (sha256sum of busybox's 1.2 MB is a good part of the rest), 1.33 s of guest time.
Both engines take about the same wall time: 9.1 s on rec.js (14.6 M instr/s), 10.2 s on the
interpreter. The boot alone runs at under 6 M instr/s. Self time under rec.js (`--cpu-prof`, the
boot to the prompt):

| function | self |
|---|---:|
| `run` (rec.js's dispatcher) | 32 % |
| generated blocks | 18 % |
| `compile` + `gen` | 20 % |
| `set64` (string ops element by element, before the fix below) | 6 % |
| `invlpg` | 3 % |
| paging.js `r32`/`w32` | 4 % |
| garbage collector | 2 % |

What that says, for the next performance phase:

1. **Upper-half RIPs are heap numbers.** The kernel runs at 0xffffffff81000000, -0x7f000000 as a
   double: outside V8's small integers, so every block returns a boxed RIP and the dispatcher's
   chain checks compare boxed numbers. That, not the block map (274 K lookups in the boot), is the
   dispatcher's 32 %. Keying and returning RIPs relative to a base (or as int32 halves) would keep
   them small integers.
2. **Compiling cold code.** The boot compiles 34 K blocks for 40 M instructions, one per 1,200
   instructions: most kernel init code runs once. An execution count before compiling (the 32-bit
   recompiler's tiering) would leave it to the interpreter.
3. **Dropped code.** 13 K blocks dropped in the boot: 7.3 K kernel blocks by stores into their
   frames (alternatives and jump labels being patched, init memory freed and reused), 5.9 K user
   blocks by CR3 writes (every switch between the shell and its child forgets the lower half).
   Keeping user blocks per address space (keyed by CR3) would keep them across switches.
4. **INVLPG** was 70 K full TLB flushes in the boot (a per-page flush of the fixmap); it now
   empties only the 2 MiB around the page: walks went from 483 K to 38 K. It did not move the wall
   time much: the TLB was not the bottleneck.
5. **REP MOVS/STOS on kernel addresses** went element by element (rec.js's bulk path took
   addresses below 4 GB only); paging.js's `p()` takes any canonical address (`m.wide`): 10.0 s ->
   9.1 s.

User mode is unchanged: FlatMemory and LxMemory are as they were, and the decoder's new cases and
rec.js's `K.SYS` are only seen by system code (tools/bench-x64.mjs: 34.7-34.9 M instr/s before
and after, alternated three times).
