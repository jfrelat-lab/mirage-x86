// sdl12.js — libSDL-1.2.so.0 for MIRAGE-LINUX: PRISM's SDL 1.2 (vendor/prism/src/env/sdl12.js -- one SDL for
// both projects, ROADMAP O9) on the program's own memory, through the guest interface (guest.js). Its functions
// and their declarations (sdl12Builtins, read here as signatures of the caller's stack) are PRISM's: surfaces
// of every depth, blits, palettes, events, keys, files, WAV. What a machine with threads, a sound card and a
// clock of its own answers is made here:
//
//   the audio device, timers, SDL_CreateThread   threads of the program's, each a few instructions that trap
//                       here and call its function (sdl-common.js's loops); the sound goes to the card (lx.dspPlay)
//   mutexes, semaphores, conditions, SDL_Delay, SDL_WaitEvent   waits: the call is made again until it may go on
//   SDL_GL_SwapBuffers  sixty frames a second of the guest's clock, as a display's vertical blank paces them
//   the display         an X server's of those years: 24 bits of depth in 32, blue in the low byte
//
// An OpenGL window is drawn by libGL (the backend's setVideoMode and swap); a surface the program draws into
// itself is handed to `onFrame` at SDL_Flip and SDL_UpdateRect(s).
import { WAIT } from './guest.js';
import { trap, audioLoop, threadCall, timerLoop, sdlSync, T, letter } from './sdl-common.js';

// SDL 1.2's sample formats: U8, S8, U16LSB, S16LSB, U16MSB, S16MSB.
const FORMATS = new Set([0x0008, 0x8008, 0x0010, 0x8010, 0x1010, 0x9010]);
// The callback's samples in the card's U8 or S16LSB: the sign bit flipped (S8, U16), the bytes swapped (MSB).
function toCard(b, fmt) {
  if (fmt === 0x8008) { for (let i = 0; i < b.length; i++) b[i] ^= 0x80; return b; }
  if (fmt & 0x1000) for (let i = 0; i + 1 < b.length; i += 2) { const t = b[i]; b[i] = b[i + 1]; b[i + 1] = t; }
  if (fmt === 0x0010 || fmt === 0x1010) for (let i = 1; i < b.length; i += 2) b[i] ^= 0x80;
  return b;
}
const SONAME = 'libSDL-1.2.so.0', SDL_OPENGL = 0x2, SDL_SRCCOLORKEY = 0x1000, SDL_SRCALPHA = 0x10000, AUDIO_U8 = 0x0008, AUDIO_S16LSB = 0x8010;
// SDL_Surface and SDL_PixelFormat, as PRISM lays them out (SDL 1.2's i386 ones).
const S_FORMAT = 4, S_W = 8, S_H = 12, S_PITCH = 16, S_PIXELS = 20, S_CLIP = 32, F_BYTES = 5, F_LOSS = 6, F_SHIFT = 10, F_MASK = 16, F_KEY = 32;

/**
 * libSDL-1.2.so.0 for `lx`, on PRISM's sdl12.js over `M` (prism-gl.js prismM); its entry points use the context's
 * backend (setVideoMode, swap, nextEvent, quit). An OpenGL window needs M.gl (PRISM's gl.js). `onFrame(f)`: the
 * program showed its surface, f = { width, height, bpl, rgba } (BGRA bytes, made when first read).
 * Returns the library for installHLE, with PRISM's `state` and `relative()`: whether the program holds the pointer.
 */
export async function sdl12(lx, mem, M, { onFrame = null } = {}) {
  const [{ installSDL12, sdl12Builtins, sdl12KeySym }, { format }, { perSpace }] = await Promise.all([
    import('../../vendor/prism/src/env/sdl12.js'), import('../../vendor/prism/src/runtime/runtime.js'), import('../../vendor/prism/src/runtime/guest.js')]);
  const G = M.guest;
  let x = null;                                                  // the context of the call being answered
  const waitUntil = (t) => x.waitUntil(t), ticks = () => Math.floor((lx.mono() - host.t0) * 1000);   // ms since SDL_Init
  // What a process keeps: its audio device, its timers, its mutexes and the like, by their address in it.
  const kept = perSpace(G, () => ({ audio: null, timers: new Map(), objects: new Map(), rw: new Map() }));
  const host = { t0: 0, lastSwap: 0, inited: 0, unicode: 0, pendingMouse: { x: 0, y: 0, buttons: 0 }, event: null };

  // A file SDL_RWFromFile names, from the process's working directory.
  M.files ??= {
    find: (name) => lx.readFile(name.startsWith('/') ? name : `${lx.cwd.replace(/\/$/, '')}/${name}`) || null,
    store: { get: (bytes) => bytes },
  };

  // ---- the page's events, in the order they came: PRISM asks for the mouse's, then for a key ----------------
  const head = () => (host.event ??= x.backend.nextEvent ? x.backend.nextEvent() : null);
  const isMouse = (e) => !!e && e.type.startsWith('mouse');
  // The program holds the pointer: grabbed, its cursor hidden, as SDL 1.2 then reports motion alone.
  const relative = () => state.grab === 1 && state.cursor === 0;
  const mouse = {
    // Where the pointer is after the page's next event that changes it: one a poll, so no click is lost between two.
    poll() {
      const m = host.pendingMouse, { x: X, y: Y, buttons } = m, within = (v, n) => Math.max(0, Math.min(n - 1, v));
      let dx = 0, dy = 0;
      for (let e; X === m.x && Y === m.y && !dx && !dy && buttons === m.buttons && isMouse(e = head());) {
        host.event = null;
        // Held, the pointer's moves are given whole, its place kept in the window, and a click moves nothing; free, it is where the page has it.
        if (e.dx !== undefined) { dx = e.dx; dy = e.dy; m.x = within(m.x + dx, state.width || 640); m.y = within(m.y + dy, state.height || 480); } else if (!relative()) { m.x = e.x; m.y = e.y; }
        const bit = e.type === 'mousemove' ? 0 : 1 << (e.button - 1);
        m.buttons = e.type === 'mousedown' ? m.buttons | bit : m.buttons & ~bit;
      }
      return { ...m, dx, dy };
    },
    warp(X, Y) { host.pendingMouse.x = X; host.pendingMouse.y = Y; },
  };
  const keyboard = {
    next() {
      const e = head();
      if (!e || isMouse(e)) return null;
      host.event = null;
      const down = e.type === 'keydown', sym = sdl12KeySym(e.scancode, !!e.e0);
      return { scan: e.scancode, extended: !!e.e0, down, ascii: host.unicode && down && sym < 128 ? sym : 0 };   // only while SDL_EnableUNICODE(1)
    },
  };

  // ---- the display --------------------------------------------------------------------------------------------
  /** A 24 or 32-bit format as an X server's: FF0000h, FF00h, FFh, no alpha. */
  const serverFormat = (fmt) => {
    if (G.get8(fmt + F_BYTES) < 3) return;
    [0xff0000, 0xff00, 0xff, 0].forEach((m, i) => { G.set32(fmt + F_MASK + 4 * i, m); G.set8(fmt + F_LOSS + i, m ? 0 : 8); G.set8(fmt + F_SHIFT + i, [16, 8, 0, 0][i]); });
  };
  const show = (s) => {
    if (!onFrame || state.opengl || !s || s !== state.surface) return;
    const width = G.get32(s + S_W), height = G.get32(s + S_H), pitch = G.get16(s + S_PITCH), n = G.get8(G.get32(s + S_FORMAT) + F_BYTES);
    const raw = G.copyIn(G.get32(s + S_PIXELS), pitch * height), green = G.get32(G.get32(s + S_FORMAT) + F_MASK + 4), pal = state.palette.slice();
    let out = null;
    onFrame({ width, height, bpl: width * 4, get rgba() { return out ??= toBGRA(raw, width, height, pitch, n, green, pal); } });
  };

  const sdl = installSDL12(M, {
    onPresent: show, onPalette: () => { if (state.surface) show(state.surface); }, keyboard,
    clock: { now: ticks, delay() {}, peek: ticks },
    threads: (api, st) => own(api, st),
  });
  const state = sdl.state;
  state.mouse = mouse;

  // ---- what the machine answers --------------------------------------------------------------------------------
  function own(api, st) {
    const sync = sdlSync(lx, () => kept().objects, waitUntil);
    const object = (o) => sync.make(G.malloc(8), o), drop = (p) => { if (sync.drop(p)) G.free(p); };
    /** A thread of the program's running `bytes`, on a stack of its own. */
    const thread = (bytes, stack = 0x10000) => {
      const code = G.malloc(bytes.length); G.copyOut(code, Uint8Array.from(bytes));
      return lx.spawnThread({ eip: code, esp: G.malloc(stack) + stack - 16 });
    };
    const closeAudio = () => { const k = kept(); if (k.audio) { lx.killThread(k.audio.tid); G.free(k.audio.buf); k.audio = null; } };
    const addTimer = (interval, callback, param) => {
      const rec = G.malloc(8); G.set32(rec, interval);
      kept().timers.set(rec, { due: lx.mono() + interval / 1000, removed: false });
      thread(timerLoop(x.idOf('SDL_mirage_timer', SONAME), x.idOf('SDL_mirage_thread_exit', SONAME), rec, callback, param));
      return rec;
    };
    const removeTimer = (rec) => { const t = kept().timers.get(rec); if (!t || t.removed) return 0; t.removed = true; return 1; };

    // An SDL_RWops as the program sees it: SDL.h's SDL_RWseek, SDL_RWread and SDL_RWclose are macros that call through
    // its pointers (SDL_mixer reads a sound's first word and seeks back), here to the traps that follow it. PRISM's
    // handle (`of`), the whole file, stays behind it; the program's place in the file is kept here.
    const RW = ['SDL_mirage_rwseek', 'SDL_mirage_rwread', 'SDL_mirage_rwwrite', 'SDL_RWclose'], RW_SIZE = 36;
    const opened = (of, bytes) => {
      if (!of) return 0;
      const rw = G.malloc(RW_SIZE + 8 * RW.length);
      G.fill(rw, RW_SIZE, 0);
      RW.forEach((name, i) => { const at = rw + RW_SIZE + 8 * i; G.set32(rw + 4 * i, at); G.copyOut(at, Uint8Array.from(trap(x.idOf(name, SONAME)))); });
      kept().rw.set(rw, { of, bytes, at: 0 });
      return rw;
    };
    const dropRW = (rw) => { const f = kept().rw.get(rw); if (!f) return 0; kept().rw.delete(rw); G.free(rw); return f.of; };
    const ofRW = (rw, freesrc) => (freesrc ? dropRW(rw) : (kept().rw.get(rw) || { of: 0 }).of);
    const bytesOf = (f) => (typeof f.bytes === 'function' ? f.bytes = f.bytes() : f.bytes);
    const value = (rw, n, little) => {
      const f = kept().rw.get(rw); let v = 0;
      if (!f) return 0;
      const b = bytesOf(f);
      if (f.at + n > b.length) { f.at = b.length; return 0; }
      for (let i = 0; i < n; i++) v = v * 256 + b[f.at + (little ? n - 1 - i : i)];
      f.at += n;
      return v;
    };

    return {
      SDL_RWFromFile: (name, mode) => { const path = G.cstr(name); return opened(api.SDL_RWFromFile(name, mode), () => M.files.find(path) || new Uint8Array(0)); },
      SDL_RWFromMem: (mem, size) => opened(api.SDL_RWFromMem(mem, size), () => G.copyIn(mem, size)),
      SDL_RWFromFP: () => { st.setError('SDL_RWFromFP: a C library FILE is not read here'); return 0; },
      SDL_RWclose: (rw) => { const of = dropRW(rw); return of ? api.SDL_RWclose(of) : -1; },
      SDL_LoadWAV_RW: (rw, freesrc, ...a) => api.SDL_LoadWAV_RW(ofRW(rw, freesrc), freesrc, ...a),
      SDL_LoadBMP_RW: (rw, freesrc) => api.SDL_LoadBMP_RW(ofRW(rw, freesrc), freesrc),
      SDL_SaveBMP_RW: (s, rw, freedst) => api.SDL_SaveBMP_RW(s, ofRW(rw, freedst), freedst),
      SDL_mirage_rwseek: (rw, offset, whence) => {
        const f = kept().rw.get(rw); if (!f) return -1;
        const n = bytesOf(f).length;
        return f.at = Math.max(0, Math.min(n, offset + (whence === 1 ? f.at : whence === 2 ? n : 0)));
      },
      SDL_mirage_rwread: (rw, to, size, max) => {
        const f = kept().rw.get(rw); if (!f || !size) return 0;
        const b = bytesOf(f), n = Math.min(max, Math.floor((b.length - f.at) / size));
        G.copyOut(to, b.subarray(f.at, f.at + n * size)); f.at += n * size;
        return n;
      },
      SDL_mirage_rwwrite: () => { st.setError('SDL_RWwrite: no files are written here'); return -1; },
      SDL_ReadLE16: (rw) => value(rw, 2, true), SDL_ReadBE16: (rw) => value(rw, 2, false),
      SDL_ReadLE32: (rw) => value(rw, 4, true), SDL_ReadBE32: (rw) => value(rw, 4, false),
      SDL_RWFromConstMem: (mem, size) => opened(api.SDL_RWFromMem(mem, size), () => G.copyIn(mem, size)),
      // An SDL_RWops the program fills in itself (its own read and seek), freed by SDL_FreeRW.
      SDL_AllocRW: () => { const rw = G.malloc(RW_SIZE); G.fill(rw, RW_SIZE, 0); return rw; },
      SDL_FreeRW: (rw) => { if (rw) G.free(rw); },

      // SDL 1.2's conversions to the screen: its own format (the colour key and per-surface alpha kept), or
      // 32 bits with an alpha channel in the screen's order, where a colour key becomes transparent pixels.
      SDL_DisplayFormat: (s) => {
        if (!s || !state.surface) { st.setError('No video mode has been set'); return 0; }
        return api.SDL_ConvertSurface(s, G.get32(state.surface + S_FORMAT), 0);
      },
      SDL_DisplayFormatAlpha: (s) => {
        if (!s) return 0;
        const argb = api.SDL_CreateRGBSurface(0, 1, 1, 32, 0xff0000, 0xff00, 0xff, 0xff000000);
        const out = api.SDL_ConvertSurface(s, G.get32(argb + S_FORMAT), 0);
        if (!out) return 0;
        if (G.get32(s) & SDL_SRCCOLORKEY) {
          const key = G.get32(G.get32(out + S_FORMAT) + F_KEY) & 0xffffff, w = G.get32(out + S_W), h = G.get32(out + S_H), pitch = G.get16(out + S_PITCH), px = G.get32(out + S_PIXELS);
          for (let y = 0; y < h; y++) for (let i = 0, p = px + y * pitch; i < w; i++, p += 4) if ((G.get32(p) & 0xffffff) === key) G.set32(p, key);
          api.SDL_SetColorKey(out, 0, 0);
        }
        api.SDL_SetAlpha(out, SDL_SRCALPHA, 255);
        return out;
      },
      SDL_GetRGBA: (pixel, fmt, r, g, b, a) => {
        api.SDL_GetRGB(pixel, fmt, r, g, b);
        const mask = G.get8(fmt + F_BYTES) > 1 ? G.get32(fmt + F_MASK + 12) : 0;
        if (a) G.set8(a, mask ? (((pixel & mask) >>> G.get8(fmt + F_SHIFT + 3)) << G.get8(fmt + F_LOSS + 3)) & 0xff : 255);
      },
      // The rectangle blits draw into (SDL_UpperBlit reads it), the surface's whole when none is given.
      SDL_SetClipRect: (s, rect) => {
        if (!s) return 0;
        const W = G.get32(s + S_W), H = G.get32(s + S_H);
        let x0 = 0, y0 = 0, x1 = W, y1 = H;
        if (rect) { x0 = Math.max(0, G.gets16(rect)); y0 = Math.max(0, G.gets16(rect + 2)); x1 = Math.min(W, G.gets16(rect) + G.get16(rect + 4)); y1 = Math.min(H, G.gets16(rect + 2) + G.get16(rect + 6)); }
        const ok = x1 > x0 && y1 > y0;
        G.set16(s + S_CLIP, ok ? x0 : 0); G.set16(s + S_CLIP + 2, ok ? y0 : 0); G.set16(s + S_CLIP + 4, ok ? x1 - x0 : 0); G.set16(s + S_CLIP + 6, ok ? y1 - y0 : 0);
        return ok ? 1 : 0;
      },
      // A copy to a rectangle of another size, nearest pixel, no colour key, alpha or clipping: SDL's stretch, its steps in
      // 16.16 fixed point.
      SDL_SoftStretch: (src, srcrect, dst, dstrect) => {
        const area = (s, r) => { const W = G.get32(s + S_W), H = G.get32(s + S_H); if (!r) return { x: 0, y: 0, w: W, h: H }; const a = { x: G.gets16(r), y: G.gets16(r + 2), w: G.get16(r + 4), h: G.get16(r + 6) }; return a.x < 0 || a.y < 0 || a.x + a.w > W || a.y + a.h > H ? null : a; };
        const bpp = G.get8(G.get32(src + S_FORMAT) + F_BYTES);
        if (bpp !== G.get8(G.get32(dst + S_FORMAT) + F_BYTES)) { st.setError('Only works with same format surfaces'); return -1; }
        const a = area(src, srcrect), b = area(dst, dstrect);
        if (!a || !b) { st.setError(`Invalid ${a ? 'destination' : 'source'} blit rectangle`); return -1; }
        if (!a.w || !a.h || !b.w || !b.h) return 0;
        const at = (s, r, y) => G.get32(s + S_PIXELS) + (r.y + y) * G.get16(s + S_PITCH) + r.x * bpp, dx = Math.floor(a.w * 65536 / b.w), dy = Math.floor(a.h * 65536 / b.h);
        const out = new Uint8Array(b.w * bpp);
        for (let y = 0, last = -1; y < b.h; y++) {
          const from = Math.floor(y * dy / 65536);
          if (from !== last) {
            const row = G.copyIn(at(src, a, from), a.w * bpp);
            for (let i = 0, o = 0; i < b.w; i++) for (let k = 0, p = Math.floor(i * dx / 65536) * bpp; k < bpp; k++) out[o++] = row[p + k];
            last = from;
          }
          G.copyOut(at(dst, b, y), out);
        }
        return 0;
      },
      SDL_GetClipRect: (s, rect) => { if (s && rect) G.move(rect, s + S_CLIP, 8); },
      SDL_AudioDriverName: (buf, max) => { const t = [...'dsp'].slice(0, Math.max(0, max - 1)).map((c) => c.charCodeAt(0)); if (max > 0) G.copyOut(buf, Uint8Array.of(...t, 0)); return buf; },
      SDL_Error: () => { st.setError('SDL error'); },
      // Every event is delivered (SDL_ENABLE), and a filter is not called: the program sees them all.
      SDL_EventState: () => 1, SDL_SetEventFilter: () => {},
      SDL_GL_LoadLibrary: () => 0,
      SDL_GetGammaRamp: () => { st.setError('Gamma ramp manipulation not supported'); return -1; },
      SDL_SetGammaRamp: () => { st.setError('Gamma ramp manipulation not supported'); return -1; },
      SDL_HasMMX: () => 0,
      // No joystick is ever opened (SDL_NumJoysticks is 0).
      SDL_JoystickGetBall: () => -1, SDL_JoystickIndex: () => -1, SDL_JoystickOpened: () => 0,
      SDL_WM_GetCaption: (title, icon) => { if (title) G.set32(title, 0); if (icon) G.set32(icon, 0); },

      SDL_Init: (flags) => { host.t0 = lx.mono(); host.inited |= flags; return 0; },
      SDL_InitSubSystem: (flags) => { host.inited |= flags; return 0; },
      SDL_QuitSubSystem: (flags) => { host.inited &= ~flags; },
      SDL_WasInit: (flags) => (flags ? host.inited & flags : host.inited) >>> 0,
      SDL_Quit: () => { closeAudio(); for (const t of kept().timers.values()) t.removed = true; host.inited = 0; if (x.backend.quit) x.backend.quit(); },
      SDL_GetTicks: ticks,
      SDL_Delay: (t) => { if (!t) { lx.yieldAfter = true; return 0; } return x.sleep(t / 1000); },
      // printf's arguments, after the format on the caller's stack.
      SDL_SetError: (fmt) => {
        let p = (x.cpu.reg[4] >>> 0) + 8;
        const i32 = () => { p += 4; return G.gets32(p - 4); };
        st.setError(format(M, fmt, { i32, int: i32, ptr: i32, long: i32, intBits: 32, f64: () => { p += 8; return G.getf64(p - 8); }, i64: () => { p += 8; return BigInt.asIntN(64, G.get64(p - 8)); } }));
      },

      // A size of 0 is the desktop's, a depth of 0 its own.
      SDL_SetVideoMode: (w, h, bpp, flags) => {
        w = w || 640; h = h || 480;
        const s = api.SDL_SetVideoMode(w, h, bpp || 32, flags);
        if (!s) return 0;
        serverFormat(G.get32(s + S_FORMAT));
        x.backend.setVideoMode(w, h, !!(flags & SDL_OPENGL));
        return s;
      },
      SDL_GetVideoInfo: () => { const v = api.SDL_GetVideoInfo(); serverFormat(G.get32(v + 8)); return v; },
      SDL_VideoDriverName: (buf, max) => { const t = [...'x11'].slice(0, Math.max(0, max - 1)).map((c) => c.charCodeAt(0)); if (max > 0) G.copyOut(buf, Uint8Array.of(...t, 0)); return buf; },
      // What gl.js's framebuffer has: red, green, blue and alpha 0-3, their sum, two buffers, the depth's.
      SDL_GL_GetAttribute: (attr, value) => { G.set32(value, [8, 8, 8, 8, 32, 1, 24][attr] || 0); return 0; },
      SDL_GL_GetProcAddress: (name) => x.entry(G.cstr(name)),
      SDL_GL_SwapBuffers: () => {
        const now = lx.mono();
        if (now < host.lastSwap + 1 / 60) return waitUntil(host.lastSwap + 1 / 60);
        host.lastSwap = now;
        x.backend.swap();
      },

      SDL_PumpEvents: () => { do api.SDL_PumpEvents(); while (isMouse(head())); },
      SDL_WaitEvent: (ev) => (api.SDL_PollEvent(ev) ? 1 : waitUntil(lx.mono() + 0.01)),
      SDL_EnableUNICODE: (on) => { const was = host.unicode; if (on >= 0) host.unicode = on ? 1 : 0; return was; },

      // The device: unsigned 8 or signed 16 bits, its zero fields SDL's defaults, its callback called by audioLoop.
      // SDL's other formats (signed 8 bits, unsigned or big-endian 16 -- Frozen Bubble's Perl asks for S16MSB) as SDL
      // has them: with `obtained`, the card's own format is answered there; without, the callback's is converted.
      SDL_OpenAudio: (desired, obtained) => {
        if (kept().audio) { st.setError('Audio device is already opened'); return -1; }
        const freq = G.get32(desired) || 22050, asked = G.get16(desired + 4) || AUDIO_S16LSB, channels = G.get8(desired + 6) || 2;
        if (!FORMATS.has(asked) || channels > 2) { st.setError('Unsupported audio format'); return -1; }
        const fmt = obtained || asked === AUDIO_U8 || asked === AUDIO_S16LSB ? (asked & 0xff) === 8 ? AUDIO_U8 : AUDIO_S16LSB : asked;
        let samples = G.get16(desired + 8); if (!samples) { samples = 1; while (samples < (freq / 1000) * 46) samples *= 2; }
        const callback = G.get32(desired + 16), userdata = G.get32(desired + 20);
        if (!callback) { st.setError('SDL_OpenAudio() passed a NULL callback'); return -1; }
        const size = samples * channels * ((fmt & 0xff) === 8 ? 1 : 2), silence = fmt === AUDIO_U8 ? 0x80 : 0, buf = G.malloc(size);
        G.fill(buf, size, silence);
        G.set32(desired, freq); G.set16(desired + 4, fmt); G.set8(desired + 6, channels); G.set8(desired + 7, silence); G.set16(desired + 8, samples); G.set32(desired + 12, size);
        if (obtained) G.move(obtained, desired, 24);
        lx.dspFormat(freq, (fmt & 0xff) === 8 ? 8 : 0x10, channels);
        const a = kept().audio = { buf, size, silence, fmt, paused: true, tid: 0, busy: false, locks: 0, wanted: false };
        a.tid = thread(audioLoop(x.idOf('SDL_mirage_audio', SONAME), size, buf, userdata, callback));
        return 0;
      },
      SDL_PauseAudio: (on) => { const a = kept().audio; if (a) a.paused = !!on; },
      SDL_GetAudioStatus: () => { const a = kept().audio; return !a ? 0 : a.paused ? 2 : 1; },   // SDL_AUDIO_STOPPED, PLAYING, PAUSED
      SDL_CloseAudio: closeAudio,
      // The callback runs between two traps of its thread, but threads change at every system call, and one made
      // inside it (SDL_mixer's callback reads the music's file) lets the program run: SDL_LockAudio waits for the
      // callback to end, and no callback starts while it is held or asked for -- else the program's Mix_LoadMUS, half done under
      // the lock, is decoded by the callback (Frozen Bubble: a division by zero in libvorbis).
      SDL_LockAudio: () => {
        const a = kept().audio;
        if (!a) return;
        if (a.busy && lx.pid !== a.tid) { a.wanted = true; return waitUntil(lx.mono() + 0.001); }
        a.wanted = false; a.locks++;
      },
      SDL_UnlockAudio: () => { const a = kept().audio; if (a && a.locks) a.locks--; },
      // audioLoop's trap: the buffer to the card (waiting while it is full, the device paused or locked), then silence
      // for the next call, which starts now.
      SDL_mirage_audio: () => {
        const a = kept().audio;
        if (a) a.busy = false;
        if (!a || a.paused || a.locks || a.wanted) return waitUntil(lx.mono() + 0.01);
        const r = lx.dspPlay(toCard(G.copyIn(a.buf, a.size), a.fmt));
        if (r === lx.BLOCK) return r;
        G.fill(a.buf, a.size, a.silence);
        a.busy = true;
        return 0;
      },

      SDL_AddTimer: addTimer, SDL_RemoveTimer: removeTimer,
      // The one timer of SDL 1.0: its callback takes the interval alone; an interval of 0 ends it.
      SDL_SetTimer: (interval, callback) => {
        const k = kept();
        if (k.timer) { removeTimer(k.timer); k.timer = 0; }
        if (interval && callback) k.timer = addTimer(interval, callback, 0);
        return 0;
      },
      SDL_mirage_timer: (rec) => {
        const { timers } = kept(), t = timers.get(rec), interval = G.get32(rec);
        if (!t || t.removed || !interval) { timers.delete(rec); return 1; }
        const now = lx.mono();
        if (now < t.due) return waitUntil(t.due);
        t.due = now + interval / 1000;
        return 0;
      },

      // SDL_Thread*: a block holding the thread's id.
      SDL_CreateThread: (fn, data) => { const t = G.malloc(8); G.set32(t, thread(threadCall(fn, data, x.idOf('SDL_mirage_thread_exit', SONAME)), 0x40000)); return t; },
      SDL_mirage_thread_exit: (code) => { lx.exitThread(code); return 0; },
      SDL_WaitThread: (t, status) => {
        const tid = t ? G.get32(t) : 0; if (!tid) return undefined;
        if (!lx.threadExits.has(tid)) return waitUntil(lx.mono() + 0.001);
        if (status) G.set32(status, lx.threadExits.get(tid));
        return undefined;
      },
      SDL_KillThread: (t) => { if (t) lx.killThread(G.get32(t)); },
      SDL_ThreadID: () => lx.pid, SDL_GetThreadID: (t) => (t ? G.get32(t) : lx.pid),
      SDL_CreateMutex: () => object({ owner: 0, count: 0 }), SDL_DestroyMutex: drop, SDL_mutexP: sync.lock, SDL_mutexV: sync.unlock,
      SDL_CreateSemaphore: (n) => object({ count: n }), SDL_DestroySemaphore: drop, SDL_SemPost: sync.post, SDL_SemValue: sync.count,
      SDL_SemWait: (p) => sync.semWait(p, -1), SDL_SemTryWait: (p) => sync.semWait(p, 0),
      // Past its time SDL 1.2.15's answers -1 (sem_timedwait's), where a try answers SDL_MUTEX_TIMEDOUT.
      SDL_SemWaitTimeout: (p, t) => { const r = sync.semWait(p, t | 0); return r === 1 && t ? -1 : r; },
      SDL_CreateCond: () => object({ seq: 0 }), SDL_DestroyCond: drop, SDL_CondSignal: sync.signal, SDL_CondBroadcast: sync.signal,
      SDL_CondWait: (c, m) => sync.condWait(c, m, -1), SDL_CondWaitTimeout: sync.condWait,
    };
  }

  // ---- the library: PRISM's declarations, and the names it has not ----------------------------------------------
  const OWN = { SDL_WasInit: 'u', SDL_GetAudioStatus: '', SDL_GetThreadID: 'p',
    SDL_RWFromFP: 'pi', SDL_ReadLE16: 'p', SDL_ReadBE16: 'p', SDL_ReadLE32: 'p', SDL_ReadBE32: 'p',
    SDL_mirage_rwseek: 'pii', SDL_mirage_rwread: 'ppuu', SDL_mirage_rwwrite: 'ppuu', SDL_mirage_audio: '', SDL_mirage_timer: 'p', SDL_mirage_thread_exit: 'i',
    SDL_RWFromConstMem: 'pi', SDL_AllocRW: '', SDL_FreeRW: 'p', SDL_DisplayFormat: 'p', SDL_DisplayFormatAlpha: 'p', SDL_GetRGBA: 'uppppp',
    SDL_SetClipRect: 'pp', SDL_GetClipRect: 'pp', SDL_SoftStretch: 'pppp', SDL_AudioDriverName: 'pi', SDL_Error: 'i', SDL_EventState: 'ui', SDL_SetEventFilter: 'p',
    SDL_GL_LoadLibrary: 'p', SDL_GetGammaRamp: 'ppp', SDL_SetGammaRamp: 'ppp', SDL_HasMMX: '', SDL_JoystickGetBall: 'pipp', SDL_JoystickIndex: 'p',
    SDL_JoystickOpened: 'i', SDL_WM_GetCaption: 'pp' };
  const NARROW = { UCHAR: 0xff, USHORT: 0xffff };
  const fns = {};
  const add = (name, sig, masks = []) => {
    const f = M.rt[name];
    fns[name] = [sig, (cx, ...a) => {
      x = cx;
      masks.forEach((m, i) => { if (m) a[i] &= m; });               // a C char or short in its 32-bit slot
      const r = f(...a);
      return r === WAIT ? lx.BLOCK : typeof r === 'boolean' ? +r : typeof r === 'number' ? r >>> 0 : r === lx.BLOCK ? r : undefined;
    }];
  };
  for (const [name, d] of Object.entries(sdl12Builtins(T))) if (/^SDL_/.test(name) && M.rt[name]) add(name, d.params.map(letter).join(''), d.params.map((t) => NARROW[t]));
  for (const [name, sig] of Object.entries(OWN)) add(name, sig);
  for (const name of Object.keys(LOAD.code)) fns[name] = ['pp', () => 0];   // (never trapped into: LOAD's code answers)
  const missing = sdl.hostEntries.filter((n) => !fns[n]);
  if (missing.length) throw new Error(`sdl12: no signature for ${missing}`);
  return { soname: SONAME, links: ['libSDL.so', 'libSDL-1.2.so'], fns, state, relative, native: { SDL_GetRGBA: Uint8Array.from(GET_RGBA.match(/../g), (h) => parseInt(h, 16)) }, imports: LOAD };
}

// SDL_LoadObject, SDL_LoadFunction and SDL_UnloadObject: the guest's own dlopen, dlsym and dlclose, as SDL's are on Linux
// (SDL_image opens libpng so). Each finds its slot from its own address: call next; next: pop ecx.
const hex = (s) => Uint8Array.from(s.match(/../g), (h) => parseInt(h, 16));
const LOAD = { needed: 'libdl.so.2', code: {
  // sub esp, 4; push 2 (RTLD_NOW); push [esp + 12] (the name); call [ecx + slot]; add esp, 12; ret
  SDL_LoadObject: { symbol: 'dlopen', bytes: hex('e8000000005983ec046a02ff74240cff910000000083c40cc3'), pc: 5, slot: 17 },
  SDL_LoadFunction: { symbol: 'dlsym', bytes: hex('e80000000059ffa100000000'), pc: 5, slot: 8 },   // jmp [ecx + slot]
  SDL_UnloadObject: { symbol: 'dlclose', bytes: hex('e80000000059ffa100000000'), pc: 5, slot: 8 },
} };

// SDL_GetRGBA in x86 (tools/linux/getrgba.asm), for formats of 4 bytes with 8 bits a channel; it traps for the others.
// Programs call it for each pixel they read: Frozen Bubble 34 million times while it loads, half its loading.
const GET_RGBA = (
  '538b54240c807a050475748b4206a9ffffff00756abbff000000837a1c007411c1e818755a8b5c2408235a1c8a4a0dd3eb8b44241c85c0' +
  '740288188b5c2408235a108a4a0ad3eb8b44241085c0743088188b5c2408235a148a4a0bd3eb8b44241485c0741a88188b5c2408235a18' +
  '8a4a0cd3eb8b44241885c0740488185bc35be900000000');

/** A surface's bytes as BGRA: 8 bits through `pal` (256 x 3), 15 or 16 (by its `green` mask), 24 or 32 blue first. */
function toBGRA(raw, w, h, pitch, n, green, pal) {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0, o = 0; y < h; y++) {
    for (let i = 0, p = y * pitch; i < w; i++, p += n, o += 4) {
      if (n === 1) { const c = raw[p] * 3; out[o] = pal[c + 2]; out[o + 1] = pal[c + 1]; out[o + 2] = pal[c]; }
      else if (n === 2) {
        const v = raw[p] | (raw[p + 1] << 8), b = v & 31, six = green === 0x7e0, g = (v >> 5) & (six ? 63 : 31), r = (v >> (six ? 11 : 10)) & 31;
        out[o] = (b << 3) | (b >> 2); out[o + 1] = six ? (g << 2) | (g >> 4) : (g << 3) | (g >> 2); out[o + 2] = (r << 3) | (r >> 2);
      } else { out[o] = raw[p]; out[o + 1] = raw[p + 1]; out[o + 2] = raw[p + 2]; }
      out[o + 3] = 255;
    }
  }
  return out;
}
