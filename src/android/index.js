// index.js — MIRAGE-ANDROID: an Android game whose code is native, run with no Android: its library (an APK's
// lib/x86/*.so) in a MIRAGE-LINUX address space, bionic's libc and libm (bionic.js), OpenGL ES 1 (PRISM's gl.js) and JNI
// (jni.js) in JavaScript. What the game's few Java classes did -- the loop that draws, the touch and the sounds -- is an
// adapter written for it (src/android/apps): the way of the PS Vita's .so loaders. No Dalvik here.
import { loadSo } from './elf.js';
import { bionic, appDisk } from './bionic.js';
import { jni } from './jni.js';
import { hleDispatch } from '../hle/index.js';
import { HLE_BASE } from '../hle/elfso.js';
import { pagedGuest } from '../hle/guest.js';

const BASE = 0x60000000, STACK_TOP = 0x30000000, STACK = 1 << 20, TLS_SEL = 0x3b;

/** OpenGL ES 1's own functions over OpenGL 1's: those that take floats where OpenGL's take doubles. */
function esEntries(gl) {
  const via = (name, sig, as = name) => { const f = gl[as]; return f && [sig, (x, ...a) => f[1](x, ...a)]; };
  return { ...gl, glFrustumf: via('glFrustumf', 'ffffff', 'glFrustum'), glOrthof: via('glOrthof', 'ffffff', 'glOrtho'), glClearDepthf: via('glClearDepthf', 'f', 'glClearDepth'), glDepthRangef: via('glDepthRangef', 'ff', 'glDepthRange') };
}

/**
 * Start `so` (the library's bytes) as `app` (src/android/apps) wants it. `gl`: libGL's entries ({ name: [sig, fn] });
 * `host`: the image's files; `backend`: prism-gl.js's. Leaves the CPU at the loop that calls the adapter.
 * Returns { input, state }: `input` takes the page's touches and keys.
 */
export function loadAndroid(lx, mc, so, { app, host, gl, backend, size = [854, 480], log = () => {} }) {
  const mem = mc.mem, cpu = mc.cpu;
  lx.prepareSpace();
  const table = [], x = hleDispatch(lx, mem, cpu, table, backend), guest = pagedGuest(lx, mem);
  lx.lazy.push([STACK_TOP - STACK, STACK_TOP]); lx.mapRange(STACK_TOP - 0x4000, STACK_TOP, true);
  // A stub of `mov eax, id ; int 80h ; ret` in the program's memory, one a function.
  let at = 0, end = 0;
  const stub = (name, sig, fn) => {
    if (at + 8 > end) { at = lx.alloc(0x1000); end = at + 0x1000; }
    const v = (HLE_BASE + table.push({ name, sig, fn, lib: null }) - 1) >>> 0, p = at; at += 8;
    lx.wrBytes(p, Uint8Array.of(0xb8, v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24, 0xcd, 0x80, 0xc3)); return p;
  };
  const disk = appDisk(host, app.assets, app.data);
  const c = bionic({ lx, guest, disk, cwd: app.data, env: app.env || {}, log }), es = esEntries(gl), made = new Map();
  const resolve = (name) => {
    if (c.data[name]) return c.data[name]();
    if (made.has(name)) return made.get(name);
    const f = c.fns[name] || es[name];
    const p = f ? stub(name, f[0], f[1]) : stub(name, '', () => { throw new Error(`mirage-android: ${name} is called and not made yet`); });
    made.set(name, p); return p;
  };
  const lib = loadSo(lx, so, BASE, resolve);
  const state = { width: size[0], height: size[1], touch: [], keys: [], held: new Set() };
  const game = app.start({ state, lx, disk, backend, log,
    /** A function the library exports, called with no argument; `then` answers what follows. */
    call: (name, then) => guest.callThen(lib.exports.get(name), [], 'void', then) });
  const env = jni({ guest, java: game.java || {}, fields: game.fields || {}, stub });
  // The application's life: its constructors, JNI_OnLoad, then the adapter's `frame` at each turn, sixty a second at
  // most and one in flight. Each step may call the library and goes on when it returns.
  const steps = lib.init.map((fn) => () => guest.callThen(fn, [], 'void', () => 0));
  steps.push(() => { const f = lib.exports.get('JNI_OnLoad'); return f ? guest.callThen(f, [env.vm, 0], 'i32', () => 0) : 0; });
  const f64 = (v) => [...new Uint32Array(new Float64Array([v]).buffer)];
  /** A native method registered by the library, called with its arguments by its signature; `then` gets what it answers. */
  const native = (name, args, then = () => 0) => {
    const n = env.natives.get(name); if (!n) throw new Error(`mirage-android: the library registered no ${name}`);
    const types = n.sig.slice(1, n.sig.indexOf(')')).match(/\[*(?:L[^;]*;|[A-Z])/g) || [];
    return guest.callThen(n.fn, [env.env, env.ref({ class: app.name }), ...args.flatMap((v, i) => (types[i] === 'D' ? f64(v) : types[i] === 'F' ? [new Uint32Array(new Float32Array([v]).buffer)[0]] : [typeof v === 'string' ? env.ref(v) : Number(v) >>> 0]))], 'i32', then);
  };
  let begun = false, next = 0;
  const turn = stub('android turn', '', () => {
    if (steps.length) return steps.shift()();
    if (!begun) { begun = true; backend.setVideoMode(state.width, state.height, true); return game.begin ? game.begin(native) : 0; }
    const now = lx.mono();
    if (now < next) return x.waitUntil(next);
    if (backend.swapReady && !backend.swapReady()) return x.waitUntil(now + 0.001);
    next = Math.max(next + 1 / 60, now - 1 / 60);
    return game.frame(native, () => { backend.swap(); return 0; });
  });
  const loop = lx.alloc(64); lx.wrBytes(loop, Uint8Array.of(0xb8, turn & 255, (turn >>> 8) & 255, (turn >>> 16) & 255, turn >>> 24, 0xff, 0xd0, 0xeb, 0xf7));   // mov eax, turn ; call eax ; jmp
  // GS: bionic's thread block, whose word at 14h is the stack protector's.
  const tls = lx.alloc(0x1000); x.w32(tls, tls); x.w32(tls + 0x14, 0x5bd1e995);
  lx.setDesc(TLS_SEL >> 3, tls, 0xfff, 0xf2, 0x40);
  lx.enterUser(loop, STACK_TOP - 0x100, {});
  cpu.setSeg(5, TLS_SEL);
  lx.exe = app.name;
  return { state, disk, game,
    input: {
      touch(kind, px, py) { game.touch && game.touch(kind, Math.round(px), Math.round(py)); mc.blocked = false; },
      key(down, scan, e0) { const k = (e0 ? 0xe000 : 0) | scan; if (down === state.held.has(k)) return; if (down) state.held.add(k); else state.held.delete(k); game.key && game.key(down, k); mc.blocked = false; },
    } };
}

/** The adapters by name (machine.android). */
export const APPS = { tuxrider: () => import('./apps/tuxrider.js').then((m) => m.tuxrider) };
