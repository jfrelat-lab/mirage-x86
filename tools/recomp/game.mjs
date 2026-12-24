// game.mjs — a whole DOS GAME statically recompiled to C (x86c.mjs), built natively (clang) and with
// PRISM, and held to MIRAGE frame by frame at the same guest instruction count -- the step after the
// intros (ROADMAP: "Static recompilation, x86 to C, compiled by PRISM").
//
//   node tools/recomp/game.mjs loderun [--frames=600] [--every=1] [--native-only] [--prism-only] [--keys=<name>|none]
//   node tools/recomp/game.mjs loderun --bench [--frames=200] [--warmup=50]
//   node tools/recomp/game.mjs loderun --play       the native executable in a window, at the game's own pace
//   node tools/recomp/game.mjs loderun --free=<seed> translated from its own profile, then given random keys
//   node tools/recomp/game.mjs loderun --with=<keys.json>   ... then given a file's keys (search.mjs's plays)
//                                                   (the same in MIRAGE): code its profile never ran, held to MIRAGE
//
// What a game needs beyond an intro, and where it is:
//   * THE PROFILE (oracle.mjs oracleProfile): MIRAGE runs the game as the oracle does -- one instruction a
//     block, only the oracle's ticks and keys -- and records every instruction it ran, the targets of every jump and call
//     through a register or memory, the interrupts, the files opened, the beam. The translation is of the
//     code MIRAGE ran: a branch to code it never ran stops the C (exit 6) rather than translating bytes
//     that may be data, and a jump table is a branch to the targets it was seen to take. The profile runs
//     past the frames compared, so every path the comparison takes is in it.
//   * THE FUNCTION MODEL (x86c.mjs translateProgram): every CALL's target a C function, the machine state
//     handed over in rc_S, the functions' flag and DF summaries found to a fixed point.
//   * THE SNAPSHOT at the program's entry (oracle.mjs oracleSnapshot at 0): the C starts from MIRAGE's
//     whole low megabyte (its DOS, the environment, the PSP, the image), not a reconstruction.
//   * THE PLATFORM (rc.h RC_GAME): the BIOS video services in the modes the game sets and DOS's files,
//     written from src/bios.js and src/dos.js; the modes' tables, the 8x8 font and the files' bytes
//     taken from MIRAGE and emitted into the C (tools/recomp/out, git-ignored: they are the game's).
//   * THE FRAME: the video memory of the mode (CGA: B800's 16 KB and the attribute registers), sampled
//     at each frame point (INT 16h's key check, or an address of the game's: GAMES frameAt), MIRAGE run
//     to the same count and hashed the same way. After the last frame the C stops there (rc.h: an ESC
//     answer at a frame point ends a game's run).
//   * THE INPUT: none (the game's attract mode plays: Lode Runner's demo levels), or a key script
//     (--keys, keys/<name>.json; a game's own by default): the same keys at the same instruction counts
//     in the C and in MIRAGE, through INT 16h's queue and, for a game with its own INT 9, its handler.
//   * THE INTERRUPTS: a game that points INT 8 or INT 9 into its own code has those handlers translated
//     (x86c.mjs handlerSource) and its ticks and keys delivered from the count it does so on, at the
//     C's delivery points (its loop heads) -- the profile taken with the same deliveries, again until
//     the points settle (prepareGame).
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'fs';
import { execFileSync, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { join, basename } from 'path';
import { HERE, ROOT, OUT, loadKeys, expandKeys } from './common.mjs';
import { translateCom } from './x86c.mjs';
import { oracleProfile, oracleSnapshot, oracleHashes, frameHash, mirageMachine, iretVectors, textMode, textFrame, planarFrame, noVbeModes, vgaModes } from './oracle.mjs';
import { writePNG, dac6to8 } from '../frame.mjs';

/** The games: their directory under games/ (local, never committed), program, video, profile length. */
export const GAMES = {
  // Lode Runner (Broderbund, 1983): one .COM, one code segment, CGA mode 4, no interrupt handler of its
  // own (the keyboard through INT 16h, the pace from the beam at 3DAh), and a demo that plays its levels.
  loderun: { dir: 'LODERUN', prog: 'LODERUN.COM', video: 'cga', limit: 150e6 },
  // minigame.asm, committed: the same needs in a few hundred bytes, assembled into out/minigame with
  // its data file -- the regression that runs where games/ is not.
  minigame: { src: 'minigame.asm', dir: 'MINIGAME', prog: 'MINIGAME.COM', video: 'cga', limit: 8e6,
    data: { 'MINI.DAT': Uint8Array.from({ length: 64 }, (_, i) => (i * 73 + 41) & 0xff) } },
  // Digger (Windmill Software, 1983): one .COM, CGA mode 4, its own INT 8 (the speaker's music) and INT 9
  // (a table of the keys held), a reset and reads of A: through INT 13h (no drive: they fail as under
  // MIRAGE), the pace from a delay loop. Its frame point: the digger's turn (4939h), once a game cycle.
  digger: { dir: 'DIGGER', prog: 'digger.com', video: 'cga', limit: 40e6, frameAt: 0x4939, keys: 'digger' },
  // minikbd.asm, committed: a game's own INT 8 and INT 9 (DIGGER's needs), played from keys/minikbd.json.
  minikbd: { src: 'minikbd.asm', dir: 'MINIKBD', prog: 'MINIKBD.COM', video: 'cga', limit: 5e6, frameAt: 0x103, keys: 'minikbd' },
  // miniclos.asm, committed: code the profile (no key pressed) never runs, behind its keys -- the static
  // closure's (x86c.mjs opts.closure), played by tools/recomp/play.mjs.
  miniclos: { src: 'miniclos.asm', dir: 'MINICLOS', prog: 'MINICLOS.COM', video: 'cga', limit: 2e6 },
  // minisrch.asm, committed: a maze the search (search.mjs, goals/minisrch.mjs) solves; no key profiled.
  minisrch: { src: 'minisrch.asm', dir: 'MINISRCH', prog: 'MINISRCH.COM', video: 'cga', limit: 2e6 },
  // Alley Cat (IBM/SynSoft, 1984): an .EXE (relocated by DOS's loader, its data in a segment of its
  // own), CGA mode 4, its own INT 9, and its pace from the BIOS's clock (INT 1Ah polled): the BIOS's
  // ticks delivered to it. Its frame point: the head of its game loop (155h), once a game cycle.
  alleycat: { dir: 'ALLEYCAT', prog: 'CAT.EXE', video: 'cga', limit: 60e6, frameAt: 0x155, keys: 'alleycat' },
  // miniexe.asm, committed: ALLEYCAT's needs (an .EXE, the BIOS's clock polled, its BIOS services) and
  // the 386's and x87's forms the intros since asked for.
  miniexe: { src: 'miniexe.asm', dir: 'MINIEXE', prog: 'MINIEXE.EXE', video: 'cga', limit: 6e6, frameAt: 0x3 },
  // The Blues Brothers (Titus, 1991): an .EXE of fourteen code segments (far calls), CGA mode 4, its
  // INT 8 and INT 9 in segments other than its entry's.
  // Its frame points: its waits for the timer's ticks, the title's (1211:053B), the game's (after its own, 09AF:0295)
  // -- code keys (x86c.mjs codeKey).
  blues: { dir: 'BLUES', prog: 'CGA.EXE', video: 'cga', limit: 400e6, frameAt: [0x1211053b, 0x09af0295] },
  juggler: { dir: '../intros', prog: 'juggler.com', video: 'vga', limit: 300e6, keys: 'juggler' },
  // minifar.asm, committed: several code segments, far calls and an INT 8 handler outside the entry's
  // segment -- what Blues Brothers and Prince of Persia need.
  minifar: { src: 'minifar.asm', dir: 'MINIFAR', prog: 'MINIFAR.EXE', video: 'cga', limit: 4e6, frameAt: 0x3 },
  // minivga.asm, committed: code it wrote, VBE with no mode, the x87's control word, PUSHAD, mode 13h
  // frames -- what Juggler needs.
  minivga: { src: 'minivga.asm', dir: 'MINIVGA', prog: 'MINIVGA.COM', video: 'vga', limit: 4e6 },
  // miniega.asm, committed: the planar VGA (rc.h RC_PLANAR) -- write modes 0-3, the latches, read modes
  // 0 and 1, the registers by byte and by word, the attribute controller, the CRTC, then Mode X.
  miniega: { src: 'miniega.asm', dir: 'MINIEGA', prog: 'MINIEGA.COM', video: 'vga', limit: 4e6 },
  // Commander Keen 3 (id, 1991): LZEXE-packed, its INT 8 and INT 9 hooked before its code is in place,
  // EGA mode 0Dh.
  keen3: { dir: 'KEEN3', prog: 'KEEN3.EXE', video: 'vga', limit: 100e6 },
  // minisnap.asm, committed: a snapshot hard to place -- the BIOS's clock waited on before INT 1Ch is
  // hooked, a far procedure's port reads and nothing else, a routine read from a file after them.
  minisnap: { src: 'minisnap.asm', dir: 'MINISNAP', prog: 'MINISNAP.COM', video: 'vga', limit: 8e6, frameAt: 40,
    data: { 'DRV.BIN': Uint8Array.from([0xb8, 0x34, 0x12, 0x26, 0x01, 0x45, 0x14, 0xcb]) } },
  // minihook.asm, committed: its timer hooked after the snapshot, from the segment it moved its code to.
  minihook: { src: 'minihook.asm', dir: 'MINIHOOK', prog: 'MINIHOOK.COM', video: 'vga', limit: 6e6 },
  // minilate.asm, committed: its timer hooked late, waited on and let go before the end (Digger's tune).
  minilate: { src: 'minilate.asm', dir: 'MINILATE', prog: 'MINILATE.COM', video: 'vga', limit: 6e6, frameAt: 0x113 },
  // EGA games (mode 0Dh), local, not yet all translated (prepareGame refuses with the reason).
  keen1: { dir: 'KEEN1', prog: 'KEEN1.EXE', video: 'vga', limit: 300e6 },
  duke1: { dir: 'DUKE1', prog: 'DN1.EXE', video: 'vga', limit: 100e6 },
  cosmo: { dir: 'COSMO', prog: 'COSMO3.EXE', video: 'vga', limit: 100e6 },
  skiordie: { dir: 'SKIORDIE', prog: 'SKI.EXE', video: 'vga', limit: 100e6 },
  darkage: { dir: 'DARKAGE', prog: 'DA1.EXE', video: 'vga', limit: 100e6 },
  davehm: { dir: 'DAVEHM', prog: 'DAVE.EXE', video: 'vga', limit: 100e6 },
  babyjo: { dir: 'BABYJO', prog: 'BABY.EXE', video: 'vga', limit: 100e6 },
  monsterb: { dir: 'MONSTERB', prog: 'BASH1.EXE', video: 'vga', limit: 100e6 },
  monkey: { dir: 'MONKEY', prog: 'monkey.exe', video: 'vga', limit: 100e6 },
  // minitick.asm, committed: the timer its own before its code is in place, chained to the BIOS's,
  // a near call returning far, INT 21h AX=4300h -- what Keen 3 needs.
  minitick: { src: 'minitick.asm', dir: 'MINITICK', prog: 'MINITICK.COM', video: 'vga', limit: 8e6 },
};

const IDLE_KEY = 0x9c;
const CLANG = process.env.CC ?? '/usr/bin/clang';
const SDL2_CONFIG = process.env.SDL2_CONFIG ?? '/opt/homebrew/bin/sdl2-config';

/** A game's own key script (GAMES[name].keys), as prepareGame takes it. */
export const gameKeys = (name) => (GAMES[name]?.keys ? { keysName: GAMES[name].keys, keys: loadKeys(join(HERE, 'keys', `${GAMES[name].keys}.json`)) } : {});

/** Everything the translation takes from MIRAGE: the profile, the snapshot, the platform's tables. */
export async function prepareGame(name, { limit, keys = null, keysName = '' } = {}) {
  const g = GAMES[name];
  if (!g) throw new Error(`no game ${name} (${Object.keys(GAMES).join(', ')})`);
  const dir = g.src ? join(OUT, name) : join(ROOT, 'games', g.dir), path = join(dir, g.prog);
  if (g.src) {
    mkdirSync(dir, { recursive: true });
    execFileSync(process.env.NASM ?? 'nasm', ['-f', 'bin', '-o', path, join(HERE, g.src)]);
    for (const [f, bytes] of Object.entries(g.data ?? {})) writeFileSync(join(dir, f), bytes);
  }
  if (!existsSync(path)) throw new Error(`${path}: the game is not here (games/ is local)`);
  const game = { dir: g.dir, video: g.video };
  limit ??= g.limit;
  keys = keys?.length ? keys : null;
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(join(OUT, '.gitignore'))) writeFileSync(join(OUT, '.gitignore'), '*\n');
  // THE PROFILE, and the interrupts: a game that points INT 8 or INT 9 into its own code (oracleProfile's
  // `hooked`, vec8, vec9) has its handlers translated and its ticks and keys delivered from that count on
  // (x86c.mjs irq, oracle.mjs delivery) -- at the C's delivery points, which the translation finds from
  // the profile, and the profile depends on them: profiled again with the points until they settle.
  const pf = join(OUT, `${name}${keysName ? `+${basename(keysName, '.json')}` : ''}.profile.json`), tag = JSON.stringify({ limit, keys, v: 'irq4' });
  const cached = existsSync(pf) && !g.src ? JSON.parse(readFileSync(pf, 'utf8')) : null;
  let profile, irq;
  const save = () => { if (!g.src) writeFileSync(pf, JSON.stringify({ tag, profile, irq })); };
  // A game that hooks INT 1Ch with the BIOS's INT 8 has its hook called from the BIOS's (x86c.mjs
  // via1c); one that only reads the BIOS's clock (INT 1Ah AH=00h) gets the BIOS's ticks.
  const irqOf = (profile) => {
    const via1c = profile.vec8 === null && profile.vec1c != null;
    const biosTick = profile.vec8 === null && !via1c && !!profile.ints['1a/0'];
    if (profile.vec8 === null && profile.vec9 === null && !biosTick && !via1c) return null;
    const own = [8, 9, 0x1c].filter((v) => profile[`vec${v.toString(16)}`] != null).map((v) => profile.hooked[v]);
    return { cs: profile.cs, points: null, from: own.length ? Math.max(...own) : 0, tick: via1c ? profile.vec1c : profile.vec8, key: profile.vec9, biosTick, ...(via1c ? { via1c } : {}) };
  };
  // Profiled with them, again while what it hooks changes: a game that hooks its timer only once the
  // BIOS's ticks have come (its start-up waits on the clock).
  const profileWith = (irq) => {
    for (let round = 0; ; round++) {
      profile = oracleProfile(path, { limit, game, keys, irq: oracleIrq(irq) }); save();
      const again = irqOf(profile);
      if (!again || round >= 3 || ['tick', 'key', 'biosTick', 'via1c'].every((k) => again[k] === irq[k])) return irq;
      if (process.env.RC_DEBUG) console.error(`interrupts: ${JSON.stringify(irq)} -> ${JSON.stringify(again)}`);
      irq = irq.pre ? { ...again, from: irq.from, pre: true } : again;
    }
  };
  if (cached?.tag === tag) ({ profile, irq } = cached);
  else {
    profile = oracleProfile(path, { limit, game, keys });
    irq = irqOf(profile);
    if (irq) irq = profileWith(irq);
  }
  // THE SNAPSHOT: at the entry; or, for a game that runs code it wrote (an unpacker's, a loader's:
  // oracle.mjs profileMain `wrote`), at its first frame point after that, settled where the fewest
  // return addresses are on its stack -- its code is then in memory as it runs, and none of it before
  // the snapshot is translated.
  // A game whose ticks or keys are due before that (it hooked INT 8 before its code was in place, or a
  // loop of its waits for its ticks, so that no frame point comes without them) has them delivered
  // before the snapshot at every instruction with IF set, wherever its code is (oracle.mjs delivery
  // `pre`) -- profiled again so -- and at the C's points from the snapshot on.
  // Taken again, later, while code the profile ran from there on was not yet in place in it -- its first
  // bytes then not what they were when it first ran: a driver or an overlay read from a file after the
  // first frame point (Ski or Die's sound driver).
  let snap;
  if (profile.wrote !== null && profile.wrote !== undefined) {
    const at = { game, after: profile.wrote, settle: 3e7 };
    const take = () => {
      let s = null;
      if (!irq?.pre) {
        try { s = oracleSnapshot(path, at); } catch (e) { if (!irq || !/no frame point/.test(e.message)) throw e; }
      }
      if (irq && (!s || irq.pre || irq.from < s.count)) {
        if (!irq.pre) irq = profileWith({ ...irq, from: 1e300, pre: true });
        s = oracleSnapshot(path, { ...at, irq: oracleIrq({ ...irq, from: 1e300 }), keys });
      }
      return s;
    };
    snap = take();
    for (let round = 0; round < 4; round++) {
      const late = (profile.firstRun ?? []).filter(([a, n, b0, b1]) => n > snap.count && (snap.mem[a] !== b0 || snap.mem[a + 1] !== b1));
      if (!late.length) break;
      at.after = Math.max(...late.map(([, n]) => n));
      if (process.env.RC_DEBUG) console.error(`code not in place at ${snap.count} (${late.length} instructions): again after ${at.after}`);
      snap = take();
    }
    if (irq?.pre) irq = { ...irq, from: snap.count };
    if (irq) irq = { ...irq, cs: snap.seg[1] };   // (its points are keyed as the C's, from the snapshot's segment: translateGame)
    if (process.env.RC_DEBUG) console.error(`snapshot: ${snap.count} at ${snap.seg[1].toString(16)}:${snap.eip.toString(16)} (wrote ${profile.wrote})`);
  } else snap = oracleSnapshot(path, { at: 0, game });
  // The platform: MIRAGE's own numbers. The modes as its INT 10h AH=00h sets them, each on a fresh machine.
  const m = await mirageMachine(path, { game });
  const modes = [];
  for (const mode of new Set([3, 4, ...(profile.modes ?? [])])) {   // (and every mode the game sets)
    const p = await mirageMachine(path, { game });
    p.cpu.ax = mode; p.mc.intHandlers[0x10](p.cpu, p.mc);
    const u8 = p.mc.mem.u8;
    modes.push({ mode, cols: u8[0x44a] | (u8[0x44b] << 8), rows: u8[0x484] + 1, ch: u8[0x485] | (u8[0x486] << 8), pal: Array.from(p.mc.vga.palette), dac: Array.from(p.mc.bios.dac.subarray(0, 768)) });
  }
  const noVbe = await noVbeModes(path);
  // The ROM fonts INT 10h AX=1130h hands out, where MIRAGE's BIOS stages them (as common.mjs prepare).
  const fonts = {}, f = await mirageMachine(path, { game });
  for (const [bh, pts] of [[3, 8], [2, 14], [6, 16]]) {
    f.cpu.ax = 0x1130; f.cpu.bx = bh << 8; f.mc.intHandlers[0x10](f.cpu, f.mc);
    const off = f.cpu.bp & 0xffff, lin = f.cpu.seg[0] * 16 + off;
    fonts[pts] = { off, bytes: Array.from(f.mc.mem.u8.subarray(lin, lin + 256 * pts)) };
  }
  // The planar VGA (rc.h RC_PLANAR) when A000 was ever its planes under MIRAGE: the card's registers
  // after each mode the game sets.
  const vmodes = profile.planar ? await vgaModes(path, [...new Set([3, 4, 0x13, ...(profile.modes ?? [])])], game) : null;
  // The files it opened, as they are on disk (a name not there fails to open, as under MIRAGE).
  const names = new Map(readdirSync(dir).map((f) => [f.toUpperCase(), f]));
  const platformOf = (profile) => ({
    game: { ...game, modes, font8x8: Array.from(m.mc.font8x8), files: [...new Set(profile.files.map((f) => f.toUpperCase().replace(/^[A-Z]:/, '').replace(/^\\+/, '')))]
      .filter((f) => names.has(f)).map((f) => ({ name: f, bytes: new Uint8Array(readFileSync(join(dir, names.get(f)))) })) },
    platform: { bcdAX: !!m.cpu.profile?.bcdAdjustsAX, pitBase: m.mc.pitBase, iret: iretVectors(m.mc), noVbe, ...(vmodes ? { planar: true, vmodes } : {}),
      // DOS's memory at the program's entry (rc.h rc_dosmem): its PSP, its block, the allocator's strategy.
      dos: m.dos.execStack.length ? null : { psp: m.dos.psp, base: m.dos.blockBase || m.dos.psp, floor: m.dos.memFloor, strategy: m.dos.allocStrategy & 3 }, beam: profile.beams[0], dac13: new Array(768).fill(0), fonts },
  });
  const prep0 = { name, path, keys, frameAt: g.frameAt ?? null, snap };
  if (irq) for (let round = 0; ; round++) {
    if (round > 4) throw new Error(`${name}: the delivery points do not settle`);
    const { tr } = translateGame({ ...prep0, profile, irq, ...platformOf(profile) }, { write: false });
    if (JSON.stringify(tr.irqPoints) === JSON.stringify(irq.points)) break;
    if (process.env.RC_DEBUG) console.error(`round ${round}: ${tr.irqPoints.length} points, ${irq.points?.length ?? 0} before; new ${tr.irqPoints.filter((x) => !irq.points?.includes(x)).map((x) => x.toString(16)).join(' ')}; gone ${(irq.points ?? []).filter((x) => !tr.irqPoints.includes(x)).map((x) => x.toString(16)).join(' ')}`);
    irq = { ...irq, points: tr.irqPoints };
    profile = oracleProfile(path, { limit, game, keys, irq: oracleIrq(irq) }); save();
  }
  if (!cached || cached.tag !== tag) save();
  if (profile.outside) throw new Error(`${name}: MIRAGE ran ${profile.outside} instructions outside its code segment: not modelled`);
  if (profile.beams.length !== 1) throw new Error(`${name}: the beam changed during the profile (${profile.beams.length} settings): not modelled`);
  // THE MEMORY AT THE PROFILE'S END (the static closure, x86c.mjs): the bytes the program wrote by then --
  // a table it fills after the snapshot (read there when the snapshot's does not hold the targets MIRAGE
  // saw), and code bytes that changed (a path into them stops: written code).
  const ef = `${pf}.end`, etag = JSON.stringify({ tag, irq: oracleIrq(irq), snap: snap.count });
  let endMem = null;
  if (!g.src && existsSync(ef) && existsSync(`${ef}.tag`) && readFileSync(`${ef}.tag`, 'utf8') === etag) endMem = new Uint8Array(readFileSync(ef));
  else {
    // (a program that ends within the profile: its memory where it ended)
    const at = profile.done && profile.cycles < limit ? profile.cycles : limit;
    endMem = oracleSnapshot(path, { at, limit: at + 1e7, game, irq: oracleIrq(irq), keys }).mem;
    if (!g.src) { writeFileSync(ef, endMem); writeFileSync(`${ef}.tag`, etag); }
  }
  return { ...prep0, ...platformOf(profile), profile, irq, endMem };
}

/** The interrupts as the oracle delivers them (oracle.mjs delivery): which ones, from when, where. */
export const oracleIrq = (irq) => irq && { cs: irq.cs, points: irq.points, from: irq.from, tick: irq.tick !== null || !!irq.biosTick, key: irq.key !== null, ...(irq.pre ? { pre: true } : {}) };

/** Translate (the function model, from the profile and the snapshot) and write out/<name>.c. */
export function translateGame(prep, { structured = true, write = true } = {}) {
  const { snap, profile, irq } = prep;
  const t0 = performance.now();
  const state = { reg: snap.reg, regHi: snap.regHi, seg: snap.seg, eip: snap.eip, flags: snap.flags, ftop: snap.fpu.ftop };
  // The profile's code keys are its entry segment's (oracle.mjs profileMain), the C's the snapshot's
  // (an unpacker's entry is not the code it unpacked): the same addresses, keyed from there.
  const rekey = (k) => { const sg = k >= 0x10000 ? Math.floor(k / 0x10000) : profile.cs, off = k & 0xffff; return sg === snap.seg[1] ? off : sg * 0x10000 + off; };
  const tr = translateCom(new Uint8Array(0), state, {
    name: prep.name, count: true, structured, sync: null, allCalls: true, snapshot: snap, closure: !process.env.RC_NOCLOSURE, tables: !process.env.RC_NOTABLES, endMem: prep.endMem ?? null, tableLog: prep.tableLog ?? null, platform: prep.platform, game: prep.game,
    profile: { ips: new Set((profile.ipsAfter ?? profile.ips).map(rekey)), ind: new Map(Object.entries(profile.ind).map(([k, v]) => [rekey(+k), v.map(rekey)])) },
    keys: prep.keys ?? [], frameAt: prep.frameAt ?? null,
    ...(irq ? { irq: { tick: irq.tick === null ? null : rekey(irq.tick), key: irq.key === null ? null : rekey(irq.key), biosTick: !!irq.biosTick, via1c: !!irq.via1c }, kbd: irq.key !== null, irqFrom: irq.from } : {}),
  });
  // (a build without the closure or the tables, play.mjs's, to show where it stops: not held to MIRAGE)
  if (irq && write && !process.env.RC_NOCLOSURE && !process.env.RC_NOTABLES && JSON.stringify(tr.irqPoints) !== JSON.stringify(irq.points)) throw new Error(`${prep.name}: the delivery points moved since the profile`);
  const file = `${prep.name}.c`;
  if (!write) return { tr, file, ms: performance.now() - t0 };
  writeFileSync(join(OUT, file), tr.c);
  writeFileSync(join(OUT, 'rc.h'), readFileSync(join(HERE, 'rc.h')));
  writeFileSync(join(OUT, 'rc_sound.h'), readFileSync(join(HERE, 'rc_sound.h')));
  return { tr, file, ms: performance.now() - t0 };
}

export function buildGameNative(prep, { defines = [], suffix = '', structured = true } = {}) {
  const { tr, file, ms } = translateGame(prep, { structured });
  const sdl = execFileSync(SDL2_CONFIG, ['--cflags', '--libs'], { encoding: 'utf8' }).trim().split(/\s+/);
  const exe = join(OUT, `rc_${prep.name}${suffix}`);
  const t0 = performance.now();
  execFileSync(CLANG, ['-O2', '-ffp-contract=off', '-fwrapv', '-fno-strict-aliasing', '-Wall', '-Wno-unused-label', '-Wno-unused-variable', '-Wno-unused-const-variable', '-Wno-unused-function',
    '-Wno-unused-but-set-variable', '-Wno-parentheses-equality', ...defines.map((d) => `-D${d}`), `-DRC_FONT="${join(HERE, '..', '..', 'assets', 'vga-rom-8x16.bin')}"`, '-o', exe, join(OUT, file), join(HERE, 'native', 'rc_sdl.c'), ...sdl], { stdio: ['ignore', 'inherit', 'inherit'] });
  return { exe, tr, ms: { translate: ms, clang: performance.now() - t0 } };
}

export async function buildGamePrism(prep, { structured = true } = {}) {
  const { buildTarget } = await import('../../vendor/prism/src/target.js');
  const { tr, file, ms } = translateGame(prep, { structured });
  const t1 = performance.now();
  const { program } = buildTarget({ name: `recomp/${prep.name}`, dir: OUT, units: { list: [file] }, defines: { RC_PRISM: '1' },
    env: ['stdio', 'go32', 'ports', 'vgadac'], compile: { memory: 16 } }, { root: OUT });
  if (program.failures?.length) throw new Error(`PRISM refused: ${program.failures.map((f) => `${f.fn}: ${f.message}`).join('; ')}`);
  if (program.undefined?.length) throw new Error(`PRISM: undefined ${program.undefined.map((u) => u.name).join(', ')}`);
  writeFileSync(join(OUT, file.replace(/\.c$/, '.js')), program.src);
  return { program, tr, ms: { translate: ms, prism: performance.now() - t1 } };
}

/** A frame as the oracle hashes it: the CGA's 16 KB, then the attribute registers and the mode byte; in
 *  the VGA's (video 'vga') A000's 64,000 bytes, or a text mode's B800 (oracle.mjs textFrame), and the DAC. */
const FB = 0x4000, META = 17;
const frameSize = (video) => (video === 'cga' ? [FB, META] : [64000, 768]);

/** A CGA frame (B800's 16 KB, the attribute registers, the mode) as RGB, through the mode's DAC. */
export function cgaRGB(fb, meta, modes) {
  const dac = (modes.find((md) => md.mode === meta[16]) ?? modes.at(-1)).dac, rgb = new Uint8Array(320 * 200 * 3);
  for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x++) {
    const b = fb[(y & 1) * 0x2000 + (y >> 1) * 80 + (x >> 2)], d = meta[(b >> (6 - 2 * (x & 3))) & 3] & 0x3f, o = (y * 320 + x) * 3;
    for (let k = 0; k < 3; k++) rgb[o + k] = dac6to8(dac[d * 3 + k]);
  }
  return rgb;
}

/** The native build: its frames [{ frame, ic, ms, hash }], exit status and output; `shots` frames as PNGs. */
export function runGameNative(exe, { frames, every = 1, dump, shots = null, video = 'cga' }) {
  const [fbn, mn] = frameSize(video);
  rmSync(dump, { recursive: true, force: true }); mkdirSync(dump, { recursive: true });
  const r = spawnSync(exe, [`--frames=${frames}`, `--key=${IDLE_KEY}`, `--every=${every}`, `--dump=${dump}`], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: +(process.env.RC_TIMEOUT || 600000) });
  const rows = r.stdout.trim().split('\n').filter((l) => /^\d+ [\d.]+ [\d.]+$/.test(l)).map((l) => {
    const [f, ic, ms] = l.split(' ').map(Number);
    const raw = readFileSync(join(dump, `f${String(f).padStart(4, '0')}.bin`));
    if (shots?.frames.has(f) && video === 'cga') writePNG(join(shots.dir, `${shots.name}-${f}.png`), cgaRGB(raw.subarray(0, FB), raw.subarray(FB, FB + META), shots.modes), 320, 200, 1);
    // (a planar frame is longer: hashed whole, as the oracle's -- its hash is of the bytes in order)
    return { frame: f, ic, ms, hash: raw.length > fbn + mn ? frameHash(raw, new Uint8Array(0)) : frameHash(raw.subarray(0, fbn), raw.subarray(fbn, fbn + mn)) };
  });
  rmSync(dump, { recursive: true, force: true });
  return { rows, status: r.status, stdout: r.stdout, stderr: (r.stderr ?? '').trim() };
}

/** The PRISM build: a frame at each frame point (its port 60h read), as runGameNative's. */
export function runGamePrism(program, { frames, every = 1, onFrame }) {
  const M = program.M;
  const sym = (n) => M.mod.symbols.get(n)?.addr;
  const ic = sym('rc_ic'), atc = sym('rc_atc');
  let n = 0, last = performance.now();
  M.machine.onPortRead(0x60, () => {
    n++;
    if (n % every && n < frames) return IDLE_KEY;
    const t = performance.now();
    if (GAMES[program.gameName]?.video === 'vga') {
      const vp = sym('rc_vptr'), ptr = (k) => M.mod.dv.getUint32(vp + 4 * k, true);
      const fb = vp && ptr(0) && M.mod.dv.getInt32(ptr(3), true)
        ? planarFrame(M.u8.subarray(ptr(0), ptr(0) + 0x40000), M.u8.subarray(ptr(1), ptr(1) + 0x19), M.u8.subarray(atc, atc + 16), M.u8.subarray(ptr(2), ptr(2) + 5), M.u8[0x449])
        : textMode(M.u8[0x449]) ? textFrame(M.u8) : M.u8.subarray(0xa0000, 0xa0000 + 64000);
      onFrame?.(n, fb, Uint8Array.from(M.dac.palette, (v) => v >> 2), M.mod.dv.getFloat64(ic, true), t - last);
    } else {
      const meta = Buffer.alloc(META); meta.set(M.u8.subarray(atc, atc + 16)); meta[16] = M.u8[0x449];
      onFrame?.(n, M.u8.subarray(0xb8000, 0xb8000 + FB), meta, M.mod.dv.getFloat64(ic, true), t - last);
    }
    last = performance.now();
    return n >= frames ? 1 : IDLE_KEY;
  });
  const r = program.run([`C:\\${GAMES[program.gameName]?.prog ?? 'GAME.COM'}`]);
  return { frames: n, ...r };
}

/** MIRAGE's dynamic recompiler (its normal configuration, timer off as the oracle's): ms for each stretch. */
export async function mirageGameTimes(prep, counts) {
  const m = await mirageMachine(prep.path, { game: { dir: prep.game.dir, video: prep.game.video } });
  const t = [];
  let last = performance.now();
  for (const n of counts) {
    while (!m.fault() && !m.dos.programDone && m.cpu.cycles < n) m.mc.runSlice(Math.max(1, Math.floor((n - m.cpu.cycles) / 192)));
    const now = performance.now(); t.push(now - last); last = now;
  }
  return t;
}

/** Frames against the oracle: { same, first }. */
function compare(prep, rows) {
  const want = rows.length ? oracleHashes(prep.path, rows.map((x) => x.ic), { game: { dir: prep.game.dir, video: prep.game.video }, irq: oracleIrq(prep.irq), keys: prep.keys }) : [];
  let same = 0, first = null;
  rows.forEach((row, k) => { if (want[k]?.hash === row.hash) same++; else if (!first) first = { ...row, want: want[k] }; });
  return { same, first };
}

/** A random key script (common.mjs expandKeys): presses of the keys games use, seeded, over `span` instructions. */
export function freeKeys(seed, span) {
  let x = (seed >>> 0) || 1;
  const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const names = ['right', 'left', 'up', 'down', 'space', 'enter', 'y', 'n', '1', '2', 'f1', 'j', 'k', 'l', 'i', 'z', 'x', 'esc'];
  const list = [];
  for (let at = Math.floor(span * 0.02); at < span;) {
    list.push({ at, key: names[Math.floor(rnd() * names.length)], hold: Math.floor(span * (0.001 + rnd() * 0.01)) });
    at += Math.floor(span * (0.005 + rnd() * 0.03));
  }
  return expandKeys(list);
}

const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
  const flag = (k) => args.includes(`--${k}`);
  const name = args.find((a) => !a.startsWith('--')) ?? 'loderun';
  const FRAMES = +opt('frames', 600), EVERY = +opt('every', 1);
  // The keys: --keys=<name> (keys/<name>.json) or a path; the game's own script by default; --keys=none.
  const keysName = ((k) => (k === 'none' ? '' : k))(opt('keys', GAMES[name]?.keys ?? ''));
  const prep = await prepareGame(name, { limit: opt('limit') ? +opt('limit') : undefined, keysName,
    keys: keysName ? loadKeys(existsSync(keysName) ? keysName : join(HERE, 'keys', `${keysName}.json`)) : null });
  // FREE KEYS (--free=<seed>): the translation is of the profile's run, the C and MIRAGE given other keys --
  // random presses (seeded) at random counts, so that the C runs code its profile never ran (the static
  // closure, the tables) and is held to MIRAGE frame by frame all the same.
  if (opt('free')) prep.keys = freeKeys(+opt('free'), +opt('span', prep.profile.limit));
  // --with=<keys.json>: the same, the keys a file's (a play search.mjs found), held to MIRAGE as well.
  if (opt('with')) prep.keys = loadKeys(opt('with'));
  if (flag('play')) {
    const { exe } = buildGameNative(prep);
    console.log(`${name}: ${exe}`);
    process.exit(spawnSync(exe, [], { stdio: 'inherit' }).status ?? 1);
  }
  if (flag('bench')) {
    const WARM = +opt('warmup', 50), N = +opt('frames', 200);
    const { program } = await buildGamePrism(prep);
    program.gameName = name;
    const pt = [], ics = [];
    runGamePrism(program, { frames: WARM + N, onFrame: (i, fb, meta, ic, ms) => { pt.push(ms); ics.push(ic); } });
    const nat = buildGameNative(prep);
    const nr = runGameNative(nat.exe, { frames: WARM + N, dump: join(OUT, `${name}-frames`), video: GAMES[name].video });
    const mt = await mirageGameTimes(prep, ics);
    const span = ics.at(-1) - ics[WARM - 1];
    const sum = (a) => a.slice(WARM).reduce((x, y) => x + y, 0);
    const row = (ms) => ({ msPerFrame: +(ms / N).toFixed(3), mips: +(span / ms / 1000).toFixed(1) });
    console.log(JSON.stringify({ name, frames: N, warmup: WARM, insnPerFrame: Math.round(span / N), mirage: row(sum(mt)), prism: row(sum(pt)), native: row(sum(nr.rows.map((x) => x.ms))),
      speedup: { prism: +(sum(mt) / sum(pt)).toFixed(2), native: +(sum(mt) / sum(nr.rows.map((x) => x.ms))).toFixed(1) } }));
    process.exit(0);
  }
  const report = (label, rows, extra) => {
    const { same, first } = compare(prep, rows);
    console.log(`${label}: ${rows.length} frames (last at instruction ${rows.at(-1)?.ic}): ${same} identical to MIRAGE at the same instruction count`
      + `${first ? `; first difference at frame ${first.frame} (instruction ${first.ic}${first.want?.at !== first.ic ? `, MIRAGE reached ${first.want?.at}` : ''})` : ''}${extra}`);
    return same === rows.length && rows.length === FRAMES;
  };
  let ok = true;
  if (!flag('prism-only')) {
    const b = buildGameNative(prep, { defines: opt('free') || opt('with') ? ['RC_COVERAGE'] : [] });   // (free keys: what of the code MIRAGE's profile never ran they reach)
    const { tr } = b;
    console.log(`${name}: ${tr.nInsns} instructions, ${tr.functions.length} functions, ${tr.nBlocks} blocks, ${tr.mode}; summaries settled in ${tr.rounds} rounds; ${tr.c.length} bytes of C; `
      + `profile ${prep.profile.ips.length} instructions over ${prep.profile.limit}; translate ${b.ms.translate.toFixed(0)} ms, clang ${b.ms.clang.toFixed(0)} ms`);
    const shots = opt('shots') && { dir: OUT, name, modes: prep.game.modes, frames: new Set(opt('shots').split(',').map(Number)) };
    const r = runGameNative(b.exe, { frames: FRAMES, every: EVERY, dump: join(OUT, `${name}-frames`), shots, video: GAMES[name].video });
    ok = report('native', r.rows, `; exit ${r.status}; ${r.stderr}${r.stdout.split('\n').filter((l) => l && !/^\d+ [\d.]+ [\d.]+$/.test(l)).slice(0, 5).map((l) => `\n  ${l}`).join('')}`) && ok;
  }
  if (!flag('native-only')) {
    const { program, ms } = await buildGamePrism(prep);
    program.gameName = name;
    const rows = [];
    const r = runGamePrism(program, { frames: FRAMES, every: EVERY, onFrame: (i, fb, meta, ic) => rows.push({ frame: i, ic, hash: frameHash(fb, meta) }) });
    ok = report('prism', rows, `; exit ${r.code}; PRISM ${ms.prism.toFixed(0)} ms, ${program.src.length} bytes of JavaScript${r.stdout ? `\n  ${r.stdout.trim().split('\n').slice(0, 5).join('\n  ')}` : ''}`) && ok;
  }
  process.exit(ok ? 0 : 1);
}
