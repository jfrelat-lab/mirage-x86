// jni.js — the Java Native Interface as an application's library sees it, with no Java behind: a JNIEnv whose functions
// are JavaScript's. A class is its name, a method its name and signature; `java[name]` (the application's adapter,
// src/android/apps) answers a call to one, its arguments decoded by the signature. RegisterNatives gives `natives`,
// the library's functions Java would call.

/** JNI functions by their place in the table (jni.h), with the letters of their arguments after `env`. */
const TABLE = {
  4: ['GetVersion', ''], 6: ['FindClass', 'p'], 7: ['FromReflectedMethod', 'p'], 8: ['FromReflectedField', 'p'], 15: ['ExceptionOccurred', ''], 16: ['ExceptionDescribe', ''], 17: ['ExceptionClear', ''], 18: ['FatalError', 'p'], 21: ['NewGlobalRef', 'p'], 22: ['DeleteGlobalRef', 'p'],
  23: ['DeleteLocalRef', 'p'], 25: ['NewLocalRef', 'p'], 31: ['GetObjectClass', 'p'], 33: ['GetMethodID', 'ppp'], 113: ['GetStaticMethodID', 'ppp'], 94: ['GetFieldID', 'ppp'], 144: ['GetStaticFieldID', 'ppp'],
  163: ['NewString', 'pi'], 164: ['GetStringLength', 'p'], 165: ['GetStringChars', 'pp'], 166: ['ReleaseStringChars', 'pp'], 220: ['GetStringRegion', 'piip'], 221: ['GetStringUTFRegion', 'piip'], 224: ['GetStringCritical', 'pp'], 225: ['ReleaseStringCritical', 'pp'], 167: ['NewStringUTF', 'p'], 168: ['GetStringUTFLength', 'p'], 169: ['GetStringUTFChars', 'pp'], 170: ['ReleaseStringUTFChars', 'pp'],
  215: ['RegisterNatives', 'ppp'], 217: ['MonitorEnter', 'p'], 218: ['MonitorExit', 'p'],
  10: ['GetSuperclass', 'p'], 19: ['PushLocalFrame', 'i'], 20: ['PopLocalFrame', 'p'], 24: ['IsSameObject', 'pp'], 26: ['EnsureLocalCapacity', 'i'], 32: ['IsInstanceOf', 'pp'], 171: ['GetArrayLength', 'p'], 172: ['NewObjectArray', 'ipp'], 173: ['GetObjectArrayElement', 'pi'], 174: ['SetObjectArrayElement', 'pip'],
  222: ['GetPrimitiveArrayCritical', 'pp'], 223: ['ReleasePrimitiveArrayCritical', 'ppi'], 226: ['NewWeakGlobalRef', 'p'], 227: ['DeleteWeakGlobalRef', 'p'], 229: ['NewDirectByteBuffer', 'pii'], 230: ['GetDirectBufferAddress', 'p'], 231: ['GetDirectBufferCapacity', 'p'], 219: ['GetJavaVM', 'p'], 228: ['ExceptionCheck', ''], 232: ['GetObjectRefType', 'p'],
};
/** Java's modified UTF-8, each byte a character of the string: a zero is two bytes, a pair of surrogates is two of three. */
export const toUtf = (s) => s.replace(/[^\x01-\x7f]/g, (c) => { const n = c.charCodeAt(0); return n < 0x800 ? String.fromCharCode(0xc0 | (n >> 6), 0x80 | (n & 63)) : String.fromCharCode(0xe0 | (n >> 12), 0x80 | ((n >> 6) & 63), 0x80 | (n & 63)); });
/** What such bytes say; four of them, which a careless library hands over, as well. */
export const fromUtf = (s) => s.replace(/[\xc0-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf7][\x80-\xbf]{3}/g, (t) => { const b = [...t].map((c) => c.charCodeAt(0)), n = b.slice(1).reduce((v, c) => (v << 6) | (c & 63), b[0] & (0xff >> (b.length + 1))); return String.fromCodePoint(n); });
const KINDS = ['Object', 'Boolean', 'Byte', 'Char', 'Short', 'Int', 'Long', 'Float', 'Double'];
/** A primitive array's bytes. */
const raw = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
const long64 = (x, p) => BigInt.asIntN(64, (BigInt(x.r32(p + 4) >>> 0) << 32n) | BigInt(x.r32(p) >>> 0));
/** An array of jvalue, eight bytes each, the A forms' on both ABIs: a cursor whose i, l, d and f read the next one as an int, a jlong, a double, a float. */
const jvalues = (x, p) => { const at = () => (p += 8) - 8; return { i: () => x.r32(at()) | 0, l: () => long64(x, at()), d: () => x.f64(at()), f: () => x.f32(at()) }; };

/**
 * How the library's processor passes what JNI does not fix. i386: the `...` forms' arguments on the stack after the three
 * fixed ones, a va_list a pointer to them, each int four bytes, a jlong or a double (a float made one) eight; a double
 * answered on the x87 stack, a jlong in EDX:EAX; the tables' entries four bytes.
 */
export const ABI32 = {
  word: 4,
  rest: (x) => ABI32.list(x, (x.cpu.reg[4] >>> 0) + 16),
  list: (x, p) => { const at = (n) => (p += n) - n; return { i: () => x.r32(at(4)) | 0, l: () => long64(x, at(8)), d: () => x.f64(at(8)), f: () => x.f64(at(8)) }; },
  real: (t, r) => ({ st0: r }),
  long: (r) => { const v = BigInt(r); return { eax: Number(BigInt.asUintN(32, v)), edx: Number(BigInt.asIntN(64, v) >> 32n) }; },
  J: ['pi', (v, hi) => (BigInt(hi) << 32n) | BigInt(v)],       // a jlong argument: its two halves
};
const INT = [7, 6, 2, 10, 8, 9];                              // RDI RSI RDX R10 (the caller's RCX: the stub moves it) R8 R9
/**
 * x86-64 (System V AMD64): the `...` forms' arguments in the registers the three fixed ones leave (RCX R8 R9, a double in
 * XMM0-7), then the stack's 8-byte slots; a va_list the structure va_start fills (gp_offset, fp_offset, overflow_arg_area,
 * reg_save_area), read as va_arg does and left where it reads next; a double or a float answered in XMM0, a jlong in RAX
 * (a BigInt, elfso64's installHLE64 puts it whole); the tables' entries eight bytes. Addresses are below 4 GiB (linux64).
 */
export const ABI64 = {
  word: 8,
  rest: (x) => {
    const c = x.cpu64; let gi = 3, fi = 0, sp = c.get64(4) + 8;
    const stack = () => (sp += 8) - 8, reg = () => INT[gi++];
    return { i: () => (gi < 6 ? c.rl[reg()] : x.r32(stack())) | 0, l: () => { if (gi >= 6) return long64(x, stack()); const r = reg(); return BigInt.asIntN(64, (BigInt(c.rh[r] >>> 0) << 32n) | BigInt(c.rl[r] >>> 0)); }, d: () => (fi < 8 ? c.xf64[2 * fi++] : x.f64(stack())), get f() { return this.d; } };
  },
  list: (x, p) => {
    const next = (gp) => {
      const off = x.r32(p + (gp ? 0 : 4)), end = gp ? 48 : 176;
      if (off < end) { x.w32(p + (gp ? 0 : 4), off + (gp ? 8 : 16)); return x.r32(p + 16) + off; }
      const o = x.r32(p + 8); x.w32(p + 8, o + 8); return o;
    };
    return { i: () => x.r32(next(true)) | 0, l: () => long64(x, next(true)), d: () => x.f64(next(false)), get f() { return this.d; } };
  },
  real: (t, r) => (t === 'F' ? { xmmf: r } : { xmm: r }),
  long: (r) => BigInt.asIntN(64, BigInt(r)),
  J: ['q', (v) => v],
};

/**
 * `java`: the application's methods by name, `fields` its fields; or `vm`: a Java that runs (dalvik.js), with
 * vm.invoke({ cls, name, sig, self }, args, done), vm.get(cls, name, self), vm.set(cls, name, self, value), vm.create(cls, sig, args), vm.classOf(object).
 */
export function jni({ guest, java, fields = {}, vm: running = null, stub, thread = () => 0, abi = ABI32 }) {
  // Local references go when the native method that Java called returns; classes, methods, fields and global ones stay.
  // Each thread has its own (its number in the reference's top bits): one thread's return does not take another's.
  const kept = [null], free = [], classes = new Map(), members = new Map(), natives = new Map(), GLOBAL = 0x40000000, SLOT = 22, threads = new Map(); let env = 0, vm = 0;
  const local = (t = thread()) => { let l = threads.get(t); if (!l) threads.set(t, (l = { slot: threads.size, objects: [null], depth: 0 })); return l; };
  const ref = (o) => { if (o === null || o === undefined) return 0; const l = local(), i = l.objects.push(o) - 1; if (i >= 1 << SLOT || l.slot >= GLOBAL >>> SLOT) throw new Error('mirage-android: too many local references'); return (l.slot << SLOT) | i; };
  const ofLocal = (r) => { for (const l of threads.values()) if (l.slot === r >>> SLOT) return l.objects[r & ((1 << SLOT) - 1)]; return undefined; };
  const of = (r) => (r & GLOBAL ? kept[r - GLOBAL] : ofLocal(r)) ?? null;
  /** A jclass's name: one of ours (FindClass), or a java.lang.Class Java gave the library (Unity's Class.forName). */
  const nameOf = (r) => { const o = of(r); return o && (o.class ?? (o.of && o.of.desc ? o.of.desc.replace(/^L|;$/g, '') : undefined)); };
  const keep = (o) => { if (o === null) return 0; const i = free.length ? free.pop() : kept.length; kept[i] = o; return (GLOBAL + i) >>> 0; }, drop = (r) => { if (r & GLOBAL && !kept[r - GLOBAL].forever) { kept[r - GLOBAL] = null; free.push(r - GLOBAL); } return 0; };
  const once = (map, key, make) => { if (!map.has(key)) map.set(key, keep({ ...make(), forever: true })); return map.get(key); }, classRef = (n) => once(classes, n, () => ({ class: n }));
  const enter = () => { const l = local(); l.depth++; return l; }, leave = (l = local()) => { if (!--l.depth) l.objects.length = 1; };
  const method = (x, c, n, s) => once(members, `${nameOf(c)} ${x.str(n)}${x.str(s)}`, () => ({ method: x.str(n), sig: x.str(s), cls: nameOf(c) ?? '' }));
  /** The arguments of `sig`, each read from the cursor `c` (abi.rest's, abi.list's, jvalues'). */
  const args = (x, sig, c) => (sig.slice(1, sig.indexOf(')')).match(/\[*(?:L[^;]*;|[A-Z])/g) || []).map((t) => {
    if (t === 'D') return c.d();
    if (t === 'F') return c.f();
    if (t === 'J') { const v = c.l(); return running ? v : Number(BigInt.asIntN(32, v)); }
    const v = c.i();
    return t[0] === 'L' || t[0] === '[' ? of(v >>> 0) : t === 'Z' ? (v & 255 ? 1 : 0) : t === 'B' ? (v << 24) >> 24 : t === 'S' ? (v << 16) >> 16 : t === 'C' ? v & 65535 : v;
  });
  /** A pointer's word at `p`: four bytes, or eight. */
  const put = (x, p, v) => { x.w32(p, v); if (abi.word === 8) x.w32(p + 4, 0); };
  // A Java method that waits (AudioTrack.write with its buffer full, a lock) holds the native thread that called it, as
  // on Android: the call is asked again until the method returns, and its waits go on there, on that thread.
  // Answering at once had Jetpack Joyride's mixer write again and again, 345,000 writes in waiting.
  const held = new Map();                                     // thread -> { at, go, done, value }: its call that waits
  const hold = (x, start) => {
    const k = x.lx.pid; let h = held.get(k);
    // What it answers once the native side has it back (a call into the library on the way): its later waits are the task list's.
    const gone = (r) => { if (!h.done && !h.go) { h.gone = true; held.delete(k); } return r; };
    if (!h) {
      const o = h = { at: 0, go: null, done: false, value: 0, gone: false };
      const r = start((v) => { o.done = true; o.value = v; if (held.get(k) === o) held.delete(k); return v; }, (wait, go) => { if (o.gone) return null; o.at = x.lx.mono() + wait; o.go = go; return 0; });
      if (h.done || !h.go) return gone(r);
      held.set(k, h);
    }
    if (x.lx.mono() < h.at) return x.waitUntil(h.at);
    const go = h.go; h.go = null; const r = go();
    return h.go ? x.waitUntil(Math.max(h.at, x.lx.mono() + 0.0005)) : gone(r);   // a wait of 0 still lets the others run
  };
  const call = (x, m, c, self = null) => {
    const { method: name, sig, cls } = of(m);
    if (running) return hold(x, (done, park) => running.invoke({ cls, name, sig, self }, args(x, sig, c), (r) => done(answer(sig, r)), park));
    const f = java[name];
    if (!f) throw new Error(`mirage-android: the application's Java method ${name}${sig} is not made here`);
    return answer(sig, f(...args(x, sig, c)));
  };
  /** What a Java method answers, where the library looks for it. */
  const answer = (sig, r) => {
    const t = sig.slice(sig.indexOf(')') + 1);
    return t === 'V' ? undefined : t === 'F' || t === 'D' ? abi.real(t, r) : t[0] === 'L' || t[0] === '[' ? ref(r) : t === 'J' ? abi.long(r) : Number(r);
  };
  const field = (f, self = null) => { const { field: n, cls } = of(f); if (running) return running.get(cls, n, self); if (!(n in fields)) throw new Error(`mirage-android: the application's field ${n} is not made here`); return fields[n]; };
  const does = {
    GetVersion: () => 0x10006, FindClass: (x, n) => classRef(x.str(n)), NewGlobalRef: (x, r) => (of(r)?.forever ? r : keep(of(r))), NewWeakGlobalRef: (x, r) => does.NewGlobalRef(x, r), GetObjectRefType: (x, r) => (!r || of(r) === null ? 0 : r & GLOBAL ? 2 : 1), DeleteWeakGlobalRef: (x, r) => drop(r), NewLocalRef: (x, r) => r, GetObjectClass: (x, r) => classRef(of(r)?.class ?? (running ? running.classOf(of(r)) : '')),
    MonitorEnter: () => 0, MonitorExit: () => 0, PushLocalFrame: () => 0, PopLocalFrame: (x, r) => r, EnsureLocalCapacity: () => 0, IsSameObject: (x, a, b) => (of(a) === of(b) ? 1 : 0), IsInstanceOf: (x, o, c) => (of(o) === null || running.isA(of(o), nameOf(c)) ? 1 : 0), GetSuperclass: (x, c) => { const s = running.superOf(nameOf(c)); return s ? classRef(s) : 0; },
    GetArrayLength: (x, a) => of(a).length, NewObjectArray: (x, n, c, first) => ref(running.array(`[${nameOf(c)[0] === '[' ? nameOf(c) : `L${nameOf(c)};`}`, n).fill(of(first))), GetObjectArrayElement: (x, a, i) => ref(of(a)[i]), SetObjectArrayElement: (x, a, i, o) => { of(a)[i] = of(o); return 0; },
    GetPrimitiveArrayCritical: (x, a, copied) => { const b = raw(of(a)), p = guest.malloc(b.length || 4); guest.copyOut(p, b); if (copied) x.w8(copied, 1); return p; }, ReleasePrimitiveArrayCritical: (x, a, p, mode) => { const b = raw(of(a)); if (mode !== 2) b.set(guest.copyIn(p, b.length)); if (mode !== 1) guest.free(p); return 0; },
    NewDirectByteBuffer: (x, p, n) => ref(running.buffer(p, Number(n))), GetDirectBufferAddress: (x, b) => { const o = of(b); return o && o.ptr ? o.ptr : 0; }, GetDirectBufferCapacity: (x, b) => abi.long(of(b).cap),
    // A java.lang.reflect.Method (or Constructor, Field) of src/android/util.js's reflection: its class, name and signature.
    FromReflectedMethod: (x, m) => { const o = of(m); if (!o) return 0; const cls = o.of.desc.slice(1, -1), name = o.name || '<init>'; return once(members, `${cls} ${name}${o.sig}`, () => ({ method: name, sig: o.sig, cls })); },
    FromReflectedField: (x, r) => { const o = of(r); if (!o) return 0; const cls = o.c.desc.slice(1, -1), sig = o.f.type || ''; return once(members, `${cls}.${o.n} ${sig}`, () => ({ field: o.n, sig, cls })); },
    GetMethodID: (x, c, n, s) => method(x, c, n, s), GetStaticMethodID: (x, c, n, s) => method(x, c, n, s),
    GetFieldID: (x, c, n, s) => once(members, `${nameOf(c)}.${x.str(n)} ${x.str(s)}`, () => ({ field: x.str(n), sig: x.str(s), cls: nameOf(c) ?? '' })), GetStaticFieldID: (x, c, n, s) => does.GetFieldID(x, c, n, s),
    NewStringUTF: (x, p) => ref(p ? fromUtf(x.str(p)) : null), GetStringUTFLength: (x, r) => toUtf(String(of(r))).length, GetStringLength: (x, r) => String(of(r)).length,
    // A string's UTF-16 units, in memory of their own (released with free), and its parts copied out.
    NewString: (x, p, n) => { let t = ''; for (let i = 0; i < n; i++) t += String.fromCharCode(x.r16(p + 2 * i)); return ref(t); },
    GetStringChars: (x, r, copied) => { if (copied) x.w8(copied, 0); const t = String(of(r)), p = guest.malloc(2 * t.length + 2); for (let i = 0; i <= t.length; i++) x.w16(p + 2 * i, i < t.length ? t.charCodeAt(i) : 0); return p; },
    ReleaseStringChars: (x, r, p) => { guest.free(p); return 0; }, GetStringCritical: (x, r, c) => does.GetStringChars(x, r, c), ReleaseStringCritical: (x, r, p) => { guest.free(p); return 0; },
    GetStringRegion: (x, r, a, n, b) => { const t = String(of(r)); for (let i = 0; i < n; i++) x.w16(b + 2 * i, t.charCodeAt(a + i)); return 0; },
    GetStringUTFRegion: (x, r, a, n, b) => { const u = toUtf(String(of(r)).slice(a, a + n)); x.write(b, Uint8Array.from(u + '\0', (c) => c.charCodeAt(0) & 255)); return 0; },
    GetStringUTFChars: (x, r, copied) => { if (copied) x.w8(copied, 0); return guest.string(toUtf(String(of(r)))); },
    // By its class and name (SDL's SDLActivity, SDLAudioManager and SDLControllerManager each have a nativeSetupJNI), and by
    // its name alone, as the first class registered it.
    RegisterNatives: (x, c, list, n) => { const w = abi.word; for (let i = 0; i < n; i++) { const e = list + 3 * w * i, name = x.str(x.r32(e)), m = { sig: x.str(x.r32(e + w)), fn: x.r32(e + 2 * w) }; natives.set(`${nameOf(c)}.${name}`, m); if (!natives.has(name)) natives.set(name, m); } return 0; },
    GetJavaVM: (x, pp) => { put(x, pp, vm); return 0; },
    ExceptionOccurred: () => ref(running?.pending?.() ?? null), ExceptionDescribe: () => 0, ExceptionClear: () => { running?.clear?.(); return 0; }, FatalError: (x, m) => { throw new Error(`mirage-android: FatalError from the application: ${m ? x.str(m) : ''}`); }, ExceptionCheck: () => (running?.pending?.() ? 1 : 0), DeleteGlobalRef: (x, r) => drop(r), DeleteLocalRef: (x, r) => { if (r && !(r & GLOBAL)) for (const l of threads.values()) if (l.slot === r >>> SLOT && (r & ((1 << SLOT) - 1)) === l.objects.length - 1 && l.objects.length > 1) l.objects.pop(); return 0; }, ReleaseStringUTFChars: () => 0,
  };
  const table = (n, entry) => { const w = abi.word, t = guest.malloc(w * n), p = guest.malloc(w); for (let i = 0; i < n; i++) { guest.set32(t + w * i, entry(i)); if (w === 8) guest.set32(t + w * i + 4, 0); } guest.set32(p, t); if (w === 8) guest.set32(p + 4, 0); return p; };
  const calls = new Map();                                    // place -> { sig, fn }: Call<kind>Method and CallStatic<kind>Method, their V and A forms
  [...KINDS, 'Void'].forEach((k, i) => { for (const [first, isStatic] of [[34, false], [114, true]]) {
    const at = first + 3 * i;
    const on = (o) => (isStatic ? null : of(o));
    calls.set(at, ['ppp', (x, e, o, m) => call(x, m, abi.rest(x), on(o))]);
    calls.set(at + 1, ['pppp', (x, e, o, m, ap) => call(x, m, abi.list(x, ap), on(o))]);
    calls.set(at + 2, ['pppp', (x, e, o, m, a) => call(x, m, jvalues(x, a), on(o))]);
  } });
  // Get<kind>Field, Set<kind>Field and their static ones.
  KINDS.forEach((k, i) => { for (const [get, set, isStatic] of [[95, 104, false], [145, 154, true]]) {
    const on = (o) => (isStatic ? null : of(o)), t = 'LZBCSIJFD'[i];
    calls.set(get + i, ['ppp', (x, e, o, f) => answer(`()${t}`, field(f, on(o)))]);
    calls.set(set + i, [`ppp${{ L: 'p', F: 'f', D: 'd', J: abi.J[0] }[t] || 'i'}`, (x, e, o, f, v, hi) => { const { field: n, cls } = of(f); if (!running) throw new Error(`mirage-android: the application's field ${n} is not made here`); running.set(cls, n, on(o), t === 'L' ? of(v) : t === 'J' ? abi.J[1](v, hi) : t === 'Z' ? v & 1 : t === 'B' ? (v << 24) >> 24 : t === 'S' ? (v << 16) >> 16 : t === 'C' ? v & 65535 : v); return 0; }]);
  } });
  // Arrays of numbers: New<kind>Array, Get and Release<kind>ArrayElements, Get and Set<kind>ArrayRegion.
  KINDS.slice(1).forEach((k, i) => {
    const t = 'ZBCSIJFD'[i], part = (a, at, n) => raw(of(a)).subarray(at * of(a).BYTES_PER_ELEMENT, (at + n) * of(a).BYTES_PER_ELEMENT);
    calls.set(175 + i, ['pi', (x, e, n) => ref(running.array(`[${t}`, n))]); calls.set(183 + i, ['ppp', (x, e, a, copied) => does.GetPrimitiveArrayCritical(x, a, copied)]); calls.set(191 + i, ['pppi', (x, e, a, p, mode) => does.ReleasePrimitiveArrayCritical(x, a, p, mode)]);
    calls.set(199 + i, ['ppiip', (x, e, a, at, n, p) => { guest.copyOut(p, part(a, at, n)); return 0; }]); calls.set(207 + i, ['ppiip', (x, e, a, at, n, p) => { part(a, at, n).set(guest.copyIn(p, n * of(a).BYTES_PER_ELEMENT)); return 0; }]);
  });
  // NewObject and its V and A forms.
  const born = (x, c, m, cur) => running.create(nameOf(c), of(m).sig, args(x, of(m).sig, cur), (o) => ref(o));
  calls.set(28, ['ppp', (x, e, c, m) => born(x, c, m, abi.rest(x))]); calls.set(29, ['pppp', (x, e, c, m, ap) => born(x, c, m, abi.list(x, ap))]); calls.set(30, ['pppp', (x, e, c, m, a) => born(x, c, m, jvalues(x, a))]);
  env = table(233, (i) => {
    if (calls.has(i)) return stub(`JNI ${i}`, ...calls.get(i));
    const t = TABLE[i];
    if (t && does[t[0]]) return stub(`JNI ${t[0]}`, 'p' + t[1], (x, e, ...a) => does[t[0]](x, ...a));
    return stub(`JNI ${i}`, '', () => { throw new Error(`mirage-android: JNI function ${t ? t[0] : `number ${i}`} is called and not made yet`); });
  });
  vm = table(8, (i) => stub(`JavaVM ${i}`, 'pp', (x, v, pp) => { if (i === 6 || i === 4 || i === 7) put(x, pp, env); return 0; }));   // GetEnv, AttachCurrentThread
  return { env, vm, natives, ref, of, enter, leave };
}
