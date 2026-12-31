// dalvik.js — Dalvik bytecode (dex.js) as JavaScript: a class a prototype, an object a JavaScript object, a method a
// function made when it is first called. No interpreter and no register file: each register is split into variables by the
// definitions that reach its uses, which also says what a constant is (0 is an int, a float or null by what reads it).
//
// Values: int, short, char, byte and boolean are numbers; long a BigInt; float and double numbers; a String a JavaScript
// string; an array a typed array or an Array, with its class in `desc`; null is null.
//
// A method of the application's library is reached by leaving JavaScript: a method that may call one is a generator that
// yields { native, args }, and whoever runs it (runtime.drive) goes on when the library has returned. Which methods those
// are is worked out once over the whole DEX, by name and signature. What waits (Thread.sleep) yields too.
import { readDex } from './dex.js';

const ARRAYS = { Z: Int8Array, B: Int8Array, S: Int16Array, C: Uint16Array, I: Int32Array, J: BigInt64Array, F: Float32Array, D: Float64Array };
const isRef = (t) => t[0] === 'L' || t[0] === '[' || t === 'R';
const kindOf = (t) => (isRef(t) ? t : 'ZBSCI'.includes(t) ? 'I' : t);
const float = new DataView(new ArrayBuffer(8));
const bits32 = (n) => { float.setInt32(0, n); return float.getFloat32(0); }, bits64 = (n) => { float.setBigInt64(0, n); return float.getFloat64(0); };

export function dalvik({ log = () => {} } = {}) {
  const classes = new Map(), dexes = new Map(), ids = new Map(), names = new Map(), strung = {};
  /** A method's property: its name and signature by number, readable in a profile. */
  const id = (name, sig) => { const k = name + sig; let v = ids.get(k); if (!v) { ids.set(k, v = `${name.replace(/\W/g, '_')}$${ids.size}`); names.set(v, [name, sig]); } return v; };
  const waiting = new Set();                                   // the ids of the methods that are generators
  const directId = (cls, m) => (m.direct || m.static ? `${cls} ${m.name}${m.sig}` : id(m.name, m.sig));

  // ---- classes ----
  let serial = 0;
  const make = (desc, sup, interfaces, access = 0) => {
    const c = { desc, name: desc.slice(1, -1).replace(/\//g, '.'), n: serial++, super: sup, interfaces, access, proto: Object.create(sup ? sup.proto : null), statics: Object.create(sup ? sup.statics : null), fields: new Map(), state: 2, ctor: null, clinit: null };
    c.proto.cls = c; classes.set(desc, c); return c;
  };
  /**
   * A class of Android's or Java's own, made in JavaScript: `methods` by "name(args)ret", `this` the object; a name starting
   * with "static " is static, with "wait " a generator. `fields`: what a new object has.
   */
  const define = (desc, { extends: sup = desc === 'Ljava/lang/Object;' ? null : 'Ljava/lang/Object;', implements: ifs = [], fields = {}, statics = {}, methods = {} } = {}) => {
    const c = make(desc, sup && find(sup), ifs.map(find)); c.own = fields; c.made = true;
    for (const [n, v] of Object.entries(statics)) c.fields.set(n, { static: true, prop: n }), c.statics[n] = v;
    also(desc, methods); return c;
  };
  /** Fields of a class made here that are kept elsewhere: { name: [get(object), set(object, value)] }. */
  const lent = (desc, all) => { const c = classes.get(desc); for (const [n, [get, set]] of Object.entries(all)) { c.fields.set(n, { static: false, prop: n, kept: true }); Object.defineProperty(c.proto, n, { get() { return get(this); }, set(v) { set(this, v); } }); } };
  const asks = (r) => r && typeof r.next === 'function' && !r.cls, truth = function* (r) { return (yield* r) ? 1 : 0; }, GENERATOR = Object.getPrototypeOf(function* () {});
  /** More methods for a class made here, by "name(args)ret" as `define` has them. */
  const also = (desc, methods) => {
    const c = classes.get(desc);
    for (const [key, f] of Object.entries(methods)) {
      const [, stat, wait, name, sig] = /^(static )?(wait )?([^(]+)(\(.*)$/.exec(key), p = id(name, sig);
      (stat ? c.statics : c.proto)[p] = sig.endsWith('Z') && !wait ? function (...a) { const r = f.apply(this, a); return asks(r) ? truth(r) : r ? 1 : 0; } : f;
      if (!wait && Object.getPrototypeOf(f) === GENERATOR) throw new Error(`mirage-android: ${desc}${key} is a generator and does not say "wait"`);
      if (wait) waiting.add(stat || name === '<init>' ? `${desc} ${name}${sig}` : p); else if (dexes.size && !stat && waiting.has(p)) patient(c.proto, p);
    }
  };
  /** Static fields of a class made here, given once its objects can be. */
  const constants = (desc, all) => { const c = find(desc); for (const [n, v] of Object.entries(all)) { c.fields.set(n, { static: true, prop: n }); c.statics[n] = v; } };
  const arrayClass = (desc) => { const c = make(desc, find('Ljava/lang/Object;'), []); c.name = desc.replace(/\//g, '.'); c.element = desc.slice(1); const p = id('clone', '()Ljava/lang/Object;'); c.proto[p] = twin; if (waiting.has(p)) patient(c.proto, p); return c; };
  const twin = function () { const a = this.slice(); a.desc = this.desc; return a; };
  function find(desc) {
    const c = classes.get(desc); if (c) return c;
    if (desc[0] === '[') return arrayClass(desc);
    const d = dexes.get(desc); if (!d) throw new Error(`mirage-android: the class ${desc.slice(1, -1).replace(/\//g, '.')} is not made here`);
    const k = make(desc, d.super && named(d.super), d.interfaces.map(named), d.access); k.dex = d; k.state = 0;
    for (const f of d.fields) {
      k.fields.set(f.name, { static: f.static, type: f.type, access: f.access, notes: f.notes, generic: f.generic, prop: `${f.name.replace(/\W/g, '_')}$${k.n}` });
      if (f.static) k.statics[k.fields.get(f.name).prop] = f.value === undefined ? zero(f.type) : f.value && f.value.type ? classObject(f.value.type) : f.type === 'J' ? BigInt(f.value) : f.value;
    }
    for (const m of d.methods) {
      if (m.name === '<clinit>') { k.clinit = m; continue; }
      if (m.abstract) continue;
      const on = m.static ? k.statics : k.proto, p = id(m.name, m.sig);
      if (m.native) { on[p] = nativeStub(k, m); continue; }
      on[p] = lazily(k, m, on, p);
    }
    if (!(d.access & 0x200)) inherited(k);
    if (!k.clinit) k.state = k.super && k.super.state < 2 ? 0 : 2;
    return k;
  }
  // A method made at its first call: the function that makes it calls what it made.
  function lazily(k, m, on, p) { const lazy = function (...a) { const f = compile(k, m); if (on[p] === lazy) on[p] = f; return f.apply(this, a); }; lazy.lazy = true; return lazy; }
  /** Whether the interface `a` is `b` or extends it. */
  const below = (a, b) => a === b || a.interfaces.some((i) => below(i, b));
  /** What a class has of its interfaces: their methods with a body, where neither it nor a class above it has its own; the most precise interface's. */
  function inherited(k) {
    const given = (k.given = new Map(k.super ? k.super.given : null)), take = (I) => {
      for (const p of Object.getOwnPropertyNames(I.proto)) {
        if (p === 'cls' || Object.hasOwn(k.proto, p) && given.get(p) === undefined) continue;
        const from = given.get(p); if (p in k.proto && (!from || from === I || !below(I, from))) continue;
        given.set(p, I); k.proto[p] = function own(...a) { const r = I.proto[p].apply(this, a); if (k.proto[p] === own) k.proto[p] = I.proto[p]; return r; };
      }
      for (const i of I.interfaces) take(i);
    };
    for (const p of Object.getOwnPropertyNames(k.proto)) given.delete(p); for (const i of k.interfaces) take(i);
  }
  /** A class code names, which may be one of a later Android its author never lets this one reach: nothing of it is made, and what is called or read says so then. */
  const absent = new Map(), named = (desc) => { if (classes.has(desc) || desc[0] === '[' || dexes.has(desc)) return find(desc); let c = absent.get(desc); if (!c) { c = make(desc, find('Ljava/lang/Object;'), []); classes.delete(desc); c.made = true; c.absent = true; absent.set(desc, c); } return c; };
  const zero = (t) => (isRef(t) ? null : t === 'J' ? 0n : 0);
  // A constant of an interface the class's interfaces extend is the class's too: Glide's FitCenter reads Key.CHARSET,
  // Key extended by Transformation, which its superclass implements (2048).
  const ifaceField = (k, name) => { for (const i of k.interfaces) { const g = i.fields.get(name); if (g) return { c: i, ...g }; const h = ifaceField(i, name); if (h) return h; } return null; };
  const fieldOf = (ref) => {
    for (let c = find(ref.cls); c; c = c.super) { const f = c.fields.get(ref.name); if (f) return { c, ...f }; const g = ifaceField(c, ref.name); if (g) return g; if (c.own && ref.name in c.own) return { c, prop: ref.name, static: false }; }
    throw new Error(`mirage-android: the field ${ref.name} of ${ref.cls} is not made here`);
  };
  /** A new object of `c`, its fields at zero, no constructor run. */
  const constructor = (c) => {
    if (c.ctor) return c.ctor;
    const own = [], all = {}; for (let k = c; k; k = k.super) { const set = []; for (const f of k.fields.values()) if (!f.static && !f.kept) set.push(`this.${f.prop} = ${isRef(f.type) ? 'null' : f.type === 'J' ? '0n' : '0'};`); own.unshift(...set); if (k.own) for (const n of Object.keys(k.own)) if (!(n in all)) all[n] = k.own[n]; }   // a class's own value before its superclass's
    const base = Object.entries(all);
    const init = base.map(([n, v]) => `this.${n} = ${typeof v === 'function' ? `B[${JSON.stringify(n)}]()` : typeof v === 'bigint' ? `${v}n` : JSON.stringify(v)};`);
    c.ctor = new Function('B', `return function ${c.name.replace(/\W/g, '_')}() { ${init.join(' ')} ${own.join(' ')} }`)(all); c.ctor.prototype = c.proto; return c.ctor;
  };
  const create = (c, sig, ...args) => { init(c); const o = new (constructor(c))(), r = sig && o[id('<init>', sig)](...args); if (asks(r) && !r.next().done) throw new Error(`mirage-android: ${c.name}'s constructor waits, and what makes it cannot`); return o; };
  /** The same where its constructor may wait. */
  const born = function* (c, sig, ...args) { yield* started(c); const o = new (constructor(c))(), r = o[id('<init>', sig)](...args); if (asks(r)) yield* r; return o; };
  /** A class's static initialiser, its superclass's first. */
  const init = (c) => {
    if (c.state) return c; c.state = 1; c.by = hooks.thread(); if (c.super) init(c.super);
    if (c.clinit) { const r = compile(c, c.clinit)(); if (r && r.next) { const s = r.next(); if (!s.done) throw new Error(`mirage-android: ${c.name}'s static initialiser calls the library`); } }
    c.state = 2; return c;
  };
  /** The same where the initialiser may wait: another thread that needs the class waits for it. */
  const started = function* (c) {
    while (c.state === 1 && c.by !== hooks.thread()) yield { wait: 0.001 }; if (c.state) return c;
    c.state = 1; c.by = hooks.thread(); if (c.super) yield* started(c.super); if (c.clinit) { const r = compile(c, c.clinit)(); if (asks(r)) yield* r; } c.state = 2; return c;
  };
  const hooks = { thread: () => null };
  /** Whether making a class ready may wait: its own initialiser, or one of its superclasses'. */
  const slowly = (d) => { for (; d && dexes.has(d); d = dexes.get(d).super) if (waiting.has(`${d} <clinit>()V`)) return true; return false; };
  const natives = new Map();
  const nativeStub = (k, m) => { const key = `${k.desc} ${m.name}${m.sig}`; return function* (...args) { return yield { native: key, method: m, cls: k, self: m.static ? null : this, args }; }; };

  // ---- what the generated code calls ----
  const isA = (c, want) => { for (let k = c; k; k = k.super) { if (k === want) return true; for (const i of k.interfaces) if (isA(i, want)) return true; } return want.element !== undefined && c.element !== undefined && isRef(want.element) && isRef(c.element) && isA(find(c.element), find(want.element)) || want.desc === 'Ljava/lang/Object;'; };
  // An array made in JavaScript without its descriptor is known by its kind: Int8Array a byte[], an Array an Object[].
  const UNTOLD = new Map([[Int8Array, '[B'], [Int16Array, '[S'], [Uint16Array, '[C'], [Int32Array, '[I'], [BigInt64Array, '[J'], [Float32Array, '[F'], [Float64Array, '[D'], [Array, '[Ljava/lang/Object;']]);
  const classOf = (o) => (typeof o === 'string' ? find('Ljava/lang/String;') : o.desc && !o.cls ? find(o.desc) : o.cls || (UNTOLD.has(o.constructor) ? find(UNTOLD.get(o.constructor)) : o.cls));
  const instance = (o, want) => (o !== null && isA(classOf(o), want) ? 1 : 0);
  /** A JavaScript error made now, with enough of the stack to read the Java methods running (`stack`). */
  const caught = (m) => { const w = Error.stackTraceLimit; Error.stackTraceLimit = 200; const e = new Error(m); Error.stackTraceLimit = w; return e; };
  const raise = (desc, message = null) => { const e = create(find(desc)); e.message = message; e.js = caught(message || desc); return e; };
  const classObject = (desc) => { const c = primitive(desc) || named(desc); return (c.object ??= Object.assign(create(find('Ljava/lang/Class;')), { of: c })); };
  const primitive = (d) => (d.length === 1 ? classes.get(d) || Object.assign(make(d, null, []), { name: { Z: 'boolean', B: 'byte', S: 'short', C: 'char', I: 'int', J: 'long', F: 'float', D: 'double', V: 'void' }[d] }) : null);
  const ABSTRACT = 'Ljava/lang/AbstractMethodError;';
  let jumps = 0;
  const J = { twin, TURN: { wait: 0.001 },
    /** Whether a thread other than the main one has looped long enough to let the others have their turn (every 16384 jumps back):
     * for a millisecond, so that the screen is drawn and the page breathes too. */
    late: () => (++jumps & 0x3fff) === 0 && hooks.thread() !== null,
    init, started, isA: instance, imul: Math.imul, fround: Math.fround,
    div: (a, b) => { if (!b) throw raise('Ljava/lang/ArithmeticException;', 'divide by zero'); return (a / b) | 0; }, rem: (a, b) => { if (!b) throw raise('Ljava/lang/ArithmeticException;', 'divide by zero'); return a % b | 0; },
    ldiv: (a, b) => { if (!b) throw raise('Ljava/lang/ArithmeticException;', 'divide by zero'); return BigInt.asIntN(64, a / b); }, lrem: (a, b) => { if (!b) throw raise('Ljava/lang/ArithmeticException;', 'divide by zero'); return a % b; },
    toInt: (v) => (v !== v ? 0 : v >= 2147483647 ? 2147483647 : v <= -2147483648 ? -2147483648 : v | 0),
    toLong: (v) => (v !== v ? 0n : v >= 9223372036854775807 ? 9223372036854775807n : v <= -9223372036854775808 ? -9223372036854775808n : BigInt(Math.trunc(v))),
    cmp: (a, b, nan) => (a > b ? 1 : a === b ? 0 : a < b ? -1 : nan), lcmp: (a, b) => (a > b ? 1 : a === b ? 0 : -1),
    index: (a, i) => { if (a === null) throw raise('Ljava/lang/NullPointerException;', 'null array'); throw raise('Ljava/lang/ArrayIndexOutOfBoundsException;', `length=${a.length}; index=${i}`); },
    array(desc, n) { if (n < 0) throw raise('Ljava/lang/NegativeArraySizeException;', String(n)); const T = ARRAYS[desc[1]], a = desc.length === 2 && T ? new T(n) : new Array(n).fill(null); a.desc = desc; return a; },
    fill(a, d) { const T = ARRAYS[a.desc[1]], s = new T(d.bytes.buffer, d.bytes.byteOffset, d.n); a.set(s); },
    // 0 is a null that came through a mixed web (one const 0 read as a number elsewhere).
    cast(o, c) { if (o === 0) return null; if (o !== null && !instance(o, c)) throw raise('Ljava/lang/ClassCastException;', `${classOf(o).name} cannot be cast to ${c.name}`); return o; },
    vt: (o) => (typeof o === 'string' ? find('Ljava/lang/String;').proto : o.desc && !o.cls ? find(o.desc).proto : !o.cls && UNTOLD.has(o.constructor) ? find(UNTOLD.get(o.constructor)).proto : o),
    /** What a catch sees: Java's own, or JavaScript's error for a null used. */
    /** `bare`: the method answers for a class that lacks one of an interface's methods (AbstractMethodError). */
    thrown(e, bare = false) {
      if (e && e.cls) return e;
      if (bare && e instanceof TypeError && / is not (a function|iterable)/.test(e.message)) return raise(ABSTRACT, e.message);
      if (e instanceof TypeError && /null/.test(e.message)) { const n = raise('Ljava/lang/NullPointerException;', e.message); n.js = e; return n; }
      if (e instanceof RangeError && /call stack/.test(e.message)) { const n = raise('Ljava/lang/StackOverflowError;'); n.js = e; return n; }
      throw e;
    },
    newString(sig, ...a) { const f = strung[sig]; if (!f) throw new Error(`mirage-android: java.lang.String.<init>${sig} is not made here`); return f(...a); },
    absent(what) { throw new Error(`mirage-android: the field ${what} is not made here`); },
    npe: () => raise('Ljava/lang/NullPointerException;'),
  };

  // ---- a method's code ----
  /** What each instruction reads and writes: { use: [[register, type]], def: [register, type], same: registers of one type }. '?': not said. */
  function effects(i, prev, m) {
    const o = i.op, use = [], r = { use, def: null, same: null }, D = (x, t) => { r.def = [x, t]; }, U = (x, t) => use.push([x, t]);
    const bin = (k) => ['I', 'J', 'F', 'D'][k];
    if (o >= 0x01 && o <= 0x09) { const t = o <= 3 ? '?' : o <= 6 ? 'W' : 'R'; U(i.b, t); D(i.a, t); r.same = true; }
    else if (o >= 0x0a && o <= 0x0c) D(i.a, prev.method ? kindOf(prev.method.ret) : prev.type); else if (o === 0x0d) D(i.a, 'R');
    else if (o >= 0x0f && o <= 0x11) U(i.a, kindOf(m.ret));
    else if (o >= 0x12 && o <= 0x15) D(i.a, '?'); else if (o >= 0x16 && o <= 0x19) D(i.a, 'W'); else if (o === 0x1a || o === 0x1b) D(i.a, 'Ljava/lang/String;'); else if (o === 0x1c) D(i.a, 'Ljava/lang/Class;');
    else if (o === 0x1d || o === 0x1e || o === 0x27) U(i.a, 'R'); else if (o === 0x1f) { U(i.a, 'R'); D(i.a, i.type); } else if (o === 0x20) { U(i.b, 'R'); D(i.a, 'I'); } else if (o === 0x21) { U(i.b, 'R'); D(i.a, 'I'); }
    else if (o === 0x22) D(i.a, i.type); else if (o === 0x23) { U(i.b, 'I'); D(i.a, i.type); } else if (o === 0x24 || o === 0x25) i.regs.forEach((x) => U(x, kindOf(i.type.slice(1)))); else if (o === 0x26) U(i.a, 'R');
    else if (o === 0x2b || o === 0x2c) U(i.a, 'I'); else if (o >= 0x2d && o <= 0x31) { const t = o < 0x2f ? 'F' : o < 0x31 ? 'D' : 'J'; U(i.b, t); U(i.c, t); D(i.a, 'I'); }
    else if (o >= 0x32 && o <= 0x37) { const t = o < 0x34 ? '?' : 'I'; U(i.a, t); U(i.b, t); } else if (o >= 0x38 && o <= 0x3d) U(i.a, o < 0x3a ? '?' : 'I');
    else if (o >= 0x44 && o <= 0x51) { const get = o < 0x4b, k = (o - 0x44) % 7, t = ['?', 'W', 'R', 'I', 'I', 'I', 'I'][k]; U(i.b, 'R'); U(i.c, 'I'); if (get) D(i.a, t); else U(i.a, t); r.array = [i.b, i.a, get]; }
    else if (o >= 0x52 && o <= 0x5f) { U(i.b, 'R'); if (o < 0x59) D(i.a, kindOf(i.field.type)); else U(i.a, kindOf(i.field.type)); }
    else if (o >= 0x60 && o <= 0x6d) { if (o < 0x67) D(i.a, kindOf(i.field.type)); else U(i.a, kindOf(i.field.type)); }
    else if (o >= 0x6e && o <= 0x78) { let k = 0; if (o !== 0x71 && o !== 0x77) U(i.regs[k++], i.method.cls); for (const t of i.method.args) { U(i.regs[k], kindOf(t)); k += t === 'J' || t === 'D' ? 2 : 1; } }
    else if (o >= 0x7b && o <= 0x8f) { const [f, t] = ['II', 'II', 'JJ', 'JJ', 'FF', 'DD', 'IJ', 'IF', 'ID', 'JI', 'JF', 'JD', 'FI', 'FJ', 'FD', 'DI', 'DJ', 'DF', 'II', 'II', 'II'][o - 0x7b]; U(i.b, f); D(i.a, t); }
    else if (o >= 0x90 && o <= 0xaf) { const k = o - 0x90, t = k < 22 ? bin(k < 11 ? 0 : 1) : bin(k < 27 ? 2 : 3); U(i.b, t); U(i.c, k >= 19 && k < 22 ? 'I' : t); D(i.a, t); }
    else if (o >= 0xb0 && o <= 0xcf) { const k = o - 0xb0, t = k < 22 ? bin(k < 11 ? 0 : 1) : bin(k < 27 ? 2 : 3); U(i.a, t); U(i.b, k >= 19 && k < 22 ? 'I' : t); D(i.a, t); }
    else if (o >= 0xd0 && o <= 0xe2) { U(i.b, 'I'); D(i.a, 'I'); }
    return r;
  }
  const sharper = (a, b) => (a === undefined || a === '?' ? b : b === '?' || b === undefined || b === a ? a : a === 'W' ? b : b === 'W' ? a : a === 'R' && isRef(b) ? b : a);
  const wide = (t) => t === 'J' || t === 'D' || t === 'W';

  function analyse(k, m) {
    const { insns, tries, regs, ins } = m.code, at = new Map(insns.map((i, n) => [i.pc, n])), n = insns.length;
    const params = []; { let r = regs - ins; if (!m.static) params.push([r++, k.desc]); for (const t of m.args) { params.push([r, kindOf(t)]); r += t === 'J' || t === 'D' ? 2 : 1; } }
    const fx = insns.map((i, q) => effects(i, q ? insns[q - 1] : null, m)), handlers = insns.map(() => []);
    for (const t of tries) { const to = t.handlers.map((h) => at.get(h.pc)); if (t.all >= 0) to.push(at.get(t.all)); insns.forEach((i, q) => { if (i.pc >= t.from && i.pc < t.to) handlers[q].push(...to); }); }
    const next = insns.map((i, q) => { const o = i.op, out = []; if (i.to !== undefined) out.push(at.get(i.to)); if (i.cases) for (const c of i.cases) out.push(at.get(c[1])); if (!((o >= 0x0e && o <= 0x11) || o === 0x27 || (o >= 0x28 && o <= 0x2a))) out.push(q + 1); return out; });
    // Which definitions reach each instruction: definition d is parameter d, or instruction d - params.length.
    const P = params.length, reach = new Array(n).fill(null), work = [0], first = new Map();
    params.forEach(([r], d) => first.set(r, new Set([d]))); reach[0] = first;
    const merge = (q, state) => { const have = reach[q]; if (!have) { reach[q] = new Map([...state].map(([r, s]) => [r, new Set(s)])); work.push(q); return; } let more = false; for (const [r, s] of state) { let h = have.get(r); if (!h) have.set(r, h = new Set()); for (const d of s) if (!h.has(d)) { h.add(d); more = true; } } if (more) work.push(q); };
    while (work.length) {
      const q = work.pop(), before = reach[q]; for (const h of handlers[q]) merge(h, before);
      let after = before; const d = fx[q].def; if (d) { after = new Map(before); after.set(d[0], new Set([P + q])); if (wide(d[1])) after.delete(d[0] + 1); }
      for (const t of next[q]) if (t < n) merge(t, after);
    }
    // Definitions that reach one use are one variable; what reads or writes it says its type.
    const up = Array.from({ length: P + n }, (_, i) => i), root = (d) => { while (up[d] !== d) d = up[d] = up[up[d]]; return d; }, join = (a, b) => { a = root(a); b = root(b); if (a !== b) up[b] = a; };
    const web = (q, r) => { const s = reach[q] && reach[q].get(r); return s && s.size ? [...s][0] : -1; };
    for (let q = 0; q < n; q++) if (reach[q]) for (const [r] of fx[q].use) { const s = reach[q].get(r); if (s) { const [a, ...more] = s; more.forEach((b) => join(a, b)); } }
    // A web both a number and a reference read (a const 0 that is null on one path and 0 on another) is `mixed`: its zero tests take either.
    const prim = (t) => t !== undefined && t !== '?' && t !== 'W' && !isRef(t), mixed = new Set();
    const type = new Map(), say = (d, t) => { if (d < 0) return; const w = root(d), was = type.get(w); if (was && t && ((prim(was) && isRef(t)) || (isRef(was) && prim(t)))) mixed.add(w); type.set(w, sharper(was, t)); };
    params.forEach(([, t], d) => say(d, t));
    for (let turn = 0; turn < 4; turn++) for (let q = 0; q < n; q++) {
      if (!reach[q]) continue; const { use, def, same, array } = fx[q], i = insns[q];
      for (const [r, t] of use) say(web(q, r), t); if (def) say(P + q, def[1]);
      const link = (a, b) => { if (a < 0 || b < 0) return; say(a, type.get(root(b)) ?? '?'); say(b, type.get(root(a)) ?? '?'); };
      if (same) link(P + q, web(q, i.b));
      if (i.op === 0x32 || i.op === 0x33) { const a = web(q, i.a), b = web(q, i.b), ta = a >= 0 && type.get(root(a)), tb = b >= 0 && type.get(root(b)); if (ta && isRef(ta)) say(b, 'R'); else if (tb && isRef(tb)) say(a, 'R'); else link(a, b); }
      if (array) { const ta = type.get(root(web(q, array[0]))), el = ta && ta[0] === '[' ? kindOf(ta.slice(1)) : null; if (el) say(array[2] ? P + q : web(q, array[1]), el); }
    }
    return { insns, tries, at, next, handlers, fx, reach, params, P, web, root, type, mixed };
  }

  const LITERAL = { 'Ljava/lang/Object;': 1, 'Ljava/lang/CharSequence;': 1, 'Ljava/lang/Comparable;': 1 };
  let made = 0;
  function compile(k, m) {
    const a = analyse(k, m), { insns, at, next, handlers, reach, P, web, root, type, mixed } = a, n = insns.length, gen = waiting.has(directId(k.desc, m)) || (m.name === '<clinit>' && waiting.has(`${k.desc} <clinit>()V`));
    const K = [], where = new Map(), k_ = (o) => { if (!where.has(o)) { where.set(o, K.length); K.push(o); } return `K${where.get(o)}`; };
    const cls = (d) => k_(named(d)), names = new Map(), decl = new Set();
    const name = (d, r) => { const w = root(d); let v = names.get(w); if (!v) { v = `v${r}_${names.size}`; names.set(w, v); if (w >= P || true) decl.add(v); } return v; };
    const T = (d) => (d < 0 ? 'I' : type.get(root(d)) || 'I');
    const params = a.params.map(([r], d) => { const v = name(d, r); decl.delete(v); return v; });
    const self = m.static ? null : params[0];
    // Blocks: where a jump lands, after one, and where the exceptions caught change.
    const lead = new Set([0]); for (let q = 0; q < n; q++) { if (insns[q].to !== undefined || insns[q].cases) { for (const t of next[q]) lead.add(t); lead.add(q + 1); } for (const h of handlers[q]) lead.add(h); if (q && handlers[q].join() !== handlers[q - 1].join()) lead.add(q); }
    const flat = lead.size === 1 || ![...insns].some((i, q) => reach[q] && (i.to !== undefined || i.cases || handlers[q].length)), tried = handlers.some((h, q) => h.length && reach[q]);
    // A loop of a thread's own lets the others run now and then, as a phone's threads are taken turns at (Doodle Jump's game
    // thread draws only once the main thread has said its surface is there): only where the method can wait, at a jump back.
    let here = 0; const go = (q) => (gen && q <= here ? `{ pc = ${q}; if (J.late()) yield J.TURN; continue; }` : `{ pc = ${q}; continue; }`), body = [];
    const ready = (c) => (gen && slowly(c.desc) ? `if (${k_(c)}.state < 2) yield* J.started(${k_(c)});` : `J.init(${k_(c)});`);
    for (let q = 0; q < n; q++) {
      if (!reach[q]) continue; here = q;
      if (!flat && lead.has(q)) body.push(`case ${q}:${tried ? ` at = ${q};` : ''}`);
      const i = insns[q], o = i.op, u = (r) => { const d = web(q, r); return d < 0 ? 'null' : name(d, r); }, tu = (r) => T(web(q, r)), set = (v) => body.push(`${name(P + q, i.a)} = ${v};`);
      const say = (s) => body.push(s), td = T(P + q);
      if (o === 0x00 || o === 0x1d || o === 0x1e) { if (o === 0x1d) say(`if (${u(i.a)} === null) throw J.npe();`); }
      else if (o <= 0x09) set(u(i.b)); else if (o <= 0x0c) set('$r'); else if (o === 0x0d) set('$e');
      else if (o === 0x0e) say('return;'); else if (o <= 0x11) say(`return ${u(i.a)};`);
      else if (o <= 0x15) set(isRef(td) ? 'null' : td === 'F' ? number(bits32(i.lit)) : String(i.lit)); else if (o <= 0x19) set(td === 'D' ? number(bits64(BigInt(i.lit))) : `${BigInt(i.lit)}n`);
      else if (o <= 0x1b) set(JSON.stringify(i.string).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')); else if (o === 0x1c) set(k_(classObject(i.type)));
      else if (o === 0x1f) set(`J.cast(${u(i.a)}, ${cls(i.type)})`); else if (o === 0x20) set(`J.isA(${u(i.b)}, ${cls(i.type)})`); else if (o === 0x21) set(`${u(i.b)}.length`);
      else if (o === 0x22 && i.type === 'Ljava/lang/String;') set('""');
      else if (o === 0x22) { const c = named(i.type); set(`new (${k_(constructor(c))})()`); if (c.state < 2) body.splice(body.length - 1, 0, ready(c)); }
      else if (o === 0x23) set(`J.array(${JSON.stringify(i.type)}, ${u(i.b)})`);
      else if (o === 0x24 || o === 0x25) { say(`$r = J.array(${JSON.stringify(i.type)}, ${i.regs.length});`); i.regs.forEach((r, j) => say(`$r[${j}] = ${u(r)};`)); }
      else if (o === 0x26) say(`J.fill(${u(i.a)}, ${k_(i.data)});`); else if (o === 0x27) say(`throw ${u(i.a)} === null ? J.npe() : ${u(i.a)};`);
      else if (o <= 0x2a) say(go(at.get(i.to))); else if (i.cases) say(`switch (${u(i.a)}) { ${i.cases.map(([v, t]) => `case ${v}: pc = ${at.get(t)}; continue L;`).join(' ')} }`);
      else if (o <= 0x31) set(o === 0x31 ? `J.lcmp(${u(i.b)}, ${u(i.c)})` : `J.cmp(${u(i.b)}, ${u(i.c)}, ${o === 0x2d || o === 0x2f ? -1 : 1})`);
      else if (o <= 0x37) say(`if (${u(i.a)} ${['===', '!==', '<', '>=', '>', '<='][o - 0x32]} ${u(i.b)}) ${go(at.get(i.to))}`);
      else if (o <= 0x39 && web(q, i.a) >= 0 && mixed.has(root(web(q, i.a)))) say(`if (${o === 0x38 ? '' : '!'}(${u(i.a)} === 0 || ${u(i.a)} === null)) ${go(at.get(i.to))}`);
      else if (o <= 0x3d) say(`if (${u(i.a)} ${['===', '!==', '<', '>=', '>', '<='][o - 0x38]} ${isRef(tu(i.a)) ? 'null' : '0'}) ${go(at.get(i.to))}`);
      else if (o <= 0x4a) { const arr = u(i.b), x = u(i.c); say(`if (${arr} === null || ${x} >>> 0 >= ${arr}.length) J.index(${arr}, ${x});`); set(`${arr}[${x}]`); }
      else if (o <= 0x51) { const arr = u(i.b), x = u(i.c); say(`if (${arr} === null || ${x} >>> 0 >= ${arr}.length) J.index(${arr}, ${x});`); say(`${arr}[${x}] = ${u(i.a)};`); }
      else if (o <= 0x6d && named(i.field.cls).absent) say(`J.absent(${JSON.stringify(`${i.field.name} of ${i.field.cls}`)});`);
      else if (o <= 0x5f) { const f = fieldOf(i.field); if (o < 0x59) set(`${u(i.b)}.${f.prop}`); else say(`${u(i.b)}.${f.prop} = ${narrow(i.field.type, u(i.a))};`); }
      else if (o <= 0x6d) { const f = fieldOf(i.field); if (f.c.state < 2) say(ready(f.c)); if (o < 0x67) set(`${k_(f.c.statics)}.${f.prop}`); else say(`${k_(f.c.statics)}.${f.prop} = ${narrow(i.field.type, u(i.a))};`); }
      else if (o <= 0x78 && i.method.name === '<init>' && i.method.cls === 'Ljava/lang/String;') { let r = 1; say(`${u(i.regs[0])} = J.newString(${[JSON.stringify(i.method.sig), ...i.method.args.map((t) => { const v = u(i.regs[r]); r += t === 'J' || t === 'D' ? 2 : 1; return v; })].join(', ')});`); }   // a string made: JavaScript's own
      else if (o <= 0x78) say(`$r = ${invoke(i, k, u, k_, gen)};`);
      else if (o <= 0x8f) { const v = u(i.b); set([`-${v} | 0`, `~${v}`, `BigInt.asIntN(64, -${v})`, `~${v}`, `-${v}`, `-${v}`, `BigInt(${v})`, `J.fround(${v})`, v, `Number(BigInt.asIntN(32, ${v}))`, `J.fround(Number(${v}))`, `Number(${v})`, `J.toInt(${v})`, `J.toLong(${v})`, v, `J.toInt(${v})`, `J.toLong(${v})`, `J.fround(${v})`, `${v} << 24 >> 24`, `${v} & 65535`, `${v} << 16 >> 16`][o - 0x7b]); }
      else if (o <= 0xcf) { const two = o >= 0xb0; set(arithmetic(two ? o - 0xb0 : o - 0x90, u(two ? i.a : i.b), u(two ? i.b : i.c))); }
      else { const q8 = o >= 0xd8, op = q8 ? o - 0xd8 : o - 0xd0, v = u(i.b), l = `${i.lit < 0 ? `(${i.lit})` : i.lit}`; set(op === 1 ? `${l} - ${v} | 0` : op > 7 ? `${v} ${['<<', '>>', '>>>'][op - 8]} ${i.lit & 31}${op === 10 ? ' | 0' : ''}` : op === 3 && i.lit ? `${v} / ${l} | 0` : op === 4 && i.lit ? `${v} % ${l} | 0` : arithmetic(op > 4 ? op : op, v, l)); }
      // A block that ends without a jump falls into the next of the switch, whose cases are in the code's own order.
    }
    const hand = tried ? [...lead].filter((q) => reach[q] && handlers[q]?.length).map((q) => { const t = a.tries.filter((x) => insns[q].pc >= x.from && insns[q].pc < x.to); return `case ${q}: ${t.map((x) => x.handlers.map((h) => `if (J.isA($e, ${cls(h.type)})) { pc = ${at.get(h.pc)}; continue L; }`).join(' ') + (x.all >= 0 ? ` pc = ${at.get(x.all)}; continue L;` : '')).join(' ')} break;`; }).join('\n') : '';
    let text = body.join('\n'); if (!flat) text = tried ? `L: for (;;) { try { switch (pc) {\n${text}\n} } catch (e) { $e = J.thrown(e${a.tries.some((t) => t.handlers.some((h) => h.type === ABSTRACT)) ? ', true' : ''}); switch (at) {\n${hand}\n} throw $e; } }` : `L: for (;;) switch (pc) {\n${text}\n}`;
    const vars = [...decl, '$r', ...(flat ? [] : ['pc = 0']), ...(tried ? ['at = 0', '$e = null'] : [])];
    const src = `'use strict'; const [${K.map((_, j) => `K${j}`).join(', ')}] = K;\nreturn function${gen ? '*' : ''} ${framed(k, m)}(${params.slice(self ? 1 : 0).join(', ')}) {\n${self ? `let ${self} = this;\n` : ''}let ${vars.join(', ')};\n${text}\n}`;
    made++;
    try { return new Function('J', 'K', src)(J, K); } catch (e) { log(src); throw new Error(`mirage-android: ${k.name}.${m.name}${m.sig}: ${e.message}`); }
  }
  // The JavaScript name of a method's function says which Java method a frame of the stack is.
  const frames = new Map(), framed = (k, m) => { const f = `${k.name}_${m.name}`.replace(/\W/g, '_'); if (!frames.has(f)) frames.set(f, [k.name, m.name]); return f; };
  /** The Java methods running now, innermost first, read from the JavaScript stack. */
  const stack = (e = caught()) => { const t = e.stack, out = []; for (const l of t.split('\n')) { const w = /^\s+at (?:([\w$]+)\.)?([\w$]+)/.exec(l); const f = w && (frames.get(w[2]) || frames.get(w[1])); if (f && (!out.length || out[out.length - 1] !== f)) out.push(f); } return out; };
  const number = (v) => (Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : String(v));
  const narrow = (t, v) => (t === 'F' ? `J.fround(${v})` : v);
  /** The binary operations in the order of the opcodes: add sub mul div rem and or xor shl shr ushr (int, long), then float's and double's five. */
  function arithmetic(k, x, y) {
    const s = k % 11, op = ['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '>>>'];
    if (k < 11) return s === 2 ? `J.imul(${x}, ${y})` : s === 3 ? `J.div(${x}, ${y})` : s === 4 ? `J.rem(${x}, ${y})` : s < 2 || s === 10 ? `${x} ${op[s]} ${y} | 0` : `${x} ${op[s]} ${y}`;
    if (k < 22) return s === 3 ? `J.ldiv(${x}, ${y})` : s === 4 ? `J.lrem(${x}, ${y})` : s < 3 ? `BigInt.asIntN(64, ${x} ${op[s]} ${y})` : s < 8 ? `${x} ${op[s]} ${y}` : s === 8 ? `BigInt.asIntN(64, ${x} << BigInt(${y} & 63))` : s === 9 ? `${x} >> BigInt(${y} & 63)` : `BigInt.asIntN(64, BigInt.asUintN(64, ${x}) >> BigInt(${y} & 63))`;
    const f = (k - 22) % 5, e = `${x} ${op[f]} ${y}`; return k < 27 ? `J.fround(${e})` : e;
  }
  function invoke(i, k, u, k_, gen) {
    const o = i.op >= 0x74 ? i.op - 6 : i.op, m = i.method, p = id(m.name, m.sig), args = []; let r = 0; const self = o === 0x71 ? null : u(i.regs[r++]);
    for (const t of m.args) { args.push(narrow(t, u(i.regs[r]))); r += t === 'J' || t === 'D' ? 2 : 1; }
    const c = named(m.cls); if (c.auto) { const t = c.auto(p, m); if (o !== 0x71 && waiting.has(p)) patient(t, p); } const list = args.join(', '), rest = [self, ...args].join(', '), key = o === 0x71 || o === 0x70 ? owner(c, m, o === 0x71) : p, y = waiting.has(key) && !c.element ? 'yield* ' : '';
    if (o === 0x71) { const s = `${k_(c.statics)}.${p}`; known(c.statics, p, m); return c.state < 2 ? `(${gen && slowly(c.desc) ? `${k_(c)}.state < 2 && (yield* J.started(${k_(c)}))` : `J.init(${k_(c)})`}, ${y}${s}(${list}))` : `${y}${s}(${list})`; }
    if (o === 0x70) { known(c.proto, p, m); return `${y}${k_(c.proto)}.${p}.call(${rest})`; }
    if (o === 0x6f && c.access & 0x200) return `${y}${k_(c.proto)}.${p}.call(${rest})`; // Interface.super.method()
    if (o === 0x6f) { known(k.super.proto, p, m); return `${y}${k_(k.super.proto)}.${p}.call(${rest})`; }
    if (c.element && m.name === 'clone') return `J.twin.call(${self})`; // an array's own, even where an application's class waits in its clone
    if (m.cls === 'Ljava/lang/String;' || m.cls[0] === '[') { known(c.proto, p, m); return `${y}${k_(c.proto)}.${p}.call(${rest})`; }
    if (LITERAL[m.cls]) return `${y}J.vt(${self}).${p}.call(${rest})`;
    if (!(c.access & 0x200) && (c.made || c.dex)) known(c.proto, p, m);
    return `${y}${self}.${p}(${list})`;
  }
  /** Named when the application is made JavaScript, not when it calls: what is missing. */
  const known = (table, p, m) => { if (!(p in table) || (m.name === '<init>' && table.cls && table.cls.absent && !Object.hasOwn(table, p))) table[p] = function () { throw new Error(`mirage-android: ${m.cls.slice(1, -1).replace(/\//g, '.')}.${m.name}${m.sig} is not made here`); }; };
  /** The class a direct or static method is declared in, as `waiting` names it. */
  const owner = (c, m, stat) => { for (let k = c; k; k = k.super) { const key = `${k.desc} ${m.name}${m.sig}`; if (waiting.has(key) || (k.dex && k.dex.methods.some((x) => x.name === m.name && x.sig === m.sig && x.static === stat))) return key; } return ''; };

  /** A method made here under a name that waits elsewhere answers as those do. */
  const patient = (table, p) => { const f = table[p]; if (Object.getPrototypeOf(f) !== GENERATOR) { table[p] = function* (...a) { const r = f.apply(this, a); return asks(r) ? yield* r : r; }; table[p].plain = f; } };

  /** An application's DEX: its classes known, and which methods may leave JavaScript worked out. */
  let unsettled = [];
  function load(...files) {
    const settled = new Set(), settle = (c) => { if (settled.has(c)) return; settled.add(c); if (c.super) settle(c.super); if (c.made && !(c.access & 0x200)) inherited(c); }; for (const c of [...classes.values()]) settle(c);
    // A DEX file's bytes, or classes as readDex gives them (a test's own code, by its instructions).
    const all = files.flatMap((f) => (Array.isArray(f) ? f : readDex(f))); for (const c of all) dexes.set(c.desc, c);
    // The calls of the methods that did not wait so far stay: a DEX loaded later (DexClassLoader's) can make what they call wait.
    const calls = unsettled, called = (i) => { const o = i.op >= 0x74 ? i.op - 6 : i.op, x = i.method; return o === 0x71 || o === 0x70 ? [x, o === 0x71] : id(x.name, x.sig); };
    for (const k of all) for (const m of k.methods) {
      const key = m.name === '<clinit>' ? `${k.desc} <clinit>()V` : directId(k.desc, m); if (m.native) { waiting.add(key); continue; }
      if (m.code) calls.push([key, m.code.insns.filter((i) => i.method || i.op === 0x22 || (i.op >= 0x60 && i.op <= 0x6d)).flatMap((i) => { const c = i.op === 0x22 ? i.type : i.field ? i.field.cls : i.op === 0x71 || i.op === 0x77 ? i.method.cls : null, first = c && c !== k.desc && dexes.has(c) ? [{ init: c }] : []; return i.method ? [...first, called(i)] : first; })]);
    }
    const direct = ([x, stat]) => { for (let d = x.cls; d;) { const key = `${d} ${x.name}${x.sig}`; if (waiting.has(key)) return true; const c = dexes.get(d); if (!c || c.methods.some((y) => y.name === x.name && y.sig === x.sig && y.static === stat)) return false; d = c.super; } return false; };
    const added = [];
    for (let more = true; more;) { more = false; for (const [key, list] of calls) if (!waiting.has(key) && list.some((c) => (typeof c === 'string' ? waiting.has(c) : c.init ? slowly(c.init) : direct(c)))) { waiting.add(key); added.push(key); more = true; } }
    unsettled = calls.filter(([key]) => !waiting.has(key));
    // Methods of the classes made before that now wait (what they call came with this DEX), and calls of theirs elsewhere that did not
    // wait and now must: every method made so far is made again at its next call.
    if (added.length && settled.size) for (const c of classes.values()) if (c.dex) for (const m of c.dex.methods) {
      if (m.abstract || m.native || m.name === '<clinit>') continue; const on = m.static ? c.statics : c.proto, p = id(m.name, m.sig);
      if (Object.hasOwn(on, p) && !on[p].lazy) on[p] = lazily(c, m, on, p);
    }
    for (const c of classes.values()) if (c.made || c.element) for (const p of Object.getOwnPropertyNames(c.proto)) if (waiting.has(p)) patient(c.proto, p);
    return all;
  }

  /**
   * Run what a method returned to its end: `leave(request, go)` does what a generator asks for (a library's function, a
   * wait) and calls `go` with its answer; `then` gets the result. Returns what the last of them returns.
   */
  function drive(r, leave, then) {
    if (!asks(r)) return then(r);
    const step = (v, error) => { const s = error ? r.throw(error) : r.next(v); return s.done ? then(s.value) : leave(s.value, step); };
    return step();
  }
  return { define, also, constants, lent, stack, caught, /** Whether an object's method is not the one of the class `base`. */ owns: (o, name, sig, base) => J.vt(o)[id(name, sig)] !== find(base).proto[id(name, sig)], holds: (d) => classes.has(d), /** Whether a method, by its property, is a generator. */ waits: (p) => waiting.has(p), named: (p) => names.get(p), isA: (o, d) => instance(o, find(d)), set newString(all) { Object.assign(strung, all); }, now: () => 0, hooks, find, init, started, create, born, load, id, drive, natives, raise, instance, classOf, classObject, thrown: J.thrown, vt: J.vt, array: J.array, fieldOf,
    /** Call a method by name on an object, or a static one of a class. */
    /** The methods a class made here has of its own: { name, sig, static } (for reflection: Unity's looks up Class.forName). */
    ownMethods: (c) => [...Object.keys(c.statics).map((p) => [p, true]), ...Object.getOwnPropertyNames(c.proto).map((p) => [p, false])].filter(([p]) => names.has(p)).map(([p, s]) => ({ name: names.get(p)[0], sig: names.get(p)[1], static: s })),
    call: (o, name, sig, ...a) => { const m = J.vt(o)[id(name, sig)]; return (m.plain || m).call(o, ...a); }, callStatic: (c, name, sig, ...a) => init(c).statics[id(name, sig)](...a),
    /** The same for what is called where nothing can wait. */
    atOnce: (o, name, sig, ...a) => { const r = J.vt(o)[id(name, sig)].call(o, ...a); if (!asks(r)) return r; const s = r.next(); if (!s.done) throw new Error(`mirage-android: ${classOf(o).name}.${name} waits where nothing can`); return s.value; },
    has: (o, name, sig) => id(name, sig) in J.vt(o), get made() { return made; }, waiting };
}
