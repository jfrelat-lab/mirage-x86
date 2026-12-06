// x11.js — a program's libX11.so.6 and libXext.so.6 answered in JavaScript, with no X server in the
// guest (ROADMAP "A window manager in JavaScript", depth 3): Xlib shimmed at the library, not the
// protocol. The work is PRISM's src/env/x11.js and x11-draw.js (the vendor/prism submodule; PRISM owns
// them); this file is the adapter between them and an i386 program of 1997 linked against XFree86 3.3's
// Xlib. PRISM lays out what such a program reads without calling (Display, Screen, Visuals, XImage with
// its function table, at XFree86 3.3's i386 offsets), offers MIT-SHM (`shm`), numbers keys as XFree86
// 3.3 does with its keymap, keeps a window tree with event masks and propagation, draws with requests
// as XF86_SVGA does (its zero-line bias), and blocks in every call that waits for an event (`wait`).
// The adapter gives it:
//
//  - the program's memory for what Xlib hands it (`alloc`), code for an XImage's routines
//    (`imageFuncs`) and for glXGetProcAddressARB (`procAddress`);
//  - the restart of a call that waits (`wait` answers a number, which becomes lx.BLOCK);
//  - the page's keys and pointer, and each frame shown (`frame`), to the page;
//  - the fonts of the image: XFree86 3.3's misc and 75dpi directories, when it has them (`fonts`);
//  - the few calls PRISM has not (XGetAtomName, XParseGeometry, the window manager's hints).
import { HLE_BASE } from './elfso.js';
import { guestMemory } from './memory.js';

const SIG = 'u'.repeat(12);                 // Xlib's calls take 32-bit integers and pointers, at most 12 (XGetWindowProperty)
// libXext's names; everything else is libX11's.
const XEXT = /^(XShm|Xext|XMissingExtension)/;
// What PRISM's wait() answers, for a call that waits to return: it is made again (lx.BLOCK) once input comes.
const WAIT = -0x424c4b;

// The font directories of XFree86 3.3 a program finds by XLFD, as its server's default font path has them.
const FONT_DIRS = ['/usr/X11R6/lib/X11/fonts/misc', '/usr/X11R6/lib/X11/fonts/75dpi'];
/** PRISM's `fonts`: those of FONT_DIRS the image holds (a fonts.dir), their files read from it when opened. */
function fontDirs(lx) {
  if (typeof lx.readFile !== 'function') return null;
  const text = (p) => { const b = lx.readFile(p); return b ? new TextDecoder().decode(b) : null; };
  const dirs = [];
  for (const dir of FONT_DIRS) {
    const list = text(`${dir}/fonts.dir`);
    if (list) dirs.push({ dir: list, alias: text(`${dir}/fonts.alias`), read: (file) => lx.readFile(`${dir}/${file}`) });
  }
  return dirs.length ? dirs : null;
}

/**
 * libX11.so.6 and libXext.so.6 for `lx`, on PRISM's x11.js over `M` (prism-gl.js prismM).
 * `keyboard`: { pending(), next() -> { down, scan, ext } }, the page's keys as PC scan codes, `ext` behind
 * an E0 (xKeys below); `mouse`: PRISM's mouse channel, or null; `onFrame(f)`: a frame was shown, f = { data,
 * width, height, bpl, palette } (data a guest address of 8-bit pixels, palette PRISM's 768 bytes) or
 * { rgba, width, height, bpl } (the window's pixels, drawn with requests: BGRA); `screen`: the root window's
 * size. Returns { libs, state, frames, grabbed, entry } -- libs for installHLE (src/hle/index.js).
 */
export async function xlib(lx, mem, M, { keyboard = null, mouse = null, onFrame = null, screen = [800, 600] } = {}) {
  const { installX11 } = await import('../../vendor/prism/src/env/x11.js');
  const { keysymName } = await import('../../vendor/prism/src/env/x11-keymap.js');
  const m = guestMemory(lx, mem);
  const before = new Set(Object.keys(M.rt));
  let frames = 0;

  const state = installX11(M, {
    screen, shm: true,
    draw: { fonts: fontDirs(lx) },
    alloc: (n) => galloc(n),
    imageFuncs: (name) => stub(name),
    wait: () => WAIT,
    keyboard: keyboard && { pending: () => keyboard.pending(), next: () => {
      const e = keyboard.next();
      return e && { down: e.down, scan: e.scan, extended: e.ext, ascii: 0 };
    } },
    // The page's pointer where it is, until the program grabs it: then how far it moved (pointer lock),
    // what a client that warps the pointer back to its window's centre needs.
    mouse: mouse && { state: () => mouse.state(), take: () => mouse.take(), position: () => (mouse.position && !state.grabbed() ? mouse.position() : null) },
    keys: { note() {}, char: () => 0, sym: () => 0 },
    // A program that puts images (DOOM, Quake II): the image, its palette indices, where it is in the
    // program's memory. One that draws with requests (its map, a clear, lines): the window's pixels.
    frame: (f) => {
      frames++;
      if (!onFrame) return;
      if (f.palette) onFrame({ data: state.imageData, width: f.width, height: f.height, bpl: f.bpl, palette: f.palette });
      else onFrame({ rgba: new Uint8Array(f.pixels.buffer, f.pixels.byteOffset, f.width * f.height * 4), width: f.width, height: f.height, bpl: f.width * 4 });
    },
  });
  const prism = {};
  for (const k of Object.keys(M.rt)) if (!before.has(k)) prism[k] = M.rt[k];

  // Memory the library hands its caller, in the caller's address space: a page run per process
  // (lx.alloc maps whole pages), cut in pieces. Keyed by the page map, which execve replaces.
  const arenas = new WeakMap();
  const galloc = (n) => {
    n = (Math.max(1, n) + 7) & ~7;
    let a = arenas.get(lx.pages);
    if (!a || a.at + n > a.end) { const size = Math.max(0x10000, n); const at = lx.alloc(size); a = { at, end: at + size, stubs: a ? a.stubs : new Map() }; arenas.set(lx.pages, a); }
    const p = a.at; a.at += n; return p;
  };
  const gstr = (s) => { const b = new TextEncoder().encode(s + '\0'), p = galloc(b.length); m.write(p, b); return p; };
  // A function pointer the program can call: `mov eax, HLE_BASE+id ; int 80h ; ret`, as elfso.js's stubs.
  let ctx = null;
  const stub = (name) => {
    galloc(0);
    const a = arenas.get(lx.pages);
    if (!a.stubs.has(name)) {
      const p = galloc(8), id = ctx.idOf(name), v = HLE_BASE + id;
      m.write(p, Uint8Array.of(0xb8, v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24, 0xcd, 0x80, 0xc3));
      a.stubs.set(name, p);
    }
    return a.stubs.get(name);
  };
  const BLOCK = lx.BLOCK;
  let pointerSet = false;
  const placed = (w) => {
    const at = !pointerSet && mouse && mouse.position ? mouse.position() : null;
    if (at && w) { pointerSet = true; state.pointer.x = at.x; state.pointer.y = at.y; }
    return w;
  };
  const keysymStrings = new WeakMap();

  const own = {
    // The Display's name: $DISPLAY's when the program passes none.
    XOpenDisplay: (name) => prism.XOpenDisplay(name || gstr(lx.getenv('DISPLAY') || ':0')),
    // The pointer is where the page's is when the first window appears: that is no motion.
    XCreateWindow: (...a) => placed(prism.XCreateWindow(...a)),
    XCreateSimpleWindow: (...a) => placed(prism.XCreateSimpleWindow(...a)),
    // A keysym's name, in the memory of the process that asks (PRISM keeps one copy, which a second
    // process -- xmodmap -pke, then -pm -- would read in memory it does not have).
    XKeysymToString: (ks) => {
      const name = keysymName(ks >>> 0);
      if (!name) return 0;
      let c = keysymStrings.get(lx.pages);
      if (!c) keysymStrings.set(lx.pages, c = new Map());
      if (!c.has(name)) c.set(name, gstr(name));
      return c.get(name);
    },
    // Xlib's XCheck*Event flush the requests first (_XEventsQueued, QueuedAfterFlush): what a client that
    // draws and only checks for events (ico) has drawn is shown there.
    ...Object.fromEntries(['XCheckWindowEvent', 'XCheckMaskEvent', 'XCheckTypedEvent', 'XCheckTypedWindowEvent', 'XCheckIfEvent']
      .filter((n) => prism[n]).map((n) => [n, (d, ...a) => { prism.XFlush(d); return prism[n](d, ...a); }])),
    XGetAtomName: (d, atom) =>{ for (const [name, id] of state.atoms) if (id === atom) return gstr(name); return 0; },
    // XParseGeometry's "=WxH+X-Y": the mask of what it found (XValue 1, YValue 2, Width 4, Height 8, XNegative 16, YNegative 32).
    XParseGeometry: (spec, x, y, w, h) => {
      const g = /^=?(?:(\d+)x(\d+))?(?:([+-]-?\d+)([+-]-?\d+))?$/.exec(spec ? m.str(spec) : '');
      if (!g) return 0;
      let r = 0;
      if (g[1] !== undefined) { m.w32(w, +g[1]); m.w32(h, +g[2]); r |= 12; }
      if (g[3] !== undefined) {
        m.w32(x, parseInt(g[3], 10)); m.w32(y, parseInt(g[4], 10)); r |= 3;
        if (g[3][0] === '-') r |= 16;
        if (g[4][0] === '-') r |= 32;
      }
      return r;
    },
    // What a window manager would read and what the server's cursor and colormap cells are.
    XSetStandardProperties: (d, w, name) => { if (name) prism.XStoreName(d, w, name); return 1; },
    XGetIconSizes: () => 0,
    XIconifyWindow: () => 1,
    XRecolorCursor: () => 1,
    XBell: () => 0,
    XChangeKeyboardControl: () => 1,
    XAllocColorCells: () => 0,
    _Xdebug: () => 0,
  };
  Object.assign(M.rt, own);

  const names = [...new Set([...Object.keys(prism), ...Object.keys(own)])].filter((n) => /^_?X/.test(n));
  const call = (name) => [SIG, (x, ...a) => {
    ctx = x;
    const r = M.rt[name](...a);
    return r === WAIT ? BLOCK : typeof r === 'number' ? r >>> 0 : undefined;
  }];
  const lib = (soname, links, pick) => ({ soname, links, dir: '/usr/X11R6/lib', fns: Object.fromEntries(names.filter(pick).map((n) => [n, call(n)])) });
  return {
    libs: [lib('libX11.so.6', ['libX11.so'], (n) => !XEXT.test(n) || n === 'XMissingExtension'), lib('libXext.so.6', ['libXext.so'], (n) => XEXT.test(n))],
    state, frames: () => frames,
    /** Whether the program holds the pointer (XGrabPointer, or DGA's mouse): its moves are then relative. */
    grabbed: () => state.grabbed(),
    /** The address of code that calls `name` of this machine's HLE libraries, for the program whose call `x` is. */
    entry: (x, name) => { ctx = x; return stub(name); },
    sig: SIG,
  };
}

/**
 * The page's scan codes (set 1, as src/keyboard.js gives them) into `queue` as xlib's keyboard takes
 * them: { down, scan, ext }, an E0 prefix marking the next code extended; the shifts some keyboards send
 * around an extended key (E0 2A, E0 36) are no key.
 */
export function xKeys(queue) {
  let e0 = false;
  return (codes) => {
    for (const c of codes) {
      if (c === 0xe0) { e0 = true; continue; }
      const scan = c & 0x7f;
      if (!(e0 && (scan === 0x2a || scan === 0x36))) queue.push({ down: !(c & 0x80), scan, ext: e0 });
      e0 = false;
    }
  };
}

/**
 * libGL.so.1 for an X program that draws with OpenGL: `glLib`'s GL entry points (prism-gl.js
 * prismEntries over PRISM's gl.js) and GLX from PRISM's glx.js, whose visual is the TrueColor one of the
 * Display PRISM's XOpenDisplay made (`X`: xlib above, its state). glXGetProcAddressARB answers the program's
 * own entry to a GL function (a stub of xlib's). `onSwap(gl)`: glXSwapBuffers, the frame boundary (PRISM's gl.js).
 */
export async function glxLibrary(lx, mem, M, X, glLib, { onSwap = null } = {}) {
  const { installGlx } = await import('../../vendor/prism/src/env/glx.js');
  let caller = null;
  installGlx(M, { x11: X.state, onSwap: (_, gl) => onSwap && onSwap(gl), procAddress: (name) => (caller && glLib.fns[name] ? X.entry(caller, name) : 0) });
  const fns = { ...glLib.fns };
  for (const n of Object.keys(M.rt)) {
    if (!/^glX/.test(n) || n === 'glXGetCurrentContext' || n === 'glXGetCurrentDrawable') continue;
    fns[n] = [SIG, (x, ...a) => { caller = x; const r = M.rt[n](...a); return typeof r === 'number' ? r >>> 0 : undefined; }];
  }
  return { soname: 'libGL.so.1', links: ['libGL.so', 'libMesaGL.so', 'libMesaGL.so.2'], fns };
}
