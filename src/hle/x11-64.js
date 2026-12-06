// x11-64.js — libX11.so.6 for an x86-64 program, answered in JavaScript with no X server (src/hle/x11.js's
// counterpart, ROADMAP "64-bit demoscene"): the work is PRISM's src/env/x11.js and x11-draw.js (vendor/prism,
// PRISM owns them), whose Xlib is the ILP32 one -- 4-byte longs, pointers and XIDs. An LP64 program lays the
// same structures out with 8-byte ones, so everything that crosses the library in a structure is laid out
// again here, at the offsets Debian's <X11/Xlib.h> gives on x86-64 (measured: tools/x64-gl/src/xlayout.c):
//
//  - what a program reads through Xlib's MACROS, never through a call (DefaultScreen, RootWindow,
//    DefaultVisual, DisplayWidth, DefaultGC...): Display, Screen, Visual, Depth, ScreenFormat, made in the
//    program's memory at XOpenDisplay. The screen is a TrueColor one of 24 bits, as every X server of the
//    intros' time has: x11-draw.js's surfaces are 32-bit, PRISM's XWhitePixel is 0xffffff;
//  - XEvent (192 bytes): PRISM writes its 96-byte i386 event into scratch, and each field the event's type
//    has is moved to its x86-64 place (EVENT below); XPutBackEvent and XSendEvent the other way;
//  - XVisualInfo, XSetWindowAttributes, XWindowAttributes, XGCValues, XColor, XTextProperty, an Atom
//    array (XSetWMProtocols), Window* results (XGetGeometry, XQueryPointer, XQueryTree) -- whose 8-byte
//    slots PRISM would fill only half of.
//
// A function of PRISM's that takes such a structure and has no x86-64 form here is not exported, so a
// program that needs it stops at the dynamic linker with the name, not later with a wrong field: XImage
// (XCreateImage, XPutImage, MIT-SHM) and fonts (XFontStruct) are the ones left for now.
// The arguments are integers and pointers all: SIG reads twelve (XGetWindowProperty's), the System V
// registers first, then the stack (src/hle/index.js installHLE64). Pointers are below 4 GB (linux64.js).
import { guestMemory } from './memory.js';

export const SIG64 = 'u'.repeat(12);
// x86-64 sizes and offsets (xlayout.c on Debian bookworm's libx11-dev, amd64)
const DISPLAY_SIZE = 296, SCREEN_SIZE = 128, VISUAL_SIZE = 56, DEPTH_SIZE = 16, FORMAT_SIZE = 24, VINFO_SIZE = 64, XEVENT_SIZE = 192;
const D = { fd: 16, proto_major: 24, proto_minor: 28, vendor: 32, byte_order: 80, bitmap_unit: 84, bitmap_pad: 88, bitmap_bit_order: 92,
  nformats: 96, pixmap_format: 104, release: 116, qlen: 136, max_request_size: 192, display_name: 216, default_screen: 224, nscreens: 228,
  screens: 232, motion_buffer: 240, min_keycode: 256, max_keycode: 260 };
const S = { display: 8, root: 16, width: 24, height: 28, mwidth: 32, mheight: 36, ndepths: 40, depths: 48, root_depth: 56, root_visual: 64,
  default_gc: 72, cmap: 80, white_pixel: 88, black_pixel: 96, max_maps: 104, min_maps: 108, backing_store: 112, save_unders: 116, root_input_mask: 120 };
const LONG = new Set(['vendor', 'pixmap_format', 'display_name', 'screens', 'motion_buffer', 'display', 'root', 'depths', 'root_visual', 'default_gc',
  'cmap', 'white_pixel', 'black_pixel', 'root_input_mask']);
const TRUECOLOR = 4, VISUAL_ID = 0x21;
/*
 * XEvent: [i386 offset, x86-64 offset, 8 when the field is a long, a pointer or an XID] per type. The header
 * (XAnyEvent: type, serial, send_event, display, window) is every event's; the rest is the type's own.
 */
const HEAD = [[0, 0], [4, 8, 8], [8, 16], [12, 24, 8], [16, 32, 8]];
const POINTER = [[20, 40, 8], [24, 48, 8], [28, 56, 8], [32, 64], [36, 68], [40, 72], [44, 76], [48, 80], [52, 84], [56, 88]];
const CROSSING = [...POINTER.slice(0, 7), [48, 80], [52, 84], [56, 88], [60, 92], [64, 96]];
const EVENT = {
  2: POINTER, 3: POINTER, 4: POINTER, 5: POINTER, 6: POINTER, 7: CROSSING, 8: CROSSING,
  9: [[20, 40], [24, 44]], 10: [[20, 40], [24, 44]],                                         // FocusIn, FocusOut: mode, detail
  12: [[20, 40], [24, 44], [28, 48], [32, 52], [36, 56]],                                    // Expose: x, y, width, height, count
  18: [[20, 40, 8], [24, 48]], 19: [[20, 40, 8], [24, 48]],                                  // UnmapNotify, MapNotify: window, from_configure/override
  22: [[20, 40, 8], [24, 48], [28, 52], [32, 56], [36, 60], [40, 64], [44, 72, 8], [48, 80]], // ConfigureNotify
  33: [[20, 40, 8], [24, 48]],                                                               // ClientMessage: message_type, format (data below)
};
const CLIENT_DATA32 = 28, CLIENT_DATA64 = 56;
// XWindowAttributes, XVisualInfo, XColor, XTextProperty on x86-64.
const WA = { x: 0, y: 4, width: 8, height: 12, border_width: 16, depth: 20, visual: 24, root: 32, class: 40, colormap: 80, map_installed: 88, map_state: 92,
  your_event_mask: 104, screen: 128, size: 136 };
// XGCValues: [i386 offset, x86-64 offset] per field, 23 of them (function .. dashes).
const GC32 = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68, 72, 76, 80, 84, 88];
const GC64 = [0, 8, 16, 24, 32, 36, 40, 44, 48, 52, 56, 64, 72, 80, 84, 88, 96, 100, 104, 108, 112, 120, 124];
const GC_BYTE = 22;                                                                            // dashes: a char
// The PRISM functions whose arguments are LP64-sensitive: not exported unless made here.
const NOT_AS_IS = new Set(['XSetWMProtocols', 'XSetWMProperties', 'XPutBackEvent', 'XDestroyImage', 'XQueryTree', 'XTranslateCoordinates',
  'XCheckTypedEvent', 'XQueryColor', 'XQueryColors', 'XStringListToTextProperty', 'XGetWindowAttributes', 'XGetGeometry', 'XQueryPointer',
  'XGetVisualInfo', 'XMatchVisualInfo', 'XCreateWindow', 'XCreateImage', 'XPutImage', 'XShmCreateImage', 'XShmPutImage', 'XShmAttach', 'XShmDetach',
  'XStoreColors', 'XPeekEvent', 'XNextEvent', 'XLookupKeysym', 'XLookupString', 'XCreateGC', 'XChangeGC', 'XAllocColor', 'XParseColor', 'XLookupColor',
  'XAllocNamedColor', 'XLoadQueryFont', 'XQueryFont', 'XextAddDisplay', 'XextCreateExtension', 'XextFindDisplay', 'XextDestroyExtension', 'XextRemoveDisplay',
  'XAllocWMHints', 'XAllocSizeHints', 'XAllocClassHint', 'XDefaultVisual', 'XOpenDisplay', 'XCloseDisplay', 'XShmQueryExtension', 'XShmGetEventBase']);

/**
 * libX11.so.6 for x86-64 programs of `lx`, on PRISM's x11.js over `M` (prism-gl.js prismM). `keyboard`,
 * `mouse`: as src/hle/x11.js's xlib. `screen`: the root window's size. `onFrame({ addr, w, h })`: the window
 * drawn by core requests (x11-draw.js) was shown -- at XFlush, XSync, an XNextEvent or XPending with nothing
 * waiting -- its pixels 32-bit (0xRRGGBB, little-endian) at `addr` in the program's memory. Returns { libs (for
 * installHLE64), state (PRISM's), display() (the current process's { d, s, v }: Display, Screen, Visual),
 * visualInfo(p) (an XVisualInfo of the one visual written at p) }.
 */
export async function xlib64(lx, mem, M, { keyboard = null, mouse = null, screen = [1024, 768], onFrame = null } = {}) {
  const { installX11 } = await import('../../vendor/prism/src/env/x11.js');
  const m = guestMemory(lx, mem);
  const before = new Set(Object.keys(M.rt));
  // PRISM's x11.js shows a window drawn by requests through a page's control block (`publish`): one of its own
  // here, read back at its onFrame.
  const publish = { ctrl: new Int32Array(64), pal: new Uint8Array(768) };
  const state = installX11(M, { keyboard, mouse, publish, onFrame: () => {
    const d = state.window && state.window();
    if (onFrame && d && d.addr) onFrame({ addr: d.addr, w: d.w, h: d.h });
  } });
  const prism = {};
  for (const k of Object.keys(M.rt)) if (!before.has(k)) prism[k] = M.rt[k];

  // Memory the library hands its caller: a page run per address space, cut in pieces (x11.js's galloc).
  const arenas = new WeakMap();
  const galloc = (n) => {
    n = (Math.max(1, n) + 15) & ~15;
    let a = arenas.get(lx.pages);
    if (!a || a.at + n > a.end) { const size = Math.max(0x10000, n); const at = lx.alloc(size); a = { at, end: at + size }; arenas.set(lx.pages, a); }
    const p = a.at; a.at += n; m.write(p, new Uint8Array(n)); return p;
  };
  const gstr = (s) => { const b = new TextEncoder().encode(s + '\0'), p = galloc(b.length); m.write(p, b); return p; };
  const w64 = (p, v) => { m.w32(p, v >>> 0); m.w32(p + 4, v < 0 ? 0xffffffff : Math.floor(v / 4294967296)); };
  const r64 = (p) => m.r32(p);                                // a long, a pointer, an XID: its low half (all are below 4 GB here)
  // Scratch in the i386 layout PRISM reads and writes, per address space: an event, attributes, colours, a GC's values.
  const scratch = new WeakMap();
  const tmp = () => { let s = scratch.get(lx.pages); if (!s) scratch.set(lx.pages, s = galloc(0x400)); return s; };

  // ---- the display, as XOpenDisplay leaves it in the program's memory (one per address space) ----
  const displays = new WeakMap();
  const cur = () => displays.get(lx.pages) || null;
  const writeVisual = (v) => {                                // Visual { ext_data, visualid, class, red/green/blue_mask, bits_per_rgb, map_entries }
    w64(v + 8, VISUAL_ID); m.w32(v + 16, TRUECOLOR); w64(v + 24, 0xff0000); w64(v + 32, 0xff00); w64(v + 40, 0xff); m.w32(v + 48, 8); m.w32(v + 52, 256);
  };
  const openDisplay = (name) => {
    const d = galloc(DISPLAY_SIZE), s = galloc(SCREEN_SIZE), v = galloc(VISUAL_SIZE), dep = galloc(DEPTH_SIZE * 2), fmt = galloc(FORMAT_SIZE * 2);
    writeVisual(v);
    m.w32(dep, 24); m.w32(dep + 4, 1); w64(dep + 8, v);                                       // Depth { depth, nvisuals, visuals }
    m.w32(dep + DEPTH_SIZE, 1);                                                                // depth 1, no visuals (bitmaps)
    m.w32(fmt + 8, 1); m.w32(fmt + 12, 1); m.w32(fmt + 16, 32);                                // ScreenFormat { ext_data, depth, bits_per_pixel, scanline_pad }
    m.w32(fmt + FORMAT_SIZE + 8, 24); m.w32(fmt + FORMAT_SIZE + 12, 32); m.w32(fmt + FORMAT_SIZE + 16, 32);
    const [w, h] = screen;
    const sv = { display: d, root: prism.XRootWindow(d, 0), width: w, height: h, mwidth: Math.round(w * 0.28), mheight: Math.round(h * 0.28), ndepths: 2,
      depths: dep, root_depth: 24, root_visual: v, default_gc: prism.XDefaultGC ? prism.XDefaultGC(d, 0) : 0, cmap: prism.XDefaultColormap(d, 0),
      white_pixel: prism.XWhitePixel(d, 0), black_pixel: prism.XBlackPixel(d, 0), max_maps: 1, min_maps: 1, root_input_mask: 0 };
    for (const [k, val] of Object.entries(sv)) (LONG.has(k) ? w64 : m.w32)(s + S[k], val);
    const dv = { fd: prism.XConnectionNumber(d), proto_major: 11, proto_minor: 0, vendor: gstr('MIRAGE (PRISM Xlib)'), byte_order: 0, bitmap_unit: 32,
      bitmap_pad: 32, bitmap_bit_order: 0, nformats: 2, pixmap_format: fmt, release: 12101006, max_request_size: 65535, display_name: gstr(name || ':0'),
      default_screen: 0, nscreens: 1, screens: s, motion_buffer: 256, min_keycode: 8, max_keycode: 255 };
    for (const [k, val] of Object.entries(dv)) (LONG.has(k) ? w64 : m.w32)(d + D[k], val);
    const dpy = { d, s, v };
    displays.set(lx.pages, dpy);
    return dpy;
  };
  const visual = () => (cur() ? cur().v : 0);
  /** One XVisualInfo of the screen's visual at `p` (x86-64: visual, visualid, screen, depth, class, masks, colormap_size, bits_per_rgb). */
  const visualInfo = (p) => {
    w64(p, visual()); w64(p + 8, VISUAL_ID); m.w32(p + 16, 0); m.w32(p + 20, 24); m.w32(p + 24, TRUECOLOR);
    w64(p + 32, 0xff0000); w64(p + 40, 0xff00); w64(p + 48, 0xff); m.w32(p + 56, 256); m.w32(p + 60, 8);
    return p;
  };

  // ---- events: PRISM's i386 XEvent at `e32` made the program's x86-64 one at `e64`, and back ----
  const fieldsOf = (type) => [...HEAD, ...(EVENT[type] || [])];
  const to64 = (e32, e64) => {
    const type = m.r32(e32);
    const out = new Uint8Array(XEVENT_SIZE);
    m.write(e64, out);
    for (const [a, b, n] of fieldsOf(type)) { if (n === 8) w64(e64 + b, m.r32(e32 + a)); else m.w32(e64 + b, m.r32(e32 + a)); }
    if (cur()) w64(e64 + 24, cur().d);
    if (type === 33) {                                       // ClientMessage's data: five longs at format 32, else 20 bytes as they are
      if (m.r32(e32 + 24) === 32) for (let i = 0; i < 5; i++) w64(e64 + CLIENT_DATA64 + 8 * i, m.r32(e32 + CLIENT_DATA32 + 4 * i));
      else m.write(e64 + CLIENT_DATA64, m.bytes(e32 + CLIENT_DATA32, 20));
    }
  };
  const to32 = (e64, e32) => {
    const type = m.r32(e64);
    m.write(e32, new Uint8Array(96));
    for (const [a, b] of fieldsOf(type)) m.w32(e32 + a, m.r32(e64 + b));
    if (type === 33) {
      if (m.r32(e64 + 48) === 32) for (let i = 0; i < 5; i++) m.w32(e32 + CLIENT_DATA32 + 4 * i, m.r32(e64 + CLIENT_DATA64 + 8 * i));
      else m.write(e32 + CLIENT_DATA32, m.bytes(e64 + CLIENT_DATA64, 20));
    }
  };
  /** PRISM's event-returning call `name` with its event (argument `evIndex`) in scratch, then laid out where the program wants it. */
  const eventCall = (name, evIndex) => (...a) => {
    const ev = a[evIndex], e = tmp();
    a[evIndex] = e;
    const r = prism[name](...a);
    // XCheck*: 1 when an event was taken (the event written), 0 when none; XNextEvent and XPeekEvent always write one.
    if (ev && (/^XCheck/.test(name) ? r : true)) to64(e, ev);
    return r;
  };

  const own = {
    XOpenDisplay: (name) => { prism.XOpenDisplay(name); return openDisplay(name ? m.str(name) : lx.getenv('DISPLAY')).d; },
    XCloseDisplay: (d) => { displays.delete(lx.pages); return prism.XCloseDisplay(d); },
    XDisplayName: (name) => (name || gstr(lx.getenv('DISPLAY') || ':0')),
    XDisplayString: (d) => r64(d + D.display_name),
    XScreenOfDisplay: (d, n) => r64(d + D.screens) + SCREEN_SIZE * n,
    XDefaultScreenOfDisplay: (d) => r64(d + D.screens),
    XScreenCount: () => 1,
    XDefaultVisual: () => visual(),
    XDefaultDepth: () => 24,
    XDefaultDepthOfScreen: () => 24,
    XDisplayPlanes: () => 24,
    XDisplayCells: () => 256,
    XDisplayWidth: () => screen[0], XDisplayHeight: () => screen[1],
    XWidthOfScreen: () => screen[0], XHeightOfScreen: () => screen[1],
    XDisplayWidthMM: () => Math.round(screen[0] * 0.28), XDisplayHeightMM: () => Math.round(screen[1] * 0.28),
    XDefaultRootWindow: (d) => prism.XRootWindow(d, 0),
    XRootWindowOfScreen: (s) => r64(s + S.root),
    XDefaultColormapOfScreen: (s) => r64(s + S.cmap),
    XDefaultVisualOfScreen: (s) => r64(s + S.root_visual),
    XDefaultGCOfScreen: (s) => r64(s + S.default_gc),
    XBlackPixelOfScreen: () => 0, XWhitePixelOfScreen: () => 0xffffff,
    XDisplayOfScreen: (s) => r64(s + S.display),
    XScreenNumberOfScreen: () => 0,
    XVisualIDFromVisual: (v) => (v ? r64(v + 8) : 0),
    // The one visual, TrueColor of 24 bits; XGetVisualInfo honours the template's id, depth and class (VisualIDMask 1, VisualDepthMask 4, VisualClassMask 8).
    XMatchVisualInfo: (d, scr, depth, cls, vinfo) => { if (depth !== 24 || cls !== TRUECOLOR) return 0; visualInfo(vinfo); return 1; },
    XGetVisualInfo: (d, mask, tmpl, n) => {
      const ok = !tmpl || ((!(mask & 1) || r64(tmpl + 8) === VISUAL_ID) && (!(mask & 4) || m.r32(tmpl + 20) === 24) && (!(mask & 8) || m.r32(tmpl + 24) === TRUECOLOR));
      if (n) m.w32(n, ok ? 1 : 0);
      return ok ? visualInfo(galloc(VINFO_SIZE)) : 0;
    },
    // XSetWindowAttributes (x86-64): background_pixel at 8, event_mask at 72, colormap at 96; PRISM reads the background at 4.
    XCreateWindow: (d, parent, x, y, w, h, border, depth, cls, vis, mask, attrs) => {
      const a = tmp();
      m.w32(a + 4, attrs ? m.r32(attrs + 8) : 0);
      return prism.XCreateWindow(d, parent, x | 0, y | 0, w, h, border, depth, cls, vis, mask, attrs ? a : 0);
    },
    XChangeWindowAttributes: () => 1,
    XGetWindowAttributes: (d, w, a) => {
      const win = state.win;
      m.write(a, new Uint8Array(WA.size));
      for (const [k, v] of [['x', win.x], ['y', win.y], ['width', win.w], ['height', win.h], ['border_width', 0], ['depth', 24], ['class', 1],
        ['map_installed', 1], ['map_state', 2]]) m.w32(a + WA[k], v);
      w64(a + WA.visual, visual()); w64(a + WA.root, prism.XRootWindow(d, 0)); w64(a + WA.colormap, prism.XDefaultColormap(d, 0));
      w64(a + WA.screen, cur() ? cur().s : 0);
      return 1;
    },
    XGetGeometry: (d, dr, root, x, y, w, h, border, depth) => {
      const r = prism.XGetGeometry(d, dr, root, x, y, w, h, border, depth);
      if (root) m.w32(root + 4, 0);
      if (depth) m.w32(depth, 24);
      return r;
    },
    XQueryPointer: (d, w, root, child, rx, ry, wx, wy, mask) => {
      const r = prism.XQueryPointer(d, w, root, child, rx, ry, wx, wy, mask);
      for (const p of [root, child]) if (p) m.w32(p + 4, 0);
      return r;
    },
    XTranslateCoordinates: (d, src, dst, x, y, dx, dy, child) => {
      const r = prism.XTranslateCoordinates(d, src, dst, x, y, dx, dy, child);
      if (child) m.w32(child + 4, 0);
      return r;
    },
    XQueryTree: (d, w, root, parent, children, n) => {
      if (root) w64(root, prism.XRootWindow(d, 0));
      if (parent) w64(parent, prism.XRootWindow(d, 0));
      if (children) w64(children, 0);
      if (n) m.w32(n, 0);
      return 1;
    },
    XNextEvent: eventCall('XNextEvent', 1),
    XPeekEvent: eventCall('XPeekEvent', 1),
    XCheckTypedEvent: eventCall('XCheckTypedEvent', 2),
    // The one window: an event for any window is the window's. Taken by type through PRISM's queue.
    XCheckTypedWindowEvent: (d, w, type, ev) => own.XCheckTypedEvent(d, type, ev),
    XWindowEvent: (d, w, mask, ev) => own.XNextEvent(d, ev),
    XMaskEvent: (d, mask, ev) => own.XNextEvent(d, ev),
    XPutBackEvent: (d, ev) => { const e = tmp(); to32(ev, e); return prism.XPutBackEvent(d, e); },
    XSendEvent: () => 1,
    XLookupKeysym: (ev, index) => { const e = tmp(); to32(ev, e); return prism.XLookupKeysym(e, index); },
    XLookupString: (ev, buf, n, ks, status) => {
      const e = tmp(); to32(ev, e);
      const r = prism.XLookupString(e, buf, n, ks ? e + 0x100 : 0, status);
      if (ks) w64(ks, m.r32(e + 0x100));
      return r;
    },
    // Atoms are longs: the array made 4-byte for PRISM.
    XSetWMProtocols: (d, w, atoms, n) => {
      const a = tmp();
      for (let i = 0; i < n && i < 64; i++) m.w32(a + 4 * i, r64(atoms + 8 * i));
      return prism.XSetWMProtocols(d, w, a, Math.min(n, 64));
    },
    XInternAtoms: (d, names, n, only, out) => {
      for (let i = 0; i < n; i++) w64(out + 8 * i, prism.XInternAtom(d, r64(names + 8 * i), only));
      return 1;
    },
    // XTextProperty (x86-64): value at 0, encoding 8, format 16, nitems 24.
    XStringListToTextProperty: (list, count, prop) => {
      const strs = []; for (let i = 0; i < count; i++) strs.push(m.str(r64(list + 8 * i)));
      const b = new TextEncoder().encode(strs.join('\0')), v = galloc(b.length + 1);
      m.write(v, b);
      w64(prop, v); w64(prop + 8, 31); m.w32(prop + 16, 8); w64(prop + 24, b.length);   // XA_STRING
      return 1;
    },
    XSetWMName: (d, w, prop) => { if (prop && r64(prop)) prism.XStoreName(d, w, r64(prop)); },
    XSetWMProperties: (d, w, name) => { if (name && r64(name)) prism.XStoreName(d, w, r64(name)); },
    Xutf8SetWMProperties: (d, w, name) => { if (name) prism.XStoreName(d, w, name); },
    XmbSetWMProperties: (d, w, name) => { if (name) prism.XStoreName(d, w, name); },
    XAllocWMHints: () => galloc(56),
    XAllocSizeHints: () => galloc(80),
    XAllocClassHint: () => galloc(16),
    XSetWMHints: () => 1, XSetClassHint: () => 1, XSetWMNormalHints: () => {}, XSetNormalHints: () => 1, XSetWMSizeHints: () => {},
    XSetTransientForHint: () => 1, XSetIconName: () => 1, XSetInputFocus: () => 1, XkbSetDetectableAutoRepeat: (d, on, supported) => { if (supported) m.w32(supported, 1); return 1; },
    XMoveResizeWindow: (d, w, x, y, cw, ch) => prism.XResizeWindow(d, w, cw, ch),
    XMapRaised: (d, w) => prism.XMapWindow(d, w),
    XUnmapWindow: () => 1,
    // XGetWindowProperty: no property is ever set on this server's side; "None" and nothing, as for a missing one.
    XGetWindowProperty: (d, w, prop, off, len, del, type, actType, actFormat, nitems, after, data) => {
      if (actType) w64(actType, 0); if (actFormat) m.w32(actFormat, 0); if (nitems) w64(nitems, 0); if (after) w64(after, 0); if (data) w64(data, 0);
      return 0;
    },
    // XColor (x86-64): pixel (a long) at 0, red/green/blue at 8, 10, 12, flags at 14; PRISM's is 12 bytes.
    ...Object.fromEntries([['XAllocColor', [2]], ['XParseColor', [3]], ['XLookupColor', [3, 4]], ['XAllocNamedColor', [3, 4]], ['XQueryColor', [2]]].map(([name, at]) =>
      [name, (...a) => {
        const base = tmp() + 0x200, ptrs = at.map((i) => a[i]);
        at.forEach((i, k) => { const c = a[i], s = base + 16 * k; if (!c) return; m.w32(s, m.r32(c)); m.w16(s + 4, m.r16(c + 8)); m.w16(s + 6, m.r16(c + 10)); m.w16(s + 8, m.r16(c + 12)); m.w8(s + 10, m.r8(c + 14)); a[i] = s; });
        const r = prism[name](...a);
        at.forEach((i, k) => { const c = ptrs[k], s = base + 16 * k; if (!c) return; w64(c, m.r32(s)); m.w16(c + 8, m.r16(s + 4)); m.w16(c + 10, m.r16(s + 6)); m.w16(c + 12, m.r16(s + 8)); m.w8(c + 14, m.r8(s + 10)); });
        return r;
      }])),
    XQueryColors: (d, cmap, colors, n) => { for (let i = 0; i < n; i++) own.XQueryColor(d, cmap, colors + 16 * i); return 1; },
    XStoreColors: () => 1, XStoreColor: () => 1,                      // TrueColor: nothing to store
    // XGCValues laid out again, field by field.
    XCreateGC: (d, dr, mask, values) => prism.XCreateGC(d, dr, mask, gcValues(values)),
    XChangeGC: (d, gc, mask, values) => prism.XChangeGC(d, gc, mask, gcValues(values)),
  };
  const gcValues = (v) => {
    if (!v) return 0;
    const g = tmp() + 0x300;
    GC32.forEach((a, i) => { if (i === GC_BYTE) m.w8(g + a, m.r8(v + GC64[i])); else m.w32(g + a, m.r32(v + GC64[i])); });
    return g;
  };
  Object.assign(M.rt, own);

  const names = [...new Set([...Object.keys(prism).filter((n) => !NOT_AS_IS.has(n)), ...Object.keys(own)])].filter((n) => /^_?X/.test(n) && !/^(XShm|Xext)/.test(n));
  const call = (name) => [SIG64, (x, ...a) => { const r = M.rt[name](...a); return typeof r === 'number' ? r >>> 0 : undefined; }];
  return {
    libs: [{ soname: 'libX11.so.6', links: ['libX11.so'], fns: Object.fromEntries(names.map((n) => [n, call(n)])) }],
    state, display: cur, visualInfo,
  };
}
