// gl64.js — libGL.so.1 for an x86-64 program: OpenGL by PRISM's gl.js and glsl.js (vendor/prism, used as they
// are) and GLX by PRISM's glx.js, with the window an X one of x11-64.js's. The entry points and their
// signatures are i386's (src/hle/gl.js), read as the System V AMD64 convention passes them (src/hle/index.js
// installHLE64: integers in registers, floats and doubles in XMM registers, the rest on the stack); every
// other gl* function PRISM implements is exported too, its signature from PRISM's own declarations
// (glBuiltins) or, for a function with integers and pointers only, its arity.
//
// What LP64 changes for GL itself is little -- GLsizeiptr and GLintptr are 8 bytes, but a register's low half
// holds them here -- except arrays of pointers, which PRISM reads as 4-byte ones: glShaderSource's strings and
// glCreateShaderProgramv's, made a 4-byte array in scratch first.
// GLX at x86-64: XVisualInfo is 64 bytes (x11-64.js visualInfo), GLXFBConfig an opaque pointer, and
// glXGetProcAddress answers stubs made in the process (installHLE64's x.entries), so a program can call any
// function of this table through a pointer, as the 4K intros call everything past GL 1.1.
import { guestMemory } from './memory.js';
import { gl as glTable } from './gl.js';
import { prismEntries, shimGL } from './prism-gl.js';
import { SIG64 } from './x11-64.js';

/** PRISM's declared type (glBuiltins' T) as a signature letter. */
const LETTER = { INT: 'i', UINT: 'u', SHORT: 'i', USHORT: 'u', CHAR: 'i', UCHAR: 'u', FLOAT: 'f', DOUBLE: 'd', PTR: 'p', LONG: 'i', ULONG: 'u' };
const T = new Proxy({}, { get: (_, k) => (k === 'ptr' ? () => 'PTR' : String(k)) });

/**
 * libGL.so.1 for x86-64 programs: `M` PRISM's environment (prism-gl.js prismM) with gl.js installed, `X` x11-64.js's
 * xlib64. `onSwap()`: glXSwapBuffers, the frame boundary. Returns the library for installHLE64.
 */
export async function glxLibrary64(lx, mem, M, X, { onSwap = null } = {}) {
  const { installGlx } = await import('../../vendor/prism/src/env/glx.js');
  const { glBuiltins } = await import('../../vendor/prism/src/env/gl.js');
  const m = guestMemory(lx, mem);
  installGlx(M, { onSwap: () => onSwap && onSwap() });
  shimGL(M);
  const fns = { ...prismEntries(M, glTable()).fns };
  delete fns.glXGetProcAddress; delete fns.glXGetProcAddressARB; delete fns.glXGetCurrentContext; delete fns.glXGetCurrentDrawable;
  // Every other gl* function of PRISM's: its declared signature, or its arity's integers.
  const decl = glBuiltins(T);
  const call = (name) => (x, ...a) => { const r = M.rt[name](...a); return typeof r === 'number' ? r : undefined; };
  for (const name of Object.keys(M.rt)) {
    if (!/^gl[A-Z]/.test(name) || fns[name] || typeof M.rt[name] !== 'function') continue;
    const d = decl[name];
    const sig = d ? d.params.map((t) => LETTER[t] || 'u').join('') : 'u'.repeat(M.rt[name].length);
    fns[name] = [sig, call(name)];
  }
  // Arrays of pointers, 8 bytes a pointer here, 4 in PRISM's reading: copied into a 4-byte array first.
  const arrays = new WeakMap();
  const narrow = (p, n) => {
    if (!p) return 0;
    let a = arrays.get(lx.pages);
    if (!a || a.n < n) { a = { at: lx.alloc(Math.max(0x1000, 4 * n)), n: Math.max(1024, n) }; arrays.set(lx.pages, a); }
    for (let i = 0; i < n; i++) m.w32(a.at + 4 * i, m.r32(p + 8 * i));
    return a.at;
  };
  for (const name of ['glShaderSource', 'glShaderSourceARB']) fns[name] = ['uipp', (x, sh, count, strings, lengths) => { M.rt[name](sh, count, narrow(strings, count), lengths); }];
  fns.glCreateShaderProgramv = ['uip', (x, type, count, strings) => M.rt.glCreateShaderProgramv(type, count, narrow(strings, count))];

  // ---- GLX ----
  const prism = { ...M.rt };
  const strs = new Map();
  const cstr = (s) => { if (!strs.has(s)) { const b = new TextEncoder().encode(s + '\0'), p = lx.alloc(b.length); m.write(p, b); strs.set(s, p); } return strs.get(s); };
  // glXGetConfig's and glXGetFBConfigAttrib's answers for the one configuration: GLX_USE_GL, GLX_BUFFER_SIZE,
  // GLX_RGBA, GLX_DOUBLEBUFFER, GLX_RED/GREEN/BLUE/ALPHA_SIZE, GLX_DEPTH_SIZE, GLX_STENCIL_SIZE; GLX 1.3's
  // GLX_FBCONFIG_ID, GLX_VISUAL_ID, GLX_DRAWABLE_TYPE (window), GLX_RENDER_TYPE (RGBA), GLX_X_RENDERABLE,
  // GLX_X_VISUAL_TYPE (TrueColor), GLX_CONFIG_CAVEAT (none), GLX_SAMPLE_BUFFERS, GLX_SAMPLES.
  const CONFIG = { 1: 1, 2: 32, 4: 1, 5: 1, 8: 8, 9: 8, 10: 8, 11: 8, 12: 24, 13: 8, 0x8013: 1, 0x800b: 0x21, 0x8010: 1, 0x8011: 1, 0x8012: 1,
    0x22: 0x8002, 0x20: 0x8000, 100000: 0, 100001: 0 };
  let fbconfigs = null;
  const fbArray = () => {                                     // GLXFBConfig[1]: a pointer to an opaque configuration
    if (!fbconfigs || fbconfigs.pages !== lx.pages) { const cfg = lx.alloc(0x1000); m.w32(cfg, 0x21); m.w32(cfg + 8, cfg); m.w32(cfg + 12, 0); fbconfigs = { pages: lx.pages, arr: cfg + 8, cfg }; }
    return fbconfigs;
  };
  const ctxNext = { n: 1 };
  const glx = {
    glXChooseVisual: () => X.visualInfo(lx.alloc(64)),
    glXGetVisualFromFBConfig: () => X.visualInfo(lx.alloc(64)),
    glXChooseFBConfig: (d, scr, attribs, n) => { if (n) m.w32(n, 1); const f = fbArray(); return f.arr; },
    glXGetFBConfigs: (d, scr, n) => { if (n) m.w32(n, 1); return fbArray().arr; },
    glXGetFBConfigAttrib: (d, cfg, attr, value) => { if (value) m.w32(value, CONFIG[attr] ?? 0); return CONFIG[attr] === undefined ? 2 : 0; },
    glXGetConfig: (d, vi, attr, value) => { if (value) m.w32(value, CONFIG[attr] ?? 0); return CONFIG[attr] === undefined ? 2 : 0; },
    glXCreateContext: () => ctxNext.n++,
    glXCreateNewContext: () => ctxNext.n++,
    glXCreateContextAttribsARB: () => ctxNext.n++,
    glXMakeCurrent: (d, w, c) => prism.glXMakeCurrent(d, w, c),
    glXMakeContextCurrent: (d, draw, read, c) => prism.glXMakeCurrent(d, draw, c),
    glXSwapBuffers: (d, w) => prism.glXSwapBuffers(d, w),
    glXDestroyContext: () => {},
    glXQueryExtension: (d, err, ev) => { if (err) m.w32(err, 0); if (ev) m.w32(ev, 0); return 1; },
    glXQueryVersion: (d, major, minor) => { if (major) m.w32(major, 1); if (minor) m.w32(minor, 4); return 1; },
    glXQueryExtensionsString: () => cstr('GLX_ARB_get_proc_address GLX_ARB_create_context GLX_EXT_swap_control GLX_MESA_swap_control GLX_SGI_swap_control'),
    glXGetClientString: () => cstr('MIRAGE'),
    glXQueryServerString: () => cstr('MIRAGE'),
    glXIsDirect: () => 1,
    glXWaitGL: () => {}, glXWaitX: () => {},
    glXSwapIntervalEXT: () => {}, glXSwapIntervalMESA: () => 0, glXSwapIntervalSGI: () => 0,
    glXGetCurrentContext: () => 1,
    glXGetCurrentDrawable: () => 1,
    glXGetCurrentDisplay: () => (X.display() ? X.display().d : 0),
    glXCreateWindow: (d, cfg, win) => win, glXDestroyWindow: () => {},
    glXGetProcAddress: (x, name) => x.entry(m.str(name)),
    glXGetProcAddressARB: (x, name) => x.entry(m.str(name)),
  };
  for (const [name, f] of Object.entries(glx)) fns[name] = [SIG64, name.startsWith('glXGetProcAddress') ? f : (x, ...a) => { const r = f(...a); return typeof r === 'number' ? r >>> 0 : undefined; }];
  return { soname: 'libGL.so.1', links: ['libGL.so'], fns };
}
