// x11.js — a program's libX11.so.6 and libXext.so.6 answered in JavaScript, with no X server in the
// guest (ROADMAP "A window manager in JavaScript", depth 3): Xlib shimmed at the library, not the
// protocol. The work is PRISM's src/env/x11.js and x11-draw.js (the vendor/prism submodule; PRISM owns
// them); this file is the adapter between them and an i386 program of 1997 linked against XFree86 3.3's
// Xlib, which PRISM's own header does not describe in full:
//
//  - the structures a program reads through Xlib's MACROS, never through a call: Display (DefaultScreen,
//    RootWindow, ConnectionNumber, QLength), Screen, Visual, Depth, ScreenFormat -- made in the program's
//    memory at XOpenDisplay, at XFree86 3.3's i386 offsets (<X11/Xlib.h>, _XPrivDisplay);
//  - XImage's 88 bytes, PRISM's 64 and the six function pointers after them: XDestroyImage, XGetPixel and
//    XPutPixel are macros that call f.destroy_image and the others, so each points at code that traps here;
//  - the visual XMatchVisualInfo and XGetVisualInfo return, a Visual the program can dereference;
//  - MIT-SHM, which PRISM refuses: here the "server" reads the program's memory anyway, so a shared
//    segment is only the image's data at another address -- XShmPutImage draws it as XPutImage does and
//    queues the ShmCompletion the client waits for, as the oracle's server does.
//
// What is needed of PRISM to drop these is in docs/notes/2026-12-05-x11-hle.md ("What PRISM would need").
import { HLE_BASE } from './elfso.js';
import { guestMemory } from './memory.js';

const SIG = 'u'.repeat(12);                 // Xlib's calls take 32-bit integers and pointers, at most 12 (XGetWindowProperty)
const DISPLAY_SIZE = 176, SCREEN_SIZE = 80, VISUAL_SIZE = 32, DEPTH_SIZE = 12, FORMAT_SIZE = 16, XIMAGE_SIZE = 88, XEVENT_SIZE = 96;
// _XPrivDisplay (XFree86 3.3, i386)
const D = { fd: 8, proto_major: 16, proto_minor: 20, vendor: 24, byte_order: 48, bitmap_unit: 52, bitmap_pad: 56, bitmap_bit_order: 60,
  nformats: 64, pixmap_format: 68, release: 76, qlen: 88, max_request_size: 116, display_name: 128, default_screen: 132, nscreens: 136,
  screens: 140, motion_buffer: 144, min_keycode: 152, max_keycode: 156 };
// Screen
const S = { display: 4, root: 8, width: 12, height: 16, mwidth: 20, mheight: 24, ndepths: 28, depths: 32, root_depth: 36, root_visual: 40,
  default_gc: 44, cmap: 48, white_pixel: 52, black_pixel: 56, max_maps: 60, min_maps: 64, backing_store: 68, save_unders: 72, root_input_mask: 76 };
// XImage: PRISM's header ends at obdata (60); the function table follows.
const I = { width: 0, height: 4, format: 12, data: 16, byte_order: 20, bitmap_unit: 24, bitmap_bit_order: 28, bitmap_pad: 32, depth: 36,
  bytes_per_line: 40, bits_per_pixel: 44, red_mask: 48, green_mask: 52, blue_mask: 56, obdata: 60, f: 64 };
const IMAGE_FUNCS = ['XCreateImage', 'XDestroyImage', 'XGetPixel', 'XPutPixel', 'XSubImage', 'XAddPixel'];
// MIT-SHM: its first event (XShmCompletionEvent's type is this + ShmCompletion, 0), its major opcode, X_ShmPutImage.
const TRUECOLOR_ID = 2;
const SHM_EVENT_BASE = 65, SHM_MAJOR = 129, X_SHM_PUT_IMAGE = 3;
// libXext's names; everything else is libX11's.
const XEXT = /^(XShm|Xext|XMissingExtension)/;

/**
 * libX11.so.6 and libXext.so.6 for `lx`, on PRISM's x11.js over `M` (prism-gl.js prismM).
 * `keyboard`: { pending(), next() -> { down, scan, ascii } }, the page's keys as PC scan codes (PRISM's
 * keycodes); `mouse`: PRISM's mouse channel, or null; `onFrame(f)`: a frame was put, f = { data, width,
 * height, bpl, palette } (data a guest address of 8-bit pixels, palette PRISM's 768 bytes); `screen`:
 * the root window's size. Returns { libs, state, frames, display } -- libs for installHLE (src/hle/index.js).
 */
export async function xlib(lx, mem, M, { keyboard = null, mouse = null, onFrame = null, screen = [800, 600] } = {}) {
  const { installX11 } = await import('../../vendor/prism/src/env/x11.js');
  const m = guestMemory(lx, mem);
  const before = new Set(Object.keys(M.rt));
  let frames = 0;
  const state = installX11(M, {
    keyboard, mouse,
    onFrame: () => {
      frames++;
      if (onFrame && state.imageData) onFrame({ data: state.imageData, width: state.width, height: state.height, bpl: (state.shownWhole && state.shownWhole.bpl) || state.width, palette: state.palette });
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

  // The display, as XOpenDisplay leaves it in the program's memory. One per address space.
  const displays = new WeakMap();
  const cur = () => displays.get(lx.pages) || null;
  const openDisplay = (name) => {
    const d = galloc(DISPLAY_SIZE), s = galloc(SCREEN_SIZE), v = galloc(VISUAL_SIZE), tv = galloc(VISUAL_SIZE), dep = galloc(2 * DEPTH_SIZE), fmt = galloc(2 * FORMAT_SIZE);
    // Visual { ext_data, visualid, class, red/green/blue_mask, bits_per_rgb, map_entries }: PRISM's one, 8-bit
    // PseudoColor, the root's; and the 24-bit TrueColor one glXChooseVisual answers (GLX_VISUAL_ID 2).
    m.w32(v + 4, prism.XVisualIDFromVisual(0)); m.w32(v + 8, 3); m.w32(v + 24, 8); m.w32(v + 28, 256);
    m.w32(tv + 4, TRUECOLOR_ID); m.w32(tv + 8, 4); m.w32(tv + 12, 0xff0000); m.w32(tv + 16, 0xff00); m.w32(tv + 20, 0xff); m.w32(tv + 24, 8); m.w32(tv + 28, 256);
    m.w32(dep, 8); m.w32(dep + 4, 1); m.w32(dep + 8, v);                              // Depth { depth, nvisuals, visuals }
    m.w32(dep + 12, 24); m.w32(dep + 16, 1); m.w32(dep + 20, tv);
    m.w32(fmt + 4, 8); m.w32(fmt + 8, 8); m.w32(fmt + 12, 32);                        // ScreenFormat { ext_data, depth, bpp, scanline_pad }
    m.w32(fmt + 20, 24); m.w32(fmt + 24, 32); m.w32(fmt + 28, 32);
    const [w, h] = screen;
    for (const [k, val] of Object.entries({ display: d, root: prism.XRootWindow(d, 0), width: w, height: h, mwidth: Math.round(w * 0.28), mheight: Math.round(h * 0.28),
      ndepths: 2, depths: dep, root_depth: 8, root_visual: v, default_gc: prism.XDefaultGC ? prism.XDefaultGC(d, 0) : 0, cmap: prism.XDefaultColormap(d, 0),
      white_pixel: prism.XWhitePixel(d, 0), black_pixel: prism.XBlackPixel(d, 0), max_maps: 1, min_maps: 1 })) m.w32(s + S[k], val);
    for (const [k, val] of Object.entries({ fd: prism.XConnectionNumber(d), proto_major: 11, proto_minor: 0, vendor: gstr('MIRAGE (PRISM Xlib)'),
      byte_order: 0, bitmap_unit: 32, bitmap_pad: 32, bitmap_bit_order: 0, nformats: 2, pixmap_format: fmt, release: 3300, max_request_size: 65535,
      display_name: gstr(name || ':0'), default_screen: 0, nscreens: 1, screens: s, motion_buffer: 256, min_keycode: 8, max_keycode: 255 })) m.w32(d + D[k], val);
    const dpy = { d, s, v, tv };
    displays.set(lx.pages, dpy);
    return dpy;
  };

  // PRISM's 64-byte XImage made Xlib's 88, with the function table its macros call through.
  const fullImage = (img, pad) => {
    if (!img) return 0;
    const p = galloc(XIMAGE_SIZE);
    m.write(p, m.bytes(img, 64));
    const bpp = m.r32(p + I.bits_per_pixel);
    m.w32(p + I.byte_order, 0); m.w32(p + I.bitmap_unit, bpp > 8 ? 32 : 8); m.w32(p + I.bitmap_bit_order, 0); m.w32(p + I.bitmap_pad, pad || 32);
    if (bpp > 8) { m.w32(p + I.red_mask, 0xff0000); m.w32(p + I.green_mask, 0xff00); m.w32(p + I.blue_mask, 0xff); }
    IMAGE_FUNCS.forEach((n, i) => m.w32(p + I.f + 4 * i, stub(n)));
    return p;
  };
  const pixelAt = (img, x, y) => {
    const bpp = m.r32(img + I.bits_per_pixel);
    return { at: m.r32(img + I.data) + y * m.r32(img + I.bytes_per_line) + x * (bpp >> 3), bpp };
  };
  const shmScratch = new WeakMap();

  const own = {
    XOpenDisplay: (name) => { prism.XOpenDisplay(name); return openDisplay(name ? m.str(name) : lx.getenv('DISPLAY')).d; },
    XCloseDisplay: (d) => { displays.delete(lx.pages); return prism.XCloseDisplay(d); },
    XDisplayName: (name) => (name || gstr(lx.getenv('DISPLAY') || ':0')),
    XDisplayString: (d) => m.r32(d + D.display_name),
    XScreenOfDisplay: (d, n) => m.r32(d + D.screens) + SCREEN_SIZE * n,
    XDefaultScreenOfDisplay: (d) => m.r32(d + D.screens),
    XScreenCount: () => 1,
    XDefaultVisual: () => (cur() ? cur().v : 0),
    XDefaultDepth: () => 8,
    XDisplayPlanes: () => 8,
    XDisplayCells: () => 256,
    XDefaultRootWindow: (d) => prism.XRootWindow(d, 0),
    XRootWindowOfScreen: (s) => m.r32(s + S.root),
    XDefaultColormapOfScreen: (s) => m.r32(s + S.cmap),
    XDefaultVisualOfScreen: (s) => m.r32(s + S.root_visual),
    XDisplayOfScreen: (s) => m.r32(s + S.display),
    XScreenNumberOfScreen: () => 0,
    XMatchVisualInfo: (d, scr, depth, cls, vinfo) => {
      const r = prism.XMatchVisualInfo(d, scr, depth, cls, vinfo);
      if (r && cur()) m.w32(vinfo, cur().v);
      return r;
    },
    XGetVisualInfo: (d, mask, tmpl, n) => {
      const p = prism.XGetVisualInfo(d, mask, tmpl, n);
      if (p && cur()) m.w32(p, cur().v);
      return p;
    },
    XCreateImage: (d, vis, depth, fmt, off, data, w, h, pad, bpl) => fullImage(prism.XCreateImage(d, vis, depth, fmt, off, data, w, h, pad, bpl), pad),
    XGetPixel: (img, x, y) => { const { at, bpp } = pixelAt(img, x, y); return bpp === 32 ? m.r32(at) : bpp === 16 ? m.r16(at) : m.r8(at); },
    XPutPixel: (img, x, y, px) => { const { at, bpp } = pixelAt(img, x, y); if (bpp === 32) m.w32(at, px); else if (bpp === 16) m.w16(at, px); else m.w8(at, px); return 1; },
    XAddPixel: (img, v) => {
      const n = m.r32(img + I.bytes_per_line) * m.r32(img + I.height), bpp = m.r32(img + I.bits_per_pixel), data = m.r32(img + I.data);
      for (let i = 0; i < n; i += bpp >> 3) { if (bpp === 32) m.w32(data + i, (m.r32(data + i) + v) >>> 0); else m.w8(data + i, m.r8(data + i) + v); }
      return 0;
    },
    XSubImage: () => 0,
    // MIT-SHM: the segment is the program's memory, which this server reads anyway.
    XShmQueryExtension: () => 1,
    XShmQueryVersion: (d, major, minor, pixmaps) => { if (major) m.w32(major, 1); if (minor) m.w32(minor, 1); if (pixmaps) m.w32(pixmaps, 0); return 1; },
    XShmPixmapFormat: () => 2,                                      // ZPixmap
    XShmGetEventBase: () => SHM_EVENT_BASE,
    XShmCreateImage: (d, vis, depth, fmt, data, shminfo, w, h) => {
      const bpp = depth > 8 ? 32 : 8, bpl = ((w * bpp + 31) >>> 5) << 2;
      const p = fullImage(prism.XCreateImage(d, vis, depth, fmt, 0, data, w, h, 32, bpl), 32);
      if (p) m.w32(p + I.obdata, shminfo);
      return p;
    },
    XShmAttach: () => 1,
    XShmDetach: () => 1,
    XShmPutImage: (d, dr, gc, img, sx, sy, dx, dy, w, h, sendEvent) => {
      prism.XPutImage(d, dr, gc, img, sx, sy, dx, dy, w, h);
      if (sendEvent) {
        // XShmCompletionEvent { type, serial, send_event, display, drawable, major_code, minor_code, shmseg, offset }
        let ev = shmScratch.get(lx.pages);
        if (!ev) shmScratch.set(lx.pages, ev = galloc(XEVENT_SIZE));
        const info = m.r32(img + I.obdata);
        m.write(ev, new Uint8Array(XEVENT_SIZE));
        m.w32(ev, SHM_EVENT_BASE); m.w32(ev + 12, d); m.w32(ev + 16, dr); m.w32(ev + 20, SHM_MAJOR); m.w32(ev + 24, X_SHM_PUT_IMAGE);
        m.w32(ev + 28, info ? m.r32(info) : 0);
        M.rt.XPutBackEvent(d, ev);
      }
      return 1;
    },
  };
  Object.assign(M.rt, own);

  const names = [...new Set([...Object.keys(prism), ...Object.keys(own)])].filter((n) => /^_?X/.test(n));
  const call = (name) => [SIG, (x, ...a) => { ctx = x; const r = M.rt[name](...a); return typeof r === 'number' ? r >>> 0 : undefined; }];
  const lib = (soname, links, pick) => ({ soname, links, dir: '/usr/X11R6/lib', fns: Object.fromEntries(names.filter(pick).map((n) => [n, call(n)])) });
  return {
    libs: [lib('libX11.so.6', ['libX11.so'], (n) => !XEXT.test(n) || n === 'XMissingExtension'), lib('libXext.so.6', ['libXext.so'], (n) => XEXT.test(n))],
    state, frames: () => frames,
    /** The current process's display ({ d, s, v, tv }: Display, Screen, the PseudoColor and TrueColor Visuals), or null. */
    display: cur,
    sig: SIG,
  };
}

/**
 * libGL.so.1 for an X program that draws with OpenGL: `glLib`'s GL entry points (prism-gl.js
 * prismEntries over PRISM's gl.js) and GLX from PRISM's glx.js, whose visual is made the TrueColor one of
 * `X`'s display (xlib above) -- a program reads visinfo->visual and ->depth for its XCreateWindow.
 * `onSwap(gl)`: glXSwapBuffers, the frame boundary (gl: PRISM's gl.js).
 */
export async function glxLibrary(lx, mem, M, X, glLib, { onSwap = null } = {}) {
  const { installGlx } = await import('../../vendor/prism/src/env/glx.js');
  const m = guestMemory(lx, mem);
  const before = new Set(Object.keys(M.rt));
  installGlx(M, { onSwap: (_, gl) => onSwap && onSwap(gl) });
  const prism = {};
  for (const k of Object.keys(M.rt)) if (!before.has(k) || /^glX/.test(k)) prism[k] = M.rt[k];
  // glXGetConfig's answers for the one visual: GLX_USE_GL, GLX_BUFFER_SIZE, GLX_RGBA, GLX_DOUBLEBUFFER,
  // GLX_RED/GREEN/BLUE_SIZE, GLX_DEPTH_SIZE.
  const CONFIG = { 1: 1, 2: 24, 4: 1, 5: 1, 8: 8, 9: 8, 10: 8, 12: 24 };
  const own = {
    glXChooseVisual: (d, scr, attribs) => {
      const vi = prism.glXChooseVisual(d, scr, attribs), dpy = X.display();
      if (vi && dpy) { m.w32(vi, dpy.tv); m.w32(vi + 4, TRUECOLOR_ID); }
      return vi;
    },
    glXQueryExtension: (d, err, ev) => { if (err) m.w32(err, 0); if (ev) m.w32(ev, 0); return 1; },
    glXQueryVersion: (d, major, minor) => { if (major) m.w32(major, 1); if (minor) m.w32(minor, 2); return 1; },
    glXIsDirect: () => 1,
    glXGetConfig: (d, vi, attr, value) => { if (value) m.w32(value, CONFIG[attr] ?? 0); return CONFIG[attr] === undefined ? 2 : 0; },   // GLX_BAD_ATTRIBUTE
    glXCopyContext: () => 0,
    glXWaitGL: () => 0,
    glXWaitX: () => 0,
  };
  Object.assign(M.rt, own);
  const fns = { ...glLib.fns };
  for (const n of new Set([...Object.keys(prism), ...Object.keys(own)])) {
    if (!/^glX/.test(n) || n === 'glXGetCurrentContext' || n === 'glXGetCurrentDrawable') continue;
    fns[n] = [SIG, (x, ...a) => { const r = M.rt[n](...a); return typeof r === 'number' ? r >>> 0 : undefined; }];
  }
  return { soname: 'libGL.so.1', links: ['libGL.so', 'libMesaGL.so', 'libMesaGL.so.2'], fns };
}
