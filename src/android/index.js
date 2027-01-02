// index.js — MIRAGE-ANDROID: an Android game whose code is native, run with no Android: its library (an APK's
// lib/x86/*.so) in a MIRAGE-LINUX address space, bionic's libc and libm (bionic.js), OpenGL ES 1 (PRISM's gl.js) and JNI
// (jni.js) in JavaScript. Its Java is run too (java.js: its DEX made JavaScript over Android's classes), or stands in an
// adapter written for one library, as the test's (`app`: start() answers the methods the library calls and the frame).
import { bionic, appDisk } from './bionic.js';
import { jni } from './jni.js';
import { gles1, gles2 } from '../../vendor/prism/src/env/gles.js';   // PRISM's OpenGL ES 1.1 and 2.0, over its gl.js
import { programs } from './process.js';
import { EGL_NATIVE } from './egl.js';
import { arch32, arch64, isElf64 } from './arch.js';
import { openSL } from './opensl.js';
import { mixer } from './sound.js';

/** A name as JNI writes it in a function's. */
const mangled = (s) => s.replace(/[^A-Za-z0-9]/g, (c) => ({ _: '_1', ';': '_2', '[': '_3', '/': '_', '.': '_' }[c] || `_0${c.charCodeAt(0).toString(16).padStart(4, '0')}`));

const BASE = 0x60000000;

/**
 * Start `so` (the library's bytes, null for an application all in Java) as `app` (javaApp of java.js, or an adapter) wants it. `gl`: libGL's entries ({ name: [sig, fn] });
 * `glError(code)`: what glGetError answers next, for what OpenGL ES refuses beyond desktop GL (gl.js's setError).
 * `host`: the image's files; `screen(w, h)`: a canvas for what its views draw; `backend`: prism-gl.js's. Leaves the CPU at the loop that calls the adapter.
 * `prism`: src/android/prism-lib.js's loadPrismLibrary, for a library PRISM compiled (`\0hle prism\n`) in place of an x86 one.
 * `browser`: the page's (src/android/browser.js), for a WebView's pages; none shows their text (src/android/web.js).
 * `kept`: what `saved()` gave in an earlier run, the application's files as it left them; `onSaved()`: it wrote again (at most once a second);
 * `openUrl(url)`: an address of the web (or mailto:) the application sends to the phone's browser, which it logs without it.
 * Returns { input, state }: `input` takes the page's touches and keys.
 */
export function loadAndroid(lx, mc, so, { app, host, gl, backend, prism = null, replace = {}, size = app.portrait ? [480, 854] : [854, 480], screen = (w, h) => new OffscreenCanvas(w, h), browser = null, kept = null, onSaved = null, openUrl = null, log = () => {}, stdio = () => {}, glError = () => {} }) {
  const cpu = mc.cpu;
  // lib/x86_64's libraries run in an x86-64 process of their own, lib/x86's in the page's (arch.js): the stubs of the
  // functions made here, the loader, the calls into the program, the threads and the main loop are the processor's.
  const arch = isElf64(so) ? arch64(lx, mc, backend) : arch32(lx, mc, backend), { x, guest, stub } = arch;
  // What an earlier run wrote is there from the start; onSaved hears, a second at most after it, that the application wrote again.
  let soon = null; const disk = appDisk(host, app.assets, app.data, arch.libDir, { kept, changed: () => { if (onSaved && !soon) soon = setTimeout(() => { soon = null; onSaved(); }, 1000); } });
  const sl = openSL({ lx, guest, stub });                    // libOpenSLES.so's
  const state = { width: size[0], height: size[1], touch: [], keys: [], held: new Set(), lean: null, place: [0, 0], frames: 0, over: false, make: screen, browser, openUrl, get screen() { return (this.sheet ||= screen(size[0], size[1])); } };
  const c = bionic({ lx, guest, disk, abi: arch.abi, spawn: arch.spawn, cwd: app.data, env: app.env || {}, log, stdio, properties: app.properties, entry: (n, needs) => resolve(n, null, needs), knows: (n, needs) => !!(late[n] || (needs.includes('libGLESv2.so') ? es2[n] : es[n])), host, objects: () => libs }), bound = Object.fromEntries(Object.entries(gl).map(([n, [sig, f]]) => [n, [sig, (...a) => f(x, ...a)]])), es = gles1(bound, guest, () => state.place, { error: glError, vendor: 'MIRAGE' }), made = new Map();
  // A library that needs libGLESv2.so has OpenGL ES 2.0 (PRISM's gles2: gl.js's programs, shaders and attributes as they are, what ES 2.0 says it is);
  // one that needs libGLESv1_CM.so, ES 1.1's fixed functions (gles1).
  const es2 = gles2(bound, guest, () => state.place, { error: glError, vendor: 'MIRAGE' });
  // What the application's Java side answers, once it runs: EGL's C functions on its Surfaces (egl.js), a Surface as a
  // native window, the addresses eglGetProcAddress gives (OpenGL ES 2.0's).
  const told = new Map(), said = (s) => { let p = told.get(s); if (!p) told.set(s, (p = guest.string(s))); return p; };
  const looping = new Map();
  const late = {
    ...sl.fns,
    ...Object.fromEntries(Object.entries(EGL_NATIVE).map(([n, sig]) => [n, [sig, (x, ...a) => game.egl[n][1](x, ...a)]])),
    eglGetProcAddress: ['p', (x, n) => resolve(x.str(n), null, ['libGLESv2.so'])],
    eglQueryString: ['pi', (x, d, n) => { const s = { 0x3053: 'MIRAGE', 0x3054: '1.4', 0x3055: '', 0x308d: 'OpenGL_ES' }[n]; return s === undefined ? 0 : said(s); }],
    ANativeWindow_fromSurface: ['pp', (x, e, s) => game.egl.window(env.of(s))], ANativeWindow_acquire: ['p', () => 0], ANativeWindow_release: ['p', () => 0],
    ANativeWindow_getWidth: ['p', (x, w) => game.egl.size(w, 0)], ANativeWindow_getHeight: ['p', (x, w) => game.egl.size(w, 1)], ANativeWindow_getFormat: ['p', () => 1], ANativeWindow_setBuffersGeometry: ['piii', () => 0],
    // The NDK's sensors: a manager with none (no accelerometer, no gyroscope), its event queue never has one.
    ASensorManager_getInstance: ['', () => 0x6f000], ASensorManager_getSensorList: ['pp', (x, m, l) => { if (l) x.w32(l, 0); return 0; }], ASensorManager_getDefaultSensor: ['pi', () => 0],
    ASensorManager_createEventQueue: ['ppipp', () => 0x6f010], ASensorManager_destroyEventQueue: ['pp', () => 0], ASensorEventQueue_enableSensor: ['pp', () => -1], ASensorEventQueue_disableSensor: ['pp', () => 0],
    ASensorEventQueue_setEventRate: ['ppi', () => 0], ASensorEventQueue_hasEvents: ['p', () => 0], ASensorEventQueue_getEvents: ['ppu', () => 0],
    // The NDK's loopers: one per thread, with nothing to wake it; pollAll waits for its timeout (ALOOPER_POLL_TIMEOUT, -3).
    ALooper_prepare: ['i', () => 0x6f020], ALooper_forThread: ['', () => 0x6f020],
    ALooper_pollAll: ['ippp', (x, ms) => { if (ms === 0) { looping.delete(lx.pid); return -3; } const now = lx.mono(), u = looping.get(lx.pid) ?? (ms < 0 ? Infinity : now + ms / 1000); if (now >= u) { looping.delete(lx.pid); return -3; } looping.set(lx.pid, u); return x.waitUntil(Math.min(u, now + 0.016)); }],
  };
  const exported = new Map(), resolve = (name, fn, needs = []) => {
    if (c.data[name]) return c.data[name](); if (sl.data[name]) return sl.data[name](); if (exported.has(name)) return exported.get(name);
    const two = needs.includes('libGLESv2.so') && !c.fns[name] && es2[name], key = two ? `es2 ${name}` : name;
    if (made.has(key)) return made.get(key);
    const own = !two && (c.fns[name] || late[name]), f = two ? es2[name] : own || es[name];
    const p = f ? stub(name, f[0], own ? f[1] : (_, ...a) => f[1](...a)) : stub(name, '', () => { throw new Error(`mirage-android: ${name} is called and not made yet`); });
    made.set(key, p); return p;
  };
  // Its libraries: the image's own, or all of an application's, those another needs before it.
  // A library PRISM compiled runs beside the Java with no CPU under it (src/android/prism-lib.js): kept, loaded among the steps.
  const isPrism = (b) => b && b.length > 11 && b[0] === 0 && String.fromCharCode(...b.subarray(1, 11)) === 'hle prism\n';
  // `NEVER`: a PRISM library's answer for a native that does not return (src/android/prism-lib.js), Java's thread left waiting.
  let plib = null; const NEVER = Symbol.for('mirage-android: never returns');
  // `replace`: libraries made here in place of the ones an application carries, by their names (sdl3.js's libSDL3.so):
  // their functions are the stubs the others link to, their Java natives answered as a PRISM library's are.
  const hles = state.replaced = [];   // (a test's picture: their state)
  const libs = [], lib = { exports: exported }, put = (bytes, base) => {
    if (replace[bytes.soname]) { const h = replace[bytes.soname]({ lx, guest, abi: arch.abi, size: [state.width, state.height], log: stdio, prefPath: `${app.data || '/data/data/app'}/files/`, assets: (n) => (host && host.lstat(`/assets/${n}`) ? host.read(`/assets/${n}`) : null),   // the APK's, as AssetManager reads them
      files: { read: (p) => disk.read(disk.norm(p)), write: (p, b) => disk.write(disk.norm(p), b) },   // the application's disk, by absolute names
      mkdir: (d) => { let at = ''; for (const part of d.split('/').filter(Boolean)) { at += `/${part}`; if (!disk.stat(at)) disk.mkdir(at); } } }); hles.push(h);
      for (const [n, [sig, f]] of Object.entries(h.fns)) exported.set(n, stub(n, sig, f)); libs.push({ name: bytes.soname, hle: h, init: [], exports: new Map(), end: base }); return base; }
    if (isPrism(bytes)) { if (!prism) throw new Error(`mirage-android: ${bytes.soname || 'the library'} is PRISM's, and no PRISM was given to load it`); libs.push({ name: bytes.soname || '', prism: bytes, init: [], exports: new Map(), end: base }); return base; }
    const l = arch.loadSo(bytes, base, resolve); l.name = bytes.soname || ''; libs.push(l); for (const [n, p] of l.exports) if (!exported.has(n)) exported.set(n, p); return (l.end + 0x1ffff) & ~0xffff; };
  if (so && app.libraries) { let base = BASE; for (const b of app.libraries(arch.libDir)) base = put(b, base); } else if (so) put(so, BASE);
  const game = app.start({ state, lx, disk, backend, log, guest, es,
    /** A function the library exports, called with no argument; `then` answers what follows. */
    call: (name, then) => guest.callThen(lib.exports.get(name), [], 'void', then), symbol: (name) => lib.exports.get(name) });
  // The application's Java, when it runs: what the library asks of it, its classes named "com/x/Y".
  const vm = game.vm, named = (c) => vm.find(c[0] === '[' ? c : `L${c};`), at_ = (cls, name, self) => {
    // An object's field, named by a class above its own that is not made here (Unity's PackageItemInfo.metaData on an
    // ApplicationInfo): found from the object's class.
    let f; try { f = vm.fieldOf({ cls: named(cls).desc, name }); } catch (e) { if (self === null || self === undefined) throw e; f = vm.fieldOf({ cls: vm.classOf(self).desc, name }); }
    return [f.static ? vm.init(f.c).statics : self, f.prop];
  };
  // A class the library found (FindClass, a jclass) given to Java is its java.lang.Class (Unity's JNIBridge proxies one).
  const asJava = (a) => (a && a.forever && typeof a.class === 'string' && vm ? vm.classObject(a.class[0] === '[' ? a.class : `L${a.class};`) : a);
  // What Java threw into a JNI call: the thread's pending exception (ExceptionOccurred), the call answering null or 0.
  const pending = new Map();
  const caught = function* (go, sig) { try { const r = go(); return r && typeof r.next === 'function' && !r.cls ? yield* r : r; } catch (e) { if (!(e && e.cls)) throw e; pending.set(lx.pid, e); return /[L[]/.test(sig.slice(sig.indexOf(')') + 1)) ? null : 0; } };
  const javaSide = vm && {
    invoke: ({ cls, name, sig, self }, given, done, park) => { const args = given.map(asJava); return game.run(caught(() => (self !== null && name !== '<init>' ? vm.call(self, name, sig, ...args) : vm.callStatic(named(cls), name, sig, ...args)), sig), done, park); },
    pending: () => pending.get(lx.pid) ?? null, clear: () => pending.delete(lx.pid),
    get: (cls, name, self) => { const [o, p] = at_(cls, name, self); return o[p]; }, set: (cls, name, self, v) => { const [o, p] = at_(cls, name, self); o[p] = v; },
    classOf: (o) => vm.classOf(o).desc.replace(/^L|;$/g, ''), superOf: (n) => { const s = named(n).super; return s && s.desc.slice(1, -1); }, isA: (o, n) => vm.instance(o, named(n)), array: vm.array, buffer: (p, n) => game.droid.buffers.at(p, n),
    create: (cls, sig, args, done) => { const o = vm.create(named(cls)); return game.run(vm.call(o, '<init>', sig, ...args.map(asJava)), () => done(o)); },
  };
  const env = jni({ guest, java: game.java || {}, fields: game.fields || {}, stub, thread: () => lx.pid, vm: javaSide, abi: arch.abi });
  // A Java thread of an application with native libraries: a native thread of its own runs its tasks (java.js's own and
  // serve), not the main loop, which native code can hold for long: FMOD's start() waits for its audio thread to end.
  { const jthreads = new Map(); let jt = 0;
    // 1 when the thread has nothing left to run; 0 after a task's turn (called again); a wait meanwhile.
    late.__mirage_java_thread = ['u', (x, k) => {
      const j = jthreads.get(k); if (!j.owned) { j.owned = true; game.own(j.body, j.thread); }
      const r = game.serve(x); if (r === null) { jthreads.delete(k); return 1; } return r;
    }];
    state.javaThread = (thread, body) => {
      if (!libs.length) return false;
      const k = ++jt, tid = guest.malloc(8), code = guest.malloc(32), fn = resolve('__mirage_java_thread'), exit = resolve('pthread_exit');
      x.write(code, arch.loopCode(k, fn, exit));   // fn(k) until it answers nonzero, then pthread_exit(0)
      jthreads.set(k, { thread, body, owned: false });
      c.fns.pthread_create[1](x, tid, 0, code, 0); return true;   // bionic's: its stack known to pthread_getattr_np (Mono checks it)
    };
  }


  // A native method Java calls: registered by the library, or exported by its name.
  let child = null; if (game.uses) game.uses((ask, then) => {
    if (ask.program) { child ||= programs({ lx, cpu, guest, disk, stub, log, properties: app.properties, base: (Math.max(BASE, ...libs.map((l) => l.end)) + 0x1ffff) & ~0xffff }); return child(ask, then); }
    const { cls, method: m, self, args } = ask;
    // A PRISM library's or a library made here: its answer, or nothing for a native that does not return, or a function
    // given `then` that enters the program first.
    const by = plib && plib.has(m.name) ? plib : hles.find((h) => h.has(m.name, cls.name));
    if (by) { let v; try { v = by.call(m.name, self, args, m.sig); } catch (e) { if (!(e && e.cls)) throw e; return then(undefined, e); } return v === NEVER ? 0 : typeof v === 'function' ? v(then) : then(v); }
    // Registered for its class, else exported under its class's name, else registered by another class under its name.
    const short = `Java_${mangled(cls.name)}_${mangled(m.name)}`, n = env.natives.get(`${cls.name.replace(/\./g, '/')}.${m.name}`);
    const fn = n ? n.fn : lib.exports.get(short) || lib.exports.get(`${short}__${mangled(m.args.join(''))}`) || env.natives.get(m.name)?.fn;
    // None: Java gets the UnsatisfiedLinkError Android throws, which an application may catch.
    if (!fn) return then(undefined, vm.raise('Ljava/lang/UnsatisfiedLinkError;', `No implementation found for ${cls.name}.${m.name}${m.sig}`));
    const typed = args.map((v, i) => { const t = m.args[i]; return 'ZBSCI'.includes(t) ? ['I', v] : t === 'J' || t === 'F' || t === 'D' ? [t, v] : ['L', env.ref(v)]; });
    const t = m.ret;
    const frame = env.enter();
    return arch.call(fn, [['L', env.env], ['L', env.ref(self || { class: cls.desc.slice(1, -1) })], ...typed], t, (r) => { const v = t === 'V' ? undefined : t === 'J' ? BigInt(r) : t === 'F' ? Math.fround(r) : t === 'D' ? r : t === 'Z' ? r & 255 : t === 'B' ? (r << 24) >> 24 : t === 'S' ? (r << 16) >> 16 : t === 'C' ? r & 65535 : t === 'I' ? r | 0 : env.of(r); env.leave(frame); return then(v); });
  });
  // The application's life: its constructors, JNI_OnLoad, then the adapter's `frame` at each turn, sixty a second at
  // most and one in flight. Each step may call the library and goes on when it returns.
  // A program over SDL 3 (PRISM's, or the application's own over libSDL3.so made here) draws one RGBA frame a turn
  // (`screen`), shown as the page's picture over SDL's Surface; its sound is a stream of the machine's mixer.
  let picture = null, stream = null;
  const shown = { present() { if (!picture || typeof OffscreenCanvas === 'undefined') return null; const [f, w, h] = picture, c = new OffscreenCanvas(w, h);
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(f.buffer, f.byteOffset, w * h * 4), w, h), 0, 0); return c.transferToImageBitmap(); }, resize() {} };
  const sdlHost = {
    screen: (f, w, h) => { picture = [f, w, h]; state.frames++; if (backend.swap) backend.swap(); },
    sound: () => (stream ||= (() => { const t = mixer({ lx }).stream(44100); t.start(); return t; })()),
    surface: () => { const s = vm.holds('Lorg/libsdl/app/SDLActivity;') && vm.callStatic(vm.find('Lorg/libsdl/app/SDLActivity;'), 'getNativeSurface', '()Landroid/view/Surface;'); return !!s && game.egl.drawn(s); },
  };
  const steps = libs.flatMap((l) => l.hle ? [() => {
    // A library made here: its turns tasks of the main loop that enter the program, SDL_main entered with `argv`.
    l.hle.attach({ ...sdlHost, later: (go, at) => game.later(go, at), env: () => env.env,
      // The version SDLActivity's Java was built with (its SDL_MAJOR/MINOR/MICRO_VERSION), which it checks the library's against.
      version: () => { const c = vm.find('Lorg/libsdl/app/SDLActivity;'), v = ['MAJOR', 'MINOR', 'MICRO'].map((n) => { const f = c.fields.get(`SDL_${n}_VERSION`); return f && c.statics[f.prop]; });
        return v.every((n) => typeof n === 'number') ? v.join('.') : null; },
      activity: () => env.ref(vm.callStatic(vm.find('Lorg/libsdl/app/SDLActivity;'), 'getContext', '()Landroid/content/Context;')),
      main: (argv) => { const f = lib.exports.get('SDL_main'); if (!f) throw new Error('mirage-android: no SDL_main in the application\'s libraries');
        const w = arch.word, vec = guest.malloc(w * (argv.length + 1)); guest.fill(vec, w * (argv.length + 1), 0); argv.forEach((a, i) => guest.set32(vec + w * i, guest.string(a)));
        return guest.callThen(f, [argv.length, vec], 'i32', () => 0); } });
    if (backend.drawnBy) backend.drawnBy(shown); return 0;
  }] : l.prism ? [() => {
    // Its turns are posted on the main loop, a sixtieth of a second apart.
    plib = prism(l.prism, { java: javaSide, disk, cwd: app.data || '/', clock: () => lx.now(), log: stdio, name: l.name, size: [state.width, state.height],
      charge: (ms) => { if (!lx.realTime) cpu.cycles += Math.ceil(ms / 1000 * (mc.cyclesPerSecond || 1e8)); },
      every: (fn) => { const tick = () => { if (fn()) game.post(tick, lx.mono() + 1 / 60); }; game.post(tick, 0); },
      ...sdlHost });
    state.prism = plib;   // (its gl or its frame for a test's picture)
    if (plib.sdl) { if (backend.drawnBy) backend.drawnBy(shown); return 0; }
    plib.load(); plib.gl.resize(state.width, state.height);
    if (backend.drawnBy) backend.drawnBy(plib.gl); return 0;
  }] : [...l.init.map((fn) => () => guest.callThen(fn, [], 'void', () => 0)), () => { const f = l.exports.get('JNI_OnLoad'); return f ? guest.callThen(f, [env.vm, 0], 'i32', () => 0) : 0; }]);
  /** A native method registered by the library, called with its arguments by its signature; `then` gets what it answers. */
  const native = (name, args, then = () => 0) => {
    if (plib && plib.has(name)) return then(plib.call(name, null, args, plib.natives.get(name)?.sig ?? '()V'));
    const n = env.natives.get(name); if (!n) throw new Error(`mirage-android: the library registered no ${name}`);
    const types = n.sig.slice(1, n.sig.indexOf(')')).match(/\[*(?:L[^;]*;|[A-Z])/g) || [];
    return arch.call(n.fn, [['L', env.env], ['L', env.ref({ class: app.name })], ...args.map((v, i) => (types[i] === 'D' || types[i] === 'F' ? [types[i], v] : ['L', typeof v === 'string' ? env.ref(v) : Number(v) >>> 0]))], 'I', then);
  };
  let begun = false, next = 0;
  const turn = () => {
    if (steps.length) return steps.shift()();
    if (!begun) { begun = true; backend.setVideoMode(state.width, state.height, true); return game.begin ? game.begin(native) : 0; }
    if (game.turn) return game.turn(x, () => backend.swap());
    const now = lx.mono();
    if (now < next) return x.waitUntil(next);
    if (backend.swapReady && !backend.swapReady()) return x.waitUntil(now + 0.001);
    next = Math.max(next + 1 / 60, now - 1 / 60);
    return game.frame(native, () => { backend.swap(); return 0; });
  };
  arch.enter(turn, app.name);
  return { state, disk, game,
    /** What the application wrote in its data directory, copied ({ path, data } | { path, dir: true } | { path, gone: true }): `kept` for the next run. */
    saved: () => disk.saved(app.data),
    /** No more onSaved (the machine stopped). */
    quiet() { clearTimeout(soon); soon = null; onSaved = null; },
    input: {
      touch(kind, px, py, finger = 0) { game.touch && game.touch(kind, Math.round(px), Math.round(py), finger); mc.blocked = false; },
      key(down, scan, e0) { const k = (e0 ? 0xe000 : 0) | scan; if (down === state.held.has(k)) return; if (down) state.held.add(k); else state.held.delete(k); game.key && game.key(down, k); mc.blocked = false; },
      /** A letter typed, for the text being written if there is one. */
      type(letter) { game.type && game.type(letter); mc.blocked = false; },
      /** The phone leant by hand, [right, towards you] from -1 to 1, or null: the arrow keys' again. */
      lean(to) { state.lean = to; },
      /** How it leans now; null when the game does not listen to the accelerometer. */
      tilt: () => (game.tilt ? game.tilt() : null),
      /** Whether the application waits for text: a field it writes in, or its keyboard asked for (InputMethodManager). */
      typing: () => !!(game.typing && game.typing()),
    } };
}
