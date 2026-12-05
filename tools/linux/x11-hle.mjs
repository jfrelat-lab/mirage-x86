// x11-hle.mjs — X programs of 1997-1998 on libX11.so.6 and libXext.so.6 made in JavaScript
// (src/hle/x11.js, PRISM's x11.js: no X server in the guest), against the same binaries on the real
// XFree86 3.3 SVGA server on the emulated Cirrus -- the oracle, as their images run by default. Each
// frame the server shows must be one the HLE run put, pixel for pixel and in the same order: the
// program's palette indices, which an 8-bit PseudoColor server keeps as they are in its framebuffer.
// Prints the guest instructions from the program's start to its first frame, and per frame.
//
//   node tools/linux/x11-hle.mjs [doom|quake2|quake2-glx]...   both runs of each, compared (default: all)
//   --hle            the HLE runs alone
//   --frames=N       frames to compare (doom: game tics of its demo, default 350; quake2: default 150)
//   --shots=DIR      the HLE frames as PNGs, every 25th; --verbose: the programs' output
//
// doom: linux/doom-x11's linuxxdoom (built in the image by gcc 2.7.2 against XFree86 3.3's Xlib). A demo
//   of 1.10's own format (1.10 does not play the shareware WAD's 1.8 demos) is played with -timedemo,
//   which draws one frame a game tic: the same frames whatever the timing.
// quake2: linux/quake2-x11-1998's Quake II 3.20 and its ref_softx.so (dlopened; it brings libX11 and
//   libXext), its attract demo at `fixedtime 100`: every frame a tenth of a second of game time, so
//   the frames do not depend on how many instructions the X server took.
// quake2-glx: the same Quake II's ref_glx.so (OpenGL in an X window through GLX), its libGL.so MIRAGE's
//   (PRISM's gl.js and glx.js), against ref_gl.so on MIRAGE's fxMesa (linux/quake2-gl-1998's way) on the
//   same gl.js: both renderers are one source, so their frames are to be the same (within 1% of pixels).
//
// Needs the images' layers in the OASIS cache, their `run` layers built (node tools/oasis.mjs run
// <image> once); a program whose image is not is skipped, with a note.
import { createHash } from 'node:crypto';
import { Machine } from '../../src/machine.js';
import { installLinux } from '../../src/linux.js';
import { installBIOS } from '../../src/bios.js';
import { guestMemory } from '../../src/hle/memory.js';
import { findImage, linuxRoot, ready, hostOver } from '../oasis.mjs';

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const has = (k) => process.argv.includes(`--${k}`);
const SHOTS = arg('shots', ''), VERBOSE = has('verbose');

/** A -timedemo lump of DOOM 1.10: E1M1 on Hurt Me Plenty, walking, turning, firing, opening. */
export function demoLump(tics) {
  const b = [110, 2, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0];
  const plan = [[35, 0, 0, 0, 0], [70, 0x32, 0, 0, 0], [35, 0, 0, 0xfd, 0], [35, 0, 0, 0, 1], [70, 0x19, 0x18, 0, 0], [35, 0, 0, 3, 0], [70, 0x32, 0, 0, 2]];
  for (let t = 0; t < tics; t++) {
    let left = t, i = 0;
    while (i < plan.length - 1 && left >= plan[i][0]) left -= plan[i++][0];
    const [, fwd, side, turn, buttons] = plan[i];
    b.push(fwd & 255, side & 255, turn & 255, buttons);
  }
  b.push(0x80);
  return Uint8Array.from(b);
}

const DOOM = '/usr/src/linuxdoom-1.10/linux/linuxxdoom', Q2 = '/usr/games/quake2/quake2';
const SERVER = 'XF86_SVGA :0 >/dev/null 2>&1 & while [ ! -e /tmp/.X11-unix/X0 ]; do sleep 1; done; sleep 2; DISPLAY=unix:0 twm & sleep 4;';
const CASES = {
  doom: {
    image: 'linux/doom-x11', exe: DOOM, w: 320, h: 200, frames: 350,
    files: (n) => ({ '/usr/games/doom/xdemo.lmp': demoLump(n) }),
    cmd: (server) => `${server ? SERVER : ''} cd /usr/games/doom; DISPLAY=unix:0 ${DOOM} -timedemo xdemo`,
    // Until the program ends: the timedemo's last tic quits it.
    stopAt: () => Infinity,
  },
  quake2: {
    image: 'linux/quake2-x11-1998', exe: Q2, w: 400, h: 300, frames: 150,
    files: () => ({}),
    cmd: (server) => `${server ? SERVER : ''} cd /usr/games/quake2; DISPLAY=unix:0 exec ${Q2} +set vid_ref softx +set sw_mode 1 +set cd_nocd 1 +set s_initsound 0 +set fixedtime 100`,
    // A frame more than the count, so that the server has shown the last one compared.
    stopAt: (n) => n + 1,
  },
  // Quake II's ref_glx.so: libGL.so is MIRAGE's (src/hle/x11.js glxLibrary: PRISM's gl.js and glx.js) in an X
  // window of MIRAGE's libX11, against ref_gl.so on fxMesa (src/hle/fxmesa.js) on the same gl.js -- the
  // picture of the 3dfx renderer as linux/quake2-gl-1998 has it, no X at all. Both on gl.js's software
  // rasteriser here, at gl_mode 1 (400x300).
  'quake2-glx': {
    gl: true, image: 'linux/quake2-x11-1998', refImage: 'linux/quake2-gl-1998', exe: Q2, frames: 100,
    cmd: (ref) => `cd /usr/games/quake2; DISPLAY=unix:0 exec ${Q2} +set vid_ref ${ref ? 'gl' : 'glx'} +set gl_driver libGL.so +set gl_mode 1 +set cd_nocd 1 +set s_initsound 0 +set fixedtime 100`,
  },
};
const ENV = ['PATH=/usr/X11R6/bin:/usr/bin:/bin:/sbin', 'HOME=/root', 'LANG=C', 'TERM=linux'];

/** One run of `c`: `server` false for the HLE libraries, true for XFree86 3.3 on the Cirrus. `ref`: the HLE run's frames (the window is found by them). */
async function run(c, root, n, server, ref) {
  const ram = 64 << 20;
  const mc = new Machine({ memSize: server ? ram * 2 : ram, ramSize: ram, cpu: '686' });
  installBIOS(mc, { vga: server ? 'cirrus' : 'std' });
  const out = [];
  const lx = installLinux(mc, { onOutput: (fd, b) => { out.push(...b); if (VERBOSE) process.stderr.write(Buffer.from(b)); } });
  lx.host = hostOver(root);
  lx.epoch = 1700000000;
  lx.hz = 100;
  for (const [p, b] of Object.entries(c.files(n))) lx.addFile(p, b);
  const gm = guestMemory(lx, mc.mem), frames = [];
  let last = null;
  const keep = (px, cycles) => {
    const hash = createHash('sha1').update(px).digest('hex');
    if (hash !== last) { frames.push({ hash, cycles, px: server ? null : px }); last = hash; }
  };
  if (!server) {
    const { installHLE } = await import('../../src/hle/index.js');
    const { prismM } = await import('../../src/hle/prism-gl.js');
    const { xlib } = await import('../../src/hle/x11.js');
    const X = await xlib(lx, mc.mem, prismM(lx, mc.mem), {
      onFrame: (f) => {
        const px = new Uint8Array(f.width * f.height);
        for (let y = 0; y < f.height; y++) px.set(gm.bytes(f.data + y * f.bpl, f.width), y * f.width);
        keep(px, mc.cpu.cycles);
        if (SHOTS && frames.length % 25 === 1) shot(px, f.palette, f.width, f.height, `${c.name}-hle-${String(frames.length).padStart(4, '0')}`);
      },
    });
    for (const f of installHLE(lx, mc.mem, mc.cpu, X.libs, {})) { lx.addFile(f.path, f.bytes); for (const l of f.links) lx.addFile(l, f.bytes); }
  }
  let pid = -1, execAt = 0, win = null;
  const exec = lx.SYS[11];
  lx.SYS[11] = (path, ...a) => { if (gm.str(path) === c.exe) { pid = lx.pid; execAt = mc.cpu.cycles; } return exec(path, ...a); };
  if (server) {
    // The server's picture: the window in the Cirrus's framebuffer, taken each time the program writes
    // to its connection -- by then the server has drawn the frame before (the client waited for its
    // ShmCompletion, or XSync's reply). Until the window is found, the whole framebuffer is kept.
    const pending = [];
    const cut = (fb, pitch, cycles) => {
      const px = new Uint8Array(c.w * c.h);
      for (let y = 0; y < c.h; y++) px.set(fb.subarray((win.y + y) * pitch + win.x, (win.y + y) * pitch + win.x + c.w), y * c.w);
      keep(px, cycles);
    };
    const take = () => {
      const v = mc.vbe;
      if (lx.pid !== pid || !v || v.bpp !== 8) return;
      const fb = mc.mem.u8.subarray(v.base, v.base + v.pitch * v.height);
      if (!win) win = locate(fb, v.pitch, c, ref);
      if (!win) { if (pending.length < 400) pending.push({ fb: fb.slice(), cycles: mc.cpu.cycles }); return; }
      for (const p of pending.splice(0)) cut(p.fb, v.pitch, p.cycles);
      cut(fb, v.pitch, mc.cpu.cycles);
    };
    for (const k of [4, 146]) { const f = lx.SYS[k]; lx.SYS[k] = (...a) => { take(); return f(...a); }; }
  }
  lx.chdir('/');
  lx.load(lx.readFile('/bin/sh'), ['/bin/sh', '-c', c.cmd(server)], ENV);
  const SEC = mc.cyclesPerSecond || 1e8, LIMIT = 4000 * SEC, stop = c.stopAt(n);
  const t0 = performance.now();
  while (!lx.done && mc.cpu.cycles < LIMIT && frames.length < stop) mc.runSlice(200000);
  const text = new TextDecoder().decode(Uint8Array.from(out));
  if (mc.rec.reset) mc.rec.reset();              // one machine at a time: the next one runs at full speed
  if (server) {                                   // the window before the program drew in it
    const known = new Set(ref.map((f) => f.hash));
    while (frames.length && !known.has(frames[0].hash)) frames.shift();
  }
  return { frames, execAt, text, cycles: mc.cpu.cycles, host: (performance.now() - t0) / 1000, win };
}

/** A GL run of `c`: `ref` false for ref_glx on MIRAGE's libX11 and libGL (GLX), true for ref_gl on fxMesa. Frames as RGBA. */
async function runGL(c, root, n, ref) {
  const ram = 64 << 20;
  const mc = new Machine({ memSize: ram, ramSize: ram, cpu: '686' });
  installBIOS(mc, { vga: 'std' });
  const out = [];
  const lx = installLinux(mc, { onOutput: (fd, b) => { out.push(...b); if (VERBOSE) process.stderr.write(Buffer.from(b)); } });
  lx.host = hostOver(root);
  lx.epoch = 1700000000;
  lx.hz = 100;
  const { installHLE } = await import('../../src/hle/index.js');
  const { prismM, prismEntries } = await import('../../src/hle/prism-gl.js');
  const { gl: glTable } = await import('../../src/hle/gl.js');
  const { installGL } = await import('../../vendor/prism/src/env/gl.js');
  const M = prismM(lx, mc.mem), gl = installGL(M, { backend: 'soft' });
  const frames = [];
  let last = null;
  const swap = () => {
    const px = gl.readPixels(), hash = createHash('sha1').update(px).digest('hex');
    if (hash !== last) { frames.push({ hash, cycles: mc.cpu.cycles, px, w: gl.state.win.width, h: gl.state.win.height }); last = hash; }
    if (SHOTS && frames.length % 25 === 1) shotRGBA(px, gl.state.win.width, gl.state.win.height, `${c.name}-${ref ? 'fxmesa' : 'glx'}-${String(frames.length).padStart(4, '0')}`);
  };
  const glLib = prismEntries(M, glTable());
  let libs, backend = {};
  if (ref) {
    const { fxmesa, glide } = await import('../../src/hle/fxmesa.js');
    libs = [fxmesa(glLib), glide()];
    backend = { setVideoMode: (w, h) => { gl.resize(w, h); M.rt.glViewport(0, 0, w, h); }, swap, setGamma: () => {} };
  } else {
    const { xlib, glxLibrary } = await import('../../src/hle/x11.js');
    const X = await xlib(lx, mc.mem, M);
    libs = [...X.libs, await glxLibrary(lx, mc.mem, M, X, glLib, { onSwap: swap })];
  }
  for (const f of installHLE(lx, mc.mem, mc.cpu, libs, backend)) { lx.addFile(f.path, f.bytes); for (const l of f.links) lx.addFile(l, f.bytes); }
  let execAt = 0;
  const gm = guestMemory(lx, mc.mem), exec = lx.SYS[11];
  lx.SYS[11] = (path, ...a) => { if (gm.str(path) === c.exe) execAt = mc.cpu.cycles; return exec(path, ...a); };
  lx.chdir('/');
  lx.load(lx.readFile('/bin/sh'), ['/bin/sh', '-c', c.cmd(ref)], ENV);
  const SEC = mc.cyclesPerSecond || 1e8, LIMIT = 4000 * SEC;
  const t0 = performance.now();
  while (!lx.done && mc.cpu.cycles < LIMIT && frames.length < n) mc.runSlice(200000);
  if (mc.rec.reset) mc.rec.reset();
  return { frames, execAt, text: new TextDecoder().decode(Uint8Array.from(out)), cycles: mc.cpu.cycles, host: (performance.now() - t0) / 1000 };
}

// Where the program's window is in the server's framebuffer (twm's RandomPlacement): a row of a frame
// the HLE run put, found there.
function locate(fb, pitch, c, ref) {
  const all = Buffer.from(fb.buffer, fb.byteOffset, fb.length);
  for (const r of ref) {
    for (const row of [c.h >> 1, c.h >> 2, (3 * c.h) >> 2]) {
      const line = r.px.subarray(row * c.w, row * c.w + c.w);
      if (line.every((b) => b === line[0])) continue;
      const at = all.indexOf(Buffer.from(line));
      if (at >= 0) return { x: at % pitch, y: Math.floor(at / pitch) - row };
    }
  }
  return null;
}

async function shot(px, pal, w, h, name) {
  const { mkdirSync } = await import('node:fs'), { writePNG } = await import('../frame.mjs');
  mkdirSync(SHOTS, { recursive: true });
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { const k = px[i] * 3; rgb[i * 3] = pal[k]; rgb[i * 3 + 1] = pal[k + 1]; rgb[i * 3 + 2] = pal[k + 2]; }
  writePNG(`${SHOTS}/${name}.png`, rgb, w, h, 1);
}

async function shotRGBA(px, w, h, name) {
  const { mkdirSync } = await import('node:fs'), { writePNG } = await import('../frame.mjs');
  mkdirSync(SHOTS, { recursive: true });
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { rgb[i * 3] = px[i * 4]; rgb[i * 3 + 1] = px[i * 4 + 1]; rgb[i * 3 + 2] = px[i * 4 + 2]; }
  writePNG(`${SHOTS}/${name}.png`, rgb, w, h, 1);
}

const M = (v) => (v / 1e6).toFixed(2);
const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
let failed = false;
for (const name of names.length ? names : Object.keys(CASES)) {
  const c = { ...CASES[name], name };
  if (!CASES[name]) { console.log(`x11-hle: no program '${name}' (${Object.keys(CASES).join(', ')})`); failed = true; continue; }
  const img = findImage(c.image);
  if (!ready(img)) { console.log(`x11-hle: ${name} skipped -- ${c.image} is not built in the OASIS cache (node tools/oasis.mjs run ${c.image})`); continue; }
  const root = await linuxRoot(img), n = Number(arg('frames', c.frames));
  if (c.gl) {
    const refImg = findImage(c.refImage);
    if (!ready(refImg)) { console.log(`x11-hle: ${name} skipped -- ${c.refImage} is not built in the OASIS cache`); continue; }
    const g = { glx: await runGL(c, root, n, false) };
    if (!has('hle')) g.fxmesa = await runGL(c, await linuxRoot(refImg), n, true);
    for (const [k, r] of Object.entries(g)) {
      const f = r.frames, per = f.length > 1 ? (f.at(-1).cycles - f[0].cycles) / (f.length - 1) : 0;
      console.log(`${name} ${k}: ${f.length} frames of ${f.length ? `${f[0].w}x${f[0].h}` : '-'}; the program started at ${M(r.execAt)} M instructions, its first frame ` +
        `${f.length ? M(f[0].cycles - r.execAt) : '-'} M later, then ${M(per)} M a frame; ${r.host.toFixed(0)} s of host time`);
      if (!f.length) { console.log(r.text.slice(-1500)); failed = true; }
    }
    if (g.fxmesa) {
      // Frame by frame: the pixels that differ, and by how much at most.
      let same = 0, worst = 0, worstK = -1;
      const k = Math.min(g.glx.frames.length, g.fxmesa.frames.length);
      for (let i = 0; i < k; i++) {
        const a = g.glx.frames[i], b = g.fxmesa.frames[i];
        if (a.hash === b.hash) { same++; continue; }
        if (a.w !== b.w || a.h !== b.h) { worst = 1; worstK = i; continue; }
        let d = 0; for (let j = 0; j < a.px.length; j += 4) if (a.px[j] !== b.px[j] || a.px[j + 1] !== b.px[j + 1] || a.px[j + 2] !== b.px[j + 2]) d++;
        if (d / (a.w * a.h) > worst) { worst = d / (a.w * a.h); worstK = i; }
      }
      console.log(`${name}: ${same} of ${k} frames identical to ref_gl's on fxMesa; the others differ in ${(100 * worst).toFixed(2)}% of their pixels at most${worstK >= 0 ? ` (frame ${worstK})` : ''}`);
      if (k < n || worst > 0.01) failed = true;
    }
    continue;
  }
  const res = {};
  for (const server of has('hle') ? [false] : [false, true]) {
    const k = server ? 'server' : 'hle', r = res[k] = await run(c, root, n, server, res.hle && res.hle.frames), f = r.frames;
    r.first = f.length ? f[0].cycles - r.execAt : 0;
    r.per = f.length > 1 ? (f.at(-1).cycles - f[0].cycles) / (f.length - 1) : 0;
    console.log(`${name} ${k}: ${f.length} frames; the program started at ${M(r.execAt)} M instructions, its first frame ${M(r.first)} M later, ` +
      `then ${M(r.per)} M a frame; ${M(r.cycles)} M in all, ${r.host.toFixed(0)} s of host time${r.win ? `; its window at ${r.win.x},${r.win.y}` : ''}`);
    const timed = /timed \d+ gametics in \d+ realtics/.exec(r.text);
    if (timed) console.log(`${name} ${k}: ${timed[0]}`);
    if (!f.length) { console.log(r.text.slice(-1500)); failed = true; }
  }
  if (res.server) {
    // Each frame the server showed is one the HLE run put, in the same order, and none is missing: all of
    // them for DOOM (its run ends with the demo), the first n for Quake II (both runs stop after them).
    const H = res.hle.frames.map((f) => f.hash).slice(0, name === 'doom' ? undefined : n);
    const S = res.server.frames.map((f) => f.hash).slice(0, H.length);
    const same = S.filter((h, k) => h === H[k]).length;
    const ok = S.length === H.length && same === H.length;
    if (!ok && VERBOSE) console.error('first difference at frame', S.findIndex((h, k) => h !== H[k]));
    console.log(`${name}: ${same} of ${H.length} frames the same on the server as put by the HLE run; ` +
      `the first frame from the machine's start ${(res.server.frames[0].cycles / res.hle.frames[0].cycles).toFixed(1)}x sooner without the server, ` +
      `from the program's start ${(res.server.first / res.hle.first).toFixed(2)}x; per frame ${(res.server.per / res.hle.per).toFixed(2)}x`);
    if (!ok) failed = true;
  }
}
console.log(failed ? 'x11-hle: FAILED' : 'x11-hle: ok');
process.exitCode = failed ? 1 : 0;
