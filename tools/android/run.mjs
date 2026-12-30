// run.mjs — an Android game's native library on MIRAGE-ANDROID (src/android), headless: OpenGL recorded, not drawn.
//
//   node tools/android/run.mjs <app> <the APK unpacked> [guest seconds]
//   MIRAGE_ANDROID_TOUCH=2:400,240|2.1:up|3:+e04b|4:-e04b   touches and keys (scan codes) at those guest seconds;  MIRAGE_ANDROID_TRACE=1  every call
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Machine } from '../../src/machine.js';
import { installBIOS } from '../../src/bios.js';
import { installLinux } from '../../src/linux.js';
import { gl as glTable } from '../../src/hle/gl.js';
import { traceBackend } from '../../src/hle/trace.js';
import { loadAndroid, APPS } from '../../src/android/index.js';

const [name, dir, secs = '5'] = process.argv.slice(2);
if (!APPS[name] || !dir) { console.error(`usage: run.mjs <${Object.keys(APPS).join('|')}> <directory> [seconds]`); process.exit(2); }
const app = await APPS[name](), mc = new Machine({ memSize: 128 << 20, cpu: 'pentium4' }); installBIOS(mc);
const lx = installLinux(mc, {}), backend = traceBackend(), at = (p) => join(dir, p);
const host = { lstat: (p) => { if (!existsSync(at(p))) return null; const s = lstatSync(at(p)); return { type: s.isDirectory() ? 'dir' : 'file', size: s.size }; }, list: (p) => readdirSync(at(p)), read: (p) => new Uint8Array(readFileSync(at(p))) };
const log = (s) => process.stdout.write(s);
if (process.env.MIRAGE_ANDROID_TRACE) { const t = backend.trace; backend.trace = (n, a) => { t(n, a); process.stderr.write(`${lx.mono().toFixed(3)} ${n} ${a.map((v) => (typeof v === 'number' && v > 65535 && Number.isInteger(v) ? '0x' + v.toString(16) : v)).join(' ')}\n`); }; }
const run = loadAndroid(lx, mc, host.read(`/lib/x86/${app.library}`), { app, host, gl: glTable().fns, backend, log });
const touches = (process.env.MIRAGE_ANDROID_TOUCH || '').split('|').filter(Boolean).map((s) => { const [t, p] = s.split(':'); return { t: Number(t), p }; });
let error = null; mc.onError = (e) => { error = e; };
const t0 = Date.now(); let last = -1;
while (!lx.done && !error && lx.mono() < Number(secs)) {
  mc.runSlice(20000);
  while (touches.length && lx.mono() >= touches[0].t) { const { p } = touches.shift(); if (p === 'up') run.input.touch('up', 0, 0); else if (p[0] === '+' || p[0] === '-') run.input.key(p[0] === '+', parseInt(p.slice(1), 16) & 0x7f, p.length > 3); else run.input.touch('down', ...p.split(',').map(Number)); }
  const m = run.game.mode(); if (m !== last) { console.log(`${lx.mono().toFixed(2)} s: mode ${m}`); last = m; }
}
if (error) console.log(error.stack || error);
console.log(JSON.stringify({ guest: lx.mono(), host: (Date.now() - t0) / 1000, done: lx.done, status: lx.status, signal: lx.signal, ...backend.summary(), sounds: run.game.calls.slice(0, 40) }));
