# What's new

What changed in MIRAGE, as [OASIS](https://oasis-images.pages.dev) runs it, newest first. The details are in
the [commit history](https://github.com/jfrelat-lab/mirage-x86/commits/main).

## 2027-01-02

- Android games made of a web page now run in the browser itself: Breakout 71 plays.
- So do those whose page has its pictures, styles and other pages beside it: 12345 Learn Counting, Accelerrace, Naqbu.
- Android games built with Capacitor start too: Hexsweeper plays.
- An Android game's settings, scores and databases are now written as a phone keeps them, for a page to keep between visits.
- Android games speak your browser's language where they have it, and their links to the web open in a new tab.
- More Android games written in Java play: Tri Peaks, Lexica, and Gauguin's keypad in place.

## 2027-01-01

- Android games built for 64-bit x86 only, and those built on SDL 2, now run: Brogue CE plays from its own APK.
- More Android games written in Java start: SudoQ, Gauguin and Blokish from F-Droid.
- Android swiping games can be played with the arrow keys, for the images that ask for it (Subway Surfers).
- Android games start faster when they post many small tasks at once: Cut the Rope's start is about four times quicker.
- Android games that use Google's billing or telemetry libraries no longer log errors where a phone would simply have no Play Store.
- Anarch RE plays on Android, as F-Droid built it and compiled from source by PRISM: two new images.
- Android games built on SDL 3 run their own code over an SDL made in JavaScript, faster than the one they carry.
- 32-bit programs under paging run faster where a short branch was taken at nearly every pass: Anarch RE draws its levels a fifth faster.

## 2026-12-31

- Tux Rider on Android can run with its native library compiled from source by PRISM instead of its x86 build: a new image beside the original.
- Big games under paging keep more of their translated code when the browser has room for it: Subway Surfers runs two to four times smoother.
- Subway Surfers plays on Android: Unity games whose Java threads wait on native code, read compressed data from their APK and draw on their own EGL surface run and show their picture.

## 2026-12-30

- Angry Birds plays its first level on Android: threads that wait on their pipes no longer spin and starve its loading.
- Android games' native code has zlib (libz.so): compressing and decompressing, all at once or by parts.
- Flappy Bird plays on Android, its ad library left quiet on a phone without Play services; Angry Birds starts up to its title screen.
- Android games that draw with OpenGL from a thread of their own, or wait in a loop on the main thread, run: Doodle Jump plays, and the 2048 of F-Droid shows its coloured board and takes the arrow keys.
- DOS programs that create files the DOS 4 way (extended open, create new) get their file: DJGPP's gcc makes its temporary files.
- The exact x87 stores and loads packed BCD at full precision: Borland C++'s printf prints its last digits as a 387 does.
- Android games run on a processor with SSE2, their sound no longer stalls the game, they take OpenGL ES 2.0, and one that opens in landscape after its launcher starts that way: Jetpack Joyride reaches its title screen in local tests.

## 2026-12-29

- Android games that read their own APK, write their own sound, use the old Apache HTTP client or look for a network, a SIM or a location go further offline: Fruit Ninja starts in local tests.
- Android games are shown in a phone's body, its buttons under the screen, or beside it when the game is held on its side; full screen stays bare.
- Android games whose native code runs threads, and those whose SDKs start themselves from the manifest, go further: Cut the Rope reaches its logo in local tests.
- Android games whose OpenGL view waits to hear of its surface now draw: Cut the Rope shows its first screen in local tests.
- Android games go on past their consent screen and introduction video, and a native thread no longer loses another's Java objects: Cut the Rope's first level plays in local tests.
- Android games on a touch screen take several fingers at once, and the device's keyboard comes up only when a game asks for text; Google Play's error dialog no longer stops a game.
- Android games with radio buttons, maps kept as compiled XML and centred status bars, and surfaces of a fixed size go further: Andor's Trail's first map shows in local tests.

## 2026-12-28

- More Android games start in local tests: HyperRogue in native code, Anuto, Simple Solitaire and Andor's Trail; Unciv now shows its text.
- Larger Android games and applications start: Pixel Wheels races, Antimine shows its menus and Unciv reaches its first screen, in local tests.
- Android games written in Java with OpenGL ES 2 begin to run: a pinball plays whole, its nine tables included, in local tests.
- Android games made with libGDX run: AppleFlinger, Shattered Pixel Dungeon and Klooni 1010! play in local tests.
- More Android games run, with their themes, animations and gestures: Flow It and BobBall play in local tests.
- Android applications made with AndroidX and Material run, with databases, drag and drop and Java 8: Minesweeper and Chess, against its computer player, in local tests.
- Android applications whose work is done by a program of their own run, with drop-down menus, help pages with links and switches: Simon Tatham's Puzzles, in local tests.

## 2026-12-27

- MIRAGE's showcase is now [OASIS](https://oasis-images.pages.dev): every game, demo and intro it showed is an image there, and its old address leads to it.
- A first Android game plays in OASIS (`android/tuxrider`, on the page's new Android machine): Tux Rider, from its own package with no Android, with its music and sounds.
- Android applications written in Java, with their screens, lists of settings, dialogs and drawings, begin to run: a chess clock and a small game play in local tests.
- Android games have Android's navigation bar, under the screen or beside it on a phone held sideways: Back, Menu and a level that leans the phone.
- Daggerfall Unity (Unity 2019), with the 1996 game's files, starts its game and plays its opening film in a local test.
- Large Windows games start sooner and take less memory: a file is unpacked when the game first reads it.
- Large games no longer slow to a crawl after a few minutes of loading.
- Windows programs see their files and folders with the capitals they were given.
- Direct3D 11 games that draw many small things run faster.

## 2026-12-26

- Windows games that need a Direct3D 10 or 11 card start: Fungus Cave and Cave (Unity 2019) play in local tests.
- Windows programs receive the processor's faults as Windows gives them, and C# games go on after a null reference.
- 32-bit Linux and Windows programs run faster, and large ones no longer slow to a crawl after a minute or two.
- `oasis serve` gives files that begin with a byte order mark unchanged.
- Windows games made with Unity 5 start: Prosperity Wars (2017) shows its map and menus, The Legend of Z (2016) and Unitystation (2017) their opening screens, in local tests.
- Windows programs with many waiting threads run faster.
- Windows programs made to use more than 2 GB of addresses get them.
- Windows programs that read the system's font files find them: Unity 4 games show their texts.
- Direct3D 9 games that open on a settings window show their picture at its full size.
- Linux games made with Unity 4 start on the JavaScript X11 and OpenGL libraries: Unitroids reaches its menu, with its music, in a local test.

## 2026-12-25

- Windows games made with Unity 3 and 4 start: Life in Shadows (2011) and Zineth (2012) reach their 3D worlds in local tests.
- Windows programs can bring their own fonts.
- Direct3D 9 games show their compressed textures whole and can choose among the screen's sizes.
- GIMP 1.2 runs in OASIS (`linux/gimp-2002`): Debian's own 2002 build on a real X server, with its filters and saved pictures.
- OpenArena plays in OASIS (`linux/openarena-2008`): Debian's own 2008 build in OpenGL, against bots.
- Linux SDL 1.2 games that aim with the mouse capture it on a click.
- Direct3D 9 programs take a little less of the computer to draw.
- The keyboard types in programs on an X server, and an image can leave the pointer free instead of capturing it.
- OpenTTD plays in OASIS (`linux/openttd-2010`): Debian's own 2010 build, with free graphics and sounds.
- Linux programs can ask how much room a drive has left.
- Linux and Windows games use much less of the computer while they wait.
- Warzone 2100 plays in OASIS (`linux/warzone-2010`): Debian's own 2010 build in OpenGL, with its first campaign, music and saved games.
- Linux OpenGL games that load GLee or GLEW start under SDL.
- DOS games that look for an AdLib by reading its timer, Wolfenstein 3D among them, always find it.

## 2026-12-24

- SuperTux plays in OASIS (`linux/supertux-2005`): Debian's own 2005 game, with its music.
- The Battle for Wesnoth 1.2 plays in OASIS (`linux/wesnoth-2006`): Debian's own build, with two campaigns and its music.
- Linux programs made of many shared libraries, The Battle for Wesnoth among them, load faster.
- Linux programs find the user's home directory, `/root`, and can keep their files there.
- A machine's screen shown smaller than it is drawn is smoothed: small text stays legible.
- Linux games may open a library while they run through SDL 1.2, and stretch pictures with it.

## 2026-12-23

- Linux programs run from the command line can reach the Internet with `--net`: names, TCP and their own encryption; this computer and its local network stay out of reach.
- Python compiled by PRISM has its `ssl` module: httpx works, and HTTPS from Python itself.
- Windows programs read their AVI videos through AVIFile, Microsoft Video 1 included, and find Visual C++ 2005's runtimes.
- Windows dialogs are laid out in the font they ask for, and show their pictures whole.
- Windows and Linux programs reach all of PRISM's OpenGL, ARB vertex and fragment programs included.
- Windows programs that lean on the C runtime's small functions run faster.
- Windows programs that play their music with FMOD 3 find the sound card.
- Direct3D programs that compute their scenes with D3DX's matrices run faster.
- A Windows program whose first window is a dialog owned by another program's window shows it.
- Windows programs that draw many texts into bitmaps, or hold hundreds of textures, no longer run out of memory.
- Windows programs load JPEG and BMP pictures through OLE.
- Windows OpenGL programs may use several contexts and draw off screen.
- Three more Windows demos play: Iconoclast, Chaos Theory, Lifeforce.
- Windows programs may change directory through the C runtime again.
- Direct3D 9 programs draw faster when their vertices carry colours, and fill rectangles of a surface.
- Programs that make and drop large OpenGL buffers no longer run out of memory: Craft for Windows stopped after 42 seconds.
- More Windows demos start and play: Candytron, Poem to a Horse, .the .popular .demo, .the .product, Masagin -- 3D sound devices, tessellated text, volume textures, keyboards and mice read through DirectInput 8.
- Games translated ahead of time to C play on past what was recorded: most of the paths and jump tables the recording never took are translated too.
- NumPy, from Debian's 32-bit packages, computes on MIRAGE: the SSE2 instructions it needs are all there, and 32-bit programs can clear their floating-point exceptions.
- Programs compiled by PRISM can run several threads.
- Linux programs: large writes to the screen no longer stop the machine, and files keep their access time.
- 32-bit Linux and Windows programs start much faster and run faster, most of all small commands and compilers.
- 64-bit Linux scripts that start many short programs run about a quarter faster.
- 32-bit programs that compute with SSE floating point run several times faster: NumPy's loops, three to five times.
- 32-bit programs that shift by a variable count, or shift 64-bit numbers, run faster: decompressors, random numbers.
- Windows demos that compute with MMX or single precision run faster: Heaven Seven goes from 20 to 27 frames a second.
- htop, from Debian's package, joins the Linux images: MIRAGE's own processes, live. /proc now describes each process, and the text console knows the function keys and what full-screen programs ask of it.
- Linux programs: Ctrl-C or a signal reaches a program busy computing, a command started in the background runs after the shell has carried on, and running out of memory is an error the program sees instead of the machine's end.
- Craft, Michael Fogleman's Minecraft-like, runs from its author's own Windows build.
- Programs compiled by PRISM receive signals as on Linux: handlers, masks, interrupted waits. A sleep that a signal ends says what was left of it, and 64-bit programs have their alarm and interval timers.
- Images made of Debian packages open sooner: the packages are fetched together and unpacked on several cores.
- SDL 1.2 programs that read their pictures pixel by pixel load faster: Frozen Bubble.
- 32-bit programs whose compiler keeps its floating-point results in 80 bits (GCC's) run faster, Craft by half, and very large and very small numbers no longer become 0 there.
- A program compiled by PRISM that computes in the background lets the shell that started it go on.
- 64-bit programs that hash or multiply large numbers (SHA-512, BLAKE2, big integers) run noticeably faster.
- Interpreters compiled by PRISM (Lua, QuickJS) run several times faster, and Ctrl-C ends their endless loops; Direct3D 9 programs draw closer to Windows.
- Programs translated ahead of time to C, an experiment, open in a window of their own with keyboard and sound; games still stop as soon as play leaves what was recorded.

## 2026-12-22

- Large programs on Linux and booted systems no longer slow to a crawl after a while: the code MIRAGE has finished with is given back to the browser.
- Frozen Bubble 2 plays from Debian's own packages, its cannons and text with their transparent edges.
- A DOS game that flips its display pages through the BIOS still finds the video card's port where the BIOS keeps it.
- The x87's packed-decimal load and store work: a program that prints its numbers through them no longer gets nothing written.
- Games translated ahead of time to C can now take over the timer before unpacking themselves, as Commander Keen 3 does, and stay exactly as in MIRAGE (tested locally).
- Games translated ahead of time to C can now draw in the EGA and VGA's 16-colour modes and in Mode X, and stay exactly as in MIRAGE.
- Games translated ahead of time to C can now be ones that move or unpack their own code, draw in 256 colours or set the x87 to single precision, and stay exactly as in MIRAGE (tested locally with Juggler).
- Two more intros, one of them steered by the mouse, and text-mode programs that wait for a key are translated ahead of time to C and stay exactly as in MIRAGE (tested locally).
- ETH Oberon boots to its desktop on the PC, where it used to stop at "OBERON loading…".
- Today's Debian programs load MIRAGE's own SDL, and a program using SDL 1.2 and SDL 2 at once gets its sound without crashing.
- KolibriOS and v86's small Buildroot Linux boot on the PC straight from v86's own image host, with no copy kept here.

## 2026-12-21

- A machine too small for a VESA screen no longer offers one: Void 3 there stops with its own message instead of crashing MIRAGE.
- A DOS game spread over many code segments, The Blues Brothers, is translated ahead of time to C and stays exactly as in MIRAGE (tested locally).
- A PC image keeps what it writes on its disks in your browser between visits: a file saved under FreeDOS is still there; OASIS forgets it on request.
- Moon-Buggy plays from Debian's own package, both without a kernel and on MIRAGE's own Linux, whose disk now carries a library's links.
- A PC image can build its boot disk in the page first: sectorforth is assembled from its author's source by Debian's nasm, then boots.
- BASIC, LISP and Forth in a boot sector now type their authors' own examples as they start: Pascal's triangle, LISP written in LISP, FizzBuzz.
- The boot sectors (TetrOS, Floppy Bird, BootChess, SectorLISP…) are OASIS images now, fetched from their authors; the home page links every PC image.
- A first DOS .EXE game, Alley Cat, and four more intros are translated ahead of time to C and stay exactly as in MIRAGE (tested locally).
- MIRAGE's own small Linux boots as a PC image, its files fetched from their release and checked before they boot.

## 2026-12-20

- 64-bit Windows programs start in the page; their resources and OpenGL shaders are read as on Windows.
- 64-bit Windows programs that wait for their next frame no longer slow the page down.
- OpenGL text drawn from Windows fonts shows, after shaders too.
- Windows images can ask for a larger desktop; a 1920x1080 desktop no longer stays black.
- The PC boots OASIS images: FreeDOS from its own disk, the image's files on a second disk, D:.
- A booted image can install its files on the system's own disk and start its program by itself.
- PC images can boot a CD or a Linux kernel on its own, and a booted Linux no longer loses its first key.

## 2026-12-19

- Windows programs: fonts can be listed; dialog bitmaps, multi-line buttons and long drop-down texts show as on Windows.
- Windows programs: directories they create exist; GNU sed (including -i) and doxygen run.
- 64-bit systems start much faster where they run many short programs (Linux's udev, boot scripts).
- ISOLINUX boot menus start on their own instead of stopping at "boot:" (CachyOS's CD).

## 2026-12-18

- 64-bit Linux programs start faster: .NET about 8 % less time.
- NetBSD 11.1 (64-bit) boots to its installer.
- FreeBSD 15.2 (64-bit) boots to its installer.
- Haiku R1/beta6 (64-bit) boots to its welcome window.

## 2026-12-17

- .NET 10 runs in 64 bits, ASP.NET sites included; Go compiles programs in its own image.
- Java runs in 64 bits: Tomcat serves JSP pages.
- Linux programs can watch files for changes.
- 64-bit Linux programs start and run about 13 % faster.
- Ruby on Rails 8 runs in 64 bits, with its SQLite database (tested locally).
- 64-bit Linux programs read and print decimal numbers exactly.
- Linux programs can lock files and share them in memory, and long-running ones no longer run out of addresses.

## 2026-12-16

- Docker's own 64-bit Node.js 22 (`node:22-alpine`) runs, unmodified, from its shell script of an entry.
- Keep works for 64-bit Linux programs of several processes or threads, Node.js among them.
- Large Linux programs start faster: that Node.js about a quarter less time.
- 64-bit Linux programs run faster: Node.js starts sooner, handles JSON a quarter faster and calculates twice as fast.
- 64-bit programs that compute on vectors of floating-point numbers run 3 to 9 times faster.

## 2026-12-15

- A PRISM game on the DOS machine shows its frames a second and the most it could reach, as PRISM's own page does.
- MIRAGE's DOS runs the DOS games PRISM compiles, Heretic and Jump 'n Bump: their .EXE is started from the prompt like any other, and OASIS's DOS images are built in the page.
- Atrium runs twice as fast after its precalculation; the "Preparing" panel leaves once the picture moves and has a close button; machines.html and dos.html can show the machine alone (?embed), for OASIS's run page.
- Neverball plays in OASIS twice: Debian 8's own binary on an SDL 2 made in JavaScript (`linux/neverball`), and the same release compiled by PRISM (`linux/neverball:prism`).

## 2026-12-14

- Tux Racer and SuperTuxKart compiled by PRISM play in OASIS (`linux/tuxracer:prism`, `linux/supertuxkart:prism`), drawn by WebGL2.
- PHP 8.6 compiled by PRISM runs scripts and serves pages in OASIS (`linux/php:prism`), starting twice as fast as the i386 build.
- DOOM compiled by PRISM no longer freezes the page.
- DOS games compiled by PRISM run in a page, in their monitor's 4:3 shape and at their own speed: Jump 'n Bump, Heretic's shareware.
- Programs compiled by PRISM show their frame rate.
- Tux Racer has its music and its sounds, Debian's build and PRISM's.
- SuperTuxKart compiled by PRISM starts its races about a third faster.
- Programs compiled by PRISM download about ten times less, and no longer fetch the sources they were built from.

## 2026-12-12

- PHP 8.6 runs in OASIS (`linux/php-8.6`), its built-in web server shown in the page; 21 well-known Composer packages give the same output as in Docker.
- Linux programs start other programs as musl's `posix_spawn` does: PHP's `exec`, `system` and `proc_open` work.
- POSIX timers reach Linux programs, even in a loop without system calls (PHP's `max_execution_time`).
- An OASIS image can come in tags over a shared base: `linux/doom:gcc-1997` and `linux/doom:prism`.
- Programs compiled by PRISM open X's core fonts (Abuse).
- OASIS's libSDL 1.2 runs Linux programs that draw their own pixels, not only OpenGL ones.
- Windows games' DirectSound sounds are heard together, each with its volume, balance and speed.
- Simon Tatham's puzzles for Windows are playable (Mines), their shapes drawn as Windows 2000 draws them.
- Windows programs compiled from source by PRISM run on MIRAGE's Windows desktop.
- Typing works in dialogs that leave the keyboard to Windows.
- Quick taps and double clicks reach Linux programs running on X11.

## 2026-12-10

- A C program compiled by PRISM runs as a Linux process in OASIS (`linux/prism-kwc`).
- In a page, an OASIS image takes its PRISM programs already built, or compiles them itself.
- FreeCiv's client, compiled by PRISM, connects to its server in OASIS: programs written in JavaScript no longer lose their turn while the clock runs ahead.
- Go programs such as esbuild's native binary start faster the second time.

## 2026-12-09

- The 64-bit PC's clock can be set to a chosen speed, or to an auto mode that keeps up with real time.
- `npm audit` works, on the command line and in OASIS Live.

## 2026-12-08

- 64-bit Alpine Linux boots from its CD to the login prompt.
- 64-bit OpenBSD starts its installer.

## 2026-12-07

- The DOS player's text screen can be selected and copied like any text, and a SAVE button downloads the files a program wrote.
- DOS 1's file calls work, for the oldest programs that still use them.
- The clock chip now ticks its once-a-second update and rings its alarm, which Linux's clock tool waits for.
- A page address can set the machine's starting date and time with `?date=`.
- Plan 9 boots to its shell.
- The clock keeps running under systems that never call the BIOS timer, such as Plan 9 and Linux.
- The bare PC has APICs whenever it has ACPI, the interrupt controllers modern systems expect: Linux 4 runs its timer and devices on them.

## 2026-12-06

- X programs without an X server take the mouse and every key as the real server gives them, rest while they wait for input, and show what they draw with X's own drawing calls.
- The bare PC can have ACPI (a checkbox on the boot page): ReactOS gets past its kernel to its desktop, and Linux switches the machine off when told to.
- 64-bit Linux programs can draw in OpenGL under X, with libGL and libX11 answered in JavaScript, picture for picture as the 32-bit ones (tested locally).
- The bare PC has an x86-64 processor: memtest86+ and Tiny Core's 64-bit CorePure64 boot from their own CDs, as on a real PC.
- Programs translated ahead of time to C can now be played with their own keyboard handler: Digger and Lode Runner played from scripted keys, and two more intros, stay exactly as in MIRAGE (tested locally).
- Packed 64-bit Linux intros unpack and start their real program, as their 32-bit unpackers hand over to it on Linux (tested locally).
- Blender 2.49, Debian's own 32-bit build, opens its interface with no X server, and renders the default scene as PRISM's build does (tested locally).
- 32-bit Linux programs that shrink and regrow their heap get clean memory back, as on Linux.

## 2026-12-05

- X11 DOOM, and Quake II in OpenGL under X, start at once with no X server to wait for: their windows are drawn in JavaScript, picture for picture as the real server shows them.
- A whole DOS game, Lode Runner, is translated ahead of time to C and runs its demo exactly as in MIRAGE (tested locally).
- Ruby 3.4 runs from Docker Hub's 32-bit image: irb at the prompt, scripts, gems, processes, threads and sockets, as in Docker (tested locally).
- 32-bit Linux programs start sooner when they map and unmap memory often, and Ruby's hashing runs faster.
- Code is translated faster, and SSE2's integer instructions run inside the translated code: Ruby starts and hashes sooner.
- React Router serves its pages, from its production and dev servers.
- lightningcss and @parcel/watcher install and run, as their WebAssembly builds.
- Astro's dev server shows its pages, and Astro builds on the command line too.
- Yarn 4 installs and runs projects as on Node, Plug'n'Play included.
- SvelteKit builds a site and serves it as on Node.
- Node programs can decompress Brotli, and write Brotli files any decoder reads (stored, not yet compressed).

## 2026-12-04

- Chocolate Doom's music plays on the same sound chip as DOS DOOM's, and the game starts several times sooner (tested locally).
- Docker Hub's official images run in the page as their 64-bit builds -- alpine, debian, busybox, python -- and Keep works on them; `i386/` still names the 32-bit ones.
- 64-bit Linux programs run faster, shell scripts in Docker's amd64 images among them.
- pnpm installs projects and their workspaces as on Node.
- SvelteKit's dev server runs.
- The Node and npm images have bash as their shell, git and GNU's core tools; npm runs its scripts with bash.
- npm installs the WebAssembly build of esbuild, Rollup and SWC where their native one cannot run, so Vite compiles TypeScript and JSX, and tsx and tsup work.
- 64-bit programs can use SSE3, SSSE3 and SSE4.1, so macOS programs built with Apple's default settings run.
- Windows games built with MinGW and a recent SDL 2 run, their mouse aiming included: Chocolate Doom plays (tested locally).
- Node has its interactive prompt: type `node` in a terminal for a REPL in colour, with history and top-level await.
- Many more npm packages give the same output as on Node: HTTP clients, loggers, jsdom, Babel, archives and terminal prompts among them.
- Node programs can fork processes that message their parent, so Vitest and Jest run their tests.
- Mocha's, Fastify's and Hono's examples, and sql.js, give the same output as on Node.
- 64-bit macOS command-line programs written in C run from the command-line tool, their system library made anew (not in a page yet).
- 64-bit macOS programs can start other programs, use signals and run threads.
- The 64-bit CPU can run an operating system: a 64-bit Linux kernel boots to a shell (not in a page yet).
- OASIS Live opens a project's folder from your computer, picked or dropped on the page.
- OASIS Live has a file tree; a project opens on its package.json and its main file.
- Linux programs start sooner, and code that rotates and multiplies runs faster.
- Node programs can start worker threads, so logging with pino and its pretty printer works.
- 64-bit Linux programs built against glibc run, Debian's own shell and core tools included.
- 64-bit Go programs run: goroutines, timers, signals, subprocesses and web servers included.
- Docker's 64-bit Alpine, Debian and Go images start from the local Docker, in the page or the terminal, with an interactive shell.

## 2026-12-03

- A server's preview shows its answer as it comes, live event streams included.
- A server's preview can use WebSockets.
- OASIS Live has a Fastify example: a chat over a WebSocket.
- npm install is faster.
- Node's fetch works in a machine: a program can call its own server, or npm's registry.
- OASIS Live has a Vite example: its preview follows your edits as you type.

## 2026-12-02

- Most of the official Express examples run on Node.js, sessions, logins and request logs included.
- OASIS Live's terminal fits its frame, and clear empties it.

## 2026-12-01

- A web server running in the Linux machine, such as a Node.js app, can be previewed in the page.
- Express runs on Node.js.
- OASIS Live: write a Node.js program in the page and run it.

## 2026-11-30

- Node.js programs can run TCP and HTTP servers, reached from the machine's other programs.

## 2026-11-28

- The home page and the machines' shelves show games apart from the demoscene's intros, and on Linux the programs apart from the games; the systems gallery, newest first, adds Windows NT 3.51 and Windows 2000.
- Quake and Quake II show a title card instead of their screens, as their licences ask.
- Node.js, npm, Python and TypeScript have their pictures on the shelf.
- Windows programs that draw in software, such as Quake II, run faster.
- Programs run faster on every machine: the translated code keeps the processor's registers where the browser's own compiler can hold them.

## 2026-11-27

- **OpenTyrian** on the Windows machine: Tyrian 2.1, its music and sound, on the SDL 2 made in JavaScript.
- **npm 11.20** on the OASIS shelf (linux/oasis-npm-11.20): `npm install` fetches packages from npm's registry, `npm run` and `npx` run them, on MIRAGE's node.
- node made by MIRAGE compresses and decompresses (zlib): deflate, inflate, gzip and gunzip, at once or as streams.
- node made by MIRAGE runs ES modules: `import` and `export`, `.mjs` files, packages of `"type": "module"`, `import()` and top-level `await`.
- **Abuse** on the Windows machine now runs on an SDL 2 made in JavaScript: the same picture as its own SDL, for less of your browser's time.

## 2026-11-26

- **TypeScript 6.0** on the OASIS shelf (linux/oasis-typescript-6.0): `tsc` compiles, checks and watches on MIRAGE's node, from npm's own tarball.
- BusyBox's `time` no longer prints hours of user time on the Linux machine.
- MIRAGE's own components are named as Docker names its images: linux/oasis-node and linux/oasis-python-3.15 on the shelf, a version in a name where several could stand side by side (the old names still lead there).
- **Node.js made by MIRAGE** on the OASIS shelf (linux/oasis-node): `node` runs scripts on your browser's own engine, started from a BusyBox shell, in pipes with the Linux commands.
- node made by MIRAGE watches files (fs.watch, fs.watchFile): TypeScript's `tsc --watch` recompiles as you save.
- A file made again after being deleted on the Linux machine is kept with the rest of what its programs wrote.
- node made by MIRAGE starts programs of its own (child_process): the shell, BusyBox's commands, another node.
- BusyBox's `sleep` waits again on the Linux machine.
- **Python 3.15 for WASI** on the OASIS shelf (linux/oasis-python-3.15): CPython's own WebAssembly build, started from a BusyBox shell in the page, in pipes with the Linux commands.
- Programs built with wasi-sdk find their files by absolute and by relative path alike.
- **Python's REPL** on the Linux machine: a WebAssembly program now waits for what it reads -- the keyboard, a pipe -- where the browser can suspend it (Chrome).
- Text pasted into a machine's screen, or typed through an input method or a phone's keyboard, now reaches the program.

## 2026-11-25

- **WebAssembly on the Linux machine**: a program built for WASI runs there as a process of its own, started from the shell like any other, in pipes, on the same files.
- A Linux program writing into a pipe nobody reads now stops, as `yes | head` expects.

## 2026-11-24

- **Keep** in the DOS player saves the running title in your browser; its next start goes on from that moment (a demo's precalculation, a game's level). **Forget** starts it afresh.
- **Keep** on the Linux machine too: a shell, a Python or a Node already started comes back as it was, its files and its screen with it.
- Kept moments are many times smaller.
- A Linux program that writes over a file of its image now changes its own copy, and the change is kept with your home.
- **Node.js from Docker Hub**: i386/node:10-alpine starts its REPL on the Linux machine and runs scripts, timers, files and child processes.
- Linux programs can make their own threads and wait on several files at once.
- Scripts starting with `#!` run through their interpreter on the Linux machine.

## 2026-11-23

- **From Docker Hub** on the OASIS page looks up an i386 image, shows what it will run, and starts it on the Linux machine; a link starts it again.
- Linux images keep your files in their home directory between visits, in your browser; the OASIS page lists and forgets them.
- `touch` and programs that set a file's time work on the Linux machine.
- Docker images run as the user they declare.
- **SuperTuxKart** (2009) races on the Linux machine: Debian's own build, at the keyboard (no sound yet).
- **Docker Hub images in the browser**: an i386 image (BusyBox, Python on Alpine) runs on the Linux machine with no Docker anywhere.
- **Tux Racer** (2001) plays on the Linux machine: Debian's own build, its menus and races, at the keyboard.
- Linux programs that sleep briefly each frame are no longer held back in the page.

## 2026-11-22

- **Direct3D 7** for Windows games: Unreal Tournament's Direct3D renderer draws its intro, full screen or in its window (tested locally).
- Windows programs loaded high in memory no longer have their heap grow over them.
- DOS programs that set the palette with word writes get their first colour component.
- Symetrie draws as on a real PC: multiplications now set the sign and zero flags the way the processor does.

## 2026-11-20

- **Unreal Tournament** (1999) starts on the Windows machine: its first-run configuration, its intro and its menu, in software rendering and in 3dfx Glide (tested locally).
- **3dfx Glide** for Windows games: MIRAGE provides glide2x.dll, drawn with WebGL.
- Windows programs can start other programs, and a thread's windows close when it ends.
- Windows programs that use MMX on several threads no longer corrupt one another (Unreal Tournament on a Pentium III, Winamp's visualizer).

## 2026-11-18

- **Warcraft III's demo installs and starts** on the Windows machine, its 3D main menu with its buttons' text (tested locally).
- Java programs end when they are done or closed, and C++ exceptions in Windows programs are caught as Visual C++ catches them.
- **Java2Demo**, Sun's Java 2D showcase, runs on the Java 2 Runtime 1.4.2: its Swing window, its tabs and their animations (tested locally).
- **Java 2 Runtime 1.4.2** starts on the Windows machine: `java -version` answers, and Swing programs begin to open their windows (tested locally).
- **NESticle for Windows 95** (Bloodlust Software, 1997) emulates the NES on the Windows machine, at 60 frames a second (tested locally with freeware homebrew games).
- **Flash Player 8 plays well-known Flash movies and games** (Badger, Peanut Butter Jelly Time, Zoo Keeper, Fly Guy, Line Rider and Alien Hominid's menus; tested locally): a crash in its memory management fixed.
- **Windows programs run faster**: floating-point work, the C library's sorting, MMX code and thread locks no longer take the slow road (Warcraft III's menu from 24 to some 36 frames a second, Winamp's AVS at twice the speed).

## 2026-11-17

- **Winamp 2.95 plays MP3s** on the Windows machine, in its built-in skin, with AVS visualisations (tested locally).
- **Windows dialogs** have their frames and captions, overlapping windows cover one another as on Windows, and tree views are drawn and work.
- **Windows programs' text and pop-up windows** are drawn where they were missing, and a program's first dialog is centred as on Windows.
- **Windows' look, checked against Windows 2000**: captions with their icons and buttons, menus and buttons in Windows' font, focus rectangles, scroll bars, message box icons, windows at their right size.
- **Windows' common controls**: tabs, progress bars, sliders, spin buttons, lists with columns, toolbars and status bars are drawn and work.
- **Macromedia Flash Player 8** (the standalone player) plays Flash movies on the Windows machine (tested locally).
- **Windows programs speak your language**: a program that ships several takes its menus and texts in your browser's language.
- **Quake III Arena's demo installs and plays** on the Windows machine (tested locally).
- **Windows setup programs**: their texts, licences and destination folders work (Installer VISE's).

## 2026-11-15

- **Deltarune Chapter 1 (2018) starts on the Windows machine** and draws its intro (tested locally): Direct3D 11 games begin.
- **Diablo's shareware plays** on the Windows machine: its menus, a hero made, Tristram (tested locally).
- **Windows text in Arial, Times New Roman and Courier New** takes the room it takes on Windows.
- **Jazz Jackrabbit 2 plays again**: it stopped at start since 2026-11-13.
- **The Undertale demo (2013) plays on the Windows machine, with its music and sounds** (tested locally):
  GameMaker 8's games, written in Delphi and drawn with Direct3D 8, run.

## 2026-11-14

- **StarCraft's shareware demo plays its first mission to victory** (tested locally; its licence forbids
  offering it here).
- **The mouse in Windows games**: a game that draws its own cursor follows the pointer directly; the
  pointer is only locked for games that aim with the mouse.

## 2026-11-13

- **WinQuake runs full screen through DirectDraw**; its windowed modes remain in Video Options.
- **StarCraft's installer runs and installs the game** (tested locally).
- **Windows dialogs**: drop-down lists, list boxes and group boxes work.
- **Windows drawing**: Solitaire's empty places and dragged cards are drawn correctly.
- **The Windows desktop**: splash screens sit in the middle of the desktop, message boxes are shown, a
  program that quits leaves its icon to start it again, and the desktop's size can be chosen (640x480 to
  1920x1080).
- **Windows programs have a text font** in their dialogs and buttons.

## 2026-11-12

- **Jazz Jackrabbit 2** (shareware, 1998) plays on the Windows machine, with its intro video and sound.
- **Abuse** (1996, SDL 2 port) plays on the Windows machine.
- **Windows menus, dialog boxes and timers**: Minesweeper, Solitaire, FreeCell, 3D Pinball and Spider play
  (tested locally; they are Microsoft's).
- **Videos**: AVI files played by Windows programs are shown, with their sound.
- An idle Windows program no longer uses the computer's CPU for nothing.

## 2026-11-11

- **Half-Life's engine draws its levels** (tested locally).

## 2026-11-10

- **Quake II** (demo, 1998) on the Windows machine: software and OpenGL renderers, full screen, its menus,
  sound and mouse.
- **GLQuake and Quake II in OpenGL on Linux**: id's 3dfx builds, drawn through WebGL.
- **Quake and Quake II for X11 and SVGAlib on Linux**, unmodified.
- **DirectDraw**: full-screen Windows games of 1995-2002 can run.
- **The frame rate shown is the program's**, not the browser's.

## 2026-11-09

- **GLQuake** (1997) on the Windows machine, full screen or in a window.
- **Windows programs have windows** on a desktop: moved by their title bar, closed by their button.

## 2026-11-08

- **WinQuake** (1997) on the Windows machine, with its sound, keyboard and mouse — no Windows needed.
- **Six DOS intros are drawn as on DOSBox-X** (kaneda, paleozoa, upup, nibble, soullost, 256bytef).

## 2026-11-06

- **Record what you see**: the Machines page saves the screen and its sound as a video.
- **The home page plays Elevated as a video.**
- **Three more Windows intros**: Atrium, luxo4k and Valleyball.
- **Windows 2000 reaches its desktop** in the bare PC.
- **Second Reality plays** (choose the SoundBlaster Pro at its set-up).
- **386BSD's console** shows whole; **Windows ME, Linux 3.x and TinyCore** no longer freeze.
- **The compatibility list** is reorganized, with pictures.

## 2026-11-05

- **Windows NT 3.51** reaches Program Manager; **Windows 3.0** runs in all three modes; **BeOS 5** reaches
  its desktop; **KolibriOS, xcom144 and FreeNOS** boot again.
- **Jazz Jackrabbit, Raptor, Halloween Harry, Bio Menace, Major Stryker and Jill of the Jungle** run in the
  DOS player; **Zone 66** with `?xms=0`; Pinball Fantasies' menus are whole.
- **Faster** DOS and Linux programs.

## 2026-11-04

- **Faster DOS code**: the DOS player now runs ahead of native DOSBox-X on BYTE's Sieve.
- **How MIRAGE compares** with other emulators:
  [COMPARISON.md](https://github.com/jfrelat-lab/mirage-x86/blob/main/docs/COMPARISON.md).
- **What's new**: this page.

## 2026-11-03 — public launch

- **The repository and the site are public**, under the MIT licence:
  [github.com/jfrelat-lab/mirage-x86](https://github.com/jfrelat-lab/mirage-x86).
- **Four machines on one CPU**: the DOS player, the bare PC, Linux programs with no kernel, Windows
  programs with no Windows.
- **34 OASIS images**: DOS games, Linux programs of 1994-1998 (DOOM, Quake, XFree86), the scene's OpenGL
  and Direct3D intros — each fetched from where its authors published it, with its source and licence.
- **General MIDI music** for the intros that use it.
