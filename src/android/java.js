// java.js — an Android application run from its own files: its manifest says which activity starts, its DEX is made
// JavaScript (dalvik.js) over Android's classes (framework.js), and its library is called through JNI.
import { dalvik } from './dalvik.js';
import { framework } from './framework.js';
import { readManifest } from './manifest.js';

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
export function javaApp(host) {
  const bytes = host.read('/AndroidManifest.xml'), dex = host.read('/classes.dex'); if (!bytes || !dex) throw new Error('world "android": an APK\'s AndroidManifest.xml and classes.dex are needed');
  const { package: pkg, launcher } = readManifest(bytes), data = `/data/data/${pkg}`;
  return {
    name: pkg, assets: '/\0', data,
    start({ state, lx, disk, backend, log, call }) {
      let tasks = [], native = null, next = 0; const EXIT = { exit: 0 };
      const exit = (n) => { EXIT.exit = n; throw EXIT; }, post = (fn, at = 0) => { tasks.push({ fn, at }); };
      const vm = dalvik({ log }), droid = framework(vm, { lx, state, disk, host, pkg, post, log, exit });
      vm.load(dex); for (const d of ['', '/files', '/cache']) disk.mkdir(data + d);
      droid.launch(`L${launcher.replace(/\./g, '/')};`);
      /** Nothing of Java's leaves here but the end of the application, by its exit or by what nothing caught. */
      const guard = (f) => {
        try { return f(); } catch (e) {
          if (e === EXIT) return lx.exit(EXIT.exit);
          if (e && e.cls) throw new Error(`mirage-android: uncaught ${vm.call(e, 'toString', '()Ljava/lang/String;')}`, { cause: e.js });
          throw e;
        }
      };
      const leave = (ask, go) => {
        if (ask.wait !== undefined) { tasks.push({ go, at: lx.mono() + ask.wait }); return 0; }
        return native(ask, (v) => guard(() => go(v)));
      };
      const run = (r, then) => guard(() => vm.drive(r, leave, then)), care = CARE[pkg] && CARE[pkg]({ vm, call });
      return {
        vm, droid, uses: (f) => { native = f; }, run,
        touch: droid.touch, key: droid.key, tilt: () => (droid.listeners.size ? droid.tilt : null),
        /** One task, or one frame, or a wait. */
        turn(x, show) {
          const now = lx.mono(), i = tasks.findIndex((t) => t.at <= now);
          if (i >= 0) { const [t] = tasks.splice(i, 1); return t.go ? guard(() => t.go()) : guard(() => vm.drive(t.fn(), leave, () => 0)); }
          const wants = droid.wants(), later = Math.min(wants || droid.listeners.size ? next : Infinity, ...tasks.map((t) => t.at));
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
