// blender.mjs — Debian squeeze's Blender 2.49b (linux/blender-2009) headless: its i386 binary on
// MIRAGE-LINUX, libX11, libXext, libXi, libGL (GLX) and libGLU in JavaScript (src/hle: PRISM's x11.js,
// glx.js, gl.js and glu.js), gl.js on its software rasteriser. Each glXSwapBuffers is a frame; prints the
// guest instructions from the exec to the first frame and per frame.
//
//   node tools/linux/blender.mjs [--frames=N] [--shots=DIR] [--secs=S] [--verbose] [-- blender args...]
//
//   --frames=N   stop after N frames that differ (default 3)
//   --shots=DIR  each frame as DIR/blender-NNNN.png
//   --secs=S     stop after S guest seconds (default 600)
//   -- args      Blender's own: `-- -b -f 1` renders the default scene in the background, no window
//
// Needs linux/blender-2009's layers in the OASIS cache (node tools/oasis.mjs pull linux/blender-2009).
import { createHash } from 'node:crypto';
import { Machine } from '../../src/machine.js';
import { installLinux } from '../../src/linux.js';
import { installBIOS } from '../../src/bios.js';
import { guestMemory } from '../../src/hle/memory.js';
import { findImage, linuxRoot, ready, hostOver } from '../oasis.mjs';

const argv = process.argv.slice(2), dash = argv.indexOf('--');
const own = dash < 0 ? argv : argv.slice(0, dash), extra = dash < 0 ? [] : argv.slice(dash + 1);
const arg = (k, d) => { const a = own.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const has = (k) => own.includes(`--${k}`);
const SHOTS = arg('shots', ''), VERBOSE = has('verbose'), N = Number(arg('frames', 3)), SECS = Number(arg('secs', 600));
const EXE = '/usr/bin/blender-bin';

/** One run: { frames: [{ hash, cycles, px, w, h }], execAt, text, cycles, host }. */
export async function runBlender({ args = [], frames: n = 3, secs = 600, shots = '', verbose = false, onFrame = null, trace = null } = {}) {
  const img = findImage('linux/blender-2009');
  if (!ready(img)) return null;
  const root = await linuxRoot(img);
  const ram = (img.machine.mem || 512) << 20;
  // machine.x87 "exact" (or MIRAGE_X87=exact): the x87 in 80-bit precision (src/fpu-exact.js), as linuxrun.js has it.
  const exact = (process.env.MIRAGE_X87 || img.machine.x87) === 'exact';
  const x87 = exact ? { x87: 'exact', fpuExact: (await import('../../src/fpu-exact.js')).installFPUExact } : {};
  const mc = new Machine({ memSize: ram, ramSize: ram, cpu: img.machine.cpu || '686', ...x87 });
  installBIOS(mc, { vga: 'std' });
  const out = [];
  const lx = installLinux(mc, { onOutput: (fd, b) => { out.push(...b); if (verbose) process.stderr.write(Buffer.from(b)); } });
  lx.host = hostOver(root);
  lx.epoch = 1700000000;
  const { installHLE } = await import('../../src/hle/index.js');
  const { prismM, prismEntries } = await import('../../src/hle/prism-gl.js');
  const { gl: glTable, glu: gluTable } = await import('../../src/hle/gl.js');
  const { installGL } = await import('../../vendor/prism/src/env/gl.js');
  const { installGlu } = await import('../../vendor/prism/src/env/glu.js');
  const { xlib, glxLibrary } = await import('../../src/hle/x11.js');
  const { xinput } = await import('../../src/hle/xinput.js');
  const { moreX11 } = await import('../../src/hle/x11-more.js');
  const M = prismM(lx, mc.mem), gl = installGL(M, { backend: 'soft' });
  installGlu(M);
  const frames = [];
  let last = null;
  const swap = () => {
    const px = gl.readPixels(), w = gl.state.width, h = gl.state.height, hash = createHash('sha1').update(px).digest('hex');
    if (hash === last) return;
    last = hash;
    const f = { hash, cycles: mc.cpu.cycles, px, w, h };
    frames.push(f);
    if (shots) shotRGBA(px, w, h, `${shots}/blender-${String(frames.length).padStart(4, '0')}.png`);
    if (onFrame) onFrame(f);
  };
  const X = await xlib(lx, mc.mem, M);
  const libs = moreX11([...X.libs, xinput(), await glxLibrary(lx, mc.mem, M, X, prismEntries(M, glTable()), { onSwap: swap }), prismEntries(M, gluTable())], M, { warn: (n) => { if (verbose) process.stderr.write(`blender: ${n} called (a stand-in)\n`); } });
  for (const f of installHLE(lx, mc.mem, mc.cpu, libs, trace ? { trace } : {})) { lx.addFile(f.path, f.bytes); for (const l of f.links) lx.addFile(l, f.bytes); }
  const gm = guestMemory(lx, mc.mem), exec = lx.SYS[11];
  let execAt = 0;
  lx.SYS[11] = (path, ...a) => { if (gm.str(path) === EXE) execAt = mc.cpu.cycles; return exec(path, ...a); };
  // The startup scene, as a file -b can open: the .blend compiled into the binary (B.blend.c), cut from it.
  lx.addFile('/root/B.blend', startupBlend(lx.readFile(EXE)));
  const env = img.entry.env || {};
  lx.chdir(img.entry.cwd || '/');
  execAt = mc.cpu.cycles;
  lx.load(lx.readFile(EXE), [EXE, ...args], [...Object.entries(env).map(([k, v]) => `${k}=${v}`), 'LANG=C', 'DISPLAY=:0']);
  const SEC = mc.cyclesPerSecond || 1e8, LIMIT = secs * SEC;
  const t0 = performance.now();
  while (!lx.done && mc.cpu.cycles < LIMIT && frames.length < n) mc.runSlice(200000);
  if (mc.rec.reset) mc.rec.reset();
  return { frames, execAt, text: new TextDecoder().decode(Uint8Array.from(out)), cycles: mc.cpu.cycles, host: (performance.now() - t0) / 1000, lx, mc, gm };
}

/**
 * The default scene Blender starts with (its source's B.blend.c, compiled in): the bytes from the file's
 * header ("BLENDER-v245": 8-byte pointers, little-endian -- it was saved on a 64-bit machine) to the end of
 * its ENDB block, each block a 24-byte header (code, length, old address, SDNA index, count) and its data.
 */
export function startupBlend(exe) {
  const b = Buffer.from(exe.buffer, exe.byteOffset, exe.length), at = b.indexOf('BLENDER-v245');
  if (at < 0) throw new Error('blender: no startup .blend in the binary');
  let o = at + 12;
  for (;;) { const code = b.toString('latin1', o, o + 4), len = b.readUInt32LE(o + 4); o += 24 + len; if (code === 'ENDB') break; }
  return Uint8Array.from(b.subarray(at, o));
}

async function shotRGBA(px, w, h, file) {
  const { mkdirSync } = await import('node:fs'), { dirname } = await import('node:path'), { writePNG } = await import('../frame.mjs');
  mkdirSync(dirname(file), { recursive: true });
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, o = (y * w + x) * 3; rgb[o] = px[i]; rgb[o + 1] = px[i + 1]; rgb[o + 2] = px[i + 2]; }
  writePNG(file, rgb, w, h, 1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // --render=FILE: F12 in the background, as PRISM's tools/blender.mjs renders it: the startup scene, one thread, a PNG.
  const RENDER = arg('render', '');
  const args = RENDER ? ['-b', '/root/B.blend', '-o', '/root/render_', '-F', 'PNG', '-x', '1', '-t', '1', '-f', '1'] : extra;
  const r = await runBlender({ args, frames: RENDER ? Infinity : N, secs: SECS, shots: SHOTS, verbose: VERBOSE });
  if (r && RENDER) {
    const png = r.lx.readFile('/root/render_0001.png');
    const { writeFileSync } = await import('node:fs');
    if (png) writeFileSync(RENDER, png);
    console.log(`blender: render ${png ? `of ${png.length} bytes -> ${RENDER}` : 'not written'}; ${(r.cycles / 1e6).toFixed(1)} M instructions, ${r.host.toFixed(0)} s of host time; exited (${r.lx.status})`);
    console.log(r.text.slice(-1500));
    process.exit(png ? 0 : 1);
  }
  if (!r) { console.log('blender: skipped -- linux/blender-2009 is not in the OASIS cache (node tools/oasis.mjs pull linux/blender-2009)'); process.exit(0); }
  const f = r.frames, M = (v) => (v / 1e6).toFixed(1);
  const per = f.length > 1 ? (f.at(-1).cycles - f[0].cycles) / (f.length - 1) : 0;
  console.log(`blender: ${f.length} frames${f.length ? ` of ${f[0].w}x${f[0].h}` : ''}; started at ${M(r.execAt)} M instructions, its first frame ${f.length ? M(f[0].cycles - r.execAt) : '-'} M later, ` +
    `then ${M(per)} M a frame; ${M(r.cycles)} M in all, ${r.host.toFixed(0)} s of host time${r.lx.done ? `; exited (${r.lx.status})` : ''}`);
  if (!f.length || VERBOSE) console.log(r.text.slice(-3000));
  if (r.lx.unimplemented.size) console.log('unanswered system calls:', [...r.lx.unimplemented].map(([n, c]) => `${n}x${c}`).join(' '));
}
