// x11-more.js — what a larger X program than DOOM or Quake II asks of the libraries in JavaScript
// (src/hle/x11.js: libX11, libXext and libGL with GLX), kept apart from that adapter so that each can
// change without the other. Debian squeeze's Blender 2.49b (linux/blender-2009) is the first such program.
//
//  - Entry points PRISM's x11.js and gl.js do not have (yet): a program's libraries are bound by ld.so,
//    which ends the program on a symbol it cannot find even if it is never called (libavdevice's
//    XShmGetImage, at load: ffmpeg's x11grab is linked with BIND_NOW). Each answers as a server with
//    nothing to give does (None, no property, no keys down) or, for GL, as a call that changes nothing;
//    those PRISM later implements take its place, since only the names missing are added.
//  - glXGetProcAddressARB as an address the program can call: PRISM's binds into its own module table,
//    which MIRAGE's M has not; here it is a stub (`mov eax, HLE_BASE+id ; int 80h ; ret`) for any GL
//    entry point libGL exports, NULL otherwise. GLEW (linked into Blender) asks it for every extension.
//  - glXGetClientString.
import { HLE_BASE } from './elfso.js';

const SIG = 'u'.repeat(12);
// Xlib: name -> (x, ...args) => result. `x`: the call's context (src/hle/index.js).
const XLIB = {
  XCreateFontCursor: () => 1, XFreeCursor: () => 1,
  XGetSelectionOwner: () => 0, XSetSelectionOwner: () => 1, XConvertSelection: () => 1, XDeleteProperty: () => 1,
  // No property: Success with actual_type None, nothing returned (Xlib's answer for a missing one).
  XGetWindowProperty: (x, d, w, prop, off, len, del, req, type, format, nitems, after, data) => {
    for (const p of [type, format, nitems, after, data]) if (p) x.w32(p, 0);
    return 0;
  },
  XFetchName: (x, d, w, name) => { if (name) x.w32(name, 0); return 0; },
  XGetInputFocus: (x, d, focus, revert) => { if (focus) x.w32(focus, 0); if (revert) x.w32(revert, 0); return 1; },
  XSetInputFocus: () => 1, XLowerWindow: () => 1, XSetWMHints: () => 1, XSetClassHint: () => 1, XSendEvent: () => 1,
  XKeysymToKeycode: () => 0,
  XQueryKeymap: (x, d, keys) => { if (keys) x.write(keys, new Uint8Array(32)); return 1; },
  XkbSetDetectableAutoRepeat: (x, d, on, supported) => { if (supported) x.w32(supported, 1); return 1; },
  // libavdevice's x11grab, never used: there is no screen to grab.
  XGetImage: () => 0, XShmGetImage: () => 0, _XFlush: () => 0, _XReadPad: () => 0, _XReply: () => 0,
};
// GL 1.1's entry points gl.js may not have (some came in PRISM 03050d1): color index mode, the gets of rarely
// read state, pixel maps and transfer, logic ops -- name and signature (src/hle/gl.js's letters). gl.js's own
// when it has one, else a call that changes nothing.
const GL_MORE = Object.fromEntries(`glAreTexturesResident ipp; glClearIndex f; glEdgeFlag u; glEdgeFlagv p; glFogiv up; glGetClipPlane up;
  glGetLightfv uup; glGetLightiv uup; glGetMapdv uup; glGetMapfv uup; glGetMapiv uup; glGetMaterialiv uup; glGetPixelMapfv up;
  glGetPixelMapuiv up; glGetPixelMapusv up; glGetPolygonStipple p; glGetTexEnvfv uup; glGetTexEnviv uup; glGetTexGendv uup;
  glGetTexGenfv uup; glGetTexGeniv uup; glGetTexImage uiuup; glGetTexParameterfv uup; glGetTexParameteriv uup; glIndexMask u;
  glIndexd d; glIndexdv p; glIndexf f; glIndexfv p; glIndexi i; glIndexiv p; glIndexs i; glIndexsv p; glLightModeliv up;
  glLighti uui; glLightiv uup; glLogicOp u; glMateriali uui; glMaterialiv uup; glPixelMapfv uip; glPixelMapuiv uip;
  glPixelMapusv uip; glPixelStoref uf; glPixelTransferf uf; glPixelTransferi ui; glTexEnviv uup; glTexGend uud; glTexGendv uup;
  glTexGeniv uup; glTexParameteriv uup; glTexSubImage1D uiiiuup`.split(';').map((s) => s.trim().split(/\s+/)));
// GLU's tesselator (FTGL's outline and polygon fonts), which glu.js has not.
const GLU_NOOP = `gluNewTess gluDeleteTess gluTessBeginContour gluTessBeginPolygon gluTessCallback gluTessEndContour gluTessEndPolygon
  gluTessNormal gluTessProperty gluTessVertex`.split(/\s+/);

/**
 * Add to `libs` (installHLE's, as prism-gl.js or a tool assembles them) the entry points above that the
 * library of that soname does not export, and glXGetProcAddressARB/glXGetClientString to libGL.so.1.
 * `M`: PRISM's M (an entry point gl.js does have is called there). `warn(name)`: the first call of a
 * stand-in, for a log. Returns `libs`.
 */
export function moreX11(libs, M, { warn = null } = {}) {
  const by = (so) => libs.find((l) => l.soname === so);
  const seen = new Set();
  const noted = (name, f) => (x, ...a) => { if (warn && !seen.has(name)) { seen.add(name); warn(name); } return f(x, ...a); };
  const add = (lib, name, f, sig = SIG) => { if (lib && !lib.fns[name]) lib.fns[name] = [sig, f]; };
  const X11 = by('libX11.so.6'), GL = by('libGL.so.1'), GLU = by('libGLU.so.1');
  for (const [n, f] of Object.entries(XLIB)) add(X11, n, noted(n, f));
  for (const [n, sig] of Object.entries(GL_MORE)) {
    const none = noted(n, () => 0);
    add(GL, n, (x, ...a) => (typeof M.rt[n] === 'function' ? M.rt[n](...a) ?? 0 : none(x)), sig);
  }
  for (const n of GLU_NOOP) add(GLU, n, noted(n, () => 0));
  if (GL) {
    // The state gets gl.js refuses (it throws, naming the enum): a window's RED/GREEN/BLUE/ALPHA/DEPTH_BITS as
    // glXChooseVisual's visual has them, any other 0 -- one value, as most of these names have.
    const BITS = { 0x0d52: 8, 0x0d53: 8, 0x0d54: 8, 0x0d55: 0, 0x0d56: 24 };
    for (const [n, put] of [['glGetIntegerv', (x, p, v) => x.w32(p, v)], ['glGetBooleanv', (x, p, v) => x.w8(p, v ? 1 : 0)],
      ['glGetFloatv', (x, p, v) => x.write(p, new Uint8Array(Float32Array.of(v).buffer))], ['glGetDoublev', (x, p, v) => x.write(p, new Uint8Array(Float64Array.of(v).buffer))]]) {
      const was = GL.fns[n];
      if (!was) continue;
      GL.fns[n] = [was[0], (x, pname, out) => {
        try { return was[1](x, pname, out); } catch (e) {
          if (!/^gl: glGet/.test(e.message)) throw e;
          noted(`${n} 0x${pname.toString(16)}`, () => 0)(x);
          if (out) put(x, out, BITS[pname] ?? 0);
          return undefined;
        }
      }];
    }
    // Per address space (execve replaces the page map): name -> the stub's address.
    // A page at a time (lx.alloc maps whole pages), cut in pieces; what was made, by key.
    const spaces = new WeakMap();
    const keep = (x, key, bytes) => {
      let s = spaces.get(x.lx.pages);
      if (!s) spaces.set(x.lx.pages, s = { made: new Map(), at: 0, end: 0 });
      if (!s.made.has(key)) {
        if (s.at + bytes.length > s.end) { s.at = x.alloc(0x1000); s.end = s.at + 0x1000; }
        x.write(s.at, bytes); s.made.set(key, s.at); s.at += (bytes.length + 7) & ~7;
      }
      return s.made.get(key);
    };
    GL.fns.glXGetProcAddressARB = GL.fns.glXGetProcAddress = [SIG, (x, namePtr) => {
      const name = x.str(namePtr), id = x.idOf(name), v = HLE_BASE + id;
      if (!/^gl/.test(name) || id === undefined || !GL.fns[name]) return 0;
      return keep(x, name, Uint8Array.of(0xb8, v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24, 0xcd, 0x80, 0xc3));
    }];
    // GLX_VENDOR 1, GLX_VERSION 2, GLX_EXTENSIONS 3: the client's, as glXQueryVersion's 1.2.
    const CLIENT = { 1: 'MIRAGE (PRISM GLX)', 2: '1.2', 3: '' };
    add(GL, 'glXGetClientString', (x, d, name) => (CLIENT[name] === undefined ? 0 : keep(x, `\0client${name}`, new TextEncoder().encode(CLIENT[name] + '\0'))));
  }
  return libs;
}
