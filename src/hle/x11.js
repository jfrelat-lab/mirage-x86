// x11.js — a program's libX11.so.6 and libXext.so.6 answered in JavaScript, with no X server in the
// guest (ROADMAP "A window manager in JavaScript", depth 3): Xlib shimmed at the library, not the
// protocol. The work is PRISM's src/env/x11.js and x11-draw.js (the vendor/prism submodule; PRISM owns
// them); this file is the adapter between them and an i386 program of 1997 linked against XFree86 3.3's
// Xlib. PRISM lays out what such a program reads without calling (Display, Screen, Visuals, XImage with
// its function table, at XFree86 3.3's i386 offsets), offers MIT-SHM (`shm`), numbers keys as XFree86
// does, and lets XNextEvent block (`wait`); the adapter gives it the program's memory (`alloc`), code
// for an XImage's routines (`imageFuncs`) and for glXGetProcAddressARB (`procAddress`), and does what
// PRISM does not yet:
//
//  - events as a server sends them: the state before the event, root, time, the pointer's place; only
//    the selected ones; the searches (XWindowEvent, XMaskEvent, XCheck*Event) over the whole queue;
//  - XFree86 3.3's keymap and modifier map (x11-keys.js), and its keycode for Print;
//  - XF86_SVGA's bias for a zero-width line's ties (ZERO_LINE_BIAS, PRISM's default being another);
//  - the pixels of what is drawn with requests, in a heap of the host's (PRISM's `surface` hook), the
//    window's given an address there for PRISM to present (until PRISM's frame callback, request 12);
//  - child windows (none, but a number), the window manager's calls.
//
// The fonts are the image's: XFree86 3.3's misc and 75dpi directories, when it has them (`fonts`).
//
// What PRISM would need for the rest: docs/notes/2026-12-06-x11-hle-input.md (requests 9-18).
import { HLE_BASE } from './elfso.js';
import { guestMemory } from './memory.js';
import { KEYMAP, MODMAP, MIN_KEYCODE, MAX_KEYCODE, keycodeOf, keyboardState, keysymName, keysymOf, lookupChars, translate } from './x11-keys.js';

const SIG = 'u'.repeat(12);                 // Xlib's calls take 32-bit integers and pointers, at most 12 (XGetWindowProperty)
const XEVENT_SIZE = 96;
// libXext's names; everything else is libX11's.
const XEXT = /^(XShm|Xext|XMissingExtension)/;
// XKeyEvent, XButtonEvent and XMotionEvent (keycode, button and is_hint share 52).
const EV = { window: 16, root: 20, subwindow: 24, time: 28, x: 32, y: 36, x_root: 40, y_root: 44, state: 48, keycode: 52, button: 52, same_screen: 56 };
// What PRISM's wait() answers, for XNextEvent to return: the call is made again (lx.BLOCK) once input comes.
const WAIT = -0x424c4b;
// The event mask that selects each event type (X.h); a type not here is sent whatever the mask.
const EVENT_MASK = { 2: 1, 3: 2, 4: 4, 5: 8, 7: 0x10, 8: 0x20, 9: 0x200000, 10: 0x200000, 11: 0x4000, 12: 0x8000, 15: 0x10000,
  17: 0x20000, 18: 0x20000, 19: 0x20000, 21: 0x20000, 22: 0x20000, 28: 0x400000 };
// XSetWindowAttributes.event_mask, and its bit in a value mask (CWEventMask).
const ATTR_EVENT_MASK = 40, CW_EVENT_MASK = 1 << 11;

/**
 * The server's own memory, for the pixels of windows and pixmaps: one growable buffer, addresses
 * offsets into it (never 0), blocks of a size freed and taken again -- pixmaps come and go by the frame.
 * `surface(bytes)` is PRISM's hook: a view of a new block, handed back when PRISM lets go of it.
 */
function surfaceHeap() {
  const buffer = new ArrayBuffer(1 << 20, { maxByteLength: 1 << 30 });
  const free = new Map(), size = new Map();
  // A surface PRISM no longer holds (a freed pixmap, a window made again at another size): its block is free.
  const dropped = new FinalizationRegistry((p) => heap.free(p));
  let top = 16;
  const heap = {
    buffer,
    alloc(n) {
      n = (Math.max(4, n) + 15) & ~15;
      const list = free.get(n);
      if (list && list.length) { const p = list.pop(); new Uint8Array(buffer, p, n).fill(0); return p; }
      if (top + n > buffer.byteLength) buffer.resize(Math.min(buffer.maxByteLength, Math.max(buffer.byteLength * 2, top + n)));
      const p = top; top += n; size.set(p, n);
      return p;
    },
    free(p) { const n = size.get(p); if (!free.has(n)) free.set(n, []); free.get(n).push(p); },
    surface(bytes) { const p = heap.alloc(bytes), v = new Uint32Array(buffer, p, bytes >>> 2); dropped.register(v, p); return v; },
  };
  return heap;
}

/*
 * How XF86_SVGA breaks a tie in a zero-width line (miline.h's bias: no step in the octants named), as
 * ico measured it against the real server: OCTANT2|OCTANT3|OCTANT4|OCTANT5, every frame of 100 the
 * same. PRISM's default (OCTANT2|3|4|6) leaves up to 34 pixels a frame apart, X.org's 0 up to 84.
 * Octant bits as miline.h: XDECREASING 4, YDECREASING 2, YMAJOR 1.
 */
const OCTANT = (bits) => 1 << bits;
const ZERO_LINE_BIAS = OCTANT(2 | 1) | OCTANT(4 | 2 | 1) | OCTANT(4 | 2) | OCTANT(4);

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
 * an E0 (xKeys below); `mouse`: PRISM's mouse channel, or null; `onFrame(f)`: a frame was put, f = { data,
 * width, height, bpl, palette } (data a guest address of 8-bit pixels, palette PRISM's 768 bytes) or
 * { rgba, width, height, bpl } (the window's pixels, drawn with requests); `screen`: the root window's
 * size. Returns { libs, state, frames, grabbed, entry } -- libs for installHLE (src/hle/index.js).
 */
export async function xlib(lx, mem, M, { keyboard = null, mouse = null, onFrame = null, screen = [800, 600] } = {}) {
  const { installX11, XLIB_I386 } = await import('../../vendor/prism/src/env/x11.js');
  const { SLOT } = await import('../../vendor/prism/src/env/webhost.js');
  const m = guestMemory(lx, mem);
  const before = new Set(Object.keys(M.rt));
  let frames = 0;

  /*
   * The windows' and pixmaps' pixels (x11-draw.js's surfaces) are the server's, not the program's: they
   * live here in the host, in a heap of their own, through PRISM's surface hook -- MIRAGE's guest memory
   * is paged, with no buffer to view. PRISM presents only a window with an address (item 12, the frame
   * callback, is not there yet): the window's is its block's offset in the heap (windowAddress below),
   * and PRISM sees the heap as M.u8.buffer, so the view it makes of that address is the same block.
   */
  const heap = surfaceHeap();
  const XM = { ...M, u8: new Proxy({}, { get: (_, k) => (k === 'buffer' ? heap.buffer : M.u8[k]), set: (_, k, v) => { M.u8[k] = v; return true; } }) };
  // PRISM presents a frame drawn with requests only to a control block; this one is read back at onFrame.
  const publish = { ctrl: new Int32Array(64), pal: new Uint8Array(768) };
  const kbd = keyboardState();
  const mouseAt = () => (mouse && mouse.position && !grabbed && !state.dgaMouse ? mouse.position() : null);
  let grabbed = false;
  // The keys PRISM has taken and not yet written: XFree86 3.3's keycode for each, and the modifiers held
  // before it, which fresh() below writes into the event (PRISM writes no state for a key).
  const keysTaken = [];
  const state = installX11(XM, {
    publish, screen, shm: true,
    draw: { surface: (bytes) => heap.surface(bytes), fonts: fontDirs(lx), lineBias: ZERO_LINE_BIAS },
    alloc: (n) => galloc(n),
    imageFuncs: (name) => stub(name),
    wait: () => WAIT,
    keyboard: keyboard && { pending: () => keyboard.pending(), next: () => {
      const e = keyboard.next();
      if (!e) return null;
      const code = keycodeOf(e.scan, e.ext) || (e.scan + MIN_KEYCODE);
      keysTaken.push({ code, mods: kbd.key(code, e.down) });
      return { down: e.down, scan: e.scan, extended: e.ext, ascii: 0 };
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
  M.x11 = state;                                              // glx.js finds the Display's visuals there (XM is M's copy)
  // The window's surface, once PRISM has made it, at its offset in the heap: what present() publishes.
  const windowAddress = () => { const d = state.window(); if (d && !d.addr && d.px && d.px.buffer === heap.buffer) d.addr = d.px.byteOffset; };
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
      // PRISM writes the keys in the order it took them.
      const k = keysTaken.shift();
      if (k) m.w32(ev + EV.keycode, k.code);
      st = (k ? k.mods : kbd.mods()) | heldButtons();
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
    // The Display PRISM builds, in the program's memory (alloc); its keycodes are XFree86 3.3's 8..134.
    XOpenDisplay: (name) => {
      const d = prism.XOpenDisplay(name || gstr(lx.getenv('DISPLAY') || ':0'));
      if (d) m.w32(d + XLIB_I386.display.max_keycode, MAX_KEYCODE);
      return d;
    },
    /*
     * Waiting for an event BLOCKS, as on a real display: PRISM's XNextEvent asks wait(), whose token
     * becomes lx.BLOCK -- the call waits in the kernel's way until the page's keys or mouse wake the
     * machine (an idle Expose instead made a client waiting for input loop as fast as it could).
     */
    XNextEvent: (d, ev) => {
      for (;;) {
        if (prism.XNextEvent(d, ev) === WAIT) return BLOCK;
        fresh(ev);
        if (wanted(ev)) return 0;
      }
    },
    XPeekEvent: (d, ev) => {
      const r = M.rt.XNextEvent(d, ev);
      if (!r) prism.XPutBackEvent(d, ev);
      return r;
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
  };
  Object.assign(M.rt, own);

  const names = [...new Set([...Object.keys(prism), ...Object.keys(own)])].filter((n) => /^_?X/.test(n));
  const call = (name) => [SIG, (x, ...a) => {
    ctx = x;
    const r = M.rt[name](...a);
    windowAddress();
    return r === BLOCK ? r : typeof r === 'number' ? r >>> 0 : undefined;
  }];
  const lib = (soname, links, pick) => ({ soname, links, dir: '/usr/X11R6/lib', fns: Object.fromEntries(names.filter(pick).map((n) => [n, call(n)])) });
  return {
    libs: [lib('libX11.so.6', ['libX11.so'], (n) => !XEXT.test(n) || n === 'XMissingExtension'), lib('libXext.so.6', ['libXext.so'], (n) => XEXT.test(n))],
    state, frames: () => frames,
    /** Whether the program holds the pointer (XGrabPointer, or DGA's mouse): its moves are then relative. */
    grabbed: () => grabbed || state.dgaMouse,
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
 * Display PRISM's XOpenDisplay made (`X`: xlib above). glXGetProcAddressARB answers the program's own
 * entry to a GL function (a stub of xlib's). `onSwap(gl)`: glXSwapBuffers, the frame boundary (PRISM's gl.js).
 */
export async function glxLibrary(lx, mem, M, X, glLib, { onSwap = null } = {}) {
  const { installGlx } = await import('../../vendor/prism/src/env/glx.js');
  let caller = null;
  installGlx(M, { onSwap: (_, gl) => onSwap && onSwap(gl), procAddress: (name) => (caller && glLib.fns[name] ? X.entry(caller, name) : 0) });
  const fns = { ...glLib.fns };
  for (const n of Object.keys(M.rt)) {
    if (!/^glX/.test(n) || n === 'glXGetCurrentContext' || n === 'glXGetCurrentDrawable') continue;
    fns[n] = [SIG, (x, ...a) => { caller = x; const r = M.rt[n](...a); return typeof r === 'number' ? r >>> 0 : undefined; }];
  }
  return { soname: 'libGL.so.1', links: ['libGL.so', 'libMesaGL.so', 'libMesaGL.so.2'], fns };
}
