# Notes — the working record

These are investigations, measurements, audits and feasibility studies, written while the work was
being done. They are kept because they show how a conclusion was reached, and because the next bug
often looks like one already solved.

**They are a record, not a description.** A note says what was true and what was believed on its
date. It is not updated when the code changes; the present state of the project is in the documents
one level up ([ARCHITECTURE](../ARCHITECTURE.md), [COMPATIBILITY](../COMPATIBILITY.md), [TESTING](../TESTING.md),
[ROADMAP](../ROADMAP.md)). When a note and one of those disagree, the note is the one that is old.

| Note | What it is |
|---|---|
| [roadmap-log.md](roadmap-log.md) | The former task list, which was also the diary: every item with what was tried and found, September and October 2026 in most detail (the operating systems, PCI, the block cache under paging). |
| [testing-log.md](testing-log.md) | The former testing guide: each tool as it was added, and the incidents behind it (a recording oracle that recorded nothing, normalisations that were false positives first). |
| [compat-details.md](compat-details.md) | What COMPATIBILITY.md said of each title before its notes were cut to a sentence (2026-11-28): the APIs it goes through, what was measured. |
| [compat-log.md](compat-log.md) | The former compatibility notebook: how each game and intro was unblocked, the speed measurements against DOSBox-X. |
| [timing.md](timing.md) | How the machine's clock was measured and calibrated against DOSBox-X: interrupt delivery, the timer rate cap, the VGA beam, self-modifying code, and the long hunt that ended in "hardware interrupts were never dispatched through the IDT". Sections are numbered; the code refers to them (`docs/notes/timing.md §6`). |
| [windows-3.md](windows-3.md) | Getting Windows 3.0 (real, standard and 386 enhanced mode) and Windows 3.1 to start. |
| [booting-real-dos.md](booting-real-dos.md) | Booting real DOS kernels — FreeDOS, MS-DOS — on MIRAGE's BIOS instead of its built-in DOS. |
| [2026-10-10-difuze.md](2026-10-10-difuze.md) | Difúze was never wrong: two machines compared at equal ticks while one ran unthrottled. Why `dosdiff.js` takes `DDCYCLES`. |
| [2026-09-05-mesha.md](2026-09-05-mesha.md) | The intro `mesha.com`: a wrong picture, traced through the palette call, the machine's speed, a real XMS driver and DPMI. Also `intoanew.com` and Wolfenstein 3D. |
| [2026-08-25-dune.md](2026-08-25-dune.md) | Why Cryo's *Dune* did not animate, from one bit to the screen. |
| [2026-08-04-audit.md](2026-08-04-audit.md) | A conformance audit of the whole code base against the x86, DOS and VGA specifications. |
| [x86-64.md](x86-64.md) | The x86-64 user-mode CPU's first stage: why a separate CPU, 64-bit registers without BigInt, the Unicorn oracle and where it is wrong, what will hurt in a recompiler. |
| [2026-12-04-recompilers.md](2026-12-04-recompilers.md) | The 32-bit recompiler beside the x86-64 one (rec.js): which of rec.js's techniques would pay here, measured; rotates and multiplies translated inline. |
| [2026-12-23-cores-32-64.md](2026-12-23-cores-32-64.md) | The two cores optimisation by optimisation, each line looked up in the code: what the i386 core took from cpu64 and what it gained, what is left either way, why traces are out. |
| [2026-12-05-ruby.md](2026-12-05-ruby.md) | CRuby 3.4 (Docker Hub i386/ruby:3.4-alpine) on MIRAGE-LINUX: a 31-script corpus against Docker, what it took (MMX SSE2, the exact x87, access, threads' descriptors), speed against Docker and ruby.wasm, irb in the page. |
| [win64.md](win64.md) | 64-bit Windows programs (PE32+) on cpu64 and the Win32 HLE: the design, the x64 convention both ways, the structures that move, a COFF linker of our own for test programs, the stages and the test targets. |
| [2026-12-06-x11-hle-input.md](2026-12-06-x11-hle-input.md) | Xlib in JavaScript, the quick wins: XFree86's keycodes and keymap, events with the state a server writes, `XNextEvent` that waits, the page's mouse, drawing requests shown (ico); xmodmap, xev and ico against the real server; PRISM requests 9-18. |
| [2026-12-05-x11-hle.md](2026-12-05-x11-hle.md) | Xlib and GLX in JavaScript for i386 X programs, no X server: the structures a binary reads through Xlib's macros, MIT-SHM, DOOM and Quake II (ref_softx, ref_glx) frame for frame against XFree86, what PRISM would need, what Xt/Xaw programs would. |
| [2026-12-06-acpi.md](2026-12-06-acpi.md) | ACPI for the 32-bit PC: QEMU -M pc's tables and PIIX4 ports read with a boot probe, the design (ACPI 2.0 tables, an AML encoder, the PM timer from the guest clock, the SCI on IRQ 9), Linux 5.4's boot log against QEMU's, ReactOS past "did NOT find RSDT", power-off through `\_S5`. |
| [win16-spike.md](win16-spike.md) | A feasibility study: running 16-bit Windows programs directly, without booting Windows. |

## Writing a note

One note per question, named `YYYY-MM-DD-subject.md` after the day it was opened. The useful ones
have the same five parts:

1. **Symptom** — what was seen, on which program, with the command that shows it.
2. **Hypotheses** — each one stated before it was tested, including the ones that turned out wrong.
3. **Measurements** — what was run, against which reference, and the numbers.
4. **Cause** — the defect, in one paragraph.
5. **Fix** — the commit, and the test that now fails without it.

Wrong turns stay in. A note that only records the answer cannot warn anyone off the path that
wasted the time.
