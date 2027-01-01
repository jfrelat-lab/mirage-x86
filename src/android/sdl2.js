// sdl2.js — libSDL2.so and libSDL2_image.so for an application's own code, in place of the ones its APK carries: PRISM's
// SDL 2 (vendor/prism/src/env/sdl2.js: its windows, renderers, surfaces, events and SDL_image, with the structures where
// an x86-64 program's headers put them when the guest says `layout: 'lp64'`) on the program's memory, as sdl3.js does
// for SDL 3. An SDL 2 program's SDL_main runs its own loop, on Java's thread (nativeRunMain); what that loop waits for
// is the guest's clock, made here:
//
//   SDL_RenderPresent   the frame the software renderer drew, shown (RGBA) sixty times a second of the guest's clock:
//                       the present waits there for its turn, as a phone's vertical blank holds it
//   SDL_Delay           the calling thread waits as a system call does; SDL_GetTicks the guest's milliseconds
//   SDL_WaitEvent       the queue, a hundredth of a second at a time while it is empty
//   SDL's Java          SDLActivity's natives: keys and fingers in (a finger the mouse's left button), nativeRunMain
//                       the program's SDL_main; SDL_AndroidGetJNIEnv and SDL_AndroidGetActivity JNI's
//   SDL_GetPrefPath     Android's: the files directory, made
//   SDL_Log, SetError   the program's printf format (format.js) from its `...` (abi.js)
//
// Not made: calls into the program from SDL (timers, audio callbacks, a stream's own functions): they throw.
import { installSDL2, sdl2Builtins } from '../../vendor/prism/src/env/sdl2.js';
import { cformat } from './format.js';
import { sdlClock, NEVER, SCAN, TOUCH } from './sdl-java.js';
import { ABI32 } from './abi.js';

export const SONAME = 'libSDL2.so', IMAGE = 'libSDL2_image.so';
const T = new Proxy({}, { get: (_, k) => (k === 'ptr' ? () => 'PTR' : k === 'scalar' ? (n) => (n === '_Bool' ? 'BOOL' : n) : String(k)) });
const NARROW = { UCHAR: 0xff, USHORT: 0xffff, SHORT: 0xffff, CHAR: 0xff };
const LETTER = { INT: 'i', SHORT: 'i', CHAR: 'i', UINT: 'u', USHORT: 'u', UCHAR: 'u', BOOL: 'u', FLOAT: 'f', DOUBLE: 'd', PTR: 'p', VOID: '' };
const WIDE = new Set(['ULLONG', 'LLONG']);
const ABGR8888 = 0x16762004;                                   // already R, G, B, A in memory; the renderer's others are B, G, R, A

/**
 * libSDL2.so for `lx`: { soname, fns (name -> [signature, fn(x, ...)]), has(name, cls), call(name, self, args), attach(host) }.
 * `guest`: index.js's (with callThen); `abi` the library's (abi.js); `size` the window's, the display's; `assets(name)` a
 * file of the APK's assets or null; `log` SDL_Log's lines. `attach` gives it what index.js's steps give sdl3.js's, with
 * `env()` the JNIEnv and `activity()` SDLActivity's context as a reference.
 */
export function sdl2Library({ lx, guest: G, abi = ABI32, size = [854, 480], log = () => {}, prefPath = '/data/data/app/files/', assets = () => null, mkdir = () => {}, files = null }) {
  const [width, height] = size, lp64 = abi.word === 8;
  let host = null, cur = null, last = -1, paused = false, running = false, held = 0, placed = false;
  const M = { guest: G, rt: {}, write: (s) => log(s), hostFiles: files, icall: (fn) => { throw new Error(`mirage-android: SDL 2 calls the program (its function at ${(fn >>> 0).toString(16)}h): not made yet`); } };
  M.rt.free = (p) => G.free(p); M.rt.malloc = (n) => G.malloc(n); M.rt.strlen = (p) => G.cstr(p).length;
  M.rt.memset = (p, c, n) => { G.fill(p, n, c & 255); return p; }; M.rt.memcpy = (d, s, n) => { G.move(d, s, n); return d; };
  M.rt.strdup = (p) => G.string(G.cstr(p)); M.rt.strcmp = (a, b) => { const x = G.cstr(a), y = G.cstr(b); return x < y ? -1 : x > y ? 1 : 0; };
  const put = (b, n, s) => { const e = new TextEncoder().encode(s); if (n) { G.copyOut(b, e.subarray(0, n - 1)); G.set8(b + Math.min(e.length, n - 1), 0); } return e.length; };
  M.rt.vsnprintf = (b, n, f, va) => put(b, n, cformat(cur, G.cstr(f), abi.vprintf(cur, va)));
  const shipped = new Proxy({}, { has: (_, n) => typeof n === 'string' && !!assets(n), get: (_, n) => (typeof n === 'string' ? assets(n) ?? undefined : undefined) });
  const sdl = installSDL2(M, { clock: sdlClock(() => lx.now()), display: [width, height], windowIsDisplay: true, prefPath, assets: shipped, renderer: 'opengles2',
    onPresent: (f) => {
      if (!host) return;
      if (!placed) placed = host.surface();                    // SDL's SurfaceView, the frames' place among the views
      const rgba = new Uint8Array(f.w * f.h * 4), b = f.bytes, swap = f.format !== ABGR8888;
      for (let y = 0; y < f.h; y++) for (let x = 0, s = y * f.pitch, o = y * f.w * 4; x < f.w; x++, s += 4, o += 4) { rgba[o] = b[s + (swap ? 2 : 0)]; rgba[o + 1] = b[s + 1]; rgba[o + 2] = b[s + (swap ? 0 : 2)]; rgba[o + 3] = 255; }
      host.screen(rgba, f.w, f.h);
    } });
  const S = sdl.state;
  const logf = (n, tag = '') => (x, ...a) => { log(tag + cformat(x, x.str(a[n]), abi.printf(x, n + 1)) + '\n'); };

  const own = {
    SDL_Delay: (ms) => cur.sleep(ms / 1000),
    SDL_RenderPresent: (r) => {
      const now = lx.mono();
      if (now < last + 1 / 60) return cur.waitUntil(last + 1 / 60);
      last = now; M.rt.SDL_RenderPresent(r); return undefined;
    },
    SDL_WaitEvent: (ev) => (M.rt.SDL_PollEvent(ev) ? 1 : cur.waitUntil(lx.mono() + 0.01)),
    SDL_WaitEventTimeout: (ev, ms) => (M.rt.SDL_PollEvent(ev) ? 1 : ms <= 0 ? 0 : cur.sleep(Math.min(ms, 10) / 1000) === lx.BLOCK ? lx.BLOCK : 0),
    // Android's: the application's files directory, made if it is not there, whatever the organisation and application.
    SDL_GetPrefPath: () => { mkdir(prefPath); return G.string(prefPath.endsWith('/') ? prefPath : `${prefPath}/`); },
    SDL_AndroidGetJNIEnv: () => host.env(), SDL_AndroidGetActivity: () => host.activity(),
    SDL_AndroidGetInternalStoragePath: () => G.string(prefPath.replace(/\/$/, '')), SDL_AndroidGetExternalStoragePath: () => G.string(prefPath.replace(/\/$/, '')),
  };
  const SIG = { SDL_AndroidGetJNIEnv: '', SDL_AndroidGetActivity: '', SDL_AndroidGetInternalStoragePath: '', SDL_AndroidGetExternalStoragePath: '', SDL_WaitEventTimeout: 'pi' };
  const logs = { SDL_Log: [0, ''], SDL_LogInfo: [1, ''], SDL_LogDebug: [1, ''], SDL_LogVerbose: [1, ''], SDL_LogWarn: [1, 'WARN: '], SDL_LogError: [1, 'ERROR: '], SDL_LogCritical: [1, 'CRITICAL: '] };

  // ---- the library: PRISM's declarations, its functions, then the ones made here
  const fns = {}, decls = sdl2Builtins(T);
  for (const [name, d] of Object.entries(decls)) {
    if (name in logs) { const [n, tag] = logs[name]; fns[name] = [n ? 'ip' : 'p', logf(n, tag)]; continue; }
    if (name === 'SDL_SetError') { fns[name] = ['p', (x, f) => { S.error = G.string(cformat(x, x.str(f), abi.printf(x, 1))); return -1 >>> 0; }]; continue; }
    const f = own[name] ?? M.rt[name];
    if (!f || (d.variadic && !own[name])) continue;
    // A 64-bit integer: one register on x86-64 (q), its two halves on i386 (uu); a char or a short in its slot.
    const sig = SIG[name] ?? d.params.map((t) => (WIDE.has(t) ? (lp64 ? 'q' : 'uu') : LETTER[t])).join(''), masks = d.params.map((t) => NARROW[t]), ret = d.ret;
    fns[name] = [sig, (x, ...a) => {
      cur = x;
      const args = []; let i = 0;
      for (const [k, t] of d.params.entries()) { if (WIDE.has(t) && !lp64) { args.push(BigInt(a[i] >>> 0) | (BigInt(a[i + 1] >>> 0) << 32n)); i += 2; } else { args.push(masks[k] ? a[i] & masks[k] : a[i]); i++; } }
      const r = f(...args);
      if (own[name]) return r;
      if (ret === 'FLOAT' || ret === 'DOUBLE') return abi.real(ret === 'FLOAT' ? 'F' : 'D', r);
      if (WIDE.has(ret)) return abi.long(r);
      return typeof r === 'boolean' ? +r : typeof r === 'number' ? r >>> 0 : typeof r === 'bigint' ? abi.long(r) : r;
    }];
  }

  // ---- SDL 2's SDLActivity: its natives; the others answer Java's zero
  const finger = { x: 0, y: 0 };
  const natives = {
    nativeGetVersion: () => host.version() ?? '2.30.0',   // the library the Java was built with: the one it replaces nativeGetHint: () => null, nativeGetHintBoolean: (name, dflt) => dflt, nativeSetupJNI: () => 0, nativeSetenv: () => 0,
    nativeCheckSDLThreadCounter: () => 0, onNativeSoftReturnKey: () => false, nativeLibraryDir: () => null,
    onNativeKeyDown: (k) => { if (SCAN[k]) sdl.pushKey(SCAN[k], true); }, onNativeKeyUp: (k) => { if (SCAN[k]) sdl.pushKey(SCAN[k], false); },
    // A finger, the left button's (SDL's default SDL_HINT_TOUCH_MOUSE_EVENTS): where it is, in the window's pixels.
    onNativeTouch: (dev, id, action, x, y) => {
      const k = TOUCH[action]; if (!k) return;
      const X = Math.round(x * width), Y = Math.round(y * height), down = k !== 'up';
      if (k === 'down') held = 1; else if (k === 'up') held = 0;
      sdl.pushMouse(X, Y, X - finger.x, Y - finger.y, down ? held : 0); finger.x = X; finger.y = Y;
    },
    nativeCommitText: (text) => { if (text) sdl.pushText(String(text)); },
    nativePause: () => { paused = true; }, nativeResume: () => { paused = false; },
    nativeRunMain: () => { if (running) return NEVER; running = true; return () => host.main(['app']); },
  };
  return {
    soname: SONAME, fns, state: S, natives,
    has: (name, cls) => !cls || /^org[./]libsdl[./]app[./]/.test(cls),
    call: (name, self, args) => (natives[name] ? natives[name](...args) : undefined),
    attach(h) { host = h; },
    paused: () => paused,
  };
}

/** libSDL2_image.so: nothing of its own, its functions PRISM's SDL 2's (SDL_image is part of it there). */
export function sdl2ImageLibrary() {
  return { soname: IMAGE, fns: {}, state: null, natives: {}, has: () => false, call: () => undefined, attach() {} };
}
