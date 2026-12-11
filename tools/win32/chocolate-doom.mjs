// chocolate-doom.mjs — Chocolate Doom 3.1.0's 32-bit Windows build on MIRAGE-WIN32, held to DOS DOOM 1.9 on
// MIRAGE: the same shareware DOOM1.WAD, the same demo, frame for frame.
//
//   node tools/win32/chocolate-doom.mjs              the test: -timedemo demo1 to its end; its tic count must be
//                                                    vanilla's, every frame the DOS one of the same tic
//                                                    (tools/win32/chocolate-doom-frames.json), the sound
//                                                    effects heard, the music's notes DOS DOOM's (its OPL
//                                                    on MIRAGE's), the start under START_MAX instructions
//   node tools/win32/chocolate-doom.mjs --capture    the DOS frames and notes recorded into that file (DOS
//                                                    DOOM.EXE -timedemo demo1 on MIRAGE's DOS; the notes from
//                                                    the repository's shareware zip with SB music)
//   --opl=FILE   Chocolate Doom's OPL registers written, as JSON
//   node tools/win32/chocolate-doom.mjs --dos        both run now and compared, nothing read or written
//   --frames=N   only the first N frames compared (the tic count not checked)
//   --shots=DIR  the frames named by --at=1,200,... as PNGs, both games' side by side when --dos
//
// The files are local-only (games/chocolate-doom/win32: the program, SDL2 and its DLLs; games/DOOM: DOS DOOM
// 1.9 shareware and DOOM1.WAD); without them the test is skipped with a note.
//
// What is compared: the 320x200 game view before any scaling. Chocolate Doom converts its 8-bit screen to
// 32 bits (its palette PLAYPAL's bytes with the low two bits cleared) and streams that into a Direct3D 9
// texture (SDL 2's renderer: UpdateTexture) before scaling it to the window -- each such texture written is
// one frame, read here. DOS DOOM writes its frame into a page of Mode Y and shows it by the CRTC's start
// address; each new start address is one frame, read as the page drives the screen (src/video.js), its DAC
// 6-bit. Both are compared as 6-bit RGB (FNV-1a of every pixel's three components). Under -timedemo each frame
// is one tic in both; the frames before the demo's first (the screen wipe, whose count depends on the clock)
// are skipped: the comparison starts at the first frame both have, and from there must be the same sequence
// but for the two frames KNOWN names (below).
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdirSync } from 'fs';
import { hubPath } from '../oasis-hub.mjs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CD = join(ROOT, 'games/chocolate-doom/win32'), DOS = join(ROOT, 'games/DOOM');
const BASE = join(ROOT, 'tools/win32/chocolate-doom-frames.json');
const opt = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? true]; }));
const LIMIT = Number(opt.frames) || Infinity;
const AT = new Set(String(opt.at || '').split(',').filter(Boolean).map(Number));
const keep = (k) => AT.has(k) || (opt.dos && k <= LIMIT && LIMIT < 400);   // --dos with few frames: all kept, the first difference shown
// Two of the reference's frames differ from Chocolate Doom's by one short span segment on row 84 (6 pixels shifted
// about 2 to the side): DOS DOOM draws its spans in assembly, Chocolate Doom in C; the other 5024 are the same.
const KNOWN = new Set([273, 2329]);
const VANILLA_TICS = 5026;
const START_MAX = 0.4e9;                         // instructions before the first frame: ~0.15 G (1.09 G with the mixer at 44100 Hz)
const MUSIC_NOTES = 2000;                         // DOS DOOM's first notes kept; Chocolate Doom's timedemo, shorter, plays ~1100                        // DOS DOOM 1.9's "timed 5026 gametics" for demo1 of DOOM1.WAD

/** FNV-1a over the 6-bit RGB of `n` pixels, `px(i)` giving each [r, g, b] (0-63). */
const hash6 = (n, px) => { let h = 0x811c9dc5; for (let i = 0; i < n; i++) for (const c of px(i)) h = Math.imul(h ^ c, 16777619); return (h >>> 0).toString(16).padStart(8, '0'); };

/**
 * Chocolate Doom with `args`, until it ends (or `frames` frames): { out (its stdout), frames (hashes),
 * rgb (the frames of AT, 6-bit RGB), sound (the mean absolute sample of what DirectSound played), cycles }.
 */
export async function runChocolate(args, { frames = Infinity, cfg = '', ext = readFileSync(hubPath('oasis/files/chocolate-doom.cfg'), 'utf8') } = {}) {
  const { Machine } = await import('../../src/machine.js'), { installLinux } = await import('../../src/linux.js');
  const { installBIOS } = await import('../../src/bios.js'), { loadPE, win32Memory } = await import('../../src/win32/index.js');
  const { win32Apis } = await import('../../src/win32/api.js'), { traceBackend } = await import('../../src/hle/trace.js');
  const files = {};
  for (const n of readdirSync(CD)) if (statSync(join(CD, n)).isFile()) files[n] = new Uint8Array(readFileSync(join(CD, n)));
  files['DOOM1.WAD'] = new Uint8Array(readFileSync(join(DOS, 'DOOM1.WAD')));
  if (cfg) files['default.cfg'] = new TextEncoder().encode(cfg);
  if (ext) files['chocolate-doom.cfg'] = new TextEncoder().encode(ext);   // the image's: its mixer at the sound effects' rate
  const exe = files['chocolate-doom.exe'];
  const mc = new Machine({ memSize: win32Memory(exe, 256), cpu: '686' });
  installBIOS(mc);
  let out = '';
  const lx = installLinux(mc, { onOutput: (fd, b) => { out += Buffer.from(b).toString('latin1'); } });
  lx.epoch = 946684800;
  const backend = traceBackend(), hashes = [], rgb = new Map();
  let tex = null, first = 0;                         // first: the instructions run before the first frame (the start)
  backend.textureCapture = (info, bytes) => {
    if (info.w !== 320 || info.h !== 200 || hashes.length >= frames) return;
    if (tex === null) { tex = info.texture; first = mc.cpu.cycles; }
    if (info.texture !== tex) return;                // the same frame again: the staging texture's lock
    const px = (i) => [bytes[4 * i + 2] >> 2, bytes[4 * i + 1] >> 2, bytes[4 * i] >> 2];   // B, G, R, X
    hashes.push(hash6(64000, px));
    if (keep(hashes.length)) rgb.set(hashes.length, Uint8Array.from({ length: 192000 }, (_, k) => px(k / 3 | 0)[k % 3]));
  };
  // The music: Chocolate Doom's OPL driver for Windows writes the AdLib's ports (src/win32/ioperm.js), each
  // register written kept; the chip's output rendered (src/audio.js present, never pulled) and measured here.
  const { installAudio } = await import('../../src/audio.js');
  installAudio(mc);
  mc.wallClockMs = () => lx.mono() * 1000;           // the chip's clock the program's, as a page's wall clock is both
  const opl = [], reg = {};
  for (const port of [0x388, 0x389]) { const h = mc.portWrite[port]; mc.portWrite[port] = (p, sz, v) => { if (p === 0x388) reg.i = v & 0xff; else opl.push(reg.i, v & 0xff); h(p, sz, v); }; }
  const apis = win32Apis({ files });
  loadPE(lx, mc.mem, mc.cpu, exe, { path: 'C:\\chocolate-doom.exe', args: args.join(' '), apis, backend });
  let energy = 0, samples = 0, music = 0, mSamples = 0;
  const drain = () => {
    if (mc.dsp) { const { samples: s } = mc.dsp.drain(); for (const v of s) energy += Math.abs(v); samples += s.length; }
    mc.opl.render(); const { samples: m } = mc.opl.drain(); for (const v of m) music += Math.abs(v); mSamples += m.length;
  };
  while (!lx.done && hashes.length < frames && mc.cpu.cycles < 3e10) { mc.runSlice(200000); drain(); }
  const cycles = mc.cpu.cycles;
  mc.rec.reset();                                    // one machine per process at a time (its blocks freed)
  return { out, frames: hashes, rgb, sound: samples ? energy / samples : 0, music: mSamples ? music / mSamples : 0, opl, cycles, first, done: lx.done, status: lx.status, fault: lx.signal ? lx.faultInfo : null };
}

/** DOS DOOM 1.9 with `args` on MIRAGE's DOS: { out (the text screen at the end), frames (hashes), rgb }. */
export async function runDos(args, { frames = Infinity } = {}) {
  const { openEntry } = await import('../compat-entry.mjs');
  const run = await openEntry({ dir: 'DOOM', exe: 'DOOM.EXE', args: args.join(' ') }), { mc } = run;
  const hashes = [], rgb = new Map();
  // A frame is shown when the CRTC's start address changes (DOOM's I_FinishUpdate): read then, at that write,
  // before the program goes on to the next frame's palette.
  let start = null;
  const grab = () => {
    const s = mc.vga.startAddr();
    if (s === start || mc.mem.r8(0x449) !== 0x13) return;
    start = s;
    const f = run.frame(); if (f.W !== 320 || f.H !== 200 || hashes.length >= frames) return;
    const px = (i) => [Math.round(f.rgb[3 * i] * 63 / 255), Math.round(f.rgb[3 * i + 1] * 63 / 255), Math.round(f.rgb[3 * i + 2] * 63 / 255)];
    hashes.push(hash6(64000, px));
    if (keep(hashes.length)) rgb.set(hashes.length, Uint8Array.from({ length: 192000 }, (_, k) => px(k / 3 | 0)[k % 3]));
  };
  for (const port of [0x3d4, 0x3d5]) { const h = mc.portWrite[port]; mc.portWrite[port] = (p, sz, v) => { h(p, sz, v); grab(); }; }
  for (let t = 10; !run.stopped() && hashes.length < frames && t < 4000; t += 10) run.runTo(t);
  let out = '';
  for (let r = 0; r < 25; r++) { let l = ''; for (let c = 0; c < 80; c++) { const ch = mc.mem.u8[0xb8000 + 2 * (r * 80 + c)]; l += ch >= 32 && ch < 127 ? String.fromCharCode(ch) : ' '; } out += l.trimEnd() + '\n'; }
  mc.rec.reset();
  return { out, frames: hashes, rgb };
}

/**
 * The notes an OPL register stream (index, value, index, value...) starts: each key-on's block and F-number,
 * (block << 8 | fnum) -- what DOOM's GENMIDI and the song make of each note, whichever channel plays it.
 */
export function keyOns(regs) {
  const fl = new Array(9).fill(0), on = new Array(9).fill(false), out = [];
  for (let i = 0; i + 1 < regs.length; i += 2) {
    const r = regs[i], v = regs[i + 1];
    if (r >= 0xa0 && r <= 0xa8) fl[r - 0xa0] = v;
    else if (r >= 0xb0 && r <= 0xb8) { const c = r - 0xb0, k = !!(v & 0x20); if (k && !on[c]) out.push(((v & 0x1f) << 8) | fl[c]); on[c] = k; }
  }
  return out;
}

/** DOS DOOM 1.9 shareware (the repository's zip) with SB music, -timedemo demo1: the OPL registers it wrote. */
export async function runDosMusic() {
  const { openEntry } = await import('../compat-entry.mjs');
  const run = await openEntry({ zip: 'examples/games/doom19s.zip', add: ['examples/games/doom/DEFAULT.CFG'], exe: 'DOOM.EXE', args: '-timedemo demo1' }), { mc } = run;
  const regs = [], reg = {};
  for (const port of [0x388, 0x389]) { const h = mc.portWrite[port]; mc.portWrite[port] = (p, sz, v) => { if (p === 0x388) reg.i = v & 0xff; else regs.push(reg.i, v & 0xff); h(p, sz, v); }; }
  for (let t = 10; !run.stopped() && t < 4000; t += 10) run.runTo(t);
  return regs;
}

/**
 * How `a` lines up with `b` (the reference): of the offsets at which a frame of one is a frame of the other, the
 * one with the longest run of equal frames from there -- a frame repeated (the demo's first tics, the player
 * still) would otherwise line the two up a few tics apart. { from (in a), at (in b), same (frames equal from
 * there), bad (a's first different one after them, -1 when none) }.
 */
export function align(a, b) {
  const at = new Map(); b.forEach((h, i) => { if (!at.has(h)) at.set(h, []); at.get(h).push(i); });
  let best = { from: -1, at: -1, same: 0 };
  const tried = new Set();
  for (let i = 0; i < a.length; i++) for (const j of at.get(a[i]) || []) {
    if (tried.has(j - i)) continue; tried.add(j - i);
    let k = 0; while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
    if (k > best.same) best = { from: i, at: j, same: k };
  }
  const end = best.from + best.same, diff = [];
  for (let i = best.from; best.from >= 0 && i < a.length && i - best.from + best.at < b.length; i++) if (a[i] !== b[i - best.from + best.at]) diff.push(i);
  return { ...best, diff, bad: best.from >= 0 && end < a.length && best.at + best.same < b.length ? end : -1 };
}

const ticsOf = (s) => { const m = /timed (\d+) gametics in (\d+) realtics/.exec(s); return m ? { tics: +m[1], realtics: +m[2] } : null; };

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!existsSync(join(CD, 'chocolate-doom.exe')) || !existsSync(join(DOS, 'DOOM1.WAD')) || !existsSync(join(DOS, 'DOOM.EXE'))) {
    console.log('chocolate-doom: skipped (games/chocolate-doom/win32 or games/DOOM not here: local-only files)'); process.exit(0);
  }
  const args = ['-iwad', 'DOOM1.WAD', '-timedemo', 'demo1'];
  const writePng = async (name, rgb6) => { const { writePNG } = await import('../frame.mjs'); mkdirSync(opt.shots, { recursive: true }); writePNG(join(opt.shots, name), rgb6.map((v) => (v << 2) | (v >> 4)), 320, 200, 1); };
  if (opt.capture || opt.dos) {
    const d = await runDos(['-timedemo', 'demo1'], { frames: LIMIT }), t = ticsOf(d.out);
    console.log(`DOS DOOM: ${d.frames.length} frames, ${t ? `timed ${t.tics} gametics` : 'no timedemo line'}`);
    if (opt.shots) for (const [k, v] of d.rgb) await writePng(`dos-${k}.png`, v);
    if (opt.capture) {
      const notes = keyOns(await runDosMusic()).slice(0, MUSIC_NOTES);
      writeFileSync(BASE, JSON.stringify({ about: 'DOS DOOM 1.9 -timedemo demo1 (DOOM1.WAD) on MIRAGE: each frame shown, FNV-1a of its 6-bit RGB; the first notes its music keyed on the OPL, block << 8 | F-number (tools/win32/chocolate-doom.mjs)', tics: t && t.tics, frames: d.frames.join(''), notes: notes.map((v) => v.toString(16).padStart(4, '0')).join('') }) + '\n');
      console.log(`-> ${BASE} (${notes.length} notes)`); process.exit(0);
    }
    opt.ref = d.frames; opt.refRgb = d.rgb;
  }
  const ref = opt.ref || (JSON.parse(readFileSync(BASE, 'utf8')).frames.match(/.{8}/g));
  const T0 = Date.now(), c = await runChocolate(args, { frames: LIMIT }), t = ticsOf(c.out), secs = (Date.now() - T0) / 1000;
  if (opt.shots) for (const [k, v] of c.rgb) await writePng(`chocolate-${k}.png`, v);
  const al = align(c.frames, ref);
  const n = c.frames.length - al.from;
  const ok = [];
  console.log(`Chocolate Doom: ${c.frames.length} frames in ${(c.cycles / 1e9).toFixed(2)} G instructions (${(c.cycles / Math.max(1, c.frames.length) / 1e6).toFixed(2)} M a frame; ${secs.toFixed(0)} s here)${t ? `, timed ${t.tics} gametics in ${t.realtics} realtics` : ''}`);
  if (al.diff.length) console.log(`frames different at that offset: ${al.diff.length} (${al.diff.slice(0, 30).map((i) => `${i + 1}=ref ${i - al.from + al.at + 1}: ${c.frames[i]}`).join(', ')}${al.diff.length > 30 ? ' ...' : ''})`);
  const over = al.from < 0 ? 0 : Math.min(n, ref.length - al.at);
  console.log(`frames: from its ${al.from + 1}th (the reference's ${al.at + 1}th) ${over - al.diff.length} of ${over} the same`);
  for (const bad of opt.refRgb ? al.diff : []) {
    const a = c.rgb.get(bad + 1), b = opt.refRgb.get(bad - al.from + al.at + 1);
    if (!a || !b) continue;
    let n = 0, x0 = 320, y0 = 200, x1 = -1, y1 = -1;
    for (let i = 0; i < 64000; i++) if (a[3 * i] !== b[3 * i] || a[3 * i + 1] !== b[3 * i + 1] || a[3 * i + 2] !== b[3 * i + 2]) { n++; const x = i % 320, y = i / 320 | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    console.log(`  its ${bad + 1}th: ${n} pixels differ, in (${x0},${y0})-(${x1},${y1})`);
    if (n < 40) for (let i = 0; i < 64000; i++) if (a[3 * i] !== b[3 * i] || a[3 * i + 1] !== b[3 * i + 1] || a[3 * i + 2] !== b[3 * i + 2]) console.log(`    (${i % 320},${i / 320 | 0}) ${a.slice(3 * i, 3 * i + 3).join('/')} ref ${b.slice(3 * i, 3 * i + 3).join('/')}`);
    if (opt.shots) { await writePng(`bad-${bad + 1}-chocolate.png`, a); await writePng(`bad-${bad + 1}-dos.png`, b); }
  }
  const odd = al.diff.filter((i) => !KNOWN.has(i - al.from + al.at + 1));
  if (al.diff.length) console.log(`  ${al.diff.length - odd.length} known (DOS DOOM's assembly spans), ${odd.length} not`);
  ok.push(al.from >= 0 && al.same > 0 && odd.length === 0 && al.from < 100);   // the demo starts within its first frames
  if (LIMIT === Infinity) { ok.push(!!t && t.tics === VANILLA_TICS); console.log(`tic count: ${t ? t.tics : 'none'} (vanilla ${VANILLA_TICS})`); }
  // The start: SDL resamples every sound effect in x86 to the mixer's rate before the first frame -- at 44100 Hz
  // about a billion instructions; at theirs (11025 Hz, chocolate-doom.cfg) none of that.
  console.log(`start: ${(c.first / 1e9).toFixed(3)} G instructions before the first frame`); ok.push(c.first > 0 && c.first < START_MAX);
  console.log(`sound: mean level ${c.sound.toFixed(1)}`); ok.push(c.sound > 1);
  // The music: its notes those DOS DOOM keyed, in the same order, as far as the shorter of the two goes.
  const base = JSON.parse(readFileSync(BASE, 'utf8')), refNotes = (base.notes || '').match(/.{4}/g) || [], notes = keyOns(c.opl);
  const m = Math.min(notes.length, refNotes.length); let same = 0; while (same < m && notes[same] === parseInt(refNotes[same], 16)) same++;
  console.log(`music: ${c.opl.length / 2} OPL registers written, ${notes.length} notes, the first ${same} of ${m} DOS DOOM's; mean level ${c.music.toFixed(1)}`);
  if (LIMIT === Infinity) ok.push(c.music > 1 && notes.length >= 500 && same === m);
  if (opt.opl) writeFileSync(opt.opl, JSON.stringify(c.opl));
  if (c.fault) console.log('fault', c.fault);
  console.log(ok.every(Boolean) ? 'chocolate-doom: ok' : 'chocolate-doom: FAIL');
  process.exit(ok.every(Boolean) ? 0 : 1);
}
