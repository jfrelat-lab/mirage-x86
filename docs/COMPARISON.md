# MIRAGE compared

MIRAGE beside the tools it is measured against every day: **QEMU** (whole-system emulation with
TCG, and `qemu-user` for Linux programs), **DOSBox-X** (DOS, with its own DOS and BIOS), **v86** (an
x86 PC in the browser, compiled to WebAssembly) — and **Docker**, which is not an emulator but is
what most people reach for to "run a program somewhere else". How fast each runs — with PCjs and the
other x86 emulators of the browser, js-dos, RetroTick and CheerpX — is in [BENCHMARKS.md](BENCHMARKS.md).

| | |
|---|---|
| ✅ | yes |
| 🟡 | partly, or with a condition in the note |
| ❌ | no |
| ➖ | does not apply |
| ❔ | not checked by us; from the project's documentation |
| ⭐ | only MIRAGE, of the five |

Rows about MIRAGE are measured in this repository (the tool or document is named). Rows about the
others are what we observed while using them as references (`tools/qemu-*.mjs`, `tools/dbx-*.mjs`,
`tools/diff-v86.mjs`, Docker's `i386/debian` image) or, marked ❔, what their documentation says.
Corrections are welcome.

## What only MIRAGE does

Each line is one capability, so that it can be checked on its own.

| | Docker | QEMU | DOSBox-X | v86 | MIRAGE |
|---|---|---|---|---|---|
| **DOS implemented in the emulator (HLE)**, in a browser: a `.COM`/`.EXE` starts the moment it is dropped, no DOS image | ❌ | ❌ | 🟡 natively; in a browser through js-dos | ❌ | ✅ `dos.html` (RetroTick does it too, in TypeScript) |
| **XMS (HIMEM) in HLE**: extended memory with no driver to load | ❌ | ❌ | ✅ | ❌ | ✅ |
| **EMS (EMM386/LIM 4.0) in HLE**: expanded memory with no driver to load | ❌ | ❌ | ✅ | ❌ | ✅ |
| **DPMI host in HLE**: DOS/4GW, CWSDPMI and DJGPP programs with no extender host to load | ❌ | ❌ | 🟡 through the extender's own host | ❌ | ✅ built-in host (C-Dogs, DOOM, Heretic, Kraptor; RetroTick has one too) |
| **BIOS in HLE**, interrupt services answered in JavaScript, checked against SeaBIOS, DOSBox-X and a vendor ROM | ❌ | ❌ (SeaBIOS ROM) | ✅ its own | ❌ (SeaBIOS ROM) | ✅ |
| **Linux programs without a Linux kernel, in a browser** | ❌ | ❌ (`qemu-user` is native only) | ❌ | ❌ | ✅ `machines.html`, `tools/linux/run.mjs` (CheerpX does it too: WebVM, closed source, WebAssembly) |
| **WebAssembly (WASI) programs as processes of the same Linux as x86 binaries**: one kernel, one file tree, pipes and signals between them (`yes \| head`, BusyBox's x86 shell running CPython's WASI build) | ❌ (Docker's Wasm runtimes run a module as its own container ❔) | ❌ | ❌ | ❌ | ⭐ ✅ `src/wasi.js`, checked against wasmtime and Node's WASI (`tools/wasi/check.mjs`) |
| **Node.js programs on the browser's own engine, as processes of that Linux**: Node's API made of its system calls, beside x86 binaries in the same pipes | ❌ | ❌ | ❌ | ❌ | ⭐ ✅ `src/node`, the same output as Node 26 on `tools/node`'s scripts (WebContainers run Node's API in a page too, with no x86 world beside it ❔) |
| **Linux binaries of 1994–1996**: a.out, libc 4, SVGAlib — no current kernel loads them | ❌ (a.out removed in Linux 5.18) | ❌ | ➖ | 🟡 under an old booted kernel ❔ | ⭐ ✅ id's Linux DOOM (`linuxsdoom`), unmodified, SVGAlib driving the emulated VGA |
| **Windows programs without Windows, in a browser**: kernel32, user32, gdi32, winmm, DirectSound, OpenGL and Direct3D 8, 9 and 11 answered in JavaScript, no Microsoft DLL | ❌ | ❌ | ❌ | ❌ | ✅ MIRAGE-WIN32: the scene's intros, games, Unity games in local tests (RetroTick does it too for GUI programs and OpenGL screen savers, without Direct3D) |
| **Direct3D 9 in a browser**: HLSL and shader-model bytecode translated to WebGL 2 | ❌ | ❌ | ❌ | ❌ | ⭐ ✅ Elevated, Ergon and the 4K intros of 2008–2012 ([3D graphics](#3d-graphics)) |
| **OpenGL with GLSL shaders from a guest program, in a browser** | ❌ | ❌ | ❌ | ❌ | ⭐ ✅ Linux and Windows intros' GLSL 1.10/1.20, vertex and fragment (RetroTick: OpenGL 1.x without shaders) |
| **An Android game with no Android, in a browser**: its Java, from its DEX, made JavaScript, its x86 library on Linux's system calls, OpenGL ES on WebGL 2 | ❌ | ❌ (Google's emulator, QEMU's descendant, runs a whole Android, natively) | ❌ | ❌ | ⭐ ✅ Tux Rider; the libc, OpenGL ES 1.1 and the Java checked against Android's, Mesa's and a Java machine's ([COMPATIBILITY.md](COMPATIBILITY.md#android-games)) |
| **AVX2 in a browser** | ❌ | ❌ | ❌ | ❌ | 🟡 the VEX operations the Linux 256-byte intros of 2021–2023 use, on YMM registers (JSLinux has all of AVX/AVX2/AVX-512, under its own kernel) |
| **Period software fetched from where its authors published it**, with its terms shown before it runs | 🟡 images from a registry | ❌ | ❌ | 🟡 images hosted by the project | ⭐ ✅ OASIS: 123 recipes, each layer's origin and licence in a dialog |
| **DOS, Linux user space and bare-metal boot in one engine**, the world chosen by the file's signature | ❌ | 🟡 two programs (system, user) | ❌ | ❌ | ⭐ ✅ `tools/run.mjs` |
| **Translated code as readable JavaScript** (`MIRAGE_KEEP_SRC=1`) | ➖ | ❌ | ❌ | ❌ (WebAssembly) | ⭐ ✅ |
| **No WebAssembly in the emulator, no build step, no dependency** | ➖ | ➖ | ➖ | ❌ | ⭐ ✅ |
| **Runs reproducible to the cycle**: the guest clock follows retired instructions, randomness is seeded | ❌ | ❌ | 🟡 | ❌ | ⭐ ✅ |

## What each one is

| | Docker | QEMU | DOSBox-X | v86 | MIRAGE |
|---|---|---|---|---|---|
| What it is | containers sharing the host's Linux kernel | system and user-mode emulator | DOS emulator | PC emulator for the browser | PC emulator with built-in DOS, BIOS and Linux system calls |
| Language | Go | C | C++ | Rust → WebAssembly, JavaScript | JavaScript |
| Runs in a browser | ❌ | 🟡 experimental WebAssembly ports ❔ | 🟡 Emscripten ports (js-dos) ❔ | ✅ | ✅ |
| Runs natively / in Node | ✅ | ✅ | ✅ | ✅ (Node) | ✅ (Node) |
| How code is executed | natively (x86 host); through `qemu-user` or Rosetta on an ARM host | JIT to host code (TCG), or KVM/HVF | interpreter or dynamic recompiler | JIT to WebAssembly | x86 code becomes JavaScript source, block by block, compiled by the JavaScript engine |
| To install | Docker Desktop or Engine, a daemon, a VM on macOS and Windows | a package | a package | nothing (a web page) | nothing (a web page), or Node |
| Isolation | namespaces on the host's kernel | full emulation | full emulation | full emulation, browser sandbox | full emulation, browser sandbox; no system call reaches the host |
| Screen and sound | ❌ (headless) | ✅ | ✅ | ✅ | ✅ |
| Networking | ✅ | ✅ | ✅ | ✅ | 🟡 Linux programs: TCP and DNS from the command line (`--net`), the loopback and npm's registry in a page; no network card |

## What it can run

| | Docker | QEMU | DOSBox-X | v86 | MIRAGE |
|---|---|---|---|---|---|
| Boot a PC from a floppy, hard-disk or CD image | ➖ | ✅ | ✅ | ✅ | ✅ `boot.html` |
| DOS programs | ❌ | 🟡 under a booted DOS | ✅ | 🟡 under a booted DOS | ✅ |
| DOS extenders (DOS/4GW, CWSDPMI, DJGPP) | ❌ | 🟡 under a booted DOS | ✅ | 🟡 under a booted DOS | ✅ |
| Linux programs, current (static and dynamic ELF) | ✅ | ✅ `qemu-user` | ❌ | ❌ | ✅ i386 and x86-64: Debian 12's as Docker prints them, Docker Hub's images (Node 22, Python, Ruby, .NET, Java) |
| Android games | ❌ | 🟡 under a booted Android ❔ | ❌ | ❌ | 🟡 one so far, with an x86 library |
| macOS command-line programs (x86-64) | ❌ | ❌ | ❌ | ❌ | 🟡 C programs, from the command line only |
| Win16 programs | ❌ | 🟡 under a booted Windows | 🟡 under a booted Windows | 🟡 under a booted Windows | 🟡 under a booted Windows 3.0 |
| Win32 programs | 🟡 Windows containers, on a Windows host | 🟡 under a booted Windows | 🟡 under a booted Windows 9x | 🟡 under a booted Windows | 🟡 under a booted Windows 9x; ✅ without Windows for the scene's OpenGL and Direct3D 8 and 9 intros and some thirty games and applications (MIRAGE-WIN32), 64-bit ones among them |
| Windows 3.x | ❌ | ✅ | ✅ | ✅ | ✅ 3.0 in its real, standard and 386 enhanced modes, and 3.1, to Program Manager |
| Windows 95, 98, ME | ❌ | ✅ | ✅ | ✅ | ✅ the desktop |
| Windows NT, 2000, XP | ❌ | ✅ | 🟡 ❔ | ✅ ❔ | 🟡 NT 3.51 reaches Program Manager, 2000 its desktop; XP not tried |
| Linux kernels | ➖ | ✅ any | 🟡 old ones ❔ | ✅ | 🟡 2.2, 2.4, 4.16 and 6.x to a shell; not every distribution's |
| 64-bit systems and programs | ✅ | ✅ | ❌ | ❌ | 🟡 Linux, Windows and macOS programs; Alpine, Tiny Core, FreeBSD, NetBSD, OpenBSD and Haiku from their own CDs |

## Processor

| | Docker | QEMU | DOSBox-X | v86 | MIRAGE |
|---|---|---|---|---|---|
| 8086 to Pentium Pro instruction sets | ➖ (the host's CPU) | ✅ | ✅ (to Pentium Pro / II ❔) | ✅ | ✅ profiles `386`, `586`, `pentium`, `pentiummmx`, `686`, `pentiumpro`, `pentium3`, `pentium4` |
| Real mode, 16/32-bit protected mode, virtual-8086 | ➖ | ✅ | ✅ | ✅ | ✅ |
| Paging, write protection, 4 MiB pages, hardware task switching | ➖ | ✅ | ✅ | ✅ | ✅ |
| x87 FPU with 80-bit precision | ➖ | ✅ (softfloat) | 🟡 host-dependent ❔ | ✅ ❔ | 🟡 an option (`x87: exact`, slower); doubles by default: musl's `printf("%f")` rounds its last digit differently, gcc's `pr39228` fails |
| MMX | ➖ | ✅ | ✅ ❔ | ✅ ❔ | ✅ `pentiummmx` and up, against Docker i386 |
| SSE to SSSE3, SSE4 | ➖ | ✅ (and later) | 🟡 ❔ | ✅ ❔ | ✅ `pentium3` (SSE) and `pentium4` (SSE2), against Docker i386; SSE3 and SSSE3 for programs that use them; SSE4.1 and SSE4.2 on the 64-bit core |
| AVX, AVX2, BMI2 | ➖ (the host's CPU) | ✅ AVX/AVX2 in TCG ❔ | ❌ | ❌ | 🟡 eight VEX operations on XMM and YMM (VMOVDQU/A, VPMOVZXBD, VPSRAVD, VPADDUSB, VMOVD, VPSHUFD, VPBROADCASTB, VBROADCASTSS) and BMI2's SARX: what The Orz's Linux intros use, not the whole extension |
| PAE, APIC, SMP | ➖ | ✅ | ❌ | 🟡 APIC ❔ | 🟡 APIC (with ACPI); no PAE, no SMP |

## Machine and devices

| | Docker | QEMU | DOSBox-X | v86 | MIRAGE |
|---|---|---|---|---|---|
| 8259, 8254, 8042, CMOS/RTC | ➖ | ✅ | ✅ | ✅ | ✅ checked against QEMU `-M isapc` and DOSBox-X |
| PCI | ➖ | ✅ | ✅ | ✅ | 🟡 option `pci` (i440FX, PIIX3) |
| ACPI | ➖ | ✅ | ❌ | 🟡 ❔ | 🟡 option `acpi`: the tables, the PM timer, the SCI and power-off, the APICs' MADT; no sleep states |
| VGA: text, planar, mode 13h, Mode X | ➖ | ✅ | ✅ | ✅ | ✅ pixel-compared with QEMU and DOSBox-X |
| VBE 2.0 linear framebuffer | ➖ | ✅ | ✅ | ✅ | ✅ to 1024×768, 32 bpp |
| S3 / Cirrus / Voodoo accelerators | ➖ | ✅ Cirrus | ✅ S3, Voodoo ❔ | ❌ | 🟡 a Cirrus CL-GD5446 (option `vga: 'cirrus'`): its extended modes, banked window and hardware cursor, checked against its own BIOS under QEMU, enough for XFree86 3.3; no BitBLT engine, no PCI aperture yet |
| Sound Blaster 16, AdLib / OPL | ➖ | ✅ | ✅ | ✅ | ✅ |
| General MIDI (MPU-401, Windows' midiOut and MCI) | ➖ | ❌ | ✅ to the host's synthesizer, FluidSynth or an MT-32 emulation | ❌ | ✅ to a small synthesizer of its own (`src/midi.js`), no sound set shipped; the MIDI player checked against Wine's |
| Gravis Ultrasound, MT-32 | ➖ | 🟡 GUS | ✅ | ❌ | ❌ |
| IDE disks, ATAPI CD-ROM | ➖ | ✅ | ✅ | ✅ | ✅ |
| PS/2 mouse, keyboard | ➖ | ✅ | ✅ | ✅ | ✅ |
| Serial (16550) | ➖ | ✅ | ✅ | ✅ | 🟡 option |
| Network card | ➖ | ✅ | ✅ NE2000 | ✅ NE2000 over WebSocket | ❌ |
| USB | ➖ | ✅ | ❌ | ❌ | ❌ |

## 3D graphics

How a guest program's 3D calls reach the screen. Under a booted system every emulator can run a
software renderer (MIRAGE runs Mesa under XFree86 3.3); these rows are about the API itself.

| | Docker | QEMU | DOSBox-X | v86 | MIRAGE |
|---|---|---|---|---|---|
| **OpenGL 1.x fixed pipeline**: immediate mode, vertex arrays, display lists, lighting, texturing, fog, GLU, GLUT | ➖ | 🟡 a Linux guest through virgl, natively ❔ | ❌ | ❌ | ✅ Linux (libGL, GLX, SDL 1.2) and Windows (opengl32, WGL): PRISM's `gl.js`, held to Mesa headless, WebGL 2 in the page |
| **GLSL** (OpenGL 2.0/2.1: 1.10 and 1.20, vertex and fragment) | ➖ | 🟡 virgl ❔ | ❌ | ❌ | ✅ rewritten to GLSL ES 3.00, with the NVIDIA-era leniencies the intros shipped with (an integer where a float is wanted); `glCreateShaderProgramv` of GL 4.1 |
| **Direct3D 9, HLSL** (shader models 2 and 3, through `D3DXCompileShader`) | ➖ | 🟡 under a booted Windows, software or virgl ❔ | 🟡 under Windows 9x with an emulated card ❔ | 🟡 under a booted Windows, software ❔ | ✅ typed HLSL → GLSL ES 3.00 translator, held to Wine's d3d9; D3DX's texture shaders (`tx_1_0`) and its noise |
| **Direct3D 9 shader bytecode** (vs_1_1–vs_3_0, ps_2_0–ps_3_0, from fxc or `D3DXAssembleShader`) | ➖ | 🟡 as above ❔ | 🟡 as above ❔ | 🟡 as above ❔ | ✅ translated to GLSL ES 3.00 |
| **Direct3D 9 fixed function** | ➖ | 🟡 as above ❔ | 🟡 as above ❔ | 🟡 as above ❔ | 🟡 pretransformed vertices, transform and lighting, texture stages; no fog or point size yet |
| **D3DX helpers** (meshes, text, math) | ➖ | ➖ | ➖ | ➖ | 🟡 what the intros call: the math library, meshes (`D3DXCreateMeshFVF`, polygons, N-patch tessellation, normals), TrueType text meshes, texture fills |
| Direct3D 5–8, DirectDraw | ➖ | 🟡 under a booted Windows ❔ | 🟡 under Windows 9x ❔ | 🟡 under a booted Windows ❔ | 🟡 DirectDraw (Quake II's software renderer, 8-bit modes and palettes) and Direct3D 7 on the Direct3D 9 device model (Unreal Tournament's D3DDrv), Direct3D 8 (Undertale's demo, farbrausch's intros); Direct3D 5 and 6 not made |
| **Direct3D 11** (feature level 10_0, shader model 4) | ➖ | 🟡 under a booted Windows, software ❔ | ❌ | 🟡 under a booted Windows, software ❔ | 🟡 on WebGL 2: Unity 2019 games in local tests; no compressed copies or multisampling |
| **OpenGL ES 1.1** | ➖ | 🟡 under a booted Android ❔ | ❌ | ❌ | ✅ for Android games, held to Mesa's |
| 3dfx Voodoo / Glide | ➖ | ❌ | ✅ Voodoo 1 ❔ | ❌ | 🟡 Glide 2 in JavaScript on WebGL 2: Linux's libglide2x with fxMesa (GLQuake, Quake II's ref_gl) and Windows' glide2x.dll (Unreal Tournament); no Voodoo registers |

The OpenGL and Direct3D code is shared with PRISM, the sibling project that compiles the same
period's C sources to JavaScript: one implementation, checked by both.

## Windows programs in a browser: MIRAGE and Boxedwine

[Boxedwine](https://github.com/danoon2/Boxedwine) (GPL-2.0, release 26R1 of April 2026) runs Windows
programs by running the real Wine, 32-bit, on an emulated Linux kernel and x86 CPU. It has native builds
(Windows, macOS, Linux; x86-64 and ARM64) and a WebAssembly build. MIRAGE-WIN32 takes the other road:
no Wine and no Windows file, the Windows API written in JavaScript. The two are compared here as they
ship; what a cell says of Boxedwine is from its README, its documentation and its web build's readme,
except the speed, measured ([BENCHMARKS.md](BENCHMARKS.md#windows)).

| | Boxedwine, native | Boxedwine, web | MIRAGE |
|---|---|---|---|
| **Where Windows comes from** | Wine 3.1 to 11.0, its own DLLs, on TinyCore Linux 15 | the same, a stripped Wine 6.0 or 11.0 file system | the API answered in JavaScript (kernel32, user32, gdi32, DirectX, the C runtimes...); no Wine, no Microsoft DLL |
| **CPU** | a JIT to x86-64 or ARM64 ("50% faster" in 26R1) | its "normal" core, an interpreter of decoded blocks: no JIT in WebAssembly ("still slow, need to implement a JIT") | x86 recompiled to JavaScript, compiled by the browser's engine |
| **3D** | OpenGL, Direct3D and Vulkan | none: "OpenGL and Direct3D are not supported in the Web/Emscripten build"; DirectDraw | Direct3D 9 (HLSL and shader bytecode), Direct3D 7, 8 and 11 (feature level 10_0) on its device model, OpenGL with GLSL, Glide 2, DirectDraw: all on WebGL 2 |
| **SDL games** | through Wine, as any program | through Wine, without 3D | the program's SDL2.dll in x86, or SDL2.dll made in JavaScript (`machine.hle: ["sdl2"]`: Abuse, OpenTyrian), its frames pixel for pixel the x86 one's |
| **Sound** | Wine's OSS driver on an emulated /dev/dsp | the same, "improved for Web builds, still not perfect"; the multi-threaded build "stutters with sound" | waveOut, DirectSound, DirectMusic, MIDI and SDL's audio answered in JavaScript, mixed with the machine's card |
| **Windows 3.x programs** | ✅ Wine's | ✅ Wine's | ❌ planned (the NE loader, ROADMAP) |
| **Breadth** | Wine's: installers, older .NET ("newer versions of .NET don't work"), "games after the year 2010 have limited success" | Wine's, minus 3D | what MIRAGE-WIN32 makes: the scene's intros, some 25 games and 5 applications listed in [COMPATIBILITY.md](COMPATIBILITY.md); an API not made stops the program, named |
| **What a visitor downloads first** | a 151 MB Wine file system (Wine 11.0) | 2.3 MB of WebAssembly and a 37 MB (Wine 6.0) or 49 MB (Wine 11.0) file system | MIRAGE's JavaScript (2.7 MB of source for the machine and its Win32 API, PRISM's modules besides), then the program's own files |
| **Cross-origin isolation** | ➖ | the faster, multi-threaded build needs COOP/COEP; the other does not | the site is served isolated (SharedArrayBuffer: MIRAGE's node runs in a worker) |
| **Other worlds** | ➖ | ➖ | DOS, Linux user space, the bare PC, OASIS images |
| **Licence** | GPL-2.0 | GPL-2.0 | MIT |

Where each stands: Boxedwine's native builds run more of Windows, and run it fast -- a JIT under the real
Wine. In a browser its web build has neither its JIT nor 3D; MIRAGE has no Wine's breadth, but its
Windows is JavaScript the browser compiles, with 3D on WebGL 2, and on the one program both run (Quake II's
demo, in software) it is two and a half times as fast as Boxedwine's fastest web build.

## Conformance

| Check | Docker | QEMU | DOSBox-X | v86 | MIRAGE |
|---|---|---|---|---|---|
| test386 (the 80386 self-test) | ➖ | ✅ reference | ❔ | ❔ | ✅ to POST FFh (`tools/run-test386.mjs`) |
| SingleStepTests, 8088 vectors | ➖ | ❔ | ❔ | ❔ | ✅ 423,736 vectors (`tools/conformance.js`) |
| Unicorn single-instruction comparison | ➖ | ➖ | ➖ | ➖ | ✅ all green (`tools/test-x86-uc.mjs`) |
| gcc 12.2's execute torture tests (1586 programs, static i386) | ✅ the oracle | ✅ (`qemu-user`, under Docker here) | ➖ | ➖ | ✅ 1585 of 1586 as the oracle (`tools/linux/torture.mjs`); `pr39228` needs the 80-bit x87 |
| Debian 12 i386 binaries, unmodified | ✅ the oracle | ✅ | ➖ | ➖ | ✅ same output on the commands tried |
| Pixel comparisons of DOS demos and games | ➖ | ➖ | ✅ the reference | ➖ | ✅ 44 golden runs (`tools/golden.js`) |

## Speed

Measured, ranked and explained in [BENCHMARKS.md](BENCHMARKS.md): on 32-bit code v86 runs 2.5 to 4
times as fast as MIRAGE on DOS, and v86 and CheerpX 6 to 9 times on Linux; on 16-bit code MIRAGE is
first, headless ahead of native DOSBox-X and in the page ahead of v86; MIRAGE is ahead of js-dos and
RetroTick.

## Where this is going

[ROADMAP](ROADMAP.md) **OASIS** turns MIRAGE into a container runner for the period PC: images (a
world — DOS, Linux user space, Windows, Android, a bootable PC — a machine profile, an entry point, file
layers fetched on demand) run with `oasis run <image>` in a terminal, a native window or the browser. Next:
a kept moment shared by a URL, Windows 3.x programs, more Android games.

What MIRAGE does not do (yet): Windows XP and later, a network card, USB, more than one processor, and speed
close to native-code emulators.
