// common.mjs — what tools/recomp/native.mjs and run.mjs share: where an intro is, the entry state
// and platform constants taken from MIRAGE, the translation (with the volatile immediates a guard
// failure revealed), and the comparison with MIRAGE at the instruction counts the C reports.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { dirname, join } from 'path';
import { translateCom, Refused } from './x86c.mjs';
import { mirageMachine, beamOf, oracleSnapshot, oracleValues, oracleProfile, iretVectors, noVbeModes } from './oracle.mjs';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..', '..');
export const OUT = join(HERE, 'out');

/** intros/<name>.com, demos/<NAME>.COM (MIRAGE's own, in the repository), or a committed test program,
 *  tools/recomp/<name>.asm, assembled into out/. */
export function introPath(name) {
  for (const p of [join(ROOT, 'intros', `${name}.com`), join(ROOT, 'intros', `${name}.exe`), join(ROOT, 'intros', `${name.toUpperCase()}.COM`), join(ROOT, 'demos', `${name.toUpperCase()}.COM`)]) if (existsSync(p)) return p;
  if (existsSync(join(HERE, `${name}.asm`))) {
    mkdirSync(OUT, { recursive: true });
    const out = join(OUT, `${name}.com`);
    execFileSync(process.env.NASM ?? 'nasm', ['-f', 'bin', '-o', out, join(HERE, `${name}.asm`)]);
    return out;
  }
  throw new Error(`no intro ${name}`);
}

/**
 * The entry state (registers, segments, flags, the low memory and PSP the program finds) and the
 * platform constants: MIRAGE's mode-13h DAC and its 3DAh beam in mode 13h, from a machine whose
 * BIOS has just set mode 13h.
 */
export async function prepare(name) {
  const path = introPath(name);
  const m = await mirageMachine(path);
  // The translator models the CPU MIRAGE gives a DOS program: a Pentium where the SDM leaves a choice
  // (SHLD/SHRD past 16, src/cpu.js shd16).
  if (m.cpu.profile?.p6) throw new Error('MIRAGE runs this machine as a P6: x86c.mjs models the Pentium choices');
  const p = await mirageMachine(path);
  p.cpu.ax = 0x13;
  p.mc.intHandlers[0x10](p.cpu, p.mc);
  const t = await mirageMachine(path);
  t.cpu.ax = 3;
  t.mc.intHandlers[0x10](t.cpu, t.mc);
  const platform = { bcdAX: !!m.cpu.profile?.bcdAdjustsAX, pitBase: p.mc.pitBase, beam: beamOf(p.mc), dac13: Array.from(p.mc.bios.dac.subarray(0, 768)), dac3: Array.from(t.mc.bios.dac.subarray(0, 768)),
    // the attribute registers (the sixteen colours of text and CGA) at the entry and after each mode set
    atc0: Array.from(m.mc.vga.palette), atc3: Array.from(t.mc.vga.palette), atc13: Array.from(p.mc.vga.palette), iret: iretVectors(m.mc), noVbe: await noVbeModes(path) };
  // The ROM fonts INT 10h AX=1130h hands out, where MIRAGE's BIOS stages them (src/bios.js stageFont):
  // the C copies the same bytes to the same F000 offsets when a program asks (rc.h rc_bios).
  // Without a font loaded MIRAGE's BIOS draws no text in the graphics modes, and leaves the screen as
  // it was (src/bios.js drawGlyph13): the oracle's machine has none unless it is a game's.
  platform.glyphs = !!(p.mc.font8x8 || p.mc.font);
  platform.fonts = {};
  for (const [bh, pts] of [[3, 8], [2, 14], [6, 16]]) {
    p.cpu.ax = 0x1130; p.cpu.bx = bh << 8;
    p.mc.intHandlers[0x10](p.cpu, p.mc);
    const off = p.cpu.bp & 0xffff, lin = p.cpu.seg[0] * 16 + off;
    platform.fonts[pts] = { off, bytes: Array.from(p.mc.mem.u8.subarray(lin, lin + 256 * pts)) };
  }
  return { path, com: new Uint8Array(readFileSync(path)), entry: m.entry, platform };
}

/**
 * A KEY SCRIPT: the keys a run is given, at guest instruction counts -- the same in the C (x86c.mjs
 * keyTables) and in MIRAGE (oracle.mjs delivery). A JSON array; each entry either a scancode
 * { at, scan, ascii? } (a make code with its ASCII also goes to the BIOS's queue, as src/keyboard.js
 * feeds both) or a press { at, key, hold } -- `key` a name of KEYS below, made at `at`, released
 * `hold` instructions later. Sorted by count.
 */
export const KEYS = { esc: [0x01, 0x1b], enter: [0x1c, 0x0d], space: [0x39, 0x20], up: [0x48, 0], down: [0x50, 0], left: [0x4b, 0], right: [0x4d, 0],
  ...Object.fromEntries([...Array(10)].map((_, i) => [`f${i + 1}`, [0x3b + i, 0]])), ...Object.fromEntries([...'1234567890'].map((c, i) => [c, [0x02 + i, c.charCodeAt(0)]])), ...Object.fromEntries([...'qwertyuiop'].map((c, i) => [c, [0x10 + i, c.charCodeAt(0)]])),
  ...Object.fromEntries([...'asdfghjkl'].map((c, i) => [c, [0x1e + i, c.charCodeAt(0)]])), ...Object.fromEntries([...'zxcvbnm'].map((c, i) => [c, [0x2c + i, c.charCodeAt(0)]])) };
export function expandKeys(list) {
  const out = [];
  for (const e of list) {
    if (e.key === undefined) { out.push({ at: e.at, scan: e.scan, ...(e.ascii !== undefined ? { ascii: e.ascii } : {}) }); continue; }
    const k = KEYS[e.key];
    if (!k) throw new Error(`no key ${e.key} (${Object.keys(KEYS).join(' ')})`);
    out.push({ at: e.at, scan: k[0], ascii: k[1] });
    out.push({ at: e.at + (e.hold ?? 100000), scan: k[0] | 0x80 });
  }
  return out.sort((a, b) => a.at - b.at);
}
export const loadKeys = (file) => expandKeys(JSON.parse(readFileSync(file, 'utf8')));

/** A program whose snapshot must be settled (oracle.mjs RC_SETTLE): how far to look, kept for the next tool. */
const settleFile = (name) => join(OUT, `${name}.settle`);
const settleOf = (name) => (existsSync(settleFile(name)) ? +readFileSync(settleFile(name), 'utf8') : 0);

/** A program found (by running it) to need the snapshot: why, kept for the next tool. */
export const snapFlag = (name) => join(OUT, `${name}.snapshot-why`);
const volFile = (name) => join(OUT, `${name}.volatile.json`);
export const loadVolatile = (name) => new Set(existsSync(volFile(name)) ? JSON.parse(readFileSync(volFile(name), 'utf8')) : []);
export const saveVolatile = (name, set) => writeFileSync(volFile(name), JSON.stringify([...set].sort((a, b) => a - b)));

/**
 * The VALUES the program's rewritten code bytes take, as MIRAGE runs it (its timer on, as a program
 * that patches itself from its timer handler needs): for a byte the C cannot read as data -- a jump's
 * displacement, whose every value is a different target -- the translation branches to each target
 * seen here, and a value not seen stops the C (exit 4), never runs stale code. Sampled every thousand
 * instructions: a patch stays until the next one, so a value it holds is not missed.
 */
const valFile = (name) => join(OUT, `${name}.volvalues.json`);
export function volatileValues(name, path, addrs) {
  if (existsSync(valFile(name))) {
    const v = JSON.parse(readFileSync(valFile(name), 'utf8'));
    if (addrs.every((a) => v[a])) return v;
  }
  const out = oracleValues(path, addrs);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(valFile(name), JSON.stringify(out));
  return out;
}

/** Translate and write the C (and rc.h) to tools/recomp/out (git-ignored: it embeds the intro). */
/**
 * A CALL or JMP through a register or memory (paleozoa's call [si], soullost's call ax): its targets are
 * the ones MIRAGE was seen to take (oracle.mjs oracleProfile, its `ind`, kept in out/<name>.ind.json), and
 * the program is translated with the function model (x86c.mjs translateProgram), each target a C
 * function; a target not seen stops the C (exit 6). The profile's other half, the code that ran, does
 * not restrict an intro's translation: only what it reaches is decoded, as without a profile.
 */
const INDIRECT = /through a register or memory|the register's value there is not one constant|a call through memory needs the function model/;
const indFile = (name) => join(OUT, `${name}.ind.json`);
// Profiled as the oracle runs it: with the ticks and keys delivered where the C takes them (irq), once the
// translation has said where that is.
function indirectProfile(name, path, irq = null, keys = null) {
  const tag = JSON.stringify({ irq, keys });
  if (existsSync(indFile(name))) { const c = JSON.parse(readFileSync(indFile(name), 'utf8')); if (c.tag === tag) return c.ind; }
  const p = oracleProfile(path, { limit: +(process.env.RC_PROFILE || 60e6), irq, keys });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(indFile(name), JSON.stringify({ tag, ind: p.ind }));
  return p.ind;
}
const asProfile = (ind) => ind && { ips: null, ind: new Map(Object.entries(ind).map(([k, v]) => [+k, v])) };

export function translate(name, prep, { count = true, structured = true, volatile = loadVolatile(name), tag = '', allCalls = false } = {}) {
  if (!prep.ind) {
    try { return translateOnce(name, prep, { count, structured, volatile, tag, allCalls }); } catch (e) {
      if (!(e instanceof Refused) || !INDIRECT.test(e.message)) throw e;
      prep.ind = indirectProfile(name, prep.path, null, prep.keys?.length ? prep.keys : null);   // as the run is keyed
      prep.indirectRefused = e.message;
    }
  }
  {
    for (let round = 0; ; round++) {
      const r = translateOnce(name, prep, { count, structured, volatile, tag, allCalls: true });
      if (!r.tr.irq) return r;
      const ind = indirectProfile(name, prep.path, r.tr.irq, prep.keys?.length ? prep.keys : null);
      if (JSON.stringify(ind) === JSON.stringify(prep.ind)) return r;
      if (round > 4) throw new Refused('the indirect targets do not settle with the deliveries');
      prep.ind = ind;
    }
  }
}

function translateOnce(name, prep, { count = true, structured = true, volatile = loadVolatile(name), tag = '', allCalls = false } = {}) {
  const t0 = performance.now();
  const profile = asProfile(prep.ind);
  let tr;
  // From the program's entry; or, when that is refused (a packed or self-relocating intro), from a
  // snapshot of MIRAGE's machine just before the first frame point (oracle.mjs oracleSnapshot).
  if (!prep.snapshot && existsSync(snapFlag(name))) { prep.entryRefused = readFileSync(snapFlag(name), 'utf8'); prep.snapshot = oracleSnapshot(prep.path, { settle: settleOf(name) }); }
  if (!prep.snapshot) {
    try { tr = translateCom(prep.com, prep.entry, { count, structured, name, volatile, platform: prep.platform, allCalls, profile, keys: prep.keys ?? [] }); } catch (e) {
      if (!(e instanceof Refused) || process.env.RC_NOSNAP) throw e;
      prep.entryRefused = e.message;
      prep.snapshot = oracleSnapshot(prep.path);
    }
    // A program that calls DOS may install an interrupt handler before its first frame (INT 21h AH=25h):
    // then it is translated from MIRAGE's snapshot there, where the handler is in place and found
    // (below) -- from its entry, the C would set the vector and no tick would ever come to it.
    if (tr && !process.env.RC_NOSNAP && [...tr.decoded.values()].some((R) => R.text === 'int 0x21')) {
      const sn = oracleSnapshot(prep.path);
      const moved = [0x08, 0x09, 0x1c].some((v) => [0, 1, 2, 3].some((k) => sn.mem[v * 4 + k] !== prep.entry.ivt[v * 4 + k]));
      if (moved) { tr = null; prep.snapshot = sn; prep.entryRefused = 'installs an interrupt handler before its first frame'; }
    }
  }
  if (!tr) {
    const sn = prep.snapshot;
    const state = { reg: sn.reg, regHi: sn.regHi, seg: sn.seg, eip: sn.eip, flags: sn.flags, ftop: sn.fpu.ftop };
    // A handler the program installed before the snapshot. The timer's (INT 8) and the keyboard's
    // (INT 9) in its own code segment are translated with it, its ticks and the script's keys delivered
    // (x86c.mjs `irq`); the BIOS's hook (1Ch) is not modelled yet.
    const vec = (v, mem) => ({ off: mem[v * 4] | (mem[v * 4 + 1] << 8), seg: mem[v * 4 + 2] | (mem[v * 4 + 3] << 8) });
    let irq = null;
    for (const v of [0x08, 0x09, 0x1c]) {
      const now = vec(v, sn.mem), was = vec(v, prep.entry.ivt);
      if (now.off === was.off && now.seg === was.seg) continue;
      if (v !== 0x1c && now.seg === sn.seg[1]) { irq ??= { tick: null, key: null }; irq[v === 8 ? 'tick' : 'key'] = now.off; continue; }
      // The BIOS's hook, called from its INT 8 (x86c.mjs via1c): the tick's unit, while INT 8 is the BIOS's.
      if (v === 0x1c && now.seg === sn.seg[1] && irq?.tick == null && vec(8, sn.mem).seg === 0xf000) { irq ??= { tick: null, key: null }; irq.tick = now.off; irq.via1c = true; continue; }
      throw new Refused(`installs an interrupt handler (vector ${v.toString(16)}h${v !== 0x1c ? ` outside its code segment, at ${now.seg.toString(16)}:${now.off.toString(16)}` : ' with its own INT 8, or outside its code segment'}): not delivered to recompiled code`);
    }
    // Mode 13h, or a text mode (its frame B800's memory: oracle.mjs textFrame).
    if ((sn.mode !== 0x13 && sn.mode !== 3) || sn.planar) throw new Refused(`snapshot in video mode ${sn.mode.toString(16)}h${sn.planar ? ' (planar)' : ''}: only modes 13h and 3 are modelled`);
    // The beam as the snapshot's CRTC makes it: a program that tweaks the mode (freality's 525 lines)
    // has another frame than the BIOS's mode 13h.
    const platform = sn.beam ? { ...prep.platform, beam: sn.beam } : prep.platform;
    let volValues = existsSync(valFile(name)) ? JSON.parse(readFileSync(valFile(name), 'utf8')) : null;
    for (;;) {
      try { tr = translateCom(prep.com, state, { count, structured, name, volatile, platform, allCalls, profile, snapshot: sn, irq, kbd: irq?.key != null, keys: prep.keys ?? [], volValues }); break; } catch (e) {
        // Irreducible from the snapshot (taken inside a routine a loop's body calls): a settled one instead.
        if (e instanceof Refused && /irreducible control flow/.test(e.message) && !settleOf(name)) {
          writeFileSync(settleFile(name), '3000000');
          prep.snapshot = oracleSnapshot(prep.path, { settle: 3e6 });
          return translateOnce(name, prep, { count, structured, volatile, tag, allCalls });
        }
        const need = e instanceof Refused && /the values of the code at ([0-9a-f]{4})(\+\d)? are needed/.exec(e.message);
        const key = need ? `${parseInt(need[1], 16)}${need[2] ?? ''}` : null;
        if (!need || (volValues && volValues[key])) throw e;
        volValues = volatileValues(name, prep.path, [...new Set([...Object.keys(volValues ?? {}), key])]);
      }
    }
    tr.snapshot = sn.count; tr.entryRefused = prep.entryRefused;
    // What the oracle needs to deliver the ticks where the C takes them.
    if (tr.irqPoints) tr.irq = { cs: sn.seg[1], points: tr.irqPoints, from: sn.count, tick: irq.tick != null, key: irq.key != null };
  }
  const ms = performance.now() - t0;
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(join(OUT, '.gitignore'))) writeFileSync(join(OUT, '.gitignore'), '*\n');
  const file = `${name}${count ? '' : '-nc'}${structured ? '' : '-goto'}${tag}.c`;
  writeFileSync(join(OUT, file), tr.c);
  writeFileSync(join(OUT, 'rc.h'), readFileSync(join(HERE, 'rc.h')));
  writeFileSync(join(OUT, 'rc_sound.h'), readFileSync(join(HERE, 'rc_sound.h')));
  return { tr, file, ms };
}

/** The addresses a guard reported ("self-modified code at XXXX"). */
export const guardHits = (text) => [...text.matchAll(/self-modified code at ([0-9a-f]{4})/g)].map((x) => parseInt(x[1], 16));
