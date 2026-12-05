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
import { readFileSync, readdirSync, statSync } from 'fs';
import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { resolve, join, relative, basename } from 'path';

const SELF = fileURLToPath(import.meta.url);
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
export function oracleHashes(path, counts, { keep = [], irq = null, game = null } = {}) {
  const r = spawnSync(process.execPath, [SELF, path, counts.join(','), keep.join(',')], {
    encoding: 'utf8', maxBuffer: 1 << 28, env: childEnv(game, irq ? { RC_IRQ: JSON.stringify(irq) } : {}) });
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
      for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else vfs.addFile('\\' + relative(dir, p).split('/').join('\\'), new Uint8Array(readFileSync(p))); }
    })(dir);
    vfs.chdir('\\');
  }
  const dos = installDOS(mc, vfs);
  let fault = null; mc.onError = (e) => { fault = e; };
  dos.load(new Uint8Array(readFileSync(path)), '', game ? `C:\\${basename(path).toUpperCase()}` : 'C:\\PROG');
  const cpu = mc.cpu;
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
    : () => ({ fb: mc.mem.u8.subarray(0xa0000, 0xa0000 + 64000), dac: Buffer.from(mc.bios.dac.buffer, mc.bios.dac.byteOffset, 768) });
  return { mc, dos, vfs, cpu, entry, runTo, frame, game, fault: () => fault };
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
export function oracleSnapshot(path, { at = null, limit = 2e8, game = null } = {}) {
  const r = spawnSync(process.execPath, [SELF, path, '--snapshot', String(at ?? ''), String(limit)], {
    encoding: 'utf8', maxBuffer: 1 << 28, env: childEnv(game) });
  if (r.status !== 0) throw new Error(`oracle snapshot: ${r.stderr}`);
  const s = JSON.parse(r.stdout);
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
export function oracleProfile(path, { limit, game = null }) {
  const r = spawnSync(process.execPath, [SELF, path, '--profile', String(limit)], { encoding: 'utf8', maxBuffer: 1 << 28, env: childEnv(game) });
  if (r.status !== 0) throw new Error(`oracle profile: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

async function profileMain(path, limit) {
  const m = await mirageMachine(path);
  const { cpu, mc } = m, u8 = mc.mem.u8, cs = cpu.seg[1], csb = cs * 16;
  const ips = new Set(), ind = new Map(), ints = {}, files = [];
  let outside = 0, beams = new Set();
  const PFX = new Set([0x26, 0x2e, 0x36, 0x3e, 0x64, 0x65, 0x66, 0x67, 0xf0, 0xf2, 0xf3]);
  const asciiz = (a) => { let s = ''; for (let k = 0; k < 128 && u8[a + k]; k++) s += String.fromCharCode(u8[a + k]); return s; };
  while (!m.fault() && !m.dos.programDone && cpu.cycles < limit) {
    let via = -1;
    if (cpu.seg[1] !== cs) outside++;
    else {
      const ip = cpu.eip & 0xffff;
      ips.add(ip);
      let a = ip;
      while (PFX.has(u8[csb + a])) a = (a + 1) & 0xffff;
      const op = u8[csb + a], r = (u8[csb + ((a + 1) & 0xffff)] >> 3) & 7;
      if (op === 0xff && (r === 2 || r === 4)) via = ip;
      else if (op === 0xcd) {
        const n = u8[csb + ((a + 1) & 0xffff)], ah = (cpu.reg[0] >> 8) & 0xff, k = `${n.toString(16)}/${ah.toString(16)}`;
        ints[k] = (ints[k] ?? 0) + 1;
        if (n === 0x21 && (ah === 0x3d || ah === 0x3c)) files.push(asciiz(cpu.seg[3] * 16 + (cpu.reg[2] & 0xffff)));
      }
    }
    if ((cpu.cycles & 0xffff) === 0) beams.add(JSON.stringify(beamOf(mc)));
    mc.runSlice(1);
    if (via >= 0 && cpu.seg[1] === cs) { if (!ind.has(via)) ind.set(via, new Set()); ind.get(via).add(cpu.eip & 0xffff); }
  }
  beams.add(JSON.stringify(beamOf(mc)));
  return { cs, limit, cycles: cpu.cycles, done: !!m.dos.programDone, fault: m.fault() ? String(m.fault().message) : null, outside,
    ips: [...ips].sort((x, y) => x - y), ind: Object.fromEntries([...ind].map(([k, v]) => [k, [...v].sort((x, y) => x - y)])), ints, files,
    beams: [...beams].map((b) => JSON.parse(b)) };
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

async function snapshotMain(path, at, limit) {
  let S = at;
  if (S === null) {
    // Pass 1: the count before the first frame point (cpu.cycles at an IN is the count before it, in
    // this one-instruction-a-block configuration).
    const m = await mirageMachine(path);
    let hit = null;
    for (const p of [0x60, 0x3da]) { const prev = m.mc.portRead[p]; m.mc.portRead[p] = (q, s) => { if (hit === null) hit = m.cpu.cycles; return prev ? prev(q, s) : 0xff; }; }
    for (const p of [0x3c8, 0x3c9]) { const prev = m.mc.portWrite[p]; m.mc.portWrite[p] = (q, s, v) => { if (hit === null) hit = m.cpu.cycles; if (prev) prev(q, s, v); }; }
    const h16 = m.mc.intHandlers[0x16];
    m.mc.intHandlers[0x16] = (c, mc) => { if (hit === null) hit = m.cpu.cycles; return h16(c, mc); };
    while (hit === null && !m.fault() && !m.dos.programDone && m.cpu.cycles < limit) m.mc.runSlice(1000);
    if (hit === null) throw new Error(`no frame point in ${limit} instructions${m.fault() ? `: ${m.fault().message}` : ''}`);
    S = hit;
  }
  const m = await mirageMachine(path);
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
    dac: Array.from(mc.bios.dac.subarray(0, 768)), mode: mc.mem.r8(0x449), planar: !!mc.bios.planar,
    atc: Array.from(mc.vga.palette), cgaColor: mc.bios.cga.color,
    mem: Buffer.from(mc.mem.u8.subarray(0, 0x100000)).toString('base64'),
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
  // RC_IRQ ({ cs, points, from }): the timer delivered as the recompiled program takes it -- from the
  // snapshot's count on, at the addresses where its C checks (x86c.mjs irqPoints), with IF set: MIRAGE's
  // serviceTimer and tickTimer themselves (its PIC, the handler's frame), only at those places.
  const irq = process.env.RC_IRQ ? JSON.parse(process.env.RC_IRQ) : null;
  if (irq) {
    const pts = new Set(irq.points), { mc, cpu, dos } = m, IF = 0x200;
    const due = () => (cpu.flags & IF) && cpu.cycles >= mc.nextTimerCycle && cpu.cycles >= irq.from && cpu.seg[1] === irq.cs && pts.has(cpu.eip & 0xffff);
    m.runTo = (n) => {
      while (!m.fault() && !dos.programDone && cpu.cycles < n) {
        if (due()) {
          if (cpu.cycles - mc.nextTimerCycle > 8 * mc.pitReload) mc.nextTimerCycle = cpu.cycles;
          mc.nextTimerCycle += mc.pitReload;
          mc.tickTimer();
          continue;
        }
        // To the snapshot's count in one go; then to the tick in steps of at most a thousand (a write to
        // the PIT moves it), and from there one instruction at a time, to the next place it may come.
        // Running straight to the tick passed it whenever the program reprogrammed the PIT on the way:
        // no tick was ever delivered (HELIUM's oracle sat in its first scene).
        const ahead = cpu.cycles < irq.from ? irq.from - cpu.cycles : Math.min(1000, mc.nextTimerCycle - cpu.cycles);
        mc.runSlice(ahead > 1 ? Math.min(n - cpu.cycles, ahead) : 1);
      }
      return cpu.cycles;
    };
  }
  const rows = [];
  for (const n of counts) {
    const at = m.runTo(n);
    const { fb, dac } = m.frame();
    rows.push({ at, hash: at === n ? frameHash(fb, dac) : null, fault: m.fault() ? String(m.fault().message) : null, done: !!m.dos.programDone,
      ...(keep.has(n) ? { fb: Buffer.from(fb).toString('base64'), dac: Buffer.from(dac).toString('base64') } : {}),
      // RC_KEEPMEM=1: the low megabyte too, to diff a recompiled program's memory against MIRAGE's.
      ...(keep.has(n) && process.env.RC_KEEPMEM ? { mem: Buffer.from(m.mc.mem.u8.subarray(0, 0x100000)).toString('base64') } : {}) });
    if (at !== n) break;
  }
  process.stdout.write(JSON.stringify(rows));
}
