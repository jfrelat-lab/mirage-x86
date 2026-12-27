// test-gles1.mjs — OpenGL ES 1.1 as MIRAGE's Android layer gives it (src/android/gles1.js on PRISM's gl.js, its software
// rasteriser) against Mesa's, scene by scene (tools/android/gles1/scenes.c): the picture and what the scene says.
//
//   node tools/test-gles1.mjs [scene...]    against tools/android/gles1/mesa.bin (tools/test.js runs it too)
//   node tools/test-gles1.mjs --capture     builds scenes.so and draws it with Mesa again. Docker, an i386 image with gcc
//                                           and Mesa's OpenGL ES: GLES_IMAGE
//   --out=DIR                               the pictures that differ, ours beside Mesa's, as PPM files
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { Machine } from '../src/machine.js';
import { installBIOS } from '../src/bios.js';
import { installLinux } from '../src/linux.js';
import { gl as glTable } from '../src/hle/gl.js';
import { prismM, prismEntries, addBuiltins, shimGL } from '../src/hle/prism-gl.js';
import { loadAndroid } from '../src/android/index.js';
import { compareRGB } from './x64-gl/ppm.mjs';

const DIR = fileURLToPath(new URL('./android/gles1/', import.meta.url)), W = 96;
// The share of pixels that may differ by more than NEAR: two rasterisers do not cut an edge or round a size alike.
const EDGE = 0.012, NEAR = 10;
// What PRISM's gl.js has not yet (asked of it); one that comes to agree is a failure too: take it off.
const KNOWN = new Map([['blend', 'blend equations other than GL_FUNC_ADD'], ['wrap', 'GL_MIRRORED_REPEAT'], ['errors', 'glGetError after a wrong name or value']]);

/** Mesa's answers: [{ said, rgb (bottom row first) }]. */
function recorded() {
  const b = gunzipSync(readFileSync(join(DIR, 'mesa.bin.gz'))), out = [];
  for (let i = 0; i < b.length;) { const j = b.indexOf(0, i); out.push({ said: b.toString('latin1', i, j), rgb: b.subarray(j + 1, j + 1 + W * W * 3) }); i = j + 1 + W * W * 3; }
  return out;
}

/** Scene `n` drawn by MIRAGE: { said, rgb, error }. */
async function draw(so, n) {
  const { installGL, glBuiltins } = await import('../vendor/prism/src/env/gl.js');
  const mc = new Machine({ memSize: 32 << 20, cpu: '686' }); installBIOS(mc);
  const lx = installLinux(mc, {}), M = prismM(lx, mc.mem), gl = installGL(M, { backend: 'soft' }); shimGL(M); gl.stencilBits = 8;
  const lib = prismEntries(M, glTable()); addBuiltins(lib.fns, M, glBuiltins);
  let error = '', said = ''; mc.onError = (e) => { error = e.message; };
  const app = { name: 'scenes', assets: '/a', data: '/d', start: ({ call, symbol }) => ({ frame: () => {
    M.guest.set32(symbol('current'), n);
    return call('next', () => { M.rt.glDisable(0x0c11); said = M.cstr(symbol('said')); return lx.exit(0); });
  } }) };
  const backend = { setVideoMode: (w, h) => { gl.resize(w, h); M.rt.glViewport(0, 0, w, h); }, swap() {} };
  try {
    loadAndroid(lx, mc, new Uint8Array(so), { app, host: { lstat: () => null, list: () => [], read: () => null }, gl: lib.fns, backend, size: [W, W] });
    for (let i = 0; i < 200 && !lx.done && !error; i++) mc.runSlice(20000);
  } catch (e) { error = e.message; }
  const px = gl.readPixels(), rgb = new Uint8Array(W * W * 3); mc.rec.reset();                   // top row first
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) rgb[((W - 1 - y) * W + x) * 3 + c] = px[(y * W + x) * 4 + c];
  return { said, rgb, error: error || (lx.done ? '' : 'not finished') };
}

const ppm = (rgb) => { const o = Buffer.alloc(W * W * 3); for (let y = 0; y < W; y++) o.set(rgb.subarray((W - 1 - y) * W * 3, (W - y) * W * 3), y * W * 3); return o; };

/** { scenes, wrong: [what] }. */
export async function testGles1({ only = [], out = '', all = false } = {}) {
  const so = readFileSync(join(DIR, 'scenes.so')), want = recorded(), wrong = [], lines = [];
  const names = /names\[\] = "([^"]*)"/.exec(readFileSync(join(DIR, 'scenes.c'), 'utf8'))[1].split(' ');
  for (const [i, name] of names.entries()) {
    if (only.length && !only.includes(name)) continue;
    const g = await draw(so, i), w = want[i], d = compareRGB(w.rgb, g.rgb, W, W, NEAR), bad = [];
    if (g.error) bad.push(g.error.split('\n')[0]); else { if (g.said !== w.said) bad.push(`said "${g.said}", Mesa "${w.said}"`); if (d.share > EDGE) bad.push(`${d.over} pixels differ`); }
    if (KNOWN.has(name) ? !bad.length : bad.length) wrong.push(`${name}: ${bad.join('; ') || 'as Mesa draws it now: no longer a known difference'}`);
    if (all) lines.push(`${name.padEnd(10)} ${String(d.over).padStart(5)} pixels off, at most ${d.max}${KNOWN.has(name) ? `; not made yet: ${KNOWN.get(name)}` : ''}`);
    if (out && d.over) { const both = Buffer.alloc(W * W * 6), a = ppm(g.rgb), b = ppm(w.rgb); for (let y = 0; y < W; y++) { both.set(a.subarray(y * W * 3, (y + 1) * W * 3), y * W * 6); both.set(b.subarray(y * W * 3, (y + 1) * W * 3), y * W * 6 + W * 3); } writeFileSync(join(out, `${name}.ppm`), Buffer.concat([Buffer.from(`P6\n${2 * W} ${W}\n255\n`), both])); }
  }
  return { scenes: only.length || names.length, wrong, lines };
}

function capture() {
  const sh = `cd /s && gcc -O1 -Wall -march=i686 -fPIC -fno-builtin -fno-stack-protector -fcf-protection=none -fno-asynchronous-unwind-tables -shared -nostdlib -Wl,--hash-style=both -Wl,-soname,scenes.so -s -o scenes.so scenes.c`
    + ` && gcc -rdynamic -o /tmp/oracle oracle.c scenes.so -Wl,-rpath,/s -lEGL -lGLESv1_CM && EGL_PLATFORM=surfaceless LIBGL_ALWAYS_SOFTWARE=1 /tmp/oracle`;
  const b = execFileSync('docker', ['run', '--rm', '--network', 'none', '--platform', 'linux/386', '-v', `${DIR}:/s`, '--entrypoint', 'sh', process.env.GLES_IMAGE || 'mirage-x64-gl-alpine386:latest', '-c', sh], { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'], timeout: 90000 });
  writeFileSync(join(DIR, 'mesa.bin.gz'), gzipSync(b, { level: 9 }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2); if (args.includes('--capture')) capture();
  const r = await testGles1({ only: args.filter((a) => !a.startsWith('--')), out: args.find((a) => a.startsWith('--out='))?.slice(6), all: true });
  for (const l of r.lines) console.log(l);
  for (const w of r.wrong) console.log(`FAIL ${w}`);
  console.log(`gles1: ${r.scenes} scenes, ${r.wrong.length} not as Mesa's`);
  process.exitCode = r.wrong.length ? 1 : 0;
}
