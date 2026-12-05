// opentyrian.mjs — OpenTyrian v2.1.20221123's Windows build with Tyrian 2.1's freeware data, its SDL2.dll run in
// x86 (no machine.hle): a regression of MIRAGE-WIN32, and the reference the x64 build is held to
// (tools/win64/opentyrian64.mjs).
//
//   node tools/win32/opentyrian.mjs               the test: frame for frame against tools/win32/opentyrian-frames.json
//   --capture    that file written from this run
//   --frames=N   only the first N frames (default: the script's length)
//   --shots=DIR  every --every=N'th frame (default 50) as a PNG, and those --at=1,200,... names
//
// The files are local-only (games/opentyrian/win32: the program, SDL2.dll, SDL2_net.dll; games/tyrian21/tyrian21:
// Tyrian 2.1's data); without them the test is skipped with a note. Both sets are put at the root of C:.
//
// What is compared: the game screen, 320x200 doubled by OpenTyrian's scaler to 640x400 and converted to 32 bits, streamed
// into a Direct3D 9 texture (SDL 2's renderer) before stretching it to the window -- each texture written is one frame, hashed as 6-bit RGB
// (as tools/win32/chocolate-doom.mjs does). Keys are pressed at frame numbers, not at times, so that a build that
// takes another number of instructions per frame (the x64 one) sees them at the same point of the game.
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const OT = (bits) => join(ROOT, `games/opentyrian/win${bits}`);
export const DATA = join(ROOT, 'games/tyrian21/tyrian21');
const BASE = join(ROOT, 'tools/win32/opentyrian-frames.json');

/** The script: keys by PC scancode (set 1), pressed at a frame and let go a few frames later (none needed: the game
 * goes from its title to a demo by itself, with no configuration file). */
export const SCRIPT = { frames: 1200, keys: [] };   // the title (fading in by its 100th), then demo.1 played (from about the 300th)

const hash6 = (n, px) => { let h = 0x811c9dc5; for (let i = 0; i < n; i++) for (const c of px(i)) h = Math.imul(h ^ c, 16777619); return (h >>> 0).toString(16).padStart(8, '0'); };

/** The files of the program's disk: the build's and the data, at the root. */
export function tyrianFiles(bits) {
  const files = {};
  for (const d of [DATA, OT(bits)]) for (const n of readdirSync(d)) if (statSync(join(d, n)).isFile()) files[n] = new Uint8Array(readFileSync(join(d, n)));
  return files;
}

/** Hooks one run needs, either width: the frames hashed, kept (`keep(k)`), the keys pressed by frame. */
export function tyrianCapture({ frames, keep = () => false, keys = SCRIPT.keys }) {
  const hashes = [], rgb = new Map(), pending = keys.flatMap((k) => [{ at: k.at, down: true, scan: k.scan, ext: !!k.ext }, { at: k.at + (k.hold || 3), down: false, scan: k.scan, ext: !!k.ext }]).sort((a, b) => a.at - b.at);
  let tex = null;
  const capture = (info, bytes) => {
    if (info.w !== 640 || info.h !== 400 || hashes.length >= frames) return;
    if (tex === null) tex = info.texture;
    if (info.texture !== tex) return;
    const px = (i) => [bytes[4 * i + 2] >> 2, bytes[4 * i + 1] >> 2, bytes[4 * i] >> 2];   // B, G, R, X
    hashes.push(hash6(256000, px));
    if (keep(hashes.length)) rgb.set(hashes.length, Uint8Array.from({ length: 768000 }, (_, k) => px(k / 3 | 0)[k % 3]));
  };
  const press = (input) => { while (pending.length && hashes.length >= pending[0].at) { const k = pending.shift(); input.key(k.down, k.scan, k.ext); } };
  return { hashes, rgb, capture, press };
}

/** OpenTyrian's 32-bit build: { out, frames (hashes), rgb, sound (mean absolute sample), cycles, done }. */
export async function runTyrian({ frames = SCRIPT.frames, keep, keys } = {}) {
  const { Machine } = await import('../../src/machine.js'), { installLinux } = await import('../../src/linux.js');
  const { installBIOS } = await import('../../src/bios.js'), { loadPE, win32Memory } = await import('../../src/win32/index.js');
  const { win32Apis } = await import('../../src/win32/api.js'), { traceBackend } = await import('../../src/hle/trace.js');
  const files = tyrianFiles(32), exe = files['opentyrian.exe'];
  const mc = new Machine({ memSize: win32Memory(exe, 128), cpu: 'pentium4' });
  installBIOS(mc);
  let out = '';
  const lx = installLinux(mc, { onOutput: (fd, b) => { out += Buffer.from(b).toString('latin1'); } });
  lx.epoch = 946684800;
  const backend = traceBackend(), cap = tyrianCapture({ frames, keep, keys });
  backend.textureCapture = cap.capture;
  const apis = win32Apis({ files });
  loadPE(lx, mc.mem, mc.cpu, exe, { path: 'C:\\opentyrian.exe', args: '', apis, backend });
  let energy = 0, samples = 0;
  const drain = () => { if (!mc.dsp) return; const { samples: s } = mc.dsp.drain(); for (const v of s) energy += Math.abs(v); samples += s.length; };
  while (!lx.done && cap.hashes.length < frames && mc.cpu.cycles < 4e10) { cap.press(apis.input); mc.runSlice(200000); drain(); }
  const cycles = mc.cpu.cycles;
  mc.rec.reset();                                    // one machine per process at a time
  return { out, frames: cap.hashes, rgb: cap.rgb, sound: samples ? energy / samples : 0, cycles, done: lx.done };
}

export async function shots(dir, rgb, prefix) {
  const { writePNG } = await import('../frame.mjs');
  mkdirSync(dir, { recursive: true });
  for (const [k, p] of rgb) writePNG(join(dir, `${prefix}-${String(k).padStart(5, '0')}.png`), p, 640, 400, 1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opt = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? true]; }));
  if (!existsSync(join(OT(32), 'opentyrian.exe')) || !existsSync(join(DATA, 'tyrian1.lvl'))) {
    console.log('opentyrian: skipped (games/opentyrian/win32 or games/tyrian21/tyrian21 not here: local-only files)'); process.exit(0);
  }
  const N = Number(opt.frames) || SCRIPT.frames, every = Number(opt.every) || 50;
  const AT = new Set(String(opt.at || '').split(',').filter(Boolean).map(Number));
  const keep = (k) => !!opt.shots && (AT.has(k) || k % every === 0);
  const T0 = Date.now(), r = await runTyrian({ frames: N, keep });
  console.log(`OpenTyrian x86: ${r.frames.length} frames in ${(r.cycles / 1e9).toFixed(2)} G instructions (${((Date.now() - T0) / 1000).toFixed(0)} s here), ${r.done ? 'ended' : 'running'}; sound ${r.sound.toFixed(1)}`);
  if (opt.shots) await shots(opt.shots, r.rgb, 'x86');
  if (opt.capture) { writeFileSync(BASE, JSON.stringify({ frames: r.frames.join('') }) + '\n'); console.log(`written ${BASE}`); process.exit(0); }
  const ref = existsSync(BASE) ? JSON.parse(readFileSync(BASE, 'utf8')).frames.match(/.{8}/g) : [];
  const n = Math.min(N, ref.length), diff = [];
  for (let i = 0; i < n; i++) if (r.frames[i] !== ref[i]) diff.push(i + 1);
  console.log(`frames: ${n - diff.length} of ${n} the same${diff.length ? `; the first that differ: ${diff.slice(0, 8).join(', ')}` : ''}`);
  const ok = [r.frames.length === N, n === N, diff.length === 0, r.sound > 1, /loaded demo 'demo.1'/.test(r.out)];
  console.log(ok.every(Boolean) ? 'opentyrian: ok' : `opentyrian: FAIL (${ok.map(Number).join('')})`);
  process.exit(ok.every(Boolean) ? 0 : 1);
}
