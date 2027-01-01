// java.js — an Android application run from its own files: its manifest says which activity starts, its DEX is made
// JavaScript (dalvik.js) over Android's classes (framework.js), and its library is called through JNI.
import { dalvik } from './dalvik.js';
import { framework } from './framework.js';
import { readManifest } from './manifest.js';
import { needs, isProgram } from './elf.js';
import { readResources } from './resources.js';

/**
 * What an application's own faults need, by package. Tux Rider: the track Tux leaves is one strip, two vertices a frame,
 * in arrays of 1024 its library never checks: a slide of fifteen seconds with no jump wrote over its own state. It is
 * broken now and then, as when Tux takes off.
 */
const CARE = {
  'com.drodin.tuxrider': ({ vm, call }) => {
    let raced = 0; const mode = () => { const v = vm.find('Lcom/drodin/tuxrider/MainActivity;'), f = vm.fieldOf({ cls: v.desc, name: 'mMainView' }), view = v.statics[f.prop]; return view ? view[vm.fieldOf({ cls: view.cls.desc, name: 'gameMode' }).prop] : 0; };
    return (then) => (mode() === 6 && ++raced % 480 === 0 ? call('break_track_marks', then) : then());
  },
};

/** The application in `host` (an APK's files), as loadAndroid's `app`. */
// The screen's way up: the launcher's, or, where it says none (Jetpack Joyride's opens the game's, sensorLandscape), the
// one all the activities that say one agree on, when that is a landscape one.
const WIDE = [0, 6, 8, 11];
/**
 * The tasks posted to the main loop and to the native threads of Java's own threads, by owner (`pid`, undefined: the main
 * loop's): each a heap by time, then by order posted, the one a turn takes. Taken back (unpost), a task is marked and left
 * where it is until it comes to the top. Cut the Rope's preferences post a task for each of the 53,000 values its library
 * writes as it starts: a list looked through at each turn took a minute over them.
 */
class Tasks {
  constructor() { this.heaps = new Map(); this.all = new Set(); this.seq = 0; }
  static before(a, b) { return a.at < b.at || (a.at === b.at && a.seq < b.seq); }
  push(t) {
    t.seq = this.seq++; this.all.add(t);
    let h = this.heaps.get(t.pid); if (!h) this.heaps.set(t.pid, (h = []));
    let i = h.push(t) - 1;
    while (i > 0) { const up = (i - 1) >> 1; if (!Tasks.before(h[i], h[up])) break; [h[i], h[up]] = [h[up], h[i]]; i = up; }
  }
  /** The owner's next task, or null. */
  first(pid) { const h = this.heaps.get(pid); while (h && h.length && h[0].gone) Tasks.pop(h); return h && h.length ? h[0] : null; }
  /** It, taken. */
  take(pid) { const t = this.first(pid); if (t) { Tasks.pop(this.heaps.get(pid)); this.all.delete(t); } return t; }
  static pop(h) {
    const last = h.pop(); if (!h.length) return;
    h[0] = last; let i = 0;
    for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h.length && Tasks.before(h[l], h[m])) m = l; if (r < h.length && Tasks.before(h[r], h[m])) m = r; if (m === i) break; [h[i], h[m]] = [h[m], h[i]]; i = m; }
  }
  remove(which) { for (const t of this.all) if (which(t)) { t.gone = true; this.all.delete(t); } }
  some(which) { for (const t of this.all) if (which(t)) return true; return false; }
}

export function orientation(activities, launcher) {
  const own = (activities[launcher] || {}).screenOrientation; if (own !== undefined) return own;
  const said = Object.values(activities).map((a) => a.screenOrientation).filter((o) => o !== undefined);
  return said.length && said.every((o) => WIDE.includes(o)) ? said[0] : undefined;
}

export function javaApp(host) {
  const bytes = host.read('/AndroidManifest.xml'), dex = host.read('/classes.dex'), more = []; for (let n = 2, b; host.lstat(`/classes${n}.dex`) && (b = host.read(`/classes${n}.dex`)); n++) more.push(b); if (!bytes || !dex) throw new Error('world "android": an APK\'s AndroidManifest.xml and classes.dex are needed');
  const { package: pkg, launcher, application, activities, permissions, receivers, providers, meta, components, version, least } = readManifest(bytes), sdk = Math.max(23, least), data = `/data/data/${pkg}`, dpi = 240, held = orientation(activities, launcher);
  return {
    /** Which way the phone is held: as the first activity asks, else upright. */
    portrait: !WIDE.includes(held),
    name: pkg, assets: '/\0', data, properties: { 'ro.build.version.sdk': String(sdk) },
    /** The bytes of its libraries (lib/x86's, or `dir`'s: lib/x86_64), one that another needs before it. */
    libraries(dir = '/lib/x86') {
      const at = new Map(host.list(dir).filter((n) => n.endsWith('.so')).sort().map((n) => [n, host.read(`${dir}/${n}`)])), out = [], seen = new Set();
      const add = (n) => { if (seen.has(n)) return; seen.add(n); const b = at.get(n); if (!b || isProgram(b)) return; for (const k of needs(b)) add(k); b.soname = n; out.push(b); };
      for (const n of at.keys()) add(n); return out;
    },
    start({ state, lx, disk, backend, log, call, guest, es }) {
      const EXIT = { exit: 0 }, tasks = new Tasks(); let native = null, next = 0, viewsAt = -1, on = null;   // `on`: the thread that runs
      // The native threads that run a Java thread of their own (src/android/index.js): the tasks they own (`pid`) are theirs, not the main loop's.
      const owners = new Set();
      // A native thread of the library's that calls Java (JNI) is a Thread of its own there, as AttachCurrentThread makes it
      // on Android, not the main one: the first thread (the process's) is the main one.
      const first = lx.pid, natives = new Map(), attached = () => { const t = lx.pid; if (t === first) return null; let o = natives.get(t); if (!o) { o = Object.assign(vm.create(vm.find('Ljava/lang/Thread;')), { called: `Thread-${t}`, alive: true }); natives.set(t, o); } return o; };
      state.swap = () => backend.swap();   // for a game that drives EGL itself (its eglSwapBuffers)
      const exit = (n) => { EXIT.exit = n; throw EXIT; }, post = (fn, at = 0, of = null, what = null, on = null) => { tasks.push({ fn, at, of, what, on }); };
      /** Take back what was posted for `of` (a Runnable, a Handler and its message). */
      const unpost = (of, what = null) => tasks.remove((t) => t.of === of && (what === null || t.what === what)), posted = (of, what = null) => tasks.some((t) => t.of === of && (what === null || t.what === what));
      const portrait = state.height > state.width, dp = (n) => Math.round((n * 160) / dpi); state.dpi = dpi;
      const table = host.read('/resources.arsc'), res = table && readResources(table, { language: 'en', country: 'US', dpi, width: dp(state.width), height: dp(state.height), portrait, sdk });
      const vm = dalvik({ log }), droid = framework(vm, { lx, state, disk, host, pkg, version, sdk, meta, components, post, unpost, posted, res, activities, permissions, receivers, log, exit, thread: () => on ?? attached(), guest, es });
      vm.load(dex, ...more); for (const d of ['', '/files', '/cache']) disk.mkdir(data + d);
      state.application = application; state.label = (activities[launcher] || {}).label;   // ApplicationInfo's name, its label
      droid.launch(`L${launcher.replace(/\./g, '/')};`, application && `L${application.replace(/\./g, '/')};`, providers.map((q) => `L${q.name.replace(/\./g, '/')};`));
      /** Nothing of Java's leaves here but the end of the application, by its exit or by what nothing caught. */
      const guard = (f) => {
        try { return f(); } catch (e) {
          if (e === EXIT) return lx.exitGroup ? lx.exitGroup(EXIT.exit) : lx.exit(EXIT.exit);
          const lost = e instanceof TypeError && /([\w$]+\$\d+) is not a function/.exec(e.message), m = lost && vm.named(lost[1]); if (m) throw new Error(`mirage-android: ${m[0]}${m[1]} is not made here`, { cause: e });
          if (e && e.cls) {
            const told = (x) => { try { return vm.atOnce(x, 'toString', '()Ljava/lang/String;'); } catch { return `${x.cls.name}: ${x.message}`; } }; let why = told(e); for (let c = e.cause, n = 0; c && c.cls && n < 5; c = c.cause, n++) why += `, caused by ${told(c)}`;
            throw new Error(`mirage-android: uncaught ${why}`, { cause: e.js });
          }
          throw e;
        }
      };
      const leave = (ask, go) => {
        if (ask.wait !== undefined) { tasks.push({ go, at: lx.mono() + ask.wait, on, pid: owners.has(lx.pid) ? lx.pid : undefined }); return 0; }
        const by = on; return native(ask, (v, error) => { on = by; return guard(() => go(v, error)); });
      };
      // `park(seconds, go)`: a wait spent by whoever started the run (a JNI call: its native thread), not by the task list;
      // null leaves it to the task list.
      const run = (r, then, park) => guard(() => vm.drive(r, park ? (ask, go) => { if (ask.wait === undefined) return leave(ask, go); const by = on, r = park(ask.wait, () => { on = by; return guard(() => go()); }); return r === null ? leave(ask, go) : r; } : leave, then)), care = CARE[pkg] && CARE[pkg]({ vm, call });
      return {
        vm, droid, egl: droid.egl, uses: (f) => { native = f; }, run, post: (fn, at) => post(fn, at), later: (go, at) => { tasks.push({ go, at, of: null, what: null, on: null }); },
        touch: droid.touch, key: droid.key, type: droid.type, typing: () => !!state.ime, tilt: () => (droid.listeners.size ? droid.tilt : null),
        /**
         * A Java thread's own native thread: `own(fn, thread)` makes this one its owner and posts its run; `serve(x)` runs a
         * task of its own that is due (what that answers), or waits for the next (null when it has none left).
         */
        own(fn, thread) { owners.add(lx.pid); tasks.push({ fn, at: 0, of: null, what: null, on: thread, pid: lx.pid }); },
        serve(x) {
          const me = lx.pid, now = lx.mono(), soon = tasks.first(me);
          if (soon && soon.at <= now) { const t = tasks.take(me); on = t.on; return t.go ? guard(() => t.go()) : guard(() => vm.drive(t.fn(), leave, () => 0)); }
          if (!soon) { owners.delete(me); return null; }
          return x.waitUntil(Math.min(soon.at, now + 0.1));
        },
        /** One task, or one frame, or a wait. */
        turn(x, show) {
          const now = lx.mono(), soon = tasks.first(undefined);   // the earliest due, first posted first (the main loop's)
          if (soon && soon.at <= now) { const t = tasks.take(undefined); on = t.on; return t.go ? guard(() => t.go()) : guard(() => vm.drive(t.fn(), leave, () => 0)); }
          on = null;                                               // what is drawn is the first thread's
          // The views are drawn once a frame at most: with a GL renderer that wants frames, the frame below advances `next`,
          // so a view marked again at each drawing does not take every turn and starve the renderer.
          const wants = droid.wants(), stale = droid.ui.dirty; if (stale && now >= next && viewsAt !== next) { viewsAt = next; if (!wants) next = Math.max(next + 1 / 60, now - 1 / 60); return run(droid.ui.draw(), () => { state.frames++; return 0; }); }
          const later = Math.min(wants || stale || droid.listeners.size ? next : Infinity, soon ? soon.at : Infinity);
          if (now < later) return x.waitUntil(Math.min(later, now + 0.1));
          if (wants && backend.swapReady && !backend.swapReady()) return x.waitUntil(now + 0.001);
          next = Math.max(next + 1 / 60, now - 1 / 60);
          const draw = () => (wants ? run(droid.frame(), () => { show(); return 0; }) : 0);
          return run(droid.sense(), () => (care && wants ? care(draw) : draw()));
        },
      };
    },
  };
}
