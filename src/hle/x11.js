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
import { KEYMAP, MODMAP, MIN_KEYCODE, MAX_KEYCODE, keycodeOf, keyboardState, keysymName, keysymOf, lookupChars, translate } from './x11-keys.js';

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
// XKeyEvent, XButtonEvent and XMotionEvent (keycode, button and is_hint share 52).
const EV = { window: 16, root: 20, subwindow: 24, time: 28, x: 32, y: 36, x_root: 40, y_root: 44, state: 48, keycode: 52, button: 52, same_screen: 56 };
// A key event fresh from PRISM's queue: its keycode carries this bit, and the modifiers before it from bit 17.
const FRESH_KEY = 1 << 16;
// The event mask that selects each event type (X.h); a type not here is sent whatever the mask.
const EVENT_MASK = { 2: 1, 3: 2, 4: 4, 5: 8, 7: 0x10, 8: 0x20, 9: 0x200000, 10: 0x200000, 11: 0x4000, 12: 0x8000, 15: 0x10000,
  17: 0x20000, 18: 0x20000, 19: 0x20000, 21: 0x20000, 22: 0x20000, 28: 0x400000 };
// XSetWindowAttributes.event_mask, and its bit in a value mask (CWEventMask).
const ATTR_EVENT_MASK = 40, CW_EVENT_MASK = 1 << 11;

/**
 * The server's own memory, for the pixels of windows and pixmaps: one growable buffer, addresses
 * offsets into it (never 0), blocks of a size freed and taken again -- pixmaps come and go by the frame.
 */
function surfaceHeap() {
  const buffer = new ArrayBuffer(1 << 20, { maxByteLength: 1 << 30 });
  const free = new Map(), size = new Map();
  let top = 16;
  return {
    buffer,
    alloc(n) {
      n = (Math.max(4, n) + 15) & ~15;
      const list = free.get(n);
      if (list && list.length) { const p = list.pop(); new Uint8Array(buffer, p, n).fill(0); return p; }
      if (top + n > buffer.byteLength) buffer.resize(Math.min(buffer.maxByteLength, Math.max(buffer.byteLength * 2, top + n)));
      const p = top; top += n; size.set(p, n);
      return p;
    },
    owns: (p) => size.has(p),
    free(p) { const n = size.get(p); if (!free.has(n)) free.set(n, []); free.get(n).push(p); },
  };
}

/**
 * libX11.so.6 and libXext.so.6 for `lx`, on PRISM's x11.js over `M` (prism-gl.js prismM).
 * `keyboard`: { pending(), next() -> { down, scan, ascii } }, the page's keys as PC scan codes (PRISM's
 * keycodes); `mouse`: PRISM's mouse channel, or null; `onFrame(f)`: a frame was put, f = { data, width,
 * height, bpl, palette } (data a guest address of 8-bit pixels, palette PRISM's 768 bytes); `screen`:
 * the root window's size. Returns { libs, state, frames, display } -- libs for installHLE (src/hle/index.js).
 */
export async function xlib(lx, mem, M, { keyboard = null, mouse = null, onFrame = null, screen = [800, 600] } = {}) {
  const { installX11 } = await import('../../vendor/prism/src/env/x11.js');
  const { installX11Draw } = await import('../../vendor/prism/src/env/x11-draw.js');
  const { SLOT } = await import('../../vendor/prism/src/env/webhost.js');
  const m = guestMemory(lx, mem);
  const before = new Set(Object.keys(M.rt));
  let frames = 0;

  /*
   * The windows' and pixmaps' pixels (x11-draw.js's surfaces) are the server's, not the program's: they
   * live here in the host, in a heap of their own that PRISM sees as M.u8.buffer -- x11-draw.js views a
   * surface as a Uint32Array over M.u8.buffer at its address, and MIRAGE's guest memory is paged, with
   * no such buffer. A malloc made inside a drawing request is a surface's (x11-draw.js allocates nothing
   * else); every other one is the program's, in its memory, as before.
   */
  const heap = surfaceHeap();
  const DRAWING = new Set([...Object.keys(installX11Draw({}, {}).api), 'XPutImage', 'XShmPutImage', 'XMapWindow', 'XMapRaised', 'XResizeWindow']);
  let drawing = false;
  const gmalloc = M.rt.malloc, gfree = M.rt.free;
  const XM = { ...M, u8: new Proxy({}, { get: (_, k) => (k === 'buffer' ? heap.buffer : M.u8[k]), set: (_, k, v) => { M.u8[k] = v; return true; } }) };
  // PRISM presents a frame drawn with requests only to a control block; this one is read back at onFrame.
  const publish = { ctrl: new Int32Array(64), pal: new Uint8Array(768) };
  const kbd = keyboardState();
  const mouseAt = () => (mouse && mouse.position && !grabbed && !state.dgaMouse ? mouse.position() : null);
  let grabbed = false;
  const state = installX11(XM, {
    publish,
    // Keys as XFree86's keycodes (x11-keys.js), the modifiers before each carried in the keycode's high
    // bits until the event is written (fresh() below): PRISM writes the keycode it is given.
    keyboard: keyboard && { pending: () => keyboard.pending(), next: () => {
      const e = keyboard.next();
      if (!e) return null;
      const code = keycodeOf(e.scan, e.ext) || (e.scan + MIN_KEYCODE);
      return { down: e.down, scan: code | FRESH_KEY | (kbd.key(code, e.down) << 17), ascii: 0 };
    } },
    // The page's pointer where it is, until the program grabs it: then how far it moved (pointer lock),
    // what a client that warps the pointer back to its window's centre needs.
    mouse: mouse && { state: () => mouse.state(), take: () => mouse.take(), position: mouseAt },
    keys: { note() {}, char: () => 0, sym: () => 0 },
    onFrame: () => {
      frames++;
      if (!onFrame) return;
      // A program that puts images (DOOM, Quake II): the image, its palette indices. One that draws with
      // requests (its map, a clear, lines): the window's pixels.
      if (state.imageData) onFrame({ data: state.imageData, width: state.width, height: state.height, bpl: (state.shownWhole && state.shownWhole.bpl) || state.width, palette: state.palette });
      else if (publish.ctrl[SLOT.PIXFMT] === 32) {
        const d = state.window();
        if (d && d.addr) onFrame({ rgba: new Uint8Array(heap.buffer, d.addr, d.w * d.h * 4), width: d.w, height: d.h, bpl: d.w * 4 });
      }
    },
  });
  M.rt.malloc = (n) => (drawing ? heap.alloc(n) : gmalloc(n));
  M.rt.free = (p) => (drawing && heap.owns(p) ? heap.free(p) : gfree(p));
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
      display_name: gstr(name || ':0'), default_screen: 0, nscreens: 1, screens: s, motion_buffer: 256, min_keycode: MIN_KEYCODE, max_keycode: MAX_KEYCODE })) m.w32(d + D[k], val);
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
  const evScratch = new WeakMap();
  const scratchEvent = () => { let p = evScratch.get(lx.pages); if (!p) evScratch.set(lx.pages, p = galloc(XEVENT_SIZE)); return p; };

  /*
   * EVENTS AS A SERVER SENDS THEM. PRISM writes an input event with its type, keycode or button and its
   * window; a server says more, and clients read it: the modifiers and buttons held BEFORE the event
   * (xev, XLookupString's Shift), the pointer where a key went down, the root, same_screen, a time. An
   * event is completed once, when it comes out of PRISM's queue -- its root still 0 -- not again when the
   * program put it back.
   */
  const t0 = lx.mono();
  const BUTTON_MASK = [0, 0x100, 0x200, 0x400];
  const heldButtons = () => { const b = state.buttons; return ((b & 1) ? 0x100 : 0) | ((b & 4) ? 0x200 : 0) | ((b & 2) ? 0x400 : 0); };
  const fresh = (ev) => {
    const type = m.r32(ev) & 0x7f;
    if (type < 2 || type > 6 || m.r32(ev + EV.root)) return;
    let st = m.r32(ev + EV.state);
    if (type <= 3) {
      const k = m.r32(ev + EV.keycode);
      m.w32(ev + EV.keycode, k & 0xff);
      st = ((k & FRESH_KEY) ? k >>> 17 : kbd.mods()) | heldButtons();
    } else {
      // PRISM's state is the buttons AFTER a press or release; a server's, before it.
      if (type !== 6) st ^= BUTTON_MASK[m.r32(ev + EV.button)] || 0;
      st |= kbd.mods();
    }
    m.w32(ev + EV.state, st);
    m.w32(ev + EV.root, m.r32(ev + EV.window));
    m.w32(ev + EV.time, Math.floor((lx.mono() - t0) * 1000));
    m.w32(ev + EV.same_screen, 1);
    if (type === 6 && state.dgaMouse) return;               // XF86DGA: x, y and their root twins are a delta
    if (type <= 3) { m.w32(ev + EV.x, state.pointer.x); m.w32(ev + EV.y, state.pointer.y); }
    m.w32(ev + EV.x_root, m.r32(ev + EV.x)); m.w32(ev + EV.y_root, m.r32(ev + EV.y));
  };
  /*
   * Which events the program asked for (XSelectInput, CWEventMask): a server sends no other. Until it
   * has asked anything, everything is sent, as PRISM always has.
   */
  const masks = new Map();
  let selected = -1;
  const select = (w, mask) => { masks.set(w >>> 0, mask >>> 0); selected = 0; for (const v of masks.values()) selected |= v; };
  const maskOf = (ev) => {
    const type = m.r32(ev) & 0x7f;
    if (type === 6) return 0x40 | ((m.r32(ev + EV.state) & 0x1f00) ? 0x2000 | ((m.r32(ev + EV.state) & 0x1f00) >>> 0) : 0);
    return EVENT_MASK[type] ?? -1;
  };
  const wanted = (ev) => selected === -1 || (maskOf(ev) & selected) !== 0;
  /** The next event the program wants, or null: those it does not want are taken and dropped. */
  const take = (d, ev) => {
    while (prism.XPending(d)) {
      prism.XNextEvent(d, ev); fresh(ev);
      if (wanted(ev)) return ev;
    }
    return null;
  };
  /** The first wanted event `match` accepts, out of the queue (the others stay, in order), or 0. */
  const search = (d, ev, match) => {
    const kept = [];
    let found = 0;
    const tmp = scratchEvent();
    while (take(d, tmp)) {
      if (!found && match(tmp)) { m.write(ev, m.bytes(tmp, XEVENT_SIZE)); found = 1; } else kept.push(m.bytes(tmp, XEVENT_SIZE));
    }
    for (let i = kept.length - 1; i >= 0; i--) { m.write(tmp, kept[i]); prism.XPutBackEvent(d, tmp); }
    return found;
  };
  const inMask = (mask) => (ev) => (maskOf(ev) & mask) !== 0;
  const ofType = (type) => (ev) => (m.r32(ev) & 0x7f) === (type | 0);
  const BLOCK = lx.BLOCK;

  // Windows: PRISM has one, the first made (until it is destroyed); one made while it is there is taken
  // as a child of it (xev's inner window), which PRISM has no pixels or events for.
  let top = 0, nextChild = 0x72100001;
  const children = new Set();
  const makeWindow = (make) => {
    if (top) { const w = nextChild++; children.add(w); return w; }
    // The pointer is where the page's is when the window appears: that is no motion.
    const at = mouseAt();
    if (at) { state.pointer.x = at.x; state.pointer.y = at.y; }
    return (top = make());
  };
  const keymapCache = new WeakMap();
  const keysymString = (ks) => {
    const name = keysymName(ks);
    if (!name) return 0;
    let c = keymapCache.get(lx.pages);
    if (!c) keymapCache.set(lx.pages, c = new Map());
    if (!c.has(name)) c.set(name, gstr(name));
    return c.get(name);
  };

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
    /*
     * Waiting for an event BLOCKS, as on a real display: the call waits in the kernel's way (lx.BLOCK)
     * until the page's keys or mouse wake the machine. PRISM stands in an idle Expose instead, which a
     * client waiting for input (xev, any dialog) turned into a loop drawing as fast as it could.
     */
    XNextEvent: (d, ev) => (take(d, ev) ? 0 : BLOCK),
    XPeekEvent: (d, ev) => {
      if (!take(d, ev)) return BLOCK;
      prism.XPutBackEvent(d, ev);
      return 0;
    },
    XPending: (d) => {
      const ev = scratchEvent();
      if (!take(d, ev)) return 0;
      prism.XPutBackEvent(d, ev);
      return prism.XPending(d);
    },
    XEventsQueued: (d) => M.rt.XPending(d),
    XWindowEvent: (d, w, mask, ev) => (search(d, ev, inMask(mask)) ? 0 : BLOCK),
    XMaskEvent: (d, mask, ev) => (search(d, ev, inMask(mask)) ? 0 : BLOCK),
    XCheckWindowEvent: (d, w, mask, ev) => search(d, ev, inMask(mask)),
    XCheckMaskEvent: (d, mask, ev) => search(d, ev, inMask(mask)),
    XCheckTypedEvent: (d, type, ev) => search(d, ev, ofType(type)),
    XCheckTypedWindowEvent: (d, w, type, ev) => search(d, ev, ofType(type)),
    XSelectInput: (d, w, mask) => { select(w, mask); return 1; },
    XCreateWindow: (d, parent, x, y, w, h, bw, depth, cls, vis, vmask, attrs) => {
      const win = makeWindow(() => prism.XCreateWindow(d, parent, x, y, w, h, bw, depth, cls, vis, vmask, attrs));
      if (attrs && (vmask & CW_EVENT_MASK)) select(win, m.r32(attrs + ATTR_EVENT_MASK));
      return win;
    },
    XCreateSimpleWindow: (d, parent, x, y, w, h, bw, border, bg) => makeWindow(() => prism.XCreateSimpleWindow(d, parent, x, y, w, h, bw, border, bg)),
    XChangeWindowAttributes: (d, w, vmask, attrs) => { if (attrs && (vmask & CW_EVENT_MASK)) select(w, m.r32(attrs + ATTR_EVENT_MASK)); return 1; },
    XDestroyWindow: (d, w) => { if (children.delete(w >>> 0)) return 1; if ((w >>> 0) === top) top = 0; masks.delete(w >>> 0); return prism.XDestroyWindow(d, w); },
    XMapWindow: (d, w) => (children.has(w >>> 0) ? 1 : prism.XMapWindow(d, w)),
    XMapRaised: (d, w) => M.rt.XMapWindow(d, w),
    XMapSubwindows: () => 1,
    XUnmapWindow: () => 1,
    XLowerWindow: () => 1,
    // The pointer: grabbed, it is the page's moves (locked); free, where the page's pointer is.
    XGrabPointer: () => { grabbed = true; return 0; },
    XUngrabPointer: () => { grabbed = false; return 1; },
    XQueryPointer: (d, w, root, child, rx, ry, wx, wy, mask) => {
      const at = mouseAt();
      if (at) { state.pointer.x = at.x; state.pointer.y = at.y; }
      if (mouse) state.buttons = mouse.state();
      prism.XQueryPointer(d, w, root, child, rx, ry, wx, wy, 0);
      if (mask) m.w32(mask, heldButtons() | kbd.mods());
      return 1;
    },
    // The keyboard: XFree86's keycodes and keymap (x11-keys.js).
    XDisplayKeycodes: (d, min, max) => { if (min) m.w32(min, MIN_KEYCODE); if (max) m.w32(max, MAX_KEYCODE); return 1; },
    XKeycodeToKeysym: (d, code, index) => (KEYMAP.get(code & 0xff) || [])[index] || 0,
    XkbKeycodeToKeysym: (d, code, group, level) => (KEYMAP.get(code & 0xff) || [])[level] || 0,
    XKeysymToKeycode: (d, ks) => { for (const [k, syms] of KEYMAP) if (syms.includes(ks)) return k; return 0; },
    XLookupKeysym: (ev, index) => (KEYMAP.get(m.r32(ev + EV.keycode) & 0xff) || [])[index] || 0,
    XLookupString: (ev, buf, n, ksOut) => {
      const ks = translate(m.r32(ev + EV.keycode) & 0xff, m.r32(ev + EV.state));
      if (ksOut) m.w32(ksOut, ks);
      const chars = lookupChars(ks, m.r32(ev + EV.state)).slice(0, Math.max(0, n | 0));
      if (buf && chars.length) m.write(buf, Uint8Array.from(chars));
      if (buf && (n | 0) > chars.length) m.w8(buf + chars.length, 0);
      return chars.length;
    },
    XGetKeyboardMapping: (d, first, count, perOut) => {
      const p = galloc(8 * Math.max(1, count));
      for (let i = 0; i < count; i++) { const syms = KEYMAP.get(first + i) || []; m.w32(p + 8 * i, syms[0] || 0); m.w32(p + 8 * i + 4, syms[1] || 0); }
      if (perOut) m.w32(perOut, 2);
      return p;
    },
    // XModifierKeymap { int max_keypermod; KeyCode *modifiermap }: 2 keys for each of the 8.
    XGetModifierMapping: () => {
      const p = galloc(8), map = galloc(16);
      m.w32(p, 2); m.w32(p + 4, map);
      MODMAP.forEach(([a, b], i) => { m.w8(map + 2 * i, a); m.w8(map + 2 * i + 1, b); });
      return p;
    },
    XFreeModifiermap: () => 0,
    XGetPointerMapping: (d, map, n) => { for (let i = 0; i < Math.min(3, n); i++) m.w8(map + i, i + 1); return 3; },
    XRefreshKeyboardMapping: () => 0,
    XQueryKeymap: (d, keys) => { m.write(keys, kbd.down); return 1; },
    XKeysymToString: (ks) => keysymString(ks),
    XStringToKeysym: (s) => keysymOf(m.str(s)),
    XGetAtomName: (d, atom) => { for (const [name, id] of state.atoms) if (id === atom) return gstr(name); return 0; },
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
    // What a window manager would read (there is none) and what the server's cursor and colormap cells are.
    XSetStandardProperties: (d, w, name) => { if (name) prism.XStoreName(d, w, name); return 1; },
    XSetWMHints: () => 1,
    XGetIconSizes: () => 0,
    XIconifyWindow: () => 1,
    XCreateFontCursor: () => 0x76000001,
    XRecolorCursor: () => 1,
    XSetGraphicsExposures: () => 1,
    XSetPlaneMask: () => 1,
    XBell: () => 0,
    XChangeKeyboardControl: () => 1,
    XAllocColorCells: () => 0,
    _Xdebug: () => 0,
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
  const call = (name) => {
    const draws = DRAWING.has(name);
    return [SIG, (x, ...a) => {
      ctx = x; drawing = draws;
      let r;
      try { r = M.rt[name](...a); } finally { drawing = false; }
      return r === BLOCK ? r : typeof r === 'number' ? r >>> 0 : undefined;
    }];
  };
  const lib = (soname, links, pick) => ({ soname, links, dir: '/usr/X11R6/lib', fns: Object.fromEntries(names.filter(pick).map((n) => [n, call(n)])) });
  return {
    libs: [lib('libX11.so.6', ['libX11.so'], (n) => !XEXT.test(n) || n === 'XMissingExtension'), lib('libXext.so.6', ['libXext.so'], (n) => XEXT.test(n))],
    state, frames: () => frames,
    /** Whether the program holds the pointer (XGrabPointer, or DGA's mouse): its moves are then relative. */
    grabbed: () => grabbed || state.dgaMouse,
    /** The current process's display ({ d, s, v, tv }: Display, Screen, the PseudoColor and TrueColor Visuals), or null. */
    display: cur,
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
  // GetProcAddress by this library's own stubs (installHLE's x.entries; NULL where it has none), not PRISM's,
  // whose functions are bound in its compiler's table.
  for (const n of ['glXGetProcAddress', 'glXGetProcAddressARB']) fns[n] = ['p', (x, name) => x.entry(x.str(name))];
  for (const n of new Set([...Object.keys(prism), ...Object.keys(own)])) {
    // glXGetProcAddress stays gl.js's (a stub of this library, installHLE's x.entries): PRISM's binds through its
    // own compiler's function table, which MIRAGE's M has not.
    if (!/^glX/.test(n) || /^glX(GetCurrentContext|GetCurrentDrawable|GetProcAddress)/.test(n)) continue;
    fns[n] = [SIG, (x, ...a) => { const r = M.rt[n](...a); return typeof r === 'number' ? r >>> 0 : undefined; }];
  }
  return { soname: 'libGL.so.1', links: ['libGL.so', 'libMesaGL.so', 'libMesaGL.so.2'], fns };
}
