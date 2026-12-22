// sdl2.js — libSDL2-2.0.so.0 for MIRAGE-LINUX (machine.hle "sdl2"): PRISM's SDL 2 and its OpenGL windows
// (vendor/prism/src/env/sdl2.js, sdl2-surface.js, sdl2gl.js -- one SDL for both projects, ROADMAP O9) on the
// program's own memory, through the guest interface (guest.js), as sdl12.js does for SDL 1.2. Its functions and
// their declarations (sdl2Builtins, sdl2glBuiltins, read here as signatures of the caller's stack) are PRISM's:
// windows, surfaces, blits, events, keys, the GL attributes. What a machine with threads, a sound card and a clock
// of its own answers is made here:
//
//   SDL_RWops           real structures with their five functions, as SDL 2.0's are: a library built against
//                       SDL (Debian's SDL2_ttf) calls SDL_RWread and the rest as macros, through those pointers,
//                       so a stream made here is code the program can call (traps), and one the program made
//                       (SDL_AllocRW, Neverball's PhysicsFS files) is its own code throughout
//   the audio device    a thread of the program's, a few instructions that trap here and call its callback
//                       (sdl-common.js's audioLoop); the sound goes to the card (lx.dspPlay)
//   SDL_GL_SwapWindow   sixty frames a second of the guest's clock, the frame libGL drew (the backend's swap)
//   the page's events   keys as SDL scancodes, the text they type, the pointer -- its moves alone while the
//                       program holds it (SDL_SetRelativeMouseMode: the page locks it)
//   SDL_Delay, SDL_SetError and SDL's C library (SDL_realloc, SDL_strchr) where PRISM's programs never asked
//
// Not made yet: SDL's own threads and timers (SDL_CreateThread, SDL_AddTimer), a renderer's frames.
import { WAIT } from './guest.js';
import { trap, audioLoop, T, letter } from './sdl-common.js';

const SONAME = 'libSDL2-2.0.so.0', SDL_WINDOW_OPENGL = 0x2, AUDIO_U8 = 0x0008, AUDIO_S16LSB = 0x8010;
// SDL_RWops (SDL 2.0's, i386): size, seek, read, write, close, type, then the stream's own fields.
const RW_SIZE = 48, RW_TYPE = 20, RW_MEMORY_RO = 5;
const RW = ['MIRAGE_rwsize', 'MIRAGE_rwseek', 'MIRAGE_rwread', 'MIRAGE_rwwrite', 'MIRAGE_rwclose'];
// The two Shift keys, by their PC scan codes, for the text a key types.
const SHIFTS = new Set([0x2a, 0x36]);
const TEXT = '\0\x1b1234567890-=\b\tqwertyuiop[]\n\0asdfghjkl;\'`\0\\zxcvbnm,./\0*\0 ';
const SHIFTED = '\0\x1b!@#$%^&*()_+\b\tQWERTYUIOP{}\n\0ASDFGHJKL:"~\0|ZXCVBNM<>?\0*\0 ';

/**
 * libSDL2-2.0.so.0 for `lx`, on PRISM's sdl2.js and sdl2gl.js over `M` (prism-gl.js prismM, M.gl PRISM's gl.js);
 * its entry points use the context's backend (setVideoMode, swap, nextEvent). Returns the library for installHLE,
 * with PRISM's `state` and `relative()`: whether the program holds the pointer.
 */
export async function sdl2(lx, mem, M) {
  const [{ installSDL2, sdl2Builtins }, { installSDL2GL, sdl2glBuiltins }, { format }] = await Promise.all([
    import('../../vendor/prism/src/env/sdl2.js'), import('../../vendor/prism/src/env/sdl2gl.js'), import('../../vendor/prism/src/runtime/runtime.js')]);
  const G = M.guest, enc = new TextEncoder();
  let x = null;                                                  // the context of the call being answered
  const host = { t0: lx.mono(), lastSwap: 0, shift: 0, buttons: 0, audio: null, rw: new Map(), sizes: new Map() };
  const waitUntil = (t) => x.waitUntil(t), ticks = () => Math.floor((lx.mono() - host.t0) * 1000);   // ms since SDL_Init

  // What PRISM's SDL asks of its C library and its host, on this machine.
  M.rt.memset ??= (p, c, n) => { G.fill(p, n, c); return p; };
  M.rt.memcpy ??= (d, s, n) => { G.move(d, s, n); return d; };
  M.rt.strlen ??= (p) => G.cstr(p).length;
  M.write ??= (s) => { const b = enc.encode(s); lx.stderr.push(...b); if (lx.onOutput) lx.onOutput(2, b); };
  M.icall = (fn) => { throw new Error(`libSDL2: a call into the program (its function at ${(fn >>> 0).toString(16)}h) is not made in MIRAGE's SDL 2 yet`); };
  M.files ??= {
    find: (name) => lx.readFile(name.startsWith('/') ? name : `${lx.cwd.replace(/\/$/, '')}/${name}`) || null,
    store: { get: (bytes) => bytes },
  };

  const sdl = installSDL2(M, { clock: { now: ticks, delay() {}, peek: ticks } });
  const state = sdl.state;
  installSDL2GL(M);

  // ---- the page's events, as SDL's ------------------------------------------------------------------------------
  const BUTTON = { 1: 1, 2: 2, 3: 4 };                           // SDL_BUTTON_LEFT, MIDDLE, RIGHT as its mask
  const drain = () => {
    for (let e; x.backend.nextEvent && (e = x.backend.nextEvent());) {
      if (e.type === 'keydown' || e.type === 'keyup') {
        const down = e.type === 'keydown';
        if (SHIFTS.has(e.scancode) && !e.e0) { const bit = e.scancode === 0x2a ? 1 : 2; host.shift = down ? host.shift | bit : host.shift & ~bit; }
        sdl.pushScan(e.scancode, !!e.e0, down);
        const ch = !down || e.e0 ? '' : (host.shift ? SHIFTED : TEXT)[e.scancode] || '';
        if (ch >= ' ' && ch !== '\x7f') sdl.pushText(ch);
        continue;
      }
      const m = state.mouse;
      if (e.type === 'mousedown' || e.type === 'mouseup') {
        const bit = BUTTON[e.button] || 0;
        host.buttons = e.type === 'mousedown' ? host.buttons | bit : host.buttons & ~bit;
      }
      // Held (relative mode): the pointer's moves; free: where it is over the window.
      if (e.dx !== undefined) sdl.pushMouse(m.x, m.y, e.dx | 0, e.dy | 0, host.buttons);
      else { const X = e.x ?? m.x, Y = e.y ?? m.y; sdl.pushMouse(X, Y, X - m.x, Y - m.y, host.buttons); }
    }
  };

  // ---- the streams ----------------------------------------------------------------------------------------------
  /** An SDL_RWops over `bytes` (or a function giving them, read when first needed), its functions traps here. */
  const opened = (bytes) => {
    const rw = G.malloc(RW_SIZE + 8 * RW.length);
    G.fill(rw, RW_SIZE, 0);
    RW.forEach((name, i) => { const at = rw + RW_SIZE + 8 * i; G.set32(rw + 4 * i, at); G.copyOut(at, Uint8Array.from(trap(x.idOf(name, SONAME)))); });
    G.set32(rw + RW_TYPE, RW_MEMORY_RO);
    host.rw.set(rw, { bytes, at: 0 });
    return rw;
  };
  const bytesOf = (f) => (typeof f.bytes === 'function' ? f.bytes = f.bytes() : f.bytes);
  const s64 = (v) => ({ eax: v >>> 0, edx: v < 0 ? 0xffffffff : 0 });          // a Sint64 in EDX:EAX

  // ---- the audio device -----------------------------------------------------------------------------------------
  const closeAudio = () => { const a = host.audio; if (a) { lx.killThread(a.tid); G.free(a.buf); host.audio = null; } };

  const own = {
    SDL_Init: (flags) => { host.t0 = lx.mono(); state.initFlags |= flags >>> 0; return 0; },
    SDL_Quit: () => { closeAudio(); state.initFlags = 0; if (x.backend.quit) x.backend.quit(); },
    SDL_GetTicks: ticks,
    SDL_Delay: (ms) => { if (!ms) { lx.yieldAfter = true; return 0; } return x.sleep(ms / 1000); },
    // printf's arguments, after the format on the caller's stack; -1, as SDL's.
    SDL_SetError: (fmt) => {
      let p = (x.cpu.reg[4] >>> 0) + 8;
      const i32 = () => { p += 4; return G.gets32(p - 4); };
      state.error = G.string(format(M, fmt, { i32, int: i32, ptr: i32, long: i32, intBits: 32, f64: () => { p += 8; return G.getf64(p - 8); }, i64: () => { p += 8; return BigInt.asIntN(64, G.get64(p - 8)); } }));
      return -1;
    },
    SDL_malloc: (n) => { const p = G.malloc(n); host.sizes.set(p, n); return p; },
    SDL_calloc: (n, size) => { const p = G.malloc(n * size); G.fill(p, n * size, 0); host.sizes.set(p, n * size); return p; },
    SDL_realloc: (p, n) => {
      const q = G.malloc(n);
      if (p) { const was = host.sizes.get(p); if (was !== undefined) G.move(q, p, Math.min(was, n)); host.sizes.delete(p); G.free(p); }
      host.sizes.set(q, n);
      return q;
    },
    SDL_free: (p) => { if (p) { host.sizes.delete(p); G.free(p); } },
    SDL_strchr: (s, c) => { for (let p = s; ; p++) { const b = G.get8(p); if (b === (c & 255)) return p; if (!b) return 0; } },

    SDL_PollEvent: (ev) => { drain(); return M.rt.SDL_PollEvent(ev); },
    SDL_PumpEvents: () => { drain(); M.rt.SDL_PumpEvents(); },
    SDL_WaitEvent: (ev) => { drain(); return M.rt.SDL_PollEvent(ev) ? 1 : waitUntil(lx.mono() + 0.01); },

    // An OpenGL window is libGL's framebuffer, its size the window's.
    SDL_CreateWindow: (title, X, Y, w, h, flags) => {
      const win = M.rt.SDL_CreateWindow(title, X, Y, w, h, flags);
      if (win && (flags & SDL_WINDOW_OPENGL)) x.backend.setVideoMode(w, h, true);
      return win;
    },
    SDL_GL_CreateContext: (win) => { const c = M.rt.SDL_GL_CreateContext(win); if (c) x.backend.setVideoMode(state.winW, state.winH, true); return c; },
    SDL_GL_GetProcAddress: (name) => x.entry(G.cstr(name)),
    SDL_GL_SwapWindow: () => {
      const now = lx.mono();
      if (now < host.lastSwap + 1 / 60) return waitUntil(host.lastSwap + 1 / 60);
      host.lastSwap = now;
      x.backend.swap();
    },

    // Streams: from the program's memory, from a file (read whole, from the working directory), or its own.
    SDL_RWFromConstMem: (p, n) => opened(() => G.copyIn(p, n)),
    SDL_RWFromMem: (p, n) => opened(() => G.copyIn(p, n)),
    SDL_RWFromFile: (name, mode) => {
      const path = G.cstr(name), bytes = M.files.find(path);
      if (/[wa+]/.test(G.cstr(mode))) { state.error = G.string('SDL_RWFromFile: no files are written here'); return 0; }
      if (!bytes) { state.error = G.string(`Couldn't open ${path}`); return 0; }
      return opened(bytes);
    },
    SDL_AllocRW: () => { const rw = G.malloc(RW_SIZE); G.fill(rw, RW_SIZE, 0); return rw; },
    SDL_FreeRW: (rw) => { G.free(rw); },
    MIRAGE_rwsize: (rw) => { const f = host.rw.get(rw); return s64(f ? bytesOf(f).length : -1); },
    MIRAGE_rwseek: (rw, lo, hi, whence) => {
      const f = host.rw.get(rw); if (!f) return s64(-1);
      const n = bytesOf(f).length, off = (hi | 0) * 0x100000000 + (lo >>> 0), to = off + (whence === 1 ? f.at : whence === 2 ? n : 0);
      if (to < 0 || to > n) { state.error = G.string('SDL_RWseek: seek outside the stream'); return s64(-1); }
      return s64(f.at = to);
    },
    MIRAGE_rwread: (rw, to, size, max) => {
      const f = host.rw.get(rw); if (!f || !size) return 0;
      const b = bytesOf(f), n = Math.min(max, Math.floor((b.length - f.at) / size));
      G.copyOut(to, b.subarray(f.at, f.at + n * size)); f.at += n * size;
      return n;
    },
    MIRAGE_rwwrite: () => { state.error = G.string('SDL_RWwrite: a read-only stream'); return 0; },
    MIRAGE_rwclose: (rw) => { if (!host.rw.delete(rw)) return -1; G.free(rw); return 0; },

    // The device: unsigned 8 or signed 16 bits, its zero fields SDL's defaults, its callback called by audioLoop.
    SDL_OpenAudio: (desired, obtained) => {
      if (host.audio) { state.error = G.string('Audio device is already opened'); return -1; }
      const freq = G.get32(desired) || 22050, fmt = G.get16(desired + 4) || AUDIO_S16LSB, channels = G.get8(desired + 6) || 2;
      if ((fmt !== AUDIO_U8 && fmt !== AUDIO_S16LSB) || channels > 2) { state.error = G.string('Unsupported audio format'); return -1; }
      let samples = G.get16(desired + 8); if (!samples) { samples = 1; while (samples < (freq / 1000) * 46) samples *= 2; }
      const callback = G.get32(desired + 16), userdata = G.get32(desired + 20);
      if (!callback) { state.error = G.string('SDL_OpenAudio() passed a NULL callback'); return -1; }
      const size = samples * channels * (fmt === AUDIO_U8 ? 1 : 2), silence = fmt === AUDIO_U8 ? 0x80 : 0, buf = G.malloc(size);
      G.fill(buf, size, silence);
      G.set32(desired, freq); G.set16(desired + 4, fmt); G.set8(desired + 6, channels); G.set8(desired + 7, silence); G.set16(desired + 8, samples); G.set32(desired + 12, size);
      if (obtained) G.move(obtained, desired, 24);
      lx.dspFormat(freq, fmt === AUDIO_U8 ? 8 : 0x10, channels);
      const a = host.audio = { buf, size, silence, paused: true, tid: 0 };
      const code = audioLoop(x.idOf('MIRAGE_audio', SONAME), size, buf, userdata, callback), at = G.malloc(code.length), stack = 0x10000;
      G.copyOut(at, Uint8Array.from(code));
      a.tid = lx.spawnThread({ eip: at, esp: G.malloc(stack) + stack - 16 });
      return 0;
    },
    SDL_PauseAudio: (on) => { if (host.audio) host.audio.paused = !!on; },
    SDL_GetAudioStatus: () => (!host.audio ? 0 : host.audio.paused ? 2 : 1),     // SDL_AUDIO_STOPPED, PLAYING, PAUSED
    SDL_CloseAudio: closeAudio,
    // The callback runs between the traps of its thread, and threads change only at system calls: nothing to wait for.
    SDL_LockAudio: () => {}, SDL_UnlockAudio: () => {},
    MIRAGE_audio: () => {
      const a = host.audio;
      if (!a || a.paused) return waitUntil(lx.mono() + 0.01);
      const r = lx.dspPlay(G.copyIn(a.buf, a.size));
      if (r === lx.BLOCK) return r;
      G.fill(a.buf, a.size, a.silence);
      return 0;
    },
    // The one device is the default one, which has no name to list (fluidsynth asks while it starts).
    SDL_GetNumAudioDevices: () => 0, SDL_GetAudioDeviceName: () => 0,
    // No joystick.
    SDL_NumJoysticks: () => 0, SDL_JoystickOpen: () => 0, SDL_JoystickClose: () => {}, SDL_JoystickEventState: () => 0,
  };
  const SIG = { SDL_SetError: 'p', SDL_malloc: 'u', SDL_calloc: 'uu', SDL_realloc: 'pu', SDL_free: 'p', SDL_strchr: 'pi',
    SDL_GL_GetProcAddress: 'p', SDL_GL_SwapWindow: 'p', SDL_GL_CreateContext: 'p', SDL_AllocRW: '', SDL_FreeRW: 'p',
    MIRAGE_rwsize: 'p', MIRAGE_rwseek: 'puui', MIRAGE_rwread: 'ppuu', MIRAGE_rwwrite: 'ppuu', MIRAGE_rwclose: 'p', MIRAGE_audio: '',
    SDL_GetAudioStatus: '', SDL_WaitEvent: 'p', SDL_LockAudio: '', SDL_UnlockAudio: '', SDL_RWFromMem: 'pi', SDL_RWFromConstMem: 'pi', SDL_NumJoysticks: '', SDL_JoystickOpen: 'i', SDL_JoystickClose: 'p', SDL_JoystickEventState: 'i',
    SDL_GetNumAudioDevices: 'i', SDL_GetAudioDeviceName: 'ii' };

  // ---- the library: PRISM's declarations and functions, then the ones made here ----------------------------------
  const NARROW = { UCHAR: 0xff, USHORT: 0xffff };
  const WIDE = new Set(['LLONG', 'ULLONG', 'FLOAT', 'DOUBLE']);         // read or answered otherwise than in 32 bits
  const fns = {};
  const add = (name, sig, f, masks = []) => {
    fns[name] = [sig, (cx, ...a) => {
      x = cx;
      masks.forEach((m, i) => { if (m) a[i] &= m; });               // a C char or short in its 32-bit slot
      const r = f(...a);
      if (r && typeof r === 'object' && 'eax' in r) return r;
      return r === WAIT ? lx.BLOCK : typeof r === 'boolean' ? +r : typeof r === 'number' ? r >>> 0 : r === lx.BLOCK ? r : undefined;
    }];
  };
  const decls = { ...sdl2Builtins(T), ...sdl2glBuiltins(T) };
  for (const [name, d] of Object.entries(decls)) {
    if (!/^SDL_/.test(name) || !M.rt[name] || d.variadic || WIDE.has(d.ret) || d.params.some((t) => WIDE.has(t))) continue;
    add(name, d.params.map(letter).join(''), (...a) => M.rt[name](...a), d.params.map((t) => NARROW[t]));
  }
  for (const [name, f] of Object.entries(own)) {
    const sig = SIG[name] ?? (decls[name] && decls[name].params.map(letter).join(''));
    if (sig === undefined) throw new Error(`sdl2: no signature for ${name}`);
    add(name, sig, f);
  }
  return { soname: SONAME, links: ['libSDL2.so', 'libSDL2-2.0.so'], fns, state, relative: () => !!state.relative };
}
