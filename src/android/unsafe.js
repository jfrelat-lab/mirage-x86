// unsafe.js — sun.misc.Unsafe, by which java.util.concurrent's own classes (those an application carries for older
// Androids) read and write a field or an array's element by its place: here a number for each field's name.

const O = 'Ljava/lang/Object;', U = 'Lsun/misc/Unsafe;', FD = 'Ljava/lang/reflect/Field;', CL = 'Ljava/lang/Class;', BASE = 16;
const SCALE = { Z: 1, B: 1, S: 2, C: 2, I: 4, F: 4, J: 8, D: 8 };

export function unsafe(vm) {
  const { define, create, find } = vm, names = [], at = new Map(), scale = (d) => SCALE[d[1]] || 4;
  /** The object and the key a place means. */
  const key = (o, n) => { const i = Number(n); return o.desc && !o.cls ? (i - BASE) / scale(o.desc) : names[i - BASE]; };
  const methods = { '<init>()V': () => {}, [`objectFieldOffset(${FD})J`]: (f) => { const p = f.f.prop; if (!at.has(p)) at.set(p, names.push(p) - 1 + BASE); return BigInt(at.get(p)); }, [`arrayBaseOffset(${CL})I`]: () => BASE, [`arrayIndexScale(${CL})I`]: (c) => scale(c.of.desc), 'park(ZJ)V': () => {} };
  for (const [n, t] of [['Int', 'I'], ['Long', 'J'], ['Object', O]]) {
    for (const v of ['', 'Volatile']) { methods[`get${n}${v}(${O}J)${t}`] = (o, i) => o[key(o, i)]; methods[`put${n}${v}(${O}J${t})V`] = (o, i, x) => { o[key(o, i)] = x; }; }
    methods[`putOrdered${n}(${O}J${t})V`] = methods[`put${n}(${O}J${t})V`];
    methods[`compareAndSwap${n}(${O}J${t}${t})Z`] = (o, i, was, x) => { const k = key(o, i); if (o[k] !== was) return 0; o[k] = x; return 1; };
  }
  define(U, { methods }); vm.constants(U, { theUnsafe: create(find(U)) });
  define('Ljava/util/concurrent/locks/LockSupport;', { methods: { [`static park(${O})V`]: () => {}, 'static unpark(Ljava/lang/Thread;)V': () => {} } });
  define('Ljava/io/ObjectStreamField;', { methods: { [`<init>(Ljava/lang/String;${CL})V`]: () => {} } });
  define('Ljava/security/PrivilegedAction;').access = 0x200; // The action runs here and now; its run() may wait, as any Java method compiled as a generator.
  define('Ljava/security/AccessController;', { methods: { [`static wait doPrivileged(Ljava/security/PrivilegedAction;)${O}`]: function* (a) { const r = vm.call(a, 'run', `()${O}`); return r && typeof r.next === 'function' && !r.cls ? yield* r : r; } } });
}
