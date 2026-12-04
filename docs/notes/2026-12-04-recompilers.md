# The two recompilers compared: what rec.js's techniques would do for the 32-bit one (2026-12-04)

## Symptom

`src/cpu64/rec.js` runs tools/x64-elf's sha256 (37.6 M instructions) in 172-179 ms, about 214 M
instructions a second; the 32-bit recompiler (`src/recompiler.js`) runs the same C source built for
i386 (43.8 M instructions) in about 265 ms, about 165 M a second. rec.js got there in four steps
([x86-64.md](x86-64.md#stage-6-closer-to-the-32-bit-recompiler)): instructions translated instead
of interpreted, SSE translated, CMP/TEST fused into the Jcc/SETcc/CMOVcc that reads them, flag
liveness across blocks. The question: would the same techniques speed up the 32-bit core?

Measured on the M1, Node 26.13.1, headless. Other agents were running on the machine throughout
(load average 2.3 to 8.7, given with each table); every comparison alternates the builds three times.

## The two side by side

| | `src/recompiler.js` (32-bit) | `src/cpu64/rec.js` (x86-64, user mode) |
|---|---|---|
| Input | x86 bytes, decoded and emitted in one pass (no op records) | decode.js's op records, the interpreter's |
| Flags | eager, in `cpu.flags`; setters called from the block (`setAdd32`, `setSub16`, … branch-free at 8/16/32 bits); Jcc/SETcc/CMOVcc test bits of `cpu.flags` inline | eager, a local `F`; `alu.js` when the flags are live, the bare result when dead |
| Dead-flag elimination | within the block only: every flag live at the block's end and at every side exit | within the block, and across blocks: the block's live-out is its successors' `liveIn` (Jcc both ways, JMP/CALL target, fall-through); RET and indirect exits keep all |
| Compare and branch | not fused: the setter writes `cpu.flags`, the branch reads it | fused: the condition from the setter's operands; the setter's flags only if read later |
| Registers in locals | yes, `localRegs` (`$r0-$r7`, written back in a `finally`, around helpers that may see them) | yes, `L0..L15`/`H0..H15` |
| Block | up to 192 instructions; under paging side exits, skips of 64 bytes, inner loops, self-loops, up to four followed JMP/CALL; without paging the same chaining, exact (boundaries keep the dispatcher's timing), up to 4 × 192 | a basic block, up to 64 ops, ending at the first control transfer; a self-loop |
| Dispatch | `run`: interrupt and event checks, `blockPages[lin >>> 12][…]`, a call | a `Map` lookup, or one of the two exits the previous block remembers; a call |
| Cold code | every block translated on its first run, no cheaper tier: 3.1-3.7 KB of JavaScript a block, 21-25 instructions (sha256, sort, malloc) | translated on its first run too; the interpreter is a fallback, not a tier |
| Left to helpers | the flag setters; CL shifts, RCL/RCR; before this note ROL/ROR and MUL/IMUL r/m32 (BigInt) and IMUL Gv,Ev; DIV/IDIV (BigInt at 32 bits); most SSE (`cpu.sse`); FIST (`toInt`); x87 control | `alu.js` for live flags, `mulU32`/`mulS64`…, the interpreter for the rest |

The structural difference that matters: rec.js's blocks are basic blocks, so its exits are few and
known, and its liveness can follow them. The 32-bit blocks are long and have many exits (side exits,
followed calls, boundaries where an interrupt may be delivered), and every one of them keeps every flag.

## Where the time goes

### sha256: the gap was a short run, not the recompiler

The same sha256.c with a 2 MiB buffer instead of 256 KiB (`sha256big`, 8x the work), each engine,
alternated (load average 2.3-3.0):

| | sha256 | sha256big |
|---|---|---|
| rec.js, x86-64 (whole `runElf64`) | 37.6 M in 206, 211, 219 ms | 299.9 M in 798, 748, 759 ms |
| 32-bit recompiler, i386 (`MIRAGE_LXSTATS` run loop) | 43.8 M in 0.27, 0.27, 0.26 s | 350.0 M in 0.80, 0.80, 0.81 s |

At 8x the work the two take the same time; what separated them on sha256 was a fixed cost.
`--cpu-prof` of the i386 sha256 (whole process, 381 ms): generated blocks 24.4 %, `pageDirectory`
14.2 % (54 ms: two `Array.from({ length: 1 << 20 })`), `translate` 12.6 %, `run` 7.7 %,
`setShiftResult` 4.6 %, `ror` 2.6 %, `mul32` 2.3 %.

sha256big (987 ms): generated blocks 33.7 %, `setShiftResult` 14.6 %, `mul32` 7.1 %, `ror` 6.6 %,
`translate` 5.8 %, `pageDirectory` 5.6 %, `rol` 3.8 %, `run` 3.5 %, `setSub32` 3.5 %, `imul16x`
1.3 %, `setMul` 0.8 %. By caller, `setShiftResult` was 73.8 ms from `setMul`, 36.4 from `rol`, 33.0
from `ror`: the rotates (`rol` + `ror` + their `setShiftResult`) 171.6 ms, 17.4 %; the multiplies
(`mul32` with BigInt, `imul16x`, `setMul` and its `setShiftResult`) 164.6 ms, 16.7 %. The
dispatcher, rec.js's largest cost (30 %), is 3.5 % here: 2,528 instructions a dispatch.

### DOS

`tools/bench.js tube` (14.2 s profiled): generated blocks 48.2 %, `run` 14.6 %, `toInt` (FIST) 8.8 %,
`invalidate` (the SMC barrier) 7.7 %, `w16` 3.5 %, `setShiftResult` 2.2 %, `_dirty` 1.7 %, `setSub`
1.6 %, `ftrigCC` 1.5 %, `setSub16` 1.5 %, `setLogic8` 0.9 %, `setSub8` 0.5 %. The other five bench
workloads together (39.2 s): generated 41.6 %, `status1` (a port polled in a retrace wait) 23.1 %,
`run` 7.2 %, `setShiftResult` 6.4 %, `setSub16` 4.4 %, `setSub` 2.0 %, `idiv16` 1.2 %, `imul16x`
0.9 %, `setMul` 0.7 %.

## Each rec.js technique, for the 32-bit core

### 1. Instructions translated instead of interpreted

The 32-bit core interprets nothing, but it leaves some instructions to helpers, and that is the
same cost: a call, flags always computed, and for a helper that writes registers, the block's
registers written back and reloaded around it. On sha256 the rotates and the multiplies were a
third of the time. **Yes; prototyped (below).** Left: CL shifts, RCL/RCR, DIV/IDIV r/m32 (BigInt),
`setSub`/`setAdd` generic for NEG and 8/16-bit INC/DEC (2.0 % of the DOS mix), `setShiftResult`
generic for the inline 8/16-bit shifts with live flags (6.4 % of the DOS mix), FIST's `toInt` (8.8 %
of tube). Not prototyped; the profile figures are their ceiling.

### 2. SSE translated

Most SSE goes through `cpu.sse(op, …)`; moves, MOVD and PMOVMSKB are inline. **Not measured:**
none of the workloads here uses SSE (musl-gcc -O2 for i386 emits none; the DOS intros predate it).
Quake II and Win32 programs would be where to look.

### 3 and 4. Fusion, and flag liveness across blocks

rec.js found fusion alone gained nothing (its compares sat at block ends whose flags were all live)
and the two together 15 %. To size them here without building them, the strip pass was instrumented
(a temporary patch, not committed): for each flag setter that survives, is it live only because of
an exit (it would be stripped if every successor wrote the flags before reading them, an upper bound
for liveness), or only because of the Jcc that reads it (stripped with fusion and liveness)? Counts
of setter calls executed (`bench.js` workloads: 5 warm-up and 20 measured frames):

| workload | instructions | setter calls run | live only for an exit | more with fusion too |
|---|---:|---:|---:|---:|
| sha256big (i386) | 350.0 M | 27,341,506 | 195 (0.0 %) | 6,139,170 (22.5 %) |
| sort (i386) | 8.7 M | 1,369,169 | 2,597 (0.2 %) | 496,528 (36.3 %) |
| malloc (i386) | 14.8 M | 3,052,213 | 30,333 (1.0 %) | 1,866,619 (61.2 %) |
| tube | 572.0 M | 41,131,192 | 18,284,721 (44.5 %) | 22,616,919 (55.0 %) |
| plasma13 | 737.4 M | 49,999,294 | 0 | 49,857,429 (99.7 %) |
| xormunch | 160.6 M | 50,860,114 | 1,726,976 (3.4 %) | 49,129,765 (96.6 %) |
| kaneda | 308.9 M | 86,064,077 | 9,607,155 (11.2 %) | 49,557,580 (57.6 %) |
| lattice | 639.3 M | 2,280,375 | 196,608 (8.6 %) | 1,952,635 (85.6 %) |
| puls | 231.4 M | 56,156,251 | 347,539 (0.6 %) | 48,269,238 (86.0 %) |

What one setter call costs, from `MIRAGE_NOSTRIP=1` (no elimination) against the default, alternated
three times (load average 8.7): sha256big 0.80, 0.80, 0.81 s against 1.78, 1.78, 1.77 s for
157,203,681 more calls (184,544,992 against 27,341,506): 6.2 ns a call. tube 106.71, 106.68,
106.29 ms a frame against 123.85, 124.14, 124.60 for 2.08 M more calls a frame: 8.5 ns a call.

So, as a ceiling (the counts and the per-call cost are measured, their product is not, and it
leaves out the comparison a fused branch does instead): on sha256big 6.14 M calls, about 38 ms of
800; on tube 1.64 M calls a frame, about 14 ms of 106. **Liveness alone would do almost nothing on
the Linux programs** (0.0-1.0 % of the calls): their compares feed the branch that ends the block.
On the DOS intros it is larger, and fusion is what makes it so.

**Not prototyped.** What it would take here, and the risks:

- **A successor's liveIn.** rec.js scans the successor's op records. The 32-bit core has no records:
  it would need a second decoder (lengths, prefixes, ModR/M, 16- and 32-bit forms) with a def/use
  table, where a missing reader is a silent wrong flag, or a successor's translation consulted
  (its own backward pass ends with exactly its liveIn) with the dependency recorded.
- **Self-modifying code.** The scanned successor bytes must evict the predecessor when written, which
  in this core means widening the block's byte range (as followed jumps do), and so more evictions,
  more `smcSelf` aborts, different SMC heat for the intros that write next to their code.
- **Interrupts between blocks** (and at every boundary of a chained DOS block): the pushed FLAGS
  would hold stale dead bits. A handler that reads its frame's flags would see them; the golden
  intros would have to be checked frame by frame, not just re-blessed.
- **Exits that are not known**: RET, indirect jumps, far transfers, INT, the dispatcher's own exits
  (budget, TF, halted) keep everything, as rec.js does for RET.
- **Real mode and the 16-bit wrap**: a successor at IP + n wraps at 64 KiB in a 16-bit code segment.
- Segments and the flat/real guards do not touch flags.
- Fusion needs each condition derived from operands for every setter kind and size (rec.js's
  `fusedCond`, 9 kinds by 4 sizes, found a bug in the 8-bit immediate form when it was tested).

Reading the code for this found one existing gap of the same kind: a RET inside a followed call whose
return address is not the expected one leaves as a side exit without marking the flags live
(`retFollowed`), so a flag the expected continuation overwrites may have been stripped. Not tested.

### What rec.js has that the 32-bit core already does better

Dispatch and block formation: the 32-bit blocks are longer (side exits, skips, inner loops, followed
calls, exact chaining in real mode), so the dispatcher is 3.5 % of sha256big against rec.js's 30 %.
Registers in locals: both. Nothing to take back from rec.js there; rec.js could take its chaining.

## Prototypes

Two commits on this branch.

**acb82dd, the block directory filled.** Not a rec.js technique, but the larger part of the sha256
gap: `new Array(1 << 20).fill(undefined)` (1.6-1.8 ms, fast elements) instead of `Array.from`
(26 ms). Process wall time, three alternated runs, load average 6.3-6.6:

| | before | after |
|---|---|---|
| sha256 | 0.409, 0.413, 0.429 s | 0.348, 0.349, 0.394 s |
| sort | 0.410, 0.479, 0.554 s | 0.348, 0.352, 0.362 s |
| malloc | 0.449, 0.498, 0.514 s | 0.409, 0.422, 0.438 s |
| fuzz-flags.js, a program | 62 ms (1,000 in 62.1 s) | 9.7 ms (2,000 in 19.3 s) |

**cc53f25, ROL/ROR by an immediate and the 32-bit multiplies inline** (technique 1). Run loop
(`MIRAGE_LXSTATS`), three alternated runs:

| | before | after |
|---|---|---|
| sha256 (43.8 M) | 0.27, 0.28, 0.29 s | 0.21, 0.22, 0.25 s |
| sha256big (350.0 M) | 0.81, 0.87, 0.88 s | 0.42, 0.42, 0.49 s |
| sort, malloc | 0.27-0.37, 0.32-0.35 s | 0.27-0.31, 0.32-0.34 s |

sha256big's profile after both (493 ms, was 987): generated blocks 52.6 %, `translate` 10.2 %, `run`
7.2 %, `setSub32` 6.5 %; the rotate and multiply helpers and `pageDirectory` are gone. At the same
work, sha256big now takes 0.42-0.49 s on i386 against rec.js's 0.75-0.80 s on x86-64.

DOS, `tools/bench.js` p50 ms a frame, three alternated runs (load average 4.9-6.3):

| | before | after |
|---|---|---|
| tube | 106.88, 105.37, 105.28 | 107.62, 105.93, 106.42 |
| plasma13 | 39.92, 39.45, 39.36 | 39.76, 39.37, 39.29 |
| xormunch | 101.33, 95.51, 94.89 | 95.66, 95.43, 96.57 |
| kaneda | 63.57, 57.23, 57.35 | 45.18, 45.57, 45.76 |
| lattice | 69.33, 68.94, 70.11 | 69.33, 70.31, 71.13 |
| puls | 51.13, 50.54, 51.59 | 48.59, 48.78, 48.49 |

tube, plasma13, xormunch and lattice translate to the same JavaScript before and after (every
translation of 40 frames compared); their differences are the runs' spread. tube's profile, old and
new, has the same functions in the same shares (generated 48.2/48.8 %, `run` 14.6/14.4 %, `toInt`
9.0/8.9 %). kaneda and puls have 6 and 8 blocks that changed.

Gates: test.js 1083/1083 (with PRISM; in this worktree the 5 PRISM tests cannot load the
uninitialised submodule), test-dos-api 304/304, golden 44 ok, test-x64-uc all green, test-x64-elf
33/33, fuzz-flags 20,000 programs, conformance386 42,931/42,931 on the changed opcodes. The new test
fails on the code before (the helpers are still called) and caught 16 of 16 hand mutations.

## Recommendation

1. Keep translating what the 32-bit core leaves to helpers, by profile: CL shifts and the generic
   8/16-bit flag setters (`setShiftResult`, `setSub`: 8.4 % of the DOS mix), FIST's `toInt` (8.8 % of
   tube), DIV/IDIV r/m32 without BigInt. Cheap, local, and checkable against the helpers and the
   80386 vectors as here.
2. Fusion with cross-block liveness: worth it for the DOS intros (up to 99.7 % of their setter calls,
   a ceiling of about 13 % of tube's frame), nearly worthless for the Linux programs measured. It is
   the risky one: a second decoder or a dependency between translations, SMC ranges, and interrupt
   frames. If tried, under paging first (no exact timing to keep), with `MIRAGE_NOSTRIP`-style
   switch and fuzz-flags extended to multi-block programs.
3. SSE: measure on a program that uses it before deciding.
4. Cold code (the esbuild Go binary in OASIS's npm install: 7,494 translations in 1,356 ms of host
   time, one run in Chrome, measured outside this note): both recompilers translate on first execution. A cheaper first tier, smaller source (150 bytes of JavaScript an
   instruction here) or several blocks in one `Function` are the directions; none measured here.
