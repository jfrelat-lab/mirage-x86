# MIRAGE

[![tests](https://github.com/jfrelat-lab/mirage-x86/actions/workflows/test.yml/badge.svg)](https://github.com/jfrelat-lab/mirage-x86/actions/workflows/test.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Run it in your browser](https://img.shields.io/badge/%E2%96%B6%20run%20it-in%20your%20browser-00d0a0)](https://oasis-images.pages.dev) [![site](https://img.shields.io/website?url=https%3A%2F%2Foasis-images.pages.dev&label=site)](https://oasis-images.pages.dev) [![Node 26+](https://img.shields.io/badge/node-%E2%89%A526-339933?logo=node.js&logoColor=white)](package.json) [![No WebAssembly](https://img.shields.io/badge/WebAssembly-none-555)](docs/ARCHITECTURE.md)

### DOS games, Linux programs and the demoscene's Windows intros, run from their original binaries in your browser tab.

**An x86 PC written in plain JavaScript. A dynamic recompiler turns x86 machine code into JavaScript
source, and DOS, Linux's system calls and the Win32 API are built in: a `.COM`, an ELF or an `.exe`
runs at once, with no operating system to boot.**

The emulator has no WebAssembly in it (it runs WebAssembly programs, though: below), no build step, no dependencies beyond its sibling [PRISM](https://github.com/jfrelat-lab/prism)
(a submodule, for OpenGL and Direct3D 9). It runs in a browser and in Node.

**Try it on [OASIS](https://oasis-images.pages.dev)**, the catalogue MIRAGE and [PRISM](https://github.com/jfrelat-lab/prism) run — Windows 4K intros, Linux programs from
1994 on, DOS games and demos, an Android game, boot sectors and a FreeDOS disk, each a click away.

<p align="center"><a href="https://oasis-images.pages.dev/run.html?m=win32&run=win32%2Felevated-2009"><picture><source srcset="assets/elevated.webp" type="image/webp"><img src="assets/elevated.gif" width="640" alt="Elevated, RGBA and TBC's 4K intro of 2009, running in MIRAGE: its Win32 and Direct3D 9 calls answered in JavaScript, drawn through WebGL2"></picture></a><br><sub><b>Elevated</b> (RGBA &amp; TBC, 4K, 2009): the Windows executable, unmodified, running in MIRAGE in a browser tab (<a href="assets/elevated.mp4">with its music, MP4</a>)</sub></p>

<table>
<tr>
<td align="center" width="25%"><a href="https://oasis-images.pages.dev/run.html?m=win32&run=win32%2Felevated-2009"><img src="https://oasis-images.pages.dev/oasis/thumbs/win32-elevated-2009.png" width="200" alt="Elevated, RGBA and TBC's 4K intro, drawn by MIRAGE"></a><br><sub><b>Elevated (4K, 2009)</b><br>Windows · Direct3D 9</sub></td>
<td align="center" width="25%"><a href="https://oasis-images.pages.dev/run.html?m=win32&run=win32%2Fhartverdrahtet-2012"><img src="https://oasis-images.pages.dev/oasis/thumbs/win32-hartverdrahtet-2012.png" width="200" alt="Hartverdrahtet, Akronyme Analogiker's 4K intro, drawn by MIRAGE"></a><br><sub><b>Hartverdrahtet (4K, 2012)</b><br>Windows · OpenGL</sub></td>
<td align="center" width="25%"><a href="https://oasis-images.pages.dev/run.html?m=linux&run=linux%2Fdoom-x11"><img src="https://oasis-images.pages.dev/oasis/thumbs/linux-doom-x11.png" width="200" alt="id's X11 DOOM built by gcc 2.7.2 inside MIRAGE, on XFree86 3.3"></a><br><sub><b>DOOM on X11 (1997)</b><br>Linux · built inside MIRAGE</sub></td>
<td align="center" width="25%"><a href="https://oasis-images.pages.dev/run.html?m=linux&run=linux%2Fmesa-1997"><img src="https://oasis-images.pages.dev/oasis/thumbs/linux-mesa-1997.png" width="200" alt="Mesa 2.2's demos on XFree86 3.3, in MIRAGE"></a><br><sub><b>Mesa 2.2 (1997)</b><br>Linux · OpenGL in software</sub></td>
</tr>
<tr>
<td align="center" width="25%"><a href="https://oasis-images.pages.dev/run.html?dos&zip=examples/games/unreal11.zip&run=UNREAL"><img src="examples/thumbs/unreal.png" width="200" alt="Future Crew's Unreal, in MIRAGE's DOS"></a><br><sub><b>Unreal (1992)</b><br>DOS · Sound Blaster</sub></td>
<td align="center" width="25%"><a href="https://oasis-images.pages.dev/run.html?m=dos&run=dos/puls"><img src="examples/thumbs/puls.png" width="200" alt="Řrřola's Puls, 256 bytes, in MIRAGE's DOS"></a><br><sub><b>Puls (256 bytes, 2009)</b><br>DOS · x87</sub></td>
<td align="center" width="25%"><a href="https://oasis-images.pages.dev/boot.html?img=examples%2Fboot%2Ffreedos.img.gz&cpu=586&mem=64"><img src="examples/thumbs/freedos.png" width="200" alt="FreeDOS 1.4 booted by MIRAGE's bare PC"></a><br><sub><b>FreeDOS 1.4</b><br>Bare PC · boots</sub></td>
<td align="center" width="25%"><a href="https://oasis-images.pages.dev/#systems"><img src="examples/thumbs/os-win98.png" width="200" alt="Windows 98's desktop, booted by MIRAGE"></a><br><sub><b>Windows 98</b><br>Bare PC · your own disk</sub></td>
</tr>
</table>

<sub>Every picture is a frame MIRAGE drew. Screenshots of Microsoft products used with permission from Microsoft.</sub>

- **Windows with no Windows**: id Software's WinQuake, GLQuake and the Quake II demo (software and OpenGL), and Elevated and some thirty more of the scene's intros and demos, their Win32, GDI, OpenGL and Direct3D 8, 9 and 11 in JavaScript; games made with Unity start in local tests.
- **Linux with no kernel**: Debian 12's bash, id's DOOM and Quake, GIMP, OpenTTD, The Battle for Wesnoth, XFree86 3.3; gcc 2.7.2 builds DOOM inside it.
- **Android with no Android**: Tux Rider from its own package, its Java made JavaScript, its x86 library on the same Linux.
- **64-bit too**: x86-64 Linux programs (musl and glibc, Docker's amd64 images), Windows x64 programs (OpenTyrian, Chocolate Doom) and macOS command-line programs (Mach-O, libSystem in JavaScript) on a second CPU core, `cpu64`: Node.js 22, .NET, Go and Java run there; the bare PC hands over to it at the long-mode jump (memtest86+, Tiny Core 64, Alpine, the BSDs' installers, Haiku).
- **WebAssembly and JavaScript programs as Linux processes**: a WASI module, or a Node.js script on MIRAGE's own `node`, runs beside the x86 binaries, on the same kernel, files and pipes; CPython's own WASI build gives a Python prompt in the page.
- **Checked, not assumed**: gcc's 1,586 torture tests print what Docker prints (all but one); 44 programs pinned pixel for pixel.
- **450 million x86 instructions a second** on Dhrystone, as JavaScript.

```
 x86 machine code ─▶ decoder ─▶ JS source ─▶ new Function ─▶ the engine's own JIT ─▶ run
                     (block by block, cached by linear address, aware of self-modifying code)
```

Four machines share one CPU: **Windows** (MIRAGE-WIN32, `machines.html?m=win32`), **Linux**
(MIRAGE-LINUX, `machines.html?m=linux`), **DOS** (`dos.html`: DOS, BIOS, XMS, EMS and a DPMI host in
JavaScript) and a **bare PC** (`boot.html`: BIOS, VGA and VBE, IDE, CD-ROM, Sound Blaster, OPL3 and
MIDI, enough to boot Windows 95 and 98 from their own disks).

## What runs today

| | Reaches |
|---|---|
| Windows programs (MIRAGE-WIN32) | WinQuake and GLQuake (1997), Quake II (1998), Jazz Jackrabbit 2, Abuse, OpenTyrian, Craft; some thirty of the scene's 1K to 64K intros and demos, 2000–2017, OpenGL and Direct3D 8 and 9 |
| Linux programs (MIRAGE-LINUX) | Debian 12, XFree86 3.3 and its clients, DOOM and Quake, GIMP 1.2, OpenTTD, The Battle for Wesnoth, Warzone 2100, OpenArena, SuperTux, Mesa, Blender 2.49 (Xlib, GLX and OpenGL in JavaScript, no X server), the scene's Linux intros; WebAssembly programs built for WASI (CPython 3.15); Node.js scripts on an HLE `node` |
| 64-bit programs (`cpu64`) | x86-64 Linux programs and Docker's amd64 images; Windows x64 programs (MIRAGE-WIN64); macOS command-line programs |
| Android games | Tux Rider (x86 library, OpenGL ES 1.1) |
| DOS | games and demos in real mode, with EMS/XMS and DOS extenders |
| Operating systems (bare PC) | Windows 3.0 to ME, NT 3.51 and 2000 to the desktop, BeOS 5, Linux 2.2 and 2.4, QNX, KolibriOS, OpenBSD, NetBSD, FreeDOS; ReactOS with ACPI on (`?acpi=1`); memtest86+ and Tiny Core 64 on the x86-64 profile |

Not yet: Windows XP and later, a network card for booted systems, a 64-bit desktop. Per-title status is in
[docs/COMPATIBILITY.md](docs/COMPATIBILITY.md), what fails and why in [docs/KNOWN-ISSUES.md](docs/KNOWN-ISSUES.md).

### Systems booted from their own disks

<table>
<tr>
<td align="center" width="20%"><a href="https://oasis-images.pages.dev/boot.html?cpu=pentiumpro&amp;mem=256&amp;pci=1&amp;for=Windows+2000"><img src="examples/thumbs/os-win2k.png" width="160" alt="Windows 2000, booted by MIRAGE"></a><br><sub><b>Windows 2000</b><br>2000</sub></td>
<td align="center" width="20%"><a href="https://oasis-images.pages.dev/boot.html?cpu=586&amp;mem=128&amp;pci=0&amp;for=Windows+ME"><img src="examples/thumbs/os-winme.png" width="160" alt="Windows ME, booted by MIRAGE"></a><br><sub><b>Windows ME</b><br>2000</sub></td>
<td align="center" width="20%"><a href="https://oasis-images.pages.dev/boot.html?cpu=586&amp;mem=128&amp;pci=0&amp;for=Windows+98"><img src="examples/thumbs/os-win98.png" width="160" alt="Windows 98, booted by MIRAGE"></a><br><sub><b>Windows 98</b><br>1998</sub></td>
<td align="center" width="20%"><a href="https://oasis-images.pages.dev/boot.html?cpu=586&amp;mem=64&amp;pci=1&amp;for=Windows+NT+3.51"><img src="examples/thumbs/os-nt351.png" width="160" alt="Windows NT 3.51, booted by MIRAGE"></a><br><sub><b>Windows NT 3.51</b><br>1995</sub></td>
<td align="center" width="20%"><a href="https://oasis-images.pages.dev/boot.html?cpu=586&amp;mem=64&amp;pci=0&amp;for=Windows+95"><img src="examples/thumbs/os-win95.png" width="160" alt="Windows 95, booted by MIRAGE"></a><br><sub><b>Windows 95</b><br>1995</sub></td>
</tr>
<tr>
<td align="center" width="20%"><a href="https://oasis-images.pages.dev/boot.html?cpu=386&amp;mem=16&amp;pci=0&amp;for=Windows+3.1"><img src="examples/thumbs/os-win31.png" width="160" alt="Windows 3.1, booted by MIRAGE"></a><br><sub><b>Windows 3.1</b><br>1992</sub></td>
<td align="center" width="20%"><a href="https://oasis-images.pages.dev/boot.html?cpu=386&amp;mem=16&amp;pci=0&amp;for=Windows+3.0"><img src="examples/thumbs/os-win30.png" width="160" alt="Windows 3.0, booted by MIRAGE"></a><br><sub><b>Windows 3.0</b><br>1990</sub></td>
<td align="center" width="20%"><a href="https://oasis-images.pages.dev/boot.html?cpu=386&amp;mem=16&amp;pci=0&amp;for=Windows+2"><img src="examples/thumbs/os-win2.png" width="160" alt="Windows 2, booted by MIRAGE"></a><br><sub><b>Windows 2</b><br>1987</sub></td>
<td align="center" width="20%"><a href="https://oasis-images.pages.dev/boot.html?cpu=386&amp;mem=16&amp;pci=0&amp;for=Windows+1.01"><img src="examples/thumbs/os-win101.png" width="160" alt="Windows 1.01, booted by MIRAGE"></a><br><sub><b>Windows 1.01</b><br>1985</sub></td>
</tr>
</table>

<sub>These disks are not ours to share: each picture is a frame MIRAGE drew, and its link opens the bare PC set up for that
system, for your own copy. Nothing is uploaded. Windows is a trademark of the Microsoft group of companies; MIRAGE is not
affiliated with or endorsed by Microsoft.</sub>

## How fast

Linux programs run at 450–460 M x86 instructions a second on Dhrystone; Windows 98 reaches its desktop
in about 36 s. On 16-bit real-mode code MIRAGE leads: BYTE's Sieve runs in 4.1 s headless and 6.7 s in
the page, against 6.2 s for native DOSBox-X. The WebAssembly emulators are faster on 32-bit code — v86
by 2.5 to 4 times on DOS, v86 and CheerpX by 6 to 9 times on Linux — and MIRAGE is ahead of js-dos and
RetroTick. [docs/BENCHMARKS.md](docs/BENCHMARKS.md) has every
figure and how to reproduce it.

## Quick start

```bash
python3 tools/serve.py 8761      # with the oasis-fetch relay OASIS images are fetched through; any static server runs the rest
# http://localhost:8761/machines.html  DOS, Linux, Windows and the bare PC on one page
# http://localhost:8761/dos.html    the DOS player: drop a .COM, .EXE or a folder
# http://localhost:8761/boot.html   the bare PC: boot a floppy, hard-disk or ISO image
```

```bash
git clone --recursive https://github.com/jfrelat-lab/mirage-x86   # PRISM is a submodule
git clone https://github.com/jfrelat-lab/oasis-images            # OASIS's images, beside it: the tests run some
node tools/test.js                # the unit suite
npm run test:all                  # every suite that needs nothing outside the repository
```

Node 26, the active LTS (`.nvmrc`; what it is developed and tested on). The assembly sources under `demos/` and `tools/` need `nasm` only if you change
them; the assembled demos are checked in.

## How it is tested

Against other machines, not against its own expectations: a unit suite whose every test fails when its
fix is reverted, 44 golden programs, single-instruction tests against SingleStepTests and Unicorn,
probe programs run unchanged under QEMU and MIRAGE, and whole-system comparisons with QEMU, DOSBox-X
and v86. [docs/TESTING.md](docs/TESTING.md) has the details.

## Documentation

Start with [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); [docs/README.md](docs/README.md) lists the
rest — the recompiler, the devices, the machine a guest sees, what runs and what does not, the tests,
OASIS images, the comparison with other emulators, the roadmap — and [CHANGELOG.md](CHANGELOG.md) what
changed. [docs/notes/](docs/notes/README.md) keeps the investigations as they were written.

## Third-party software

The repository holds MIRAGE, its own small demos (`demos/`) and **examples**
(`examples/`): programs their authors allow passing on, each with its licence in `examples/licenses/`
([examples/README.md](examples/README.md)), and a FreeDOS 1.4 disk whose source is served beside it.
OASIS images are recipes: what they run is fetched from where its authors published it (Debian,
idgames, scene.org). [PRISM](https://github.com/jfrelat-lab/prism) is a submodule (MIT; its
[THIRD-PARTY.md](https://github.com/jfrelat-lab/prism/blob/main/THIRD-PARTY.md)). Anything else you
run — `boot/`, `games/`, `intros/`, ignored by git — is yours to bring.

## How it was built

MIRAGE was written with [Claude Code](https://claude.com/claude-code).

## License

[MIT](LICENSE). The licence covers MIRAGE itself, not the software you run on it.
