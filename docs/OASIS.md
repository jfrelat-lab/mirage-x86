# OASIS — images of the period PC

OASIS runs **images** on MIRAGE the way Docker runs them on Linux: a manifest says which world a
program needs (DOS, Linux user space, Win32; Win16 and a bootable PC to come), the machine it runs on and
where its files come from; `oasis run` puts it on the screen, in a window of its own or in the
terminal. What a mirage promises, an oasis is. Plan: [ROADMAP](ROADMAP.md), section OASIS.

```
node tools/oasis.mjs list                         the images in oasis/images/
node tools/oasis.mjs inspect linux/doom-1994      its manifest, and which layers are cached
node tools/oasis.mjs pull linux/doom-1994         fetch its layers from their original archives
node tools/oasis.mjs run dos/c-dogs               in a window (the image's `output`)
node tools/oasis.mjs run linux/doom-1994          id's Linux DOOM of 1994, in a window
node tools/oasis.mjs run linux/debian-bookworm -c 'echo hello'      in this terminal
node tools/oasis.mjs serve --open                 every image, in machines.html (OASIS_PORT to fix the port)
```

`machines.html` is MIRAGE's machines on one page — DOS, Linux, the bare PC — each choosing its
programs on its own screen (the DOS shell's DIR, a shell's `ls -l`, a BIOS boot menu) and on a shelf
of cards beside it. DOS and the PC take their titles from `examples/manifest.json` and work from any
static host. The Linux machine takes its images from the OASIS server when there is one; on a
static host it builds an image itself (`src/oasis-layers.js`): the manifest from `oasis/images/`,
each archive fetched through the `oasis-fetch?url=` relay — Debian's archive and idgames' mirrors
send no CORS headers — and unpacked in the page, `busybox` and `run` layers run there on MIRAGE-LINUX,
archives and run layers' results kept in the browser's Cache Storage. The relay lets through only
the hosts the images use (`src/oasis-hosts.js`): `functions/oasis-fetch.js` on Cloudflare Pages,
`node tools/oasis.mjs serve --static` on a computer (the files and the relay only, as such a host
serves them). A `docker` layer comes the same way: the relay's `?docker=<repo>&manifest=|blob=`
fetches Docker Hub's registry -- AWS's public mirror of Docker's official images first
(`public.ecr.aws/docker/library/<name>`, the same bytes under the same digests), Docker Hub when the mirror
refuses -- with an anonymous token, for Docker Hub's official images only: `library/<name>` and their i386
builds `i386/<name>`, never a user's repository, which anyone can push (`src/oasis-docker.js`). An image
whose layers weigh over 64 MiB compressed is refused, by the page before it fetches a layer and by the
relay (413, its manifest or any blob over it): the page unpacks every layer in its memory and the relay
holds a layer whole. busybox (2.1 MiB), alpine (3.7), python:3-alpine (18.8), debian:bookworm-slim (26.9),
ubuntu (40.2), debian:bookworm (46.3), node:alpine (60.1) pass; golang:alpine (71.8) runs on a computer
(`node tools/oasis.mjs import docker://golang:alpine`, no cap on disk).

The OASIS page's **From Docker Hub** looks such an image up -- its platform, layers and their size,
command, user, the digest that pins it -- and **Run** starts it on the Linux machine, which makes the
image in the page itself: the platform's manifest pinned, the image's own entry, its shell on the page's
console. The link names the image as `docker run` does:

| link | runs |
|---|---|
| `machines.html?m=linux&docker=alpine` | the official image's **linux/amd64** build, its x86-64 programs on cpu64 (`src/cpu64/linux64.js`, entered at the ELF64 entry); the machine's line says x86-64 |
| `machines.html?m=linux&docker=debian:bookworm-slim`, `python:3-alpine`, `library/busybox` | the same: an official image, amd64 |
| `machines.html?m=linux&docker=i386/alpine` | its **linux/386** build on the i686 machine, as every link made before amd64 did (they all named `i386/`, and still mean what they meant) |

A bare name means amd64 because that is what it means to Docker on a computer today: `docker run alpine`
runs the amd64 build, and `i386/` is how Docker Hub names the 32-bit one. Keep works on both: an amd64
moment carries the running CPU's registers (`src/linuxrun.js` keepX64); a moment with a second process
waiting (a job in the background) cannot be taken back yet, and the page says so and starts afresh.
A Linux image's home directory ($HOME) is kept in the browser between visits
(`src/oasis-home.js`): what the program made, changed or removed there, saved every few seconds and when
the page is hidden, laid over the image's tree at the next start; the OASIS page lists what is kept and forgets it.

## The window

`run` serves the repository and the image's files on a free port of 127.0.0.1 and opens the
system's Chrome, Edge or Chromium **in app mode** (`--app=`, a profile of its own under the cache):
a window with no browser around it, keyboard and sound included, that ends the run when it is closed.
Without one of them, the default browser opens the page and Ctrl-C stops the server. DOS images open
`dos.html`; Linux images open `linux.html`, which reads the image's file tree from the server as the
program asks for it. `--terminal` and `--window` override the image's choice; `--serve` prints the
page's address without opening it (tests: `tools/chrome-perf.mjs` drives it headless).

## The manifest (version 1)

`oasis/images/<world>/<name>.json`:

```json
{
  "oasis": 1,
  "title": "Linux DOOM 1.8 for SVGAlib (id Software, December 1994)",
  "world": "linux",
  "machine": { "cpu": "686", "mem": 64 },
  "layers": [
    { "deb": "http://archive.debian.org/debian/dists/bo/main/binary-i386/libs/libc4_4.6.27-15.deb" },
    { "tar": "https://ftp.fu-berlin.de/pc/games/idgames/idstuff/doom/linux/linuxsdoom.tar.gz", "into": "usr/games/doom" },
    { "gz": "https://ftp.fu-berlin.de/pc/games/idgames/idstuff/doom/doom-1.8.wad.gz", "to": "/usr/games/doom/doom1.wad" },
    { "links": { "/lib/ld.so": "ld.so.1.8.12" } }
  ],
  "entry": { "run": "/usr/games/doom/linuxsdoom", "cwd": "/usr/games/doom", "console": true, "env": { "HOME": "/root" } },
  "output": "window"
}
```

| Field | Meaning |
|---|---|
| `world` | `dos` (MIRAGE-DOS: DOS, BIOS, XMS, EMS and DPMI in the emulator), `linux` (MIRAGE-LINUX: Linux system calls answered in JavaScript) or `win32` (MIRAGE-WIN32: a PE `.exe`, every DLL in JavaScript; in `machines.html?m=win32` through `serve`, not yet by `oasis run`). Planned: `win16`, `pc` (boot a disk or CD image) |
| `machine` | `cpu` — a profile of `src/cpu-profile.js` (`386`, `586`, `pentium`, `pentiummmx`, `686`, `pentiumpro`, `pentium3`, `pentium4` — the Direct3D 9 intros want SSE or SSE2); `mem` — MiB; `vga` — `cirrus` for a Cirrus Logic CL-GD5446 on the VGA; `x87` — `exact` for the x87 in 80-bit extended precision (`src/fpu-exact.js`) instead of doubles: a musl program's `round()`, `strtod` and `printf` of a double expect the 64-bit significand Linux sets (`docker-ruby-3.4-alpine`); `hz` — (Linux) timeouts in clock ticks as a 1997 kernel counted them (`100`: Linux 2.0's 10 ms ticks, which period programs paced on), else to the microsecond; `fonts` — (Win32) the TrueType fonts the program selects, `["Tahoma"]`: the page reads the visitor's own (Chrome asks first) or uses DejaVu Sans, regular and bold — MIRAGE ships no Windows font; `hle` — libraries made in JavaScript in place of the program's own: (Linux) `sdl12`, `gl`, `glu`, `glut`, `asound`, `fxmesa`, `glide` in /usr/lib, `x11` (libX11.so.6 and libXext.so.6 on PRISM's Xlib, in /usr/X11R6/lib: an X program with no X server); (Win32) `sdl2`, SDL2.dll and SDL2_mixer.dll on PRISM's SDL (src/win32/sdl2.js), taken before the DLLs beside the program |
| `layers` | the file tree, bottom to top, later layers winning (below) |
| `entry` | `run` — the program (a DOS name, or a path in the Linux tree); `args`; `env`; `cwd`; `console` — Linux stdio on a virtual console, `/dev/tty1` (SVGAlib wants one); `"page"`: on the page's console only, a terminal run keeping its own stdio (an imported Docker image's shell); `user` — Linux: run as that user, `name`, `uid`, `name:group` or `uid:gid` as a Docker image's User, resolved in the tree's /etc/passwd and /etc/group (its ids, supplementary groups, USER, LOGNAME and HOME); the ids are what getuid and its kin answer and change as a kernel's do, file modes are not checked; `root` — Windows: the folder that is C:'s root, the program in a folder of it keeping its path there (default: the program's own folder) |
| `output` | `window` or `terminal`, when the command line does not say |
| `user` | (Linux) the user's name by default, `player` without it. It is set on uid 0, first in `/etc/passwd`, with `USER` and `LOGNAME`: `oasis run` gives the computer's login (or `--user=<name>`, `$OASIS_USER`), the machines page the visitor's choice (its User button, kept in the browser) |
| `license`, `licenseName`, `caution`, `notes` | for people: where the redistribution terms are (a URL or a file of this repository) and what they are called; a note shown first where the terms are not a free licence (Quake's shareware); what the image is made of. oasis.html shows them, with each layer's origin, under the image's *source & licence* |
| `year`, `author`, `thumb` | for the shelf: the card's date, its credits, a 320x200 picture under `oasis/thumbs/` |
| `prepare` | `{ "seconds", "note" }`: what the program computes before its first frame and about how long it takes in a page; the machines page shows it over the black screen with a bar |

### Layers

| Layer | Source | Unpacked |
|---|---|---|
| `{ "zip": path or URL }` | a ZIP archive | its files (DOS: at the root of C:); in a Linux tree with `into`, under that directory, with their Unix modes and empty directories |
| `{ "file": path or URL, "to": name }` | one file | at `to` (DOS: the root of C:) |
| `{ "gz": path or URL, "to": path }` | one gzip-compressed file | decompressed, at `to` |
| `{ "tar": path or URL, "into": dir, "strip": n, "integrity": sri }` | a tar archive, `.tar.gz` or `.tgz`; `strip` drops its first n directories (tar --strip-components: an npm tarball's `package/`), `integrity` checks its bytes (sha512-<base64>, as npm's registry gives it) | under `into` |
| `{ "deb": URL, "integrity": sri, "skip": [paths] }` | a Debian package -- its `data.tar`, `.tar.gz` or `.tar.xz` (every package since Debian 7: `src/xz.js`, LZMA2 and the x86 filter, in a page and in Node alike); `integrity` checks its bytes (sha256-<base64> from Debian's index), `skip` leaves out paths or folders (ending in `/`): translations, manuals, programs the image has no use for | its files; in a page the unpacked, skipped tree is kept in the cache, so a second visit neither fetches nor decompresses it |
| `{ "busybox": path or URL, "into": dir }` | a static busybox | `/bin/busybox` (or `into`) and a link per applet, as `busybox --install -s` makes them — the list is the binary's own `--list`, run on MIRAGE-LINUX at `pull` |
| `{ "zip": path or URL, "lha": member, "into": dir, "files": { name: path } }` | an LHA archive inside a ZIP (an "LHA's SFX" self-extractor, as id's `quake106.zip` holds) — `-lh0-` and `-lh5-`, read by `src/lha.js` | the files `files` names, renamed (all of them without it), under `into` |
| `{ "docker": image, "platform": "linux/amd64" }` | an official Docker Hub image, `library/<name>:<tag>` (linux/amd64 by default) or `i386/<name>:<tag>` (linux/386), or `@sha256:<digest>` | its root file system: the manifest for the platform (an index resolved to it), then each layer from the registry (tar, gzip or zstd: src/zstd.js in a page), every blob checked against its digest, laid in order with their whiteouts (`.wh.<name>`, `.wh..wh..opq`) — no Docker, in Node and in a page (`src/oasis-docker.js`) |
| `{ "dir": path }` | a directory of the repository | used where it is |
| `{ "links": { path: target } }` | symbolic links | — |
| `{ "oasis": name }` | a component of MIRAGE's own (`src/oasis-components.js`), named as Docker names an image and the same in every world: `oasis/node` (node made in JavaScript, `src/node`), `oasis/python:3.15` (CPython 3.15 built for WASI) -- a component made of someone's release tagged with its version, MIRAGE's own (`oasis/node`) not; it stands for the component's own layers, below | `oasis/node`: /usr/local/bin/node (`to` moves it); `oasis/python:3.15`: /usr/local, its `python3` and `python` links |
| `{ "hle": "node", "to": path }` | a command MIRAGE makes in JavaScript: `node` (src/node), its executable a file beginning `\0hle node\n` | that file, mode 755 (Linux only) |
| `{ "mkdir": [paths] }` | empty directories | — |
| `{ "run": command, "cwd": dir, "env": {} }` | a command run with `/bin/sh -c` on MIRAGE-LINUX over the layers before it, once — a Dockerfile's `RUN` (Linux only) | what the run made, changed or removed: files with their modes and times, links, directories, and the removed paths (`.oasis-gone`), which hide the layers below |

Paths are relative to the repository. Remote layers are fetched once and unpacked into the cache,
`$OASIS_CACHE` or `~/.cache/oasis`, one directory per layer named by a hash of its description. Tar,
`ar` (Debian packages) and gzip are read by `tools/oasis.mjs` itself, so symbolic links, empty
directories and long names come through as the archive has them. **Nothing a layer fetches is put
in this repository**: an image is a recipe that points at the original archives.

A `run` layer's command finds Docker's default PATH (`/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`) unless its `env` says otherwise. A `run` layer is built at `pull` (or at the first `run`) and kept in the cache under a hash of every
layer up to it, the bytes of the repository's files included: change anything below it and it is
built again. It is not keyed by MIRAGE's own version — delete its directory (`inspect` names it
`built`) to build it with a newer MIRAGE. A build that fails keeps nothing. `linux/doom-x11` builds
DOOM this way: about ten minutes once, then the game is there at every start.

## The images

[`oasis.html`](../oasis.html) shows each image's whole recipe — every layer and the archive it comes
from, the entry, the manifest — from `oasis/index.json`, which `node tools/oasis.mjs index` writes. The committed index is the public
one, written with `--public`: it leaves out the local titles (`local-*.json`), which only a working
copy's index lists (a test checks that the committed one names none).

An image is named `<world>/<name>`, its name saying where its contents come from: `docker-*` an image of
Docker Hub's, `oasis-*` one with a component of MIRAGE's own (`oasis/node`, `oasis/python:3.15`) -- the
component the same in every world, so a `win32/oasis-node` would be `oasis/node` as `node.exe`.
A version is in the name where several could stand side by side, the program's major and minor
(`oasis-python-3.15`, `oasis-typescript-6.0`, `docker-node-10-alpine`; the exact release pinned in the
manifest): another version is another image, so a link never changes what it starts. Not in
`oasis-node`'s: MIRAGE's node is one at a time, its version MIRAGE's. No name follows the latest. A
renamed image keeps its old name as a redirect (`RENAMED` in `src/oasis-components.js`):
`linux/node-hle` leads to `linux/oasis-node`, `linux/python-wasi` and `linux/oasis-python` to
`linux/oasis-python-3.15`.

| Image | World | What it is |
|---|---|---|
| `dos/c-dogs` | dos | C-Dogs 1.06, with the Sound Blaster 16 set up |
| `dos/doom` | dos | DOOM 1.9 shareware, id's own archive |
| `linux/doom-1994` | linux | `linuxsdoom`, id's SVGAlib DOOM of December 1994, an a.out binary with libc 4 — its libraries from Debian 1.3 ("bo") on archive.debian.org, its binary and WAD from idgames. SVGAlib drives the emulated VGA; the keyboard reaches it in K_MEDIUMRAW. Silent: the image has no `sndserver` (`linux/doom-build` builds one and plays with it) |
| `linux/mirage` | linux | Debian 12 i386 with Debian 1.3's a.out libraries and id's 1994 DOOM in `/usr/games/doom`: a real `bash` on the console (tty1, the VGA text screen), where `cd /usr/games/doom; ./linuxsdoom` forks and execs DOOM. The Linux machine of `machines.html` boots into it |
| `linux/doom-x11` | linux | id's linuxdoom-1.10 built inside MIRAGE-LINUX (Debian 1.3's gcc 2.7.2) and played on XFree86 3.3 under twm, its picture handed to the server through MIT-SHM — the code of 1997, compiled and displayed by the tools of 1997, on no Linux kernel |
| `linux/x11-1997` | linux | XFree86 3.3's SVGA server from Debian 1.3 (1997), its generic driver on MIRAGE's VGA in 320x200 at 256 colours, twm and the X clients of the time over a Unix socket; `ldconfig` builds the library cache as dpkg did, and the XF86Config is the image's |
| `linux/doom-build` | linux | id's linuxdoom-1.10 and sndserv sources with Debian 1.3's gcc 2.7.2, binutils, make and libc5: `make` builds DOOM's sound server, and the game, inside MIRAGE-LINUX |
| `linux/xbill-1997`, `xboing-1997`, `xjewel-1997` | linux | Debian 1.3's X games on XFree86 3.3's server, MIRAGE's emulated Cirrus GD5446, under twm |
| `linux/mesa-1997` | linux | Mesa 2.2 and GLUT 3.3 (Debian 1.3), OpenGL in software: GLUT's demos and atlantis built by gcc 2.7.2 in a run layer, on XFree86 3.3 |
| `linux/xscreensaver-gl-1998` | linux | Debian 2.0 on glibc 2.0: XFree86 3.3.2, Mesa 2.6 in software and xscreensaver-gl's nine OpenGL hacks |
| `linux/doom-mini` | linux | a Linux with no distribution: busybox 1.35 (static, musl, 1 MB, 402 applets), the three a.out libraries linuxsdoom needs, the binary and its WAD — about 4 MB. A busybox shell on the console; `doom` starts the game |
| `linux/quake-1997` | linux | `squake` 1.1, id's svgalib Quake of August 1997 — an ELF binary on libc5 and svgalib from Debian 1.3, the shareware `pak0.pak` from id's own `quake106.zip` (its LHA self-extractor read by `src/lha.js`). It plays its demos with sound — /dev/dsp in mmap mode, as Quake's snd_linux.c uses it; run with `-noudp` (no network yet) |
| `linux/debian-bookworm` | linux | Debian 12 i386 from Docker's image. in the terminal: `bash -c` with `$( )`, pipes and external commands |
| `linux/docker-busybox`, `linux/docker-python-3.12-alpine` | linux | made by `node tools/oasis.mjs import docker://i386/busybox` and `docker://i386/python:3.12-alpine`: Docker Hub's images pinned by digest, their entry the image's own (Entrypoint and Cmd, WorkingDir, Env); BusyBox's shell and Python 3.12's REPL on the page's console, or `run ... --terminal -c "..."` |
| `linux/oasis-node` | linux | MIRAGE's own `node` (src/node: Node 26's API in JavaScript, CommonJS and ES modules) in `/usr/local/bin` over Docker Hub's BusyBox and Debian 13's bash, git and GNU coreutils (i386 deb layers; bash the shell, GNU's tools before BusyBox's on the PATH, BusyBox for the rest): each `node` a process of MIRAGE-LINUX whose script runs on the browser's engine, started by the x86 shell, in its pipes, on its files; `node tools/node/image.mjs` checks bash, coreutils and a git history against git's own hashes |
| `linux/oasis-typescript-6.0` | linux | TypeScript 6.0.3 from npm's registry (its tarball checked by its integrity), the last `tsc` written in JavaScript, laid as `npm -g` lays it over `oasis/node` and BusyBox: `tsc hello.ts && node hello.js`, `tsc --watch` |
| `linux/oasis-npm-11.20` | linux | npm 11.20.0 from npm's registry (its tarball checked by its integrity), the npm Node.js 26.13.1 ships, over `oasis/node`, BusyBox, bash, git and coreutils (as `linux/oasis-node`; bash runs npm's scripts): `npm install && npm start` in `/root/hello`, `npx`; npm reaches registry.npmjs.org itself (a guest's fetch: below) |
| `linux/oasis-python-3.15` | linux | CPython 3.15 built for WASI by the CPython project (a release of `brettcannon/cpython-wasi-build`), in `/usr/local` over Docker Hub's BusyBox: each `python3` a WebAssembly process of MIRAGE-LINUX (src/wasi.js), started by the x86 shell, in its pipes; `python3` alone is the REPL on the page's console (its reads wait through JSPI: Chrome) |
| `linux/local-docker-<name>-amd64` (local, never committed) | linux | made by `node tools/oasis.mjs import docker-local://alpine`, `docker-local://debian:bookworm-slim`, `docker-local://golang:1.25-bookworm`: an amd64 image of the local Docker (`docker image save`, nothing fetched by OASIS), its entry the image's own; its x86-64 programs run on cpu64 (src/cpu64/linux64.js), the shell interactive on the page's console (`--serve`) or `run ... --terminal`. The same images from the registry, with no local Docker: `machines.html?m=linux&docker=alpine` (above) |
| `linux/docker-node-10-alpine` | linux | `docker://i386/node:10-alpine`, the last Node.js built for i386 (10.24.1, 2021): its REPL on the page's console, or `run ... --terminal -e "..."`; V8 wants SSE2, so Docker images run on the `pentium4` CPU with 256 MB (a fork copies the process: `child_process` in 64 MB ran out) |
| `linux/clod-2008`, `laminator-2009`, `makeit4k-2005`, `metatunnel-2009`, `retrospection-2010`, `ribbon-2009`, `yellowrose-2003` | linux | the scene's Linux OpenGL intros of 2003-2010, their libSDL, libGL and libGLU made in JavaScript, drawn by PRISM's `gl.js` |
| `win32/ribbon-2009`, `flow2-2007`, `chocolux-2008`, `retrospection-2010`, `paradistance-2009`, `hartverdrahtet-2012`, `absoluteterritory-2017` | win32 | the scene's Windows OpenGL intros, packed by Crinkler: the process laid out as Windows XP lays it out, opengl32 on PRISM's `gl.js`, the music through waveOut |
| `win32/cdak-2010`, `yeswecan-2009`, `photonrace2-2008`, `elevated-2009`, `ergon-2010` | win32 | the scene's Direct3D 9 intros: d3d9.dll and d3dx9 in JavaScript, HLSL translated and drawn by PRISM's `d3d9.js` |

A program in a machine reaches one host itself: npm's registry (`GUEST_HOSTS` in `src/oasis-hosts.js`), by GET over https, for `npm install` -- an HLE node's FETCH call (`src/node/host.js`), which the kernel hands to the page's own `fetch` (the registry sends CORS headers: no relay) or the tool's; nothing else, and nothing kept by the relay.

## What is not there yet

- The cache offline (O3's layers are fetched by the page, through its host's relay, at every visit).
- O5: `commit` — saving the whole machine, CPU included — and URLs that resume a run.
- The `win16` and `pc` worlds; `oasis run` for `win32` images (they run in the page only); DOS images other than one ZIP plus files in a window.
