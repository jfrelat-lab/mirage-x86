# Far calls in the static recompilation: a game of fourteen code segments (2026-12-21)

The step after the .EXE ([notes](2026-12-21-exe-recomp.md)): a program whose code is in several
segments, its far calls, and its interrupt handlers outside its entry's segment. **The Blues Brothers**
(Titus, 1991; CGA.EXE, local) translates and stays pixel-identical to MIRAGE at the same guest
instruction count, natively (clang) and under PRISM, for 1988 frames: the publisher's logo, the
title's zoom and the demo's play, to the end of its profile (404 M instructions).
tools/recomp/minifar.asm is the committed regression (`node tools/recomp/suite.mjs minifar`): three
code segments, CALL ptr16:16 and CALL FAR [mem], RETF and RETF imm16, a far function calling another,
its INT 8 handler in another segment. Without the change it never finishes (its handler is not
translated, the C waits for a tick for ever); with it, 100 frames identical.

## The function model, keyed by segment and offset

- **A code address is a key** (`x86c.mjs codeKey`): its offset in the program's entry segment, or
  seg * 10000h + offset in another. The profile (`oracle.mjs profileMain`) records the instructions,
  the indirect targets and the interrupts of every segment of the program's own memory (from its PSP
  to A000) by key; a function is keyed so (`f_1211013f`), each unit translated with its segment as
  CS; the delivery points, the frame points (GAMES frameAt, now one key or several) and the block
  heads of tools/recomp/gametrace.mjs are keys too. The code guard counts from the entry segment's
  base, so a far segment's code is checked at every frame point as the entry's is.
- **Far calls**: CALL ptr16:16 and CALL FAR [mem] (its targets the profile's) push CS and the return
  address and set CS; a function's RETF returns both, checked against what the stack held when it was
  entered (exit 3 otherwise), RETF imm16 dropping its arguments. PUSH CS then a near CALL (the same
  segment's far procedure: Turbo Pascal's runtime) is the same function; a JMP FAR [mem] back to the
  caller's return address (the runtime's ParamStr, which pops its return address to grow the stack)
  is that function's return, checked as it runs. RETF and these returns are a function's exits in
  the flag liveness and summaries, as RET is.
- **Handlers in another segment**: an INT 8 or INT 9 handler runs with its segment as CS; its IRET
  checks the interrupted CS:IP as it was at the interrupt (rc_S.cs hands over the handler's own CS
  to the functions it calls). A far jump the handler chains through, whose target the program
  patches into its own code (the old vector it saved), goes to the target the profile saw taken --
  the BIOS's handler, its tick -- and the C checks the code still says so.

## What else the game needed

- **DOS's memory** (rc.h rc_dosmem, as src/dos.js answers): the version (AH=30h), AH=48h's first fit
  over the gaps above the program's own block, AH=49h, AH=4Ah (the program's own block moving the
  floor), every block behind its MCB, the chain rewritten after each change as syncMCB writes it;
  IOCTL's device information (AX=4400h).
- **The adapter's detection**: INT 10h AH=1Ah (VGA colour) and AH=12h BL=10h; the game then sets mode
  0Eh for a moment before mode 4, so the modes a game sets are profiled and their tables built; a
  planar mode's memory is the card's planes, which the C does not model (cleared there, nothing in
  MEM; a program that draws in one is caught by the frames).
- **The AdLib's detection**: the OPL's status port and its two timers (rc.h, as src/opl.js computes
  them headless: the instructions run at the PIT's rate), at 388h and the Sound Blaster's ports. The
  synthesis is not modelled.

## Speed

ms a frame over the same guest instruction counts (game.mjs --bench, one at a time, warmup 50 frames
then 200), MIRAGE's dynamic recompiler against PRISM and clang on the same C:

| stretch | instructions a frame | MIRAGE | PRISM | clang |
|---|---:|---:|---:|---:|
| the title (frames 50-250) | 182.6 K | 0.401 | 0.714 (0.56x) | 0.076 (5.3x) |
| the demo's play (frames 1600-1950) | 136.9 K | 0.296 | 0.629 (0.47x) | 0.078 (3.8x) |

Both stretches are mostly the game's wait for the next tick (three instructions: LES, CMP, JL on a
counter its INT 8 handler bumps), which MIRAGE's recompiler runs at 460 M instructions a second; in
the C each turn of that loop is a delivery point too. PRISM is below MIRAGE here as on Digger, clang
4-5x above it on the same C: the cost is in PRISM's JavaScript, the same wall as Digger's.

## Still refused, and why

- **memories**: MIRAGE loads a .COM's PSP at 0814h, and memories points INT 1Ch at DS:(DH * 100h +
  45h), its music routine under DOSBox's load segment (01xxh) -- under MIRAGE 0845h is empty memory,
  and MIRAGE itself derails there ("0814:845 in a run of zero bytes"). The wall is MIRAGE's load
  segment, not the recompiler.
- **juggler, pitman, void3**: text-mode menus that wait for a key the script does not know (juggler:
  "GMIDI @ 3x0h?", and FBSTP; pitman: its title's menu; void3: "SB 2x0? irq? dma?", after which MIRAGE
  itself runs into empty memory at 0047:7D76 and its recompiler throws on an undefined opcode while
  reporting it).
- **starport** (planar mode 0Dh: the VGA's plane logic in the C), **crevenge** (no frame point in
  200 M instructions: a VESA linear frame buffer and SSE), **oktaeder, mesha** (protected mode:
  MIRAGE itself stops in oktaeder, INT 06h re-raised at 0018:0143).
- **Prince of Persia** (local): PRINCE.EXE is EXEPACKed, so it needs a snapshot after its unpacker
  (the games are taken at entry) and frames in mode 13h (the games' are CGA's).
