// framework.js — the classes of Java and Android an application's own classes stand on, in JavaScript (dalvik.js defines
// them): what games call, made as they are met; a method not made is named when it is called. A view is its place in the
// tree and its listeners: only a GLSurfaceView shows, the others are not drawn yet.
import { mixer } from './sound.js';

const L = (n) => `L${n.replace(/\./g, '/')};`, GRAVITY = 9.81;
const KEYCODES = { 0x01: 4, 0x3b: 82, 0x1c: 66, 0x39: 62, 0x0e: 67, 0xe048: 19, 0xe050: 20, 0xe04b: 21, 0xe04d: 22 };   // Escape is Back, F1 is Menu; Enter, Space, Backspace, the arrows

/**
 * `post(fn, at)`: a task of the application's (its answer may be a generator), at the second `at`; `disk` its files,
 * `host` the APK's. Returns what the loop drives: launch(), touch(), key(), sense(), renderer(), back to index.js.
 */
export function framework(vm, { lx, state, disk, host, pkg, post, log = () => {}, exit }) {
  const { define, create, id, raise, find } = vm, data = `/data/data/${pkg}`, sound = mixer({ lx });
  const strings = (list) => { const a = [...list]; a.desc = '[Ljava/lang/String;'; return a; };
  const none = () => {}, zero = () => 0, one = () => 1, nil = () => null, self = function () { return this; };
  /** Call an object's method from here: its generator gone through, if it is one. */
  function* call(o, name, sig, ...a) { const r = vm.call(o, name, sig, ...a); return r && typeof r.next === 'function' && !r.cls ? yield* r : r; }
  const text = (o) => (o === null ? 'null' : typeof o === 'string' ? o : String(vm.call(o, 'toString', '()Ljava/lang/String;')));
  const float = (v) => { const f = Math.fround(v); if (Number.isInteger(f)) return Math.abs(f) < 1e7 ? `${f}.0` : String(f); for (let p = 1; p < 10; p++) { const s = f.toPrecision(p); if (Math.fround(+s) === f) return String(+s); } return String(f); };
  const double = (v) => (Number.isInteger(v) && Math.abs(v) < 1e7 ? `${Object.is(v, -0) ? '-0' : v}.0` : String(v));

  // ---- java.lang ----
  const bits = new DataView(new ArrayBuffer(8)); let hashes = 0; const hash = new WeakMap(), hashOf = (o) => { if (!hash.has(o)) hash.set(o, 0x1000 + 16 * ++hashes); return hash.get(o); };
  define('Ljava/lang/Object;', { methods: { '<init>()V': none, 'equals(Ljava/lang/Object;)Z': function (o) { return this === o; }, 'hashCode()I': function () { return hashOf(this); }, 'getClass()Ljava/lang/Class;': function () { return vm.classObject(vm.classOf(this).desc); },
    'toString()Ljava/lang/String;': function () { return `${vm.classOf(this).name}@${vm.call(this, 'hashCode', '()I').toString(16)}`; } } });
  const iface = (...names) => names.forEach((n) => { define(L(n)).access = 0x200; });
  iface('java.lang.Runnable', 'java.lang.CharSequence', 'java.lang.Comparable', 'java.lang.Cloneable', 'java.io.Serializable', 'java.util.Iterator', 'java.util.Collection', 'java.util.List', 'java.util.Map', 'java.util.Set', 'java.util.Map$Entry');
  define('Ljava/lang/Class;', { methods: { 'getName()Ljava/lang/String;': function () { return this.of.name; }, 'getSimpleName()Ljava/lang/String;': function () { return this.of.name.split(/[.$]/).pop(); } } });
  const S = 'Ljava/lang/String;', sm = {}; const str = (k, f) => { sm[k] = f; };
  str(`equals(Ljava/lang/Object;)Z`, function (o) { return this === o; }); str('hashCode()I', function () { let h = 0; for (let i = 0; i < this.length; i++) h = (Math.imul(31, h) + this.charCodeAt(i)) | 0; return h; });
  str(`toString()${S}`, self); str('length()I', function () { return this.length; }); str('isEmpty()Z', function () { return !this.length; }); str('charAt(I)C', function (i) { if (i >>> 0 >= this.length) throw raise('Ljava/lang/StringIndexOutOfBoundsException;', `length=${this.length}; index=${i}`); return this.charCodeAt(i); });
  str(`equalsIgnoreCase(${S})Z`, function (o) { return o !== null && this.toLowerCase() === o.toLowerCase(); }); str(`startsWith(${S})Z`, function (s) { return this.startsWith(s); }); str(`endsWith(${S})Z`, function (s) { return this.endsWith(s); }); str('contains(Ljava/lang/CharSequence;)Z', function (s) { return this.includes(text(s)); });
  str(`indexOf(${S})I`, function (s) { return this.indexOf(s); }); str(`lastIndexOf(${S})I`, function (s) { return this.lastIndexOf(s); }); str('indexOf(I)I', function (c) { return this.indexOf(String.fromCodePoint(c)); }); str('lastIndexOf(I)I', function (c) { return this.lastIndexOf(String.fromCodePoint(c)); });
  str(`substring(I)${S}`, function (a) { return this.slice(a); }); str(`substring(II)${S}`, function (a, b) { return this.slice(a, b); }); str(`trim()${S}`, function () { return this.trim(); }); str(`toLowerCase()${S}`, function () { return this.toLowerCase(); }); str(`toUpperCase()${S}`, function () { return this.toUpperCase(); }); str(`concat(${S})${S}`, function (s) { return this + s; });
  for (const [t, f] of [['I', String], ['J', String], ['Z', (v) => (v ? 'true' : 'false')], ['C', (v) => String.fromCharCode(v)], ['F', float], ['D', double], ['Ljava/lang/Object;', text]]) sm[`static valueOf(${t})${S}`] = f;
  define(S, { implements: ['Ljava/lang/CharSequence;', 'Ljava/lang/Comparable;'], methods: sm });
  for (const n of ['java.lang.StringBuilder', 'java.lang.StringBuffer']) {
    const d = L(n), m = { '<init>()V': none, '<init>(I)V': none, [`<init>(${S})V`]: function (s) { this.s = s; }, [`toString()${S}`]: function () { return this.s; }, 'length()I': function () { return this.s.length; }, 'setLength(I)V': function (k) { this.s = this.s.slice(0, k).padEnd(k, '\0'); } };
    for (const [t, f] of [['I', String], ['J', String], ['Z', (v) => (v ? 'true' : 'false')], ['C', (v) => String.fromCharCode(v)], ['F', float], ['D', double], [S, (v) => `${v}`], ['Ljava/lang/Object;', text], ['Ljava/lang/CharSequence;', text]]) m[`append(${t})${d}`] = function (v) { this.s += f(v); return this; };
    define(d, { implements: ['Ljava/lang/CharSequence;'], fields: { s: '' }, methods: m });
  }
  for (const [n, t, get] of [['Integer', 'I', 'intValue'], ['Long', 'J', 'longValue'], ['Float', 'F', 'floatValue'], ['Double', 'D', 'doubleValue'], ['Boolean', 'Z', 'booleanValue'], ['Character', 'C', 'charValue'], ['Short', 'S', 'shortValue'], ['Byte', 'B', 'byteValue']]) {
    const d = `Ljava/lang/${n};`, show = { F: float, D: double, C: (v) => String.fromCharCode(v), Z: (v) => (v ? 'true' : 'false') }[t] || String;
    define(d, { fields: { value: 0 }, statics: { TYPE: vm.classObject(t) }, methods: { [`<init>(${t})V`]: function (v) { this.value = v; }, [`static valueOf(${t})${d}`]: (v) => { const o = create(find(d)); o.value = v; return o; }, [`${get}()${t}`]: function () { return this.value; }, 'equals(Ljava/lang/Object;)Z': function (o) { return o !== null && o.cls === this.cls && o.value === this.value; }, 'hashCode()I': function () { return Number(this.value) | 0; }, [`toString()${S}`]: function () { return show(this.value); }, [`static toString(${t})${S}`]: show,
      ...(n === 'Float' && { 'static floatToIntBits(F)I': (v) => { bits.setFloat32(0, v); return v !== v ? 0x7fc00000 : bits.getInt32(0); }, 'static intBitsToFloat(I)F': (v) => { bits.setInt32(0, v); return bits.getFloat32(0); } }),
      ...(n === 'Double' && { 'static doubleToLongBits(D)J': (v) => { bits.setFloat64(0, v); return v !== v ? 0x7ff8000000000000n : bits.getBigInt64(0); }, 'static longBitsToDouble(J)D': (v) => { bits.setBigInt64(0, v); return bits.getFloat64(0); } }),
      ...(n === 'Integer' && { [`static parseInt(${S})I`]: (s) => { if (!/^[+-]?\d+$/.test(s ?? '')) throw raise('Ljava/lang/NumberFormatException;', `For input string: "${s}"`); return Number(s) | 0; } }) } });
  }
  const cube = (el, [n, ...more]) => { const a = vm.array('['.repeat(more.length + 1) + el, n); if (more.length) for (let i = 0; i < n; i++) a[i] = cube(el, more); return a; };
  define('Ljava/lang/reflect/Array;', { methods: { 'static newInstance(Ljava/lang/Class;I)Ljava/lang/Object;': (c, n) => cube(c.of.desc, [n]), 'static newInstance(Ljava/lang/Class;[I)Ljava/lang/Object;': (c, dims) => cube(c.of.desc, [...dims]) } });
  const mm = { 'random()D': Math.random, 'round(F)I': (v) => { const r = Math.floor(v + 0.5); return r !== r ? 0 : Math.max(-2147483648, Math.min(2147483647, r)); }, 'round(D)J': (v) => BigInt(Math.floor(v + 0.5) || 0), 'abs(I)I': (v) => (v < 0 ? -v | 0 : v), 'abs(J)J': (v) => (v < 0n ? BigInt.asIntN(64, -v) : v), 'abs(F)F': Math.abs, 'abs(D)D': Math.abs, 'toRadians(D)D': (v) => (v / 180) * Math.PI, 'toDegrees(D)D': (v) => (v * 180) / Math.PI };
  for (const n of ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'log', 'sqrt', 'floor', 'ceil']) mm[`${n}(D)D`] = Math[n]; for (const n of ['pow', 'atan2']) mm[`${n}(DD)D`] = Math[n];
  for (const n of ['min', 'max']) { for (const t of 'IFD') mm[`${n}(${t}${t})${t}`] = Math[n]; mm[`${n}(JJ)J`] = n === 'min' ? (a, b) => (a < b ? a : b) : (a, b) => (a > b ? a : b); }
  define('Ljava/lang/Math;', { methods: Object.fromEntries(Object.entries(mm).map(([k, f]) => [`static ${k}`, f])) });
  define('Ljava/lang/System;', { methods: { [`static loadLibrary(${S})V`]: none, 'static exit(I)V': (n) => exit(n), 'static currentTimeMillis()J': () => BigInt(Math.floor(lx.epoch * 1000 + lx.mono() * 1000)), 'static nanoTime()J': () => BigInt(Math.floor(lx.mono() * 1e9)), 'static gc()V': none,
    'static arraycopy(Ljava/lang/Object;ILjava/lang/Object;II)V': (a, i, b, j, n) => { if (i < 0 || j < 0 || n < 0 || i + n > a.length || j + n > b.length) throw raise('Ljava/lang/ArrayIndexOutOfBoundsException;', `src.length=${a.length} srcPos=${i} dst.length=${b.length} dstPos=${j} length=${n}`); if (a.subarray) b.set(a.subarray(i, i + n), j); else if (a === b && i < j) for (let k = n; k--;) b[j + k] = a[i + k]; else for (let k = 0; k < n; k++) b[j + k] = a[i + k]; } } });
  define('Ljava/lang/Throwable;', { implements: ['Ljava/io/Serializable;'], fields: { message: null, cause: null }, methods: { '<init>()V': none, [`<init>(${S})V`]: function (m) { this.message = m; }, [`<init>(${S}Ljava/lang/Throwable;)V`]: function (m, c) { this.message = m; this.cause = c; }, '<init>(Ljava/lang/Throwable;)V': function (c) { this.cause = c; this.message = text(c); }, [`getMessage()${S}`]: function () { return this.message; }, 'getCause()Ljava/lang/Throwable;': function () { return this.cause; }, 'printStackTrace()V': function () { log(`${text(this)}\n`); }, [`toString()${S}`]: function () { return this.cls.name + (this.message === null ? '' : `: ${this.message}`); } } });
  for (const [n, ...subs] of [['java.lang.Throwable', 'java.lang.Exception', 'java.lang.Error'], ['java.lang.Error', 'java.lang.StackOverflowError', 'java.lang.UnsatisfiedLinkError'], ['java.lang.Exception', 'java.lang.RuntimeException', 'java.io.IOException', 'java.lang.InterruptedException'], ['java.io.IOException', 'java.io.FileNotFoundException'],
    ['java.lang.RuntimeException', 'java.lang.ArithmeticException', 'java.lang.NullPointerException', 'java.lang.ClassCastException', 'java.lang.IllegalArgumentException', 'java.lang.IllegalStateException', 'java.lang.IndexOutOfBoundsException', 'java.lang.NegativeArraySizeException', 'java.util.NoSuchElementException'], ['java.lang.IllegalArgumentException', 'java.lang.NumberFormatException'], ['java.lang.IndexOutOfBoundsException', 'java.lang.ArrayIndexOutOfBoundsException', 'java.lang.StringIndexOutOfBoundsException']])
    for (const s of subs) { const ctor = {}; for (const a of ['()V', `(${S})V`, `(${S}Ljava/lang/Throwable;)V`, '(Ljava/lang/Throwable;)V']) ctor[`<init>${a}`] = find('Ljava/lang/Throwable;').proto[id('<init>', a)]; define(L(s), { extends: L(n), methods: ctor }); }
  // A thread is a task of the one loop: it runs when what started it is done, and stops where it waits or calls the library.
  define('Ljava/lang/Thread;', { implements: ['Ljava/lang/Runnable;'], fields: { run: null }, methods: { '<init>()V': none, '<init>(Ljava/lang/Runnable;)V': function (r) { this.run = r; }, 'start()V': function () { post(() => call(this, 'run', '()V')); }, 'wait run()V': function* () { if (this.run) yield* call(this.run, 'run', '()V'); }, 'static wait sleep(J)V': function* (ms) { yield { wait: Number(ms) / 1000 }; }, 'setPriority(I)V': none, 'interrupt()V': none } });

  // ---- java.util ----
  const same = (a, b) => a === b || (a !== null && b !== null && typeof a !== 'string' && !!vm.call(a, 'equals', '(Ljava/lang/Object;)Z', b));
  const iterator = (list) => { const it = create(find('Lmirage/Iterator;')); it.list = [...list]; return it; };
  define('Lmirage/Iterator;', { implements: ['Ljava/util/Iterator;'], fields: { list: null, i: 0 }, methods: { 'hasNext()Z': function () { return this.i < this.list.length; }, 'next()Ljava/lang/Object;': function () { if (this.i >= this.list.length) throw raise('Ljava/util/NoSuchElementException;'); return this.list[this.i++]; } } });
  const within = (l, i, n = l.length) => { if (i < 0 || i >= n) throw raise('Ljava/lang/IndexOutOfBoundsException;', `Index: ${i}, Size: ${l.length}`); return i; };
  define('Ljava/util/ArrayList;', { implements: ['Ljava/util/List;', 'Ljava/util/Collection;'], fields: { list: () => [] }, methods: { '<init>()V': none, '<init>(I)V': none, 'size()I': function () { return this.list.length; }, 'isEmpty()Z': function () { return !this.list.length; }, 'add(Ljava/lang/Object;)Z': function (o) { this.list.push(o); return true; }, 'add(ILjava/lang/Object;)V': function (i, o) { this.list.splice(within(this.list, i, this.list.length + 1), 0, o); },
    'get(I)Ljava/lang/Object;': function (i) { return this.list[within(this.list, i)]; }, 'set(ILjava/lang/Object;)Ljava/lang/Object;': function (i, o) { const was = this.list[within(this.list, i)]; this.list[i] = o; return was; }, 'remove(I)Ljava/lang/Object;': function (i) { return this.list.splice(within(this.list, i), 1)[0]; }, 'indexOf(Ljava/lang/Object;)I': function (o) { return this.list.findIndex((e) => same(o, e)); }, 'contains(Ljava/lang/Object;)Z': function (o) { return this.list.some((e) => same(o, e)); },
    'remove(Ljava/lang/Object;)Z': function (o) { const i = this.list.findIndex((e) => same(o, e)); if (i >= 0) this.list.splice(i, 1); return i >= 0; }, 'clear()V': function () { this.list.length = 0; }, 'iterator()Ljava/util/Iterator;': function () { return iterator(this.list); } } });
  // A key is its value: a string, a boxed number; an object with its own equals is not made yet.
  const keyOf = (k) => { if (k === null || typeof k === 'string') return k; const c = vm.classOf(k); if ('value' in k && c.made) return `\0${c.desc}${k.value}`; if (vm.vt(k)[id('equals', '(Ljava/lang/Object;)Z')] !== find('Ljava/lang/Object;').proto[id('equals', '(Ljava/lang/Object;)Z')]) throw new Error(`mirage-android: a map by ${c.name}'s own equals is not made yet`); return k; };
  const listOf = (items) => { const l = create(find('Ljava/util/ArrayList;')); l.list = [...items]; return l; };
  define('Ljava/util/HashMap;', { implements: ['Ljava/util/Map;'], fields: { map: () => new Map() }, methods: { '<init>()V': none, '<init>(I)V': none, 'size()I': function () { return this.map.size; }, 'isEmpty()Z': function () { return !this.map.size; }, 'containsKey(Ljava/lang/Object;)Z': function (k) { return this.map.has(keyOf(k)); }, 'get(Ljava/lang/Object;)Ljava/lang/Object;': function (k) { const e = this.map.get(keyOf(k)); return e ? e[1] : null; },
    'put(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;': function (k, v) { const e = this.map.get(keyOf(k)); if (e) { const was = e[1]; e[1] = v; return was; } this.map.set(keyOf(k), [k, v]); return null; }, 'remove(Ljava/lang/Object;)Ljava/lang/Object;': function (k) { const e = this.map.get(keyOf(k)); this.map.delete(keyOf(k)); return e ? e[1] : null; }, 'clear()V': function () { this.map.clear(); }, 'values()Ljava/util/Collection;': function () { return listOf([...this.map.values()].map((e) => e[1])); } } });

  // ---- java.io ----
  const F = 'Ljava/io/File;', join = (a, b) => (b[0] === '/' ? a + b : `${a}/${b}`).replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
  const file = (p) => { const f = create(find(F)); f.path = join(p, ''); return f; }, stat = (f) => disk.stat(disk.norm(f.path));
  define(F, { fields: { path: '' }, statics: { separator: '/' }, methods: { [`<init>(${S})V`]: function (p) { this.path = join(p, ''); }, [`<init>(${F}${S})V`]: function (d, p) { this.path = d ? join(d.path, p) : p; }, [`<init>(${S}${S})V`]: function (d, p) { this.path = d === null ? p : join(d, p); }, 'exists()Z': function () { return !!stat(this); }, 'isDirectory()Z': function () { const s = stat(this); return s && s.dir; }, 'isFile()Z': function () { const s = stat(this); return s && !s.dir; },
    'length()J': function () { const s = stat(this); return BigInt(s ? s.size : 0); }, 'delete()Z': function () { const s = stat(this); if (s) disk.remove(disk.norm(this.path)); return !!s; }, [`list()[${S}`]: function () { const s = stat(this); return s && s.dir ? strings(disk.list(disk.norm(this.path))) : null; },
    'mkdir()Z': function () { if (stat(this)) return false; disk.mkdir(disk.norm(this.path)); return true; }, 'mkdirs()Z': function () { if (stat(this)) return false; const p = disk.norm(this.path); for (let i = p.indexOf('/', 1); ; i = p.indexOf('/', i + 1)) { const d = i < 0 ? p : p.slice(0, i); if (!disk.stat(d)) disk.mkdir(d); if (i < 0) return true; } },
    [`getPath()${S}`]: function () { return this.path; }, [`getAbsolutePath()${S}`]: function () { return disk.norm(this.path); }, [`getName()${S}`]: function () { return this.path.split('/').pop(); }, [`toString()${S}`]: function () { return this.path; } } });
  const stream = (bytes) => { const s = create(find('Lmirage/BytesIn;')); s.bytes = bytes; return s; }, missing = (p) => raise('Ljava/io/FileNotFoundException;', p);
  const readInto = function (b, at, n) { if (this.at >= this.bytes.length) return n ? -1 : 0; const k = Math.min(n, this.bytes.length - this.at); b.set(new Int8Array(this.bytes.buffer, this.bytes.byteOffset + this.at, k), at); this.at += k; return k; };
  const reads = { 'read()I': function () { return this.at < this.bytes.length ? this.bytes[this.at++] : -1; }, 'read([B)I': function (b) { return readInto.call(this, b, 0, b.length); }, 'read([BII)I': readInto, 'available()I': function () { return this.bytes.length - this.at; }, 'skip(J)J': function (n) { const k = Math.max(0, Math.min(Number(n), this.bytes.length - this.at)); this.at += k; return BigInt(k); }, 'close()V': none };
  define('Ljava/io/InputStream;', { methods: { '<init>()V': none, 'close()V': none, 'available()I': zero } }); define('Lmirage/BytesIn;', { extends: 'Ljava/io/InputStream;', fields: { bytes: null, at: 0 }, methods: reads });
  const openIn = function (p) { const q = disk.norm(p), s = disk.stat(q); if (!s || s.dir) throw missing(`${p}: open failed: ENOENT (No such file or directory)`); this.bytes = disk.read(q); };
  define('Ljava/io/FileInputStream;', { extends: 'Ljava/io/InputStream;', fields: { bytes: null, at: 0 }, methods: { ...reads, [`<init>(${S})V`]: openIn, [`<init>(${F})V`]: function (f) { openIn.call(this, f.path); } } });
  const openOut = function (p) { this.path = disk.norm(p); const up = disk.stat(this.path.slice(0, this.path.lastIndexOf('/')) || '/'); if (!up || !up.dir) throw missing(`${p}: open failed: ENOENT (No such file or directory)`); disk.write(this.path, new Uint8Array(0)); };
  const add = function (part) { this.parts.push(part); }, flush = function () { if (!this.parts.length) return; const was = disk.read(this.path) || new Uint8Array(0); let n = was.length; for (const p of this.parts) n += p.length; const all = new Uint8Array(n); all.set(was); n = was.length; for (const p of this.parts) { all.set(p, n); n += p.length; } this.parts = []; disk.write(this.path, all); };
  define('Ljava/io/OutputStream;', { methods: { '<init>()V': none, 'flush()V': none, 'close()V': none } });
  define('Ljava/io/FileOutputStream;', { extends: 'Ljava/io/OutputStream;', fields: { path: null, parts: () => [] }, methods: { [`<init>(${S})V`]: openOut, [`<init>(${F})V`]: function (f) { openOut.call(this, f.path); }, 'write(I)V': function (b) { add.call(this, Uint8Array.of(b)); }, 'write([B)V': function (b) { add.call(this, new Uint8Array(b.slice().buffer)); }, 'write([BII)V': function (b, at, n) { add.call(this, new Uint8Array(b.slice(at, at + n).buffer)); }, 'flush()V': flush, 'close()V': flush } });

  // ---- android.content, android.app ----
  const C = 'Landroid/content/Context;', I = 'Landroid/content/Intent;', A = 'Landroid/app/Activity;', B = 'Landroid/os/Bundle;', R = 'Landroid/content/res/Resources;', AM = 'Landroid/content/res/AssetManager;', V = 'Landroid/view/View;', PREFS = 'Landroid/content/SharedPreferences;', ED = 'Landroid/content/SharedPreferences$Editor;', LP = 'Landroid/view/ViewGroup$LayoutParams;', W = 'Landroid/view/Window;';
  iface('android.content.SharedPreferences', 'android.content.SharedPreferences$Editor', 'android.view.View$OnClickListener', 'android.view.View$OnTouchListener', 'android.view.View$OnKeyListener', 'android.hardware.SensorEventListener', 'android.media.MediaPlayer$OnCompletionListener', 'android.opengl.GLSurfaceView$Renderer', 'android.view.SurfaceHolder$Callback', 'javax.microedition.khronos.opengles.GL10', 'javax.microedition.khronos.opengles.GL');
  define('Ljavax/microedition/khronos/egl/EGLConfig;'); define('Lmirage/GL;', { implements: ['Ljavax/microedition/khronos/opengles/GL10;'] }); define(B); define('Landroid/graphics/drawable/Drawable;', { fields: { id: 0 } });
  const one_ = new Map(), only = (d) => { if (!one_.has(d)) one_.set(d, create(find(d))); return one_.get(d); };
  const prefs = new Map(), prefsOf = (name) => { if (!prefs.has(name)) { const p = create(find('Lmirage/Prefs;')); prefs.set(name, p); } return prefs.get(name); };
  const kinds = [['Int', 'I'], ['Long', 'J'], ['Float', 'F'], ['Boolean', 'Z'], ['String', S]], getters = {}, setters = {};
  for (const [n, t] of kinds) { getters[`get${n}(${S}${t})${t}`] = function (k, d) { return this.map.has(k) ? this.map.get(k) : d; }; setters[`put${n}(${S}${t})${ED}`] = function (k, v) { this.of.map.set(k, v); return this; }; }
  define('Lmirage/Prefs;', { implements: [PREFS], fields: { map: () => new Map() }, methods: { ...getters, [`contains(${S})Z`]: function (k) { return this.map.has(k); }, [`edit()${ED}`]: function () { const e = create(find('Lmirage/PrefsEditor;')); e.of = this; return e; } } });
  define('Lmirage/PrefsEditor;', { implements: [ED], fields: { of: null }, methods: { ...setters, [`remove(${S})${ED}`]: function (k) { this.of.map.delete(k); return this; }, [`clear()${ED}`]: function () { this.of.map.clear(); return this; }, 'commit()Z': one, 'apply()V': none } });
  define('Landroid/preference/PreferenceManager;', { methods: { [`static getDefaultSharedPreferences(${C})${PREFS}`]: () => prefsOf('') } });
  define(AM, { methods: { [`list(${S})[${S}`]: (p) => strings((() => { const s = host.lstat(join('/assets', p)); return s && s.type === 'dir' ? host.list(join('/assets', p)) : []; })()), [`open(${S})Ljava/io/InputStream;`]: (p) => { const b = host.read(join('/assets', p)); if (!b) throw missing(p); return stream(b); } } });
  define(R, { methods: { [`getAssets()${AM}`]: () => only(AM), 'getDrawable(I)Landroid/graphics/drawable/Drawable;': (n) => { const d = create(find('Landroid/graphics/drawable/Drawable;')); d.id = n; return d; } } });
  const services = { sensor: 'Landroid/hardware/SensorManager;' }, stack = []; let starting = 0;
  define(C, { methods: { '<init>()V': none, [`getFilesDir()${F}`]: () => { if (!disk.stat(`${data}/files`)) disk.mkdir(`${data}/files`); return file(`${data}/files`); }, [`getCacheDir()${F}`]: () => file(`${data}/cache`), [`getPackageName()${S}`]: () => pkg, [`getResources()${R}`]: () => only(R), [`getAssets()${AM}`]: () => only(AM), [`getApplicationContext()${C}`]: () => only('Landroid/app/Application;'), [`getSharedPreferences(${S}I)${PREFS}`]: (n) => prefsOf(n),
    [`getSystemService(${S})Ljava/lang/Object;`]: (n) => { if (!services[n]) log(`mirage-android: no system service "${n}" here\n`); return services[n] ? only(services[n]) : null; }, [`startActivity(${I})V`]: (i) => start(i) } });
  define('Landroid/app/Application;', { extends: C }); define(W, { methods: { 'setFlags(II)V': none, 'addFlags(I)V': none } });
  define(I, { fields: { target: null, action: null, uri: null }, methods: { [`<init>(${C}Ljava/lang/Class;)V`]: function (c, k) { this.target = k.of; }, [`<init>(${S}Landroid/net/Uri;)V`]: function (a, u) { this.action = a; this.uri = u; }, [`<init>(${S})V`]: function (a) { this.action = a; } } });
  define(A, { extends: C, fields: { window: null, content: null }, methods: { '<init>()V': none, [`onCreate(${B})V`]: none, 'onStart()V': none, 'onResume()V': none, 'onPause()V': none, 'onStop()V': none, 'onDestroy()V': none, [`getWindow()${W}`]: () => only(W), 'requestWindowFeature(I)Z': one, 'setRequestedOrientation(I)V': none, [`getApplication()Landroid/app/Application;`]: () => only('Landroid/app/Application;'), 'finish()V': function () { post(() => finish(this)); }, [`setContentView(${V})V`]: function (v) { this.content = v; }, [`setContentView(${V}${LP})V`]: function (v) { this.content = v; }, 'runOnUiThread(Ljava/lang/Runnable;)V': (r) => { post(() => call(r, 'run', '()V')); },
    'onKeyDown(ILandroid/view/KeyEvent;)Z': function (k) { if (k === 4) post(() => finish(this)); return k === 4; }, 'onKeyUp(ILandroid/view/KeyEvent;)Z': zero, 'onTouchEvent(Landroid/view/MotionEvent;)Z': zero } });
  function* enter(c) {
    starting--; const top = stack.at(-1); if (top) yield* call(top, 'onPause', '()V');
    const a = create(c, '()V'); stack.push(a); yield* call(a, 'onCreate', `(${B})V`, null); yield* call(a, 'onStart', '()V'); yield* call(a, 'onResume', '()V');
    if (top) yield* call(top, 'onStop', '()V');
  }
  const start = (i) => { if (!i.target) { log(`mirage-android: ${i.action} ${i.uri ? i.uri.s : ''}: nothing here opens it\n`); return; } starting++; post(() => enter(i.target)); };
  function* finish(a) {
    const i = stack.indexOf(a); if (i < 0) return; const top = i === stack.length - 1; stack.splice(i, 1);
    if (top) yield* call(a, 'onPause', '()V'); yield* call(a, 'onStop', '()V'); yield* call(a, 'onDestroy', '()V');
    if (!stack.length && !starting) exit(0); if (top && stack.length) { yield* call(stack.at(-1), 'onStart', '()V'); yield* call(stack.at(-1), 'onResume', '()V'); }
  }

  // ---- android.view, android.widget, android.opengl ----
  const ev = (d, o) => Object.assign(create(find(d)), o);
  define('Landroid/view/MotionEvent;', { fields: { action: 0, x: 0, y: 0 }, methods: { 'getAction()I': function () { return this.action; }, 'getActionMasked()I': function () { return this.action; }, 'getX()F': function () { return this.x; }, 'getY()F': function () { return this.y; }, 'getX(I)F': function () { return this.x; }, 'getY(I)F': function () { return this.y; }, 'getPointerCount()I': one, 'getPointerId(I)I': zero, 'getActionIndex()I': zero } });
  define('Landroid/view/KeyEvent;', { fields: { action: 0, code: 0 }, methods: { 'getAction()I': function () { return this.action; }, 'getKeyCode()I': function () { return this.code; }, 'getRepeatCount()I': zero } });
  define(V, { fields: { context: null, id: -1, visible: 0, click: null, touch: null, keys: null, parent: null }, methods: { [`<init>(${C})V`]: function (c) { this.context = c; }, 'setId(I)V': function (n) { this.id = n; }, 'getId()I': function () { return this.id; }, 'setFocusable(Z)V': none, 'setFocusableInTouchMode(Z)V': none, 'setClickable(Z)V': none, 'setKeepScreenOn(Z)V': none, 'requestFocus()Z': one, 'setVisibility(I)V': function (v) { this.visible = v; }, 'getVisibility()I': function () { return this.visible; }, 'setBackgroundColor(I)V': none, 'setBackgroundDrawable(Landroid/graphics/drawable/Drawable;)V': none, [`setLayoutParams(${LP})V`]: none, 'invalidate()V': none, 'getWidth()I': () => state.width, 'getHeight()I': () => state.height, [`getContext()${C}`]: function () { return this.context; },
    'setOnClickListener(Landroid/view/View$OnClickListener;)V': function (l) { this.click = l; }, 'setOnTouchListener(Landroid/view/View$OnTouchListener;)V': function (l) { this.touch = l; }, 'setOnKeyListener(Landroid/view/View$OnKeyListener;)V': function (l) { this.keys = l; }, 'post(Ljava/lang/Runnable;)Z': (r) => { post(() => call(r, 'run', '()V')); return true; }, 'postDelayed(Ljava/lang/Runnable;J)Z': (r, ms) => { post(() => call(r, 'run', '()V'), lx.mono() + Number(ms) / 1000); return true; },
    'onTouchEvent(Landroid/view/MotionEvent;)Z': zero, 'dispatchKeyEventPreIme(Landroid/view/KeyEvent;)Z': zero, 'onKeyDown(ILandroid/view/KeyEvent;)Z': zero, 'onKeyUp(ILandroid/view/KeyEvent;)Z': zero } });
  const child = function (v) { v.parent = this; this.children.push(v); };
  define(LP, { methods: { '<init>(II)V': none } }); define('Landroid/view/ViewGroup;', { extends: V, fields: { children: () => [] }, methods: { [`addView(${V})V`]: child, [`addView(${V}${LP})V`]: child, [`removeView(${V})V`]: function (v) { this.children = this.children.filter((c) => c !== v); } } });
  const ctor = { [`<init>(${C})V`]: function (c) { this.context = c; } };
  define('Landroid/widget/FrameLayout;', { extends: 'Landroid/view/ViewGroup;', methods: ctor }); define('Landroid/widget/FrameLayout$LayoutParams;', { extends: LP, methods: { '<init>(II)V': none, '<init>(III)V': none } });
  define('Landroid/widget/LinearLayout;', { extends: 'Landroid/view/ViewGroup;', methods: { ...ctor, 'setOrientation(I)V': none } }); define('Landroid/widget/ImageView;', { extends: V, methods: { ...ctor, 'setImageResource(I)V': none } }); define('Landroid/widget/ImageButton;', { extends: 'Landroid/widget/ImageView;', methods: ctor });
  // The GLSurfaceView: its renderer is called at each frame, or at one asked for.
  const G = { renderer: null, always: true, asked: false, ready: false, paused: false, view: null }, RENDER = 'Landroid/opengl/GLSurfaceView$Renderer;', ask = () => { G.asked = true; };
  define('Landroid/view/SurfaceView;', { extends: V, methods: ctor });
  define('Landroid/opengl/GLSurfaceView;', { extends: 'Landroid/view/SurfaceView;', methods: { ...ctor, [`setRenderer(${RENDER})V`]: function (r) { Object.assign(G, { renderer: r, view: this, asked: true }); }, 'setRenderMode(I)V': (n) => { G.always = n === 1; }, 'requestRender()V': ask, 'setPreserveEGLContextOnPause(Z)V': none, 'setEGLContextClientVersion(I)V': (n) => { if (n > 1) throw new Error(`mirage-android: OpenGL ES ${n} is not made yet`); }, 'setEGLConfigChooser(IIIIII)V': none, 'setEGLConfigChooser(Z)V': none, 'onPause()V': () => { G.paused = true; }, 'onResume()V': () => { G.paused = false; ask(); }, 'queueEvent(Ljava/lang/Runnable;)V': (r) => { post(() => call(r, 'run', '()V')); } } });

  // ---- android.hardware, android.media, android.net ----
  const SENSOR = 'Landroid/hardware/Sensor;', LISTENER = 'Landroid/hardware/SensorEventListener;', listeners = new Set();
  define(SENSOR, { methods: { 'getType()I': one } }); define('Landroid/hardware/SensorEvent;', { fields: { values: null, sensor: null, timestamp: () => 0n, accuracy: 3 } });
  define('Landroid/hardware/SensorManager;', { methods: { 'getSensorList(I)Ljava/util/List;': (t) => listOf(t === 1 || t === -1 ? [only(SENSOR)] : []), [`getDefaultSensor(I)${SENSOR}`]: (t) => (t === 1 ? only(SENSOR) : null), [`registerListener(${LISTENER}${SENSOR}I)Z`]: (l, s) => { if (s) listeners.add(l); return !!s; }, [`unregisterListener(${LISTENER})V`]: (l) => { listeners.delete(l); } } });
  define('Landroid/net/Uri;', { fields: { s: '' }, methods: { [`static parse(${S})Landroid/net/Uri;`]: (s) => ev('Landroid/net/Uri;', { s }), [`static fromFile(${F})Landroid/net/Uri;`]: (f) => ev('Landroid/net/Uri;', { s: `file://${disk.norm(f.path)}` }), [`toString()${S}`]: function () { return this.s; } } });
  const MP = 'Landroid/media/MediaPlayer;', DONE = 'Landroid/media/MediaPlayer$OnCompletionListener;';
  define(MP, { fields: { voice: null }, methods: { '<init>()V': none, [`static create(${C}Landroid/net/Uri;)${MP}`]: (c, u) => { const p = u.s.replace(/^file:\/\//, ''), b = disk.read(p); return b ? ev(MP, { voice: sound.voice(b, p) }) : null; }, 'start()V': function () { this.voice.start(); }, 'pause()V': function () { this.voice.pause(); }, 'stop()V': function () { this.voice.pause(); this.voice.at = 0; }, 'release()V': function () { this.voice.pause(); this.voice.ended = null; }, 'isPlaying()Z': function () { return this.voice.playing(); }, 'setLooping(Z)V': function (v) { this.voice.looping = !!v; }, 'setVolume(FF)V': function (l, r) { this.voice.left = l; this.voice.right = r; }, 'seekTo(I)V': function (ms) { this.voice.at = Math.round(ms * 44.1); },
    [`setOnCompletionListener(${DONE})V`]: function (l) { this.voice.ended = l && (() => post(() => call(l, 'onCompletion', `(${MP})V`, this))); } } });

  // ---- the phone: held at fifty degrees, the arrows tilt it, or the page's level (bar.js) ----
  const tilt = [0, 0]; let nudge = 0, last = [state.width / 2, state.height / 2];
  const lean = () => { const h = (k) => (state.held.has(k) ? 1 : 0), want = state.lean || [h(0xe04d) - h(0xe04b), h(0xe050) - h(0xe048)]; for (let i = 0; i < 2; i++) tilt[i] += Math.max(-0.12, Math.min(0.12, want[i] - tilt[i])); };
  const gravity = () => { const pitch = (50 + 15 * tilt[1]) * (Math.PI / 180), up = GRAVITY * Math.sin(pitch), side = 5 * tilt[0], a = state.width > state.height ? [up, side] : [-side, up]; return [...a, GRAVITY * Math.cos(pitch)]; };
  const touchOf = (action, x, y) => post(function* () {
    if (!G.view && !stack.length) return; const e = ev('Landroid/view/MotionEvent;', { action, x, y }), v = G.view || stack.at(-1).content; if (!v) return;
    if (v.touch && (yield* call(v.touch, 'onTouch', `(${V}Landroid/view/MotionEvent;)Z`, v, e))) return;
    if (!(yield* call(v, 'onTouchEvent', '(Landroid/view/MotionEvent;)Z', e)) && stack.length) yield* call(stack.at(-1), 'onTouchEvent', '(Landroid/view/MotionEvent;)Z', e);
  });
  return {
    data, stack, G, listeners, tilt,
    launch(cls) { starting++; post(() => enter(find(cls))); },
    touch(kind, x, y) {
      // A finger never comes down twice at the same place, as a mouse does: a game may look for that change.
      if (kind === 'down') { nudge ^= 1; } last = [x, y]; touchOf(kind === 'down' ? 0 : kind === 'up' ? 1 : 2, x + nudge, y + nudge);
    },
    key(down, k) {
      const code = KEYCODES[k]; if (!code) return;
      post(function* () {
        const a = stack.at(-1), v = G.view || (a && a.content), e = ev('Landroid/view/KeyEvent;', { action: down ? 0 : 1, code }), KE = 'Landroid/view/KeyEvent;'; if (!a) return;
        if (v && (yield* call(v, 'dispatchKeyEventPreIme', `(${KE})Z`, e))) return;
        for (const o of [v, a]) if (o && (yield* call(o, down ? 'onKeyDown' : 'onKeyUp', `(I${KE})Z`, code, e))) return;
        if (code === 62 || code === 66) touchOf(down ? 0 : 1, last[0] + (down ? nudge ^= 1 : nudge), last[1] + nudge);   // a game with no use for the space bar gets a finger where the last was
      });
    },
    /** What the accelerometer says, to those who listen. */
    *sense() { lean(); for (const l of [...listeners]) { const values = vm.array('[F', 3); values.set(gravity()); yield* call(l, 'onSensorChanged', '(Landroid/hardware/SensorEvent;)V', ev('Landroid/hardware/SensorEvent;', { values, sensor: only(SENSOR), timestamp: BigInt(Math.floor(lx.mono() * 1e9)) })); } },
    wants: () => G.renderer && !G.paused && (G.always || G.asked),
    *frame() {
      const gl = only('Lmirage/GL;'), GL10 = 'Ljavax/microedition/khronos/opengles/GL10;'; G.asked = false;
      if (!G.ready) { G.ready = true; yield* call(G.renderer, 'onSurfaceCreated', `(${GL10}Ljavax/microedition/khronos/egl/EGLConfig;)V`, gl, only('Ljavax/microedition/khronos/egl/EGLConfig;')); yield* call(G.renderer, 'onSurfaceChanged', `(${GL10}II)V`, gl, state.width, state.height); }
      yield* call(G.renderer, 'onDrawFrame', `(${GL10})V`, gl);
    },
  };
}
