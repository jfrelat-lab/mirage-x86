// sdl3.js — libSDL3.so for an application's own x86 code, in place of the one its APK carries: PRISM's SDL 3
// (vendor/prism/src/env/sdl3.js, the SDL its programs are given, written once for both projects) on the program's
// memory through the guest interface (src/hle/guest.js), as src/hle/sdl2.js does for Linux programs. Any game whose
// libmain.so is built over SDL 3 links to it; what PRISM's SDL does not make yet is a function the resolver reports
// as not made when it is called.
//
// Its functions and their declarations are PRISM's (sdl3Builtins, read here as signatures of the caller's stack). What
// a machine whose program cannot be called in the middle of a call answers is made here, as index.js's turns:
//
//   SDL_EnterAppMainCallbacks   SDL_AppInit entered (guest.callThen), its state kept as PRISM's SDL keeps it
//   SDL's callback loop         a task of the main loop each sixtieth of a second: the queued events to SDL_AppEvent,
//                               one after the other, then SDL_AppIterate; the frame PRISM's renderer drew is shown
//   an audio stream's callback  asked for what the mix lacks, after the mix: what it puts is played next time
//   SDL's Java                  SDLActivity's natives (sdl-java.js); nativeRunMain the program's SDL_main
//   SDL_Log and its kin         the program's printf format (format.js) on its stack, to the log
import { installSDL3, sdl3Builtins } from '../../vendor/prism/src/env/sdl3.js';
import { cformat } from './format.js';
import { sdlClock, sdlNatives, fill } from './sdl-java.js';

export const SONAME = 'libSDL3.so';
const APP_CONTINUE = 0, APP_FAILURE = 2;
// PRISM's types as signature letters: 'p' a pointer, 'i'/'u' 32 bits, 'f'/'d' floating, 'uu' 64 bits.
const LETTER = { INT: 'i', SHORT: 'i', CHAR: 'i', UINT: 'u', USHORT: 'u', UCHAR: 'u', BOOL: 'u', FLOAT: 'f', DOUBLE: 'd', ULLONG: 'uu', LLONG: 'uu', PTR: 'p', VOID: '' };
const T = new Proxy({}, { get: (_, k) => (k === 'ptr' ? () => 'PTR' : k === 'scalar' ? (n) => (n === '_Bool' ? 'BOOL' : n) : String(k)) });
const NARROW = { UCHAR: 0xff, USHORT: 0xffff, SHORT: 0xffff, CHAR: 0xff };

/**
 * libSDL3.so for `lx`: { soname, fns (name -> [signature, fn(x, ...)]), has(name), call(name, self, args), attach(host) }.
 * `guest`: index.js's (the paged guest, with callThen); `size`: the window's; `log`: SDL_Log's lines. `attach` gives it,
 * once the application runs, what it shows and plays through: `later(go, at)` a task of the main loop, `screen(frame, w,
 * h)`, `sound()` the mixer's stream, `surface()` SDL's Surface placed, `main(argv)` the program's SDL_main entered.
 */
export function sdl3Library({ lx, guest: G, size = [854, 480], log = () => {}, prefPath = '/data/data/app/files/', storage = {} }) {
  const [width, height] = size;
  const pending = [];                                            // the calls into the program PRISM's SDL made, made next
  const M = { guest: G, rt: {}, write: (s) => log(s), icall: (fn, args) => { pending.push([fn, args]); return 0; } };
  M.rt.free = (p) => G.free(p); M.rt.strdup = (p) => G.string(G.cstr(p)); M.rt.strcmp = (a, b) => { const x = G.cstr(a), y = G.cstr(b); return x < y ? -1 : x > y ? 1 : 0; };
  installSDL3(M, { width, height, clock: sdlClock(() => lx.now()), storage, prefPath, rate: 44100, log: (s) => log(s) });
  const S = M.sdl3;
  let host = null, paused = false, shown = -1, placed = false;

  // One event written where SDL_AppEvent reads it: PRISM's SDL writes it as its loop hands it on (asked here for one).
  const written = (e) => { const keep = S.events, app = S.app; S.events = [e]; pending.length = 0; S.iterate(); S.events = keep; const c = pending.shift(); pending.length = 0; S.app = app; return c; };
  /** The calls one after the other, then `then()`. */
  const each = (calls, then) => { const step = (i) => (i < calls.length ? G.callThen(calls[i][0], calls[i][1], 'i32', () => step(i + 1)) : then()); return step(0); };
  // One turn: the events, SDL_AppIterate, the frame shown, the sound kept ahead (the callbacks the mix asked for made).
  const turn = () => {
    const next = () => { if (S.result === APP_CONTINUE) host.later(turn, lx.mono() + 1 / 60); return 0; };
    const sound = () => {
      if (S.frames !== shown) { shown = S.frames; if (!placed) placed = host.surface(); host.screen(S.frame, width, height); }
      if (!host.sound) return next();
      pending.length = 0; fill(host.sound(), (n) => S.mix(n));
      return each(pending.splice(0), next);
    };
    if (paused || S.result !== APP_CONTINUE || !S.app) return sound();
    const event = () => {
      if (!S.events.length) return G.callThen(S.app.iterate, [S.appstate], 'i32', (r) => { S.result = r | 0; return end(); });
      const [fn, args] = written(S.events.shift());
      return G.callThen(fn, args, 'i32', (r) => { S.result = r | 0; return S.result === APP_CONTINUE ? event() : end(); });
    };
    const end = () => (S.result !== APP_CONTINUE ? G.callThen(S.app.quit, [S.appstate, S.result], 'void', sound) : sound());
    return event();
  };

  const own = {
    SDL_EnterAppMainCallbacks: (argc, argv, init, iterate, ev, quit) => {
      S.app = { init, iterate, event: ev, quit };
      const box = G.malloc(4); G.set32(box, 0);
      return G.callThen(init, [box, argc, argv], 'i32', (r) => {
        S.result = r | 0; S.appstate = G.get32(box);
        const done = () => (S.result === APP_FAILURE ? 1 : 0);
        if (S.result !== APP_CONTINUE) return G.callThen(quit, [S.appstate, S.result], 'void', done);
        host.later(turn, 0); return done();
      });
    },
  };
  const logs = { SDL_Log: 0, SDL_LogInfo: 1, SDL_LogWarn: 1, SDL_LogCritical: 1 };

  // ---- the library: PRISM's declarations, its functions, then the ones made here
  const fns = {};
  for (const [name, d] of Object.entries(sdl3Builtins(T))) {
    if (name in logs) {
      const n = logs[name], tag = { SDL_LogWarn: 'WARN: ', SDL_LogCritical: 'CRITICAL: ' }[name] ?? '';
      fns[name] = [n ? 'ip' : 'p', (x, ...a) => { log(tag + cformat(x, x.str(a[n]), (x.cpu.reg[4] >>> 0) + 8 + 4 * n) + '\n'); }];
      continue;
    }
    const f = own[name] ?? M.rt[name];
    if (!f) continue;
    const sig = d.params.map((t) => LETTER[t]).join(''), masks = d.params.map((t) => NARROW[t]), ret = d.ret;
    fns[name] = [sig, (x, ...a) => {
      // A 64-bit argument comes as its two halves; a char or a short in its 32-bit slot.
      const args = []; let i = 0;
      for (const [k, t] of d.params.entries()) { if (LETTER[t] === 'uu') { args.push(BigInt(a[i]) | (BigInt(a[i + 1]) << 32n)); i += 2; } else { args.push(masks[k] ? a[i] & masks[k] : a[i]); i++; } }
      const r = f(...args);
      if (own[name]) return r;
      if (ret === 'FLOAT' || ret === 'DOUBLE') return { st0: r };
      if (ret === 'ULLONG' || ret === 'LLONG') { const b = BigInt.asUintN(64, BigInt(r)); return { eax: Number(b & 0xffffffffn), edx: Number(b >> 32n) }; }
      return typeof r === 'boolean' ? +r : typeof r === 'number' ? r >>> 0 : r;
    }];
  }

  // nativeRunMain: the program's SDL_main on Java's thread, which it does not give back (SDL's loop is ours).
  const natives = sdlNatives(S, { size, paused: (p) => { paused = p; }, run: () => () => host.main(['app']) });
  return {
    soname: SONAME, fns, state: S, natives,
    /** SDL's Java classes' natives are its (the others answer Java's zero); index.js calls what `call` gives with `then` when it is a function. */
    has: (name, cls) => !cls || /^org[./]libsdl[./]app[./]/.test(cls),
    call: (name, self, args) => (natives[name] ? natives[name](...args) : undefined),
    attach(h) { host = h; },
  };
}
