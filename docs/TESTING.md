# MIRAGE — Testing

What is checked, against what, and how to run it. Every tool is a Node script in `tools/` that
drives the engine headless; `tools/harness.mjs` composes the machine the way the browser does. The
history of how each tool came about is in [notes/testing-log.md](notes/testing-log.md).

## The gates

Run before every change to code or tools (documentation-only changes are exempt):

```bash
node tools/test.js              # must be all green
node tools/test-dos-api.js      # must be all green
node tools/golden.js check      # must report 0 mismatch
```

`npm run test:all` runs these and the suites below that need nothing outside the repository; it is
what continuous integration runs.

| Tool | What it checks |
|---|---|
| `test.js` | The unit suite: the recompiler, the CPU, the devices, the BIOS and the probes' expected answers, some 740 checks. Every check was written to fail when its fix is reverted. Its Linux programs are often too small to be compiled: after a change to the recompiler, run it with `MIRAGE_NOCOLD=1` as well. |
| `golden.js check` | The **golden** test: 44 programs run for a fixed number of cycles, and a fingerprint of what they leave — video mode, framebuffer, palette, planes, text, any fault — is compared with `tools/golden-baseline.json`. The only gate that sees a bug spanning several instructions, such as a flag computed by one and read by another. 39 of the programs are third-party files that are not in the repository; on a fresh clone they are skipped. `golden.js capture <file>` re-records one fingerprint: only after looking at the new picture and deciding it is right. |
| `test-bionic.mjs` | The Android libc made in JavaScript (`src/android/bionic.js`) against Android's own, 5,800 calls with the same arguments and memory; `--capture` asks the real one again, in Docker. `test.js` runs it. |
| `test-dalvik.mjs` | An Android game's Java as MIRAGE runs it (`src/android/dalvik.js`) against a Java machine: 14,000 lines said by three programs (`tools/android/dalvik/Cases.java`, `Library.java` and, for a phone with Java 8's library, `Modern.java`), compiled for Android by Google's D8; `--capture` makes them again (a JDK, D8). `test.js` runs it. |
| `test-sql.mjs` | The databases of Android's applications (`src/android/sql.js`) against SQLite's own answers to 180 statements, and a file it wrote; `--capture` asks Node's SQLite again. `test.js` runs it. |
| `test-gles1.mjs` | OpenGL ES 1.1 as Android games see it (`src/android/gles1.js` on PRISM's gl.js) against Mesa's, 28 scenes drawn by one library on both; `--capture` draws them with Mesa again, in Docker. `test.js` runs it. |
| `test-x86-uc.mjs` | Single instructions against expectations captured from Unicorn, including generated cases that walk the ModRM, SIB and prefix grid (`tools/x86-gen.mjs`). |
| `test-x64-uc.mjs` | The x86-64 CPU (`src/cpu64/`, not yet in any machine) against expectations captured from Unicorn in 64-bit mode and from Rosetta 2 (`tools/rosetta-capture64.c`, `--capture-rosetta`), with a three-way agreement report: hand cases (`tools/x64-cases.mjs`), a generated REX/ModRM/SIB/RIP-relative/prefix grid (`tools/x64-gen.mjs`), and generated SSE/SSE2 cases with NaN, ±0, ±∞ and denormal operands (`tools/x64-gen-sse.mjs`), generated MMX cases (`tools/x64-gen-mmx.mjs`), generated x87 cases on 80-bit stacks under every precision and rounding control (`tools/x64-gen-x87.mjs`; `UC_X87_RULES` lists where QEMU 5.0's x87 is wrong, each still checked with Rosetta), generated and hand SSE3/SSSE3/SSE4.1 cases (`tools/x64-gen-sse4.mjs`, stage 13; `UC_SSE4_RULES` the same for QEMU's errors there), in the exact x87 model; every case again on the recompiler (`src/cpu64/rec.js`), alone and with its flags dead, which must end as the interpreter does, plus oracle-free hand cases for the recompiler (`tools/x64-rec-cases.mjs`: REP over pages, SSE stores over their own block, the flag-fusion matrix, cross-block flag liveness, CPUID), run on both engines with the interpreter as reference; then the x87 cases with double operands again in the double model against Rosetta, within one double ulp or under a named `DBL_DEVIATIONS` entry. See docs/notes/x86-64.md. |
| `f80-vectors.mjs` | `src/f80.js`, the 80-bit soft-float of both CPUs' exact x87 mode, against Berkeley SoftFloat 3e: a committed sample of TestFloat 3e vectors (`tools/f80-vectors.txt`). `--gen <testfloat_gen>` reruns the full level-1 sweep (2,587,200 cases) and rewrites the sample; SoftFloat and TestFloat are not in the tree (docs/notes/x86-64.md). |
| `test-fpu-exact.mjs` | First, that a default 32-bit `Machine` loads none of `src/cpu64/`, `f80.js`, `fpu-exact.js` (a module-load hook). Then the 32-bit core's opt-in exact mode (`src/fpu-exact.js`, `x87: 'exact'`, needs `MIRAGE_NOFPUINLINE=1`, which it sets) against cpu64's exact x87, on every x87 case of `test-x64-uc.mjs`: registers, TOP, tags, FSW, FCW, EFLAGS, AX and memory. |
| `test-x64-busybox.mjs` | A static x86-64 busybox 1.36.1 (`tools/x64-busybox`, GPL-2.0, rebuilt by `build.sh` in the oracle image) on both cpu64 engines: applets (echo, cat, ls -l, wc, sort, sed, awk, grep, sha256sum, md5sum, tr, head, tail, expr, printf, seq, cut, find, basename, dirname, true, false) and `sh -c` scripts (fork, execve, wait4, pipes, dup2, signals, EINTR, the clock when every process waits, preemption), stdout and exit status against the same binary in the amd64 Alpine container (`--capture`, Docker; `ls -l` dates normalised). No Docker needed for the gate. |
| `test-x64-elf.mjs` | x86-64 Linux programs: static ones (`tools/x64-elf/src`, built with Alpine's gcc and musl, binaries committed; among them the clock and scheduler, file-mapped and anonymous code, and seven thread programs) and dynamic ones (`tools/x64-dyn`: hello, dlopen of a small `.so`, the thread programs again, loaded by Alpine's `ld-musl-x86_64.so.1`, MIT, copied from the image by `--build`) on cpu64 over MIRAGE-LINUX's system calls (`src/cpu64/linux64.js`): stdout and exit status against the same binaries in an amd64 Alpine container (`--capture`, Docker; under Rosetta on a Mac), and each program's system call sequence, MIRAGE's own reviewed and locked (`--lock`) since strace cannot run under Rosetta (not for the thread programs, whose order depends on where a quantum ends). Each program runs on both engines (interpreter and `rec.js`), then in lockstep, the two compared at every block exit. The floats program runs in both x87 models: exact against Linux, double against its locked `stdoutDouble` (musl formats through `long double`). No Docker needed for the gate. glibc (stage 8): the same programs and `tools/x64-glibc/src` (stdio, string functions, locales, posix_spawn/system/popen, libm) built against Debian bookworm's glibc 2.36, and Debian's own coreutils and dash, against a `debian:bookworm-slim` container (`mirage-oracle-glibc`); Debian's files are never committed: `--build-glibc` (Docker) puts them in the gitignored `x64-glibc/bin` and `root`, and without them those cases are skipped with a note; among `x64-glibc/src`, faults (si_code and si_addr, the alternate stack), waitid, edge-triggered epoll and madvise. Go (stage 9): eight static Go 1.25 programs of the standard library (`tools/x64-go/src`: goroutines over threads, timers, SIGURG preemption and faults turned into panics, maps and fmt, os/exec, a net/http server and client on 127.0.0.1, the garbage collector) built by `--build-go` in the official golang image into the gitignored `x64-go/bin`, against the same binaries in that image; skipped with a note when not built. `--only=<prefix>` runs (or captures) some cases. |
| `test-win64.mjs` | 64-bit Windows programs (docs/notes/win64.md): `tools/win64/src/*.c`, built by `tools/win64/build.sh` (clang's x86-64 COFF objects, linked by our own `tools/win64/link.mjs`; the `.exe` files committed), loaded by `src/win64` at 140000000h and moved below 4 GB, run on cpu64's interpreter and recompiler with MIRAGE-WIN32's kernel32: stdout and exit code. The same sources built for i386 run on MIRAGE-WIN32 and must print the same. MinGW-built programs (`tools/win64/build-mingw.sh`, Docker `mirage-mingw`) at both widths, one with its own DLLs (mapped, moved, DllMain before the entry point, LoadLibrary). Also a COFF object made by the test, through the linker. Needs no compiler. |
| `test-win64-busybox.mjs` | busybox-w32's 64-bit build against its 32-bit build, 41 commands (text tools, `sh -c` scripts), on both cpu64 engines; some with an absolute expectation. Needs the local, uncommitted `tools/win64/targets/busybox64.exe` and `busybox.exe`; skipped without them. |
| `win64/chocolate-doom64.mjs` | Chocolate Doom 3.1.0's 64-bit build (MinGW, SDL2, Direct3D 9, DirectSound) on MIRAGE-WIN64, `-timedemo demo1` to the end: DOS DOOM 1.9's frames frame for frame (`tools/win32/chocolate-doom-frames.json`, as the 32-bit build), vanilla's tic count, sound heard. About 3 minutes. `--frames=N`, `--engine=interp`. Needs the local, uncommitted `games/chocolate-doom/win64` and `games/DOOM/DOOM1.WAD`; skipped without them. |
| `linux/x11-hle.mjs` | X programs on libX11/libXext (and libGL with GLX) made in JavaScript (`src/hle/x11.js`, PRISM's x11.js and glx.js), no X server: id's X DOOM (`linux/doom-x11`, a 350-tic demo of its own under `-timedemo`) and Quake II's `ref_softx.so` (`linux/quake2-x11-1998`, its demo at `fixedtime 100`), every frame against the same binary's on XFree86 3.3 on the Cirrus (the window's palette indices in the framebuffer); Quake II's `ref_glx.so` against `ref_gl.so` on fxMesa, 100 frames on gl.js's software rasteriser. And Debian 1.3's own clients (`linux/xcontrib-1997`) against the server: `xmodmap` (the keymap, the same text), `xev` (27 keys and mouse moves, the events it prints, and the HLE run idle while it waits), `ico` (drawn with requests, compared in colours). Prints the instructions to the first frame and per frame. About 12 minutes. `--hle`, `--frames=N`, `--shots=DIR`. Needs the images' layers in the OASIS cache; skipped without them. |
| `win32/opentyrian.mjs` | OpenTyrian's Windows build with Tyrian 2.1's freeware data on MIRAGE-WIN32, its SDL2.dll in x86: 1200 frames (the title, then the demo the game plays by itself), each held to `tools/win32/opentyrian-frames.json` (`--capture` writes it), sound heard. About 2 minutes. `--shots=DIR` saves frames as PNGs. Needs the local, uncommitted `games/opentyrian/win32` and `games/tyrian21/tyrian21`; skipped without them. |
| `win64/opentyrian64.mjs` | OpenTyrian's 64-bit Windows build (MSVC, its SDL2.dll x86-64) on MIRAGE-WIN64: the same 1200 frames, held to `tools/win32/opentyrian-frames.json` (the 32-bit build's), sound heard. About 2 minutes. `--frames=N`, `--engine=interp`, `--shots=DIR`. Needs the local, uncommitted `games/opentyrian/win64` and `games/tyrian21/tyrian21`; skipped without them. |
| `test-x64-sys.mjs` | cpu64's system mode (docs/notes/x86-64-system.md). The paged memory (`src/cpu64/paging.js`): hand-built page tables walked (4 KiB/2 MiB/1 GiB pages, the upper half, Accessed/Dirty, every #PF error code, #GP on a non-canonical address, CR0.WP, a stale TLB entry until a flush), a seeded sweep of random accesses on a scrambled mapping against FlatMemory, code marks by frame, a device page, and both engines running one program over it at a user and an upper-half address. Then `tools/x64-sys/kernel.asm` (committed with `kernel.bin`), a long-mode test kernel, on the 64-bit PC (`src/cpu64/pc64.js`) with each engine: its serial transcript (exceptions and their frames, #PF codes and CR2, IST, SYSCALL/SYSRET, IRETQ to CPL 3, faults at CPL 3, SWAPGS, INVLPG, CR3, SMC through another mapping, the PIT's IRQ waking HLT) must be QEMU's (`expected.txt`; `--capture` reruns QEMU, `--build` reassembles with nasm). Needs neither. |
| `test-x64-linux.mjs` | Not a gate (needs a locally built kernel). Linux 6.12 (`tools/x64-linux/build.sh`: kernel.org source, Docker, gitignored `out/`) booted through the 64-bit boot protocol on the 64-bit PC to busybox's shell, eleven commands typed over COM1; the transcript must be QEMU's with the same kernel (`tools/x64-linux/expected.txt`, `--capture`). Prints the instructions to the first prompt and the speed; `--engine=interp` for the interpreter. Skipped, with a note, when the kernel is absent. |
| `bench64.mjs` | The speed of 64-bit programs, the working tree against a commit (HEAD): a shell, Perl, Python, Ruby, PHP, Node, Go, Rust and .NET from the images on the machine (.NET's is built by `bench64-dotnet/Dockerfile`), and a C program for macOS, the start and the work timed apart, the sides alternated. Fails past 10 % on one part or 3 % over all, or when a program prints other than in Docker. Two to three minutes, nothing else running; run it for any change of `src/cpu64/`. |
| `bench32.mjs` | The speed of 32-bit programs on MIRAGE-LINUX and MIRAGE-WIN32, the working tree against a commit (HEAD): a shell, Perl, Python, Ruby and PHP, gcc, a C program (`bench32.c`), Quake II and WinQuake, from the images on the machine; one without its own is skipped. Start and work apart, both sides alternating. |
| `test-x64-docker.mjs` | Docker's amd64 images on MIRAGE-LINUX, as `oasis run` starts them (a `dockerLocal` layer: `docker image save` of the local Docker's image, laid out in `~/.cache/oasis`; `enableLinux64`, the recompiler): Alpine's ash and busybox applets and apk, Debian's bash, dash and coreutils, golang's go and gofmt, from the images' own files, stdout and exit status against `docker run --platform linux/amd64` of the same image (`--capture`); both shells interactive on the console, waiting for each line (checked by themselves). Images the local Docker lacks are skipped with a note; nothing of theirs is committed. `--bench`: the same shell work against OASIS's i386 images of the same distributions (when cached), one process per run, medians of three. |
| `test-macos.mjs` | x86-64 macOS command-line programs (Mach-O) on cpu64 with the HLE libSystem of `src/macos` (docs/notes/macos.md): our C programs (`tools/macos/src`: hello, argv and the environment, the printf family with exact floats, malloc, string.h and conversions, files and stdio, qsort and time and setjmp, fork/exec/wait/pipes and signals, pthreads and thread-local variables, loops clang vectorizes with SSSE3/SSE4.1 (`vec`, also built for SSE2); built for clang's default target (a Penryn); one built twice, for macOS 15 with chained fixups and for 10.13 with LC_DYLD_INFO), built by the host's `clang -arch x86_64` (`--build`) and committed, against the same binaries run on this Mac under Rosetta 2 (`--capture`): stdout and exit status, on both engines and in lockstep. Needs no Mac for the gate. `tools/macos/run.mjs` runs one by hand. |
| `test-acpi.mjs` | ACPI on the 32-bit PC (`src/acpi.js`, docs/notes/2026-12-06-acpi.md): the tables at six machine sizes (checksums, inside their E820-reserved 64 KiB, the DSDT walked to its end, PCI0's memory window), the DSDT through `iasl -d` and back (Debian's acpica-tools in Docker, `sh tools/acpi-iasl.sh --build`; skipped without the image), and `tools/acpidump.asm` on MIRAGE (nasm; the PM timer over 18 BIOS ticks is 18 x 65536 x 3 counts exactly). `--boot` adds the systems, each skipped without its image: Linux 5.4 (TinyCore 11) lists the tables, enables the interpreter with no ACPI error, routes through the links, runs the acpi_pm clocksource and powers off at `poweroff -f` (busybox as init, on COM1); ReactOS 0.4.15 reaches its desktop. A few minutes each. |
| `test-dos.js`, `test-gfx.js`, `test-demos.js` | DOS end to end (a program loads and prints); mode 13h drawing; the assembled demos in `demos/` render and animate. |
| `test-dos-api.js` | The DOS and BIOS services against expected results. A gate since 2026-10-11: outside them, six checks had failed unnoticed, one a real BIOS bug. |

## CPU references

| Tool | Reference |
|---|---|
| `conformance.js` | SingleStepTests 8088 vectors, 10,000 cases per opcode, fetched into `tools/sst/` on first use. `MIRAGE_CPU=386` runs the 386 profile on them, skipping the cases where the generations differ. |
| `conformance386.mjs` | SingleStepTests 80386 real-mode vectors (`tools/sst386/`). |
| `run-test386.mjs` | test386.asm, a self-checking 386 tester run as the BIOS ROM; the last POST code is the diagnostic. Build it from github.com/barotto/test386.asm into `boot/test386.bin`; it is also a golden entry and must reach POST FFh. |
| `fuzz-flags.js` | Random programs with and without dead-flag elimination: identical results required. |
| `fuzz-cold.js` | The interpreter of cold 32-bit code (`src/cold.js`) against the recompiler: random instructions one at a time, then random programs (faults, loops, code that rewrites itself) interpreted, compiled and compiled once warm. `test.js` runs a slice from a fixed seed. Over many seeds, a rare program still differs: a store that turns a later instruction of its own block into one that reads flags, which the dead-flag pass has never followed. |
| `fuzz-region.js` | Random programs through the second tier and through single steps: identical results required. |
| `cosim/` | Runs the same window of a real program in MIRAGE and in Unicorn, instruction by instruction, to find the first divergence. |

## Machine references

The rule: behaviour changes when independent implementations agree ([DEVICES.md](DEVICES.md#the-machine-a-guest-sees)).

**Probes.** `tools/*.asm` are small boot programs that print, on COM1, what the machine answers:
PCI configuration (`pcidump`), the ACPI tables and PM ports (`acpidump`, compared by `acpi-compare.mjs`), the ATAPI drive (`atapiprobe`), a CD boot (`cdboot`), VBE modes
(`vbemodes`, `vbeprobe`), DISPI (`dispiprobe`), the UART (`uartprobe`), the CMOS (`cmosdump`), INT 10h
in graphics modes (`int10gfx`), CMPXCHG8B (`cx8probe`), and others. Each file's header gives the
commands. The same image runs under QEMU (`-serial file:…`, `-device isa-debug-exit,iobase=0xf4`) and
under MIRAGE (`tools/v86/serialboot.mjs`, `MIRAGE_SERIAL=1`), and the two outputs are compared line
by line. Where a probe's answer settled a behaviour, `test.js` has a check with the same values.

| Tool | Reference |
|---|---|
| `int10-oracle.mjs`, `vga-rom.mjs` | INT 10h against a real VGA BIOS ROM run inside MIRAGE, call by call. |
| `dos-oracle.mjs` | INT 21h answers recorded from a real DOS kernel booted on MIRAGE's BIOS. |
| `dbx-oracle.mjs` | The sequence of file and video events of a program, against DOSBox-X's debug log. |
| `dosdiff.js`, `egaref.mjs` + `shot.mjs` | A program's picture against DOSBox-X's at the same timer count; `DDCYCLES="fixed 3323"` runs DOSBox-X at MIRAGE's instruction rate, for CPU-bound programs. |
| `record-audio.mjs` | What a program sounds like, as a WAV, over machine seconds; prints the level of each second. |
| `opl-compare.mjs` | `src/opl.js` against Nuked-OPL3 sample for sample: a program's OPL writes are logged at their sample positions and rendered by both (`tools/nuked-render.c`, built outside the repository: Nuked is LGPL). |
| `audio-compare.mjs` | Two recordings of the same program (ours and a reference's: DOSBox-X through SDL's disk audio driver, or QEMU's `-audiodev wav`), cut at their silences and compared section by section: duration, level, pitch, spectral centroid, L/R, envelope correlation. |
| `qemu-shot.mjs` | A protected-mode program's picture captured from QEMU, from outside the guest. |
| `chrome-perf.mjs` | A page as Chrome runs it — headless, over the DevTools protocol: guest instructions, frames and main-thread load each second, a JS profile, keys to press, a screenshot. The app's own browser pane is hidden and gets no animation frames, so it cannot measure the player. |
| `dbx-shot.mjs` | The frames DOSBox-X's VGA displays (`DX-CAPTURE /V`, decoded by `zmbv.mjs` from PRISM): what the card shows, CRTC display end and blanking included, not what memory holds. QEMU ignores horizontal blanking (Helium: 288 pixels there, 252 on DOSBox-X). |
| `node/check.mjs` | scripts on MIRAGE's HLE node (src/node) against Node itself (`node/scripts.mjs`): what they print (stderr too where a script asks), their status, the files they leave; `NODE_ASYNC=1` takes the machine's side as a page does. `--record` writes Node's answers to `node/expected.json`, which `test.js` holds both modes to. |
| `npm-corpus.mjs` | Not a gate (needs the OASIS server, Chrome and npm's registry). Well-known npm packages, each with a small example (`npm-corpus/cases.mjs`: cowsay to webpack, jest and vitest), installed by npm and run in OASIS Live in headless Chrome, as a visitor runs them; what they print and their status against the host's Node and npm (`--record` -> `npm-corpus/expected.json`). Writes the table docs/npm-corpus.md; `--show name` puts both outputs side by side. |
| `wasi/check.mjs` | WASI programs on MIRAGE-LINUX against Node's own WASI (`node:wasi`), or wasmtime with `WASMTIME=<binary>`: what they print, their status, the files they leave. `wasi/programs.mjs`'s are assembled by `wasi/wasm.mjs`; with `WASI_SDK=<dir>`, the C ones of `wasi/c` are built by wasi-sdk's clang. `MIRAGE_WASITRACE=1` on `linux/run.mjs` lists a module's calls. |
| `v86/qemudiff.mjs` | A boot image's screen under MIRAGE against QEMU's, pixel by pixel. |
| `v86/compare3.mjs` | Time to the arrival screen under QEMU, v86 and MIRAGE. |
| `v86/v86shot.mjs` | v86 itself, headless, with screenshots and keystrokes. Needs v86 installed in `V86_DIR`. |

## Running systems and programs

| Tool | Use |
|---|---|
| `v86/bootshot.mjs <image> <seconds> <outdir>` | Boot a disk image or an ISO, screenshot every `STEP` guest seconds. `MEM`, `MIRAGE_CPU`, `MIRAGE_PCI`, `MIRAGE_SERIAL` (COM1 to `serial.txt`), `CDROM`, `ENTER`. |
| `v86/typeboot.mjs <image> <wait-for> <line>…` | Boot, wait for text on the screen, type lines, print the screen after each. |
| `v86/serialboot.mjs <image>` | Boot and print what the guest sends to COM1, until it writes port F4h. |
| `run-game.mjs <dir> <program>` | Mount a directory as C: and run a DOS program headless; report mode, faults, what was drawn. |
| `shot.mjs`, `probe-intro.js` | A DOS program's frame as a PNG; why an intro draws black. |
| `survey-gaps.mjs`, `survey-ports.mjs` | Over the whole corpus: the interrupts and DOS functions asked for and missing; what is done to the I/O bus. |

The images and programs these expect live in `boot/`, `games/` and `intros/`, which are not in the
repository.

## Performance

```bash
node tools/bench.js --json      # throughput per workload, in cycles
```

Measure in cycles, never in wall-clock seconds alone, and never two runs at once. A change that
speeds up one kind of guest must not slow the DOS player: profile `tools/bench.js tube` on the old
and new trees, then run `bench.js --json` alternating old and new, three times each.

## Verifying a change

1. The two gates, green.
2. A new check in `test.js` that fails when the change is reverted — try it.
3. For behaviour that a reference can see: the probe or oracle, run on both sides.
4. For an optimisation with a switch: the gates with the switch on and off.
5. Look at the picture. A count of non-zero pixels is not a picture: a solid fill scores full marks.
