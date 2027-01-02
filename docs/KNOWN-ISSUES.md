# MIRAGE — Known issues

What does not work, with the cause when it is known. Each entry says what is established and what
is only suspected. What is planned about them is in [ROADMAP.md](ROADMAP.md); what runs is in
[COMPATIBILITY.md](COMPATIBILITY.md).

## Missing hardware

| Missing | Consequence |
|---|---|
| Sound | No Gravis Ultrasound. ADPCM and recording play silence. General MIDI plays through MIRAGE's own small synthesizer, not a Roland or Microsoft sound set: the notes are the program's, the timbres are approximations. |
| A network card | Booted systems have no network. Linux programs do, without one: TCP and DNS from the command line (`--net`), the loopback and npm's registry in a page. |
| ACPI by default; sleep states | ACPI is an option (`acpi`, src/acpi.js): off, ReactOS (installed for an ACPI machine) stops in its kernel with "did NOT find RSDT". On, the APICs and their MADT come with it on a P6 profile (`apic: false` leaves them out), no S1-S4 (a guest can only switch the machine off), and the reset register stops the machine instead of restarting it. Windows 2000/XP's ACPI HAL is untested: the Windows images at hand were installed with the standard HAL. |
| A floppy *controller* | The BIOS serves drive A:, but a system that drives the controller itself cannot read a floppy. |
| IDE bus-master DMA | The registers exist and move no data; disks and the CD-ROM are PIO only. |
| SSE4 and later on the 32-bit core | Its profiles stop at a Pentium 4 (`pentium4`: MMX, SSE and SSE2); SSE3 and SSSE3 run there but are not announced. The 64-bit core goes to SSE4.2. |
| An 80-bit x87 by default | Floating point is IEEE double; `x87: exact` in an image computes in 80 bits, slower. Programs that depend on extended precision differ without it. |
| USB, more than one processor; the APICs without ACPI | The APICs (src/apic.js) come with ACPI only, not yet on the x86-64 PC (its long-mode engine has no path to them), reached through paging only (every OS that uses them maps them first), with no TSC-deadline timer; the P6's performance counters keep what is written and do not count. |

## Systems that do not boot

| System | Where it stops | Cause |
|---|---|---|
| Windows 2000 | its boot screen, progress bar empty, at the default headless rate | **Speed**: the boot screen scrolls a band from a timer DPC; at 3.3 M instructions a guest second each step costs 0.1-0.15 guest s and the DPC takes 99 % of the processor. At 5 times the rate (`MIRAGE_PITRELOAD=912920`) it reaches the desktop. |
| ReactOS 0.4.15 | its desktop wallpaper, no taskbar after 900 guest s (with `acpi`; without, a stop in the kernel: no ACPI tables) | **Unknown**: not investigated past the wallpaper — it may only be slow. |
| Plan 9 (9legacy) | its graphical desktop | **Known**: rio finds no frame buffer (QEMU neither), so it stays at the text-mode shell. It needs 256 MB, and headless it takes about 1,500 guest seconds to reach the shell. |
| Damn Small Linux 4.4.10 | a black screen at runlevel 5 | **Unknown**: not investigated — it may only be slow. |
| XCOM (`xcom144.img`) | its 640×480 screen draws as noise | **Display, suspected**: the system runs (HDPMI32, its FreeDOS); its desktop was drawn in 2026-09. |

## Time

- **Headless, a guest second is 3.32 million instructions**, whatever the processor profile (the
  PIT's rate, set to match DOSBox's work per frame). In the page the clock is real time and the
  processor runs as fast as the host. A late system run headless sees a slow processor: Windows 2000
  (above) needs 5 times the rate. A rate per profile is on the roadmap.
- **The real-time clock starts at 1 January 1990, 08:00** in headless runs, so that runs repeat
  exactly; a guest then sees files "from the future". `MIRAGE_RTC=hostdate` starts it at the host's
  date instead, `MIRAGE_RTC=2026-12-07T09:30` (or `?date=2026-12-07T09:30` on a page) at a chosen one.
  Linux without ACPI reads the 1990 year as 2090 and warns that the clock is invalid; a date from 2000
  on avoids it.
- **The timer interrupt rate is capped** at about 1165 Hz (a reload of 1024 PIT ticks). Keen 4 and Wolf3D ask for 561 and 700 Hz and get them; Chrome Revenge asks for 17.5 kHz
  and gets 1165. `MIRAGE_PITFLOOR` lowers the floor.
- **The second compilation tier is off** (`MIRAGE_TIER2=1` turns it on for work on it): a fused loop
  could run unbounded work in one slice.

## The DOS player

- **Uncapped speed is too fast** for games paced by neither the timer nor the retrace (the Commander
  Keen menus). `?mhz=` caps it.
- **EXEC after a last-fit allocation**: a child is placed above the highest allocated block, not in
  the largest free one as DOS does, so a program that allocates at the top of memory (last fit) and
  then runs another fails with "insufficient memory".
- **INT 21h**: the FCB file calls (open, read, write, find by FCB) and AH=5Dh are missing.

## Programs

Per-title status is in [COMPATIBILITY.md](COMPATIBILITY.md). The failures with a known cause:

| Program | Cause |
|---|---|
| Lemmings | needs a raw floppy (it reads its disk by INT 13h); the files alone are not enough |
| Zone 66 | after its intro and five story pages, a black screen for minutes; not investigated (it also refuses any XMS driver, as on DOSBox-X: run it with `?xms=0`) |
| C-Dogs 1.06 | silent: its DSIK Sound Blaster driver polls the 16-bit DMA channel 5's count and plays nothing. Not investigated further |
| oktaeder | programs PCI hardware directly and relies on a register DOS leaves by accident; it derails on DOSBox-X too |
| Heretic without our DPMI host | its bound DOS/4G faults after entering protected mode by itself |

## Windows programs (MIRAGE-WIN32)

| Missing | Consequence |
|---|---|
| Direct3D 5 and 6; game controllers | DirectDraw 1 to 7 and Direct3D 7, 8, 9 and 11 are there, each as far as the programs met need; Direct3D 5 and 6 are not, and DirectInput finds a keyboard and a mouse, no controller. |
| Direct3D 11 | At feature level 10_0: no copies between compressed textures, no multisampling; geometry, hull, domain and compute shaders have nothing to run on in WebGL 2. |
| Direct3D 9 intros not yet seen again | PRISM's `d3d9.js` now has vertex declarations, stencil, `Reset`, cube and volume textures. Headless, Wishful Twisting goes past its `Reset` and presents (1,253 frames in 180 guest seconds), and Darwinism presents with no call missing; neither picture has been checked in the page since 2026-11-06. |
| D3DX beyond HLSL | Shader assembly, `ID3DXFont`, effects and sprites are not done. Matrix stacks, boxes, meshes, skins, N-patches, normals, adjacency, `D3DXFillTexture`, texture shaders (`D3DXFillTextureTX`) and text meshes (`D3DXCreateText`) are. |
| Windows fonts | MIRAGE ships none. An image lists the ones it selects (`machine.fonts`); the page reads the visitor's own (Chrome's Local Font Access, after asking) or else uses DejaVu Sans, whose shapes and widths differ. Glyphs are not hinted. A text mesh in a font the page does not provide stops the program (luxo4k asks for Times). |
| One emulated core | Threads take turns on one CPU at about 200 M instructions a second: Darwinism (180 M x87 instructions a frame) draws a frame a second, Stripped's precalculation lasts some 3 minutes and its frames come slowly (240,000 `glVertex3f` each). |
| gdi32's ordinals | Crinkler's /RANGE imports by ordinal; MIRAGE's gdi32 does not number its exports as Windows XP's (no intro met needs it yet). opengl32's and d3dx9's are numbered as Microsoft's. |
| Win16 | No NE loader yet. |
| Windows files | MIRAGE ships none of Windows' own data: Polystreptikum's synthesizer plays the instruments of XP's `drivers\gm.dls`, reads zeros and divides by zero. |

## Android games

| Missing | Consequence |
|---|---|
| An ARM processor | A game runs only if its package holds an x86 library; most of today's hold ARM ones alone. |
| Part of Android's Java library | A class or method not made here stops the game when it calls it, its name in the log. |
| OpenGL ES 2 called by the library itself (from Java it works), OpenSL ES, sockets, threads made by the library | A library that needs them stops, the function named. |
| A WebView's page in the page's browser | It runs sandboxed, with no network; its scripts see the application's address where they say `location`, `window.location` or `document.location`. A JavaScript interface's method answers nothing back (the call goes by postMessage). An Android dialog drawn over it stays under it. The files it asks for come from the application, and one it has not is named in the log; a synchronous XMLHttpRequest, a module's own imports, a Worker's file and a form sent are not served. Headless, its text only. |
| Kept between visits, several fingers | Its files are written as a phone's and can be given back (`saved()` and `kept` of src/linuxrun.js's startLinux), but MIRAGE's and OASIS's pages do not keep them yet: scores, settings and databases are forgotten when the page closes. One touch at a time. |
| Mirrored textures, some blend equations, `glGetError` | Drawn or answered otherwise than Mesa does (three scenes of `tools/test-gles1.mjs`). |

## WebAssembly programs (WASI)

| Limit | Consequence |
|---|---|
| No JSPI in Safari | A read that would wait answers EAGAIN instead: scripts run, python3's REPL does not. Chrome and Node 26 have JSPI; Firefox is not checked. |
| No working directory in WASI preview 1 | `getcwd` says `/`; a relative path still reaches the working directory through the preopens, except a name the working directory shares with the root. |
| Time in a module is not charged to the guest's clock | While a module runs the guest's clock stands still, so a run mixing WASI and x86 processes is not timed as the x86 alone would be. |
| No kept moment | A machine running a module cannot be kept or restored: its memory and its suspended stack belong to the browser's engine. |
| No `termios` in WASI | CPython prints "can't use pyrepl" and uses its basic line editor, as on every WASI runtime. |

## node in HLE

| Limit | Consequence |
|---|---|
| ES modules made from their source | A module is its source with its imports and exports taken out, compiled as a function (src/node/esm.js), not the engine's own module: the same bindings, cycles, errors and output as Node on tools/node's scripts, but a namespace is extensible, a module's first line reports columns shifted, and an `import(` or `export` that only a full parser would tell from a regex may be misread. Not here: loaders and hooks (`module.register`), import maps, `data:` URLs, WebAssembly modules, `import defer` and source imports. |
| A client for npm's registry only; no worker threads; no IPC for children | A program reaches nothing but registry.npmjs.org, by GET over https (`https.get`, `fetch`, npm), its requests carried by the page's or the tool's own fetch (src/oasis-hosts.js `GUEST_HOSTS`): no sockets, no servers (`http.createServer`, `net.connect` to anything else fail), no `npm audit` (its POST is refused; npm says nothing). While a request is out the guest's clock stands still, so npm says "added 71 packages in 0ms". A machine cannot be kept (Keep) while a request is out. `child_process.fork` and an `'ipc'` stdio throw "not available in MIRAGE yet"; so do `child_process.fork` and an `'ipc'` stdio (spawn, exec, execFile and their Sync forms work). A child is made and exec'd by the kernel at once (posix_spawn), so its start costs no guest time: an order that depends on how long a child takes to start may differ from Node's. |
| fs.watch polls | MIRAGE-LINUX has no inotify: `fs.watch` compares a directory's entries and their stats every 100 ms of guest time (`fs.watchFile` polls as Node itself does, at its interval). A write is one `'change'`, where Linux's inotify may say two; a change and its undoing within 100 ms are not seen. |
| zlib without zstd; Brotli stored | deflate, inflate, gzip and Brotli are here (in JavaScript; deflate's bytes are its own, smaller or larger than zlib's, and inflate as zlib's do). Brotli decodes every stream as Google's decoder does, but `brotliCompress` stores its input uncompressed (a valid stream any decoder reads, a few bytes larger than its input, whatever the quality asked). `zstdCompress` and its kin throw ERR_FEATURE_UNAVAILABLE_ON_PLATFORM, and Node 26's zip archives are not here. |
| No REPL | `node` alone at a terminal says so and exits; give it a script, `-e` or `-p`. |
| What JavaScript cannot see | `util.inspect` shows a promise as `Promise { <state unknown> }`; an uncaught error's stack lists MIRAGE's frames, not Node's. |
| Local time | `Date`'s local methods use the host's time zone, not the guest's `TZ`. |
| Time in the script is not charged to the guest's clock | As for WebAssembly: while the script computes, the guest's clock stands still; its waits (timers, sleep) move it on. |
| A cross-origin isolated page | node needs `SharedArrayBuffer`: the site's pages send COOP and COEP (`tools/site.mjs`). |

## The tools

- About twenty tools look for `nasm`, `dosbox-x` and `qemu` in `/opt/homebrew/bin`.
- The golden test covers 44 programs, of which 39 are third-party files that a fresh clone does not
  have; there it checks 5.
