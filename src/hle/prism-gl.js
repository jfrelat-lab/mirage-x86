// prism-gl.js — MIRAGE-LINUX's libGL and libGLU answered by PRISM's own gl.js and glu.js (the
// vendor/prism submodule: one OpenGL for both projects, ROADMAP O9), drawn by gl.js's WebGL2
// rasteriser, on MIRAGE's paged guest memory. PRISM's environment modules read a flat memory (M.u8[p],
// M.mod.dv), those not yet written on the guest interface: they get an M whose u8 is a Proxy over the page
// map and whose dv is a DataView-like object over the same. The others (x11.js, sdl12.js) take M.guest (guest.js).
// libasound is MIRAGE's (asound.js), the sound the emulated card.
import { guestMemory } from './memory.js';
import { pagedGuest } from './guest.js';
import { gl as glTable, glu as gluTable, glut as glutTable } from './gl.js';
import { asound } from './asound.js';
import { sdl12 } from './sdl12.js';
import { sdl2 } from './sdl2.js';
import { fxmesa, glide } from './fxmesa.js';
import { xinput } from './xinput.js';
import { moreX11 } from './x11-more.js';

/** An M as PRISM's environment modules take it, over a Linux guest's memory. */
export function prismM(lx, mem) {
  const m = guestMemory(lx, mem);
  const u8 = new Proxy({}, {
    get(_, k) {
      if (typeof k === 'string' && /^\d+$/.test(k)) return m.r8(+k);
      if (k === 'slice' || k === 'subarray') return (a, b) => m.bytes(a, b - a);
      if (k === 'set') return (src, at = 0) => m.write(at, src instanceof Uint8Array ? src : Uint8Array.from(src));
      if (k === 'fill') return (v, a, b) => m.write(a, new Uint8Array(b - a).fill(v));
      if (k === 'copyWithin') return (to, a, b) => m.write(to, m.bytes(a, b - a));
      if (k === 'length' || k === 'byteLength') return 0x100000000;
      return undefined;
    },
    set(_, k, v) { m.w8(+k, v); return true; },
  });
  const tmp = new DataView(new ArrayBuffer(8));
  const dv = {
    getUint8: (p) => m.r8(p), getInt8: (p) => (m.r8(p) << 24) >> 24, setUint8: (p, v) => m.w8(p, v), setInt8: (p, v) => m.w8(p, v),
    getUint16: (p) => m.r16(p), getInt16: (p) => (m.r16(p) << 16) >> 16, setUint16: (p, v) => m.w16(p, v), setInt16: (p, v) => m.w16(p, v),
    getUint32: (p) => m.r32(p), getInt32: (p) => m.r32(p) | 0, setUint32: (p, v) => m.w32(p, v), setInt32: (p, v) => m.w32(p, v),
    getFloat32: (p) => m.f32(p), getFloat64: (p) => m.f64(p),
    setFloat32: (p, v) => { tmp.setFloat32(0, v, true); m.w32(p, tmp.getUint32(0, true)); },
    setFloat64: (p, v) => { tmp.setFloat64(0, v, true); m.w32(p, tmp.getUint32(0, true)); m.w32(p + 4, tmp.getUint32(4, true)); },
  };
  const cstr = (p) => m.str(p);
  const intern = (bytes) => { const p = lx.alloc(bytes.length); m.write(p, Uint8Array.from(bytes)); return p; };
  const guest = pagedGuest(lx, mem);
  const rt = { calloc: guest.calloc, free: guest.free, malloc: guest.malloc };
  return { u8, cstr, rt, mod: { dv, cstr, intern }, guest };
}

/**
 * What PRISM's gl.js does not have yet, in its own terms (requested of PRISM; each only where it is missing):
 * glScaled as gl.js does glTranslated (single precision), glIsList for a list number glGenLists may have
 * given, and GLX's current context and drawable -- SDL's window, always (PLIB's ssgInit asks).
 */
export function shimGL(M) {
  const SHIM = { glScaled: (x, y, z) => M.rt.glScalef(Math.fround(x), Math.fround(y), Math.fround(z)), glIsList: (n) => (n ? 1 : 0),
    glXGetCurrentContext: () => 1, glXGetCurrentDrawable: () => 1 };
  for (const [k, f] of Object.entries(SHIM)) if (!M.rt[k]) M.rt[k] = f;
}

/**
 * A library whose entry points are `table`'s (MIRAGE's signatures: how to read the stack) and whose work
 * is PRISM's (M.rt: gl.js, glu.js): pointers handed over as guest addresses.
 */
export function prismEntries(M, table) {
  const fns = {};
  for (const [name, [sig, own]] of Object.entries(table.fns)) {
    if (name.startsWith('glX') && !M.rt[name]) { fns[name] = [sig, own]; continue; }   // GLX's questions, answered here
    fns[name] = [sig, (x, ...a) => {
      const f = M.rt[name];
      if (!f) throw new Error(`gl: ${name} is not in PRISM's gl.js`);
      const r = f(...a);
      return typeof r === 'number' ? r : undefined;
    }];
  }
  return { soname: table.soname, links: table.links, fns };
}

/**
 * The entry points of PRISM's gl.js that MIRAGE's own table (src/hle/gl.js) does not name, added to `fns` with the
 * parameters `builtins` (gl.js's glBuiltins) declares: glPixelTransferi, ARB_vertex_program's. A short or a byte takes its
 * value from the low bits of its stack slot, whatever the program left above.
 */
export function addBuiltins(fns, M, builtins) {
  const T = new Proxy({ ptr: () => 'p' }, { get: (o, k) => o[k] ?? k }), num = (r) => (typeof r === 'number' ? r : undefined);
  const LETTER = { INT: 'i', UINT: 'u', FLOAT: 'f', DOUBLE: 'd', p: 'p', SHORT: 'i', CHAR: 'i', SCHAR: 'i', USHORT: 'u', UCHAR: 'u' };
  const LOW = { SHORT: (v) => (v << 16) >> 16, CHAR: (v) => (v << 24) >> 24, SCHAR: (v) => (v << 24) >> 24, USHORT: (v) => v & 0xffff, UCHAR: (v) => v & 0xff };
  for (const [name, { params }] of Object.entries(builtins(T))) {
    const f = M.rt[name];
    if (fns[name] || !f || !name.startsWith('gl') || name.startsWith('glX') || params.some((p) => !LETTER[p])) continue;
    fns[name] = [params.map((p) => LETTER[p]).join(''), params.some((p) => LOW[p])
      ? (x, ...a) => num(f(...a.map((v, i) => (LOW[params[i]] ? LOW[params[i]](v) : v)))) : (x, ...a) => num(f(...a))];
  }
}

/**
 * The libraries an image's `machine.hle` names (sdl12, gl, glu, asound) for linuxrun.js: libGL.so.1 and
 * libGLU.so.1 whose entry points hand their raw arguments (pointers as guest addresses) to PRISM's
 * gl.js and glu.js, libSDL-1.2.so.0 (sdl12.js) whose OpenGL window is gl.js's framebuffer, libasound.so.2.
 * `frame()` gives the last picture SDL_GL_SwapBuffers or SDL_Flip presented (an ImageBitmap), or null, and lets the next swap go.
 * `extensions`: those of PRISM's optional ones glGetString(GL_EXTENSIONS) names besides its own.
 * `version`: what glGetString(GL_VERSION) says (machine.glVersion), PRISM's "1.1 PRISM" without: a program that loads its
 * entry points by it (GLEW: Craft's Windows build) asks for GL 2.0's only when it says so.
 * "x11": libX11.so.6 and libXext.so.6 (src/hle/x11.js), an X program's window with no X server; its frames
 * are `frame()`'s too, its keys `backend.xkeys` (PC scan codes). "glx" (after "x11"): libGL.so.1 with GLX, its
 * window an X one of x11's, its swaps `frame()`'s.
 * "x11-64" and "glx-64": the same for x86-64 programs (src/hle/x11-64.js, gl64.js), libraries with `x64` set,
 * which src/hle/index.js installHLE64 installs (in /usr/lib/x86_64-linux-gnu, where Debian's ld.so looks).
 * "rt-64": the C runtime's leaf functions for x86-64 programs (src/hle/rt64.js), preloaded.
 */
export async function prismLibraries(lx, mem, names = ['sdl12', 'gl', 'glu', 'asound'], { extensions = [], version } = {}) {
  const M = prismM(lx, mem);
  // Xlib or SDL alone (machine.hle ["x11"], ["sdl12"]: a program that draws its own pixels) needs no WebGL.
  const noGL = names.every((n) => ['x11', 'x11-64', 'sdl12', 'asound', 'rt-64'].includes(n));
  if (names.includes('glx') && !names.includes('x11')) throw new Error('machine.hle: glx needs x11 (its window is an X one)');
  if (names.includes('glx-64') && !names.includes('x11-64')) throw new Error('machine.hle: glx-64 needs x11-64 (its window is an X one)');
  if (names.includes('x11') && names.includes('x11-64')) throw new Error('machine.hle: x11 and x11-64 are one X server each: one of them');
  const { createD3D9 } = noGL ? {} : await import('../../vendor/prism/src/env/d3d9.js');
  const { installGL, glBuiltins } = noGL ? {} : await import('../../vendor/prism/src/env/gl.js');
  const gl = noGL ? null : installGL(M, { backend: 'webgl', extensions, version });
  if (!noGL) (await import('../../vendor/prism/src/env/glu.js')).installGlu(M);
  // `shown`: the page has taken the last frame. A swap chain with one frame in flight: the program's
  // next swap waits for it, so a frame the GPU takes longer to draw than the guest to issue (Absolute
  // Territory, 2017: one rectangle, 38 ms of fragment shader on an M1) does not queue without end and
  // starve the page's requestAnimationFrame, as a driver's swap blocks on its queue.
  let frame = null, size = null, shown = true;
  // Direct3D 9 (src/win32/d3d9.js's COM objects): PRISM's device model on a WebGL2 canvas of its own,
  // the back buffer's size; its Present blits to the canvas, the swap hands the canvas over.
  let d3d = null, d3dCanvas = null;
  const d3dContext = () => {
    d3dCanvas ||= new OffscreenCanvas(size ? size.w : 640, size ? size.h : 480);
    const g = d3dCanvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: false, preserveDrawingBuffer: true });
    if (!g) throw new Error('Direct3D: this browser has no WebGL2 for an OffscreenCanvas');
    return g;
  };
  let off = null;                                          // the pbuffer drawn on, or the window (null)
  // Another gl.js whose frames are the picture: a library PRISM compiled draws on its own (src/android/prism-lib.js).
  let source = null;
  const backend = {
    setVideoMode(w, h) {
      if (gl) { gl.resize(w, h); if (!off) M.rt.glViewport(0, 0, w, h); }
      if (source) source.resize(w, h);
      size = { w, h };
      if (d3dCanvas) { d3dCanvas.width = w; d3dCanvas.height = h; }
    },
    // Several OpenGL contexts and off-screen drawables (src/win32/opengl32.js's wgl).
    glContexts: gl && {
      first: gl.context,
      create: (share) => gl.createContext(share), remove: (c) => gl.deleteContext(c),
      drawable: (w, h) => gl.createDrawable(w, h), drop: (d) => { if (d === off) { off = null; gl.makeCurrent(gl.context, null); } gl.dropDrawable(d); },
      makeCurrent(c, d) { off = d; gl.makeCurrent(c, d); },
    },
    swap() {
      if (off && !d3dCanvas) gl.makeCurrent(gl.context, null);         // the window's picture, whatever is drawn on
      const b = d3dCanvas ? d3dCanvas.transferToImageBitmap() : source ? source.present() : gl.present();
      if (off && !d3dCanvas) gl.makeCurrent(gl.context, off);
      if (b) { if (frame && frame.close) frame.close(); frame = b; shown = false; }
    },
    swapReady() { return shown; },
    /** The frames of `g` (a gl.js of its own) shown from now on, in place of this one's. */
    drawnBy(g) { source = g; },
    // A display's gamma (fxMesa's, from Glide's SST_GAMMA): the page applies it to the picture.
    gamma: 1,
    setGamma(g) { backend.gamma = g; },
    // The page's keys and mouse for MIRAGE's libSDL (src/linuxrun.js pushes them; SDL_PollEvent takes them).
    events: [],
    nextEvent() { return backend.events.shift() || null; },
    windowed: () => !!size,
    // Frames not drawn by libGL: an X window's, an SDL surface's.
    xframes: 0,
    gl() { return 0; },
    d3d9: () => (d3d ||= createD3D9({ gl: d3dContext() })),
    // The context itself, for Direct3D 11's level 10 (src/win32/d3d11gl.js); its canvas is the picture, as above.
    webgl2: typeof OffscreenCanvas === 'undefined' ? undefined : () => d3dContext(),
  };
  const viaPrism = (table) => prismEntries(M, table);
  if (!noGL) shimGL(M);
  const m = guestMemory(lx, mem);
  // A frame the program drew itself (x11.js's, sdl12.js's onFrame) as the picture: BGRA pixels, or palette indices
  // in its memory, through the palette.
  let canvas = null, image = null;
  const picture = (f) => {
    if (typeof OffscreenCanvas === 'undefined') return;
    if (!canvas || canvas.width !== f.width || canvas.height !== f.height) { canvas = new OffscreenCanvas(f.width, f.height); image = new ImageData(f.width, f.height); }
    const px = image.data, pal = f.palette, bgra = f.rgba;
    if (bgra) for (let i = 0; i < px.length; i += 4) { px[i] = bgra[i + 2]; px[i + 1] = bgra[i + 1]; px[i + 2] = bgra[i]; px[i + 3] = 255; }
    else for (let y = 0; y < f.height; y++) {
      const row = m.bytes(f.data + y * f.bpl, f.width);
      for (let i = 0, o = y * f.width * 4; i < f.width; i++, o += 4) { const c = row[i] * 3; px[o] = pal[c]; px[o + 1] = pal[c + 1]; px[o + 2] = pal[c + 2]; px[o + 3] = 255; }
    }
    canvas.getContext('2d').putImageData(image, 0, 0);
    if (frame && frame.close) frame.close();
    frame = canvas.transferToImageBitmap(); shown = false;
  };
  // libSDL (src/hle/sdl12.js): a surface shown is converted when the page asks, not at each SDL_UpdateRect.
  let surface = null;
  const SDL = names.includes('sdl12') ? await sdl12(lx, mem, M, { onFrame: (f) => { surface = f; backend.xframes++; } }) : null;
  // libSDL2 (src/hle/sdl2.js): an OpenGL window, libGL's; whether the program holds the pointer, for the page.
  const SDL2 = names.includes('sdl2') ? await sdl2(lx, mem, M) : null;
  if (SDL || SDL2) backend.sdlRelative = (SDL2 || SDL).relative;
  // libX11 and libXext (src/hle/x11.js): an 8-bit frame XPutImage put, through its palette, as the picture.
  let X = null;
  if (names.includes('x11')) {
    const [{ xlib }, { xPointer }] = await Promise.all([import('./x11.js'), import('./pointer.js')]);
    const keys = [];
    // The page's pointer (src/linuxrun.js): where it is over the window, and how far it moved while locked.
    const mouse = xPointer(() => lx.mono());
    X = await xlib(lx, mem, M, {
      keyboard: { pending: () => keys.length, next: () => keys.shift() || null },
      mouse: mouse.source,
      onFrame: (f) => { picture(f); backend.xframes++; },
    });
    // The page's keys (src/linuxrun.js; x11.js xKeys: scan codes, E0 marked) and pointer; whether the program
    // holds the pointer (a grab, DGA's mouse): the page locks it then and sends its moves.
    backend.xkeys = keys; backend.xmouse = mouse; backend.xgrabbed = () => X.grabbed();
  }
  // libX11 for x86-64 programs (src/hle/x11-64.js): a window of 32-bit pixels, drawn by core requests, as the picture.
  let X64 = null;
  if (names.includes('x11-64')) {
    const { xlib64 } = await import('./x11-64.js');
    const keys = [];
    let canvas = null, image = null;
    X64 = await xlib64(lx, mem, M, {
      keyboard: { pending: () => keys.length, next: () => keys.shift() || null },
      onFrame: ({ pixels, w, h }) => {
        if (typeof OffscreenCanvas === 'undefined') return;
        if (!canvas || canvas.width !== w || canvas.height !== h) { canvas = new OffscreenCanvas(w, h); image = new ImageData(w, h); }
        const px = image.data, b = new Uint8Array(pixels.buffer, pixels.byteOffset, w * h * 4);
        for (let i = 0; i < w * h; i++) { px[4 * i] = b[4 * i + 2]; px[4 * i + 1] = b[4 * i + 1]; px[4 * i + 2] = b[4 * i]; px[4 * i + 3] = 255; }
        canvas.getContext('2d').putImageData(image, 0, 0);
        if (frame && frame.close) frame.close();
        frame = canvas.transferToImageBitmap(); shown = false; backend.xframes++;
      },
    });
    backend.xkeys = keys;
  }
  const RT64 = names.includes('rt-64') ? (await import('./rt64.js')).rt64() : null;
  const GLX64 = names.includes('glx-64') ? await (await import('./gl64.js')).glxLibrary64(lx, mem, M, X64, { onSwap: () => backend.swap() }) : null;
  const libGL = () => { const lib = viaPrism(glTable()); addBuiltins(lib.fns, M, glBuiltins); return lib; };
  // GLX (with x11): libGL.so.1 of gl.js's entry points and PRISM's glx.js, its window an X one; a swap is the frame.
  const GLX = names.includes('glx') ? await (await import('./x11.js')).glxLibrary(lx, mem, M, X, libGL(), { onSwap: () => backend.swap() }) : null;
  const make = { sdl12: () => SDL, sdl2: () => SDL2, gl: libGL, glu: () => viaPrism(gluTable()), asound, fxmesa: () => fxmesa(viaPrism(glTable())), glide,
    glut: () => glutTable((x, n, a) => M.rt[n](...a)), x11: () => [...X.libs, xinput()], glx: () => GLX,
    'x11-64': () => X64.libs.map((l) => ({ ...l, x64: true })), 'glx-64': () => [{ ...GLX64, x64: true }],
    'rt-64': () => ({ ...RT64, x64: true }) };
  const unknown = names.find((n) => !make[n]);
  if (unknown) throw new Error(`machine.hle: no library '${unknown}' (sdl12, sdl2, gl, glu, glut, asound, fxmesa, glide, x11, glx, x11-64, glx-64, rt-64)`);
  const libs = names.flatMap((n) => make[n]());
  // An X program's libraries: what PRISM's Xlib, gl.js and glu.js have not, and GLX's entry points by name (x11-more.js).
  if (X) moreX11(libs, M);
  return { libs, backend, frame: () => { if (surface) { picture(surface); surface = null; } shown = true; return frame; }, size: () => size, gamma: () => backend.gamma, gl, M };
}
