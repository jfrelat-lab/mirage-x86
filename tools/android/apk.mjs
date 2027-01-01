// apk.mjs — an Android application (an APK, whole or unpacked) on MIRAGE-ANDROID, headless: what its screens say, and where.
//
//   node tools/android/apk.mjs <the APK, or its directory> [guest seconds]
//   MIRAGE_ANDROID_LIB=<file>: its library of that file's name (else its first) replaced by that file's bytes, a PRISM build of it
//                     (src/android/prism-lib.js), the only one left as an image's `prism` layer leaves it (Anarch RE's libSDL3.so gone)
//   MIRAGE_ANDROID_TOUCH=2:400,240|2.05:>420,240|2.1:up|3:+e04b|4:-e04b|5:=abc   touches (">" one that moves), keys (scan codes) and letters at those guest seconds
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Machine } from '../../src/machine.js';
import { installBIOS } from '../../src/bios.js';
import { installLinux } from '../../src/linux.js';
import { gl as glTable } from '../../src/hle/gl.js';
import { traceBackend } from '../../src/hle/trace.js';
import { GL_MORE } from '../../src/hle/x11-more.js';
import { unzip } from '../../src/zip.js';
import { readManifest } from '../../src/android/manifest.js';
import { loadAndroid } from '../../src/android/index.js';
import { javaApp } from '../../src/android/java.js';
import { loadPrismLibrary } from '../../src/android/prism-lib.js';
import { sdl3Library } from '../../src/android/sdl3.js';
import { sdl2Library, sdl2ImageLibrary } from '../../src/android/sdl2.js';

/** A 2D canvas that draws nothing and keeps what it is told to write: `said`, [text, x, y] since it was last cleared. */
export function paper(width, height) {
  let m = [1, 0, 0, 1, 0, 0]; const kept = [], said = [], fills = [];
  const by = ([a, b, c, d, e, f]) => { const [A, B, C, D, E, F] = m; m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F]; };
  const at = (x, y) => [Math.round(m[0] * x + m[2] * y + m[4]), Math.round(m[1] * x + m[3] * y + m[5])];
  const whole = (x, y, w, h) => m.join() === '1,0,0,1,0,0' && x <= 0 && y <= 0 && w >= width && h >= height;                  // what covers it all is where a picture starts
  const g = { font: '10px x', globalAlpha: 1, save() { kept.push([m, g.font, g.globalAlpha, g.fillStyle]); }, restore() { [m, g.font, g.globalAlpha, g.fillStyle] = kept.pop(); }, translate: (x, y) => by([1, 0, 0, 1, x, y]), scale: (x, y) => by([x, 0, 0, y, 0, 0]), rotate: (r) => by([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]), transform: (...a) => by(a),
    setTransform(...a) { m = Array.isArray(a[0]) ? a[0] : a; }, resetTransform() { m = [1, 0, 0, 1, 0, 0]; }, getTransform: () => m, canvas: { width, height }, getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(4 * w * h) }), measureText: (t) => { const s = parseFloat(/([\d.]+)px/.exec(g.font)[1]); return { width: t.length * s * 0.5 }; }, fillText(t, x, y) { said.push([t, ...at(x, y)]); }, fillRect(x, y, w, h) { if (whole(x, y, w, h) && !/^rgba.*,\s*0?\.\d+\)$/.test(g.fillStyle)) said.length = fills.length = 0; fills.push([g.fillStyle, ...at(x, y), ...at(x + w, y + h)]); }, createLinearGradient: () => ({ addColorStop() {} }) };
  const none = () => {}; for (const n of ['beginPath', 'rect', 'roundRect', 'ellipse', 'arc', 'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'closePath', 'fill', 'stroke', 'clip', 'strokeRect', 'strokeText', 'setLineDash', 'putImageData']) g[n] = none;
  g.clearRect = (x, y, w, h) => { if (whole(x, y, w, h)) said.length = fills.length = 0; }; g.createRadialGradient = g.createPattern = g.createLinearGradient;
  g.drawImage = (c, x, y) => { if (c.said) for (const [t, X, Y] of c.said) said.push([t, ...at(x + X, y + Y)]); };
  return { width, height, said, fills, getContext: () => g };
}

/** Start the application of `host`: { lx, mc, run, sheet(), until(seconds) }; `until` throws what it stopped on. */
export function launch(host, { log = () => {}, stdio } = {}) {
  const mc = new Machine({ memSize: (Number(process.env.MIRAGE_ANDROID_MB) || 128) << 20, cpu: 'atom' }); installBIOS(mc);   // the Android x86 ABI's SSE2 (src/linuxrun.js)
  const lx = installLinux(mc, {}), backend = traceBackend(); let sheet = null, error = null; mc.onError = (e) => { error = e; };
  // Its libraries: lib/x86's, else lib/x86_64's (src/android/arch.js runs either); SDL's made here in place of its own.
  const app = javaApp(host), dir = ['/lib/x86', '/lib/x86_64'].find((d) => host.lstat(d)), libs = dir ? host.list(dir) : [];
  const SDL = { 'libSDL3.so': sdl3Library, 'libSDL2.so': sdl2Library, 'libSDL2_image.so': sdl2ImageLibrary }, replace = {};
  if (!process.env.MIRAGE_ANDROID_REAL_SDL) for (const n of libs) if (SDL[n]) replace[n] = SDL[n];
  // The traced backend draws nothing, but a program checks the names it is given for its buffers: count them, as textures are.
  // OpenGL 1.x's other entry points (glTexParameteriv: Unity asks libGLESv2.so for it), recorded as the page's x11-more.js has them.
  const gl = glTable().fns; for (const [n, sig] of Object.entries(GL_MORE)) gl[n] ||= [sig, (x, ...a) => x.backend.gl(n, a)]; for (const n of ['glGenBuffers', 'glGenFramebuffers', 'glGenRenderbuffers', 'glGenVertexArrays']) { let named = 1; gl[n] = ['ip', (x, k, p) => { x.backend.gl(n, [k, p]); for (let i = 0; i < k; i++) x.w32(p + 4 * i, named++); return 0; }]; }
  // Its limits, as a phone's GPU answers them: 0 for the largest texture, Unity's fonts asked for a texture of none and stopped.
  const LIMITS = new Map([[0x0d33, [4096]], [0x84e8, [4096]], [0x851c, [4096]], [0x0d3a, [4096, 4096]], [0x8869, [16]], [0x8872, [16]], [0x8b4d, [32]], [0x8b4c, [16]], [0x8dfb, [256]], [0x8dfc, [15]], [0x8dfd, [224]]]);
  const asked = gl.glGetIntegerv; gl.glGetIntegerv = ['ip', (x, k, p) => { const v = LIMITS.get(k >>> 0); if (!v) return asked[1](x, k, p); v.forEach((n, i) => x.w32(p + 4 * i, n)); return 0; }];
  const run = loadAndroid(lx, mc, libs.length ? host.read(`${dir}/${libs[0]}`) : null, { app, host, gl, backend, prism: loadPrismLibrary, replace, log, stdio, screen: (w, h) => { const p = paper(w, h); sheet ||= p; return p; } });
  return { lx, mc, run, backend, sheet: () => sheet, until(s) { while (!lx.done && !error && lx.mono() < s) { mc.runSlice(20000); if (mc.blocked) mc.blocked = false; } if (error) throw error; } };
}

/** The files under `dir`, as the image's. */
export const folder = (dir) => { const at = (p) => join(dir, p); return { lstat: (p) => { if (!existsSync(at(p))) return null; const s = lstatSync(at(p)); return { type: s.isDirectory() ? 'dir' : 'file', size: s.size }; }, list: (p) => readdirSync(at(p)), read: (p) => (existsSync(at(p)) ? new Uint8Array(readFileSync(at(p))) : null) }; };

/**
 * The files of an APK as they are in it: a Mac's disk takes "nP.xml" and "NP.xml", which one APK holds, for one file. The
 * APK itself at /data/app/<package>.apk, as the image has it (Unity's data dir: getPackageCodePath).
 */
export async function archive(bytes) {
  const all = new Map((await unzip(bytes)).map((f) => [`/${f.path}`, f.bytes])), dirs = new Map([['/', new Set()]]);
  const manifest = all.get('/AndroidManifest.xml'); if (manifest) all.set(`/data/app/${readManifest(manifest).package}.apk`, bytes);
  for (const p of all.keys()) { const parts = p.slice(1).split('/'); for (let i = 0, at = ''; i < parts.length; i++) { (dirs.get(at || '/') || dirs.set(at, new Set()).get(at)).add(parts[i]); at += `/${parts[i]}`; } }
  const at = (p) => join('/', p).replace(/(.)\/$/, '$1'); return { lstat: (p) => { p = at(p); return dirs.has(p) ? { type: 'dir', size: 0 } : all.has(p) ? { type: 'file', size: all.get(p).length } : null; }, list: (p) => [...(dirs.get(at(p)) || [])], read: (p) => all.get(at(p)) || null };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, secs = '2'] = process.argv.slice(2); if (!dir) { console.error('usage: apk.mjs <APK or directory> [seconds]'); process.exit(2); }
  let host = dir.endsWith('.apk') ? await archive(new Uint8Array(readFileSync(dir))) : folder(dir);
  if (process.env.MIRAGE_ANDROID_LIB) {
    const own = host, file = process.env.MIRAGE_ANDROID_LIB, bytes = new Uint8Array(readFileSync(file)), libs = own.list('/lib/x86'), base = file.split('/').pop();
    const name = libs.includes(base) ? base : libs[0], at = `/lib/x86/${name}`, gone = (p) => p.startsWith('/lib/x86/') && p !== at;
    host = { ...own, lstat: (p) => (p === at ? { type: 'file', size: bytes.length } : gone(p) ? null : own.lstat(p)), read: (p) => (p === at ? bytes : gone(p) ? null : own.read(p)), list: (p) => (p === '/lib/x86' ? [name] : own.list(p)) };
  }
  const it = launch(host, { log: (s) => process.stdout.write(s) }); let was = '';
  const show = () => { const s = it.sheet() ? it.sheet().said.map(([t, x, y]) => `${JSON.stringify(t)}@${x},${y}`).join(' ') : ''; if (s !== was) console.log(`${it.lx.mono().toFixed(2)} s: ${was = s}`); };
  const steps = (process.env.MIRAGE_ANDROID_TOUCH || '').split('|').filter(Boolean).map((s) => { const i = s.indexOf(':'); return [Number(s.slice(0, i)), s.slice(i + 1)]; });
  try {
    for (const [t, p] of steps) { it.until(t); show(); const i = it.run.input; if (p === 'up') i.touch('up', ...it.last); else if (p[0] === '=') { for (const c of p.slice(1)) i.type(c); } else if (p[0] === '+' || p[0] === '-') i.key(p[0] === '+', parseInt(p.slice(1), 16) & 0x7f, p.length > 3); else { it.last = p.replace('>', '').split(',').map(Number); i.touch(p[0] === '>' ? 'move' : 'down', ...it.last); } }
    it.until(Number(secs)); show();
  } catch (e) { show(); console.log(e.stack || e, e.cause ? `\n${e.cause.stack}` : ''); process.exitCode = 1; }
  if (it.lx.done) console.log(`exit ${it.lx.status}`);
}
