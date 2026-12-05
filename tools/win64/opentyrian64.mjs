// opentyrian64.mjs — OpenTyrian v2.1.20221123's 64-bit Windows build (MSVC's, its SDL2.dll x86-64) on MIRAGE-WIN64,
// held to its 32-bit build: the frames of tools/win32/opentyrian-frames.json (tools/win32/opentyrian.mjs), frame
// for frame, the same keys at the same frames, sound heard.
//
//   node tools/win64/opentyrian64.mjs             the test
//   --frames=N   only the first N frames
//   --engine=interp   cpu64's interpreter (default: its recompiler)
//   --shots=DIR  every --every=N'th frame (default 50) as a PNG, and those --at=1,200,... names
//
// The files are local-only (games/opentyrian/win64, games/tyrian21/tyrian21); without them the test is skipped.
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { OT, DATA, SCRIPT, tyrianFiles, tyrianCapture, shots } from '../win32/opentyrian.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = join(ROOT, 'tools/win32/opentyrian-frames.json');

/** OpenTyrian's 64-bit build: { out, err, frames (hashes), rgb, sound, instret, ended }. */
export async function runTyrian64({ frames = SCRIPT.frames, keep, keys, engine = 'rec' } = {}) {
  const { Machine } = await import('../../src/machine.js'), { installLinux } = await import('../../src/linux.js');
  const { installBIOS } = await import('../../src/bios.js'), { loadPE64 } = await import('../../src/win64/index.js');
  const { win32Apis } = await import('../../src/win32/api.js'), { traceBackend } = await import('../../src/hle/trace.js');
  const files = tyrianFiles(64);
  const mc = new Machine({ memSize: 256 << 20, cpu: '686' });
  installBIOS(mc);
  let out = '', err = '';
  const lx = installLinux(mc, { onOutput: (fd, b) => { const s = Buffer.from(b).toString('latin1'); if (fd === 2) err += s; else out += s; } });
  lx.epoch = 946684800;
  const backend = traceBackend(), cap = tyrianCapture({ frames, keep, keys });
  backend.textureCapture = cap.capture;
  const apis = win32Apis({ files });
  const p = loadPE64(lx, mc, files['opentyrian.exe'], { path: 'C:\\opentyrian.exe', args: '', apis, backend, engine });
  let energy = 0, samples = 0, ended = 'limit';
  const drain = () => { if (!mc.dsp) return; const { samples: s } = mc.dsp.drain(); for (const v of s) energy += Math.abs(v); samples += s.length; };
  while (!lx.done && cap.hashes.length < frames && p.cpu.instret < 6e10) { cap.press(apis.input); ended = p.run(2e6); drain(); }
  return { out, err, frames: cap.hashes, rgb: cap.rgb, sound: samples ? energy / samples : 0, instret: p.cpu.instret, ended };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opt = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? true]; }));
  if (!existsSync(join(OT(64), 'opentyrian.exe')) || !existsSync(join(DATA, 'tyrian1.lvl'))) {
    console.log('opentyrian64: skipped (games/opentyrian/win64 or games/tyrian21/tyrian21 not here: local-only files)'); process.exit(0);
  }
  const N = Number(opt.frames) || SCRIPT.frames, every = Number(opt.every) || 50;
  const AT = new Set(String(opt.at || '').split(',').filter(Boolean).map(Number));
  const keep = (k) => !!opt.shots && (AT.has(k) || k % every === 0);
  const T0 = Date.now(), r = await runTyrian64({ frames: N, keep, engine: opt.engine || 'rec' });
  console.log(`OpenTyrian x64: ${r.frames.length} frames in ${(r.instret / 1e9).toFixed(2)} G instructions (${((Date.now() - T0) / 1000).toFixed(0)} s here), ${r.ended}; sound ${r.sound.toFixed(1)}`);
  if (r.err.trim()) console.log(r.err.trim().split('\n').filter((l) => !/GetProcAddress|LoadLibrary/.test(l)).slice(-6).join('\n'));
  if (opt.shots) await shots(opt.shots, r.rgb, 'x64');
  const ref = existsSync(BASE) ? JSON.parse(readFileSync(BASE, 'utf8')).frames.match(/.{8}/g) : [];
  const n = Math.min(N, ref.length), diff = [];
  for (let i = 0; i < n; i++) if (r.frames[i] !== ref[i]) diff.push(i + 1);
  console.log(`frames: ${n - diff.length} of ${n} the 32-bit build's${diff.length ? `; the first that differ: ${diff.slice(0, 8).join(', ')}` : ''}`);
  const ok = [r.frames.length === N, n === N, diff.length === 0, r.sound > 1, /loaded demo 'demo.1'/.test(r.out)];
  console.log(ok.every(Boolean) ? 'opentyrian64: ok' : `opentyrian64: FAIL (${ok.map(Number).join('')})`);
  process.exit(ok.every(Boolean) ? 0 : 1);
}
