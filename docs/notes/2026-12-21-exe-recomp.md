# An .EXE, the BIOS's clock and the shared x87 in the static recompilation (2026-12-21)

The step after the keyboard's interrupt ([notes](2026-12-06-int9-recomp.md)): a first .EXE game, Alley
Cat, and four intros that were refused (paleozoa, freality, soullost, abstract) now translate and stay
pixel-identical to MIRAGE at the same guest instruction count, natively (clang) and under PRISM.
tools/recomp/miniexe.asm is the committed regression for all of it (`node tools/recomp/suite.mjs miniexe`).

## Compatibility, re-checked

Every program the recompiler handled before is still identical: the 29 intros (30 frames each, natively
and under PRISM), animate and omniscent with their key scripts, minigame and minikbd (300 frames), and
the local games Lode Runner and Digger (600 frames each, natively and under PRISM).

## Alley Cat (IBM/SynSoft, 1984; local)

An MZ executable whose loader relocates its data into a segment of its own, CGA mode 4, its own INT 9,
and its pace taken from the BIOS's clock: it polls INT 1Ah until the tick count moves. Its code is one
segment (no far call was seen in 60 M instructions), so the function model takes it as it is. What it
needed:

- **The BIOS's ticks** with no INT 8 handler of the program's (`x86c.mjs handlerSource`, biosTick): at a
  delivery point the C does what MIRAGE's BIOS INT 8 does when no program hooks it -- 0040:006C plus
  one -- on MIRAGE's schedule, and the oracle delivers its ticks at the same points. A vector moved
  since stops the C.
- **The BIOS** in rc.h: INT 11h (the equipment word), INT 1Ah AH=0 (the count, AL and CF as
  `src/rtc.js`), the teletype in modes 4 and 5 (glyphs from the 8x8 font, 40 columns, the scroll), and
  the BIOS's ROM in the game's snapshot (it reads the model byte at F000:FFFE).
- **Flags as MIRAGE leaves them**: a shift keeps AF (LAHF reads it after a SHR); OF past a count of 1
  is cleared by the shifts and ROL/ROR, and RCR's is computed before the rotate at every count.
- **PRISM's own timer**: PRISM's `ports` environment has a PIT of its own that writes 0040:006C from the
  host's clock when counter 0 is latched. The C no longer forwards timer 0's port writes there (its PIT
  is MIRAGE's, in rc.h); a frame 5 difference under PRISM only, found by a PRISM build with RC_TRACE_ON.

600 frames compared from the title through the menus into play (keys/alleycat.json), every 1000th
instruction to 47.7 M: identical natively and under PRISM.

## The intros

- **paleozoa** (a call through memory): the indirect targets profiled by MIRAGE (`common.mjs
  indirectProfile`), the function model then taking it -- the fallback the games already used.
- **freality, soullost, abstract** (the x87 in a function of its own or a handler): the x87 is shared
  (`translateCom` fpuShared): its stack, top, status and control words are globals of the program in
  the dynamic form (F[(ft+i)&7]), not locals of each unit. Taken only when the private form is refused.
- freality needed besides POP r/m32 and 32-bit addresses (67h: SIB, disp32, a 64 KB limit checked at
  run time), and its 525-line mode: the beam is now taken from the snapshot's CRTC, not the BIOS's
  mode 13h. 280 frames identical natively, to its end.

## Speed

ms a frame over the same guest instruction counts, MIRAGE's dynamic recompiler against PRISM (run.mjs
and game.mjs --bench, one at a time; warmup 10 frames then 30 for intros, 50 then 200 for games):

| program | instructions a frame | MIRAGE | PRISM | |
|---|---:|---:|---:|---:|
| tube | 3.2 M | 13.6 | 3.2 | 4.3x |
| puls | 54.5 M | 267 | 16.8 | 15.9x |
| paleozoa | 1.9 M | 4.97 | 0.87 | 5.7x |
| freality | 142 K | 1.43 | 0.86 | 1.7x |
| soullost | 21.9 M | 42.6 | 11.4 | 3.7x |
| abstract | 2.2 M | 8.82 | 3.30 | 2.7x |
| Lode Runner | 5.2 K | 0.059 | 0.037 | 1.6x (clang 3.9x) |
| Digger | 25.9 K | 0.232 | 0.496 | 0.47x (clang 7.8x) |

Alley Cat's frame point comes every 66 instructions (its wait on the clock), too short to time.
Digger stays slower under PRISM than MIRAGE: its 143 functions hand their state through rc_S and the
short ones are already inlined (INLINE_MAX); clang is 7.8x MIRAGE on the same C, so the cost is in
PRISM's JavaScript of the calls (no static inlining of one function into another -- tools/recomp/walls).

## Still refused, and why

- **memories**: its INT 1Ch handler and the call through memory now get it to the function model,
  which then decodes at 000d (in the PSP: a LOCK prefix) -- not investigated yet.
- **HELIUM**: a text menu that waits for a key (no key script yet).
- **starport** (planar mode 0Dh), **juggler, pitman, void3** (a snapshot in text mode 3: only 13h is
  modelled), **oktaeder, mesha** (protected mode), **crevenge** (SSE4).
- **Far calls**: the games with more than one code segment (Blues Brothers' CGA.EXE: 14 segments,
  359 far calls, its INT 8 and INT 9 in other segments; Prince of Persia) need the function model keyed
  by segment and offset -- the next step.
