// harness.mjs — an X program that draws with OpenGL, on MIRAGE-LINUX with libX11 and libGL made in JavaScript:
// the x86-64 ones (src/hle/x11-64.js, gl64.js) for an ELF64 program, the i386 ones (src/hle/x11.js) for an
// ELF32 one, both over PRISM's gl.js on its software rasteriser. Shared by tools/test-x64-gl.mjs (the gate)
// and tools/x64-gl/run.mjs (by hand).
import { createHash } from 'node:crypto';
import { Machine } from '../../src/machine.js';
import { installLinux } from '../../src/linux.js';
import { installLinux64, enableLinux64 } from '../../src/cpu64/linux64.js';
import { installHLE, installHLE64 } from '../../src/hle/index.js';
import { prismM, prismEntries } from '../../src/hle/prism-gl.js';
import { gl as glTable } from '../../src/hle/gl.js';
import { guestMemory } from '../../src/hle/memory.js';

/**
 * Run `elf` (x86-64 or i386) with `argv`; `files`: Map path -> bytes put in the guest's tree first (ld.so, the
 * program). `max`: guest instructions; `engine`: cpu64's ('rec' or 'interp'). Each glXSwapBuffers is a frame:
 * the picture swapped (gl.js readPixels: RGBA, top row first), its hash, and its pixels when `keep(index)`.
 * `prepare(M)`: called with PRISM's environment once the libraries are in. Returns { status, signal, stdout, stderr,
 * frames: [{ hash, w, h, px }], instret, fault, unimplemented }.
 * `mixed`: an i386 program that execs an x86-64 one (the 4k intros' droppers: vondehi's stub, a shell script and
 * xzcat): the machine runs i386 first, cpu64 from the first ELF64 exec (enableLinux64), the x86-64 libraries
 * installed from the start. `max` then counts both CPUs' instructions. `maxFrames`: the run stops after so many
 * frames (an X program that redraws at each Expose, which PRISM's XNextEvent hands it whenever nothing else comes).
 */
export async function runGL(elf, argv, { files = new Map(), env = ['PATH=/usr/bin:/bin', 'HOME=/root', 'DISPLAY=:0'], max = 3e9, engine, keep = () => false, prepare = null, mixed = false, trace = null, onLinux = null, maxFrames = Infinity } = {}) {
  const x64 = elf[18] === 62 && !mixed;
  const mc = new Machine({ memSize: 256 << 20, ramSize: 256 << 20, cpu: '686' });
  const out = [[], [], []];
  const lx = installLinux(mc, { onOutput: (fd, b) => { out[fd === 2 ? 2 : 1].push(...b); } });
  lx.mkdir('/w'); lx.mkdir('/tmp');
  for (const [name, bytes] of files) lx.addFile(name, bytes);
  lx.chdir('/w');
  lx.epoch = 1700000000;
  if (onLinux) onLinux(lx, mc);                                 // a look at the system (run.mjs --trace: the i386 calls)
  const { installGL } = await import('../../vendor/prism/src/env/gl.js');
  const M = prismM(lx, mc.mem), gl = installGL(M, { backend: 'soft' });
  // A GL program's frames are its swaps; one that draws with Xlib's requests alone has the window's (the window's
  // background shown before a GL program's first swap is not counted).
  const swaps = [], shown = [];
  const frame = (list, px, w, h) => list.push({ hash: createHash('sha1').update(px).digest('hex').slice(0, 16), w, h, px: keep(list.length) ? px : null });
  const swap = () => frame(swaps, gl.readPixels(), gl.state.win.width, gl.state.win.height);
  // A window drawn by core requests (x11-64.js onFrame): its 32-bit pixels, made RGBA as gl.js's are.
  const gm = guestMemory(lx, mc.mem);
  const drawn = ({ addr, w, h }) => {
    const b = gm.bytes(addr, w * h * 4), px = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) { px[4 * i] = b[4 * i + 2]; px[4 * i + 1] = b[4 * i + 1]; px[4 * i + 2] = b[4 * i]; px[4 * i + 3] = 255; }
    frame(shown, px, w, h);
  };
  let k = null;
  if (x64 || mixed) {
    if (x64) k = installLinux64(lx, mc, { engine }); else enableLinux64(lx, mc, { engine });
    if (k && trace) k.trace = [];
    const { xlib64 } = await import('../../src/hle/x11-64.js');
    const { glxLibrary64 } = await import('../../src/hle/gl64.js');
    const X = await xlib64(lx, mc.mem, M, { onFrame: drawn });
    const GL = await glxLibrary64(lx, mc.mem, M, X, { onSwap: swap });
    for (const f of installHLE64(lx, mc.mem, [...X.libs, GL], trace ? { trace } : {}).files) { lx.addFile(f.path, f.bytes); for (const l of f.links) lx.addFile(l, f.bytes); }
    if (x64) k.load(elf, argv, env); else lx.load(elf, argv, env);
  } else {
    const { xlib, glxLibrary } = await import('../../src/hle/x11.js');
    const X = await xlib(lx, mc.mem, M);
    const libs = [...X.libs, await glxLibrary(lx, mc.mem, M, X, prismEntries(M, glTable()), { onSwap: swap })];
    for (const f of installHLE(lx, mc.mem, mc.cpu, libs, {}, { entries: true })) { lx.addFile(f.path, f.bytes); for (const l of f.links) lx.addFile(l, f.bytes); }
    lx.load(elf, argv, [...env, 'LD_LIBRARY_PATH=/usr/X11R6/lib']);            // where x11.js puts libX11, as XFree86 did
  }
  if (prepare) prepare(M);                                      // a test's look at PRISM's functions (M.rt) before the run
  let fault = null;
  const both = () => mc.cpu.cycles + (lx.x64 && lx.x64.cpu ? lx.x64.cpu.instret : 0);
  const enough = () => swaps.length + shown.length >= maxFrames;
  if (x64) {
    for (let r; !lx.done && k.cpu.instret < max && !enough() && r !== 'wait';) r = k.run(Math.min(1e5, max - k.cpu.instret));
    fault = k.fault || null;
  } else if (mixed) {
    // Every process waiting for good (an X program in XNextEvent with no more events): the count stands still.
    let still = 0;
    while (!lx.done && both() < max && !(lx.x64 && lx.x64.fault) && still < 1000 && !enough()) {
      const before = both();
      mc.runSlice(2000);                                         // cpu64: 100,000 instructions, so a frame cap is checked often
      still = both() === before ? still + 1 : 0;
      if (trace && lx.x64 && !lx.x64.trace) lx.x64.trace = [];
      if (lx.x64 && lx.x64.trace && lx.x64.trace.length > 4000) lx.x64.trace.splice(0, 2000);
    }
    k = lx.x64 || null; fault = (k && k.fault) || null;
  } else { while (!lx.done && mc.cpu.cycles < max) mc.runSlice(200000); }
  if (mc.rec && mc.rec.reset) mc.rec.reset();                  // one machine at a time
  return {
    status: lx.done ? lx.status : -1, signal: lx.signal, stdout: new TextDecoder().decode(Uint8Array.from(out[1])), stderr: new TextDecoder().decode(Uint8Array.from(out[2])),
    frames: swaps.length ? swaps : shown, instret: x64 ? k.cpu.instret : mixed ? both() : mc.cpu.cycles, fault, unimplemented: k ? k.unimplemented : null, syscalls: k && k.trace ? k.trace : null,
  };
}
