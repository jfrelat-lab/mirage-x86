// run.mjs — run a static i386 Linux program on MIRAGE-LINUX (src/linux.js), from the command line.
//
//   node tools/linux/run.mjs <program> [args...]
//
// Its stdout and stderr go to ours and its exit status becomes ours, so a run compares directly with
// the oracle: `docker run --rm --platform linux/386 -v $PWD:/w i386/debian /w/<program> [args...]`.
// The program's directory is mounted at /w and is the working directory, as with `-v dir:/w -w /w`;
// our stdin is the program's. With MIRAGE_LXROOT=<dir> that directory is the root file system instead
// (a Debian i386 tree from `docker export`), read as the program asks for it, and <program> is a path
// in it: MIRAGE_LXROOT=rootfs node tools/linux/run.mjs /bin/ls -l /etc. MIRAGE_LXCWD sets the
// working directory there. MIRAGE_VGA=cirrus puts a Cirrus CL-GD5446 on the VGA. MIRAGE_LXFB=1024x768 sizes /dev/fb0 (32 bits). MIRAGE_CPU (default 686), MIRAGE_LXMEM (MiB of RAM, default 64), MIRAGE_LXTRACE=1 lists the system
// calls that were not answered, MIRAGE_LXWALLCLOCK=1 gives the program the host's clock (benchmarks),
// MIRAGE_LXSTATS=1 prints the instructions run and the host time they took. MIRAGE_WASITRACE=1 lists a
// WebAssembly program's WASI calls and their answers.
// MIRAGE_LXSHOT=<dir> writes the screen as PNG every MIRAGE_LXSTEP guest seconds (default 10), through
// src/video.js as the browser draws it; MIRAGE_LXSECS stops the run after that many guest seconds —
// for programs that never exit on their own (Quake, DOOM). MIRAGE_LXWAV=<file.wav> records what the
// program played on /dev/dsp, at the rate it set — what a listener would have heard. MIRAGE_LXCOMMIT=<dir>
// writes what a successful run changed in the file tree into <dir> (an OASIS `run` layer).
import { readFileSync, readdirSync, statSync, lstatSync, readlinkSync } from 'fs';
import { basename, dirname, join } from 'path';
import { Machine } from '../../src/machine.js';
import { installLinux, vramFor } from '../../src/linux.js';
import { installBIOS } from '../../src/bios.js';

const [prog, ...args] = process.argv.slice(2);
if (!prog) { console.error('usage: node tools/linux/run.mjs <program> [args...]'); process.exit(2); }
const lxRam = (Number(process.env.MIRAGE_LXMEM) || 64) << 20;
// A Cirrus (MIRAGE_VGA=cirrus) has its 32 MiB aperture above the RAM, as on a PCI bus (src/bios.js):
// the address space twice the RAM (a power of two), 64 MiB at least: the aperture is 32 MiB-aligned.
// MIRAGE_X87=exact: the x87 in 80-bit precision (src/fpu-exact.js; an image's machine.x87).
const x87 = process.env.MIRAGE_X87 === 'exact' ? { x87: 'exact', fpuExact: (await import('../../src/fpu-exact.js')).installFPUExact } : {};
const mc = new Machine({ memSize: process.env.MIRAGE_VGA === 'cirrus' ? Math.max(lxRam * 2, 64 << 20) : lxRam, ramSize: lxRam, cpu: process.env.MIRAGE_CPU || '686', ...x87 });
installBIOS(mc, vramFor(process.env.MIRAGE_LXFB) ? { vram: vramFor(process.env.MIRAGE_LXFB) } : {});   // the PC's devices: the VGA SVGAlib programs, the keyboard (more card for a large /dev/fb0)
const lx = installLinux(mc, { realTime: !!process.env.MIRAGE_LXWALLCLOCK, onOutput: (fd, b) => (fd === 2 ? process.stderr : process.stdout).write(Buffer.from(b)) });
if (process.env.MIRAGE_LXNET) lx.connectNet((await import('../net-node.mjs')).nodeNet({ all: process.env.MIRAGE_LXNET === 'all' }));   // the host's network: the Internet, or everything it reaches
const mount = (dir, at) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f), st = statSync(p);
    if (st.isDirectory()) { lx.mkdir(at + '/' + f); mount(p, at + '/' + f); } else if (st.size < 64 << 20) lx.addFile(at + '/' + f, readFileSync(p));
  }
};
const ROOT = process.env.MIRAGE_LXROOT, SPEC = process.env.MIRAGE_LXROOTSPEC;
if (SPEC) {                                    // an OASIS image's layers (tools/oasis.mjs): several roots, files and links on top
  const { hostOver } = await import('../oasis.mjs');
  const s = JSON.parse(readFileSync(SPEC, 'utf8'));
  lx.host = hostOver({ dirs: s.dirs, files: new Map(s.files), links: new Map(s.links), mkdirs: new Set(s.mkdirs) });
  lx.chdir(process.env.MIRAGE_LXCWD || '/');
} else if (ROOT) {
  const at = (p) => join(ROOT, p);
  lx.host = {
    lstat: (p) => {
      let st; try { st = lstatSync(at(p)); } catch { return null; }
      const meta = { mode: st.mode, mtime: Math.floor(st.mtimeMs / 1000), nlink: st.nlink };
      return st.isSymbolicLink() ? { type: 'link', target: readlinkSync(at(p)), ...meta }
        : st.isDirectory() ? { type: 'dir', ...meta } : { type: 'file', size: st.size, ...meta };
    },
    read: (p) => new Uint8Array(readFileSync(at(p))),
    list: (p) => { try { return readdirSync(at(p)); } catch { return []; } },
  };
  lx.chdir(process.env.MIRAGE_LXCWD || '/');
} else { lx.mkdir('/w'); lx.mkdir('/tmp'); mount(dirname(prog), '/w'); lx.chdir('/w'); }
// The guest's clock starts at the host's present, as the oracle's does (ls -l prints a recent file's
// time and an older one's year); it then runs with the guest's cycles, or the wall clock.
lx.epoch = Math.floor(Date.now() / 1000);
if (!process.stdin.isTTY) { try { lx.stdin = new Uint8Array(readFileSync(0)); } catch { /* no stdin */ } }
// MIRAGE_LXHLE=sdl12,sdl2,gl,glu,asound,x11: libSDL-1.2.so.0, libGL.so.1, libGLU.so.1, libasound.so.2 (and libX11.so.6) made in JavaScript (src/hle) in
// /usr/lib, on a backend that records (src/hle/trace.js); what they were asked is printed at the end.
let hleTrace = null;
if (process.env.MIRAGE_LXHLE) {
  const { installHLE } = await import('../../src/hle/index.js');
  const { traceBackend } = await import('../../src/hle/trace.js');
  const { sdl12 } = await import('../../src/hle/sdl12.js'), { sdl2 } = await import('../../src/hle/sdl2.js');
  const { gl, glu, glut } = await import('../../src/hle/gl.js');
  const { asound } = await import('../../src/hle/asound.js');
  const { fxmesa, glide } = await import('../../src/hle/fxmesa.js');
  const { prismM } = await import('../../src/hle/prism-gl.js');
  const M = prismM(lx, mc.mem); M.gl = { resize() {} };                    // an OpenGL window of SDL's, on the recorder
  const pick = { sdl12: () => sdl12(lx, mc.mem, M, { onFrame: (f) => { lx.xframe = f; hleTrace.swap(); } }), sdl2: () => sdl2(lx, mc.mem, M), gl, glu, glut, asound, fxmesa: () => fxmesa(gl()), glide };
  hleTrace = traceBackend();
  const libs = (await Promise.all(process.env.MIRAGE_LXHLE.split(',').map((n) => pick[n] && pick[n]()))).filter(Boolean);
  // x11: libX11.so.6 and libXext.so.6 on PRISM's Xlib (src/hle/x11.js), not recorded: the program's own X
  // window with no server; the last frame it put is MIRAGE_LXSHOT's picture.
  if (process.env.MIRAGE_LXHLE.split(',').includes('x11')) {
    const { xlib } = await import('../../src/hle/x11.js');
    const X = await xlib(lx, mc.mem, prismM(lx, mc.mem), { onFrame: (f) => { lx.xframe = f; } });
    libs.push(...X.libs);
  }
  for (const f of installHLE(lx, mc.mem, mc.cpu, libs, hleTrace)) { lx.addFile(f.path, f.bytes); for (const l of f.links) lx.addFile(l, f.bytes); }
}
// MIRAGE_LXHLE64=rt-64: the C runtime's leaf functions in JavaScript for x86-64 programs (src/hle/rt64.js), preloaded;
// the calls each got are printed at the end with MIRAGE_LXSTATS.
let calls64 = null, preload64 = '';
if (process.env.MIRAGE_LXHLE64) {
  if (process.env.MIRAGE_LXHLE64 !== 'rt-64') throw new Error(`MIRAGE_LXHLE64: no library '${process.env.MIRAGE_LXHLE64}' (rt-64)`);
  const { installHLE64 } = await import('../../src/hle/index.js'), { rt64, preloads } = await import('../../src/hle/rt64.js'), libs = [rt64()];
  calls64 = new Map(); preload64 = preloads(libs, '/usr/lib');
  for (const f of installHLE64(lx, mc.mem, libs, { trace: (n) => calls64.set(n, (calls64.get(n) || 0) + 1) }).files) lx.addFile(f.path, f.bytes);
}
const image = ROOT || SPEC ? lx.readFile(prog) : new Uint8Array(readFileSync(prog));
if (!image) { console.error(`mirage-linux: ${prog}: not found under ${ROOT || 'the image'}`); process.exit(127); }
if (process.env.MIRAGE_WASITRACE) lx.wasiTrace = (line) => process.stderr.write('wasi: ' + line + '\n');   // a WebAssembly program's calls (src/wasi.js)
if (process.env.MIRAGE_LXCONSOLE) lx.consoleStdio();   // stdio on /dev/tty1, a virtual console (SVGAlib wants one)
const extraEnv = Object.entries(JSON.parse(process.env.MIRAGE_LXENV || '{}')).map(([k, v]) => `${k}=${v}`);
if (process.env.MIRAGE_LXFB) { const [w, h] = process.env.MIRAGE_LXFB.split('x').map(Number); lx.setFb(w, h); }   // /dev/fb0's size (machine.fb)
if (process.env.MIRAGE_LXHZ) lx.hz = Number(process.env.MIRAGE_LXHZ) || 0;   // a 1997 kernel's timeouts (machine.hz)
if (preload64) extraEnv.push(`LD_PRELOAD=${preload64}`);
// MIRAGE_LXRUNAS=<user[:group]>: run as an image's own user (a Docker image's User, entry.user), resolved in its
// /etc/passwd: its ids, USER, LOGNAME, and its HOME unless the image sets one. Else MIRAGE_LXUSER names uid 0.
let home = JSON.parse(process.env.MIRAGE_LXENV || '{}').HOME || '/root';
if (process.env.MIRAGE_LXRUNAS) { const u = lx.runAs(process.env.MIRAGE_LXRUNAS); extraEnv.push(`USER=${u.name}`, `LOGNAME=${u.name}`); if (!JSON.parse(process.env.MIRAGE_LXENV || '{}').HOME) home = u.home; }
else if (process.env.MIRAGE_LXUSER) { const u = lx.setUser(process.env.MIRAGE_LXUSER); extraEnv.push(`USER=${u}`, `LOGNAME=${u}`); }   // the user's name (oasis run: the host's)
// An x86-64 program (an amd64 image's): cpu64's recompiler over the same kernel (src/cpu64/linux64.js).
// A script (an image's docker-entrypoint.sh) is its interpreter's.
const elf = lx.entryOf(image);
if (elf && elf.length > 18 && elf[4] === 2 && elf[18] === 62) (await import('../../src/cpu64/linux64.js')).enableLinux64(lx, mc, { engine: process.env.MIRAGE_X64ENGINE || 'rec' });
lx.load(image, [ROOT || SPEC ? prog : '/w/' + basename(prog), ...args], ['PATH=/usr/local/bin:/usr/bin:/bin', `HOME=${home}`, 'LANG=C', ...extraEnv.filter((kv) => !kv.startsWith('HOME='))]);
// A guest second as the guest's clock counts it (lx.mono): 18.2 PIT ticks were 3.3 million cycles,
// a thirtieth of one — MIRAGE_LXSECS=600 stopped after 20 of the program's seconds.
const SEC = mc.cyclesPerSecond || 1e8, SECS = Number(process.env.MIRAGE_LXSECS) || 0;
const LIMIT = SECS ? SECS * SEC : 2e10;
const SHOT = process.env.MIRAGE_LXSHOT, STEP = (Number(process.env.MIRAGE_LXSTEP) || 10) * SEC;
let shoot = null;
if (SHOT) {
  const { mkdirSync } = await import('fs');
  const { Video } = await import('../../src/video.js');
  const { writePNG } = await import('../frame.mjs');
  mkdirSync(SHOT, { recursive: true });
  const canvas = { width: 0, height: 0, getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }) };
  const v = new Video(mc, canvas); v.font = mc.font;
  let next = STEP;
  shoot = (last = false) => {
    if (!last && mc.cpu.cycles < next) return;
    const t = last ? 'end' : Math.round(next / SEC); if (!last) next += STEP;
    let W, H, rgb;
    if (lx.xframe) {                             // an X window on MIRAGE's libX11: its 8-bit frame through its palette, or its pixels
      const f = lx.xframe, at = (p) => mc.mem.u8[lx.phys(p)] ?? 0;
      W = f.width; H = f.height; rgb = new Uint8Array(W * H * 3);
      if (f.rgba) for (let i = 0; i < W * H; i++) { rgb[i * 3] = f.rgba[i * 4 + 2]; rgb[i * 3 + 1] = f.rgba[i * 4 + 1]; rgb[i * 3 + 2] = f.rgba[i * 4]; }   // drawn with requests: the window's BGRA pixels
      else for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = at(f.data + y * f.bpl + x) * 3, o = (y * W + x) * 3; rgb[o] = f.palette[c]; rgb[o + 1] = f.palette[c + 1]; rgb[o + 2] = f.palette[c + 2]; }
    } else {
      v.frame = 16; v.render();                  // as tools/v86/bootshot.mjs: v.u32 holds the picture
      W = v.imgW; H = v.imgH; rgb = new Uint8Array(W * H * 3);
      for (let i = 0; i < W * H; i++) { const p = v.u32[i]; rgb[i * 3] = p & 0xff; rgb[i * 3 + 1] = (p >> 8) & 0xff; rgb[i * 3 + 2] = (p >> 16) & 0xff; }
    }
    writePNG(join(SHOT, `${basename(prog)}-${String(t).padStart(5, '0')}.png`), rgb, W, H, 1);   // and -00end.png when the run ends
    console.error(`mirage-linux: ${t}s ${W}x${H} -> ${SHOT}`);
  };
}
const WAV = process.env.MIRAGE_LXWAV, played = [];
let wavRate = 0;
const record = () => { if (!WAV || !mc.dsp) return; const { rate, samples } = mc.dsp.drain(); if (samples.length) { wavRate = rate; for (const v of samples) played.push(v); } };
const hostT0 = performance.now(), cyc0 = mc.cpu.cycles, exec0 = mc.rec.stats.exec;
lx.wasmWait = true;                             // a WebAssembly program's reads wait (JSPI), its loop below awaiting it
// MIRAGE_LXPROF=1: what the run is made of, by program -- each slice's instructions and host time charged to
// the program it began in (its argv, as execve gave it): x86 programs count instructions, an HLE node host
// time (its JavaScript runs on the host's engine, the machine waiting); a summary on stderr at the end.
// MIRAGE_LXPROF=lib: by library and function besides (libprof.mjs), from MIRAGE_LXPROFFROM guest seconds on.
const LIBS = process.env.MIRAGE_LXPROF === 'lib' ? (await import('./libprof.mjs')).libProfile(mc, lx) : null, LIBSFROM = (Number(process.env.MIRAGE_LXPROFFROM) || 0) * (mc.cyclesPerSecond || 1e8);
const PROF = process.env.MIRAGE_LXPROF ? new Map() : null, labels = new Map();
if (PROF) {
  const load0 = lx.load;
  lx.load = (elf, argv, envp) => { const r = load0(elf, argv, envp); labels.set(lx.pid, argv.slice(0, 3).map((a) => String(a).replace(/^.*\/node_modules\//, '~/')).join(' ').slice(0, 90)); return r; };
}
while (!lx.done && mc.cpu.cycles < LIMIT) {
  const c0 = mc.cpu.cycles, t0 = PROF ? performance.now() : 0, who = PROF ? labels.get(lx.pid) || lx.exe : null;
  mc.runSlice(LIBS ? 20011 : 200000); if (LIBS && !lx.done && mc.cpu.cycles >= LIBSFROM) LIBS.tick(); if (mc.pending) await lx.settle(); else if (lx.net && lx.net.busy()) await new Promise(setImmediate);   // a program that polls: the host's sockets get their turn
  if (PROF) { let e = PROF.get(who); if (!e) PROF.set(who, e = { n: 0, ms: 0, slices: 0 }); e.n += mc.cpu.cycles - c0; e.ms += performance.now() - t0; e.slices++; }
  if (shoot) shoot(); record();
}
if (PROF) {
  const all = [...PROF], N = all.reduce((a, [, e]) => a + e.n, 0), MS = all.reduce((a, [, e]) => a + e.ms, 0);
  console.error(`mirage-linux: profile -- ${(N / 1e6).toFixed(0)} M instructions, ${(MS / 1000).toFixed(1)} s of host time, ${all.length} programs`);
  for (const [k, e] of all.sort((a, b) => b[1].ms - a[1].ms).slice(0, 40)) console.error(`${(e.ms / 1000).toFixed(1).padStart(8)} s ${(e.n / 1e6).toFixed(0).padStart(8)} M ${String(e.slices).padStart(7)} slices  ${k}`);
}
if (LIBS) console.error(LIBS.report());
if (process.env.MIRAGE_LXSTATS) {               // what a benchmark's score is made of: instructions and host time
  const n = mc.cpu.cycles - cyc0, s = (performance.now() - hostT0) / 1000;
  const x64 = lx.x64 && lx.x64.cpu, d = x64 ? x64.rec && x64.rec.stats : null;   // an x86-64 program: cpu64's count (instructions retired)
  console.error(`mirage-linux: ${(n / 1e6).toFixed(1)} M instructions in ${s.toFixed(2)} s of host time, ${(n / s / 1e6).toFixed(0)} M a second, ${x64 ? 'x86-64' : (n / (mc.rec.stats.exec - exec0)).toFixed(1) + ' a dispatch'}`);
  if (calls64) console.error('mirage-linux: rt-64: ' + [...calls64].sort((a, b) => b[1] - a[1]).map(([name, k]) => `${name} ${k}`).join(', '));
  if (d) console.error(`mirage-linux: x86-64: ${(x64.instret / 1e6).toFixed(1)} M retired by the last program; recompiler ${JSON.stringify(d)}`);
  const st = mc.rec.stats;                       // what the recompiler did for it: translations, flushes of its cache, invalidations by writes
  console.error(`mirage-linux: ${st.compiles} blocks compiled (${st.memoHits} from the memo), ${st.flushes} cache flushes, ${st.invalidations} invalidations, ${st.t2compiles} tier-2 regions`);
}
if (shoot) shoot(true);                         // the screen as the run left it
if (WAV) {
  const { writeFileSync } = await import('fs');
  const n = played.length, b = Buffer.alloc(44 + n * 2), r = wavRate || 11025;
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(r, 24); b.writeUInt32LE(r * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, played[i])), 44 + i * 2);
  writeFileSync(WAV, b); console.error(`mirage-linux: ${(n / 2 / r).toFixed(1)} s of sound at ${r} Hz -> ${WAV}`);
}
if (hleTrace) { const t = hleTrace.summary(); console.error('hle:', JSON.stringify({ mode: t.mode, ...(t.gamma !== undefined ? { gamma: t.gamma } : {}), frames: t.frames, calls: t.calls })); for (const s of t.shaders) console.error('hle shader:\n' + s); }
if (!lx.done && SECS) { console.error(`mirage-linux: stopped after ${SECS} guest seconds`); process.exit(0); }
if (!lx.done) { console.error('mirage-linux: still running after', LIMIT, 'cycles'); process.exit(124); }
if (lx.signal) {
  const f = lx.faultInfo;
  console.error(`mirage-linux: signal ${lx.signal}` + (f ? ` (exception ${f.n} err ${f.err} at eip ${f.eip.toString(16)}, cr2 ${f.cr2.toString(16)})` : ''));
}
const COMMIT = process.env.MIRAGE_LXCOMMIT;
if (COMMIT && lx.done && !lx.signal && lx.status === 0) {      // an OASIS `run` layer: what the run changed, as a tree
  const { mkdirSync, writeFileSync, symlinkSync, chmodSync, utimesSync, rmSync } = await import('fs');
  const c = lx.changes(), at = (p) => join(COMMIT, p);
  for (const d of c.dirs) { mkdirSync(at(d.path), { recursive: true }); if (d.mode !== undefined) chmodSync(at(d.path), d.mode | 0o700); }
  for (const f of c.files) {
    mkdirSync(dirname(at(f.path)), { recursive: true }); writeFileSync(at(f.path), f.bytes);
    chmodSync(at(f.path), f.mode === undefined ? 0o644 : f.mode | 0o600);
    if (f.mtime) utimesSync(at(f.path), f.mtime, f.mtime);           // make compares them: a built file stays newer than its source
  }
  for (const l of c.links) { mkdirSync(dirname(at(l.path)), { recursive: true }); rmSync(at(l.path), { force: true }); symlinkSync(l.target, at(l.path)); }
  writeFileSync(join(COMMIT, '.oasis-gone'), JSON.stringify(c.removed));
  console.error(`mirage-linux: committed ${c.files.length} files, ${c.dirs.length} directories, ${c.links.length} links, ${c.removed.length} removals -> ${COMMIT}`);
}
if (process.env.MIRAGE_LXTRACE && lx.unimplemented.size) console.error('unanswered system calls:', [...lx.unimplemented].map(([n, c]) => `${n}x${c}`).join(' '));
if (process.env.MIRAGE_LXTRACE && lx.x64 && lx.x64.unimplemented.size) console.error('unanswered x86-64 system calls:', [...lx.x64.unimplemented].map(([n, c]) => `${n}x${c}`).join(' '));
process.exitCode = lx.status;
