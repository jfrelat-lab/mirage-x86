// common.mjs — what tools/recomp/native.mjs and run.mjs share: where an intro is, the entry state
// and platform constants taken from MIRAGE, the translation (with the volatile immediates a guard
// failure revealed), and the comparison with MIRAGE at the instruction counts the C reports.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { translateCom, Refused } from './x86c.mjs';
import { mirageMachine, beamOf, oracleSnapshot, oracleValues } from './oracle.mjs';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..', '..');
export const OUT = join(HERE, 'out');

/** intros/<name>.com, or demos/<NAME>.COM (MIRAGE's own, in the repository). */
export function introPath(name) {
  for (const p of [join(ROOT, 'intros', `${name}.com`), join(ROOT, 'intros', `${name.toUpperCase()}.COM`), join(ROOT, 'demos', `${name.toUpperCase()}.COM`)]) if (existsSync(p)) return p;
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
  const platform = { bcdAX: !!m.cpu.profile?.bcdAdjustsAX, pitBase: p.mc.pitBase, beam: beamOf(p.mc), dac13: Array.from(p.mc.bios.dac.subarray(0, 768)) };
  return { path, com: new Uint8Array(readFileSync(path)), entry: m.entry, platform };
}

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
export function translate(name, prep, { count = true, structured = true, volatile = loadVolatile(name), tag = '' } = {}) {
  const t0 = performance.now();
  let tr;
  // From the program's entry; or, when that is refused (a packed or self-relocating intro), from a
  // snapshot of MIRAGE's machine just before the first frame point (oracle.mjs oracleSnapshot).
  if (!prep.snapshot && existsSync(snapFlag(name))) { prep.entryRefused = readFileSync(snapFlag(name), 'utf8'); prep.snapshot = oracleSnapshot(prep.path); }
  if (!prep.snapshot) {
    try { tr = translateCom(prep.com, prep.entry, { count, structured, name, volatile, platform: prep.platform }); } catch (e) {
      if (!(e instanceof Refused) || process.env.RC_NOSNAP) throw e;
      prep.entryRefused = e.message;
      prep.snapshot = oracleSnapshot(prep.path);
    }
  }
  if (!tr) {
    const sn = prep.snapshot;
    const state = { reg: sn.reg, regHi: sn.regHi, seg: sn.seg, eip: sn.eip, flags: sn.flags, ftop: sn.fpu.ftop };
    // A handler the program installed before the snapshot. The timer's (INT 8) in its own code
    // segment is translated with it and its ticks delivered (x86c.mjs `irq`); the keyboard's (9) and
    // the BIOS's hook (1Ch) are not modelled yet.
    const vec = (v, mem) => ({ off: mem[v * 4] | (mem[v * 4 + 1] << 8), seg: mem[v * 4 + 2] | (mem[v * 4 + 3] << 8) });
    let irq = null;
    for (const v of [0x08, 0x09, 0x1c]) {
      const now = vec(v, sn.mem), was = vec(v, prep.entry.ivt);
      if (now.off === was.off && now.seg === was.seg) continue;
      if (v === 0x08 && now.seg === sn.seg[1]) { irq = { off: now.off }; continue; }
      throw new Refused(`installs an interrupt handler (vector ${v.toString(16)}h${v === 0x08 ? ` outside its code segment, at ${now.seg.toString(16)}:${now.off.toString(16)}` : ''}): not delivered to recompiled code`);
    }
    if (sn.mode !== 0x13 || sn.planar) throw new Refused(`snapshot in video mode ${sn.mode.toString(16)}h${sn.planar ? ' (planar)' : ''}: only mode 13h is modelled`);
    let volValues = existsSync(valFile(name)) ? JSON.parse(readFileSync(valFile(name), 'utf8')) : null;
    for (;;) {
      try { tr = translateCom(prep.com, state, { count, structured, name, volatile, platform: prep.platform, snapshot: sn, irq, volValues }); break; } catch (e) {
        const need = e instanceof Refused && /displacement is rewritten at ([0-9a-f]{4})/.exec(e.message);
        if (!need || (volValues && volValues[parseInt(need[1], 16)])) throw e;
        const want = [...new Set([...Object.keys(volValues ?? {}).map(Number), ...[...volatile].filter((a) => a === parseInt(need[1], 16))])];
        volValues = volatileValues(name, prep.path, want);
      }
    }
    tr.snapshot = sn.count; tr.entryRefused = prep.entryRefused;
    // What the oracle needs to deliver the ticks where the C takes them.
    if (tr.irqPoints) tr.irq = { cs: sn.seg[1], points: tr.irqPoints, from: sn.count };
  }
  const ms = performance.now() - t0;
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(join(OUT, '.gitignore'))) writeFileSync(join(OUT, '.gitignore'), '*\n');
  const file = `${name}${count ? '' : '-nc'}${structured ? '' : '-goto'}${tag}.c`;
  writeFileSync(join(OUT, file), tr.c);
  writeFileSync(join(OUT, 'rc.h'), readFileSync(join(HERE, 'rc.h')));
  return { tr, file, ms };
}

/** The addresses a guard reported ("self-modified code at XXXX"). */
export const guardHits = (text) => [...text.matchAll(/self-modified code at ([0-9a-f]{4})/g)].map((x) => parseInt(x[1], 16));
