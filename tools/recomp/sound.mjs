// sound.mjs — the translated program's SOUND held to MIRAGE's, in two steps:
//   1. the writes: every write to a sound port (61h, 42h, channel 2's control words at 43h, the OPL's
//      388h-38Bh, 220h-223h, 228h-229h) with the instruction count it came at, from the C (rc_sound.h
//      RC_SNDLOG) and from MIRAGE run exactly to the same count (oracle.mjs RC_SNDLOG): the same list;
//   2. the samples: MIRAGE's own devices -- src/bios.js's port B and channel 2, src/opl.js, and
//      src/audio.js's pull() mixing them with the speaker's timeline -- driven by MIRAGE's list at its
//      counts, the OPL rendered where the C rendered it and pull() called at the C's frames, against
//      what the C made of its own list: the OPL's samples (49716 Hz, 16-bit stereo, RC_OPLRAW) and the
//      mix (44100 Hz, float stereo, RC_MIXRAW), sample for sample.
// 3. PRISM's build of the same C (run.mjs, an intro): what its sound made, counted and hashed (rc_sound.h
//    rc_oplHash, rc_spkHash), the native build's to the bit -- its rendering is at the same moments.
// It also writes tools/recomp/out/<name>.wav, the C's mix (rc_sdl.c --wav), for a person to listen to.
//
//   node tools/recomp/sound.mjs <intro | game> [--frames=264] [--no-prism]
import { spawnSync } from 'child_process';
import { readFileSync, rmSync, existsSync } from 'fs';
import { join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { HERE, OUT, prepare, loadKeys } from './common.mjs';
import { buildNative, IDLE_KEY } from './native.mjs';
import { GAMES, prepareGame, buildGameNative, oracleIrq, gameKeys } from './game.mjs';

const ORACLE = join(HERE, 'oracle.mjs');
const parseLog = (s) => s.trim().split('\n').filter(Boolean).map((l) => { const [c, p, v] = l.split(' '); return [+c, parseInt(p, 16), parseInt(v, 16)]; });

/** MIRAGE's devices on a list of writes (port 0: a rendering of the OPL), src/audio.js pull() at `at` (counts):
 *  { opl: the OPL's samples (Int16Array, interleaved), mix: pull()'s output (Float32Array, interleaved) }. */
async function reference(log, at, rate = 44100) {
  const { Machine } = await import('../../src/machine.js');
  const { installBIOS } = await import('../../src/bios.js');
  const { installAudio } = await import('../../src/audio.js');
  const mc = new Machine({ memSize: 1 << 20 });
  mc.timerAuto = false;
  installBIOS(mc);
  const audio = installAudio(mc);
  const opl = mc.opl, oplOut = [], mix = [];
  const drain = opl.drain;
  opl.drain = () => { const d = drain(); for (const v of d.samples) oplOut.push(v); return d; };
  // (stable: the list's own order kept at one count; a pull after the writes at its count)
  const events = [...log.map(([c, p, v]) => ({ c, p, v })), ...at.map((c) => ({ c, pull: true }))].sort((a, b) => a.c - b.c || (a.pull ? 1 : 0) - (b.pull ? 1 : 0));
  for (const e of events) {
    mc.cpu.cycles = e.c;
    if (e.pull) { for (const v of audio.pull(rate)) mix.push(v); continue; }
    if (e.p === 0) { opl.render(); continue; }
    const h = mc.portWrite[e.p];
    if (h) h(e.p, 1, e.v);
  }
  opl.render(); for (const v of opl.pcm) oplOut.push(v);
  return { opl: Int16Array.from(oplOut), mix: Float32Array.from(mix) };
}

export async function soundCheck(name, { frames = 264, prism = true } = {}) {
  let exe, path, irq = null, keys = null, game = null;
  if (GAMES[name]) {
    const prep = await prepareGame(name, gameKeys(name));
    ({ exe } = buildGameNative(prep));
    path = prep.path; irq = oracleIrq(prep.irq); keys = prep.keys; game = { dir: prep.game.dir, video: prep.game.video };
  } else {
    const prep = await prepare(name), kf = join(HERE, 'keys', `${name}.json`);
    if (existsSync(kf)) prep.keys = loadKeys(kf);
    const b = buildNative(name, prep, {});
    exe = b.exe; path = prep.path; irq = b.tr.irq; keys = prep.keys;
  }
  const f = (x) => join(OUT, `${name}.${x}`);
  for (const x of ['clog', 'mlog', 'opl', 'mix']) rmSync(f(x), { force: true });
  const r = spawnSync(exe, [`--frames=${frames}`, `--key=${IDLE_KEY}`, `--wav=${f('wav')}`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 600000,
    env: { ...process.env, RC_SNDLOG: f('clog'), RC_OPLRAW: f('opl'), RC_MIXRAW: f('mix') } });
  const rows = r.stdout.trim().split('\n').filter((l) => /^\d+ [\d.]+ [\d.]+$/.test(l)).map((l) => +l.split(' ')[1]);
  // (the run ends at its last frame: past it the C is given Esc to quit, which MIRAGE's run is not)
  const end = rows.at(-1);
  if (!end) return { name, ok: false, why: `no frames: ${r.stderr.slice(0, 300)}` };
  const call = parseLog(readFileSync(f('clog'), 'utf8')).filter(([c]) => c <= end), clog = call.filter(([, p]) => p);
  // MIRAGE to the same count, its writes logged
  const o = spawnSync(process.execPath, [ORACLE, resolve(path), String(end)], { encoding: 'utf8', maxBuffer: 1 << 26,
    env: { ...process.env, MIRAGE_MAXOPS: '1', MIRAGE_NOREALCHAIN: '1', RC_SNDLOG: f('mlog'), ...(game ? { RC_GAME: JSON.stringify(game) } : {}), ...(irq ? { RC_IRQ: JSON.stringify(irq) } : {}), ...(keys && keys.length ? { RC_KEYS: JSON.stringify(keys) } : {}) } });
  if (o.status !== 0) return { name, ok: false, why: `oracle: ${o.stderr.slice(0, 300)}` };
  const mlog = parseLog(readFileSync(f('mlog'), 'utf8')).filter(([c]) => c <= end);
  let firstLog = -1;
  for (let i = 0; i < Math.max(clog.length, mlog.length); i++) if (String(clog[i]) !== String(mlog[i])) { firstLog = i; break; }
  const devices = { speaker: clog.filter(([, p]) => p === 0x61 || p === 0x42 || p === 0x43).length, opl: clog.filter(([, p]) => p >= 0x388 || p < 0x300 && p >= 0x220).length };
  // the samples
  // MIRAGE's writes, with the C's renderings among them (the moments it rendered at)
  const marks = call.filter(([, p]) => !p);
  const ref = await reference([...mlog, ...marks].sort((a, b) => a[0] - b[0] || (a[1] ? 0 : 1) - (b[1] ? 0 : 1)), rows);
  const cOpl = existsSync(f('opl')) ? new Int16Array(new Uint8Array(readFileSync(f('opl'))).buffer) : new Int16Array(0);
  const cMix = existsSync(f('mix')) ? new Float32Array(new Uint8Array(readFileSync(f('mix'))).buffer) : new Float32Array(0);
  const diff = (a, b) => { let n = 0, first = -1, max = 0; for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = Math.abs((a[i] ?? NaN) - (b[i] ?? NaN)); if (!(d === 0)) { n++; if (first < 0) first = i; if (d > max || Number.isNaN(d)) max = Number.isNaN(d) ? Infinity : Math.max(max, d); } } return { n, first, max }; };
  // (the C's own end renders past the last frame: what it made to there is compared, its whole length to be at least that)
  const dOpl = diff(cOpl.length >= ref.opl.length ? cOpl.subarray(0, ref.opl.length) : cOpl, ref.opl), dMix = diff(cMix.length >= ref.mix.length ? cMix.subarray(0, ref.mix.length) : cMix, ref.mix);
  const nz = (a) => a.reduce((s, x) => s + (x !== 0 ? 1 : 0), 0);
  for (const x of ['clog', 'mlog', 'opl', 'mix']) rmSync(f(x), { force: true });
  const nat = /^sound: .*$/m.exec(r.stderr)?.[0];
  let pr = null;
  if (prism && !GAMES[name]) {
    const p = spawnSync(process.execPath, [join(HERE, 'run.mjs'), name, `--frames=${frames}`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 600000 });
    pr = /^sound: .*$/m.exec(p.stdout)?.[0] ?? `none (${p.stderr.trim().split('\n').pop()})`;
  }
  return { native: nat, prism: pr, name, frames: rows.length, end, writes: clog.length, devices, log: firstLog < 0 ? 'same' : `differ at write ${firstLog}: C ${clog[firstLog]} MIRAGE ${mlog[firstLog]}`,
    opl: { samples: cOpl.length / 2, ref: ref.opl.length / 2, nonzero: nz(cOpl), ...dOpl }, mix: { samples: cMix.length / 2, ref: ref.mix.length / 2, nonzero: nz(cMix), ...dMix },
    ok: firstLog < 0 && dOpl.n === 0 && dMix.n === 0 && (!pr || pr === nat), wav: f('wav') };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
  let ok = true;
  for (const name of args.filter((a) => !a.startsWith('--'))) {
    const r = await soundCheck(name, { frames: +opt('frames', 264), prism: !args.includes('--no-prism') });
    ok = ok && r.ok;
    if (r.why) { console.log(`${name}: ${r.why} !`); continue; }
    console.log(`${name}: ${r.writes} sound writes (speaker ${r.devices.speaker}, OPL ${r.devices.opl}) to instruction ${r.end}, the list ${r.log}; `
      + `OPL ${r.opl.ref} samples (${r.opl.nonzero} not zero) ${r.opl.n ? `${r.opl.n} differ from src/opl.js, the first at ${r.opl.first}` : 'identical to src/opl.js'}${r.opl.samples < r.opl.ref ? ` (C ${r.opl.samples})` : ''}; `
      + `the mix ${r.mix.ref} samples at 44100 Hz (${r.mix.nonzero} not zero) ${r.mix.n ? `${r.mix.n} differ from src/audio.js pull(), the first at ${r.mix.first}` : 'identical to src/audio.js pull()'}${r.mix.samples < r.mix.ref ? ` (C ${r.mix.samples})` : ''}${r.prism ? `; PRISM ${r.prism === r.native ? 'the same as native' : `"${r.prism}", native "${r.native}"`}` : ''}${r.ok ? '' : ' !'}`);
  }
  process.exit(ok ? 0 : 1);
}
