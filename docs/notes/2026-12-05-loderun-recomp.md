# A DOS game statically recompiled: Lode Runner, x86 to C, by PRISM and clang (2026-12-05)

The step after the 20 intros (ROADMAP: "Static recompilation, x86 to C, compiled by PRISM"): a whole
game translated by `tools/recomp/x86c.mjs`, built natively and with PRISM, and held to MIRAGE frame by
frame at the same guest instruction count. `node tools/recomp/game.mjs loderun` (the game is local,
under games/); `node tools/recomp/game.mjs minigame` is the committed stand-in.

## The choice

Surveyed in games/: LODERUN, DIGGER, ALLEYCAT (the small real-mode games), by a MIRAGE run that counts
interrupts, far transfers and the interrupt vectors a program writes.

| | Lode Runner | Digger | Alley Cat |
|---|---|---|---|
| Image | one .COM, one code segment | .EXE | .EXE |
| Its own interrupt handlers | none | INT 8 and INT 9 | INT 9 |
| Keyboard | INT 16h AH=01h polled | its INT 9 | its INT 9 |
| Pace | the beam (3DAh) | the timer | INT 1Ah polled |
| Other | INT 10h AH=00/02/09/0Bh, DOS open/seek/read, `jmp [bx]` tables | INT 13h | |
| Attract mode with no timer | yes: the demo plays its levels | | |

Lode Runner needs no interrupt of its own, no far call, no relocation, and its demo is gameplay that
runs under the oracle (no timer, no key). The others need INT 9 first (row's "next").

## What was built

- **The profile** (`oracle.mjs oracleProfile`): MIRAGE runs the game as the oracle does (MAXOPS=1, no
  timer, no key) for 150 M instructions and records each instruction it ran, the targets of each
  `jmp`/`call` through memory, interrupts by AH, the files opened, the beam. The translation is of
  what ran: a branch to code never seen ends the C (exit 6) instead of decoding what may be data; a
  jump table branches to the targets seen. 5309 of the image's instructions ran.
- **The function model** (`translateProgram`): every CALL target that is not a leaf is a C function;
  the state goes through `rc_S` (registers and flags spilled at the call, filled after). Each
  function's summary (registers and flags read, written on every path, DF in and out) is iterated
  from the optimistic end to a fixed point: 5 rounds for Lode Runner's 61 functions. Leaves (no call,
  forward only, at most 24 instructions) are inlined with the intros' context machinery: the beam
  poll's three-instruction function called at every scanline cost a full spill and fill before
  (PRISM 52.7 → 70.3 M instructions a second on an idle stretch).
- **Stops**: an exit that should not happen (an unseen branch, an unseen table target, code outside
  the image) is emitted where it is reached and is ignored by the structuring (not a loop exit, a
  post-dominator of everything). Without it nearly every function duplicated blocks past the bound
  and fell back to gotos; now 1 of 62 units does (25b5, the game's largest).
- **The platform** (`rc.h`, `RC_GAME`): INT 10h AH=00h for the modes the game sets (their BDA, DAC
  and attribute registers taken from MIRAGE), AH=02h, 09h/0Ah (CGA glyphs from MIRAGE's 8x8 font),
  0Bh; INT 21h 3Ch-42h on the files the profile opened, their bytes in the C, CF and error codes as
  `src/dos.js` gives them. The frame is B800's 16 KB, the attribute registers and the mode byte.
- **The snapshot**: the C starts from MIRAGE's whole low megabyte at the entry, B800 included.

## Results

- 7700 frames (148.7 M instructions: the title, demo levels 1 and 2), identical to MIRAGE natively and
  under PRISM. 3 MB of C, 3 MB of JavaScript.
- A palette bit flipped in rc.h's AH=0Bh shows at frame 2: the comparison sees the screen.
- Speed, `game.mjs loderun --bench --warmup=1000 --frames=2000`, three runs, load average near 10
  (other agents on the machine), 13.1 K instructions a frame: MIRAGE 0.24-0.27 ms a frame, PRISM
  0.29-0.40 (0.6-0.95x MIRAGE), native 0.031 (7.8-8.9x). The game is the beam poll and short
  functions: MIRAGE's chained blocks do that well, and PRISM pays a spill and fill at each call.
- The 20 intros still identical (`suite.mjs`), and minigame.asm 300 frames native and PRISM.

## Left

- Calls cost a full `rc_S` spill and fill; a per-callee set (what it reads, what it writes) is next.
- INT 9 (Digger, Alley Cat), far calls and .EXE relocation, the x87 inside functions.
- No fallback to the dynamic recompiler: a path the profile missed ends the program.
- Scripted input: only the attract mode is compared.

## PRISM requests

- Inline small static functions into their callers (the intros' wall, again here: the unit for each
  guest function).
- Large functions (25b5's goto unit, rc_main) are where V8 stops optimising: a way for PRISM to split
  a function, or to say which ones V8 will refuse.
