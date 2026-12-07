# Compatibility: the details

What [COMPATIBILITY.md](../COMPATIBILITY.md) said of these titles before its notes were cut to a sentence
(2026-11-28): how each runs, the APIs it goes through, what was measured. The tables there stay the
current status; this keeps the how.

## Operating systems (the bare PC, `boot.html`)

- **Windows 3.0, 386 enhanced mode (`win /3`)**: Program Manager on `W30HD.IMG`'s MS-DOS 4, paging on, WIN386 at 0028:8000xxxx. On MIRAGE's built-in DOS it stops with "Cannot install the 386 enhanced mode Expanded Memory driver": its V86MMGR wants to take over a real HIMEM.SYS

- **Windows NT 3.51**: Program Manager (its welcome screen identical to QEMU `-M pc`'s; Ctrl+Alt+Del, empty password, Enter at the Service Control Manager and Invalid System Time messages)

- **Windows 2000**: the desktop, auto-logged on, asking to restart for its new devices — at 5 times the headless clock (`MIRAGE_PITRELOAD=912920`, `MIRAGE_RTC=hostdate`). At the default rate (3.3 M instructions a guest second) the boot screen's scrolling band takes 99 % of the processor and the boot does not move. Until 2026-11-06 its disk driver lost a read to a 128-head geometry, and a microcode update was a #GP

## DOS games (the DOS player, `dos.html`)

- **Jazz Jackrabbit**: through Borland's RTM on our DPMI host: its main menu, then the first level (its CONFIG.000, saved on a 486, opens the Gameplay Options first)

- **Tyrian 2.1 (Eclipse Productions, 1995), its freeware release**: TYRIAN.EXE starts the game under Borland's 16-bit DPMI (RTM.EXE, DPMI16BI.OVL); MIRAGE derails at once, a jump to 0000:0D00 from selector 27h. OpenTyrian, its port, plays on the Windows machine

- **Zone 66**: its intro and five story pages (Space), then a black screen for 200 guest s; with `?xms=0`: it refuses any XMS driver ("This program can not run with an XMS driver"), on DOSBox-X too unless `xms=false`

## Intros and demos

- **🏅 Difúze (Řrřola)**: the reaction–diffusion patterns, after a few hundred frames; identical to Unicorn for 300 frames ([notes/2026-10-10-difuze.md](notes/2026-10-10-difuze.md)); its General MIDI music through the MPU-401

- **Second Reality (Future Crew)**: SoundBlaster Pro at its set-up (its default, the Gravis Ultrasound, is not emulated), then the demo with its music: its opening, the credits over the mountains, the spaceship, the checkerboard, the polyhedra and the plants (checked to 260 s)

- **Void 3**: answer `2` and `1` to its SB questions; it precomputes its music, then plays. Its synthesis wants ~30 M instructions a second: headless that is `MIRAGE_PITRELOAD=1800000`, the browser measured 73 M

## Games

- **WinQuake 1.00 (id Software, 1997)**: id's own `winquake.exe` with the shareware episode: its software renderer through SciTech MGL into DirectDraw surfaces, full screen (320x200 by default), or with `-dibonly` in an 8-bit DIB section that `StretchBlt` puts on the screen, its sound through DirectSound, keys and mouse as window messages; Winsock reports no network, so it plays alone. In a window (`vid_mode` 0-2, `-startwindowed`) it sits framed on the desktop and can be dragged

- **GLQuake 0.95 (id Software, 1997)**: id's own `glquake.exe` (glq8_27.zip) with the shareware episode, without the 3dfx miniGL beside it: its OpenGL drawn by PRISM's `gl.js` on WebGL2, full screen at 640x480, or with `-window` in a frame on the desktop, WebGL's picture in its client area

- **Quake II demo 3.14 (id Software, 1998)**: `quake2.exe` loading its `ref_soft.dll` and `gamex86.dll` from its directory; full screen through DirectDraw, an 8-bit mode and its palette (320x240, 640x480 from its Video menu); the demo, the menu, the console, its Video menu's modes and `sw_mode`, a new game from the menu, the mouse captured in play

- **StarCraft shareware 1.01 (Blizzard, 1998)**: Blizzard's installer (`SCDEMO.EXE`) runs and installs its files in MIRAGE-WIN32; the game's menu, a player made, the Terran prequel's briefing and its first mission played and won in the page (depots, a refinery, gas; its score screen), its sound and voices. Run locally as a test

- **Diablo shareware 1.00 (Blizzard, 1997)**: Blizzard's installer (`diablosw.exe`) runs and installs its files in MIRAGE-WIN32; the game plays the Blizzard North logo, its title screen and menus (Storm's dialogs: pictures blitted through their windows' update regions, text in Arial's metrics), a Warrior made and named, Tristram loaded and walked with the mouse in the page. Not played further yet. Run locally as a test

- **Quake III Arena demo 1.11 (id Software, 1999)**: id's installer (`Q3ADemo.exe`, Installer VISE) runs and installs the demo in MIRAGE-WIN32: its wizard, its licence, its files; the game starts in OpenGL on PRISM, its menus, and plays its recorded demos (demo001) at some 45 frames a second in headless Chrome. Mouse and sound not checked yet. Run locally as a test

- **Warcraft III: Reign of Chaos demo (Blizzard, 2002)**: Blizzard's installer (`W3Demo.exe`) runs and installs the demo in MIRAGE-WIN32; the game starts in OpenGL on PRISM (`-opengl -window`) and shows its 3D main menu, its buttons' text included, at some 36 frames a second in headless Chrome. Clicks, sound and a game not checked yet. Run locally as a test

- **Quake II demo 3.14, OpenGL (`+set vid_ref gl`)**: `ref_gl.dll` loading `opengl32.dll` and asking it for every GL function by name; full screen, its Video menu's modes (800x600: the GL surface follows), a new game from the menu, the mouse in play; ~45 fps in Chrome

- **Jazz Jackrabbit 2 shareware 1.21 (Orange Games / Epic MegaGames, 1998)**: `Jazz2.exe` as Epic built it, from its installer read in the page (`src/didi.js`): its splash, then its game window, each frame an 8-bit DIB section `StretchBlt` puts there; the Orange Games logo, the intro video (copied eight bytes at a time through the FPU), the menus (its keyboard through a WH_KEYBOARD hook), the demos, a new game; its sound mixed on a multimedia timer into waveOut. its menu bar (Game, Video, Music, Help) drawn and used

- **Abuse (Crack dot Com, 1996), Xenoveritas' SDL 2 port 0.9.1 for Windows**: a Visual C++ 2022 program on MIRAGE-WIN32: its grey-ramp check, the title, the demo, a game. SDL2.dll and SDL2_mixer.dll made in JavaScript (`machine.hle: ["sdl2"]`, PRISM's SDL): the frames pixel for pixel those of the SDL2.dll beside it, run in x86 (still the oracle, without `hle`), 50 guest seconds in 10.8 s of the host's time instead of 15.1 s. Its engine GPL, its data public domain; the release has no sound effects

- **OpenTyrian v2.1.20221123 for Windows, with Tyrian 2.1's freeware data (Eclipse Productions, 1995)**: its title, the menus, the briefing, the first level played (fire, movement), its music and sound through SDL's audio callback on a thread of the program's. SDL2.dll made in JavaScript (`machine.hle: ["sdl2"]`): its frames pixel for pixel those of the SDL2.dll beside it run in x86 (software renderer), the sound's loudness envelope matching it (0.95); SDL2_net.dll in x86, on a machine with no network
- **Chocolate Doom 3.1.0, 32-bit Windows build, with DOOM 1.9's shareware WAD (tested locally)**: the MinGW-w64 build and every DLL beside it run in x86 (SDL 2.30, SDL2_mixer, libgomp...), drawn through SDL's Direct3D 9 renderer. `node tools/win32/chocolate-doom.mjs` (skipped without the local files) runs `-timedemo demo1` against DOS DOOM.EXE on MIRAGE: 5026 gametics in both, 5024 of 5026 frames the same 6-bit RGB; demo1's frames 273 and 2329 (DOS numbering) differ by one 6-pixel span segment on row 84, shifted about two pixels -- DOS DOOM's assembly span drawer against Chocolate Doom's C, not traced further. Music: on Windows NT Chocolate Doom's OPL driver installs the `ioperm` kernel driver (Cygwin's ioperm.sys) to write the AdLib's ports; src/win32/ioperm.js makes that driver -- its service, `\\.\ioperm`, and its one request, ports opened in the process's I/O bitmap (eight at a time: it asks for 388h-389h, then reads 38Ah to tell an OPL3) -- so its GENMIDI music plays on src/opl.js, the chip DOS DOOM's plays on; its notes are DOS DOOM's, in the same order (the 1044 its timedemo keys, against DOS DOOM's with SB music). Its own OPL emulation (Nuked OPL3 in x86, SDL's driver), the fallback, wanted more instructions a second than the machine has. Start: SDL 2.30 resamples every sound effect from 11025 Hz to the mixer's 44100 Hz with its windowed-sinc resampler, in x87 -- 1.09 G instructions before the first frame, 89% of them in SDL2.dll (genuine guest work, run at the recompiler's usual speed); the image's chocolate-doom.cfg sets `snd_samplerate 11025`, the effects' own rate and DOS DOOM's, and the start is 0.15 G (the timedemo 1.77 M instructions a frame, was 2.05 M). Sound effects heard; keyboard, and the mouse through raw input (SDL's relative mode), in play; ~35 fps in headless Chrome, music on. Gaps filled for it: FISTTP (SSE3; exact mode had it through cpu64's x87), SRW locks and condition variables, msvcrt's `_environ` as data and its wide and 64-bit file calls, GetDIBits's BI_BITFIELDS answer for the screen, IDirect3DDevice9::UpdateTexture, raw mouse input, the ioperm driver

- **Cave Story (Studio Pixel, 2004), Aeon Genesis' English translation 1.03**: `Doukutsu.exe` full screen in 16 bits or in a window: its intro, title, the first dialogue and the First Cave, run headless; GDI draws its text on DirectDraw surfaces (`GetDC`). No OASIS image: Pixel's freeware states nothing on redistribution

- **Undertale demo (Toby Fox, 2013), GameMaker 8**: GameMaker 8's runner (Delphi) starts, unpacks its game, makes its 602 textures and draws through Direct3D 8 in the page (its window on the desktop): the intro, the title, the naming of the fallen human, then the Ruins, walked through with the arrow keys; its music through OpenAL's waveOut device, its sounds through DirectMusic. Run locally as a test

- **Deltarune Chapter 1 (Toby Fox, 2018), GameMaker Studio 2**: The runner starts on a Pentium 4 with 512 MiB, loads its game and draws its intro in its window on the desktop through Direct3D 11 at feature level 9_3 (each shader's level 9 bytecode, on PRISM's Direct3D 9 device model), some 15 frames a second in the page; no sound (XAudio2 missing). Run locally as a test

- **Half-Life: Uplink demo (Valve, 1999)**: `hl.exe` and its software renderer `sw.dll` (`-soft`), the game in `hl.dll`, the HUD in `client.dll`: its first level drawn and its HUD up, run headless (captured at 120 s), as under Wine. No OASIS image: the demo's licence (Sierra, 1999) allows personal use only, not redistribution

## Applications

- **Java 2 Runtime, Standard Edition 1.4.2 (Sun, 2003)**: The JRE from archive.org's j2re-1_4_2_06 installer, its files taken out of the installer's MSI and its .pack libraries unpacked by its own unpack.exe run in MIRAGE-WIN32. `java -version` answers; Java2Demo (Sun's Java 2D demo, its 1999 jar with the images of the 1.4.2 SDK's sources) runs: its intro, its Composite, Transforms and Paint tabs, Swing's controls, its memory and performance monitors. Its messages sent across threads run on the toolkit's thread; its frame on the desktop through DirectDraw's primary surface. java.exe ends with main, System.exit or the frame's close box. HotSpot's code runs at some 42 million x86 instructions a second here (block dispatch the cost). Run locally as a test

- **Unreal Tournament, Game of the Year Edition (Epic, 1999; archive.org's ut-goty, which Epic allows)**: Its maps decompressed by its own UCC.exe run in MIRAGE-WIN32; the first-run configuration, which runs UnrealTournament.exe again to try Direct3D (a child process: CreateProcess, ShellExecute) and offers software rendering; the CityIntro flyby and the menu at 7 guest frames a second, 130 M host instructions a second; in the page with its renderer 3dfx Glide (MIRAGE's glide2x.dll on WebGL), which the configuration now detects, 6 frames a second on a Pentium III profile. With D3DDrv (Direct3D 7: MIRAGE's ddraw.dll on PRISM's Direct3D 9 device model) its intro flybys full screen or in its window at some 25 frames a second. To do: a map played, fog and the chroma key in Glide and Direct3D, OpenGlDrv. Run locally as a test

- **NESticle x.xx for Windows 95 (Bloodlust Software, 1997)**: The NES emulator from archive.org's NESticleVersion0.42 item runs Shiru's freeware homebrew games (Alter Ego, Lan Master) given on its command line, full screen at 60 frames a second in headless Chrome with most of the machine to spare. Its GUI's own menus not checked yet. Run locally as a test

- **Macromedia Flash Player 8 (standalone projector, 2005)**: The projector from archive.org's standalone_flash_player item starts, its menus in the visitor's language (English when the code page cannot write it), and plays a movie given on its command line -- `tools/win32/samples/flash/make-swf.mjs` makes one of our own (shapes turning and moving, 30 frames a second). Movies from archive.org's Flash collection, in headless Chrome: Peanut Butter Jelly Time at its 12 frames a second, Badger at 10 to 23 of its 25; Zoo Keeper's and Fly Guy's title screens; Line Rider, Alien Hominid and The Ultimate Showdown wait at their first screen for a click (not driven yet). Its own renderer is short blocks of x86 (12 instructions on average): it is the recompiler's dispatch that limits it. Run locally as a test

- **Winamp 2.95 (Nullsoft, 2003)**: Installed by its own setup in MIRAGE-WIN32; its main window, equalizer and playlist drawn with its built-in skin, and its demo MP3 played to the end with its spectrum. AVS 2.6.1 (Ctrl+Shift+K, on an MMX CPU) draws its presets in its window, some 15 frames a second at 204x138 in headless Chrome (MMX compiled, some 150 M instructions a second); its editor lists its effects in its tree and opens each one's settings (its sliders not drawn yet). The minibrowser stays empty: it is Internet Explorer's, which is not made here; shortcut menus are not shown yet. Run locally as a test

## Intros

- **Photon Race 2 (4K, NVScene 2008)**: after a few seconds of precalculation: HLSL vertex and pixel shaders, four float16 render targets at once, 192 passes a frame; its music a .mid played through MCI's sequencer on MIRAGE's General MIDI synthesizer

- **Elevated (4K, Breakpoint 2009)**: the mountains after about 1½ minutes of precalculation (24 G instructions): its height map through `D3DXFillTexture`, a quad cut by `D3DXTessellateNPatches` into a million triangles raised by a vertex shader

- **Ergon (4K, Breakpoint 2010)**: at 60 frames a second: its height map a 1024x1024 float16 texture filled by its `tx_1_0` texture shader (`D3DXFillTextureTX`, HLSL's `noise()`), then raymarched

- **Atrium (4K, Breakpoint 2008)**: after some 18 G instructions of precalculation: `D3DXCreateBox` meshes placed by an `ID3DXMatrixStack` and `D3DXVec3TransformCoordArray`, HLSL shaders

- **Darwinism**: its frames run headless with no Direct3D call missing (2026-12-07, PRISM 76f4c23: 11 frames in 30 guest seconds); its fixed-function stage (COLOROP SELECTARG1 of the texture factor) and stencil still to be seen in the page

- **Wishful Twisting**: after 13 G instructions it calls `IDirect3DDevice9::Reset` with its creation parameters, which PRISM now has: headless it goes on to 1,253 frames in 180 guest seconds (2026-12-07, an `ID3DXMatrixStack`, 700,000 calls a frame); its picture still to be seen in the page

- **Stiletto**: its skinned mesh and its nine Tahoma words are made and it presents headless; it draws with the fixed function (lights, material, no shader). Its camera moves

- **Polystreptikum (2007)**: past dx8vb.dll's D3DX math and its letters drawn into a DIB section, its synthesizer divides by zero: it plays the instruments of XP's `gm.dls`, which MIRAGE does not ship (read as zeros)

## Linux programs (MIRAGE-LINUX, `machines.html?m=linux`)

- **GLQuake 0.97 for Linux (`glquake-1997`, 3dfx)**: id's Voodoo build: `libMesaGL.so.2` and its fxMesa calls made in JavaScript, PRISM's `gl.js` on WebGL2, 640x480; SVGAlib's keyboard and mouse; its demos, its menu; ~37 fps in Chrome

- **Quake II 3.20 in OpenGL (`quake2-gl-1998`, `ref_gl`)**: `ref_gl.so` dlopens `libGL.so` (`+set gl_driver libGL.so`) and finds fxMesa by dlsym; 640x480, the gamma Glide read from `SST_GAMMA`; its demo, its menu; ~30 fps in Chrome

- **Tux Racer 0.61 (Sunspire Studios, 2001; `tuxracer-2001`, Debian woody's)**: Its own i386 binary on glibc 2.2.5, Tcl 8.3 and libstdc++ 2.95; libSDL, libGL and libGLU made in JavaScript (OpenGL on PRISM's gl.js, its mipmaps by PRISM's glu.js); the title, the menus, a practice race, the keyboard; ~47 fps in Chrome. The sound is off (SDL_mixer needs SDL's audio conversion and files)

- **SuperTuxKart 0.6.2 (2009; `supertuxkart-2010`, Debian squeeze's)**: Its own i386 binary on eglibc 2.11, PLIB 1.8.5 and libstdc++ 6; libSDL, libGL, libGLU and the GLUT shapes it uses made in JavaScript (PRISM's gl.js, its display lists); the menus, a race driven at the keyboard (the 4th place on the grid rolls back down its slope until you accelerate); ~50 fps in Chrome. No sound yet (OpenAL Soft finds no device); 100 MB of data

- **node in HLE (`oasis-node`, on BusyBox)**: JavaScript, not x86: MIRAGE's own `node` (Node 26's API in JavaScript, CommonJS and ES modules), a process of MIRAGE-LINUX started by BusyBox's x86 shell; scripts, `-e`, `-p`, pipes both ways, `#!/usr/bin/env node`; the same output as Node 26 on tools/node's scripts

- **TypeScript 6.0's `tsc` (`oasis-typescript-6.0`, on `oasis/node`)**: JavaScript on MIRAGE's node: a file, a project with its tsconfig, declarations and source maps, its errors, `--init`, `--watch` -- the same output as on Node 26

- **npm 11.20 (`oasis-npm-11.20`, on `oasis/node`)**: JavaScript on MIRAGE's node: `npm init`, `npm install` from the registry (71 packages for express and chalk), from a folder or a tarball, `npm run`, `npx`, `npm ls`, `npm pack` -- no `npm audit`

- **CPython 3.15 for WASI (`oasis-python-3.15`, on BusyBox)**: WebAssembly, not x86: the CPython project's own WASI build, a process of MIRAGE-LINUX started by BusyBox's x86 shell; scripts, its stdlib and files; the REPL in Chrome (JSPI), not in Safari
