// window.mjs — the native build's WINDOW held to MIRAGE's page: what SDL's renderer shows at a frame
// (rc_sdl.c --window --readback, read back with SDL_RenderReadPixels; SDL_VIDEODRIVER=dummy needs no
// screen) against what src/video.js draws of MIRAGE's machine at the same instruction count
// (oracle.mjs oracleRGB, the page's renderer itself).
//
//   node tools/recomp/window.mjs <game | intro> [--shots=2,10,30] [--keep]
//
// The window is 4:3 (960x720), the picture stretched to it to the nearest pixel: each pixel of the
// window must be the picture's pixel under it -- that of the source row and column its centre falls
// in, or (where SDL's fixed-point stepping rounds the other way) the neighbouring one. Also checked:
// the window is 4:3 whatever the mode's size, and the picture fills it. --keep leaves the PPMs in
// tools/recomp/out/<name>-window (w<frame>.ppm the window, m<frame>.ppm MIRAGE's picture).
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';
import { HERE, OUT, prepare, loadKeys } from './common.mjs';
import { oracleRGB } from './oracle.mjs';
import { GAMES, prepareGame, buildGameNative, oracleIrq, gameKeys } from './game.mjs';
import { buildNative, IDLE_KEY } from './native.mjs';

const readPPM = (file) => {
  const b = readFileSync(file), h = b.toString('latin1', 0, 32).match(/^P6\s+(\d+)\s+(\d+)\s+255\s/);
  return { w: +h[1], h: +h[2], px: b.subarray(h[0].length) };
};

/** One frame: { ok, w, h, exact, near, bad, src } -- window pixels on the source pixel under them, on a neighbour, on neither. */
export function compareWindow(win, rgba, sw, sh) {
  let exact = 0, near = 0, bad = 0;
  const at = (x, y) => { x = Math.min(sw - 1, Math.max(0, x)); y = Math.min(sh - 1, Math.max(0, y)); const o = (y * sw + x) * 4; return (rgba[o] << 16) | (rgba[o + 1] << 8) | rgba[o + 2]; };
  for (let y = 0; y < win.h; y++) {
    const fy = (y + 0.5) * sh / win.h, sy = Math.floor(fy);
    for (let x = 0; x < win.w; x++) {
      const fx = (x + 0.5) * sw / win.w, sx = Math.floor(fx), o = (y * win.w + x) * 3, p = (win.px[o] << 16) | (win.px[o + 1] << 8) | win.px[o + 2];
      if (p === at(sx, sy)) { exact++; continue; }
      let hit = false;
      for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) if (!hit && p === at(sx + dx, sy + dy)) hit = true;
      if (hit) near++; else bad++;
    }
  }
  return { ok: bad === 0 && win.w * 3 === win.h * 4, w: win.w, h: win.h, exact, near, bad, src: `${sw}x${sh}` };
}

/** Build, run with the window, read it back at `shots`, and hold each to MIRAGE's picture. */
export async function windowCheck(name, { shots = [2, 10, 30], keep = false } = {}) {
  const game = GAMES[name];
  let exe, oracle, args;
  if (game) {
    const prep = await prepareGame(name, gameKeys(name));
    ({ exe } = buildGameNative(prep));
    args = [`--key=${IDLE_KEY}`];
    oracle = (counts, vf) => oracleRGB(prep.path, counts, vf, { game: { dir: prep.game.dir, video: prep.game.video }, irq: oracleIrq(prep.irq), keys: prep.keys });
  } else {
    const prep = await prepare(name), kf = join(HERE, 'keys', `${name}.json`);
    if (existsSync(kf)) prep.keys = loadKeys(kf);   // (an intro played from its key script, as suite.mjs KEYED)
    const b = buildNative(name, prep, {});
    exe = b.exe; args = [`--key=${IDLE_KEY}`];
    oracle = (counts, vf) => oracleRGB(prep.path, counts, vf, { irq: b.tr.irq, keys: prep.keys });
  }
  const dir = join(OUT, `${name}-window`);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const last = Math.max(...shots);
  const r = spawnSync(exe, [...args, `--frames=${last}`, '--window', `--readback=${dir}`, `--shots=${shots.join(',')}`], {
    encoding: 'utf8', maxBuffer: 1 << 26, timeout: 600000, env: { ...process.env, SDL_VIDEODRIVER: process.env.SDL_VIDEODRIVER ?? 'dummy' } });
  const rows = r.stdout.trim().split('\n').filter((l) => /^\d+ [\d.]+ [\d.]+$/.test(l)).map((l) => l.split(' ').map(Number));
  const at = shots.filter((f) => rows.find((x) => x[0] === f));
  if (!at.length) return { name, error: `no frame read back (exit ${r.status}: ${(r.stderr || '').split('\n').filter((l) => l && !l.startsWith('sound:')).join(' ').trim().slice(0, 200)})` };
  const counts = at.map((f) => rows.find((x) => x[0] === f)[1]);
  const want = oracle(counts, at);
  const res = at.map((f, k) => {
    const w = want[k];
    if (!w || w.at !== counts[k]) return { frame: f, ok: false, why: `MIRAGE reached ${w?.at} of ${counts[k]}` };
    const rgba = Buffer.from(w.rgba, 'base64'), win = readPPM(join(dir, `w${String(f).padStart(4, '0')}.ppm`));
    if (keep) {
      const rgb = Buffer.alloc(w.w * w.h * 3);
      for (let i = 0; i < w.w * w.h; i++) { rgb[i * 3] = rgba[i * 4]; rgb[i * 3 + 1] = rgba[i * 4 + 1]; rgb[i * 3 + 2] = rgba[i * 4 + 2]; }
      writeFileSync(join(dir, `m${String(f).padStart(4, '0')}.ppm`), Buffer.concat([Buffer.from(`P6\n${w.w} ${w.h}\n255\n`), rgb]));
    }
    return { frame: f, ...compareWindow(win, rgba, w.w, w.h) };
  });
  if (!keep) rmSync(dir, { recursive: true, force: true });
  return { name, frames: res, ok: res.every((x) => x.ok) && at.length === shots.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
  let ok = true;
  for (const name of args.filter((a) => !a.startsWith('--'))) {
    const r = await windowCheck(name, { shots: opt('shots', '2,10,30').split(',').map(Number), keep: args.includes('--keep') });
    ok = ok && !!r.ok;
    if (r.error) { console.log(`${name}: ${r.error}`); continue; }
    console.log(`${name}: ${r.frames.map((f) => f.why ? `frame ${f.frame} ${f.why}` : `frame ${f.frame} ${f.src} -> ${f.w}x${f.h} ${f.bad ? `${f.bad} pixels wrong` : 'ok'} (${f.near} on a neighbour)`).join('; ')}${r.ok ? '' : ' !'}`);
  }
  process.exit(ok ? 0 : 1);
}
