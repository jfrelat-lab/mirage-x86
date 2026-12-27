// jni.js — the Java Native Interface as an application's library sees it, with no Java behind: a JNIEnv whose functions
// are JavaScript's. A class is its name, a method its name and signature; `java[name]` (the application's adapter,
// src/android/apps) answers a call to one, its arguments decoded by the signature. RegisterNatives gives `natives`,
// the library's functions Java would call.

/** JNI functions by their place in the table (jni.h), with the letters of their arguments after `env`. */
const TABLE = {
  4: ['GetVersion', ''], 6: ['FindClass', 'p'], 15: ['ExceptionOccurred', ''], 16: ['ExceptionDescribe', ''], 17: ['ExceptionClear', ''], 21: ['NewGlobalRef', 'p'], 22: ['DeleteGlobalRef', 'p'],
  23: ['DeleteLocalRef', 'p'], 25: ['NewLocalRef', 'p'], 31: ['GetObjectClass', 'p'], 33: ['GetMethodID', 'ppp'], 113: ['GetStaticMethodID', 'ppp'], 94: ['GetFieldID', 'ppp'], 144: ['GetStaticFieldID', 'ppp'],
  164: ['GetStringUTFLength', 'p'], 167: ['NewStringUTF', 'p'], 168: ['GetStringUTFLength', 'p'], 169: ['GetStringUTFChars', 'pp'], 170: ['ReleaseStringUTFChars', 'pp'],
  215: ['RegisterNatives', 'ppp'], 219: ['GetJavaVM', 'p'], 228: ['ExceptionCheck', ''],
};
const KINDS = ['Object', 'Boolean', 'Byte', 'Char', 'Short', 'Int', 'Long', 'Float', 'Double'];

/**
 * `java`: the application's methods by name, `fields` its fields; or `vm`: a Java that runs (dalvik.js), with
 * vm.invoke({ cls, name, sig, self }, args, done), vm.get(cls, name, self), vm.set(cls, name, self, value), vm.create(cls, sig, args), vm.classOf(object).
 */
export function jni({ guest, java, fields = {}, vm: running = null, stub }) {
  const objects = [null], natives = new Map(); let env = 0, vm = 0;
  const ref = (o) => (o === null || o === undefined ? 0 : objects.push(o) - 1), of = (r) => objects[r] ?? null;
  const method = (x, c, n, s) => ref({ method: x.str(n), sig: x.str(s), cls: of(c)?.class ?? '' });
  /** The arguments of `sig` at the va_list `ap`; `slot` 8: an array of jvalue. */
  const args = (x, sig, ap, slot) => (sig.slice(1, sig.indexOf(')')).match(/\[*(?:L[^;]*;|[A-Z])/g) || []).map((t) => {
    const at = ap, wide = t === 'J' || t === 'D' || (t === 'F' && !slot);
    ap += slot || (wide ? 8 : 4);
    return t === 'D' || (t === 'F' && !slot) ? x.f64(at) : t === 'F' ? x.f32(at) : t[0] === 'L' || t[0] === '[' ? of(x.r32(at)) : t === 'Z' ? !!x.r8(at) : x.r32(at) | 0;
  });
  const call = (x, m, ap, slot, self = null) => {
    const { method: name, sig, cls } = of(m);
    if (running) return running.invoke({ cls, name, sig, self }, args(x, sig, ap, slot), (r) => answer(sig, r));
    const f = java[name];
    if (!f) throw new Error(`mirage-android: the application's Java method ${name}${sig} is not made here`);
    return answer(sig, f(...args(x, sig, ap, slot)));
  };
  /** What a Java method answers, where the library looks for it. */
  const answer = (sig, r) => {
    const t = sig.slice(sig.indexOf(')') + 1);
    return t === 'V' ? undefined : t === 'F' || t === 'D' ? { st0: r } : t[0] === 'L' || t[0] === '[' ? ref(r) : t === 'J' ? { eax: Number(BigInt.asUintN(32, BigInt(r))), edx: Number(BigInt.asIntN(64, BigInt(r)) >> 32n) } : Number(r);
  };
  const field = (f, self = null) => { const { field: n, cls } = of(f); if (running) return running.get(cls, n, self); if (!(n in fields)) throw new Error(`mirage-android: the application's field ${n} is not made here`); return fields[n]; };
  const does = {
    GetVersion: () => 0x10006, FindClass: (x, n) => ref({ class: x.str(n) }), NewGlobalRef: (x, r) => r, NewLocalRef: (x, r) => r, GetObjectClass: (x, r) => ref({ class: of(r)?.class ?? (running ? running.classOf(of(r)) : '') }),
    GetMethodID: (x, c, n, s) => method(x, c, n, s), GetStaticMethodID: (x, c, n, s) => method(x, c, n, s),
    GetFieldID: (x, c, n, s) => ref({ field: x.str(n), sig: x.str(s), cls: of(c)?.class ?? '' }), GetStaticFieldID: (x, c, n, s) => does.GetFieldID(x, c, n, s),
    NewStringUTF: (x, p) => ref(x.str(p)), GetStringUTFLength: (x, r) => String(of(r)).length,
    GetStringUTFChars: (x, r, copied) => { if (copied) x.w8(copied, 0); return guest.string(String(of(r))); },
    RegisterNatives: (x, c, list, n) => { for (let i = 0; i < n; i++) natives.set(x.str(x.r32(list + 12 * i)), { sig: x.str(x.r32(list + 12 * i + 4)), fn: x.r32(list + 12 * i + 8) }); return 0; },
    GetJavaVM: (x, pp) => { x.w32(pp, vm); return 0; },
    ExceptionOccurred: () => 0, ExceptionDescribe: () => 0, ExceptionClear: () => 0, ExceptionCheck: () => 0, DeleteGlobalRef: () => 0, DeleteLocalRef: () => 0, ReleaseStringUTFChars: () => 0,
  };
  const table = (n, entry) => { const t = guest.malloc(4 * n), p = guest.malloc(4); for (let i = 0; i < n; i++) guest.set32(t + 4 * i, entry(i)); guest.set32(p, t); return p; };
  const calls = new Map();                                    // place -> { sig, fn }: Call<kind>Method and CallStatic<kind>Method, their V and A forms
  [...KINDS, 'Void'].forEach((k, i) => { for (const [first, isStatic] of [[34, false], [114, true]]) {
    const at = first + 3 * i;
    const on = (o) => (isStatic ? null : of(o));
    calls.set(at, ['ppp', (x, e, o, m) => call(x, m, (x.cpu.reg[4] >>> 0) + 16, 0, on(o))]);
    calls.set(at + 1, ['pppp', (x, e, o, m, ap) => call(x, m, ap, 0, on(o))]);
    calls.set(at + 2, ['pppp', (x, e, o, m, a) => call(x, m, a, 8, on(o))]);
  } });
  // Get<kind>Field, Set<kind>Field and their static ones.
  KINDS.forEach((k, i) => { for (const [get, set, isStatic] of [[95, 104, false], [145, 154, true]]) {
    const on = (o) => (isStatic ? null : of(o)), t = 'LZBCSIJFD'[i];
    calls.set(get + i, ['ppp', (x, e, o, f) => answer(`()${t}`, field(f, on(o)))]);
    calls.set(set + i, [`ppp${{ L: 'p', F: 'f', D: 'd', J: 'pi' }[t] || 'i'}`, (x, e, o, f, v, hi) => { const { field: n, cls } = of(f); if (!running) throw new Error(`mirage-android: the application's field ${n} is not made here`); running.set(cls, n, on(o), t === 'L' ? of(v) : t === 'J' ? (BigInt(hi) << 32n) | BigInt(v) : t === 'Z' ? v & 1 : t === 'B' ? (v << 24) >> 24 : t === 'S' ? (v << 16) >> 16 : t === 'C' ? v & 65535 : v); return 0; }]);
  } });
  env = table(233, (i) => {
    if (calls.has(i)) return stub(`JNI ${i}`, ...calls.get(i));
    const t = TABLE[i];
    if (t && does[t[0]]) return stub(`JNI ${t[0]}`, 'p' + t[1], (x, e, ...a) => does[t[0]](x, ...a));
    return stub(`JNI ${i}`, '', () => { throw new Error(`mirage-android: JNI function ${t ? t[0] : `number ${i}`} is called and not made yet`); });
  });
  vm = table(8, (i) => stub(`JavaVM ${i}`, 'pp', (x, v, pp) => { if (i === 6 || i === 4 || i === 7) x.w32(pp, env); return 0; }));   // GetEnv, AttachCurrentThread
  return { env, vm, natives, ref, of };
}
