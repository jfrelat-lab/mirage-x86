// sdl-java.js — what SDL's own Java (org.libsdl.app.SDLActivity, SDL 3) asks of its native side, answered from PRISM's
// SDL 3 (vendor/prism/src/env/sdl3.js's state): fingers, keys, pause and quit in, nativeRunMain the program's start.
// Shared by a program PRISM compiled in place of libSDL3.so and libmain.so (prism-lib.js) and by an application's own
// x86 libmain.so over libSDL3.so made here (sdl3.js).

/** What a native that does not return answers (Java's thread left waiting), as index.js knows it. */
export const NEVER = Symbol.for('mirage-android: never returns');

// Android's key codes, as SDL's Java hands them to onNativeKeyDown, and SDL's scan codes: Back (AC_BACK), the D-pad, Enter,
// Escape, the space bar, letters and digits.
export const SCAN = { 4: 270, 19: 82, 20: 81, 21: 80, 22: 79, 23: 40, 66: 40, 111: 41, 62: 44, 67: 42, 61: 43, 59: 225, 60: 229, 113: 224, 114: 228, 57: 226, 58: 230,
  ...Object.fromEntries(Array.from({ length: 26 }, (_, i) => [29 + i, 4 + i])), 7: 39, ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [8 + i, 30 + i])) };
// MotionEvent's actions: down and pointer down, up, pointer up and cancel, move.
export const TOUCH = { 0: 'down', 5: 'down', 1: 'up', 6: 'up', 3: 'up', 2: 'move' };

/**
 * SDL 3's clock (vendor/prism/src/env/clock.js's form) over `seconds`, the guest's: milliseconds from its start, as
 * SDL_GetTicks counts them. The guest's stands still while the program runs, so each reading moves this one a little
 * and SDL_Delay by the delay, as virtualClock does: a frame limiter that reads SDL_GetTicks until its time comes had
 * spun 54 s on one frame (and milliseconds since 1970 overflowed an int).
 */
export function sdlClock(seconds) {
  const t0 = seconds(), guest = () => (seconds() - t0) * 1000; let t = 0;
  return { virtual: false, now: () => Math.floor(t = Math.max(t + 1 / 1024, guest())), peek: () => Math.floor(Math.max(t, guest())), delay: (n) => { if (n > 0) t = Math.max(t, guest()) + n; } };
}

/**
 * SDLActivity's natives over `S` (PRISM's SDL 3 state) for a surface of `size`: `run()` is nativeRunMain's answer, once;
 * `paused(p)` hears nativePause and nativeResume. The natives not here answer Java's zero (index.js).
 */
export function sdlNatives(S, { size: [w, h], run, paused = () => {} }) {
  let running = false;
  return {
    nativeGetVersion: () => '3.4.8', nativeGetHint: () => null, nativeGetHintBoolean: (name, dflt) => dflt, nativeAllowRecreateActivity: () => false,
    nativeCheckSDLThreadCounter: () => 0, onNativeSoftReturnKey: () => false,
    // A finger's id one more than Java's, as SDL's Android_OnTouch makes it: 0 is no finger (Anarch asserts it).
    onNativeTouch: (dev, finger, action, x, y) => { const k = TOUCH[action]; if (k) S.touch(k, x * w, y * h, finger + 1); },
    onNativeKeyDown: (k) => { if (SCAN[k]) S.key(SCAN[k], true); }, onNativeKeyUp: (k) => { if (SCAN[k]) S.key(SCAN[k], false); },
    nativePause: () => { paused(true); }, nativeResume: () => { paused(false); }, nativeSendQuit: () => S.quit(), nativeQuit: () => S.quit(),
    nativeRunMain: () => { if (running) return NEVER; running = true; return run(); },
  };
}

/** `n` frames of PRISM's mono mix, as the stereo floats the machine's mixer takes, written to `s` until it holds `ahead`. */
export function fill(s, mix, ahead = 4410) {
  while (s.pending() < ahead) { const m = mix(1024), st = new Float32Array(2048); for (let i = 0; i < 1024; i++) st[2 * i] = st[2 * i + 1] = m[i]; s.write(st); }
}
