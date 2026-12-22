# The 16-bit corpus in the static recompilation: text mode, code a program writes, VGA games (2026-12-22)

After far calls ([notes](2026-12-21-farcalls-recomp.md)): a survey of the local real-mode corpus
(intros/ and games/) against tools/recomp, and the cheapest walls taken down, generically.

## Identical to MIRAGE now, and before

| Title | Before | After |
|---|---|---|
| the 34 intros of the suite, animate and omniscent with keys | identical | identical |
| minigame, minikbd, miniexe, minifar (committed) | identical | identical |
| Lode Runner, Digger, Alley Cat, The Blues Brothers (local) | identical | identical |
| HEAVEN (local) | identical, not in the suite | in the suite, 30 frames |
| mars.exe (local; INT 33h with no mouse) | not found (.exe), then refused (INT 33h) | 31 frames |
| Juggler (local; as a game: video 'vga') | refused (mode 3, FBSTP, then its timer) | 14 frames, its text screens (see below) |
| minitext.asm (committed, keyed) | -- | 27 frames, to its ESC |
| minivga.asm (committed game) | -- | 99 frames |

Frames compared at the same guest instruction count, natively (clang) and under PRISM. Lode Runner,
Digger, Alley Cat and The Blues Brothers re-checked for 300 frames each (a fresh Blues profile needs
two runs of game.mjs for its delivery points to settle, as before).

## What it took

- **Text mode** (intros): the frame in a text mode is B800's 32 KB and the DAC, in the oracle, the
  native build and PRISM; the BIOS's text services as src/bios.js gives them (mode set, cursor,
  teletype, 09h/0Ah/08h, scrolls, the string write 13h), DOS's 02h and 09h through the teletype in
  its attribute (kept in the snapshot). INT 16h's blocking read with a key script waits as MIRAGE
  does: the key's count.
- **The ROM's bare IRETs**: a vector at an IRET in MIRAGE's ROM with no service behind it (INT 33h,
  no mouse driver) is the INT and the IRET, the vector checked as it runs (mars).
- **FBLD and FBSTP**, in MIRAGE itself first (a no-op that did not even pop), then in the C.
- **Code a game wrote** (EXEPACK, LZEXE, PKLITE, a loader, a program that moves itself): the profile
  notes the count at which the 32nd instruction whose first byte changed since the entry runs; the
  game is then translated from a snapshot at its first frame point after that, from what it ran from
  there on. Its interrupts must be hooked after the snapshot (checked).
- **VGA games** (GAMES video 'vga'): frames of A000 and the DAC, or a text mode's B800.
- **VBE with no mode** (the oracle's 1 MiB machine): a standard mode through 4F02h, 4F03h, the rest
  failing as MIRAGE fails them; a mode set through 4F02h is profiled like AH=00h's.
- **The x87's precision control** at single (an arithmetic result rounded to 24 bits, src/fpu.js
  sig24) where it was refused, and the "no FLDCW" shortcut decided over the whole program and from
  the snapshot's control word: it was decided per C function, so a game that sets the control word in
  one function and rounds in another (Juggler: chop, in its own function) rounded to nearest there.
- PUSHAD and POPAD.

## Juggler

Its VBE mode (136h) is not offered on the oracle's 1 MiB machine, so it runs in text mode, drawing
into the A000 window to no effect; its frames are its text screens, identical for 14 frames (344 M
instructions), and its memory -- the raytracer's floats included -- matched MIRAGE's at frame 3 once
the precision control and the rounding were right. A larger oracle machine would let it draw.

## Still refused, and why

- **memories**: MIRAGE itself derails (golden notes it: it runs into zero bytes).
- **pitman**: after its menu it hooks INT 1Ch and INT 9 per move, after the first frame point;
  MIRAGE's oracle waits there too.
- **void3**: a Sound Blaster prompt, then DPMI and VESA. **crevenge**: SSE (0F 38) and a VESA LFB.
  **oktaeder**: MIRAGE stops on an INT 06h. **mesha**: protected mode.
- **starport** and the EGA games (mode 0Dh: Keen 1/3, Cosmo, Duke 1, Dark Ages, Monster Bash,
  Monkey Island, Baby Jo, Ski or Die...): the VGA's planes, latches and write modes are not modelled
  in the C.
- **Code a game writes, then its timer**: Prehistorik, Prince of Persia (EXEPACK) and Moktar hook
  INT 8 before their code is in place, or wait for its ticks with no frame point in between; the
  snapshot after the written code is taken without interrupts (oracle.mjs snapshotMain), so it is not
  reached (POP: no frame point in 200 M instructions) or is refused (Moktar: hooked at 182 K, its
  code in place at 3 M). Next: a snapshot taken with the ticks delivered, the C delivering them
  from there.
- **Other packed games** (LZEXE, PKLITE: Wolf3D, Dune, Golden Axe, Lemmings, Keen...): mostly planar
  video (above) or the same timer wall; not tried one by one.
- **Protected mode** (DOOM, Heretic, Hexen, Quake, Raptor, MAME, Jump'n Bump...): out of scope.
