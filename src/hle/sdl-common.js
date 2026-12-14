// sdl-common.js — what MIRAGE adds to PRISM's SDLs, 1.2 for Linux programs (sdl12.js) and 2 for Windows ones
// (src/win32/sdl2.js): SDL's own threads as guest code, its mutexes, semaphores and conditions for the program's
// threads, and PRISM's declarations read as signatures of the caller's stack.
import { HLE_BASE } from './elfso.js';

/** A PRISM type as MIRAGE's signature letter(s): 'p' a pointer, 'i'/'u' a 32-bit integer, 'f'/'d', 'uu' 64 bits. */
const LETTER = { INT: 'i', LONG: 'i', SHORT: 'i', CHAR: 'i', SCHAR: 'i', UINT: 'u', ULONG: 'u', USHORT: 'u', UCHAR: 'u', BOOL: 'u', FLOAT: 'f', DOUBLE: 'd', LLONG: 'uu', ULLONG: 'uu' };
export const T = new Proxy({}, { get: (_, k) => (k === 'ptr' ? () => 'PTR' : String(k)) });
export const letter = (t) => (t === 'PTR' ? 'p' : LETTER[t]);

const b32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];

/*
 * SDL's own threads, as guest code made here: a loop for the audio, a call for SDL_CreateThread, each
 * run by src/linux.js's threads (the program's address space, its turn in the queue). The audio loop
 * gives the buffer to /dev/dsp (MIRAGE-LINUX's card, lx.dspPlay), whose full buffer makes it wait as
 * SDL's audio thread waits for the card, then calls the program's callback for the next one:
 *     loop: mov eax, HLE(SDL_mirage_audio) ; int 80h        -- play the buffer, waiting for room
 *           push len ; push buf ; push userdata ; mov eax, callback ; call eax ; add esp, 12 ; jmp loop
 * It starts at the play, so a paused device (SDL starts paused) waits there before the first callback.
 */
export const audioLoop = (play, len, buf, userdata, callback) => [
  0xb8, ...b32(HLE_BASE + play), 0xcd, 0x80,
  0x68, ...b32(len), 0x68, ...b32(buf), 0x68, ...b32(userdata), 0xb8, ...b32(callback), 0xff, 0xd0, 0x83, 0xc4, 0x0c,
  0xeb, 0x100 - 34];
/** A function the program calls by its address: the library's own stub, `mov eax, HLE(id) ; int 80h ; ret`. */
export const trap = (id) => [0xb8, ...b32(HLE_BASE + id), 0xcd, 0x80, 0xc3];
/** SDL_CreateThread's thread: fn(data), then the thread ends with what it returned (pushed twice: the
 *  trap reads its argument above a return address, as a stub's caller leaves one). */
export const threadCall = (fn, data, exit) => [0x68, ...b32(data), 0xb8, ...b32(fn), 0xff, 0xd0, 0x50, 0x50, 0xb8, ...b32(HLE_BASE + exit), 0xcd, 0x80];

/*
 * SDL_AddTimer's thread, as guest code: wait for the timer (the trap answers when it is due, or nonzero when
 * the timer was removed or its callback returned 0), call callback(interval, param), keep what it returned
 * as the next interval (at `rec`), again:
 *     L: push rec ; push rec ; mov eax, HLE(SDL_mirage_timer) ; int 80h ; add esp, 8 ; test eax, eax ; jnz X
 *        push param ; push [rec] ; mov eax, callback ; call eax ; add esp, 8 ; mov [rec], eax ; jmp L
 *     X: push 0 ; push 0 ; mov eax, HLE(SDL_mirage_thread_exit) ; int 80h
 */
export const timerLoop = (wait, exit, rec, callback, param) => [
  0x68, ...b32(rec), 0x68, ...b32(rec), 0xb8, ...b32(HLE_BASE + wait), 0xcd, 0x80, 0x83, 0xc4, 0x08, 0x85, 0xc0, 0x75, 0x1c,
  0x68, ...b32(param), 0xff, 0x35, ...b32(rec), 0xb8, ...b32(callback), 0xff, 0xd0, 0x83, 0xc4, 0x08, 0xa3, ...b32(rec), 0xeb, 0x100 - 52,
  0x6a, 0x00, 0x6a, 0x00, 0xb8, ...b32(HLE_BASE + exit), 0xcd, 0x80];

/**
 * SDL's synchronisation objects, by their address: mutexes { owner, count }, semaphores { count }, conditions
 * { seq }. A wait is its call made again until it may go on; a thread waiting keeps where it is in `waits`.
 * `objects()`: the running program's Map; `waitUntil(t)`: the answer of a call that waits (hle/index.js's).
 */
export function sdlSync(lx, objects, waitUntil) {
  const waits = new Map(), at = (p) => objects().get(p >>> 0), soon = () => waitUntil(lx.mono() + 0.001);
  const s = {
    make: (p, o) => { objects().set(p >>> 0, o); return p; },
    drop: (p) => objects().delete(p >>> 0),
    count: (p) => (at(p) || { count: 0 }).count,
    /** The mutex taken: 0; -1 for none there; null when another thread holds it. */
    tryLock: (m) => { const o = at(m); if (!o) return -1; if (o.owner && o.owner !== lx.pid) return null; o.owner = lx.pid; o.count++; return 0; },
    lock: (m) => s.tryLock(m) ?? soon(),
    unlock: (m) => { const o = at(m); if (!o || o.owner !== lx.pid) return -1; if (!--o.count) o.owner = 0; return 0; },
    post: (p) => { const o = at(p); if (!o) return -1; o.count++; return 0; },
    semWait: (sem, ms) => {
      const o = at(sem); if (!o) return -1;
      if (o.count > 0) { o.count--; waits.delete(lx.pid); return 0; }
      if (ms === 0) return 1;
      let w = waits.get(lx.pid); if (!w || w.sem !== sem) waits.set(lx.pid, w = { sem, until: ms > 0 ? lx.mono() + ms / 1000 : Infinity });
      if (lx.mono() >= w.until) { waits.delete(lx.pid); return 1; }
      return waitUntil(Math.min(w.until, lx.mono() + 0.001));
    },
    signal: (c) => { const o = at(c); if (!o) return -1; o.seq++; return 0; },
    // SDL_CondWait(TimeOut): the mutex let go, a signal waited for (or the time), the mutex taken again.
    condWait: (c, m, ms) => {
      const k = lx.pid, cv = at(c); if (!cv) return -1;
      let w = waits.get(k);
      if (!w || w.c !== c) { w = { c, seq: cv.seq, until: ms >= 0 ? lx.mono() + ms / 1000 : Infinity, phase: 0, count: 0 }; waits.set(k, w); const o = at(m); w.count = o ? o.count : 0; if (o) { o.owner = 0; o.count = 0; } }
      if (w.phase === 0) {
        if (cv.seq === w.seq && lx.mono() < w.until) return waitUntil(Math.min(w.until, lx.mono() + 0.001));
        w.phase = 1; w.timedOut = cv.seq === w.seq;
      }
      const o = at(m);
      if (o && o.owner && o.owner !== k) return soon();
      if (o) { o.owner = k; o.count = w.count || 1; }
      waits.delete(k);
      return w.timedOut ? 1 : 0;                                       // SDL_MUTEX_TIMEDOUT
    },
  };
  return s;
}
