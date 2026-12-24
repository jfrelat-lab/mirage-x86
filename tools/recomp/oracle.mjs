// oracle.mjs — MIRAGE as the oracle at INSTRUCTION granularity. A recompiled program reports, at each
// of its frames, the exact number of guest instructions it has retired; this runs MIRAGE to exactly
// that count and hashes the same thing (A000's 64,000 bytes and the DAC), so the two are compared
// at the same point of the same instruction stream, not at "the same poll".
//
//   node tools/recomp/oracle.mjs intros/tube.com 1200000,2400000     (prints JSON, one row a count)
//
// How it stops at an exact count: with MIRAGE_MAXOPS=1 and MIRAGE_NOREALCHAIN=1 every block of the
// dynamic recompiler is one instruction, and runSlice(n) runs n blocks -- n instructions, measured
// (tools/recomp/out probe: 300 M instructions in slices of 1000, not one slice off by one). That also
// makes what MIRAGE answers on port 3DAh exact: its beam is cpu.cycles modulo the frame period, and
// cpu.cycles is bumped per block, so at the usual 192-instruction blocks the beam a read sees depends
// on where the block began (a MIRAGE property: the C reads it per instruction, src/bios.js status1).
// The variables are read when src/recompiler.js is imported, so the exact oracle is its own process:
// `oracleHashes` spawns this file.
//
// The machine is tools/bench.js's (1 MiB, BIOS, DOS, timerAuto off: no INT 8 in the middle).
import { readFileSync, readdirSync, statSync, lstatSync } from 'fs';
import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { resolve, join, relative, basename } from 'path';

const SELF = fileURLToPath(import.meta.url);
/** An intro's frame in a TEXT mode (0-3, 7): B800's 32 KB (every page) in the 64000 bytes of mode 13h's,
 *  the rest zero -- MIRAGE draws text from that memory and the ROM's font (src/vga.js: "text is unchanged"). */
export const textMode = (mode) => mode <= 3 || mode === 7;
export const textFrame = (u8) => { const fb = new Uint8Array(64000); fb.set(u8.subarray(0xb8000, 0xc0000)); return fb; };
/** A frame while A000 is the VGA's planes (src/vga.js: a 16-colour mode, or Mode X): the four planes,
 *  then what the picture is made from besides -- the CRTC (start address, offset, line compare...),
 *  the sixteen palette registers, the attribute controller's 10h-14h (pel panning among them) and the
 *  mode byte; the DAC after it, as always. The C writes the same (rc.h, rc_vptr). */
export const planarFrame = (planes, crtc, pal, atc, mode) => {
  const fb = new Uint8Array(0x40000 + 0x19 + 16 + 5 + 1);
  fb.set(planes.subarray(0, 0x40000)); fb.set(crtc.subarray(0, 0x19), 0x40000); fb.set(pal.subarray(0, 16), 0x40019); fb.set(atc.subarray(0, 5), 0x40029); fb[0x4002e] = mode;
  return fb;
};
/** The planar VGA's whole state (rc.h RC_PLANAR starts from it: x86c.mjs vgaTables). */
export const vgaState = (mc) => {
  const v = mc.vga;
  return { planes: Buffer.from(v.planes).toString('base64'), latch: Array.from(v.latches), crtc: Array.from(v.crtc), gc: Array.from(v.gc), atc: Array.from(v.atc),
    mapMask: v.mapMask, memMode: v.memMode, seqIdx: v.seqIndex, gcIdx: v.gcIndex, atcIdx: v.atcIndex, atcFlip: v.atcFlip, atcPas: v.atcPas || 0,
    crtcIdx: v.crtcIndex, planar: !!v.planar, modeX: !!v.modeX, mode: v.mode, overscan: mc.bios.overscan & 0xff };
};
export const frameHash = (fb, dac) => createHash('sha1').update(fb).update(dac).digest('hex');

/**
 * A GAME (tools/recomp/game.mjs) rather than an intro: { dir, video } -- its directory mounted as the
 * root of C: (as tools/run-game.mjs mounts it), the ROM fonts loaded (its BIOS text is drawn with them),
 * and its frame the video memory of its mode: 'cga' is B800's 16 KB, and in place of the DAC the
 * sixteen attribute registers the CGA colours go through and the mode byte. The child processes get it
 * in RC_GAME.
 */
const gameOf = () => (process.env.RC_GAME ? JSON.parse(process.env.RC_GAME) : null);
const childEnv = (game, extra = {}) => ({ ...process.env, MIRAGE_MAXOPS: '1', MIRAGE_NOREALCHAIN: '1', ...(game ? { RC_GAME: JSON.stringify(game) } : {}), ...extra });

/** Hashes of MIRAGE's frame at each count (ascending), from an exact-mode child process. */
export function oracleHashes(path, counts, { keep = [], irq = null, game = null, keys = null } = {}) {
  const r = spawnSync(process.execPath, [SELF, path, counts.join(','), keep.join(',')], {
    encoding: 'utf8', maxBuffer: 1 << 28, env: childEnv(game, { ...(irq ? { RC_IRQ: JSON.stringify(irq) } : {}), ...(keys && keys.length ? { RC_KEYS: JSON.stringify(keys) } : {}) }) });
  if (r.status !== 0) throw new Error(`oracle: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

/**
 * MIRAGE's PICTURE at each count, as src/video.js draws it on the page (its renderer itself, on a canvas
 * that only holds the pixels): [{ at, w, h, rgba (base64) }]. `vframes[k]` is the renderer's frame
 * count there (its blink and cursor), the C window's at that frame (tools/recomp/window.mjs).
 */
export function oracleRGB(path, counts, vframes, { irq = null, game = null, keys = null } = {}) {
  const r = spawnSync(process.execPath, [SELF, path, counts.join(','), counts.join(',')], {
    encoding: 'utf8', maxBuffer: 1 << 30, env: childEnv(game, { RC_RGB: vframes.join(','), ...(irq ? { RC_IRQ: JSON.stringify(irq) } : {}), ...(keys && keys.length ? { RC_KEYS: JSON.stringify(keys) } : {}) }) });
  if (r.status !== 0) throw new Error(`oracle: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

/** In-process: the machine, its entry state, and a function running it to an exact count. */
export async function mirageMachine(path, { game = gameOf() } = {}) {
  const { Machine } = await import('../../src/machine.js');
  const { installBIOS } = await import('../../src/bios.js');
  const { installDOS } = await import('../../src/dos.js');
  const { VFS } = await import('../../src/vfs.js');
  const mc = new Machine({ memSize: 1 << 20 });
  mc.timerAuto = false;
  installBIOS(mc);
  const vfs = new VFS();
  if (game) {
    const { loadFonts } = await import('../harness.mjs');
    loadFonts(mc);
    const dir = resolve(path, '..');
    (function walk(d) {
      // (a link to a directory is not followed: it may lead back up, to the directory itself)
      for (const n of readdirSync(d)) { const p = join(d, n); if (lstatSync(p).isSymbolicLink() && statSync(p).isDirectory()) continue; if (statSync(p).isDirectory()) walk(p); else vfs.addFile('\\' + relative(dir, p).split('/').join('\\'), new Uint8Array(readFileSync(p))); }
    })(dir);
    vfs.chdir('\\');
  }
  const dos = installDOS(mc, vfs);
  let fault = null; mc.onError = (e) => { fault = e; };
  dos.load(new Uint8Array(readFileSync(path)), '', game ? `C:\\${basename(path).toUpperCase()}` : 'C:\\PROG');
  const cpu = mc.cpu;
  // A HLT with IF set, as headless MIRAGE (timerAuto) takes it (src/machine.js runSlice): on to the
  // next tick's count, the tick served (serviceTimer: the next one a reload on, or from now when more
  // than eight late), which wakes it. Ticks come here at no other time; with the program's own INT 8
  // or 1Ch the C refuses the HLT (x86c.mjs).
  const slice = mc.runSlice.bind(mc);
  mc.runSlice = (n) => {
    if (cpu.halted && (cpu.flags & 0x200) && !mc.timerAuto) { if (cpu.cycles < mc.nextTimerCycle) cpu.cycles = mc.nextTimerCycle; mc.serviceTimer(); }
    return slice(n);
  };
  const entry = { reg: Array.from(cpu.reg.slice(0, 8), (v) => v & 0xffff), regHi: Array.from(cpu.reg.slice(0, 8), (v) => (v >>> 16) & 0xffff), seg: Array.from(cpu.seg.slice(0, 6)), eip: cpu.eip, flags: cpu.flags, ftop: cpu.ftop & 7,
    // What the program finds in memory beside its image: the interrupt table, the BIOS data area,
    // its PSP (DOS's, with the top-of-memory word and the command tail), and the word DOS pushed.
    dac: Array.from(mc.bios.dac.subarray(0, 768)), ivt: Array.from(mc.mem.u8.subarray(0, 0x500)), psp: Array.from(mc.mem.u8.subarray(cpu.seg[1] * 16, cpu.seg[1] * 16 + 0x100)) };
  const runTo = (n) => {
    while (!fault && !dos.programDone && cpu.cycles < n) mc.runSlice(Math.min(n - cpu.cycles, 1 << 20));
    return cpu.cycles;
  };
  const frame = game?.video === 'cga'
    ? () => ({ fb: mc.mem.u8.subarray(0xb8000, 0xb8000 + 0x4000), dac: Buffer.from([...mc.vga.palette, mc.mem.u8[0x449]]) })
    : () => ({ fb: mc.mem.planar ? planarFrame(mc.vga.planes, mc.vga.crtc, mc.vga.palette, mc.vga.atc, mc.mem.u8[0x449]) : textMode(mc.mem.u8[0x449]) ? textFrame(mc.mem.u8) : mc.mem.u8.subarray(0xa0000, 0xa0000 + 64000),
      dac: Buffer.from(mc.bios.dac.buffer, mc.bios.dac.byteOffset, 768) });
  return { mc, dos, vfs, cpu, entry, runTo, frame, game, fault: () => fault };
}

/**
 * The vectors at a bare IRET in MIRAGE's ROM with no service of its own behind them (src/machine.js
 * intHandlers): n -> [offset, segment]. An INT through one is the INT and the IRET (x86c.mjs).
 */
export function iretVectors(mc) {
  const u8 = mc.mem.u8, out = {};
  for (let n = 0; n < 256; n++) {
    const off = u8[n * 4] | (u8[n * 4 + 1] << 8), seg = u8[n * 4 + 2] | (u8[n * 4 + 3] << 8);
    if (!mc.intHandlers[n] && seg === 0xf000 && u8[seg * 16 + off] === 0xcf) out[n] = [off, seg];
  }
  return out;
}

/**
 * The card's registers after each of these mode sets (rc.h RC_VMODES), each on a fresh machine.
 */
export async function vgaModes(path, modes, game = null) {
  const out = [];
  for (const mode of modes) {
    const p = await mirageMachine(path, { game });
    p.cpu.ax = mode; p.mc.intHandlers[0x10](p.cpu, p.mc);
    const v = p.mc.vga;
    out.push({ mode, planar: !!v.planar, mapMask: v.mapMask, memMode: v.memMode, crtc: Array.from(v.crtc), gc: Array.from(v.gc) });
  }
  return out;
}

/**
 * Whether MIRAGE's VBE BIOS lists no mode on this machine (src/bios.js VBE_ROOM: the oracle's 1 MiB has
 * no room for a framebuffer): its mode list, as INT 10h AX=4F00h points to it, empty. A fresh machine's.
 */
export async function noVbeModes(path) {
  const p = await mirageMachine(path);
  const u8 = p.mc.mem.u8, buf = 0x7000;
  p.cpu.ax = 0x4f00; p.cpu.setSeg(0, buf >> 4); p.cpu.di = 0;
  p.mc.intHandlers[0x10](p.cpu, p.mc);
  if ((p.cpu.ax & 0xffff) !== 0x004f) return false;
  const off = u8[buf + 14] | (u8[buf + 15] << 8), seg = u8[buf + 16] | (u8[buf + 17] << 8), a = seg * 16 + off;
  return (u8[a] | (u8[a + 1] << 8)) === 0xffff;
}

/**
 * The 3DAh beam as MIRAGE computes it headless (src/bios.js status1: the period from pitBase, the
 * fractions from the CRTC, src/vga.js recomputeBeam), for the mode in force now. The generated C
 * computes the same expression from these numbers (tools/recomp/rc.h rc_beam).
 */
export function beamOf(mc) {
  const period = Math.max(1, Math.round((mc.pitBase || mc.pitReload) / 3.845));
  const b = mc.vga.beam;
  const lines = b.lines || 449, hDisp = b.hDisp || 0.8, cLine = period / lines;
  return { period, cBlank: Math.round(period * b.blank), cRS: Math.round(period * b.rStart), cRE: Math.round(period * b.rEnd), cLine, cHD: cLine * hDisp };
}

/**
 * A SNAPSHOT for a program whose code is not in its file (a packed 4K intro unpacks itself, a
 * 256-byte one may relocate itself): MIRAGE runs it, exactly, to the instruction before its first
 * frame point (a read of port 60h or 3DAh, an INT 16h, a write to the DAC) -- or to `at` -- and the whole machine state
 * there is what the C starts from: registers, flags, x87, the PIT, the DAC and the low megabyte. The
 * translation then reads its code out of that memory.
 */
export function oracleSnapshot(path, { at = null, limit = 2e8, game = null, settle = 0, after = 0, irq = null, keys = null } = {}) {
  const r = spawnSync(process.execPath, [SELF, path, '--snapshot', String(at ?? ''), String(limit)], {
    encoding: 'utf8', maxBuffer: 1 << 28, env: childEnv(game, { ...(settle ? { RC_SETTLE: String(settle) } : {}), ...(after ? { RC_AFTER: String(after) } : {}),
      ...(irq ? { RC_IRQ: JSON.stringify(irq) } : {}), ...(keys && keys.length ? { RC_KEYS: JSON.stringify(keys) } : {}) }) });
  if (r.status !== 0) throw new Error(`oracle snapshot: ${r.stderr}`);
  const s = JSON.parse(r.stdout);
  if (process.env.RC_DEBUG) for (const l of r.stderr.split('\n')) if (l.startsWith('settle')) console.error(l);
  s.mem = new Uint8Array(Buffer.from(s.mem, 'base64'));
  return s;
}

/**
 * The values code bytes take (`addrs`, offsets in the program's code segment) as MIRAGE runs the program
 * with its timer on -- a program that patches itself from its timer handler -- sampled every thousand
 * instructions up to `limit`: tools/recomp/common.mjs volatileValues.
 */
export function oracleValues(path, addrs, { limit = 1.5e9 } = {}) {
  const r = spawnSync(process.execPath, [SELF, path, '--values', addrs.join(','), String(limit)], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`oracle values: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

/**
 * A PROFILE of a program as the oracle runs it (one instruction a block, no timer, no key), to `limit`
 * instructions: every instruction it ran in its code segment (`ips`, offsets), the targets each jump
 * or call through a register or memory took (`ind`: offset -> targets), the interrupts it called
 * (`ints`: "n/ah" -> count), the files it opened, the instructions it ran outside its code segment
 * (`outside`), and the 3DAh beam at the end. tools/recomp/game.mjs translates what this saw run: the
 * code MIRAGE ran is the code the C has, and a path the profile never took stops the C (exit 6).
 */
export function oracleProfile(path, { limit, game = null, irq = null, keys = null }) {
  const r = spawnSync(process.execPath, [SELF, path, '--profile', String(limit)], { encoding: 'utf8', maxBuffer: 1 << 28,
    env: childEnv(game, { ...(irq ? { RC_IRQ: JSON.stringify(irq) } : {}), ...(keys && keys.length ? { RC_KEYS: JSON.stringify(keys) } : {}) }) });
  if (r.status !== 0) throw new Error(`oracle profile: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

async function profileMain(path, limit) {
  const m = await mirageMachine(path);
  // The interrupts and keys delivered as the oracle delivers them (RC_IRQ, RC_KEYS: see delivery).
  delivery(m, process.env.RC_IRQ ? JSON.parse(process.env.RC_IRQ) : null, process.env.RC_KEYS ? JSON.parse(process.env.RC_KEYS) : []);
  const { cpu, mc } = m, u8 = mc.mem.u8, cs = cpu.seg[1];
  // THE PROGRAM'S CODE SEGMENTS: its entry's, and any other in its memory (from its PSP, ES at entry, up
  // to video memory) -- an .EXE's far calls. An address in one is its KEY (x86c.mjs codeKey): the offset
  // in the entry's segment, seg * 10000h + offset in another.
  const psp = cpu.seg[0], own = (sg) => sg === cs || (sg >= psp && sg < 0xa000);
  const key = (sg, ip) => (sg === cs ? ip : sg * 0x10000 + ip);
  // When the program first points INT 8 and INT 9 into its own code (`hooked`), and where they point at the end.
  // A BIOS routine a handler chains to (F000, an HLE stub) is not the program's code: not `outside`.
  const vecIn = (v) => own(u8[v * 4 + 2] | (u8[v * 4 + 3] << 8));
  const hooked = { 8: null, 9: null, 28: null };
  // The timer's handler of its own it last pointed INT 8 at: one hooked during play and let go before
  // the profile's end (a tune's, at a level's end) is still the program's, its ticks still to model.
  const vecKey = (v) => key(u8[v * 4 + 2] | (u8[v * 4 + 3] << 8), u8[v * 4] | (u8[v * 4 + 1] << 8));
  let last8 = null;
  const ips = new Set(), ind = new Map(), ints = {}, files = [], modes = new Set();
  // CODE IT WROTE: the instructions it ran whose first byte is not what it was at the entry -- an
  // unpacker's (EXEPACK, LZEXE, PKLITE, a packed intro's) or a loader's work. From the 32nd on
  // (`wrote`, its count) the game is translated from a snapshot after it (game.mjs), not from its entry.
  const entryMem = Uint8Array.from(u8.subarray(0, 0xa0000)), modSeen = new Set(), ipsAfter = new Set(), firstRun = [];
  let wrote = null;
  let outside = 0, beams = new Set(), planarSeen = false;
  const PFX = new Set([0x26, 0x2e, 0x36, 0x3e, 0x64, 0x65, 0x66, 0x67, 0xf0, 0xf2, 0xf3]);
  const asciiz = (a) => { let s = ''; for (let k = 0; k < 128 && u8[a + k]; k++) s += String.fromCharCode(u8[a + k]); return s; };
  while (!m.fault() && !m.dos.programDone && cpu.cycles < limit) {
    if (m.poll) m.poll();
    for (const v of [8, 9, 0x1c]) if (hooked[v] === null && vecIn(v)) hooked[v] = cpu.cycles;
    if (hooked[8] !== null && (cpu.flags & 0x200) && vecIn(8)) last8 = vecKey(8);   // (IF set: not a vector half written)
    let via = -1;
    if (!own(cpu.seg[1])) { if (cpu.seg[1] !== 0xf000) outside++; }
    else {
      const ip = cpu.eip & 0xffff, csb = cpu.seg[1] * 16;
      ips.add(key(cpu.seg[1], ip));
      if (wrote === null && u8[csb + ip] !== entryMem[csb + ip] && modSeen.add(csb + ip).size >= 32) wrote = cpu.cycles;
      if (wrote !== null && !ipsAfter.has(key(cpu.seg[1], ip))) {   // (what it ran from then on: what is translated)
        ipsAfter.add(key(cpu.seg[1], ip));
        // (and its first two bytes when it first ran, with the count: game.mjs takes the snapshot once they are in place)
        firstRun.push([csb + ip, cpu.cycles, u8[csb + ip], u8[csb + ((ip + 1) & 0xffff)]]);
      }
      let a = ip;
      while (PFX.has(u8[csb + a])) a = (a + 1) & 0xffff;
      const op = u8[csb + a], r = (u8[csb + ((a + 1) & 0xffff)] >> 3) & 7;
      // (A far jump too: the program may patch its target, an old vector it chains to.)
      if ((op === 0xff && (r === 2 || r === 4 || r === 3 || r === 5)) || op === 0xea) via = key(cpu.seg[1], ip);
      else if (op === 0xcd) {
        const n = u8[csb + ((a + 1) & 0xffff)], ah = (cpu.reg[0] >> 8) & 0xff, k = `${n.toString(16)}/${ah.toString(16)}`;
        ints[k] = (ints[k] ?? 0) + 1;
        if (n === 0x10 && ah === 0) modes.add(cpu.reg[0] & 0x7f);   // the video modes it sets
        if (n === 0x10 && (cpu.reg[0] & 0xffff) === 0x4f02 && (cpu.reg[3] & 0x1ff) < 0x100) modes.add(cpu.reg[3] & 0x7f);   // (a standard one through VBE)
        if (n === 0x21 && (ah === 0x3d || ah === 0x3c || ah === 0x43)) files.push(asciiz(cpu.seg[3] * 16 + (cpu.reg[2] & 0xffff)));
      }
    }
    if ((cpu.cycles & 0xffff) === 0) beams.add(JSON.stringify(beamOf(mc)));
    if (mc.mem.planar) planarSeen = true;
    mc.runSlice(1);
    if (via >= 0 && (own(cpu.seg[1]) || cpu.seg[1] === 0xf000)) { if (!ind.has(via)) ind.set(via, new Set()); ind.get(via).add(key(cpu.seg[1], cpu.eip & 0xffff)); }
  }
  beams.add(JSON.stringify(beamOf(mc)));
  const vec = (v) => (vecIn(v) ? vecKey(v) : null);
  return { cs, limit, cycles: cpu.cycles, wrote, planar: planarSeen, done: !!m.dos.programDone, fault: m.fault() ? String(m.fault().message) : null, outside, hooked, vec8: vec(8) ?? last8, vec9: vec(9), vec1c: vec(0x1c),
    ips: [...ips].sort((x, y) => x - y), ...(wrote !== null ? { ipsAfter: [...ipsAfter].sort((x, y) => x - y), firstRun } : {}), ind: Object.fromEntries([...ind].map(([k, v]) => [k, [...v].sort((x, y) => x - y)])), ints, files, modes: [...modes].sort((x, y) => x - y),
    beams: [...beams].map((b) => JSON.parse(b)) };
}

/**
 * THE INTERRUPTS AND KEYS AS THE RECOMPILED PROGRAM TAKES THEM (x86c.mjs RC_IRQS, rc.h), in MIRAGE:
 *   RC_IRQ ({ cs, points, from, tick, key }): from the snapshot's count on, at the addresses where its C
 *   checks (x86c.mjs irqPoints), with IF set, and never while a handler delivered here is still running
 *   (the C checks only in the program): the TICK first, when due -- MIRAGE's serviceTimer and
 *   tickTimer themselves (its PIC, the handler's frame); then the KEYBOARD: the next scripted scancode
 *   due is staged in the 8042 (kb.data, OBF) once its buffer is empty -- dropped while INT 9 is still
 *   the BIOS's, as pumpKeyboard drops it -- and IRQ1 requested; it is taken when neither IRQ0 nor IRQ1
 *   is in service and IRQ1 is not masked (the PIC's in-service bit set, realInt). Both again, until
 *   neither has anything to do.
 *   With `pre`, before `from` -- the count where the snapshot was taken, of a program that hooked its
 *   interrupts before its code was in place (an unpacker's, a loader's: game.mjs) -- the same at every
 *   instruction with IF set, wherever it is: what the C starts from is the machine that ran so.
 *   RC_KEYS: the script ([{ at, scan, ascii? }]): its scancodes for the above, and the presses with an
 *   ASCII code in MIRAGE's keyQueue (INT 16h) from their count on, as src/keyboard.js queues a press.
 * Replaces m.runTo. Returns the machine.
 */
export function delivery(m, irq, keys = []) {
  const { mc, cpu, dos } = m, IF = 0x200;
  const bios = keys.filter((k) => k.ascii !== undefined && k.ascii !== null);
  if (bios.length) {
    let bq = 0;
    const h16 = mc.intHandlers[0x16];
    mc.intHandlers[0x16] = (c, mm) => {
      while (bq < bios.length && bios[bq].at <= cpu.cycles) { mc.keyQueue.push({ scan: bios[bq].scan, ascii: bios[bq].ascii }); bq++; }
      return h16(c, mm);
    };
  }
  if (!irq) return m;
  const pts = irq.points ? new Set(irq.points) : null, kb = mc.kb, pic = mc.pic.master, hw = irq.key ? keys : [];
  let kq = 0, kirq = false;
  const nest = [];     // the handlers delivered and not returned from: where they return to
  // points null: anywhere in the program's code (a first profile, before the points are known).
  // (A point is a code key: the offset in the program's entry segment, seg * 10000h + offset in another.)
  const ptKey = () => (cpu.seg[1] === irq.cs ? cpu.eip & 0xffff : cpu.seg[1] * 0x10000 + (cpu.eip & 0xffff));
  const here = () => (cpu.flags & IF) && (cpu.cycles < irq.from ? !!irq.pre : pts ? pts.has(ptKey()) : cpu.seg[1] === irq.cs);
  const settle = () => {
    while (nest.length) {
      const t = nest[nest.length - 1];
      if (cpu.seg[1] === t.cs && (cpu.eip & 0xffff) === t.ip && cpu.seg[2] === t.ss && (cpu.reg[4] & 0xffff) === t.sp) nest.pop(); else break;
    }
    return nest.length === 0;
  };
  const enter = (deliver) => { nest.push({ cs: cpu.seg[1], ip: cpu.eip & 0xffff, ss: cpu.seg[2], sp: cpu.reg[4] & 0xffff }); deliver(); };
  const tickDue = () => irq.tick && cpu.cycles >= mc.nextTimerCycle;
  const keyStep = () => {
    let changed = false;
    if (!kirq && kq < hw.length && hw[kq].at <= cpu.cycles && !kb.obf) {
      changed = true;
      if (mc.getVector(9).seg === 0xf000) kq++;
      else { kb.data = hw[kq++].scan; kb.obf = true; kirq = true; }
    }
    if (kirq && !(pic.isr & 3) && !(pic.imr & 2)) {
      kirq = false; pic.isr |= 2; changed = true;
      const v = mc.getVector(9);
      enter(() => mc.realInt(9, v.seg, v.off));
    }
    return changed;
  };
  // What is due here, delivered: the tick, then the keyboard, again until neither has anything to do.
  m.poll = () => {
    for (;;) {
      if (!settle() || !here()) return;
      if (tickDue()) {
        if (cpu.cycles - mc.nextTimerCycle > 8 * mc.pitReload) mc.nextTimerCycle = cpu.cycles;
        mc.nextTimerCycle += mc.pitReload;
        enter(() => mc.tickTimer());
        continue;
      }
      if ((kirq || (kq < hw.length && hw[kq].at <= cpu.cycles)) && keyStep()) continue;
      return;
    }
  };
  m.runTo = (n) => {
    while (!m.fault() && !dos.programDone && cpu.cycles < n) {
      m.poll();
      const free = settle();
      // To the snapshot's count in one go; then to the next tick or key in steps of at most a thousand
      // (a write to the PIT moves the tick), and from there one instruction at a time, to the next place
      // it may come; one at a time too while a handler runs (its return is watched for) or a key waits.
      // Running straight to the tick passed it whenever the program reprogrammed the PIT on the way:
      // no tick was ever delivered (HELIUM's oracle sat in its first scene).
      let ahead;
      if (cpu.cycles < irq.from && !irq.pre) ahead = irq.from - cpu.cycles;
      else if (!free || kirq) ahead = 1;
      else {
        ahead = 1000;
        if (irq.tick) ahead = Math.min(ahead, mc.nextTimerCycle - cpu.cycles);
        if (kq < hw.length) ahead = Math.min(ahead, hw[kq].at - cpu.cycles);
      }
      mc.runSlice(ahead > 1 ? Math.min(n - cpu.cycles, ahead) : 1);
    }
    return cpu.cycles;
  };
  return m;
}

async function valuesMain(path, addrs, limit) {
  const m = await mirageMachine(path);
  m.mc.timerAuto = true;
  const seen = addrs.map(() => new Set());
  const cs = m.cpu.seg[1] * 16;          // the program's code segment, not whatever CS is (the BIOS's in a handler's chain)
  while (!m.fault() && !m.dos.programDone && m.cpu.cycles < limit) {
    // An address, or a run "a+n": its n bytes' joint value (little-endian).
    addrs.forEach((a, k) => { const [at, n = 1] = String(a).split('+').map(Number); let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + m.mc.mem.u8[cs + at + i]; seen[k].add(v); });
    m.mc.runSlice(1000);
  }
  return Object.fromEntries(addrs.map((a, k) => [a, [...seen[k]].sort((x, y) => x - y)]));
}

const deliveryEnv = () => [process.env.RC_IRQ ? JSON.parse(process.env.RC_IRQ) : null, process.env.RC_KEYS ? JSON.parse(process.env.RC_KEYS) : []];
/** Every write to a sound port (61h, 42h, channel 2's control words at 43h, the OPL's 388h-38Bh,
 *  220h-223h, 228h-229h) to `fn(count, port, value)`, before the machine's own handler takes it. */
function soundWrites(m, fn) {
  const snd = (p) => p === 0x61 || p === 0x42 || p === 0x43 || (p >= 0x388 && p <= 0x38b) || (p >= 0x220 && p <= 0x223) || p === 0x228 || p === 0x229;
  for (let p = 0; p < 0x400; p++) if (snd(p)) {
    const prev = m.mc.portWrite[p];
    m.mc.portWrite[p] = (q, sz, v) => { v &= 0xff; if (q !== 0x43 || ((v >> 6) & 3) === 2) fn(m.cpu.cycles, q, v); return prev ? prev(q, sz, v) : undefined; };
  }
}

async function snapshotMain(path, at, limit) {
  let S = at;
  if (S === null) {
    // Pass 1: the count before the first frame point (cpu.cycles at an IN is the count before it, in
    // this one-instruction-a-block configuration).
    const m = delivery(await mirageMachine(path), ...deliveryEnv());
    let hit = null, loose = null;
    // RC_AFTER=n: the first frame point from count n on (a game that runs code it wrote: tools/recomp/game.mjs).
    // A program that reaches none -- it polls a joystick, DOS's keyboard, memory its handlers write -- is
    // taken at its first IN from any port or call of INT 10h, 16h or 21h there instead (`loose`): where
    // the C starts need not be a frame point, only code the program runs on from.
    const after = +(process.env.RC_AFTER || 0), ok = () => m.cpu.cycles >= after;
    const at_ = () => { if (hit === null && ok()) hit = m.cpu.cycles; }, any = () => { if (loose === null && ok()) loose = m.cpu.cycles; };
    for (let p = 0; p < 0x400; p++) {
      const prev = m.mc.portRead[p], fp = p === 0x60 || p === 0x3da;
      m.mc.portRead[p] = (q, s) => { if (fp) at_(); any(); return prev ? prev(q, s) : 0xff; };
    }
    for (const p of [0x3c8, 0x3c9]) { const prev = m.mc.portWrite[p]; m.mc.portWrite[p] = (q, s, v) => { at_(); if (prev) prev(q, s, v); }; }
    for (const n of [0x10, 0x16, 0x21]) {
      const h = m.mc.intHandlers[n];
      m.mc.intHandlers[n] = (c, mc) => { if (n === 0x16) at_(); any(); return h(c, mc); };
    }
    while (hit === null && !m.fault() && !m.dos.programDone && m.cpu.cycles < limit) m.runTo(m.cpu.cycles + 1000);
    if (hit === null && loose === null) throw new Error(`no frame point in ${limit} instructions${m.fault() ? `: ${m.fault().message}` : ''}`);
    S = hit ?? loose;
    // RC_SETTLE=n: then on, up to n instructions, to the first place in the program's code where the
    // fewest return addresses are on its stack (a word that follows a CALL, as x86c.mjs counts them). A snapshot taken inside a routine called from a loop's body returns into that body, not
    // through its head, and the program's graph is irreducible (animate); from the main loop it is not.
    const settle = +(process.env.RC_SETTLE || 0);
    if (settle) {
      const p = delivery(await mirageMachine(path), ...deliveryEnv());
      p.runTo(S);
      // Counted in any of the program's segments (an .EXE's: its PSP up to video memory), far frames too
      // -- a CS:IP pair after a far CALL, the near ones above it the caller's segment's.
      const { cpu, mc } = p, u8 = mc.mem.u8, psp = p.dos.psp, own = (sg) => sg >= psp && sg < 0xa000;
      const depth = () => {
        const ssb = cpu.seg[2] * 16, sp = cpu.reg[4] & 0xffff, w = (k) => u8[(ssb + sp + 2 * k) & 0xfffff] | (u8[(ssb + sp + 2 * k + 1) & 0xfffff] << 8);
        let d = 0, cs = cpu.seg[1];
        for (let k = 0; k < 128 && sp + 2 * k + 1 <= 0xffff; k++) {   // (128 words: a C function's locals sit between its return address and SP)
          const a = w(k), at = (sg, x) => u8[(sg * 16 + (x & 0xffff)) & 0xfffff], rm = (sg, x) => (at(sg, x - 1) >> 3) & 7;
          if (at(cs, a - 3) === 0xe8 || (at(cs, a - 2) === 0xff && rm(cs, a) === 2 && (at(cs, a - 1) >> 6) === 3)) { d++; continue; }
          const sg = sp + 2 * k + 3 <= 0xffff ? w(k + 1) : -1;
          if (!own(sg)) continue;
          const mod = (x) => at(sg, x - 1) >> 6, r1 = (x) => at(sg, x - 1) & 7;
          const farCall = at(sg, a - 5) === 0x9a
            || (at(sg, a - 2) === 0xff && rm(sg, a) === 3 && mod(a) === 0 && r1(a) !== 6)
            || (at(sg, a - 3) === 0xff && rm(sg, a - 1) === 3 && mod(a - 1) === 1)
            || (at(sg, a - 4) === 0xff && rm(sg, a - 2) === 3 && (mod(a - 2) === 2 || (mod(a - 2) === 0 && r1(a - 2) === 6)));
          if (farCall) { d++; k++; cs = sg; }
        }
        return d;
      };
      let best = Infinity;
      const end = S + settle;
      while (!p.fault() && !p.dos.programDone && cpu.cycles < end && best > 0) {   // (none fewer than none)
        // (SP odd: between the two halves of an INC SP, INC SP -- its words are not the stack's)
        if (own(cpu.seg[1]) && !(cpu.reg[4] & 1)) { const d = depth(); if (d < best) { best = d; S = cpu.cycles; if (process.env.RC_DEBUG) console.error(`settle: depth ${d} at ${S}, ${cpu.seg[1].toString(16)}:${(cpu.eip & 0xffff).toString(16)}`); } }
        p.runTo(cpu.cycles + 1);
      }
    }
  }
  const m = delivery(await mirageMachine(path), ...deliveryEnv());
  const snd = [];   // the sound's writes before the snapshot: the C makes them again at its start (rc_sound.h rc_sndPre)
  soundWrites(m, (c, p, v) => snd.push([c, p, v]));
  m.runTo(S);
  const { cpu, mc } = m;
  if (cpu.cycles !== S) throw new Error(`stopped at ${cpu.cycles}, not ${S}`);
  if (cpu.cr0 & 1) throw new Error('in protected mode');
  return {
    count: S, eip: cpu.eip & 0xffff,
    reg: Array.from(cpu.reg.slice(0, 8), (v) => v & 0xffff), regHi: Array.from(cpu.reg.slice(0, 8), (v) => (v >>> 16) & 0xffff),
    seg: Array.from(cpu.seg.slice(0, 6)), flags: cpu.flags,
    fpu: { st: Array.from(cpu.fst), ftop: cpu.ftop & 7, fsw: cpu.fsw, fcw: cpu.fcw },
    pit: { mode: mc._pitMode, access: mc._pitAccess, ticks: mc._pitTicks, load: mc._pitLoad, readHi: mc._pitReadHi ? 1 : 0, hiNext: mc._pitHiNext ? 1 : 0, lo: mc._pitLo,
      next: mc.nextTimerCycle, reload: mc.pitReload },
    pic: { isr: mc.pic ? mc.pic.master.isr : 0, imr: mc.pic ? mc.pic.master.imr : 0 },
    dac: Array.from(mc.bios.dac.subarray(0, 768)), mode: mc.mem.r8(0x449), planar: !!mc.bios.planar, beam: beamOf(mc),
    vga: vgaState(mc), atc: Array.from(mc.vga.palette), cgaColor: mc.bios.cga.color, attr: mc.bios.attr, kbd: { data: mc.kb.data, obf: mc.kb.obf ? 1 : 0, portB: mc.ppi.portB },
    mem: Buffer.from(mc.mem.u8.subarray(0, 0x100000)).toString('base64'), snd,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === SELF && process.argv[3] === '--profile') {
  process.stdout.write(JSON.stringify(await profileMain(resolve(process.argv[2]), +process.argv[4])));
} else if (process.argv[1] && resolve(process.argv[1]) === SELF && process.argv[3] === '--values') {
  const [path, , list, limit] = process.argv.slice(2);
  process.stdout.write(JSON.stringify(await valuesMain(resolve(path), list.split(','), +limit)));
} else if (process.argv[1] && resolve(process.argv[1]) === SELF && process.argv[3] === '--snapshot') {
  const [path, , at, limit] = process.argv.slice(2);
  process.stdout.write(JSON.stringify(await snapshotMain(resolve(path), at ? +at : null, +limit)));
} else if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  const [path, list, keepList] = process.argv.slice(2);
  const counts = list ? list.split(',').filter(Boolean).map(Number) : [];
  const keep = new Set((keepList || '').split(',').filter(Boolean).map(Number));
  const m = await mirageMachine(resolve(path));
  delivery(m, process.env.RC_IRQ ? JSON.parse(process.env.RC_IRQ) : null, process.env.RC_KEYS ? JSON.parse(process.env.RC_KEYS) : []);
  // RC_SNDLOG=file: every write to a sound port, "count port value" (rc_sound.h writes the C's the same way).
  if (process.env.RC_SNDLOG) {
    const { writeFileSync: wf, appendFileSync: af } = await import('fs');
    const f = process.env.RC_SNDLOG; wf(f, '');
    soundWrites(m, (c, p, v) => af(f, `${c} ${p.toString(16)} ${v.toString(16)}\n`));
  }
  const rows = [];
  let video = null;
  const vframes = process.env.RC_RGB ? process.env.RC_RGB.split(',').map(Number) : null;
  if (vframes) {
    const { Video } = await import('../../src/video.js');
    const canvas = { width: 0, height: 0, getContext: () => ({ createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }) };
    // (the page's font for the picture; the machine is left as the frames' oracle has it)
    video = new Video(m.mc, canvas); video.font = m.mc.font ?? new Uint8Array(readFileSync(new URL('../../assets/vga-rom-8x16.bin', import.meta.url)));
  }
  for (const [k, n] of counts.entries()) {
    const at = m.runTo(n);
    if (video) { video.frame = vframes[k] - 1; video.render(); rows.push({ at, w: video.imgW, h: video.imgH, rgba: Buffer.from(video.image.data.buffer).toString('base64') }); if (at !== n) break; continue; }
    const { fb, dac } = m.frame();
    rows.push({ at, hash: at === n ? frameHash(fb, dac) : null, fault: m.fault() ? String(m.fault().message) : null, done: !!m.dos.programDone,
      ...(keep.has(n) ? { fb: Buffer.from(fb).toString('base64'), dac: Buffer.from(dac).toString('base64') } : {}),
      // RC_KEEPMEM=1: the low megabyte too, to diff a recompiled program's memory against MIRAGE's.
      ...(keep.has(n) && process.env.RC_KEEPMEM ? { mem: Buffer.from(m.mc.mem.u8.subarray(0, 0x100000)).toString('base64') } : {}) });
    if (at !== n) break;
  }
  process.stdout.write(JSON.stringify(rows));
}
