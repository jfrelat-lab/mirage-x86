# MIRAGE — Compatibility

What has been run on MIRAGE and how far it got. None of this software is in the repository; the
pictures beside each entry are MIRAGE's own captures of it (`docs/compat/`).

**How to read the tables**

| Status | Meaning |
|---|---|
| 🟢 **Plays** | interactive and working as far as it was exercised (a level, a demo loop, a shell) |
| 🟢 **Renders** | reaches and correctly draws the screen named in the notes; not played further |
| 🟠 **Starts** | runs, but stops short of its main screen for the reason given |
| 🔴 **Fails** | does not get there; see [KNOWN-ISSUES.md](KNOWN-ISSUES.md) when the cause is known |
| 🟠 **Unknown** | the last result predates a change that probably affects it |

**Run** is the date the entry was last run; 2026-11-05 was a full sweep of every title at hand, and an
older date may be stale. The notes say in a sentence how far each gets; how it gets there (the APIs,
the measurements, what was fixed) is in [notes/compat-details.md](notes/compat-details.md) and
[notes/compat-log.md](notes/compat-log.md).

---

## Operating systems (the bare PC, `boot.html`)

Images are v86's pre-installed disks unless marked *official media*. "Options" are what the image
needs beyond the defaults (16 MiB, the `386` profile, no PCI).

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | System | Status | Reaches | Options | Run |
|---|---|---|---|---|---|
| <img src="compat/win30.png" width="160" alt=""> | Windows 3.0, real mode (`win /r`, as `W30HD.IMG`'s AUTOEXEC.BAT starts it, on its MS-DOS 4) | 🟢 Plays | Program Manager | — | 2026-11-05 |
| <img src="compat/os-win30-std.png" width="160" alt=""> <img src="compat/os-win30-std-hle.png" width="160" alt=""> | Windows 3.0, standard mode (`win /s`) | 🟢 Plays | Program Manager, on `W30HD.IMG`'s MS-DOS 4 (left) and on MIRAGE's built-in DOS (`tools/win30.mjs /s`, right) | — | 2026-11-05 |
| <img src="compat/os-win30-386.png" width="160" alt=""> | Windows 3.0, 386 enhanced mode (`win /3`) | 🟢 Plays | Program Manager on its own MS-DOS 4; on MIRAGE's built-in DOS it refuses to start (it wants a real HIMEM.SYS) | — | 2026-11-05 |
| <img src="compat/win31.png" width="160" alt=""> | Windows 3.1, standard mode | 🟢 Plays | Program Manager at 1024×768×256, pixel-identical to QEMU | — | 2026-11-05 |
| <img src="compat/win95.png" width="160" alt=""> | Windows 95 | 🟢 Plays | the desktop (Enter at its three dialogs) | 64 MiB, `586` | 2026-11-05 |
| <img src="compat/win98.png" width="160" alt=""> | Windows 98 | 🟢 Plays | the desktop | 64 MiB, `586` | 2026-11-05 |
| <img src="compat/os-winme.png" width="160" alt=""> | Windows ME | 🟢 Plays | the desktop, after ScanDisk and its display settings (Esc at the hardware wizard) | 128 MiB, `586` | 2026-11-06 |
| <img src="compat/os-nt351.png" width="160" alt=""> | Windows NT 3.51 | 🟢 Plays | Program Manager, after Ctrl+Alt+Del and an empty password; the same welcome screen as QEMU | 64 MiB, `586`, PCI | 2026-11-05 |
| <img src="compat/os-win2k.png" width="160" alt=""> | Windows 2000 | 🟢 Plays | the desktop, logged on; it needs the machine's clock five times faster, else the boot screen never moves on | 256 MiB, `pentiumpro`, PCI | 2026-11-06 |
| <img src="compat/msdos622.png" width="160" alt=""> | MS-DOS 6.22 | 🟢 Plays | the prompt (DOOM under EMM386 last run 2026-09-28) | — | 2026-11-05 |
| <img src="compat/msdos4.png" width="160" alt=""> | MS-DOS 4 (floppy) | 🟢 Plays | the date and time prompts | — | 2026-11-05 |
| <img src="compat/freedos14.png" width="160" alt=""> | FreeDOS 1.4 (floppy) | 🟢 Plays | the installer's first question; the prompt, with HimemX, after `N` | — | 2026-11-05 |
| <img src="compat/os-fd13.png" width="160" alt=""> | FreeDOS 1.3, Legacy CD (*official media*) | 🟠 Starts | the installer's language menu; not installed | — | 2026-11-05 |
| <img src="compat/pcmos.png" width="160" alt=""> | PC-MOS/386 | 🟠 Starts | the date prompt | — | 2026-11-05 |
| <img src="compat/linux22.png" width="160" alt=""> | Linux 2.2 (BasicLinux 3.5) | 🟢 Plays | "Please press Enter to activate this console"; a shell, a CD-ROM mounted (2026-10-07) | `586` | 2026-11-05 |
| | Linux 4.16 (a Buildroot CD) | 🟢 Works | ISOLINUX, then the kernel to its `~%` shell, as on QEMU, with or without ACPI and its APICs; headless it needs the machine's clock ten times faster, else the timer interrupt takes all the time from 64 guest s on | 128 MiB, `pentiumpro` | 2026-12-07 |
| <img src="compat/os-dsl.png" width="160" alt=""> | Linux 2.4 (Damn Small Linux 4.4.10 CD, *official media*) | 🟠 Starts | runlevel 5, then a black screen and an idle CPU (X starting? not seen) after 900 guest s | 64 MiB, `586` | 2026-11-05 |
| <img src="compat/elks.png" width="160" alt=""> | ELKS | 🟢 Plays | `login:` | — | 2026-11-05 |
| <img src="compat/unixv7.png" width="160" alt=""> | Unix V7/x86 | 🟢 Plays | a single-user shell (Enter at `BOOT`) | — | 2026-11-05 |
| <img src="compat/386bsd.png" width="160" alt=""> | 386BSD 1.0 | 🟢 Renders | `login:` (Esc at its boot prompt) | — | 2026-11-06 |
| <img src="compat/netbsd.png" width="160" alt=""> | NetBSD 4.0.1 | 🟢 Plays | `login:`; a root shell, multi-user (2026-09) | 256 MiB, `pentium` | 2026-11-05 |
| <img src="compat/os-openbsd.png" width="160" alt=""> | OpenBSD | 🟠 Starts | `login:` at 900 guest s (the image's password is not known) | 128 MiB, `586` | 2026-11-06 |
| <img src="compat/qnx.png" width="160" alt=""> | QNX 4.05 demo disk | 🟠 Starts | the welcome screen; stops asking for a network card | — | 2026-11-05 |
| <img src="compat/kolibri.png" width="160" alt=""> | KolibriOS | 🟢 Plays | the desktop | `586` | 2026-11-05 |
| <img src="compat/gentleos.png" width="160" alt=""> | GentleOS/16 | 🟢 Renders | its screen, pixel-identical to QEMU | — | 2026-11-05 |
| | memtest86+ 8.10, x86-64 (*official media*, its ISO) | 🟢 Plays | its test screen, tests #1-#3 with no error; the frame and labels are QEMU's | 256 MiB, `x86-64` | 2026-12-06 |
| | Tiny Core Linux CorePure64 17.1, x86-64 (*official media*, its ISO) | 🟢 Plays | ISOLINUX, Linux 6.18 to `tc@box:~$`, the same screen as QEMU; `uname -m` says x86_64 | 256 MiB, `x86-64` | 2026-12-06 |
| | Alpine Linux 3.25 virt, x86-64 (*official media*, its ISO) | 🟢 Plays | ISOLINUX, Linux 7.3 and OpenRC to `localhost login:` on the screen and COM1, as on QEMU; with ACPI (the CD is on the PCI IDE) | 512 MiB, `x86-64`, ACPI | 2026-12-08 |
| | OpenBSD 8.0 amd64 (*official media*, `cd80.iso`) | 🟠 Starts | its kernel (with its Meltdown page tables) to the installer's first question, as on QEMU | 256 MiB, `x86-64` | 2026-12-08 |
|  | FreeBSD 15.2 amd64 (*official media*) | 🟠 Starts | its installer | `x86-64` | 2026-12-18 |
|  | NetBSD 11.1 amd64 (*official media*) | 🟠 Starts | its installer | `x86-64` | 2026-12-18 |
|  | Haiku R1/beta6 x86-64 (*official media*) | 🟠 Starts | its welcome window (the 32-bit one, below, stops earlier) | `x86-64` | 2026-12-18 |
|  | CachyOS, x86-64 (*official media*) | 🟠 Starts | its kernel and systemd's first units; its generators run out of the guest's time | `x86-64` | 2026-12-19 |
| | XCOM (a small graphical OS, `xcom144.img`) | 🟠 Starts | boots through its FreeDOS and HDPMI32 to a 640×480 screen that draws as noise, as on 2026-10-20; the desktop was seen in 2026-09 | — | 2026-11-05 |
| <img src="compat/os-beos.png" width="160" alt=""> | BeOS 5 | 🟢 Plays | the desktop, Tracker and Deskbar (Enter at the partition menu) | 128 MiB, `586`, PCI | 2026-11-05 |
| <img src="compat/os-reactos.png" width="160" alt=""> | ReactOS 0.4.15 | 🟠 Starts | its desktop wallpaper, the pointer and user-mode code running at 900 guest s, no taskbar yet; without ACPI it stopped in its kernel ("did NOT find RSDT") | 256 MiB, `pentiumpro`, ACPI | 2026-12-06 |
| <img src="compat/os-plan9.png" width="160" alt=""> | Plan 9 (9legacy) | 🟢 Works | the `term%` shell in text mode (menu choice 4), as QEMU; 256 MB | PCI | 2026-12-07 |
| <img src="compat/os-haiku.png" width="160" alt=""> | Haiku | 🟠 Starts | its boot splash with all seven icons lit (Enter at the Boot Manager), then no desktop after 900 guest s | 256 MiB, `pentiumpro`, PCI | 2026-11-05 |
| <img src="compat/mikeos.png" width="160" alt=""> | MikeOS 4.7 | 🟢 Plays | its interface chooser (program menu or command line) | — | 2026-11-05 |
| <img src="compat/freenos.png" width="160" alt=""> | FreeNOS 1.0.3 | 🟢 Plays | its system information and a shell; its timer reads "0 ticks" | 256 MiB, `686` | 2026-11-05 |
| <img src="compat/os-xwoaf.png" width="160" alt=""> | xwoaf (Linux, X11 on a floppy-sized CD) | 🟠 Starts | the keyboard chooser before `login:` | 256 MiB | 2026-11-05 |
| <img src="compat/os-oberon.png" width="160" alt=""> | Oberon | 🟢 Renders | its desktop at 1280x1024 in 24-bit colour: System.Log and System.Tool, as under QEMU | 64 MiB | 2026-12-22 |
| <img src="compat/os-linux3.png" width="160" alt=""> | Linux 3.x (v86's mini CD) | 🟠 Starts | the kernel boots and waits for a virtio 9p root (v86's own) | 128 MiB, `686` | 2026-11-06 |
| <img src="compat/os-linux26.png" width="160" alt=""> | Linux 2.6 (v86's mini CD) | 🔴 Fails | ISOLINUX: "Booting kernel failed: Invalid argument" | 128 MiB, `686` | 2026-11-05 |
| <img src="compat/os-tinycore.png" width="160" alt=""> | TinyCore 11 | 🟠 Starts | "Loading extensions…", udev killing slow modprobes, after 900 guest s | 256 MiB, `686` | 2026-11-06 |
| <img src="compat/os-slitaz.png" width="160" alt=""> | SliTaz rolling 2024 | 🟠 Starts | "Decompressing Linux…" at 600 guest s; a kernel panic in an interrupt was seen in 2026-10 | 512 MiB, `686` | 2026-11-05 |
| <img src="compat/os-helenos.png" width="160" alt=""> | HelenOS 0.14.1 | 🟠 Starts | the SPARTAN kernel boots and starts its services; rd and ns then die on a user-mode page fault at the same kernel address, 80167F55h | 256 MiB, `686` (or `586`) | 2026-11-05 |
| <img src="compat/os-sortix.png" width="160" alt=""> | Sortix 1.0 | 🟠 Starts | GRUB loading its 5 MB initrd, unfinished after 600 guest s | 512 MiB, `686` | 2026-11-05 |
| <img src="compat/os-toaru.png" width="160" alt=""> | ToaruOS 1.6.1 | 🟠 Starts | its bootloader menu; Enter is not taken | 512 MiB, `686` | 2026-11-05 |
| <img src="compat/os-tilck.png" width="160" alt=""> | Tilck | 🔴 Fails | its bootloader and kernel start (800x600x32 console), then a kernel panic on a #GP in kmain | 128 MiB, `686` | 2026-11-05 |

Boot-sector programs — 🏅 BootChess, bootBASIC, bootOS, Invaders, Pillman, sectorFORTH, sectorLISP,
TetrOS, Floppy Bird and the like — run; several were compared pixel for pixel with QEMU.

## DOS games (the DOS player, `dos.html`)

Each picture pair is the title, then the game, drawn by MIRAGE's own renderer (`src/video.js`) from a headless run: `node tools/compat-shots.mjs`, the keys and moments of each title in `tools/compat-shots.json`.

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Title | Video | Status | Notes | Run |
|---|---|---|---|---|---|
| <img src="compat/dos-alleycat-title.png" width="160" alt=""> <img src="compat/dos-alleycat-game.png" width="160" alt=""> | Alley Cat | CGA | 🟢 Plays | title, then the alley | 2026-11-05 |
| <img src="compat/dos-arctic-title.png" width="160" alt=""> <img src="compat/dos-arctic-game.png" width="160" alt=""> | Arctic Adventure | CGA | 🟢 Plays | title, then the map | 2026-11-05 |
| <img src="compat/dos-arkanoid-title.png" width="160" alt=""> <img src="compat/dos-arkanoid-game.png" width="160" alt=""> | Arkanoid | CGA | 🟢 Plays | its video and input menus, then round 1 | 2026-11-05 |
| <img src="compat/dos-babyjo-title.png" width="160" alt=""> <img src="compat/dos-babyjo-game.png" width="160" alt=""> | Baby Jo | EGA | 🟢 Plays | past its language flags (Space), the title, then the first level | 2026-11-05 |
| <img src="compat/dos-bmenace-title.png" width="160" alt=""> <img src="compat/dos-bmenace-game.png" width="160" alt=""> | Bio Menace (freeware) | EGA | 🟢 Renders | past its set-up screen and technical help, the new-game menu | 2026-11-05 |
| <img src="compat/dos-blues-title.png" width="160" alt=""> <img src="compat/dos-blues-game.png" width="160" alt=""> | Blues Brothers | EGA | 🟢 Plays | title, then the city map | 2026-11-05 |
| <img src="compat/dos-cdogs-title.png" width="160" alt=""> <img src="compat/dos-cdogs-game.png" width="160" alt=""> | C-Dogs 1.06 | VGA 13h | 🟢 Plays | its menu, then mission 1; Sound Blaster 16 effects (see the intros table) | 2026-11-05 |
| <img src="compat/dos-keen1-title.png" width="160" alt=""> <img src="compat/dos-keen1-game.png" width="160" alt=""> | Commander Keen 1 | EGA | 🟢 Plays | title, then a new game on the Mars map; file and video events identical to DOSBox-X (2026-08-18) | 2026-11-05 |
| <img src="compat/dos-keen3-title.png" width="160" alt=""> <img src="compat/dos-keen3-game.png" width="160" alt=""> | Commander Keen 3 | EGA | 🟢 Plays | title, then a new game on the map | 2026-11-05 |
| <img src="compat/dos-keen4-title.png" width="160" alt=""> <img src="compat/dos-keen4-game.png" width="160" alt=""> | Commander Keen 4 (shareware) | EGA | 🟢 Plays | past its set-up screen, the title, then the attract demo | 2026-11-05 |
| <img src="compat/dos-cosmo-title.png" width="160" alt=""> <img src="compat/dos-cosmo-game.png" width="160" alt=""> | Cosmo's Cosmic Adventure | EGA | 🟢 Plays | title, then the attract demo | 2026-11-05 |
| <img src="compat/dos-crystalc-title.png" width="160" alt=""> <img src="compat/dos-crystalc-game.png" width="160" alt=""> | Crystal Caves | EGA | 🟢 Plays | title, then a new game: the first level | 2026-11-05 |
| <img src="compat/dos-davehm-title.png" width="160" alt=""> <img src="compat/dos-davehm-game.png" width="160" alt=""> | Dangerous Dave in the Haunted Mansion | EGA | 🟢 Plays | title, then the first level | 2026-11-05 |
| <img src="compat/dos-darkage-title.png" width="160" alt=""> <img src="compat/dos-darkage-game.png" width="160" alt=""> | Dark Ages | EGA | 🟢 Plays | title, then the first level | 2026-11-05 |
| <img src="compat/dos-digger-title.png" width="160" alt=""> | Digger | CGA | 🟢 Renders | title and high scores | 2026-11-05 |
| <img src="compat/dos-doom-title.png" width="160" alt=""> <img src="compat/dos-doom-game.png" width="160" alt=""> | DOOM (id, 1993) | VGA 13h | 🟢 Plays | its title, then the attract demo with the status bar; with our DPMI host or its own DOS/4G | 2026-11-05 |
| <img src="compat/dos-duke1-title.png" width="160" alt=""> <img src="compat/dos-duke1-game.png" width="160" alt=""> | Duke Nukem 1 | EGA | 🟢 Plays | title, then a new game: the first level | 2026-11-05 |
| <img src="compat/dos-dune-title.png" width="160" alt=""> <img src="compat/dos-dune-game.png" width="160" alt=""> | Dune (Cryo) | VGA 13h | 🟢 Renders | the animated intro, in the `HIM 386` path too | 2026-11-05 |
| <img src="compat/dos-dunedemo-title.png" width="160" alt=""> <img src="compat/dos-dunedemo-game.png" width="160" alt=""> | Dune, the 1991 playable demo (Cryo) | VGA 13h | 🟢 Renders | the logos and the intro, from its ZIP | 2026-11-05 |
| <img src="compat/dos-fractint-title.png" width="160" alt=""> <img src="compat/dos-fractint-game.png" width="160" alt=""> | Fractint 20.0 | VGA 13h | 🟢 Plays | its credits, then the Mandelbrot set drawn; zooms | 2026-11-05 |
| <img src="compat/dos-godthund-title.png" width="160" alt=""> <img src="compat/dos-godthund-game.png" width="160" alt=""> | God of Thunder | VGA 13h | 🟢 Renders | title, then the player selection | 2026-11-05 |
| <img src="compat/dos-goldenax-title.png" width="160" alt=""> | Golden Axe | — | 🟠 Starts | its title, then a password entry from the manual | 2026-11-05 |
| <img src="compat/dos-hharry-title.png" width="160" alt=""> <img src="compat/dos-hharry-game.png" width="160" alt=""> | Halloween Harry (shareware) | VGA 13h | 🟢 Renders | past its configuration screen, the intro, then "Mission 1 — Office Block" | 2026-11-05 |
| <img src="compat/dos-heretic-title.png" width="160" alt=""> <img src="compat/dos-heretic-game.png" width="160" alt=""> | Heretic | VGA 13h | 🟢 Plays | its title, then the attract demo; needs our DPMI host | 2026-11-05 |
| <img src="compat/dos-hexen-title.png" width="160" alt=""> <img src="compat/dos-hexen-game.png" width="160" alt=""> | Hexen (4-level demo) | VGA 13h | 🟢 Plays | a key past its shareware notice, then the attract demo; DOS/4GW 1.97 on our DPMI host | 2026-11-05 |
| <img src="compat/dos-hocus-title.png" width="160" alt=""> <img src="compat/dos-hocus-game.png" width="160" alt=""> | Hocus Pocus | VGA 13h | 🟢 Plays | past its notices, the main menu, then the first level | 2026-11-05 |
| <img src="compat/dos-indy3-title.png" width="160" alt=""> <img src="compat/dos-indy3-game.png" width="160" alt=""> | Indiana Jones and the Last Crusade | EGA | 🟢 Renders | the Lucasfun circus intro, then the college; the copy-protection screen (2026-08-01) | 2026-11-05 |
| <img src="compat/dos-jazz-title.png" width="160" alt=""> <img src="compat/dos-jazz-game.png" width="160" alt=""> | Jazz Jackrabbit | VGA 13h | 🟢 Plays | its main menu, then the first level | 2026-11-05 |
| <img src="compat/dos-jill-title.png" width="160" alt=""> <img src="compat/dos-jill-game.png" width="160" alt=""> | Jill of the Jungle (shareware) | VGA 13h | 🟢 Plays | title, then a new game on the map | 2026-11-05 |
| <img src="compat/dos-jumpbump-title.png" width="160" alt=""> <img src="compat/dos-jumpbump-game.png" width="160" alt=""> | Jump 'n Bump | Mode X | 🟢 Plays | the title, then a level: a bunny walked right and jumped over the log (up arrow) starts the game | 2026-11-05 |
| <img src="compat/dos-lemmings-title.png" width="160" alt=""> | Lemmings | VGA/EGA | 🟠 Starts | the machine-type menu; then it wants a raw floppy ("Lemmings Disk 1 Not Found") | 2026-11-05 |
| <img src="compat/dos-loderun-game.png" width="160" alt=""> | Lode Runner | CGA | 🟢 Renders | its gameplay | 2026-11-05 |
| <img src="compat/dos-loom-title.png" width="160" alt=""> | Loom | EGA | 🟢 Renders | proficiency menu (driven with the mouse) | 2026-11-05 |
| <img src="compat/dos-stryker-title.png" width="160" alt=""> <img src="compat/dos-stryker-game.png" width="160" alt=""> | Major Stryker (shareware) | EGA | 🟢 Renders | past its notice, the credits, then the first mission's briefing | 2026-11-05 |
| <img src="compat/dos-maniac-title.png" width="160" alt=""> <img src="compat/dos-maniac-game.png" width="160" alt=""> | Maniac Mansion (enhanced) | EGA | 🟢 Plays | the kid select, then the first scene with its verbs (arrow keys and Enter: it reads the keyboard through INT 21h; the mouse after Shift+M) | 2026-11-05 |
| <img src="compat/dos-mathresc-title.png" width="160" alt=""> <img src="compat/dos-mathresc-game.png" width="160" alt=""> | Math Rescue | EGA | 🟢 Renders | title, then its main menu after the story | 2026-11-05 |
| <img src="compat/dos-moktar-title.png" width="160" alt=""> <img src="compat/dos-moktar-game.png" width="160" alt=""> | Moktar (Titus) | VGA 13h | 🟢 Plays | title, then the first level; a launcher that EXECs the game | 2026-11-05 |
| <img src="compat/dos-mi2-title.png" width="160" alt=""> | Monkey Island 2 | VGA 13h | 🟢 Renders | the copy-protection screen | 2026-11-05 |
| <img src="compat/dos-monsterb-title.png" width="160" alt=""> <img src="compat/dos-monsterb-game.png" width="160" alt=""> | Monster Bash | EGA | 🟢 Plays | title, then the first level with its hint box | 2026-11-05 |
| <img src="compat/dos-mystic-title.png" width="160" alt=""> <img src="compat/dos-mystic-game.png" width="160" alt=""> | Mystic Towers | VGA 13h | 🟢 Plays | its set-up screen, the title, then a quest | 2026-11-05 |
| <img src="compat/dos-omf-title.png" width="160" alt=""> <img src="compat/dos-omf-game.png" width="160" alt=""> | One Must Fall 2097 | VGA 13h | 🟢 Renders | its main menu, then the game's title, on DOS/4GW and our DPMI host | 2026-11-05 |
| <img src="compat/dos-paganitz-title.png" width="160" alt=""> <img src="compat/dos-paganitz-game.png" width="160" alt=""> | Paganitzu | EGA | 🟠 Starts | its display and controller menus, then the story | 2026-11-05 |
| <img src="compat/dos-pinball-title.png" width="160" alt=""> <img src="compat/dos-pinball-game.png" width="160" alt=""> | Pinball Fantasies | Mode X, 640×480 planar | 🟢 Renders | the 21st Century logo, then its table selection | 2026-11-05 |
|  | Tyrian 2.1 (Eclipse Productions, 1995), its freeware release | VGA | 🔴 Fails | derails as soon as the game starts, under Borland's DPMI; OpenTyrian, its port, plays on the Windows machine | 2026-11-27 |
| <img src="compat/dos-pitman-title.png" width="160" alt=""> <img src="compat/dos-pitman-game.png" width="160" alt=""> | 🏅 Pitman | text | 🟢 Plays | its title and menu, then level 1 | 2026-11-05 |
| <img src="compat/dos-prehist-title.png" width="160" alt=""> <img src="compat/dos-prehist-game.png" width="160" alt=""> | Prehistorik | EGA | 🟢 Renders | past its language, graphics, sound and control menus, the title, then its introduction | 2026-11-05 |
| <img src="compat/dos-pop-title.png" width="160" alt=""> <img src="compat/dos-pop-game.png" width="160" alt=""> | Prince of Persia | VGA 13h | 🟢 Renders | title, then its intro in the palace | 2026-11-05 |
| | QBasic | text | 🟠 Starts | the IDE, after a long first compile | 2026-07-20 |
| <img src="compat/dos-quake.png" width="160" alt=""> | Quake | VGA 13h | 🟢 Plays | `-nocdaudio`; its console, then demo1 | 2026-11-05 |
| <img src="compat/dos-raptor-title.png" width="160" alt=""> <img src="compat/dos-raptor-game.png" width="160" alt=""> | Raptor: Call of the Shadows (shareware) | VGA 13h | 🟢 Renders | on our DPMI host: the main menu, then a new pilot's file | 2026-11-05 |
| <img src="compat/dos-roc-title.png" width="160" alt=""> <img src="compat/dos-roc-game.png" width="160" alt=""> | Realms of Chaos | Mode X | 🟢 Plays | credits, then a new game in the forest (uses XMS) | 2026-11-05 |
| <img src="compat/dos-secretag-title.png" width="160" alt=""> <img src="compat/dos-secretag-game.png" width="160" alt=""> | Secret Agent | EGA | 🟢 Plays | title, then a new game: the island map | 2026-11-05 |
| <img src="compat/dos-monkey-title.png" width="160" alt=""> <img src="compat/dos-monkey-game.png" width="160" alt=""> | The Secret of Monkey Island (EGA) | EGA | 🟢 Renders | past "Press ENTER to continue", the Island of Mêlée | 2026-11-05 |
| <img src="compat/dos-skiordie-title.png" width="160" alt=""> <img src="compat/dos-skiordie-game.png" width="160" alt=""> | Ski or Die | EGA | 🟢 Renders | title, then Rodney's ski shop | 2026-11-05 |
| <img src="compat/dos-turbopas-title.png" width="160" alt=""> <img src="compat/dos-turbopas-game.png" width="160" alt=""> | Turbo Pascal 7.1 | text | 🟢 Renders | the IDE and its About box | 2026-11-05 |
| <img src="compat/dos-wolf3d-title.png" width="160" alt=""> <img src="compat/dos-wolf3d-game.png" width="160" alt=""> | Wolfenstein 3D (shareware and registered) | Mode X | 🟢 Plays | past its signon, the title, then the attract demo | 2026-11-05 |
| <img src="compat/dos-wordresc-title.png" width="160" alt=""> <img src="compat/dos-wordresc-game.png" width="160" alt=""> | Word Rescue | EGA | 🟢 Plays | title, then the first level | 2026-11-05 |
| <img src="compat/dos-zone66-title.png" width="160" alt=""> | Zone 66 | VGA 13h | 🟠 Starts | its intro and story pages, then a black screen; it refuses to run beside an XMS driver | 2026-11-05 |

## Intros and demos

Scene productions for DOS, from 256-byte intros to Future Crew's demos, in alphabetical order. Of
pouët's top ten MS-DOS 4K intros, nine render.

🏅 marks a **golden** title: `tools/golden.js` runs it on every code change and compares a
fingerprint of its screen with the recorded one, so a regression in it cannot land unnoticed. All
44 golden runs matched on 2026-11-05. The pictures of the golden intros are MIRAGE's own, drawn by
`tools/compat-shots.mjs` (the `g-` entries of `tools/compat-shots.json`).

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Title | Status | Notes | Run |
|---|---|---|---|---|
| <img src="compat/golden-256b.png" width="160" alt=""> | 🏅 256b | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-256bytef.png" width="160" alt=""> | 🏅 256bytef | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-above.png" width="160" alt=""> | 🏅 above | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-abstract.png" width="160" alt=""> | 🏅 abstract | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-animate.png" width="160" alt=""> | 🏅 animate | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-soullost.png" width="160" alt=""> | 🏅 Another Soul Lost | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-chaosequ.png" width="160" alt=""> | 🏅 chaosequ | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/intro-crevenge.png" width="160" alt=""> | 🏅 Chrome Revenge (1K, SSE raytracer, VESA 640×480×32) | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/intro-difze.png" width="160" alt=""> | 🏅 Difúze (Řrřola) | 🟢 Plays | the reaction–diffusion patterns with their General MIDI music, identical to the reference | 2026-11-05 |
| <img src="compat/golden-dirojed.png" width="160" alt=""> | 🏅 dirojed | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-endless.png" width="160" alt=""> | 🏅 endless | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-freality.png" width="160" alt=""> | 🏅 Forever Reality | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/intro-heaven.png" width="160" alt=""> | Heaven (NoooN) | 🟢 Renders | not checked frame-exact | 2026-11-05 |
| <img src="compat/intro-helium.png" width="160" alt=""> | Helium | 🟢 Renders | a finite intro: it exits by itself | 2026-11-05 |
| <img src="compat/golden-intoanew.png" width="160" alt=""> | 🏅 intoanew | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-intro.png" width="160" alt=""> | 🏅 intro | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-intro256.png" width="160" alt=""> | 🏅 intro256 | 🟢 Renders |  | 2026-11-05 |
| | Juggler 2001 | 🟢 Renders | after the MIDI-port question and the keypress it asks for | 2026-08-28 |
| <img src="compat/golden-kaneda.png" width="160" alt=""> | 🏅 kaneda | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-lattice.png" width="160" alt=""> | 🏅 lattice | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/dos-mars-title.png" width="160" alt=""> | 🏅 Mars (Tim Clarke) | 🟢 Renders | the landscape; steers with the mouse | 2026-11-05 |
| <img src="compat/golden-memories.png" width="160" alt=""> | 🏅 memories | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/intro-mesha.png" width="160" alt=""> | 🏅 Mesha | 🟢 Renders | its picture after ~110 s of precomputation; also under a booted FreeDOS with a real XMS driver | 2026-11-05 |
| <img src="compat/intro-mirrors.png" width="160" alt=""> | 🏅 Mirrors Within (512b) | 🟢 Renders | 82 % pixel agreement with DOSBox-X | 2026-11-05 |
| <img src="compat/golden-nibble.png" width="160" alt=""> | 🏅 nibble | 🟢 Renders |  | 2026-11-05 |
|  | 🏅 oktaeder | 🔴 Fails | pinned on its fault: it drives PCI hardware directly and derails on the reference emulator too | 2026-11-05 |
| <img src="compat/intro-omniscent.png" width="160" alt=""> | 🏅 Omniscent | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-paleozoa.png" width="160" alt=""> | 🏅 paleozoa | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/dos-panic-title.png" width="160" alt=""> <img src="compat/dos-panic-game.png" width="160" alt=""> | Panic (Future Crew) | 🟠 Starts | its menu; not driven past it headless | 2026-11-05 |
| <img src="compat/golden-paralaxa.png" width="160" alt=""> | 🏅 paralaxa | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-puls.png" width="160" alt=""> | 🏅 puls | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/intro-qblove.png" width="160" alt=""> | 🏅 qblove (1K) | 🟢 Renders | checked against the author's screenshot | 2026-11-05 |
| <img src="compat/golden-revitro.png" width="160" alt=""> | 🏅 revitro | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-rv256.png" width="160" alt=""> | 🏅 rv256 | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/dos-2ndreal-title.png" width="160" alt=""> <img src="compat/dos-2ndreal-game.png" width="160" alt=""> | Second Reality (Future Crew) | 🟢 Plays | the whole demo with its Sound Blaster music (checked to 260 s); its default Gravis Ultrasound is not emulated | 2026-11-06 |
| <img src="compat/golden-starport.png" width="160" alt=""> | 🏅 StarPort BBS 2 | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/dos-stash-title.png" width="160" alt=""> | Stash (The Black Lotus, 64K) | 🟢 Plays | the progress bar while it precomputes (3.3 billion instructions), then the intro to its end text | 2026-11-05 |
| <img src="compat/golden-symetrie.png" width="160" alt=""> | 🏅 symetrie | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/dos-tube-title.png" width="160" alt=""> | 🏅 tube | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/dos-unreal-title.png" width="160" alt=""> <img src="compat/dos-unreal-game.png" width="160" alt=""> | Unreal 1.1 (Future Crew) | 🟢 Renders | its sound menu, then the scroller part (in the browser, at its own speed: it times a frame with PIT counter 0 and waits on every retrace) | 2026-11-05 |
| <img src="compat/golden-upup.png" width="160" alt=""> | 🏅 upup | 🟢 Renders |  | 2026-11-05 |
| | Void 3 | 🟢 Renders | answer `2` and `1` to its sound questions; its music needs a fast machine | 2026-10-11 |
| <img src="compat/golden-warp.png" width="160" alt=""> | 🏅 warp | 🟢 Renders |  | 2026-11-05 |
| <img src="compat/golden-worm.png" width="160" alt=""> | 🏅 worm | 🟢 Renders |  | 2026-11-05 |

MIRAGE's own test demos (`demos/`), all golden:

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Title | Status | Notes | Run |
|---|---|---|---|---|
| <img src="compat/golden-plasma13.png" width="160" alt=""> | 🏅 PLASMA13 | 🟢 Renders | mode 13h palette plasma | 2026-11-05 |
| <img src="compat/golden-xormunch.png" width="160" alt=""> | 🏅 XORMUNCH | 🟢 Renders | mode 13h | 2026-11-05 |
| <img src="compat/golden-planar.png" width="160" alt=""> | 🏅 PLANAR | 🟢 Renders | EGA/VGA planar 16 colours | 2026-11-05 |
| <img src="compat/golden-cga.png" width="160" alt=""> | 🏅 CGA | 🟢 Renders | CGA 4 colours | 2026-11-05 |
| <img src="compat/golden-vesa.png" width="160" alt=""> | 🏅 VESA | 🟢 Renders | VBE mode list, 4F01/4F02 and bank switches | 2026-11-05 |

## Windows programs (MIRAGE-WIN32, `machines.html?m=win32`)

### Games

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Title | API | Status | Notes | Run |
|---|---|---|---|---|---|
| <img src="compat/card-win32-winquake-1997.png" width="160" alt=""> | WinQuake 1.00 (id Software, 1997) | DirectDraw, GDI, DirectSound, Winsock | 🟢 Plays | the shareware episode, full screen or in a window, with its sound; plays alone (no network) | 2026-11-13 |
| <img src="compat/card-win32-glquake-1997.png" width="160" alt=""> | GLQuake 0.95 (id Software, 1997) | OpenGL 1.1, DirectSound | 🟢 Plays | the shareware episode in OpenGL, full screen or in a window | 2026-11-09 |
| <img src="compat/card-win32-quake2-1998.png" width="160" alt=""> | Quake II demo 3.14 (id Software, 1998) | DirectDraw, DirectSound, Winsock, its own DLLs | 🟢 Plays | the demo, its menus and a new game, full screen; the mouse in play | 2026-11-10 |
| — | StarCraft shareware 1.01 (Blizzard, 1998) | DirectDraw, DirectSound, Storm, GDI | 🟢 Renders | installed by its own installer; the first mission played and won, with sound and voices | 2026-11-14 |
| <img src="compat/win32-diablo-hero.png" width="160" alt=""> <img src="compat/win32-diablo-town.png" width="160" alt=""> | Diablo shareware 1.00 (Blizzard, 1997) | DirectDraw, DirectSound, Storm, Smacker, GDI | 🟢 Plays | installed by its own installer; its menus, a hero made, Tristram walked; not played further yet | 2026-11-15 |
| <img src="compat/win32-quake3-setup.png" width="160" alt=""> <img src="compat/win32-quake3-demo.png" width="160" alt=""> | Quake III Arena demo 1.11 (id Software, 1999) | OpenGL, Installer VISE, GDI, Winsock | 🟢 Plays | installed by its own installer; its menus and recorded demos in OpenGL, ~45 fps; mouse and sound not checked | 2026-11-17 |
| <img src="compat/win32-war3demo-menu.png" width="160" alt=""> | Warcraft III: Reign of Chaos demo (Blizzard, 2002) | OpenGL (`-opengl`), its own installer, GDI, Miles Sound System | 🟡 Starts | installed by its own installer; its 3D main menu in OpenGL, ~36 fps; a game not played yet | 2026-11-18 |
| <img src="compat/card-win32-quake2-gl-1998.png" width="160" alt=""> | Quake II demo 3.14, OpenGL (`+set vid_ref gl`) | OpenGL 1.1, DirectSound | 🟢 Plays | the demo, its video modes and a new game in OpenGL; ~45 fps in Chrome | 2026-11-10 |
| <img src="compat/win32-jazz2-intro.png" width="160" alt=""> <img src="compat/win32-jazz2-menu.png" width="160" alt=""> | Jazz Jackrabbit 2 shareware 1.21 (Orange Games / Epic MegaGames, 1998) | GDI, waveOut, Winsock | 🟢 Plays | installed from its own installer in the page: the intro video, the menus, the demos, a game, its sound | 2026-11-12 |
| <img src="compat/win32-abuse-title.png" width="160" alt=""> <img src="compat/win32-abuse-game.png" width="160" alt=""> | Abuse (Crack dot Com, 1996), Xenoveritas' SDL 2 port 0.9.1 for Windows | GDI, SDL 2, the Universal C Runtime | 🟢 Plays | the title, the demo and a game; its SDL made in JavaScript, pixel for pixel the original's and faster | 2026-11-27 |
| <img src="compat/win32-opentyrian-title.png" width="160" alt=""> <img src="compat/win32-opentyrian-game.png" width="160" alt=""> | OpenTyrian v2.1.20221123 for Windows, with Tyrian 2.1's freeware data (Eclipse Productions, 1995) | SDL 2, SDL2_net, the Universal C Runtime | 🟢 Plays | the menus and the first level, with music and sound; its SDL made in JavaScript, pixel for pixel the original's | 2026-11-27 |
| — | Chocolate Doom 3.1.0, 32-bit Windows build (2024), with DOOM 1.9's shareware WAD (tested locally) | SDL 2.30 and its DLLs in x86 (MinGW-w64), Direct3D 9, DirectSound | 🟢 Plays | demo1's timedemo the same tic count as DOS DOOM, 5024 of its 5026 frames pixel for pixel DOS DOOM's (two differ by one 6-pixel span segment: C against DOS DOOM's assembly); sound effects, and its music on MIRAGE's OPL (DOS DOOM's notes, in order); keyboard and mouse (raw input) in play, ~35 fps in Chrome | 2026-12-04 |
| <img src="compat/win32-cavestory-title.png" width="160" alt=""> <img src="compat/win32-cavestory-cave.png" width="160" alt=""> | Cave Story (Studio Pixel, 2004), Aeon Genesis' English translation 1.03 | DirectDraw, DirectSound, DirectInput | 🟡 Plays, not offered | its intro, title and first cave, at its own 50 frames a second; no OASIS image: its licence says nothing on redistribution | 2026-12-24 |
| <img src="compat/win32-undertale-title.png" width="160" alt=""> <img src="compat/win32-undertale-ruins.png" width="160" alt=""> | Undertale demo (Toby Fox, 2013), GameMaker 8 | Direct3D 8, DirectMusic, OpenAL, Delphi | 🟢 Plays | the intro, the title and the Ruins walked through, with music and sound | 2026-11-15 |
| <img src="compat/win32-deltarune-intro.png" width="160" alt=""> | Deltarune Chapter 1 (Toby Fox, 2018), GameMaker Studio 2 | Direct3D 11, DXGI, VC++ 2015 runtime, SSE2 | 🟡 Renders | its intro in its window, ~15 fps; no sound yet | 2026-11-15 |
| <img src="compat/win32-halflife-uplink.png" width="160" alt=""> | Half-Life: Uplink demo (Valve, 1999) | DirectDraw, its own DLLs | 🟡 Renders, not offered | its first level and HUD drawn; no OASIS image: the demo's licence forbids redistribution | 2026-11-11 |
| <img src="compat/win32-craft.png" width="160" alt=""> | Craft (Michael Fogleman, 2013-2021; `craft`), its author's Windows build | OpenGL with GLSL, GLFW, SQLite, threads | 🟢 Plays | its world, walked and built in | 2026-12-23 |
| | Mines and Simon Tatham's other puzzles (`mines:prism`), compiled by PRISM | GDI | 🟢 Plays | a game at the mouse, its shapes as Windows 2000 draws them | 2026-12-12 |
| | Chocolate Doom, 64-bit Windows build (tested locally) | SDL 2, x86-64 | 🟢 Plays | on `cpu64`, with its music | 2026-12-04 |
| | Fungus Cave (Unity 2019.1; tested locally) | Direct3D 11 | 🟢 Plays | its text screens at 36 fps, its map at 8 | 2026-12-26 |
| | Cave (Unity 2019.2; tested locally) | Direct3D 11 | 🟢 Plays | its lit scene, 14 to 18 fps | 2026-12-26 |
| | Life in Shadows (Unity 3.1, 2011; tested locally) | Direct3D 9 | 🟢 Plays | 45 to 60 fps | 2026-12-25 |
| | Zineth (Unity 3.5, 2012; tested locally) | Direct3D 9 | 🟢 Plays | its opening at 59 fps, its 3D world at 13 to 23 | 2026-12-25 |
| | Prosperity Wars (Unity 5.6, 2017; tested locally) | Direct3D 9 | 🟢 Renders | its map, menus and tutorial at some 40 fps, after a minute and a half of map making; no sound yet | 2026-12-26 |
| | The Legend of Z (Unity 5.4, 2016), Unitystation 0.1.3 (Unity 5.6, 2017; tested locally) | Direct3D 9 | 🟠 Starts | their opening screens | 2026-12-26 |
| | Daggerfall Unity (Unity 2019.4), with the 1996 game's files (tested locally) | Direct3D 11 | 🟠 Starts | its opening film, then its main menu at 35 to 41 fps; a new game not played yet | 2026-12-27 |

### Applications

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Title | API | Status | Notes | Run |
|---|---|---|---|---|---|
| — | Java 2 Runtime, Standard Edition 1.4.2 (Sun, 2003) | HotSpot Client VM, AWT and Swing (GDI), msvcrt | 🟢 Runs | `java -version` and Sun's Java2Demo: its Java 2D demos and Swing's controls in a window; slow (~42 M instructions/s) | 2026-11-19 |
| — | Unreal Tournament, Game of the Year Edition (Epic, 1999; archive.org's ut-goty, which Epic allows) | Unreal Engine 1 (UNICODE), SoftDrv (GDI), WinDrv, Window.dll's dialogs | 🟡 Starts | its intro flybys and menu, in software, Glide (~6 fps) and Direct3D 7 (~25 fps); a map not played yet | 2026-11-22 |
| — | NESticle x.xx for Windows 95 (Bloodlust Software, 1997) | DirectDraw 2 (320x240, 8 bits), DirectSound, GDI | 🟢 Plays | plays two freeware NES homebrew games full screen at 60 fps; its own menus not checked | 2026-11-18 |
| — | Macromedia Flash Player 8 (standalone projector, 2005) | GDI, waveOut, its own vector renderer | 🟢 Plays | plays Flash movies of 2000–2006 from archive.org at or near their speed; the interactive ones not driven yet | 2026-11-18 |
| <img src="compat/win32-winamp.png" width="160" alt=""> <img src="compat/win32-winamp-avs.png" width="160" alt=""> | Winamp 2.95 (Nullsoft, 2003) | GDI, waveOut, DirectDraw, Video for Windows, its plug-ins (in_mp3, out_wave, vis_avs) | 🟢 Plays | installed by its own setup; its skin, playlist and an MP3 played; AVS visualisations ~15 fps | 2026-11-17 |

### Intros

The scene's Windows intros of 2007-2017, run with no Windows: the `.exe` mapped as Windows XP maps it,
every DLL in JavaScript, the graphics drawn by PRISM's `gl.js` (OpenGL) or `d3d9.js` (Direct3D 9).
The ones that render are OASIS images (`oasis/images/win32/`), all captured in Chrome on 2026-11-05.
"Headless" is a run in Node on the recording device model, which says how far the program gets but
not what it draws.

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Title | API | Status | Notes | Run |
|---|---|---|---|---|---|
| <img src="compat/win32-ribbon-2009.png" width="160" alt=""> | To the Road of Ribbon, Flow2, Chocolux (1K) | OpenGL | 🟢 Renders | one GLSL fragment shader each | 2026-11-05 |
| <img src="compat/win32-paradistance-2009.png" width="160" alt=""> | Retrospection, Paradistance (4K) | OpenGL | 🟢 Renders | with their music through waveOut | 2026-11-05 |
| <img src="compat/win32-hartverdrahtet-2012.png" width="160" alt=""> | Hartverdrahtet (4K, Revision 2012) | OpenGL | 🟢 Renders | framebuffer objects; music from a thread | 2026-11-05 |
| <img src="compat/win32-absoluteterritory-2017.png" width="160" alt=""> | Absolute Territory (4K, Revision 2017) | OpenGL | 🟢 Renders | 38 ms of fragment shader a frame on an M1 | 2026-11-05 |
| <img src="compat/win32-cdak-2010.png" width="160" alt=""> | cdak (4K, Chaos Constructions 2010) | Direct3D 9 | 🟢 Renders | 60 frames a second in Chrome: HLSL pixel shaders, render targets ping-ponged, a looped waveOut buffer | 2026-11-05 |
| <img src="compat/win32-yeswecan-2009.png" width="160" alt=""> | yes we can (4K, Chaos Constructions 2009) | Direct3D 9 | 🟢 Renders | 30 frames a second in Chrome: pixel shaders on one pre-transformed triangle, a float16 render target | 2026-12-24 |
| <img src="compat/win32-photonrace2-2008.png" width="160" alt=""> | Photon Race 2 (4K, NVScene 2008) | Direct3D 9 | 🟢 Plays | after a few seconds of precalculation, with its MIDI music | 2026-11-05 |
| <img src="compat/win32-elevated-2009.png" width="160" alt=""> | Elevated (4K, Breakpoint 2009) | Direct3D 9 | 🟢 Renders | the mountains, after about 1½ minutes of precalculation | 2026-11-05 |
| <img src="compat/win32-ergon-2010.png" width="160" alt=""> | Ergon (4K, Breakpoint 2010) | Direct3D 9 | 🟢 Renders | about 48 frames a second in Chrome | 2026-12-24 |
| <img src="compat/win32-atrium-2008.png" width="160" alt=""> | Atrium (4K, Breakpoint 2008) | Direct3D 9 | 🟢 Renders | about 16 frames a second in Chrome, after a long precalculation | 2026-12-24 |
| <img src="compat/win32-luxo4k-2007.png" width="160" alt=""> | luxo4k (4K, RGBA & Conspiracy, 2007) | Direct3D 9 | 🟢 Renders | the fixed function: D3DX meshes, Direct3D's lights, "PIXAR" from `D3DXCreateText` in "times", which XP substitutes with Times New Roman | 2026-11-06 |
| <img src="compat/win32-valleyball-2009.png" width="160" alt=""> | Valleyball (4K, Breakpoint 2009) | OpenGL | 🟢 Renders | one raymarching GLSL shader on two triangles, its music from a thread; ends itself after some 100 s | 2026-11-06 |
| <img src="compat/win32-candytron-2003.png" width="160" alt=""> | Candytron (64K, farbrausch, 2003) | Direct3D 9 | 🟢 Renders | its dancer and her club, 7 to 60 frames a second in Chrome; about 20 s of precalculation | 2026-12-23 |
| <img src="compat/win32-poemtoahorse-2002.png" width="160" alt=""> | Poem to a Horse (64K, farbrausch, Mekka & Symposium 2002) | Direct3D 8 | 🟢 Renders | about 24 frames a second in Chrome; half a minute of precalculation | 2026-12-23 |
| <img src="compat/win32-product-2000.png" width="160" alt=""> | .the .product (64K, farbrausch, 2000) | Direct3D 8 | 🟢 Renders | its landscapes, slowly: 6 to 10 frames a second in Chrome, after a minute or more of precalculation | 2026-12-23 |
| <img src="compat/win32-heaven7-2000.png" width="160" alt=""> | Heaven Seven (64K, Exceed, Mekka & Symposium 2000) | x87, MMX | 🟢 Renders | 14 to 24 frames a second in Chrome, ray-traced by the processor | 2026-12-23 |
| <img src="compat/win32-populardemo-2003.png" width="160" alt=""> | .the .popular .demo (farbrausch, 2003) | Direct3D 9 | 🟢 Renders | about 30 frames a second in Chrome; 40 s of loading | 2026-12-23 |
| <img src="compat/win32-masagin-2008.png" width="160" alt=""> | Masagin (farbrausch & Neuro, Breakpoint 2008) | Direct3D 9 | 🟢 Renders | its drawings, 0 to 14 frames a second in Chrome; about 90 s of loading | 2026-12-23 |
| <img src="compat/win32-kings-2004.png" width="160" alt=""> | Kings of the Playground (64K, Equinox, 2004) | OpenGL | 🟢 Renders | its scenes, 59 frames a second in Chrome | 2026-12-24 |
| <img src="compat/win32-sota2004-2004.png" width="160" alt=""> | State of the Art 2004 invitation (64K, Equinox) | OpenGL | 🟢 Renders | its scenes, 35 to 54 frames a second in Chrome | 2026-12-24 |
| <img src="compat/win32-bunker-2026.png" width="160" alt=""> | Bunker Era (64K, Smcculloch, 2026), a 64-bit program | OpenGL, GLSL | 🟢 Renders | on `cpu64` | 2026-12-20 |
| <img src="compat/win32-genesis-2003.png" width="160" alt=""> | Project Genesis (64K, Conspiracy, Breakpoint 2003) | OpenGL | 🟢 Renders | its scenes, 6 to 32 frames a second in Chrome | 2026-12-24 |
| | Variform (Kewlers, 2002) | OpenGL | 🔴 Fails | asks PRISM's `gl.js` for something it does not have yet | 2026-12-23 |
| | 1995 (Kewlers & mfx, 2006) | OpenGL, Cg | 🔴 Fails | wants four texture units, and there are three | 2026-12-23 |
| <img src="compat/win32-lifeforce-2007.png" width="160" alt=""> | Lifeforce (ASD, 2007) | OpenGL, Cg | 🟢 Plays | its scenes one after the other, 5 to 58 frames a second in Chrome; about 95 s of loading | 2026-12-24 |
| | Rupture (ASD, 2009) | OpenGL, GLSL | 🔴 Fails | wants EXT_framebuffer_object | 2026-12-24 |
| <img src="compat/win32-iconoclast-2005.png" width="160" alt=""> | Iconoclast (ASD, 2005) | OpenGL, Cg | 🟢 Plays | its scenes one after the other, 4 to 60 frames a second in Chrome; about 95 s of loading | 2026-12-24 |
| <img src="compat/win32-debris-2007.png" width="160" alt=""> | .fr-041: debris. (farbrausch, 2007) | Direct3D 9 | 🟠 Renders, slowly | its city and its cubes, 1 to 9 frames a second in Chrome, after six minutes of loading | 2026-12-24 |
| <img src="compat/win32-chaostheory-2006.png" width="160" alt=""> | Chaos Theory (64K, Conspiracy, 2006) | OpenGL | 🟢 Plays | followed to its third scene: 50 frames a second, then 7 to 8 in that one; about 60 s of loading | 2026-12-24 |
| | Darwinism | Direct3D 9 | 🔴 Fails | runs, but PRISM cannot draw its fixed-function effects yet | 2026-11-06 |
| | Wishful Twisting | Direct3D 9 | 🔴 Fails | stops on a Direct3D call PRISM does not have yet (Reset) | 2026-11-06 |
| | Stiletto | Direct3D 9 | 🟠 Starts | runs headless; its fixed-function lighting is not drawn yet | 2026-11-02 |
| | .kkrieger (farbrausch, 2004) | Direct3D 9 | 🟠 Starts | its first frames and generated textures headless; runs out of memory after four frames | 2026-11-03 |
| | Polystreptikum (2007) | Direct3D 9 | 🔴 Fails | its synthesizer needs XP's General MIDI instruments, which MIRAGE does not ship | 2026-11-06 |
| | Synchroplastikum (2005) | Direct3D 9 | 🔴 Fails | past dx8vb.dll, stops on `CreateVolumeTexture` (on another branch), then on a cube texture's surface as a render target, which PRISM has not | 2026-11-06 |
| | Stripped (Numerica 2009) | OpenGL | 🟠 Renders, slowly | its first frame after some 29 G instructions (about 3 minutes in Chrome), then some 240,000 `glVertex3f` a frame: 20 M instructions a second | 2026-11-06 |

## Linux programs (MIRAGE-LINUX, `machines.html?m=linux`)

i386 Linux binaries with no Linux kernel: their system calls answered in JavaScript, X11 and OpenGL
drawn by PRISM's libraries, SVGAlib on the emulated VGA. Each is an OASIS image
(`oasis/images/linux/`) that fetches its programs from where their authors or Debian published them;
all captured in Chrome.

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Image | Status | Notes | Run |
|---|---|---|---|---|
| <img src="compat/linux-mirage.png" width="160" alt=""> | Debian 12 i386 user space (`mirage`, `debian-bookworm`) | 🟢 Plays | a real bash with Debian's commands | 2026-11-05 |
| <img src="compat/linux-doom-1994.png" width="160" alt=""> | DOOM (id's linuxsdoom, 1994, SVGAlib) | 🟢 Plays | a.out and libc 4, unmodified; the attract demo | 2026-11-05 |
| <img src="compat/linux-doom-mini.png" width="160" alt=""> | DOOM, the smallest image (`doom-mini`) | 🟢 Plays | its shell, `linuxsdoom` one command away | 2026-11-05 |
| | DOOM built by gcc 2.7.2 (`doom-build`, `doom-x11`) | 🟢 Plays | builds DOOM from source on first run (about 9 minutes), then X11 DOOM; the build not re-run on 2026-11-05 | 2026-11-05 |
| <img src="compat/card-linux-quake-1997.png" width="160" alt=""> | Quake (1997) | 🟢 Plays | its demo loop | 2026-11-05 |
| <img src="compat/card-linux-quake-x11-1997.png" width="160" alt=""> | Quake for X11 (`quake-x11-1997`) | 🟢 Plays | id's `quake.x11` 1.0 in a 640x400 window on XFree86 3.3 (Cirrus GD5446, 256 colours), under twm; its demos, its menu | 2026-11-10 |
| <img src="compat/card-linux-glquake-1997.png" width="160" alt=""> | GLQuake 0.97 for Linux (`glquake-1997`, 3dfx) | 🟢 Plays | id's 3dfx build in OpenGL on WebGL2: its demos and menu, ~37 fps in Chrome | 2026-11-10 |
| <img src="compat/card-linux-quake2-gl-1998.png" width="160" alt=""> | Quake II 3.20 in OpenGL (`quake2-gl-1998`, `ref_gl`) | 🟢 Plays | its OpenGL renderer: the demo and the menu, ~30 fps in Chrome | 2026-11-10 |
| <img src="compat/card-linux-quake2-x11-1998.png" width="160" alt=""> | Quake II 3.20 on X11 (`quake2-x11-1998`, `ref_softx`) | 🟢 Plays | `ref_softx.so` (Xlib, MIT-SHM) in a 400x300 window on XFree86 3.3, under twm; its demo, its menu | 2026-11-10 |
| <img src="compat/linux-tuxracer.png" width="160" alt=""> | Tux Racer 0.61 (Sunspire Studios, 2001; `tuxracer-2001`, Debian woody's) | 🟢 Plays | the menus and a practice race, ~47 fps in Chrome; no sound yet | 2026-11-23 |
| <img src="compat/linux-wesnoth.png" width="160" alt=""> | The Battle for Wesnoth 1.2 (2006; `wesnoth-2006`, Debian's) | 🟢 Plays | a campaign's first turns at the mouse, ~48 fps in Chrome, with its music; ~28 s to the title and ~40 s to load a campaign | 2026-12-24 |
| <img src="compat/linux-gimp.png" width="160" alt=""> | GIMP 1.2.3 (2002; `gimp-2002`, Debian woody's) | 🟢 Plays | on XFree86 3.3 under twm (Cirrus GD5446, 1024x768): a new picture, the pencil, the Plasma filter, a PNG saved; opens in ~15 s; the help browser, an MPEG film opened and split into frames, a picture saved as text | 2026-12-25 |
| <img src="compat/linux-openarena.png" width="160" alt=""> | OpenArena 0.7.7 (2008; `openarena-2008`, Debian squeeze's) | 🟢 Plays | a match against three bots from its menu, with its sounds; ~26-57 fps in Chrome; no network play | 2026-12-25 |
| <img src="compat/linux-openttd.png" width="160" alt=""> | OpenTTD 1.0.4 (2010; `openttd-2010`, Debian squeeze's) | 🟢 Plays | a new map, its building tools, the game saved; ~42 fps in Chrome while the view moves, with its sounds; no music yet | 2026-12-25 |
| <img src="compat/linux-warzone.png" width="160" alt=""> | Warzone 2100 2.3.4 (2010; `warzone-2010`, Debian squeeze's) | 🟢 Plays | the first campaign's opening: units sent, a building put up, the game saved; ~35 fps in Chrome, with its music; the campaign's films are not in the package | 2026-12-25 |
| <img src="compat/linux-supertux.png" width="160" alt=""> | SuperTux 0.1.3 (2005; `supertux-2005`, Debian squeeze's) | 🟢 Plays | the menus, the map and the first level, 34 to 58 fps in Chrome, with its music; in its OpenGL and software modes | 2026-12-24 |
| <img src="compat/linux-supertuxkart.png" width="160" alt=""> | SuperTuxKart 0.6.2 (2009; `supertuxkart-2010`, Debian squeeze's) | 🟢 Plays | the menus and a race, ~50 fps in Chrome; no sound yet | 2026-11-23 |
| <img src="compat/linux-frozen-bubble.png" width="160" alt=""> | Frozen Bubble 2 (`frozen-bubble`, Debian's) | 🟢 Plays | Debian's own Perl and SDL game, its pictures and texts | 2026-12-23 |
| <img src="compat/linux-neverball.png" width="160" alt=""> | Neverball 1.6.0 (2014; `neverball`, Debian 8's; `neverball:prism`) | 🟢 Plays | twice: Debian's binary on an SDL 2 in JavaScript, and compiled by PRISM | 2026-12-15 |
| <img src="compat/linux-freeciv.png" width="160" alt=""> | Freeciv 2.6.11 (`freeciv:prism`) | 🟢 Plays | its server and its SDL 2 client compiled by PRISM, talking over the loopback | 2026-12-10 |
| | Games compiled by PRISM from their sources: DOOM, Quake, Quake II, Abuse, Tux Racer, SuperTuxKart, Craft | 🟢 Plays | as processes of the same Linux | 2026-12-15 |
| | X11 DOOM and Quake II in OpenGL with no X server (`doom-x11-hle`, `quake2-glx-1998`) | 🟢 Plays | Xlib and GLX in JavaScript, picture for picture as XFree86 shows them | 2026-12-05 |
| | Moon-Buggy (`moon-buggy`; `pc/moon-buggy` on a real kernel) | 🟢 Plays | Debian's package, in the text console | 2026-12-21 |
| | Unitroids (Unity 4.0 for Linux; tested locally) | 🟢 Plays | from its menu to its game over, 25 to 60 fps, with its music | 2026-12-26 |
| <img src="compat/linux-blender-2009.png" width="160" alt=""> | Blender 2.49b (2009; `blender-2009`, Debian squeeze's) | 🟢 Plays | its interface with no X server; the default scene rendered | 2026-12-06 |
| <img src="compat/linux-htop.png" width="160" alt=""> | htop (`htop`, Debian's) | 🟢 Plays | MIRAGE's own processes, live | 2026-12-23 |
| <img src="compat/linux-php-8.6.png" width="160" alt=""> | PHP 8.6 (`php-8.6`, Docker Hub's; `php:prism`) | 🟢 Plays | scripts, and its web server shown in the page; 21 Composer packages as in Docker | 2026-12-14 |
| | Docker Hub's official images (`docker-alpine`, `docker-busybox`, `docker-node-10-alpine`, `docker-python-3.12-alpine`) | 🟢 Plays | their shells and interpreters, i386 | 2026-12-04 |
| | 64-bit programs on `cpu64`: Node.js 22 (`docker-node-22-alpine`), Go, .NET 10, Java with Tomcat, Ruby on Rails 8 | 🟢 Plays | Docker's amd64 images, unmodified; all but Node.js tested locally | 2026-12-17 |
| <img src="compat/card-linux-quake2-1998.png" width="160" alt=""> | Quake II 3.20 (`quake2-1998`, SVGAlib) | 🟢 Plays | id's libc5 build with the 1998 demo's data: `ref_soft.so` and `gamei386.so` through `dlopen`, 320x240 in mode X; its demo, its menu | 2026-11-10 |
| <img src="compat/linux-oasis-node.png" width="160" alt=""> | node in HLE (`oasis-node`, on BusyBox) | 🟢 Plays | MIRAGE's own Node.js, in JavaScript: scripts, `-e`, `-p`, pipes; the same output as Node 26 | 2026-11-26 |
| <img src="compat/linux-oasis-typescript-6.0.png" width="160" alt=""> | TypeScript 6.0's `tsc` (`oasis-typescript-6.0`, on `oasis/node`) | 🟢 Plays | `tsc` on MIRAGE's node: files, projects, errors, `--watch`; the same output as on Node 26 | 2026-11-26 |
| <img src="compat/linux-oasis-npm-11.20.png" width="160" alt=""> | npm 11.20 (`oasis-npm-11.20`, on `oasis/node`) | 🟢 Plays | `npm install` from the registry, `npm run`, `npx`, `npm ls`; no `npm audit` | 2026-11-27 |
| <img src="compat/linux-oasis-python-3.15.png" width="160" alt=""> | CPython 3.15 for WASI (`oasis-python-3.15`, on BusyBox) | 🟢 Plays | the CPython project's WebAssembly build: scripts and its standard library; the REPL in Chrome, not Safari | 2026-11-26 |
| | Ruby 3.4 (`docker-ruby-3.4-alpine`, CRuby from Docker Hub's `i386/ruby`) | 🟢 Plays | irb in the page; scripts, fork, threads, sockets, gem and bundler as in Docker -- 30 of 31 corpus scripts the same, Ractor crashes ([note](notes/2026-12-05-ruby.md)) | 2026-12-05 |
| <img src="compat/linux-x11-1997.png" width="160" alt=""> | XFree86 3.3 (`x11-1997`) | 🟢 Plays | xterm and xclocks under twm on the emulated Cirrus card | 2026-11-05 |
| <img src="compat/linux-xboing-1997.png" width="160" alt=""> | XBoing, XBill, xjewel (1997) | 🟢 Renders | their title screens | 2026-11-05 |
| <img src="compat/linux-mesa-1997.png" width="160" alt=""> | Mesa's gears (1997), xscreensaver's GL hacks (1998) | 🟢 Renders | | 2026-11-05 |
| <img src="compat/linux-yellowrose-2003.png" width="160" alt=""> | Yellow Rose of Texas (2003) | 🟢 Renders | OpenGL 1.x in immediate mode | 2026-11-05 |
| <img src="compat/linux-metatunnel-2009.png" width="160" alt=""> | Clod, Laminator, Make it 4K, Metatunnel, Retrospection, To the Road of Ribbon (2005–2010) | 🟢 Renders | the scene's Linux GLSL intros | 2026-11-05 |

## Android games

An application's own package (APK) with no Android (`src/android`): its x86 library runs on MIRAGE-LINUX, its
Java is made JavaScript, and Android's classes, C library and OpenGL ES are JavaScript too. A game with no
x86 library does not run.

| | Image | Status | Notes | Run |
|---|---|---|---|---|
| <img src="compat/android-tuxrider.png" width="160" alt=""> | Tux Rider 1.5.0 (`tuxrider`, F-Droid's build) | 🟢 Plays | from its menu to the finish at 60 fps in Chrome, with its music and sounds; the arrows or the level under the screen lean the phone, Menu changes the view; nothing kept between visits | 2026-12-27 |

## The CPU

| Check | Result | Run |
|---|---|---|
| 🏅 test386 (the 80386 self-test) | passes, to POST FFh | 2026-10 |
| SingleStepTests, 8088 vectors | 423,736 vectors pass | 2026-07 |
| Unicorn comparison (`tools/test-x86-uc.mjs`) | all green | 2026-10-08 |
