// tuxrider.js — Tux Rider (com.drodin.tuxrider, GPL-2.0-or-later; Tux Racer for Android, 2012-2020): what its Java did.
//
// Its library registers two native methods, resize(width, height) and render(touchX, touchY, turn, key, special, released),
// which answers the game's mode (-1: it ends; 6: the race), and calls back seven static ones, all for the sound. The Java
// queued one key a frame: 113 for Back, 101 (the jump) for a finger held during a race, and for the phone's tilt the four
// special keys below, `turn` saying how far to the side (-1 to 1). Here the arrows tilt, the space bar and the mouse jump.
const RACING = 6, NONE = -1, JUMP = 101, BACK = 113, AWAY = [-1000, -1000];
const LEFT = 0xe04b, RIGHT = 0xe04d, SPACE = 0x39, ENTER = 0x1c, ESC = 0x01;
const TILT = { 0xe048: 1, 0xe050: 2, [RIGHT]: 3, [LEFT]: 4 };               // forward (paddle), back (brake), right, left

export const tuxrider = {
  name: 'com/drodin/tuxrider/NativeLib', library: 'libtuxrider.so', assets: '/assets/files', data: '/data/data/com.drodin.tuxrider/files',
  sound: (name, music) => `/assets/files/${music ? `music/${name}.mp3` : `sounds/${name}.ogg`}`,
  env: { HOME: '/data/data/com.drodin.tuxrider/files' },
  start({ state, lx, call }) {
    const keys = [], places = [], calls = [], down = new Set(); let mode = 0, turn = 0, raced = 0, at = [0, 0];
    const sound = (what) => (...a) => { calls.push([what, ...a]); if (state.sound) state.sound[what]?.(...a); };
    // A key pressed in a race, and its release wherever it comes.
    const race = (code, special, on) => { if (on ? mode === RACING && !down.has(code) : down.has(code)) { if (on) down.add(code); else down.delete(code); keys.push([code, special, !on]); } };
    return {
      calls, mode: () => mode,
      fields: { DATA_DIR: tuxrider.data, soundEnabled: 1, videoQuality: 2, viewMode: 1 },
      java: { OnStartSound: sound('start'), OnStopSound: sound('stop'), OnVolumeSound: sound('volume'), OnStopAllSounds: sound('stopAll'), UnloadSounds: sound('unload'), OnStartMusic: sound('music'), OnStopMusic: sound('stopMusic') },
      touch(kind, x, y) {
        // The library sees a touch by both coordinates having changed, and its end a frame later: a mouse, unlike a
        // finger, clicks the same place twice, so one off the screen comes between.
        if (kind === 'down') places.push(AWAY, AWAY, [x, y]);
        if (kind !== 'move') race(JUMP, false, kind === 'down');
      },
      key(on, k) {
        if (k === ESC && on) keys.push([BACK, false, false], [BACK, false, true]);
        if (k === SPACE || k === ENTER) race(JUMP, false, on);
        if (TILT[k]) race(TILT[k], true, on);
      },
      begin: (native) => native('resize', [state.width, state.height]),
      frame(native, shown) {
        const want = (state.held.has(RIGHT) ? 1 : 0) - (state.held.has(LEFT) ? 1 : 0), [key, special, released] = keys.shift() || [NONE, false, false];
        at = places.shift() || at;
        turn += Math.max(-0.12, Math.min(0.12, want - turn));             // the arrows lean as a hand tilts
        const render = () => native('render', [at[0], at[1], turn, key, special, released], (v) => { mode = v; return v === NONE ? lx.exit(0) : shown(); });
        // The track Tux leaves is one strip, two vertices a frame, in arrays of 1024 the library never checks: a slide of
        // fifteen seconds with no jump wrote over its own state. Broken now and then, as when Tux takes off.
        return mode === RACING && ++raced % 480 === 0 ? call('break_track_marks', render) : render();
      },
    };
  },
};
